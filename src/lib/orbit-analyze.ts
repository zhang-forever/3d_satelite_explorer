/**
 * Close-approach analysis: a single-pair search and the multi-object sweep used
 * by the rendezvous panel.
 */
import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  gstime,
  propagate
} from "satellite.js";

import {
  altitudeRangeKm,
  createSatrec,
  isFiniteVector,
  objectClass,
  parseOmmEpoch,
  shadowFactor,
  sunDirectionEci,
  vectorDifference,
  vectorDistance,
  vectorMagnitude,
  type Vector3
} from "./orbit-elements";
import type {
  EciState,
  EncounterFrame,
  IlluminationTransition,
  ObjectClass,
  OmmRecord,
  RendezvousResult,
  RendezvousScanHit
} from "./orbit-types";

type Encounter = {
  atMs: number;
  distanceKm: number;
  relativeSpeedKmS: number;
};

type Bracket = {
  fromMs: number;
  toMs: number;
  /**
   * Conservation-of-speed lower bound on the distance anywhere in the
   * interval. Used to skip refinement for pairs that never come close.
   */
  lowerBoundKm: number;
};

const GOLDEN_RATIO_INV = (Math.sqrt(5) - 1) / 2;
/** 300 s bracket shrinks to ~0.2 s: 300 * 0.618^15. */
const REFINE_ITERATIONS = 15;
/**
 * Refined samples snap to 100 ms so the shared primary-state cache gets reuse
 * across secondaries without making the result depend on candidate order. Both
 * satellites use the same snapped instant, so the relative geometry — and the
 * miss distance — stays exact; only the reported TCA is quantized.
 */
const REFINE_TIME_QUANTUM_MS = 100;
/** Extra km/s of relative speed allowed for orbital curvature inside a step. */
const CURVATURE_MARGIN_KM_S = 1.5;

export function stateAt(satrec: ReturnType<typeof createSatrec>, at: Date): EciState | null {
  const result = propagate(satrec, at);
  if (!result || typeof result.position === "boolean" || typeof result.velocity === "boolean") {
    return null;
  }
  if (!isFiniteVector(result.position) || !isFiniteVector(result.velocity)) return null;
  return { positionKm: result.position, velocityKmS: result.velocity };
}

function cross(a: Vector3, b: Vector3): Vector3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function dot(a: Vector3, b: Vector3) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function unit(v: Vector3) {
  const length = vectorMagnitude(v);
  if (!Number.isFinite(length) || length < 1e-12) return null;
  return { x: v.x / length, y: v.y / length, z: v.z / length };
}

/** Both states must refer to the same TCA. The velocity is not a rotating-frame derivative. */
export function encounterFrame(primary: EciState, secondary: EciState): EncounterFrame | null {
  const radial = unit(primary.positionKm);
  const normal = unit(cross(primary.positionKm, primary.velocityKmS));
  const otherNormal = unit(cross(secondary.positionKm, secondary.velocityKmS));
  if (!radial || !normal || !otherNormal) return null;
  const transverse = cross(normal, radial);
  const project = (v: Vector3): [number, number, number] =>
    [dot(v, radial), dot(v, transverse), dot(v, normal)];
  return {
    offsetKm: project(vectorDifference(secondary.positionKm, primary.positionKm)),
    velocityKmS: project(vectorDifference(secondary.velocityKmS, primary.velocityKmS)),
    planeAngleDeg: Math.atan2(vectorMagnitude(cross(normal, otherNormal)), dot(normal, otherNormal)) * 180 / Math.PI
  };
}

function sampleTimesFor(startMs: number, endMs: number, stepMs: number) {
  const times: Date[] = [];
  for (let atMs = startMs; atMs <= endMs; atMs += stepMs) times.push(new Date(atMs));
  return times;
}

type PrimarySweep = {
  states: Array<EciState | null>;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  vz: Float64Array;
  valid: Uint8Array;
};

/** Coarse states of the primary, computed once and shared by every secondary. */
function buildPrimarySweep(
  primarySatrec: ReturnType<typeof createSatrec>,
  sampleTimes: Date[]
): PrimarySweep {
  const count = sampleTimes.length;
  const sweep: PrimarySweep = {
    states: new Array(count),
    x: new Float64Array(count),
    y: new Float64Array(count),
    z: new Float64Array(count),
    vx: new Float64Array(count),
    vy: new Float64Array(count),
    vz: new Float64Array(count),
    valid: new Uint8Array(count)
  };
  for (let i = 0; i < count; i += 1) {
    const state = stateAt(primarySatrec, sampleTimes[i]);
    sweep.states[i] = state;
    if (!state) continue;
    sweep.valid[i] = 1;
    sweep.x[i] = state.positionKm.x;
    sweep.y[i] = state.positionKm.y;
    sweep.z[i] = state.positionKm.z;
    sweep.vx[i] = state.velocityKmS.x;
    sweep.vy[i] = state.velocityKmS.y;
    sweep.vz[i] = state.velocityKmS.z;
  }
  return sweep;
}

/**
 * Walk the coarse grid once for one secondary: track the best coarse sample and
 * collect every interval that could hide a closer approach than `thresholdKm`.
 */
function coarseSweep(
  secondarySatrec: ReturnType<typeof createSatrec>,
  sampleTimes: Date[],
  primary: PrimarySweep,
  coarseStepMs: number,
  thresholdKm: number
): { best: Encounter | null; brackets: Bracket[] } {
  const brackets: Bracket[] = [];
  const coarseStepSec = coarseStepMs / 1000;
  let best: Encounter | null = null;
  let prev: EciState | null = null;
  let prevDistanceKm = Number.NaN;
  let prevRelSpeedSq = Number.NaN;

  for (let i = 0; i < sampleTimes.length; i += 1) {
    if (!primary.valid[i]) {
      prev = null;
      continue;
    }
    const secondary = stateAt(secondarySatrec, sampleTimes[i]);
    if (!secondary) {
      prev = null;
      continue;
    }

    const dx = primary.x[i] - secondary.positionKm.x;
    const dy = primary.y[i] - secondary.positionKm.y;
    const dz = primary.z[i] - secondary.positionKm.z;
    const distanceKm = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const rvx = primary.vx[i] - secondary.velocityKmS.x;
    const rvy = primary.vy[i] - secondary.velocityKmS.y;
    const rvz = primary.vz[i] - secondary.velocityKmS.z;
    const relSpeedSq = rvx * rvx + rvy * rvy + rvz * rvz;
    const relativeSpeedKmS = Math.sqrt(relSpeedSq);
    if (!Number.isFinite(distanceKm) || !Number.isFinite(relativeSpeedKmS)) {
      prev = null;
      continue;
    }

    const atMs = sampleTimes[i].getTime();
    if (!best || distanceKm < best.distanceKm) {
      best = { atMs, distanceKm, relativeSpeedKmS };
    }

    if (prev) {
      // `lowerBoundKm` already subtracts one full step at the conservative
      // maximum speed, so every true encounter at or below the threshold is
      // guaranteed to pass. A range-rate sign change alone is not evidence: at
      // long range it fires on every crossing and buys hundreds of refinements
      // for pairs that never come close.
      const vMax = Math.max(Math.sqrt(prevRelSpeedSq), relativeSpeedKmS) + CURVATURE_MARGIN_KM_S;
      const lowerBoundKm = Math.min(prevDistanceKm, distanceKm) - vMax * coarseStepSec;
      if (lowerBoundKm <= thresholdKm) {
        brackets.push({ fromMs: atMs - coarseStepMs, toMs: atMs, lowerBoundKm });
      }
    }

    prev = secondary;
    prevDistanceKm = distanceKm;
    prevRelSpeedSq = relSpeedSq;
  }

  return { best, brackets };
}

/** Golden-section minimization of the miss distance over one bracket. */
function goldenSearch(
  fromMs: number,
  toMs: number,
  evaluate: (atMs: number) => Encounter | null,
  iterations: number
): Encounter | null {
  let a = fromMs;
  let b = toMs;
  let c = b - GOLDEN_RATIO_INV * (b - a);
  let d = a + GOLDEN_RATIO_INV * (b - a);
  let fc = evaluate(c);
  let fd = evaluate(d);
  let best: Encounter | null = null;
  const consider = (encounter: Encounter | null) => {
    if (encounter && (!best || encounter.distanceKm < best.distanceKm)) best = encounter;
  };
  consider(fc);
  consider(fd);

  for (let i = 0; i < iterations; i += 1) {
    if ((fc?.distanceKm ?? Infinity) <= (fd?.distanceKm ?? Infinity)) {
      b = d;
      d = c;
      fd = fc;
      c = b - GOLDEN_RATIO_INV * (b - a);
      fc = evaluate(c);
      consider(fc);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + GOLDEN_RATIO_INV * (b - a);
      fd = evaluate(d);
      consider(fd);
    }
  }
  return best;
}

/** Evaluates one instant for a pair, sharing primary states across candidates. */
function makeEncounterEvaluator(
  primarySatrec: ReturnType<typeof createSatrec>,
  secondarySatrec: ReturnType<typeof createSatrec>,
  primaryCache: Map<number, EciState | null>
) {
  return (atMs: number): Encounter | null => {
    const key = Math.round(atMs / REFINE_TIME_QUANTUM_MS) * REFINE_TIME_QUANTUM_MS;
    let primaryState = primaryCache.get(key);
    if (primaryState === undefined) {
      primaryState = stateAt(primarySatrec, new Date(key));
      primaryCache.set(key, primaryState);
    }
    if (!primaryState) return null;
    const secondaryState = stateAt(secondarySatrec, new Date(key));
    if (!secondaryState) return null;

    const distanceKm = vectorDistance(primaryState.positionKm, secondaryState.positionKm);
    const relativeSpeedKmS = vectorMagnitude(
      vectorDifference(primaryState.velocityKmS, secondaryState.velocityKmS)
    );
    if (!Number.isFinite(distanceKm) || !Number.isFinite(relativeSpeedKmS)) return null;
    return { atMs: key, distanceKm, relativeSpeedKmS };
  };
}

function refineBrackets(
  brackets: Bracket[],
  evaluate: (atMs: number) => Encounter | null,
  best: Encounter | null
): Encounter | null {
  let encounter = best;
  for (const bracket of brackets) {
    const found = goldenSearch(bracket.fromMs, bracket.toMs, evaluate, REFINE_ITERATIONS);
    if (found && (!encounter || found.distanceKm < encounter.distanceKm)) encounter = found;
  }
  return encounter;
}

export function calculateRendezvous(
  primary: OmmRecord,
  secondary: OmmRecord,
  start: Date,
  options: { windowHours?: number; stepMinutes?: number; refinementSeconds?: number } = {}
): RendezvousResult | null {
  const windowHours = options.windowHours ?? 24;
  const stepMinutes = options.stepMinutes ?? 5;
  const end = new Date(start.getTime() + windowHours * 3_600_000);
  const coarseStepMs = Math.max(60_000, stepMinutes * 60_000);

  let primarySatrec: ReturnType<typeof createSatrec>;
  let secondarySatrec: ReturnType<typeof createSatrec>;
  try {
    primarySatrec = createSatrec(primary);
    secondarySatrec = createSatrec(secondary);
  } catch {
    return null;
  }

  const sampleTimes = sampleTimesFor(start.getTime(), end.getTime(), coarseStepMs);
  if (sampleTimes.length === 0) return null;
  const sweep = buildPrimarySweep(primarySatrec, sampleTimes);

  // Every interval starts as a candidate; once the coarse best is known, the
  // conservative bound drops the intervals that cannot beat it.
  const { best, brackets } = coarseSweep(
    secondarySatrec,
    sampleTimes,
    sweep,
    coarseStepMs,
    Infinity
  );
  if (!best) return null;

  let samples = sampleTimes.length;
  const evaluate = makeEncounterEvaluator(primarySatrec, secondarySatrec, new Map());
  const counted = (atMs: number) => {
    samples += 1;
    return evaluate(atMs);
  };
  const promising = brackets.filter((bracket) => bracket.lowerBoundKm <= best.distanceKm);
  const encounter = refineBrackets(promising, counted, best);
  if (!encounter) return null;

  const currentPrimary = sweep.states[0] ?? stateAt(primarySatrec, start);
  const currentSecondary = stateAt(secondarySatrec, start);
  const currentDistanceKm =
    currentPrimary && currentSecondary
      ? vectorDistance(currentPrimary.positionKm, currentSecondary.positionKm)
      : null;

  return {
    primaryId: String(primary.NORAD_CAT_ID),
    secondaryId: String(secondary.NORAD_CAT_ID),
    start: start.toISOString(),
    end: end.toISOString(),
    closestAt: new Date(encounter.atMs).toISOString(),
    missDistanceKm: encounter.distanceKm,
    relativeSpeedKmS: encounter.relativeSpeedKmS,
    currentDistanceKm,
    samples
  };
}

export type RendezvousScanOptions = {
  windowHours?: number;
  stepMinutes?: number;
  refinementSeconds?: number;
  altitudeMarginKm?: number;
  hitMaxDistanceKm?: number;
  maxResults?: number;
  maxEpochAgeDays?: number;
  /** Only compare secondaries of these classes; omit to scan every object. */
  secondaryTypes?: ObjectClass[];
};

export function scanRendezvous(
  primary: OmmRecord,
  secondaries: Array<{ groupId: string; record: OmmRecord }>,
  start: Date,
  options: RendezvousScanOptions = {},
  /** Called as the scan walks the secondary set — used to drive a progress bar. */
  onProgress?: (done: number, total: number) => void
): RendezvousScanHit[] {
  const windowHours = options.windowHours ?? 24;
  const stepMinutes = options.stepMinutes ?? 5;
  const altitudeMarginKm = options.altitudeMarginKm ?? 200;
  const hitMaxDistanceKm = options.hitMaxDistanceKm ?? 50;
  const maxResults = options.maxResults ?? 25;
  const secondaryTypes = options.secondaryTypes?.length ? new Set(options.secondaryTypes) : null;

  let primarySatrec: ReturnType<typeof createSatrec>;
  try {
    primarySatrec = createSatrec(primary);
  } catch {
    return [];
  }

  const primaryRange = altitudeRangeKm(primary);
  if (!primaryRange) return [];

  const startMs = start.getTime();
  const endMs = startMs + windowHours * 3_600_000;
  const coarseStepMs = Math.max(60_000, stepMinutes * 60_000);
  const sampleTimes = sampleTimesFor(startMs, endMs, coarseStepMs);
  if (sampleTimes.length === 0) return [];

  const sweep = buildPrimarySweep(primarySatrec, sampleTimes);
  const primaryAtStart = sweep.states[0];
  // Several candidates refine the same time interval. Share those primary
  // propagations just as the coarse sweep shares its precomputed samples.
  const refinedPrimaryStates = new Map<number, EciState | null>();
  const primaryNorad = String(primary.NORAD_CAT_ID);
  const hits: RendezvousScanHit[] = [];
  const seenNorad = new Set<string>([primaryNorad]);
  const maxEpochAgeDays = options.maxEpochAgeDays ?? 30;
  const hitMaxSq = hitMaxDistanceKm * hitMaxDistanceKm;

  for (let secondaryIndex = 0; secondaryIndex < secondaries.length; secondaryIndex += 1) {
    const secondary = secondaries[secondaryIndex];
    if (onProgress) {
      const done = secondaryIndex + 1;
      if (done === secondaries.length || done % 64 === 0) onProgress(done, secondaries.length);
    }
    const record = secondary.record;
    const norad = String(record.NORAD_CAT_ID);
    if (seenNorad.has(norad)) continue;
    const objectType = objectClass(record);
    if (secondaryTypes && !secondaryTypes.has(objectType)) continue;

    const epoch = parseOmmEpoch(record.EPOCH);
    if (!epoch) continue;
    const ageDays = (startMs - epoch.getTime()) / 86_400_000;
    if (Math.abs(ageDays) > maxEpochAgeDays) continue;

    const range = altitudeRangeKm(record);
    if (!range) continue;
    if (range.minKm > primaryRange.maxKm + altitudeMarginKm) continue;
    if (range.maxKm < primaryRange.minKm - altitudeMarginKm) continue;

    let satrec: ReturnType<typeof createSatrec>;
    try {
      satrec = createSatrec(record);
    } catch {
      continue;
    }

    // Record the id only once the candidate is usable: an unusable first
    // duplicate must not shadow a valid one later in the list.
    seenNorad.add(norad);

    const { best, brackets } = coarseSweep(
      satrec,
      sampleTimes,
      sweep,
      coarseStepMs,
      hitMaxDistanceKm
    );
    // No bracket means no interval can hide an approach between samples: the
    // coarse best (if any) is the only candidate. Refinement then costs nothing.
    if (!best) continue;

    const evaluate = makeEncounterEvaluator(primarySatrec, satrec, refinedPrimaryStates);
    const encounter = refineBrackets(brackets, evaluate, best);
    // Coarse samples can straddle a close encounter while both lie outside
    // the cutoff. Apply the distance threshold only after refining it.
    if (!encounter || encounter.distanceKm * encounter.distanceKm > hitMaxSq) continue;

    let currentDist = Number.NaN;
    if (primaryAtStart) {
      const result = stateAt(satrec, start);
      if (result) currentDist = vectorDistance(primaryAtStart.positionKm, result.positionKm);
    }

    let closestLatitudeDeg: number | null = null;
    let closestLongitudeDeg: number | null = null;
    let closestAltitudeKm: number | null = null;
    const closestAt = new Date(encounter.atMs);
    const closestResult = stateAt(satrec, closestAt);
    const primaryAtTca = refinedPrimaryStates.get(encounter.atMs) ?? stateAt(primarySatrec, closestAt);
    if (closestResult) {
      const geodetic = eciToGeodetic(closestResult.positionKm, gstime(closestAt));
      if (
        Number.isFinite(geodetic.latitude) &&
        Number.isFinite(geodetic.longitude) &&
        Number.isFinite(geodetic.height)
      ) {
        closestLatitudeDeg = degreesLat(geodetic.latitude);
        closestLongitudeDeg = degreesLong(geodetic.longitude);
        closestAltitudeKm = geodetic.height;
      }
    }

    hits.push({
      frame: primaryAtTca && closestResult ? encounterFrame(primaryAtTca, closestResult) : null,
      noradId: String(record.NORAD_CAT_ID),
      name: record.OBJECT_NAME,
      groupId: secondary.groupId,
      objectType,
      closestAt: closestAt.toISOString(),
      missDistanceKm: encounter.distanceKm,
      relativeSpeedKmS: encounter.relativeSpeedKmS,
      currentDistanceKm: Number.isFinite(currentDist) ? currentDist : null,
      closestLatitudeDeg,
      closestLongitudeDeg,
      closestAltitudeKm
    });
  }

  hits.sort((a, b) => a.missDistanceKm - b.missDistanceKm);
  return hits.slice(0, maxResults);
}

type IlluminationSearchOptions = {
  /** How far ahead to look; defaults to 24 hours. */
  windowHours?: number;
  /** Coarse search step; defaults to 30 seconds (bisection refines to 1 s). */
  stepSeconds?: number;
};

/**
 * Find the next time the object crosses the 50 % sunlight boundary (the same
 * threshold as the binary `inShadow` flag and the globe's dimming), scanning
 * forward from `from` and bisecting the bracketing interval to one second.
 * Returns null when the object stays lit or dark for the whole window (e.g.
 * high elliptical orbits with long eclipse seasons) or cannot be propagated.
 */
export function nextIlluminationTransition(
  record: OmmRecord,
  from: Date,
  options: IlluminationSearchOptions = {}
): IlluminationTransition | null {
  let satrec: ReturnType<typeof createSatrec>;
  try {
    satrec = createSatrec(record);
  } catch {
    return null;
  }
  const startMs = from.getTime();
  if (!Number.isFinite(startMs)) return null;
  const windowMs = (options.windowHours ?? 24) * 3_600_000;
  if (!(windowMs > 0)) return null;
  const stepMs = Math.max(1, options.stepSeconds ?? 30) * 1000;
  const endMs = startMs + windowMs;

  const shadowedAt = (ms: number): boolean | null => {
    const at = new Date(ms);
    const result = propagate(satrec, at);
    if (!result || typeof result.position === "boolean" || !isFiniteVector(result.position)) {
      return null;
    }
    return shadowFactor(result.position, sunDirectionEci(at)) < 0.5;
  };

  let previousMs = startMs;
  let previous = shadowedAt(previousMs);
  for (let ms = startMs + stepMs; ; ms += stepMs) {
    const currentMs = Math.min(ms, endMs);
    const current = shadowedAt(currentMs);
    if (previous !== null && current !== null && previous !== current) {
      let lo = previousMs;
      let hi = currentMs;
      let loShadow = previous;
      for (let i = 0; i < 16 && hi - lo > 500; i += 1) {
        const mid = (lo + hi) / 2;
        const midShadow = shadowedAt(mid);
        if (midShadow === null) break;
        if (midShadow === loShadow) lo = mid;
        else hi = mid;
        loShadow = midShadow;
      }
      return {
        at: new Date(Math.round((lo + hi) / 2)).toISOString(),
        enteringShadow: current
      };
    }
    if (currentMs >= endMs) break;
    previousMs = currentMs;
    previous = current;
  }
  return null;
}
