/**
 * Observer-relative motion and radio Doppler helpers.
 *
 * Shares the topocentric look-angle geometry with the pass predictor
 * (`passes.lookAnglesFromEcf`) and adds what only an Earth-fixed velocity can
 * give: range rate, the Doppler shift, and the optical visibility state.
 */
import {
  degreesToRadians,
  eciToEcf,
  geodeticToEcf,
  gstime,
  propagate
} from "satellite.js";

import {
  EARTH_RADIUS_KM,
  createSatrec,
  eciVelocityToEcf,
  shadowFactor,
  sunDirectionEci,
  sunElevationDeg
} from "./orbit-elements";
import type { ObjectClass, OmmRecord } from "./orbit-types";
import { lookAnglesFromEcf, type ObserverLocation } from "./passes";

/** km/s. */
export const SPEED_OF_LIGHT_KM_S = 299_792.458;
/** Same civil-twilight threshold the pass predictor uses for "visible". */
export const DARK_SKY_SUN_ELEVATION_DEG = -6;

export type ObserverSite = ObserverLocation;

export type ObserverMotionLook = {
  azimuthDeg: number;
  elevationDeg: number;
  rangeKm: number;
  /** km/s, positive when the object is moving away from the observer. */
  rangeRateKmS: number;
  aboveHorizon: boolean;
};

export type ObserverObjectLook = ObserverMotionLook & {
  sunlit: boolean;
  sunElevationDeg: number;
  /** Above the horizon, sunlit, and the observer's sky is dark. */
  visibleNow: boolean;
};

/** One above-horizon object for the live sky view. */
export type SkyObject = ObserverMotionLook & {
  id: string;
  name: string;
  noradId: string;
  objectType: ObjectClass;
  groupId: string;
  sunlit: boolean;
  visible: boolean;
};

/** The subset of `PropagatedObject` the sky view reads from the scene store. */
export type SkySourceObject = {
  id: string;
  name: string;
  noradId: string;
  objectType: ObjectClass;
  groupId: string;
  positionKm: { x: number; y: number; z: number };
  /** Earth-fixed velocity in the renderer's scene basis, Earth radii/s. */
  sceneVel?: { x: number; y: number; z: number };
  /** Sunlight fraction, `0` umbra … `1` full sunlight. */
  light?: number;
  /** Binary fallback when a fixture predates the conical-shadow `light`. */
  inShadow?: boolean;
};

function observerRadians(observer: ObserverSite) {
  return {
    latitude: degreesToRadians(observer.latitudeDeg),
    longitude: degreesToRadians(observer.longitudeDeg),
    height: observer.heightKm ?? 0
  };
}

/** Line-of-sight velocity of an Earth-fixed state relative to a fixed observer. */
export function rangeRateKmS(
  observer: ObserverSite,
  satEcf: { x: number; y: number; z: number },
  satVelEcf: { x: number; y: number; z: number }
): number {
  const observerEcf = geodeticToEcf(observerRadians(observer));
  const rx = satEcf.x - observerEcf.x;
  const ry = satEcf.y - observerEcf.y;
  const rz = satEcf.z - observerEcf.z;
  const range = Math.sqrt(rx * rx + ry * ry + rz * rz);
  if (!(range > 0)) return 0;
  return (rx * satVelEcf.x + ry * satVelEcf.y + rz * satVelEcf.z) / range;
}

/** Propagate one OMM record and return its observer-relative appearance. */
export function lookAnglesAt(
  record: OmmRecord,
  observer: ObserverSite,
  at: Date
): ObserverObjectLook | null {
  let satrec: ReturnType<typeof createSatrec>;
  try {
    satrec = createSatrec(record);
  } catch {
    return null;
  }
  let result: ReturnType<typeof propagate>;
  try {
    result = propagate(satrec, at);
  } catch {
    return null;
  }
  if (!result || typeof result.position === "boolean" || typeof result.velocity === "boolean") {
    return null;
  }

  const gmst = gstime(at);
  const ecf = eciToEcf(result.position, gmst);
  const velEcf = eciVelocityToEcf(result.position, result.velocity, gmst);
  const angles = lookAnglesFromEcf(observer, ecf);
  if (!angles) return null;

  const sunlit = shadowFactor(result.position, sunDirectionEci(at)) > 0.5;
  const sunElev = sunElevationDeg(observer, at);
  const rangeRate = rangeRateKmS(observer, ecf, velEcf);
  return {
    ...angles,
    rangeRateKmS: rangeRate,
    aboveHorizon: angles.elevationDeg > 0,
    sunlit,
    sunElevationDeg: sunElev,
    visibleNow:
      angles.elevationDeg > 0 && sunlit && sunElev < DARK_SKY_SUN_ELEVATION_DEG
  };
}

/**
 * Frequency shift for a signal emitted at `frequencyHz`, in Hz. Positive when
 * the transmitter is approaching (blue-shifted), negative when receding.
 */
export function dopplerShiftHz(frequencyHz: number, rangeRate: number): number {
  if (!Number.isFinite(frequencyHz) || !Number.isFinite(rangeRate)) return 0;
  return -frequencyHz * (rangeRate / SPEED_OF_LIGHT_KM_S);
}

/** Observed frequency after the Doppler shift. */
export function dopplerShiftedHz(frequencyHz: number, rangeRate: number): number {
  return frequencyHz + dopplerShiftHz(frequencyHz, rangeRate);
}

/** Compact signed shift label: `+1.23 kHz`, `−420 Hz`, or `0 Hz`. */
export function formatDopplerShift(shiftHz: number): string {
  if (!Number.isFinite(shiftHz)) return "-";
  const sign = shiftHz > 0 ? "+" : shiftHz < 0 ? "−" : "";
  const magnitude = Math.abs(shiftHz);
  if (magnitude >= 1000) return `${sign}${(magnitude / 1000).toFixed(2)} kHz`;
  return `${sign}${Math.round(magnitude)} Hz`;
}

export function isSkyDark(sunElevation: number) {
  return sunElevation < DARK_SKY_SUN_ELEVATION_DEG;
}

/** Recover ECF km/s from the renderer's scene-basis velocity (Earth radii/s). */
function ecfVelocityFromScene(sceneVel?: { x: number; y: number; z: number }) {
  if (!sceneVel) return undefined;
  return {
    x: sceneVel.x * EARTH_RADIUS_KM,
    y: -sceneVel.z * EARTH_RADIUS_KM,
    z: sceneVel.y * EARTH_RADIUS_KM
  };
}

/**
 * Turn the renderer's current visible objects into above-horizon sky entries,
 * sorted by elevation (highest first). A cheap zenith-dot prefilter skips the
 * ~95 % of objects below the horizon before paying for full look angles.
 */
export function buildSkyObjects(
  objects: readonly SkySourceObject[],
  observer: ObserverSite,
  options: { darkSky: boolean; minElevationDeg?: number }
): SkyObject[] {
  const minElevationDeg = options.minElevationDeg ?? 0;
  const observerRad = observerRadians(observer);
  const observerEcf = geodeticToEcf(observerRad);
  const sinLat = Math.sin(observerRad.latitude);
  const cosLat = Math.cos(observerRad.latitude);
  const sinLon = Math.sin(observerRad.longitude);
  const cosLon = Math.cos(observerRad.longitude);
  // Local geodetic "up" in ECF: the horizon-plane normal.
  const upX = cosLat * cosLon;
  const upY = cosLat * sinLon;
  const upZ = sinLat;
  // Generous margin so the prefilter never drops a barely-above-horizon object.
  const minSin = Math.sin(degreesToRadians(Math.max(minElevationDeg, 0)) - 0.02);

  const items: SkyObject[] = [];
  for (const object of objects) {
    const dx = object.positionKm.x - observerEcf.x;
    const dy = object.positionKm.y - observerEcf.y;
    const dz = object.positionKm.z - observerEcf.z;
    const distanceSq = dx * dx + dy * dy + dz * dz;
    if (!(distanceSq > 0)) continue;
    if ((dx * upX + dy * upY + dz * upZ) / Math.sqrt(distanceSq) < minSin) continue;

    const angles = lookAnglesFromEcf(observer, object.positionKm);
    if (!angles || angles.elevationDeg < minElevationDeg) continue;
    const velEcf = ecfVelocityFromScene(object.sceneVel);
    const sunlit = (object.light ?? (object.inShadow ? 0 : 1)) > 0.5;
    items.push({
      ...angles,
      rangeRateKmS: velEcf ? rangeRateKmS(observer, object.positionKm, velEcf) : 0,
      aboveHorizon: angles.elevationDeg > 0,
      id: object.id,
      name: object.name,
      noradId: object.noradId,
      objectType: object.objectType,
      groupId: object.groupId,
      sunlit,
      visible: sunlit && options.darkSky
    });
  }
  items.sort((left, right) => right.elevationDeg - left.elevationDeg);
  return items;
}
