import { describe, expect, it } from "vitest";

import { scanRendezvous } from "@/lib/orbit";
import type { OmmRecord } from "@/lib/orbit";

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
  OBJECT_NAME: "CROSSING OBJECT",
  NORAD_CAT_ID: 99999,
  RA_OF_ASC_NODE: 7.5201,
  MEAN_ANOMALY: 133.29437587667064
};

const start = new Date("2026-04-28T04:57:30.000Z");
const options = {
  windowHours: 5 / 60,
  stepMinutes: 5,
  hitMaxDistanceKm: 20
};

describe("rendezvous class filter", () => {
  it("tags hits with the secondary object's class", () => {
    const hits = scanRendezvous(primary, [{ groupId: "test", record: crossing }], start, options);
    expect(hits).toHaveLength(1);
    expect(hits[0].objectType).toBe("payload");
  });

  it("skips secondaries of other classes without running the sweep", () => {
    const payloadOnly = scanRendezvous(
      primary,
      [{ groupId: "test", record: crossing }],
      start,
      { ...options, secondaryTypes: ["payload"] }
    );
    const debrisOnly = scanRendezvous(
      primary,
      [{ groupId: "test", record: crossing }],
      start,
      { ...options, secondaryTypes: ["debris"] }
    );
    expect(payloadOnly).toHaveLength(1);
    expect(debrisOnly).toEqual([]);
  });

  it("filters by the name-derived class of the secondary", () => {
    const debris = { ...crossing, OBJECT_NAME: "CROSSING DEBRIS" };
    const hit = scanRendezvous(
      primary,
      [{ groupId: "test", record: debris }],
      start,
      { ...options, secondaryTypes: ["debris"] }
    );
    expect(hit).toHaveLength(1);
    expect(hit[0].objectType).toBe("debris");
    expect(
      scanRendezvous(primary, [{ groupId: "test", record: debris }], start, {
        ...options,
        secondaryTypes: ["payload"]
      })
    ).toEqual([]);
  });
});
