import { describe, expect, it } from "vitest";
import { eciToEcf, gstime, propagate } from "satellite.js";
import {
  EARTH_ROTATION_RAD_PER_SEC,
  createSatrec,
  eciVelocityToEcf,
  keplerianSummary,
  orbitRegime,
  orbitalPeriodMinutes,
  sampleOrbitTrack,
  sunDirectionEci,
  sunDirectionScene
} from "@/lib/orbit";
import type { OmmRecord } from "@/lib/orbit";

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

const geo: OmmRecord = {
  ...iss,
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
    const satrec = createSatrec(iss);
    const { position, velocity } = eciState(iss, at);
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
    expect(orbitRegime(iss)).toBe("LEO");
    expect(orbitRegime({ ...iss, MEAN_MOTION: 2, ECCENTRICITY: 0.01 })).toBe("MEO");
    expect(orbitRegime(geo)).toBe("GEO");
    expect(orbitRegime({ ...iss, MEAN_MOTION: 2, ECCENTRICITY: 0.7 })).toBe("HEO");
  });
});

describe("keplerianSummary", () => {
  it("reports the classical elements and regime for a LEO record", () => {
    const summary = keplerianSummary(iss);

    expect(summary).not.toBeNull();
    expect(summary!.regime).toBe("LEO");
    expect(summary!.periodMinutes).toBeCloseTo(orbitalPeriodMinutes(iss), 10);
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
    expect(keplerianSummary({ ...iss, BSTAR: undefined })!.bstar).toBeNull();
  });

  it("returns null when the elements cannot describe an orbit", () => {
    expect(keplerianSummary({ ...iss, MEAN_MOTION: "not-a-number" })).toBeNull();
    expect(keplerianSummary({ ...iss, INCLINATION: "not-a-number" })).toBeNull();
  });

  it("reports a geostationary record near one sidereal day", () => {
    const summary = keplerianSummary(geo)!;
    expect(summary.regime).toBe("GEO");
    expect(summary.periodMinutes).toBeCloseTo(1440 / 1.0027379, 6);
    expect(summary.apogeeKm).toBeGreaterThan(35_000);
    expect(summary.apogeeKm).toBeLessThan(36_500);
  });
});

describe("sampleOrbitTrack lighting", () => {
  it("marks eclipse points on a LEO track instead of hardcoding sunlight", () => {
    const start = new Date("2026-04-28T00:00:00Z");
    const track = sampleOrbitTrack(iss, start, "stations");
    const sun = sunDirectionScene(start);

    expect(track.some((point) => point.inShadow)).toBe(true);
    expect(track.some((point) => !point.inShadow)).toBe(true);

    for (const point of track) {
      const dot = point.scene.x * sun.x + point.scene.y * sun.y + point.scene.z * sun.z;
      const radiusSq =
        point.scene.x ** 2 + point.scene.y ** 2 + point.scene.z ** 2;
      const perpendicularSq = radiusSq - dot * dot;
      // Skip points right on the terminator or the shadow cylinder wall: the
      // scene arrays are Float32 and the boundary is a step function.
      if (Math.abs(dot) < 1e-3 || Math.abs(perpendicularSq - 1) < 1e-3) continue;
      // Scene distances are Earth radii, so the shadow cylinder has radius 1.
      expect(point.inShadow).toBe(dot < 0 && perpendicularSq < 1);
    }
  });
});
