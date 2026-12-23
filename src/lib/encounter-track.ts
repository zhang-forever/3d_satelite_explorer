import {
  createSatrec, encounterFrame, stateAt,
  type EncounterFrame, type OmmRecord, type RendezvousScanHit
} from "./orbit";

export type EncounterWindow = 6 | 60 | 600;
export const TCA_INDEX = 60;

type EncounterPoint = {
  atMs: number;
  offsetKm: EncounterFrame["offsetKm"];
  distanceKm: number;
  speedKmS: number;
};

/**
 * Resolve every point in the primary's instantaneous RTN frame. Sample both
 * objects at the exact scan TCA, even if the scan stopped at a window edge.
 * A failed sample invalidates the path instead of drawing across a gap.
 */
export function sampleEncounterTrack(
  primary: OmmRecord,
  secondary: OmmRecord,
  hit: RendezvousScanHit,
  halfWindowSeconds: EncounterWindow
): EncounterPoint[] | null {
  const tca = Date.parse(hit.closestAt);
  if (!Number.isFinite(tca) || String(secondary.NORAD_CAT_ID) !== hit.noradId ||
      String(primary.NORAD_CAT_ID) === hit.noradId) return null;

  let a, b;
  try {
    a = createSatrec(primary);
    b = createSatrec(secondary);
  } catch {
    return null;
  }

  const track: EncounterPoint[] = [];
  const stepMs = halfWindowSeconds * 1000 / TCA_INDEX;
  for (let i = -TCA_INDEX; i <= TCA_INDEX; i++) {
    const atMs = tca + i * stepMs;
    const at = new Date(atMs);
    const first = stateAt(a, at);
    const second = stateAt(b, at);
    if (!first || !second) return null;
    const frame = encounterFrame(first, second);
    if (!frame) return null;
    const distanceKm = Math.hypot(...frame.offsetKm);
    const speedKmS = Math.hypot(...frame.velocityKmS);
    // The catalog may have refreshed since the scan. Compare the original
    // full-precision numbers before mixing new elements with an old TCA.
    if (i === 0 && !(Math.abs(distanceKm - hit.missDistanceKm) < 1e-6 &&
        Math.abs(speedKmS - hit.relativeSpeedKmS) < 1e-9)) return null;
    track.push({ atMs, offsetKm: frame.offsetKm, distanceKm, speedKmS });
  }
  return track;
}
