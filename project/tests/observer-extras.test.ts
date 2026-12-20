import { describe, expect, it } from "vitest";

import { lookAnglesFromEcf, skyPhaseForSunElevation } from "@/lib/passes";

describe("lookAnglesFromEcf", () => {
  it("reports an object directly overhead at the zenith", () => {
    const look = lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      { x: 6378.137 + 420, y: 0, z: 0 }
    )!;
    expect(look).not.toBeNull();
    expect(look.elevationDeg).toBeCloseTo(90, 3);
    expect(look.rangeKm).toBeCloseTo(420, 3);
  });

  it("reports an object on the far side below the horizon", () => {
    const look = lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      { x: -(6378.137 + 420), y: 0, z: 0 }
    )!;
    expect(look).not.toBeNull();
    expect(look.elevationDeg).toBeLessThan(-60);
    expect(look.rangeKm).toBeGreaterThan(13_000);
  });

  it("maps azimuth around the compass and rejects non-finite positions", () => {
    const slant = 1_000;
    const east = lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      {
        x: 6378.137 + slant * Math.SQRT1_2,
        y: slant * Math.SQRT1_2,
        z: 0
      }
    )!;
    expect(east.azimuthDeg).toBeCloseTo(90, 0);
    expect(east.elevationDeg).toBeCloseTo(45, 0);
    expect(east.rangeKm).toBeCloseTo(slant, 0);
    expect(lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      { x: Number.NaN, y: 0, z: 0 }
    )).toBeNull();
  });
});

describe("skyPhaseForSunElevation", () => {
  it.each([
    [10, "day"],
    [0.1, "day"],
    [0, "civil"],
    [-3, "civil"],
    [-6, "nautical"],
    [-9, "nautical"],
    [-12, "astronomical"],
    [-15, "astronomical"],
    [-18, "night"],
    [-40, "night"]
  ])("classifies %s° as %s", (elevation, phase) => {
    expect(skyPhaseForSunElevation(elevation)).toBe(phase);
  });

  it("falls back to day for non-finite input", () => {
    expect(skyPhaseForSunElevation(Number.NaN)).toBe("day");
  });
});
