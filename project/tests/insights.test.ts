import { describe, expect, it } from "vitest";

import type { RecordMeta } from "@/lib/explorer-types";
import { summarizeCatalog } from "@/lib/insights";

function meta(
  id: string,
  overrides: Partial<RecordMeta> = {}
): RecordMeta {
  return {
    id,
    name: `SAT ${id}`,
    objectId: null,
    noradId: id,
    epoch: "2026-09-30T00:00:00Z",
    objectType: "payload",
    groupId: "active",
    regime: "LEO",
    inclinationDeg: 51.6,
    isSso: false,
    launchYear: 2020,
    meanAltitudeKm: 420,
    ...overrides
  };
}

describe("summarizeCatalog", () => {
  it("counts classes, regimes, altitude bands and top groups", () => {
    const records = [
      meta("1", { meanAltitudeKm: 350, groupId: "active" }),
      meta("2", { meanAltitudeKm: 550, groupId: "starlink", objectType: "payload" }),
      meta("3", { meanAltitudeKm: 1200, groupId: "starlink", objectType: "debris", regime: "MEO" }),
      meta("4", { meanAltitudeKm: 35786, groupId: "geo", regime: "GEO" }),
      meta("5", { meanAltitudeKm: 45000, groupId: "active", objectType: "rocket", regime: "HEO" }),
      meta("6", { meanAltitudeKm: null, groupId: "science", objectType: "unknown" })
    ];
    const insights = summarizeCatalog(records);
    expect(insights.total).toBe(6);
    expect(insights.byClass).toEqual({ payload: 3, debris: 1, rocket: 1, unknown: 1 });
    expect(insights.byRegime).toEqual({ LEO: 3, MEO: 1, GEO: 1, HEO: 1 });
    expect(insights.altitudeBands.map((band) => band.count)).toEqual([1, 1, 0, 1, 0, 1, 1]);

    const second = insights.altitudeBands[1];
    expect(second.label).toBe("400–600 km");
    expect(insights.topGroups[0]).toEqual({ groupId: "active", count: 2 });
    // Ties break by group id so the panel never reshuffles between renders.
    expect(insights.topGroups.slice(0, 3)).toEqual([
      { groupId: "active", count: 2 },
      { groupId: "starlink", count: 2 },
      { groupId: "geo", count: 1 }
    ]);
  });

  it("handles an empty catalog", () => {
    const insights = summarizeCatalog([]);
    expect(insights.total).toBe(0);
    expect(insights.topGroups).toEqual([]);
    expect(insights.altitudeBands.every((band) => band.count === 0)).toBe(true);
  });
});
