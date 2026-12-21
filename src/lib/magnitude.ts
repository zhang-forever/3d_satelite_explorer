/**
 * Predicted visual magnitude for notable satellites.
 *
 * CelesTrak OMM carries no brightness data, so a small curated table of
 * standard magnitudes (at 1000 km, full phase) covers the objects skywatchers
 * actually go outside to see. Estimates are for planning only: tumbling bodies,
 * specular flashes and attitude changes can shift real brightness by several
 * magnitudes. Everything outside the table reports `null`, never a guess.
 */
import {
  ecfToEci,
  geodeticToEcf,
  gstime,
  propagate
} from "satellite.js";

import { createSatrec, sunDirectionEci } from "@/lib/orbit-elements";
import type { OmmRecord } from "@/lib/orbit-types";
import type { ObserverLocation, PassWindow } from "@/lib/passes";

export type NotableObject = {
  /** NORAD catalog number as a string, matching `OmmRecord.NORAD_CAT_ID`. */
  noradId: string;
  name: string;
  /**
   * Intrinsic magnitude at 1000 km range and 50% illumination (phase angle
   * 90°), the Heavens-Above convention (smaller = brighter).
   */
  stdMag: number;
  confidence?: "high" | "medium" | "low";
  note?: string;
};

/**
 * Curated notable objects that are routinely visible from the ground.
 * Standard magnitudes come from Heavens-Above satellite pages (1000 km, 50%
 * illuminated); entries without a published value are marked low confidence
 * and are bus/class estimates. Ids absent from the loaded catalogs are simply
 * ignored at runtime.
 */
export const NOTABLE_OBJECTS: NotableObject[] = [
  { noradId: "25544", name: "ISS (ZARYA)", stdMag: -1.8, confidence: "high" },
  { noradId: "48274", name: "CSS (TIANHE)", stdMag: 0.0, confidence: "medium", note: "Attitude-dependent" },
  { noradId: "20580", name: "HST", stdMag: 2.2, confidence: "high", note: "Can flare from foil/arrays" },
  { noradId: "53807", name: "BLUEWALKER 3", stdMag: 3.5, confidence: "medium", note: "Large flat array; very variable" },
  { noradId: "59588", name: "ACS3", stdMag: 2.0, confidence: "medium", note: "Solar sail; strongly attitude-dependent" },
  { noradId: "25867", name: "CXO (CHANDRA)", stdMag: 3.2, confidence: "high" },
  { noradId: "25989", name: "XMM-NEWTON", stdMag: 4.2, confidence: "high" },
  { noradId: "27424", name: "AQUA", stdMag: 4.7, confidence: "high" },
  { noradId: "38771", name: "METOP-B", stdMag: 4.7, confidence: "high", note: "Large array can glint" },
  { noradId: "43689", name: "METOP-C", stdMag: 4.7, confidence: "low", note: "Estimated from Metop-B bus" },
  { noradId: "36036", name: "SMOS", stdMag: 6.2, confidence: "high", note: "Faint; binocular object" },
  { noradId: "43013", name: "NOAA 20 (JPSS-1)", stdMag: 5.2, confidence: "low", note: "Bus/class estimate" },
  { noradId: "101512", name: "SHENZHOU-24", stdMag: 2.2, confidence: "low", note: "Shenzhou-class estimate" },
  { noradId: "69049", name: "TIANZHOU-10", stdMag: 2.5, confidence: "low", note: "Cargo-vehicle estimate" },
  { noradId: "100882", name: "CREW DRAGON 13", stdMag: 3.5, confidence: "low", note: "Dragon-class estimate" },
  { noradId: "101527", name: "CYGNUS NG-25", stdMag: 5.0, confidence: "low", note: "Cygnus-class estimate" }
];

export const NOTABLE_BY_NORAD = new Map(
  NOTABLE_OBJECTS.map((object) => [object.noradId, object])
);

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** Lambertian sphere phase function (1 at full phase, 0 at new phase). */
export function lambertPhaseFunction(phaseAngleRad: number): number {
  const a = Math.min(Math.PI, Math.max(0, phaseAngleRad));
  return (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;
}

/**
 * Apparent magnitude from the 1000 km / 50%-illuminated standard magnitude
 * (Heavens-Above convention): inverse-square dimming with range plus the
 * Lambertian phase loss relative to phase angle 90°, where Φ(π/2) = 1/π.
 */
export function apparentMagnitude(
  stdMag: number,
  rangeKm: number,
  phaseAngleRad: number
): number | null {
  if (!Number.isFinite(stdMag) || !(rangeKm > 0)) return null;
  const phase = lambertPhaseFunction(phaseAngleRad);
  if (!(phase > 0.002)) return null;
  return stdMag + 5 * Math.log10(rangeKm / 1000) - 2.5 * Math.log10(Math.PI * phase);
}

export type MagnitudeEstimate = {
  magnitude: number;
  rangeKm: number;
  /** Satellite–observer–Sun phase angle, degrees (0 = fully lit). */
  phaseAngleDeg: number;
};

/**
 * Estimate the brightness of one OMM object from an observer at `at`.
 * Returns null for unpropagatable records, missing observer geometry or an
 * object without a curated standard magnitude.
 */
export function estimateMagnitude(
  record: OmmRecord,
  observer: ObserverLocation,
  at: Date
): MagnitudeEstimate | null {
  const notable = NOTABLE_BY_NORAD.get(String(record.NORAD_CAT_ID));
  if (!notable) return null;
  let satrec: ReturnType<typeof createSatrec>;
  try {
    satrec = createSatrec(record);
  } catch {
    return null;
  }
  let state: ReturnType<typeof propagate>;
  try {
    state = propagate(satrec, at);
  } catch {
    return null;
  }
  if (!state || typeof state.position === "boolean") return null;

  const gmst = gstime(at);
  const observerEcf = geodeticToEcf({
    latitude: observer.latitudeDeg * DEG,
    longitude: observer.longitudeDeg * DEG,
    height: observer.heightKm ?? 0
  });
  // Convert the observer's Earth-fixed position into the same ECI frame as the
  // satellite state. `ecfToEci` is the exact inverse of `eciToEcf`.
  const observerEci = ecfToEci(observerEcf, gmst);
  const dx = observerEci.x - state.position.x;
  const dy = observerEci.y - state.position.y;
  const dz = observerEci.z - state.position.z;
  const rangeKm = Math.hypot(dx, dy, dz);
  if (!(rangeKm > 0)) return null;

  const sun = sunDirectionEci(at);
  const cosPhase = Math.min(
    1,
    Math.max(-1, (dx * sun.x + dy * sun.y + dz * sun.z) / rangeKm)
  );
  const phaseAngleRad = Math.acos(cosPhase);
  const magnitude = apparentMagnitude(notable.stdMag, rangeKm, phaseAngleRad);
  if (magnitude === null) return null;
  return { magnitude, rangeKm, phaseAngleDeg: phaseAngleRad * RAD };
}

/** Estimate brightness at the highest point of a predicted pass. */
export function estimatePassMagnitude(
  record: OmmRecord,
  observer: ObserverLocation,
  pass: PassWindow
): MagnitudeEstimate | null {
  const at = new Date(pass.peakAt);
  if (!Number.isFinite(at.getTime())) return null;
  return estimateMagnitude(record, observer, at);
}

/** Display helper: `−1.8 mag` / `+4.2 mag`, one decimal place. */
export function formatMagnitude(mag: number): string {
  if (!Number.isFinite(mag)) return "-";
  const rounded = Math.round(mag * 10) / 10;
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
  return `${sign}${Math.abs(rounded).toFixed(1)} mag`;
}
