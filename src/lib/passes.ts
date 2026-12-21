import {
  degreesToRadians,
  ecfToLookAngles,
  gstime,
  radiansToDegrees,
  sgp4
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
  ms: number;
  elevationDeg: number;
  azimuthDeg: number;
};

type ObserverBasis = {
  sinLat: number;
  cosLat: number;
  sinLon: number;
  cosLon: number;
  /** Geodetic observer position in ECF (km). */
  x: number;
  y: number;
  z: number;
};

const MS_PER_DAY = 86_400_000;
/** Julian date at the Unix epoch; `jday(ms)` is exactly this plus elapsed days. */
const JULIAN_UNIX_EPOCH = 2440587.5;
const MINUTES_PER_DAY = 1440;
const RAD_TO_DEG = 180 / Math.PI;

function observerBasis(observer: ObserverLocation): ObserverBasis {
  const lat = degreesToRadians(observer.latitudeDeg);
  const lon = degreesToRadians(observer.longitudeDeg);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  // WGS-84 observer position in ECF, matching satellite.js `geodeticToEcf`.
  const a = 6378.137;
  const b = 6356.7523142;
  const f = (a - b) / a;
  const e2 = 2 * f - f * f;
  const normal = a / Math.sqrt(1 - e2 * sinLat * sinLat);
  const height = observer.heightKm ?? 0;
  return {
    sinLat,
    cosLat,
    sinLon,
    cosLon,
    x: (normal + height) * cosLat * cosLon,
    y: (normal + height) * cosLat * sinLon,
    z: (normal * (1 - e2) + height) * sinLat
  };
}

/** SGP4 at a Unix instant without building a `Date` or Julian date per sample. */
function propagateAt(satrec: ReturnType<typeof createSatrec>, ms: number) {
  const jd = ms / MS_PER_DAY + JULIAN_UNIX_EPOCH;
  const state = sgp4(satrec, (jd - satrec.jdsatepoch) * MINUTES_PER_DAY);
  return state && state.position ? state : null;
}

/** ECI state → topocentric look angles, with the observer basis precomputed. */
function lookFromState(
  state: NonNullable<ReturnType<typeof propagateAt>>,
  obs: ObserverBasis,
  ms: number
): Sample | null {
  const gmst = gstime(ms / MS_PER_DAY + JULIAN_UNIX_EPOCH);
  const cosG = Math.cos(gmst);
  const sinG = Math.sin(gmst);
  const px = state.position.x * cosG + state.position.y * sinG;
  const py = -state.position.x * sinG + state.position.y * cosG;
  const pz = state.position.z;
  const rx = px - obs.x;
  const ry = py - obs.y;
  const rz = pz - obs.z;
  const topS = obs.sinLat * obs.cosLon * rx + obs.sinLat * obs.sinLon * ry - obs.cosLat * rz;
  const topE = -obs.sinLon * rx + obs.cosLon * ry;
  const topZ = obs.cosLat * obs.cosLon * rx + obs.cosLat * obs.sinLon * ry + obs.sinLat * rz;
  const range = Math.sqrt(topS * topS + topE * topE + topZ * topZ);
  if (!(range > 0)) return null;
  const elevation = Math.asin(topZ / range);
  const azimuth = Math.atan2(-topE, topS) + Math.PI;
  if (!Number.isFinite(elevation) || !Number.isFinite(azimuth)) return null;
  return {
    ms,
    elevationDeg: elevation * RAD_TO_DEG,
    azimuthDeg: (azimuth * RAD_TO_DEG + 360) % 360
  };
}

function lookAngles(
  satrec: ReturnType<typeof createSatrec>,
  obs: ObserverBasis,
  ms: number
): Sample | null {
  const state = propagateAt(satrec, ms);
  return state ? lookFromState(state, obs, ms) : null;
}

function refinePeak(
  satrec: ReturnType<typeof createSatrec>,
  obs: ObserverBasis,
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
    const s1 = lookAngles(satrec, obs, m1);
    const s2 = lookAngles(satrec, obs, m2);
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
  obs: ObserverBasis,
  below: Sample,
  above: Sample,
  threshold: number
): Sample {
  let lo = below.ms;
  let hi = above.ms;
  let mid = above;
  for (let i = 0; i < 18; i += 1) {
    const midMs = (lo + hi) / 2;
    const sample = lookAngles(satrec, obs, midMs);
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
  obs: ObserverBasis,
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
    const state = propagateAt(satrec, atMs);
    const look = state ? lookFromState(state, obs, atMs) : null;
    if (!state || !look) {
      // A propagation hole breaks the arc; never bridge a visible stretch over it.
      runStart = null;
      continue;
    }
    const at = new Date(atMs);
    const visible =
      sunElevationDeg(observer, at) < DARK_SKY_SUN_ELEVATION_DEG &&
      shadowFactor(state.position, sunDirectionEci(at)) > 0.5;
    skyPoints.push({
      azimuthDeg: look.azimuthDeg,
      elevationDeg: look.elevationDeg,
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

  const obs = observerBasis(observer);
  const startMs = start.getTime();
  const endMs = startMs + windowHours * 3_600_000;
  const stepMs = stepSeconds * 1000;
  const passes: PassWindow[] = [];

  let prev = lookAngles(satrec, obs, startMs);
  let pendingStart: Sample | null =
    prev && prev.elevationDeg >= minElevationDeg ? prev : null;
  let pendingPeak: Sample | null = pendingStart;

  for (let atMs = startMs + stepMs; atMs <= endMs; atMs += stepMs) {
    const sample = lookAngles(satrec, obs, atMs);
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
      const startSample = refineCrossing(satrec, obs, prev, sample, minElevationDeg);
      pendingStart = startSample;
      pendingPeak = sample;
    } else if (isUp && pendingPeak && sample.elevationDeg > pendingPeak.elevationDeg) {
      pendingPeak = sample;
    } else if (wasUp && !isUp && pendingStart && pendingPeak) {
      const endSample = refineCrossing(satrec, obs, sample, prev, minElevationDeg);
      const peak = refinePeak(
        satrec,
        obs,
        pendingPeak,
        Math.max(pendingStart.ms, pendingPeak.ms - stepMs),
        Math.min(endSample.ms, pendingPeak.ms + stepMs)
      );
      passes.push({
        startAt: new Date(pendingStart.ms).toISOString(),
        peakAt: new Date(peak.ms).toISOString(),
        endAt: new Date(endSample.ms).toISOString(),
        durationSec: Math.max(0, Math.round((endSample.ms - pendingStart.ms) / 1000)),
        peakElevationDeg: peak.elevationDeg,
        startAzimuthDeg: pendingStart.azimuthDeg,
        endAzimuthDeg: endSample.azimuthDeg,
        peakAzimuthDeg: peak.azimuthDeg,
        ...passVisibility(
          satrec,
          obs,
          observer,
          pendingStart.ms,
          peak.ms,
          endSample.ms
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
    prev.ms > pendingStart.ms
  ) {
    const peak = refinePeak(
      satrec,
      obs,
      pendingPeak,
      Math.max(pendingStart.ms, pendingPeak.ms - stepMs),
      // The window may end long after the last coarse peak; keep the search
      // bracket within one step so the truncated pass cannot invent a later peak.
      Math.min(prev.ms, pendingPeak.ms + stepMs)
    );
    passes.push({
      startAt: new Date(pendingStart.ms).toISOString(),
      peakAt: new Date(peak.ms).toISOString(),
      endAt: new Date(prev.ms).toISOString(),
      durationSec: Math.max(0, Math.round((prev.ms - pendingStart.ms) / 1000)),
      peakElevationDeg: peak.elevationDeg,
      startAzimuthDeg: pendingStart.azimuthDeg,
      endAzimuthDeg: prev.azimuthDeg,
      peakAzimuthDeg: peak.azimuthDeg,
      ...passVisibility(satrec, obs, observer, pendingStart.ms, peak.ms, prev.ms)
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
