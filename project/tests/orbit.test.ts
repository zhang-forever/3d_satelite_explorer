import { describe, expect, it, vi } from "vitest";
import { eciToEcf, gstime, propagate } from "satellite.js";
import {
  allocatePropagationBuffers,
  altitudeRangeKm,
  calculateRendezvous,
  createSatrec,
  dataAgeHours,
  dedupeByNorad,
  EARTH_RADIUS_KM,
  EARTH_ROTATION_RAD_PER_SEC,
  eciVelocityToEcf,
  isInEarthShadow,
  isSunSynchronous,
  keplerianSummary,
  launchYear,
  nextIlluminationTransition,
  objectClass,
  orbitRegime,
  orbitalPeriodMinutes,
  PROPAGATION_VALID,
  propagateBatch,
  propagateOmm,
  quantizeDown,
  sampleOrbitTrack,
  scanRendezvous,
  shadowFactor,
  sunDirectionEci,
  sunDirectionScene,
  sunElevationDeg,
  type OmmRecord
} from "@/lib/orbit";

/**
 * Wraps `propagate` in a spy for the call-count assertions; every call still
 * runs the real SGP4 implementation, so the other suites are unaffected.
 */
vi.mock("satellite.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("satellite.js")>();
  return { ...original, propagate: vi.fn(original.propagate) };
});

const iss: OmmRecord = {
  OBJECT_NAME: "ISS (ZARYA)",
  OBJECT_ID: "1998-067A",
  EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.00070642,
  INCLINATION: 51.632,
  RA_OF_ASC_NODE: 187.5201,
  ARG_OF_PERICENTER: 359.4554,
  MEAN_ANOMALY: 0.6426,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: "U",
  NORAD_CAT_ID: 25544,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 56400,
  BSTAR: 0.00015976466,
  MEAN_MOTION_DOT: 0.00008365,
  MEAN_MOTION_DDOT: 0
};

describe("orbit utilities", () => {
  it("propagates an OMM JSON record into valid geodetic coordinates", () => {
    const propagated = propagateOmm(iss, new Date("2026-04-28T05:00:00.000Z"), "stations");

    expect(propagated).not.toBeNull();
    expect(propagated?.latitude).toBeGreaterThanOrEqual(-90);
    expect(propagated?.latitude).toBeLessThanOrEqual(90);
    expect(propagated?.longitude).toBeGreaterThanOrEqual(-180);
    expect(propagated?.longitude).toBeLessThanOrEqual(180);
    expect(propagated?.altitudeKm).toBeGreaterThan(350);
    expect(propagated?.altitudeKm).toBeLessThan(500);
    expect(propagated?.speedKmS).toBeGreaterThan(7);
    expect(propagated?.speedKmS).toBeLessThan(8);
  });

  it("samples a bounded future track for the selected object", () => {
    const track = sampleOrbitTrack(iss, new Date("2026-04-28T05:00:00.000Z"), "stations");
    const first = track[0].scene;
    const last = track[track.length - 1].scene;
    const closingDistance = Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z);

    expect(track.length).toBeGreaterThan(80);
    expect(track.length).toBeLessThanOrEqual(241);
    expect(closingDistance).toBeLessThan(0.08);
    expect(orbitalPeriodMinutes(iss)).toBeGreaterThan(90);
    expect(orbitalPeriodMinutes(iss)).toBeLessThan(100);
  });

  it("classifies debris and computes data age defensively", () => {
    expect(objectClass({ ...iss, OBJECT_NAME: "FENGYUN 1C DEB" })).toBe("debris");
    expect(dataAgeHours("not-a-date")).toBeNull();
  });

  it("computes closest approach between two specified objects", () => {
    const result = calculateRendezvous(
      iss,
      { ...iss, OBJECT_NAME: "POISK", NORAD_CAT_ID: 36086 },
      new Date("2026-04-28T05:00:00.000Z"),
      { windowHours: 1, stepMinutes: 5, refinementSeconds: 30 }
    );

    expect(result).not.toBeNull();
    expect(result?.primaryId).toBe("25544");
    expect(result?.secondaryId).toBe("36086");
    expect(result?.missDistanceKm).toBeLessThan(0.01);
    expect(result?.relativeSpeedKmS).toBeLessThan(0.01);
    expect(result?.samples).toBeGreaterThan(10);
  });

  it("returns null for malformed orbital records", () => {
    const bad = { ...iss, MEAN_MOTION: "not-a-number" };
    expect(propagateOmm(bad, new Date("2026-04-28T05:00:00.000Z"), "stations")).toBeNull();
  });

  it("estimates altitude range from mean motion and eccentricity", () => {
    const range = altitudeRangeKm(iss);
    expect(range).not.toBeNull();
    expect(range?.minKm).toBeGreaterThan(380);
    expect(range?.maxKm).toBeLessThan(440);
    expect(range?.maxKm).toBeGreaterThanOrEqual(range?.minKm ?? 0);
  });

  it("scans secondaries against a primary and pre-filters by altitude", () => {
    const twin: OmmRecord = { ...iss, OBJECT_NAME: "ISS TWIN", NORAD_CAT_ID: 99999 };
    const geoLike: OmmRecord = {
      ...iss,
      OBJECT_NAME: "GEO_FAR",
      NORAD_CAT_ID: 88888,
      MEAN_MOTION: 1.0027,
      ECCENTRICITY: 0.0001
    };
    const hits = scanRendezvous(
      iss,
      [
        { groupId: "stations", record: twin },
        { groupId: "geo", record: geoLike }
      ],
      new Date("2026-04-28T05:00:00.000Z"),
      { windowHours: 2, stepMinutes: 5, refinementSeconds: 30, hitMaxDistanceKm: 50 }
    );

    expect(hits.length).toBe(1);
    expect(hits[0].noradId).toBe("99999");
    expect(hits[0].missDistanceKm).toBeLessThan(0.5);
  });

  it("dedupes duplicate NORAD entries and skips stale TLEs in scans", () => {
    const twin: OmmRecord = { ...iss, OBJECT_NAME: "ISS TWIN", NORAD_CAT_ID: 99999 };
    const duplicatePrimary: OmmRecord = { ...iss };
    const stale: OmmRecord = {
      ...iss,
      OBJECT_NAME: "ISS STALE",
      NORAD_CAT_ID: 77777,
      EPOCH: "2025-01-01T00:00:00.000"
    };
    const hits = scanRendezvous(
      iss,
      [
        { groupId: "stations", record: duplicatePrimary },
        { groupId: "stations", record: twin },
        { groupId: "stations", record: twin },
        { groupId: "stations", record: stale }
      ],
      new Date("2026-04-28T05:00:00.000Z"),
      { windowHours: 2, stepMinutes: 5, refinementSeconds: 30, hitMaxDistanceKm: 50 }
    );

    expect(hits.length).toBe(1);
    expect(hits[0].noradId).toBe("99999");
  });

  it("reports scan progress against the secondary count", () => {
    const twin: OmmRecord = { ...iss, OBJECT_NAME: "ISS TWIN", NORAD_CAT_ID: 99999 };
    const seen: Array<[number, number]> = [];

    scanRendezvous(
      iss,
      [{ groupId: "stations", record: twin }],
      new Date("2026-04-28T05:00:00.000Z"),
      { windowHours: 1, stepMinutes: 5, refinementSeconds: 30, hitMaxDistanceKm: 50 },
      (done, total) => seen.push([done, total])
    );

    expect(seen.at(-1)).toEqual([1, 1]);
  });

  it("dedupes rows that share a NORAD id, keeping the first occurrence", () => {
    const rows = [
      { groupId: "active", record: iss },
      { groupId: "starlink", record: { ...iss } },
      { groupId: "stations", record: { ...iss, NORAD_CAT_ID: 36086, OBJECT_NAME: "POISK" } }
    ];

    const unique = dedupeByNorad(rows);

    expect(unique).toHaveLength(2);
    expect(unique[0].groupId).toBe("active");
    expect(unique[1].record.NORAD_CAT_ID).toBe(36086);
  });

  it("snaps timestamps down to a fixed grid", () => {
    expect(quantizeDown(12_345, 5_000)).toBe(10_000);
    expect(quantizeDown(10_000, 5_000)).toBe(10_000);
    expect(quantizeDown(14_999, 5_000)).toBe(10_000);
    expect(quantizeDown(15_000, 5_000)).toBe(15_000);
    expect(Number.isNaN(quantizeDown(Number.NaN, 5_000))).toBe(true);
  });

  it("propagates a set into reusable buffers, matching the single-object path", () => {
    const at = new Date("2026-04-28T05:00:00.000Z");
    const twin: OmmRecord = { ...iss, OBJECT_NAME: "ISS TWIN", NORAD_CAT_ID: 99999 };
    const satrecs = [createSatrec(iss), createSatrec(twin), null];
    const sink = allocatePropagationBuffers(satrecs.length);

    const valid = propagateBatch(satrecs, at, sink);
    const single = propagateOmm(iss, at, "stations");

    expect(valid).toBe(2);
    expect(sink.flags[2]).toBe(0);
    expect(sink.flags[0] & PROPAGATION_VALID).toBe(PROPAGATION_VALID);
    expect(single).not.toBeNull();
    expect(sink.geo[0]).toBeCloseTo(single!.latitude, 3);
    expect(sink.geo[1]).toBeCloseTo(single!.longitude, 3);
    expect(sink.geo[2]).toBeCloseTo(single!.altitudeKm, 1);
    expect(sink.speed[0]).toBeCloseTo(single!.speedKmS, 3);
    expect(sink.scene[0]).toBeCloseTo(single!.scene.x, 5);
    expect(sink.scene[1]).toBeCloseTo(single!.scene.y, 5);
    expect(sink.scene[2]).toBeCloseTo(single!.scene.z, 5);
    expect(sink.ecf[0]).toBeCloseTo(single!.positionKm.x, 2);
  });

  it("clears stale flags when the same buffers are reused", () => {
    const at = new Date("2026-04-28T05:00:00.000Z");
    const sink = allocatePropagationBuffers(2);
    sink.flags[1] = PROPAGATION_VALID;
    sink.flags[0] = PROPAGATION_VALID;

    propagateBatch([createSatrec(iss), null], at, sink);

    expect(sink.flags[0] & PROPAGATION_VALID).toBe(PROPAGATION_VALID);
    expect(sink.flags[1]).toBe(0);
  });
});

const issElements: OmmRecord = {
  OBJECT_NAME: "ISS (ZARYA)",
  OBJECT_ID: "1998-067A",
  EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.00070642,
  INCLINATION: 51.632,
  RA_OF_ASC_NODE: 187.5201,
  ARG_OF_PERICENTER: 359.4554,
  MEAN_ANOMALY: 0.6426,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: "U",
  NORAD_CAT_ID: 25544,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 56400,
  BSTAR: 0.00015976466,
  MEAN_MOTION_DOT: 0.00008365,
  MEAN_MOTION_DDOT: 0
};

const geo: OmmRecord = {
  ...issElements,
  OBJECT_NAME: "GEO TEST",
  NORAD_CAT_ID: 40000,
  MEAN_MOTION: 1.0027379,
  ECCENTRICITY: 0.0000001,
  INCLINATION: 0.001,
  RA_OF_ASC_NODE: 0,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 0
};

function eciState(record: OmmRecord, at: Date) {
  const result = propagate(createSatrec(record), at);
  if (!result || typeof result.position === "boolean" || typeof result.velocity === "boolean") {
    throw new Error("propagation failed");
  }
  return result;
}

describe("eciVelocityToEcf", () => {
  it("reads ~0 for a circular equatorial geostationary satellite", () => {
    const at = new Date("2026-04-28T05:00:00Z");
    const { position, velocity } = eciState(geo, at);
    const ecfVelocity = eciVelocityToEcf(position, velocity, gstime(at));

    expect(Math.hypot(ecfVelocity.x, ecfVelocity.y, ecfVelocity.z)).toBeLessThan(0.01);
    expect(EARTH_ROTATION_RAD_PER_SEC).toBeCloseTo(7.292115e-5, 12);
  });

  it("matches a finite difference of the Earth-fixed position for a LEO pass", () => {
    const at = new Date("2026-04-28T05:00:00Z");
    const satrec = createSatrec(issElements);
    const { position, velocity } = eciState(issElements, at);
    const dt = 1;
    const later = new Date(at.getTime() + dt * 1000);
    const laterResult = propagate(satrec, later);
    if (!laterResult || typeof laterResult.position === "boolean") throw new Error("propagation failed");

    const ecf = eciToEcf(position, gstime(at));
    const nextEcf = eciToEcf(laterResult.position, gstime(later));
    const finiteDifference = {
      x: (nextEcf.x - ecf.x) / dt,
      y: (nextEcf.y - ecf.y) / dt,
      z: (nextEcf.z - ecf.z) / dt
    };
    const ecfVelocity = eciVelocityToEcf(position, velocity, gstime(at));

    expect(ecfVelocity.x).toBeCloseTo(finiteDifference.x, 0);
    expect(ecfVelocity.y).toBeCloseTo(finiteDifference.y, 0);
    expect(ecfVelocity.z).toBeCloseTo(finiteDifference.z, 0);
    expect(
      Math.hypot(
        ecfVelocity.x - finiteDifference.x,
        ecfVelocity.y - finiteDifference.y,
        ecfVelocity.z - finiteDifference.z
      )
    ).toBeLessThan(0.05);
  });
});

describe("sunDirectionScene", () => {
  it("is the unit ECI sun direction rotated into the scene basis", () => {
    const at = new Date("2026-04-28T05:00:00Z");
    const scene = sunDirectionScene(at);
    const ecf = eciToEcf(sunDirectionEci(at), gstime(at));
    const mapped = { x: ecf.x, y: ecf.z, z: -ecf.y };
    const length = Math.hypot(mapped.x, mapped.y, mapped.z);

    expect(Math.hypot(scene.x, scene.y, scene.z)).toBeCloseTo(1, 6);
    expect(scene.x).toBeCloseTo(mapped.x / length, 6);
    expect(scene.y).toBeCloseTo(mapped.y / length, 6);
    expect(scene.z).toBeCloseTo(mapped.z / length, 6);
  });
});

describe("orbitRegime", () => {
  it("classifies LEO, MEO, GEO and HEO element sets", () => {
    expect(orbitRegime(issElements)).toBe("LEO");
    expect(orbitRegime({ ...issElements, MEAN_MOTION: 2, ECCENTRICITY: 0.01 })).toBe("MEO");
    expect(orbitRegime(geo)).toBe("GEO");
    expect(orbitRegime({ ...issElements, MEAN_MOTION: 2, ECCENTRICITY: 0.7 })).toBe("HEO");
  });
});

describe("isSunSynchronous", () => {
  // Sentinel-2 class orbit: ~786 km circular, 98.5° retrograde inclination.
  const sentinel = {
    ...issElements,
    OBJECT_NAME: "SENTINEL-2A",
    MEAN_MOTION: 14.28,
    ECCENTRICITY: 0.0001,
    INCLINATION: 98.5
  };

  it("accepts a Sentinel-2 style sun-synchronous orbit", () => {
    expect(isSunSynchronous(sentinel)).toBe(true);
  });

  it("rejects the ISS and geostationary orbits", () => {
    expect(isSunSynchronous(issElements)).toBe(false);
    expect(isSunSynchronous(geo)).toBe(false);
  });

  it("rejects an invalid mean motion and a high-apogee inclination match", () => {
    expect(isSunSynchronous({ ...sentinel, MEAN_MOTION: 0 })).toBe(false);
    expect(isSunSynchronous({ ...sentinel, MEAN_MOTION: "not-a-number" })).toBe(false);
    // The same semi-major axis with a high eccentricity reaches an apogee
    // beyond 6000 km, so it is not a practical sun-synchronous orbit.
    expect(isSunSynchronous({ ...sentinel, ECCENTRICITY: 0.8 })).toBe(false);
  });
});

describe("launchYear", () => {
  it("reads the year from an international designator", () => {
    expect(launchYear(issElements)).toBe(1998);
    expect(launchYear({ ...issElements, OBJECT_ID: "2024-001A" })).toBe(2024);
  });

  it("returns null for empty or malformed designators", () => {
    expect(launchYear({ ...issElements, OBJECT_ID: undefined })).toBeNull();
    expect(launchYear({ ...issElements, OBJECT_ID: "" })).toBeNull();
    expect(launchYear({ ...issElements, OBJECT_ID: "ABCD-067A" })).toBeNull();
    expect(launchYear({ ...issElements, OBJECT_ID: "1800-001A" })).toBeNull();
  });
});

describe("keplerianSummary", () => {
  it("reports the classical elements and regime for a LEO record", () => {
    const summary = keplerianSummary(issElements);

    expect(summary).not.toBeNull();
    expect(summary!.regime).toBe("LEO");
    expect(summary!.periodMinutes).toBeCloseTo(orbitalPeriodMinutes(issElements), 10);
    expect(summary!.perigeeKm).toBeLessThan(summary!.apogeeKm);
    expect(summary!.perigeeKm).toBeGreaterThan(380);
    expect(summary!.apogeeKm).toBeLessThan(440);
    expect(summary!.inclinationDeg).toBe(51.632);
    expect(summary!.eccentricity).toBe(0.00070642);
    expect(summary!.raanDeg).toBe(187.5201);
    expect(summary!.argOfPericenterDeg).toBe(359.4554);
    expect(summary!.meanAnomalyDeg).toBeCloseTo(0.6426, 10);
    expect(summary!.meanMotion).toBe(15.49001185);
    expect(summary!.bstar).toBe(0.00015976466);
    expect(keplerianSummary({ ...issElements, BSTAR: undefined })!.bstar).toBeNull();
  });

  it("returns null when the elements cannot describe an orbit", () => {
    expect(keplerianSummary({ ...issElements, MEAN_MOTION: "not-a-number" })).toBeNull();
    expect(keplerianSummary({ ...issElements, INCLINATION: "not-a-number" })).toBeNull();
  });

  it("reports a geostationary record near one sidereal day", () => {
    const summary = keplerianSummary(geo)!;
    expect(summary.regime).toBe("GEO");
    expect(summary.periodMinutes).toBeCloseTo(1440 / 1.0027379, 6);
    expect(summary.apogeeKm).toBeGreaterThan(35_000);
    expect(summary.apogeeKm).toBeLessThan(36_500);
  });
});

describe("shadowFactor", () => {
  const sun = { x: 1, y: 0, z: 0 };
  const radius = EARTH_RADIUS_KM + 400;

  it("is fully lit above the sub-solar point and dark above the anti-solar point", () => {
    expect(shadowFactor({ x: radius, y: 0, z: 0 }, sun)).toBe(1);
    expect(shadowFactor({ x: -radius, y: 0, z: 0 }, sun)).toBe(0);
  });

  it("passes smoothly through the penumbra across the terminator", () => {
    // A circular LEO arc in the sun-Earth plane, walked through the shadow
    // boundary (Earth's apparent radius is ~70° from 400 km, so the umbra lies
    // near the anti-solar point). The conical model must rise monotonically
    // and spend a non-trivial stretch strictly between umbra and sunlight.
    const samples: number[] = [];
    for (let angle = 1.93; angle >= 1.9; angle -= 0.0001) {
      samples.push(
        shadowFactor(
          { x: radius * Math.cos(angle), y: radius * Math.sin(angle), z: 0 },
          sun
        )
      );
    }

    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1] - 1e-9);
    }
    expect(samples[0]).toBe(0);
    expect(samples[samples.length - 1]).toBe(1);
    expect(samples.some((value) => value > 0 && value < 1)).toBe(true);
  });

  it("keeps the binary flag consistent with the 50 % light level", () => {
    const lit = { x: radius, y: 0, z: 0 };
    const dark = { x: -radius, y: 0, z: 0 };
    expect(isInEarthShadow(lit, sun)).toBe(shadowFactor(lit, sun) < 0.5);
    expect(isInEarthShadow(dark, sun)).toBe(shadowFactor(dark, sun) < 0.5);
    expect(isInEarthShadow(lit, sun)).toBe(false);
    expect(isInEarthShadow(dark, sun)).toBe(true);
  });
});

describe("nextIlluminationTransition", () => {
  it("finds the next 50% sunlight crossing and bisects it to the second", () => {
    const from = new Date("2026-04-28T00:00:00Z");
    const next = nextIlluminationTransition(iss, from, { windowHours: 24, stepSeconds: 30 });
    expect(next).not.toBeNull();
    const atMs = Date.parse(next!.at);
    expect(atMs).toBeGreaterThanOrEqual(from.getTime());
    expect(atMs).toBeLessThan(from.getTime() + 24 * 3_600_000);

    const satrec = createSatrec(iss);
    const shadowedAt = (ms: number) => {
      const at = new Date(ms);
      const state = propagate(satrec, at);
      if (!state || typeof state.position === "boolean") throw new Error("propagation failed");
      return shadowFactor(state.position, sunDirectionEci(at)) < 0.5;
    };
    expect(shadowedAt(atMs + 5_000)).toBe(next!.enteringShadow);
    expect(shadowedAt(atMs - 5_000)).toBe(!next!.enteringShadow);
  });

  it("returns null when the window contains no transition", () => {
    const from = new Date("2026-04-28T00:00:00Z");
    expect(
      nextIlluminationTransition(iss, from, { windowHours: 0.00001, stepSeconds: 30 })
    ).toBeNull();
  });
});

describe("sunElevationDeg", () => {
  it("puts the noon solstice sun at ~66.5° over Greenwich", () => {
    const elevation = sunElevationDeg(
      { latitudeDeg: 0, longitudeDeg: 0 },
      new Date("2026-06-21T12:00:00Z")
    );
    // 90° − |declination − latitude| ≈ 66.56° around the June solstice.
    expect(elevation).toBeGreaterThan(65.5);
    expect(elevation).toBeLessThan(67.5);
  });

  it("puts the same observer deep below the horizon at local midnight", () => {
    const elevation = sunElevationDeg(
      { latitudeDeg: 0, longitudeDeg: 0 },
      new Date("2026-06-21T00:00:00Z")
    );
    expect(elevation).toBeLessThan(-40);
  });
});

describe("sampleOrbitTrack lighting", () => {
  it("carries a continuous light fraction that agrees with the shadow flag", () => {
    const start = new Date("2026-04-28T00:00:00Z");
    const track = sampleOrbitTrack(issElements, start, "stations");

    expect(track.some((point) => point.inShadow)).toBe(true);
    expect(track.some((point) => !point.inShadow)).toBe(true);

    for (const point of track) {
      expect(point.light).toBeGreaterThanOrEqual(0);
      expect(point.light).toBeLessThanOrEqual(1);
      expect(point.inShadow).toBe((point.light ?? 0) < 0.5);
    }
  });
});

const primary: OmmRecord = {
  OBJECT_NAME: "TEST PRIMARY", OBJECT_ID: "1998-067A", NORAD_CAT_ID: 25544,
  EPOCH: "2026-04-28T04:47:58.358400", MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.00070642, INCLINATION: 51.632, RA_OF_ASC_NODE: 187.5201,
  ARG_OF_PERICENTER: 0, MEAN_ANOMALY: 0, BSTAR: 0.00015976466,
  MEAN_MOTION_DOT: 0.00008365, MEAN_MOTION_DDOT: 0
};

describe("orbital input and encounter regressions", () => {
  it.each([
    "2026-04-28T04:47:58.358400Z",
    "2026-04-28T04:47:58.358400z",
    "2026-04-28T12:47:58.358400+08:00",
    "2026-04-27T23:47:58.358400-0500"
  ])("propagates the same instant for the zoned epoch %s", (epoch) => {
    const at = new Date("2026-04-28T05:00:00Z");
    const expected = propagateOmm(primary, at)!;
    const actual = propagateOmm({ ...primary, EPOCH: epoch }, at);
    expect(actual).not.toBeNull();
    expect(actual!.positionKm).toEqual(expected.positionKm);
    expect(actual!.speedKmS).toEqual(expected.speedKmS);
  });

  it("rejects an invalid epoch before initializing the propagator", () => {
    expect(() => createSatrec({ ...primary, EPOCH: "not-a-date" })).toThrow(/epoch/i);
  });

  it("does not throw when a selected record cannot produce an orbit track", () => {
    expect(sampleOrbitTrack({ ...primary, MEAN_MOTION: "invalid" },
      new Date("2026-04-28T05:00:00Z"), "stations")).toEqual([]);
  });

  it("refines encounters between coarse samples before applying the distance cutoff", () => {
    const secondary = { ...primary, NORAD_CAT_ID: 99999, INCLINATION: 70 };
    const start = new Date(Date.parse(`${primary.EPOCH}Z`) - 150_000);
    const options = { windowHours: 1 / 6, stepMinutes: 5, refinementSeconds: 30 };
    const reference = calculateRendezvous(primary, secondary, start, options)!;
    expect(reference.missDistanceKm).toBeLessThan(10);
    const hits = scanRendezvous(primary, [{ groupId: "test", record: secondary }],
      start, { ...options, hitMaxDistanceKm: 10 });
    expect(hits).toHaveLength(1);
    expect(hits[0].closestAt).toBe(reference.closestAt);
    expect(hits[0].missDistanceKm).toBeCloseTo(reference.missDistanceKm, 8);
    expect(Math.hypot(...hits[0].frame!.offsetKm)).toBeCloseTo(reference.missDistanceKm, 8);
    expect(Math.hypot(...hits[0].frame!.velocityKmS)).toBeCloseTo(reference.relativeSpeedKmS, 8);
  });

  it("still excludes encounters outside the cutoff after refinement", () => {
    const secondary = { ...primary, NORAD_CAT_ID: 99999, INCLINATION: 70, MEAN_ANOMALY: 10 };
    const start = new Date(Date.parse(`${primary.EPOCH}Z`) - 150_000);
    const options = { windowHours: 1 / 6, stepMinutes: 5, refinementSeconds: 30 };
    const reference = calculateRendezvous(primary, secondary, start, options)!;
    expect(reference.missDistanceKm).toBeGreaterThan(10);
    expect(scanRendezvous(primary, [{ groupId: "test", record: secondary }], start,
      { ...options, hitMaxDistanceKm: 10 })).toEqual([]);
  });

  it("shares refined primary states across secondary candidates", () => {
    const start = new Date(Date.parse(`${primary.EPOCH}Z`) - 150_000);
    const secondary = { ...primary, NORAD_CAT_ID: 99999, INCLINATION: 70 };
    const options = {
      windowHours: 1 / 6, stepMinutes: 5, refinementSeconds: 30, hitMaxDistanceKm: 10
    };
    const primarySatnum = String(primary.NORAD_CAT_ID);
    const primaryCalls = () =>
      vi.mocked(propagate).mock.calls.filter(([satrec]) => satrec.satnum === primarySatnum).length;

    vi.mocked(propagate).mockClear();
    const single = scanRendezvous(primary, [{ groupId: "test", record: secondary }], start, options);
    const singleCalls = primaryCalls();

    vi.mocked(propagate).mockClear();
    const pair = scanRendezvous(primary, [
      { groupId: "test", record: secondary },
      { groupId: "test", record: { ...secondary, NORAD_CAT_ID: 99998 } }
    ], start, options);
    const pairCalls = primaryCalls();

    expect(single).toHaveLength(1);
    expect(pair).toHaveLength(2);
    // Both candidates walk the same brackets, so every refined primary state
    // is computed once and reused instead of once per candidate.
    expect(pairCalls).toBe(singleCalls);
  });

  it.each([30, 37])("keeps cached deep-space results independent of candidate order at %i s", (refinementSeconds) => {
    const geo = { ...primary, MEAN_MOTION: 1.0027, ECCENTRICITY: 0.01, INCLINATION: 10 };
    const secondaries = [10, 25, 40].map((anomaly, index) => ({
      groupId: "geo", record: { ...geo, NORAD_CAT_ID: 99000 + index, MEAN_ANOMALY: anomaly }
    }));
    const start = new Date("2026-04-28T05:00:00Z");
    const options = { windowHours: 24, stepMinutes: 5, refinementSeconds, hitMaxDistanceKm: 100_000 };
    const hits = scanRendezvous(geo, secondaries, start, options);
    expect(hits).toHaveLength(secondaries.length);
    expect(scanRendezvous(geo, [...secondaries].reverse(), start, options)).toEqual(hits);
    for (const secondary of secondaries) {
      const reference = calculateRendezvous(geo, secondary.record, start, options)!;
      const hit = hits.find((item) => item.noradId === String(secondary.record.NORAD_CAT_ID))!;
      expect(hit.closestAt).toBe(reference.closestAt);
      expect(hit.missDistanceKm).toBeCloseTo(reference.missDistanceKm, 8);
      expect(hit.relativeSpeedKmS).toBeCloseTo(reference.relativeSpeedKmS, 8);
    }
  });
});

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
const conjunctionPrimary: OmmRecord = {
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
  ...conjunctionPrimary,
  OBJECT_NAME: "CROSSING",
  NORAD_CAT_ID: 99999,
  RA_OF_ASC_NODE: 7.5201,
  MEAN_ANOMALY: 133.29437587667064
};

const START = new Date("2026-04-28T04:57:30.000Z");
const COARSE_SAMPLE_END = START.getTime() + 300_000;

describe("scanRendezvous refinement", () => {
  it("catches a fast crossing that falls between two coarse samples", () => {
    const hits = scanRendezvous(conjunctionPrimary, [{ groupId: "test", record: crossing }], START, {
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
    const hits = scanRendezvous(conjunctionPrimary, [{ groupId: "test", record: far }], START, {
      windowHours: 5 / 60,
      stepMinutes: 5,
      hitMaxDistanceKm: 20
    });

    expect(hits).toEqual([]);
  });
});
