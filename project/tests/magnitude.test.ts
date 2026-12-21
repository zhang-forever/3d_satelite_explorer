// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  apparentMagnitude,
  estimateMagnitude,
  formatMagnitude,
  lambertPhaseFunction
} from "@/lib/magnitude";
import type { OmmRecord } from "@/lib/orbit";

const tleLike: OmmRecord = {
  OBJECT_NAME: "UNLISTED TEST OBJECT",
  OBJECT_ID: "2020-001A",
  NORAD_CAT_ID: 900001,
  EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49,
  ECCENTRICITY: 0.0007,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 187.5,
  ARG_OF_PERICENTER: 359.4,
  MEAN_ANOMALY: 0.6
};

const iss: OmmRecord = {
  ...tleLike,
  OBJECT_NAME: "ISS (ZARYA)",
  OBJECT_ID: "1998-067A",
  NORAD_CAT_ID: 25544,
  MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.00070642,
  INCLINATION: 51.632
};

describe("Lambertian phase function", () => {
  it("is 1 at full phase, 0 at new phase and decreasing in between", () => {
    expect(lambertPhaseFunction(0)).toBeCloseTo(1, 6);
    expect(lambertPhaseFunction(Math.PI)).toBeCloseTo(0, 6);
    expect(lambertPhaseFunction(Math.PI / 2)).toBeCloseTo(1 / Math.PI, 6);
    expect(lambertPhaseFunction(0.5)).toBeGreaterThan(lambertPhaseFunction(1.5));
    expect(lambertPhaseFunction(2.5)).toBeGreaterThan(0);
  });

  it("clamps out-of-range angles", () => {
    expect(lambertPhaseFunction(-1)).toBeCloseTo(1, 6);
    expect(lambertPhaseFunction(7)).toBeCloseTo(0, 6);
  });
});

describe("apparentMagnitude", () => {
  it("matches the standard magnitude at 1000 km and 50% illumination (phase 90°)", () => {
    expect(apparentMagnitude(-1.8, 1000, Math.PI / 2)).toBeCloseTo(-1.8, 6);
  });

  it("dims with the inverse-square law and brightens toward full phase", () => {
    const half = apparentMagnitude(0, 1000, Math.PI / 2)!;
    const far = apparentMagnitude(0, 2000, Math.PI / 2)!;
    expect(far - half).toBeCloseTo(5 * Math.log10(2), 6);

    const full = apparentMagnitude(0, 1000, 0)!;
    expect(full - half).toBeCloseTo(-2.5 * Math.log10(Math.PI), 6);
    expect(full).toBeLessThan(half);
  });

  it("returns null for invalid inputs or a fully dark body", () => {
    expect(apparentMagnitude(0, 0, 0)).toBeNull();
    expect(apparentMagnitude(Number.NaN, 1000, 0)).toBeNull();
    expect(apparentMagnitude(0, 1000, Math.PI)).toBeNull();
  });

  it("formats signed magnitudes with one decimal place", () => {
    expect(formatMagnitude(-1.84)).toBe("−1.8 mag");
    expect(formatMagnitude(4.26)).toBe("+4.3 mag");
    expect(formatMagnitude(-0.01)).toBe("0.0 mag");
    expect(formatMagnitude(Number.NaN)).toBe("-");
  });
});

describe("estimateMagnitude", () => {
  const observer = { latitudeDeg: 31.23, longitudeDeg: 121.47 };

  it("returns null for objects outside the curated brightness table", () => {
    expect(
      estimateMagnitude(tleLike, observer, new Date("2026-04-28T05:00:00Z"))
    ).toBeNull();
  });

  it("estimates a plausible magnitude for a notable object", () => {
    const estimate = estimateMagnitude(iss, observer, new Date("2026-04-28T05:00:00Z"));
    expect(estimate).not.toBeNull();
    expect(estimate!.rangeKm).toBeGreaterThan(200);
    expect(estimate!.rangeKm).toBeLessThan(15_000);
    expect(estimate!.phaseAngleDeg).toBeGreaterThanOrEqual(0);
    expect(estimate!.phaseAngleDeg).toBeLessThanOrEqual(180);
    // ISS at LEO range: comfortably brighter than naked-eye limit.
    expect(estimate!.magnitude).toBeLessThan(4);
    expect(estimate!.magnitude).toBeGreaterThan(-8);
  });
});
