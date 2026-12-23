import { describe, expect, it } from "vitest";
import { propagate } from "satellite.js";
import { createSatrec, scanRendezvous, vectorDistance, type OmmRecord } from "@/lib/orbit";
import { sampleEncounterTrack } from "@/lib/encounter-track";

const primary: OmmRecord = {
  OBJECT_NAME: "PRIMARY", NORAD_CAT_ID: 25544, EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49001185, ECCENTRICITY: 0.00070642, INCLINATION: 51.632,
  RA_OF_ASC_NODE: 187.5201, ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 0
};
const secondary = { ...primary, OBJECT_NAME: "SECONDARY", NORAD_CAT_ID: 99999, INCLINATION: 70 };
const start = new Date(Date.parse(primary.EPOCH + "Z") - 150_000);
const [hit] = scanRendezvous(primary, [{ groupId: "test", record: secondary }], start,
  { windowHours: 1 / 6, stepMinutes: 5, hitMaxDistanceKm: 10 });

describe("close-approach replay", () => {
  it.each([6, 60, 600] as const)("samples both sides of TCA over ±%i s", (halfWindow) => {
    const track = sampleEncounterTrack(primary, secondary, hit, halfWindow)!;
    const tca = Date.parse(hit.closestAt);
    expect(track).toHaveLength(121);
    expect(track[0].atMs).toBe(tca - halfWindow * 1000);
    expect(track[120].atMs).toBe(tca + halfWindow * 1000);
    expect(track[60].atMs).toBe(tca);
    expect(track[60].offsetKm).toEqual(hit.frame!.offsetKm);
    expect(track[60].distanceKm).toBeCloseTo(hit.missDistanceKm, 8);
    expect(track[60].speedKmS).toBeCloseTo(hit.relativeSpeedKmS, 8);
    for (const point of [track[0], track[120]]) {
      const date = new Date(point.atMs);
      const a = propagate(createSatrec(primary), date)!;
      const b = propagate(createSatrec(secondary), date)!;
      expect(point.distanceKm).toBeCloseTo(vectorDistance(a.position, b.position), 8);
    }
  });

  it("rejects invalid records, mismatched objects and stale scan geometry", () => {
    expect(sampleEncounterTrack(primary, secondary, { ...hit, closestAt: "bad" }, 60)).toBeNull();
    expect(sampleEncounterTrack(primary, { ...secondary, EPOCH: "bad" }, hit, 60)).toBeNull();
    expect(sampleEncounterTrack(primary, primary, hit, 60)).toBeNull();
    expect(sampleEncounterTrack(primary, secondary, { ...hit, noradId: "123" }, 60)).toBeNull();
    expect(sampleEncounterTrack(primary, { ...secondary, MEAN_ANOMALY: 40 }, hit, 60)).toBeNull();
  });
});
