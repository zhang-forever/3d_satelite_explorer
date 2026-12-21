/**
 * Low-precision Sun and Moon ephemerides for the observer sky view.
 *
 * Positions are good to a few arc-minutes for the Moon and a fraction of a
 * degree for the Sun — plenty for drawing markers on an all-sky dome and
 * reporting phase/twilight context. Everything works from the same Julian date
 * convention as `orbit-elements.sunDirectionEci`.
 */
import { ecfToLookAngles, eciToEcf, gstime, radiansToDegrees } from "satellite.js";

import {
  sunDirectionEci,
  sunElevationDeg,
  type Vector3
} from "./orbit-elements";

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const UNIX_EPOCH_JD = 2440587.5;
const J2000_JD = 2451545.0;
const MS_PER_DAY = 86_400_000;
/** Default far-field distance for direction-only markers. */
const DIRECTION_SCALE_KM = 1e6;
/** One astronomical unit (km) — matches `sunElevationDeg` so both agree. */
const AU_KM = 149_597_870.7;

export type ObserverSiteLike = {
  latitudeDeg: number;
  longitudeDeg: number;
  heightKm?: number;
};

export type SkyBody = {
  azimuthDeg: number;
  elevationDeg: number;
};

export type MoonSkyInfo = SkyBody & {
  /** Illuminated fraction of the lunar disk, 0 (new) … 1 (full). */
  illumination: number;
  /** True while the illuminated limb is growing (until full moon). */
  waxing: boolean;
  distanceKm: number;
};

function normalizeDeg(deg: number) {
  return ((deg % 360) + 360) % 360;
}

function daysSinceJ2000(date: Date) {
  return date.getTime() / MS_PER_DAY + UNIX_EPOCH_JD - J2000_JD;
}

function sunEclipticLongitudeDeg(days: number) {
  const sun = sunDirectionEci(new Date((days + J2000_JD - UNIX_EPOCH_JD) * MS_PER_DAY));
  const obliquity = (23.4393 - 3.563e-7 * days) * DEG;
  return normalizeDeg(Math.atan2(sun.y / Math.cos(obliquity), sun.x) * RAD);
}

type MoonPosition = {
  eciDirection: Vector3;
  distanceKm: number;
  eclipticLongitudeDeg: number;
};

/**
 * Geocentric Moon position from the truncated Meeus series (principal
 * perturbation terms). Accuracy is roughly a few arc-minutes, which is well
 * inside the marker resolution.
 */
export function moonPositionEci(date: Date): MoonPosition {
  const d = daysSinceJ2000(date);
  // Mean arguments, degrees.
  const L = 218.316 + 13.176396 * d; // mean longitude
  const M = 134.963 + 13.064993 * d; // mean anomaly
  const D = 297.850 + 12.190749 * d; // mean elongation
  const F = 93.272 + 13.22935 * d; // argument of latitude

  // Ecliptic longitude / latitude perturbations (principal terms).
  const sunMeanAnomaly = 357.529 + 0.98560028 * d;
  const longitude =
    L +
    6.289 * Math.sin(M * DEG) +
    1.274 * Math.sin((2 * D - M) * DEG) +
    0.658 * Math.sin(2 * D * DEG) +
    0.214 * Math.sin(2 * M * DEG) -
    0.186 * Math.sin(sunMeanAnomaly * DEG) -
    0.114 * Math.sin(2 * F * DEG);
  const latitude =
    5.128 * Math.sin(F * DEG) +
    0.281 * Math.sin((M + F) * DEG) -
    0.278 * Math.sin((F - M) * DEG) -
    0.173 * Math.sin((F - 2 * D) * DEG);

  const distanceKm =
    385000.56 -
    20905.355 * Math.cos(M * DEG) -
    3699.111 * Math.cos((2 * D - M) * DEG) -
    2955.968 * Math.cos(2 * D * DEG) -
    569.925 * Math.cos(2 * M * DEG) +
    246.158 * Math.cos((2 * M - 2 * D) * DEG) -
    204.586 * Math.cos(sunMeanAnomaly * DEG);

  // Ecliptic (λ, β) → equatorial unit vector.
  const obliquity = (23.4393 - 3.563e-7 * d) * DEG;
  const cosBeta = Math.cos(latitude * DEG);
  const sinBeta = Math.sin(latitude * DEG);
  const cosLambda = Math.cos(longitude * DEG);
  const sinLambda = Math.sin(longitude * DEG);
  return {
    eciDirection: {
      x: cosBeta * cosLambda,
      y: cosBeta * sinLambda * Math.cos(obliquity) - sinBeta * Math.sin(obliquity),
      z: cosBeta * sinLambda * Math.sin(obliquity) + sinBeta * Math.cos(obliquity)
    },
    distanceKm,
    eclipticLongitudeDeg: normalizeDeg(longitude)
  };
}

/** Observer look angles for an ECI direction vector (Sun, Moon, …). */
export function lookAnglesForDirection(
  observer: ObserverSiteLike,
  eciDirection: Vector3,
  date: Date,
  distanceKm = DIRECTION_SCALE_KM
): SkyBody | null {
  const magnitude = Math.hypot(eciDirection.x, eciDirection.y, eciDirection.z);
  if (!(magnitude > 0)) return null;
  const scale = distanceKm / magnitude;
  const ecf = eciToEcf(
    {
      x: eciDirection.x * scale,
      y: eciDirection.y * scale,
      z: eciDirection.z * scale
    },
    gstime(date)
  );
  const angles = ecfToLookAngles(
    {
      latitude: observer.latitudeDeg * DEG,
      longitude: observer.longitudeDeg * DEG,
      height: observer.heightKm ?? 0
    },
    ecf
  );
  if (!Number.isFinite(angles.azimuth) || !Number.isFinite(angles.elevation)) return null;
  return {
    azimuthDeg: normalizeDeg(radiansToDegrees(angles.azimuth)),
    elevationDeg: radiansToDegrees(angles.elevation)
  };
}

/** Sun azimuth/elevation from the same solar ephemeris as the globe. */
export function sunLookAngles(observer: ObserverSiteLike, date: Date): SkyBody | null {
  return lookAnglesForDirection(observer, sunDirectionEci(date), date, AU_KM);
}

/** Moon look angles plus illuminated fraction and waxing/waning state. */
export function moonSkyInfo(observer: ObserverSiteLike, date: Date): MoonSkyInfo | null {
  const moon = moonPositionEci(date);
  const look = lookAnglesForDirection(observer, moon.eciDirection, date, moon.distanceKm);
  if (!look) return null;
  const sun = sunDirectionEci(date);
  const cosElongation = Math.max(
    -1,
    Math.min(1, moon.eciDirection.x * sun.x + moon.eciDirection.y * sun.y + moon.eciDirection.z * sun.z)
  );
  const sunLongitude = sunEclipticLongitudeDeg(daysSinceJ2000(date));
  const separation = normalizeDeg(moon.eclipticLongitudeDeg - sunLongitude);
  return {
    ...look,
    illumination: (1 - cosElongation) / 2,
    waxing: separation < 180,
    distanceKm: moon.distanceKm
  };
}

/** Re-export so callers can label the observer's sky state without extra imports. */
export function sunAltitudeDeg(observer: ObserverSiteLike, date: Date) {
  return sunElevationDeg(observer, date);
}
