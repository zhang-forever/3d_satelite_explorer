import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  propagate,
  radiansToDegrees
} from "satellite.js";
import {
  createSatrec,
  orbitalPeriodMinutes,
  shadowFactor,
  sunDirectionEci,
  sunElevationDeg
} from "./orbit-elements";
import type { OmmRecord } from "./orbit-types";

export type ObserverLocation = {
  latitudeDeg: number;
  longitudeDeg: number;
  heightKm?: number;
};

export type SkyPoint = {
  azimuthDeg: number;
  elevationDeg: number;
  /** True when the satellite is sunlit and the observer sky is dark enough. */
  visible: boolean;
};

export type PassWindow = {
  startAt: string;
  peakAt: string;
  endAt: string;
  durationSec: number;
  peakElevationDeg: number;
  startAzimuthDeg: number;
  endAzimuthDeg: number;
  peakAzimuthDeg: number;
  /** True when at least one sample is both dark-sky and sunlit. */
  visible?: boolean;
  visibleStartAt?: string | null;
  visibleEndAt?: string | null;
  visibleDurationSec?: number;
  sunElevationAtPeakDeg?: number;
  skyPoints?: SkyPoint[];
};

export type PassPredictionOptions = {
  windowHours?: number;
  stepSeconds?: number;
  minElevationDeg?: number;
  maxResults?: number;
};

type Sample = {
  at: Date;
  elevationDeg: number;
  azimuthDeg: number;
};

function lookAngles(
  satrec: ReturnType<typeof createSatrec>,
  observerRad: { latitude: number; longitude: number; height: number },
  at: Date
): Sample | null {
  const result = propagate(satrec, at);
  if (!result || typeof result.position === "boolean") return null;
  const ecf = eciToEcf(result.position, gstime(at));
  const angles = ecfToLookAngles(observerRad, ecf);
  if (!Number.isFinite(angles.elevation) || !Number.isFinite(angles.azimuth)) return null;
  return {
    at,
    elevationDeg: radiansToDegrees(angles.elevation),
    azimuthDeg: (radiansToDegrees(angles.azimuth) + 360) % 360
  };
}

function refinePeak(
  satrec: ReturnType<typeof createSatrec>,
  observer: { latitude: number; longitude: number; height: number },
  middle: Sample,
  loMs: number,
  hiMs: number
): Sample {
  let lo = loMs;
  let hi = hiMs;
  let best = middle;
  for (let i = 0; i < 12; i += 1) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const s1 = lookAngles(satrec, observer, new Date(m1));
    const s2 = lookAngles(satrec, observer, new Date(m2));
    if (!s1 || !s2) break;
    if (s1.elevationDeg > s2.elevationDeg) {
      hi = m2;
      if (s1.elevationDeg > best.elevationDeg) best = s1;
    } else {
      lo = m1;
      if (s2.elevationDeg > best.elevationDeg) best = s2;
    }
  }
  return best;
}

function refineCrossing(
  satrec: ReturnType<typeof createSatrec>,
  observer: { latitude: number; longitude: number; height: number },
  below: Sample,
  above: Sample,
  threshold: number
): Sample {
  let lo = below.at.getTime();
  let hi = above.at.getTime();
  let mid = above;
  for (let i = 0; i < 18; i += 1) {
    const midMs = (lo + hi) / 2;
    const sample = lookAngles(satrec, observer, new Date(midMs));
    if (!sample) break;
    if (sample.elevationDeg >= threshold) {
      hi = midMs;
      mid = sample;
    } else {
      lo = midMs;
    }
  }
  return mid;
}

const VISIBILITY_SAMPLE_MS = 10_000;
/** Civil twilight: darker than this, the sky no longer washes out a satellite. */
const DARK_SKY_SUN_ELEVATION_DEG = -6;

/**
 * Per-10 s sky samples across one pass, plus the longest contiguous stretch
 * where the observer's sky is dark and the satellite is sunlit.
 */
function passVisibility(
  satrec: ReturnType<typeof createSatrec>,
  observerRad: { latitude: number; longitude: number; height: number },
  observer: ObserverLocation,
  startMs: number,
  peakMs: number,
  endMs: number
): Pick<
  PassWindow,
  | "visible"
  | "visibleStartAt"
  | "visibleEndAt"
  | "visibleDurationSec"
  | "sunElevationAtPeakDeg"
  | "skyPoints"
> {
  const times = new Set<number>([startMs, endMs]);
  for (let atMs = startMs; atMs <= endMs; atMs += VISIBILITY_SAMPLE_MS) times.add(atMs);
  if (peakMs >= startMs && peakMs <= endMs) times.add(peakMs);

  const skyPoints: SkyPoint[] = [];
  let runStart: number | null = null;
  let runEnd = 0;
  let bestStart: number | null = null;
  let bestEnd = 0;
  let longestMs = -1;

  for (const atMs of [...times].sort((a, b) => a - b)) {
    const at = new Date(atMs);
    const result = propagate(satrec, at);
    if (!result || typeof result.position === "boolean") {
      // A propagation hole breaks the arc; never bridge a visible stretch over it.
      runStart = null;
      continue;
    }
    const ecf = eciToEcf(result.position, gstime(at));
    const angles = ecfToLookAngles(observerRad, ecf);
    if (!Number.isFinite(angles.elevation) || !Number.isFinite(angles.azimuth)) {
      runStart = null;
      continue;
    }
    const visible =
      sunElevationDeg(observer, at) < DARK_SKY_SUN_ELEVATION_DEG &&
      shadowFactor(result.position, sunDirectionEci(at)) > 0.5;
    skyPoints.push({
      azimuthDeg: (radiansToDegrees(angles.azimuth) + 360) % 360,
      elevationDeg: radiansToDegrees(angles.elevation),
      visible
    });
    if (!visible) {
      runStart = null;
      continue;
    }
    if (runStart === null) runStart = atMs;
    runEnd = atMs;
    if (runEnd - runStart > longestMs) {
      longestMs = runEnd - runStart;
      bestStart = runStart;
      bestEnd = runEnd;
    }
  }

  return {
    // A single visible sample is still a visible pass; its duration is 0.
    visible: skyPoints.some((point) => point.visible),
    visibleStartAt: bestStart === null ? null : new Date(bestStart).toISOString(),
    visibleEndAt: bestStart === null ? null : new Date(bestEnd).toISOString(),
    visibleDurationSec: bestStart === null ? 0 : Math.max(0, Math.round((bestEnd - bestStart) / 1000)),
    sunElevationAtPeakDeg: sunElevationDeg(observer, new Date(peakMs)),
    skyPoints
  };
}

export function predictPasses(
  record: OmmRecord,
  observer: ObserverLocation,
  start: Date,
  options: PassPredictionOptions = {}
): PassWindow[] {
  const windowHours = options.windowHours ?? 48;
  // A LEO pass can be under a minute; a 60 s grid steps right over it. Deep
  // space passes last hours, where a 20 s grid would just burn CPU.
  const defaultStepSeconds = orbitalPeriodMinutes(record) < 130 ? 20 : 60;
  const stepSeconds =
    options.stepSeconds === undefined
      ? defaultStepSeconds
      : Math.max(10, options.stepSeconds);
  const minElevationDeg = options.minElevationDeg ?? 10;
  const maxResults = options.maxResults ?? 8;

  let satrec: ReturnType<typeof createSatrec>;
  try {
    satrec = createSatrec(record);
  } catch {
    return [];
  }

  const observerRad = {
    latitude: degreesToRadians(observer.latitudeDeg),
    longitude: degreesToRadians(observer.longitudeDeg),
    height: observer.heightKm ?? 0
  };

  const endMs = start.getTime() + windowHours * 3_600_000;
  const stepMs = stepSeconds * 1000;
  const passes: PassWindow[] = [];

  let prev = lookAngles(satrec, observerRad, start);
  let pendingStart: Sample | null =
    prev && prev.elevationDeg >= minElevationDeg ? prev : null;
  let pendingPeak: Sample | null = pendingStart;

  for (let atMs = start.getTime() + stepMs; atMs <= endMs; atMs += stepMs) {
    const sample = lookAngles(satrec, observerRad, new Date(atMs));
    if (!sample || !prev) {
      // A propagation hole breaks the arc: never stitch the samples on either
      // side into one pass.
      pendingStart = null;
      pendingPeak = null;
      prev = sample;
      continue;
    }

    const wasUp = prev.elevationDeg >= minElevationDeg;
    const isUp = sample.elevationDeg >= minElevationDeg;

    if (!wasUp && isUp) {
      const startSample = refineCrossing(satrec, observerRad, prev, sample, minElevationDeg);
      pendingStart = startSample;
      pendingPeak = sample;
    } else if (isUp && pendingPeak && sample.elevationDeg > pendingPeak.elevationDeg) {
      pendingPeak = sample;
    } else if (wasUp && !isUp && pendingStart && pendingPeak) {
      const endSample = refineCrossing(
        satrec,
        observerRad,
        sample,
        prev,
        minElevationDeg
      );
      const peak = refinePeak(
        satrec,
        observerRad,
        pendingPeak,
        Math.max(pendingStart.at.getTime(), pendingPeak.at.getTime() - stepMs),
        Math.min(endSample.at.getTime(), pendingPeak.at.getTime() + stepMs)
      );
      const startAt = pendingStart.at;
      const peakAt = peak.at;
      const endAt = endSample.at;
      passes.push({
        startAt: startAt.toISOString(),
        peakAt: peakAt.toISOString(),
        endAt: endAt.toISOString(),
        durationSec: Math.max(0, Math.round((endAt.getTime() - startAt.getTime()) / 1000)),
        peakElevationDeg: peak.elevationDeg,
        startAzimuthDeg: pendingStart.azimuthDeg,
        endAzimuthDeg: endSample.azimuthDeg,
        peakAzimuthDeg: peak.azimuthDeg,
        ...passVisibility(
          satrec,
          observerRad,
          observer,
          startAt.getTime(),
          peakAt.getTime(),
          endAt.getTime()
        )
      });
      pendingStart = null;
      pendingPeak = null;
      if (passes.length >= maxResults) break;
    }
    prev = sample;
  }

  // A pass still in progress at the window edge is real: report it truncated
  // at the last sample instead of silently dropping it.
  if (
    pendingStart &&
    pendingPeak &&
    prev &&
    passes.length < maxResults &&
    prev.at.getTime() > pendingStart.at.getTime()
  ) {
    const peak = refinePeak(
      satrec,
      observerRad,
      pendingPeak,
      Math.max(pendingStart.at.getTime(), pendingPeak.at.getTime() - stepMs),
      // The window may end long after the last coarse peak; keep the search
      // bracket within one step so the truncated pass cannot invent a later peak.
      Math.min(prev.at.getTime(), pendingPeak.at.getTime() + stepMs)
    );
    const startAt = pendingStart.at;
    const peakAt = peak.at;
    passes.push({
      startAt: startAt.toISOString(),
      peakAt: peakAt.toISOString(),
      endAt: prev.at.toISOString(),
      durationSec: Math.max(0, Math.round((prev.at.getTime() - startAt.getTime()) / 1000)),
      peakElevationDeg: peak.elevationDeg,
      startAzimuthDeg: pendingStart.azimuthDeg,
      endAzimuthDeg: prev.azimuthDeg,
      peakAzimuthDeg: peak.azimuthDeg,
      ...passVisibility(
        satrec,
        observerRad,
        observer,
        startAt.getTime(),
        peakAt.getTime(),
        prev.at.getTime()
      )
    });
  }

  return passes;
}

const COMPASS_POINTS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW"
];

export function azimuthToCompass(azimuthDeg: number) {
  const normalized = ((azimuthDeg % 360) + 360) % 360;
  const index = Math.round(normalized / 22.5) % 16;
  return COMPASS_POINTS[index];
}

/** Topocentric look angles of one Earth-fixed position from an observer. */
export type ObserverLookAngles = {
  azimuthDeg: number;
  /** Degrees above the local horizon; negative means below it. */
  elevationDeg: number;
  rangeKm: number;
};

/**
 * Azimuth, elevation and slant range for an ECF position (km). Shares the same
 * geometry as the pass predictor so the inspector and pass list agree on what
 * is above the horizon.
 */
export function lookAnglesFromEcf(
  observer: ObserverLocation,
  positionEcfKm: { x: number; y: number; z: number }
): ObserverLookAngles | null {
  if (
    !Number.isFinite(positionEcfKm.x) ||
    !Number.isFinite(positionEcfKm.y) ||
    !Number.isFinite(positionEcfKm.z)
  ) {
    return null;
  }
  const angles = ecfToLookAngles(
    {
      latitude: degreesToRadians(observer.latitudeDeg),
      longitude: degreesToRadians(observer.longitudeDeg),
      height: observer.heightKm ?? 0
    },
    positionEcfKm
  );
  if (
    !Number.isFinite(angles.azimuth) ||
    !Number.isFinite(angles.elevation) ||
    !Number.isFinite(angles.rangeSat)
  ) {
    return null;
  }
  return {
    azimuthDeg: (radiansToDegrees(angles.azimuth) + 360) % 360,
    elevationDeg: radiansToDegrees(angles.elevation),
    rangeKm: angles.rangeSat
  };
}

export type SkyPhase = "day" | "civil" | "nautical" | "astronomical" | "night";

/**
 * Standard solar-elevation bands used by skywatching sites:
 * day (> 0°), civil (0…−6°), nautical (−6…−12°), astronomical (−12…−18°),
 * night (≤ −18°).
 */
export function skyPhaseForSunElevation(elevationDeg: number): SkyPhase {
  if (!Number.isFinite(elevationDeg)) return "day";
  if (elevationDeg > 0) return "day";
  if (elevationDeg > -6) return "civil";
  if (elevationDeg > -12) return "nautical";
  if (elevationDeg > -18) return "astronomical";
  return "night";
}
