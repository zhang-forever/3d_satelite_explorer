/**
 * Earth geometry, vector helpers, sun/shadow model, and OMM element-set
 * interpretation (epoch parsing, classification, SGP4 record construction).
 */
import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  json2satrec,
  radiansToDegrees
} from "satellite.js";

import type {
  KeplerianSummary,
  ObjectClass,
  OmmRecord,
  OrbitRegime
} from "./orbit-types";

export const EARTH_RADIUS_KM = 6378.137;
export const SUN_RADIUS_KM = 696_000;
/** One astronomical unit, km. */
export const AU_KM = 149_597_870.7;
/** Earth's sidereal rotation rate, rad/s. */
export const EARTH_ROTATION_RAD_PER_SEC = 7.292115e-5;

export type Vector3 = { x: number; y: number; z: number };

export function vectorMagnitude(vector: { x: number; y: number; z: number }) {
  return Math.sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z);
}

export function vectorDistance(left: Vector3, right: Vector3) {
  return Math.sqrt(
    (left.x - right.x) ** 2 + (left.y - right.y) ** 2 + (left.z - right.z) ** 2
  );
}

export function vectorDifference(left: Vector3, right: Vector3) {
  return {
    x: left.x - right.x,
    y: left.y - right.y,
    z: left.z - right.z
  };
}

export function toScenePosition(ecfKm: Vector3) {
  return {
    x: ecfKm.x / EARTH_RADIUS_KM,
    y: ecfKm.z / EARTH_RADIUS_KM,
    z: -ecfKm.y / EARTH_RADIUS_KM
  };
}

/**
 * Rotate an ECI state into the Earth-fixed frame, including the Earth-rotation
 * term so the result is the velocity relative to the ground (a GEO satellite
 * reads ~0). Returns km/s in ECF axes.
 */
export function eciVelocityToEcf(posEciKm: Vector3, velEciKmS: Vector3, gmst: number): Vector3 {
  const cos = Math.cos(gmst);
  const sin = Math.sin(gmst);
  const xEcf = posEciKm.x * cos + posEciKm.y * sin;
  const yEcf = -posEciKm.x * sin + posEciKm.y * cos;
  const vxRot = velEciKmS.x * cos + velEciKmS.y * sin;
  const vyRot = -velEciKmS.x * sin + velEciKmS.y * cos;
  return {
    x: vxRot + EARTH_ROTATION_RAD_PER_SEC * yEcf,
    y: vyRot - EARTH_ROTATION_RAD_PER_SEC * xEcf,
    z: velEciKmS.z
  };
}

export function isFiniteVector(vector: Vector3) {
  return Number.isFinite(vector.x) && Number.isFinite(vector.y) && Number.isFinite(vector.z);
}

export function sunDirectionEci(date: Date) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const Ldeg = (280.46 + 0.9856474 * n) % 360;
  const gdeg = (357.528 + 0.9856003 * n) % 360;
  const lambdaDeg =
    Ldeg + 1.915 * Math.sin((gdeg * Math.PI) / 180) + 0.02 * Math.sin((2 * gdeg * Math.PI) / 180);
  const epsilonDeg = 23.439 - 0.0000004 * n;
  const lambda = (lambdaDeg * Math.PI) / 180;
  const epsilon = (epsilonDeg * Math.PI) / 180;
  return {
    x: Math.cos(lambda),
    y: Math.cos(epsilon) * Math.sin(lambda),
    z: Math.sin(epsilon) * Math.sin(lambda)
  };
}

/** Sun direction in the Earth-fixed scene basis, unit length. */
export function sunDirectionScene(date: Date): Vector3 {
  const ecf = eciToEcf(sunDirectionEci(date), gstime(date));
  const x = ecf.x;
  const y = ecf.z;
  const z = -ecf.y;
  const length = Math.sqrt(x * x + y * y + z * z);
  if (!Number.isFinite(length) || length === 0) return { x: 0, y: 0, z: 0 };
  return { x: x / length, y: y / length, z: z / length };
}

function clampUnit(value: number) {
  return Math.min(1, Math.max(-1, value));
}

/**
 * Overlapping area of two circular disks (angular radii `ra`, `rb`, centre
 * separation `d`). Standard circular-segment formula, used for the penumbra.
 */
function diskLensArea(ra: number, rb: number, d: number) {
  const cosA = clampUnit((d * d + ra * ra - rb * rb) / (2 * d * ra));
  const cosB = clampUnit((d * d + rb * rb - ra * ra) / (2 * d * rb));
  const radicand = Math.max(
    0,
    (-d + ra + rb) * (d + ra - rb) * (d - ra + rb) * (d + ra + rb)
  );
  return (
    ra * ra * Math.acos(cosA) +
    rb * rb * Math.acos(cosB) -
    0.5 * Math.sqrt(radicand)
  );
}

/**
 * Fraction of the solar disk still visible from `positionEciKm`, `1` = full
 * sunlight, `0` = total umbra, in between = penumbra.
 *
 * Conical shadow model after Montenbruck & Gill, *Satellite Orbits* (2000),
 * §3.4: the Sun and the Earth are seen as two circular disks from the
 * satellite, with apparent angular radii
 *
 *   a = asin(R_sun / |s - r|),  b = asin(R_earth / |r|)
 *
 * and angular separation `c` between their centres. The lit fraction is one
 * minus the fraction of the solar disk covered by the overlapping lens.
 * Treating the shadow as a cylinder (as the old binary test did) produces a
 * hard edge at the terminator and a visible flicker at the boundary.
 */
export function shadowFactor(positionEciKm: Vector3, sunDirection: Vector3): number {
  // Callers normally pass the unit vector from `sunDirectionEci`, but a
  // fixture may hand over an unnormalised direction.
  const directionLength = vectorMagnitude(sunDirection);
  if (!(directionLength > 0) || !Number.isFinite(directionLength)) return 1;
  const sunX = (sunDirection.x / directionLength) * AU_KM;
  const sunY = (sunDirection.y / directionLength) * AU_KM;
  const sunZ = (sunDirection.z / directionLength) * AU_KM;

  const r = positionEciKm;
  const rLength = vectorMagnitude(r);
  const dx = sunX - r.x;
  const dy = sunY - r.y;
  const dz = sunZ - r.z;
  const sunDistance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(rLength > 0) || !(sunDistance > 0)) return 1;

  const a = Math.asin(Math.min(1, SUN_RADIUS_KM / sunDistance));
  const b = Math.asin(Math.min(1, EARTH_RADIUS_KM / rLength));
  const cosC = clampUnit((-r.x * dx - r.y * dy - r.z * dz) / (rLength * sunDistance));
  const c = Math.acos(cosC);

  // Disks do not overlap: full sunlight. Also covers the day side.
  if (c >= a + b) return 1;
  // Earth completely covers the Sun: umbra.
  if (b >= a && c <= b - a) return 0;
  // Sun larger than Earth (only relevant near L1 / the Moon): annular eclipse.
  if (a > b && c <= a - b) return 1 - (b * b) / (a * a);
  // Partial overlap: penumbra.
  const covered = diskLensArea(a, b, c) / (Math.PI * a * a);
  return Math.min(1, Math.max(0, 1 - covered));
}

export function isInEarthShadow(
  positionEciKm: { x: number; y: number; z: number },
  sunDirection: { x: number; y: number; z: number }
) {
  return shadowFactor(positionEciKm, sunDirection) < 0.5;
}

/**
 * Solar elevation above the horizon at an observer, degrees. Uses the same
 * low-precision solar ephemeris as the renderer so the pass list and the globe
 * agree on where the terminator is.
 */
export function sunElevationDeg(
  observer: { latitudeDeg: number; longitudeDeg: number; heightKm?: number },
  date: Date
): number {
  const sun = sunDirectionEci(date);
  const sunEciKm = {
    x: sun.x * AU_KM,
    y: sun.y * AU_KM,
    z: sun.z * AU_KM
  };
  const sunEcf = eciToEcf(sunEciKm, gstime(date));
  const angles = ecfToLookAngles(
    {
      latitude: degreesToRadians(observer.latitudeDeg),
      longitude: degreesToRadians(observer.longitudeDeg),
      height: observer.heightKm ?? 0
    },
    sunEcf
  );
  return radiansToDegrees(angles.elevation);
}

export function parseOmmEpoch(epoch: string) {
  if (!epoch) return null;
  const normalized = /z$/i.test(epoch) || /[+-]\d\d:?\d\d$/.test(epoch) ? epoch : `${epoch}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

const EPOCH_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const MS_PER_DAY = 86_400_000;
const UNIX_EPOCH_JD = 2_440_587.5;

type ExactEpoch = {
  /** UTC instant truncated to the millisecond. */
  ms: number;
  /** Fractional-second digits beyond the millisecond, in microseconds. */
  micros: number;
};

/**
 * Parse an OMM epoch while keeping the sub-millisecond digits `Date` erases.
 * A TLE epoch carries eight decimal places of a day (~0.86 ms), which is a few
 * metres along track for a LEO satellite.
 */
function parseEpochExact(epoch: string): ExactEpoch | null {
  const match = EPOCH_PATTERN.exec(epoch.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = "", zone] = match;
  const wholeMs = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
  if (!Number.isFinite(wholeMs)) return null;
  const micros = Number(fraction.padEnd(6, "0").slice(0, 6));
  if (!Number.isFinite(micros)) return null;
  let offsetMinutes = 0;
  if (zone && zone.toUpperCase() !== "Z") {
    const digits = zone.slice(1).replace(":", "");
    offsetMinutes =
      (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))) *
      (zone.startsWith("-") ? -1 : 1);
  }
  return { ms: wholeMs - offsetMinutes * 60_000, micros };
}

/** UTC `YYYY-MM-DDTHH:MM:SS.ffffff` text (no trailing `Z`), sub-ms preserved. */
function utcEpochText(epoch: string): string | null {
  const exact = parseEpochExact(epoch);
  if (!exact) return null;
  const iso = new Date(exact.ms + Math.floor(exact.micros / 1000)).toISOString();
  const subMilli = exact.micros % 1000;
  return `${iso.slice(0, -1)}${subMilli ? String(subMilli).padStart(3, "0") : ""}`;
}

/** Julian date of an OMM epoch, including the sub-millisecond fraction. */
function julianDate(epoch: string): number | null {
  const exact = parseEpochExact(epoch);
  if (!exact) return null;
  return (exact.ms + exact.micros / 1000) / MS_PER_DAY + UNIX_EPOCH_JD;
}

export function objectClass(record: OmmRecord): ObjectClass {
  const name = record.OBJECT_NAME?.toUpperCase() ?? "";
  if (name.includes("DEB") || name.includes("DEBRIS")) return "debris";
  if (name.includes(" R/B") || name.includes("ROCKET BODY")) return "rocket";
  if (record.OBJECT_ID) return "payload";
  return "unknown";
}

export function createSatrec(record: OmmRecord) {
  const epoch = parseOmmEpoch(record.EPOCH);
  if (!epoch) throw new Error("OMM record contains an invalid epoch");

  const required = [
    record.NORAD_CAT_ID,
    record.MEAN_MOTION,
    record.ECCENTRICITY,
    record.INCLINATION,
    record.RA_OF_ASC_NODE,
    record.ARG_OF_PERICENTER,
    record.MEAN_ANOMALY
  ].map(Number);
  if (required.some((value) => !Number.isFinite(value))) {
    throw new Error("OMM record contains non-finite orbital elements");
  }

  const omm = {
    ...record,
    // satellite.js 6 appends its own Z. Normalize explicit offsets to UTC and
    // pass the timezone-less UTC shape it expects, rather than producing ZZ.
    // Keep up to six fractional digits: the microsecond part is restored on
    // the satrec below because `json2satrec` itself goes through a Date.
    EPOCH: utcEpochText(record.EPOCH) ?? epoch.toISOString().slice(0, -1),
    NORAD_CAT_ID: Number(record.NORAD_CAT_ID),
    MEAN_MOTION: Number(record.MEAN_MOTION),
    ECCENTRICITY: Number(record.ECCENTRICITY),
    INCLINATION: Number(record.INCLINATION),
    RA_OF_ASC_NODE: Number(record.RA_OF_ASC_NODE),
    ARG_OF_PERICENTER: Number(record.ARG_OF_PERICENTER),
    MEAN_ANOMALY: Number(record.MEAN_ANOMALY),
    EPHEMERIS_TYPE: Number(record.EPHEMERIS_TYPE ?? 0),
    ELEMENT_SET_NO: Number(record.ELEMENT_SET_NO ?? 999),
    REV_AT_EPOCH: Number(record.REV_AT_EPOCH ?? 0),
    BSTAR: Number(record.BSTAR ?? 0),
    MEAN_MOTION_DOT: Number(record.MEAN_MOTION_DOT ?? 0),
    MEAN_MOTION_DDOT: Number(record.MEAN_MOTION_DDOT ?? 0)
  };
  const satrec = json2satrec(omm as unknown as Parameters<typeof json2satrec>[0]);
  // `json2satrec` rebuilds the epoch from a Date, which snaps it to a whole
  // millisecond. Propagate from the exact OMM instant instead, so a TLE-derived
  // record matches `twoline2satrec` to well under a metre.
  const exactJd = julianDate(record.EPOCH);
  if (exactJd !== null) satrec.jdsatepoch = exactJd;
  return satrec;
}

export function orbitalPeriodMinutes(record: OmmRecord) {
  const meanMotion = Number(record.MEAN_MOTION);
  if (!Number.isFinite(meanMotion) || meanMotion <= 0) return 90;
  return 1440 / meanMotion;
}

export function dataAgeHours(epoch: string, at = new Date()) {
  const parsed = parseOmmEpoch(epoch);
  if (!parsed) return null;
  return (at.getTime() - parsed.getTime()) / 3_600_000;
}

function semiMajorAxisKm(record: OmmRecord) {
  const meanMotion = Number(record.MEAN_MOTION);
  if (!Number.isFinite(meanMotion) || meanMotion <= 0) return null;
  const periodSec = 86400 / meanMotion;
  const mu = 398600.4418;
  return Math.cbrt((mu * periodSec * periodSec) / (4 * Math.PI * Math.PI));
}

export function altitudeRangeKm(record: OmmRecord) {
  const a = semiMajorAxisKm(record);
  if (a == null) return null;
  const e = Number(record.ECCENTRICITY);
  const ecc = Number.isFinite(e) ? Math.max(0, Math.min(0.99, e)) : 0;
  return {
    minKm: a * (1 - ecc) - EARTH_RADIUS_KM,
    maxKm: a * (1 + ecc) - EARTH_RADIUS_KM
  };
}

export function orbitRegime(record: OmmRecord): OrbitRegime {
  const range = altitudeRangeKm(record);
  const ecc = Number(record.ECCENTRICITY);
  if (Number.isFinite(ecc) && ecc >= 0.25) return "HEO";
  if (range) {
    const inGeoBand = range.minKm >= 33_000 && range.maxKm <= 39_000;
    const meanMotion = Number(record.MEAN_MOTION);
    const geoRate = Number.isFinite(meanMotion) && Math.abs(meanMotion - 1) <= 0.15;
    if (inGeoBand || geoRate) return "GEO";
    if (range.maxKm <= 2_000) return "LEO";
  }
  return "MEO";
}

const SSO_REFERENCE_SEMI_MAJOR_KM = 12_352;
const SSO_MAX_APOGEE_KM = 6_000;
const SSO_INCLINATION_TOLERANCE_DEG = 1;

/**
 * Sun-synchronous orbits keep a nearly constant local solar time because their
 * nodal precession matches the Earth's orbital rate. For a circular orbit that
 * requires `cos i = -(a / 12352 km)^3.5`; real element sets sit within a degree
 * of it. High-apogee orbits are excluded even when the inclination fits.
 */
export function isSunSynchronous(record: OmmRecord): boolean {
  const a = semiMajorAxisKm(record);
  if (a === null || !(a > 0)) return false;
  const range = altitudeRangeKm(record);
  if (!range || range.maxKm >= SSO_MAX_APOGEE_KM) return false;
  const cosInc = -Math.pow(a / SSO_REFERENCE_SEMI_MAJOR_KM, 3.5);
  if (cosInc < -1 || cosInc > 1) return false;
  const iSsoDeg = (Math.acos(cosInc) * 180) / Math.PI;
  return Math.abs(Number(record.INCLINATION) - iSsoDeg) <= SSO_INCLINATION_TOLERANCE_DEG;
}

/** Launch year from an international designator (`YYYY-NNNA`), else null. */
export function launchYear(record: OmmRecord): number | null {
  const match = /^(\d{4})-\d{3}/.exec(record.OBJECT_ID?.trim() ?? "");
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1957 && year <= 2100 ? year : null;
}

export function keplerianSummary(record: OmmRecord): KeplerianSummary | null {
  const range = altitudeRangeKm(record);
  if (!range) return null;
  const meanMotion = Number(record.MEAN_MOTION);
  const eccentricity = Number(record.ECCENTRICITY);
  const inclinationDeg = Number(record.INCLINATION);
  const raanDeg = Number(record.RA_OF_ASC_NODE);
  const argOfPericenterDeg = Number(record.ARG_OF_PERICENTER);
  const meanAnomalyDeg = Number(record.MEAN_ANOMALY);
  if (
    ![meanMotion, eccentricity, inclinationDeg, raanDeg, argOfPericenterDeg, meanAnomalyDeg].every(
      Number.isFinite
    )
  ) {
    return null;
  }
  const bstar = record.BSTAR === undefined ? Number.NaN : Number(record.BSTAR);
  return {
    regime: orbitRegime(record),
    periodMinutes: orbitalPeriodMinutes(record),
    apogeeKm: range.maxKm,
    perigeeKm: range.minKm,
    inclinationDeg,
    eccentricity,
    raanDeg,
    argOfPericenterDeg,
    meanAnomalyDeg,
    meanMotion,
    bstar: Number.isFinite(bstar) ? bstar : null
  };
}

// ---------------------------------------------------------------------------
// OMM record validation
//
// Shared by the CelesTrak cache, the API reader and the custom TLE/OMM
// importer. Lives here so client code can validate imported records without
// pulling in the Node cache module.
// ---------------------------------------------------------------------------

function isValidationObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumeric(value: unknown) {
  return (
    (typeof value === "number" || (typeof value === "string" && value.trim() !== "")) &&
    Number.isFinite(Number(value))
  );
}

export function isOmmRecord(value: unknown): value is OmmRecord {
  if (!isValidationObject(value) || typeof value.OBJECT_NAME !== "string" || typeof value.EPOCH !== "string") {
    return false;
  }
  if (!parseOmmEpoch(value.EPOCH)) return false;

  const required = [
    "NORAD_CAT_ID", "MEAN_MOTION", "ECCENTRICITY", "INCLINATION",
    "RA_OF_ASC_NODE", "ARG_OF_PERICENTER", "MEAN_ANOMALY"
  ];
  const optional = [
    "EPHEMERIS_TYPE", "ELEMENT_SET_NO", "REV_AT_EPOCH", "BSTAR",
    "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT"
  ];
  if (!required.every((key) => isNumeric(value[key]))) return false;
  if (!optional.every((key) => value[key] === undefined || isNumeric(value[key]))) return false;
  if (value.OBJECT_ID !== undefined && typeof value.OBJECT_ID !== "string") return false;
  if (value.CLASSIFICATION_TYPE !== undefined && typeof value.CLASSIFICATION_TYPE !== "string") {
    return false;
  }

  return Number.isInteger(Number(value.NORAD_CAT_ID)) && Number(value.NORAD_CAT_ID) > 0 &&
    Number(value.MEAN_MOTION) > 0 && Number(value.ECCENTRICITY) >= 0 &&
    Number(value.ECCENTRICITY) < 1;
}

export function isOmmArray(value: unknown): value is OmmRecord[] {
  return Array.isArray(value) && value.every(isOmmRecord);
}
