import { describe, expect, it } from "vitest";
import { scanRendezvous } from "@/lib/orbit";
import type { OmmRecord } from "@/lib/orbit";

/**
 * Two circular LEO satellites in planes 103 degrees apart, timed to reach the
 * shared node line at the same instant. Both are at the same point at
 * 05:00:00Z, which sits halfway between the 5-minute coarse samples at
 * 04:57:30Z and 05:02:30Z; the relative speed there is ~12 km/s.
 *
 * The mean anomalies below were solved offline against satellite.js so the
 * SGP4 short-period terms line up (miss a few metres). The point of the test is
 * the search: a coarse-only scan, which only looks at the 5-minute samples,
 * sees ~1800 km and misses the encounter entirely.
 */
const primary: OmmRecord = {
  OBJECT_NAME: "TEST PRIMARY",
  OBJECT_ID: "1998-067A",
  NORAD_CAT_ID: 25544,
  EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.0000001,
  INCLINATION: 51.632,
  RA_OF_ASC_NODE: 187.5201,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 313.492,
  BSTAR: 0,
  MEAN_MOTION_DOT: 0,
  MEAN_MOTION_DDOT: 0
};

const crossing: OmmRecord = {
  ...primary,
  OBJECT_NAME: "CROSSING",
  NORAD_CAT_ID: 99999,
  RA_OF_ASC_NODE: 7.5201,
  MEAN_ANOMALY: 133.29437587667064
};

const START = new Date("2026-04-28T04:57:30.000Z");
const COARSE_SAMPLE_END = START.getTime() + 300_000;

describe("scanRendezvous refinement", () => {
  it("catches a fast crossing that falls between two coarse samples", () => {
    const hits = scanRendezvous(primary, [{ groupId: "test", record: crossing }], START, {
      windowHours: 5 / 60,
      stepMinutes: 5,
      hitMaxDistanceKm: 20
    });

    expect(hits).toHaveLength(1);
    expect(hits[0].missDistanceKm).toBeLessThan(2);
    expect(hits[0].relativeSpeedKmS).toBeGreaterThan(10);

    const closestAt = Date.parse(hits[0].closestAt);
    expect(closestAt).toBeGreaterThan(START.getTime());
    expect(closestAt).toBeLessThan(COARSE_SAMPLE_END);
    expect(closestAt - START.getTime()).toBeGreaterThan(60_000);
    expect(COARSE_SAMPLE_END - closestAt).toBeGreaterThan(60_000);
  });

  it("still rejects a pair that never comes within the cutoff", () => {
    const far = { ...crossing, MEAN_ANOMALY: Number(crossing.MEAN_ANOMALY) + 180 };
    const hits = scanRendezvous(primary, [{ groupId: "test", record: far }], START, {
      windowHours: 5 / 60,
      stepMinutes: 5,
      hitMaxDistanceKm: 20
    });

    expect(hits).toEqual([]);
  });
});
