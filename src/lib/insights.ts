/**
 * Catalog-wide aggregates for the data-status page: counts by class/regime,
 * an altitude-band histogram and the largest loaded groups. Pure and memoized
 * by the caller on the indexed record set, so it never runs per clock tick.
 */
import type { RecordMeta } from "@/lib/explorer-types";
import type { ObjectClass, OrbitRegime } from "@/lib/orbit";

export const ALTITUDE_BANDS = [
  { id: "sub-400", label: "< 400 km", maxKm: 400 },
  { id: "400-600", label: "400–600 km", maxKm: 600 },
  { id: "600-1000", label: "600–1,000 km", maxKm: 1_000 },
  { id: "1000-2000", label: "1,000–2,000 km", maxKm: 2_000 },
  { id: "2000-20000", label: "2,000–20,000 km", maxKm: 20_000 },
  { id: "20000-37000", label: "20,000–37,000 km", maxKm: 37_000 },
  { id: "above-37000", label: "> 37,000 km", maxKm: Number.POSITIVE_INFINITY }
] as const;

export type CatalogInsights = {
  total: number;
  byClass: Record<ObjectClass, number>;
  byRegime: Record<OrbitRegime, number>;
  altitudeBands: Array<{ id: string; label: string; count: number }>;
  topGroups: Array<{ groupId: string; count: number }>;
};

export function summarizeCatalog(records: readonly RecordMeta[]): CatalogInsights {
  const byClass: Record<ObjectClass, number> = {
    payload: 0,
    debris: 0,
    rocket: 0,
    unknown: 0
  };
  const byRegime: Record<OrbitRegime, number> = { LEO: 0, MEO: 0, GEO: 0, HEO: 0 };
  const bandCounts = ALTITUDE_BANDS.map(() => 0);
  const groupCounts = new Map<string, number>();

  for (const record of records) {
    byClass[record.objectType] += 1;
    byRegime[record.regime] += 1;
    groupCounts.set(record.groupId, (groupCounts.get(record.groupId) ?? 0) + 1);
    const altitude = record.meanAltitudeKm;
    if (typeof altitude === "number" && Number.isFinite(altitude)) {
      const index = ALTITUDE_BANDS.findIndex((band) => altitude < band.maxKm);
      if (index >= 0) bandCounts[index] += 1;
    }
  }

  const topGroups = [...groupCounts.entries()]
    .map(([groupId, count]) => ({ groupId, count }))
    .sort((left, right) => right.count - left.count || left.groupId.localeCompare(right.groupId))
    .slice(0, 5);

  return {
    total: records.length,
    byClass,
    byRegime,
    altitudeBands: ALTITUDE_BANDS.map((band, index) => ({
      id: band.id,
      label: band.label,
      count: bandCounts[index]
    })),
    topGroups
  };
}
