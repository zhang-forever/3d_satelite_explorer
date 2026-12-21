// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  lookAnglesForDirection,
  moonPositionEci,
  moonSkyInfo,
  sunLookAngles
} from "@/lib/ephemeris";
import { sunDirectionEci, sunElevationDeg } from "@/lib/orbit-elements";

const observer = { latitudeDeg: 39.9042, longitudeDeg: 116.4074 };

/** Meeus low-precision series should land within a few percent of these phases. */
const PHASES: Array<{
  label: string;
  at: string;
  waxing?: boolean;
  illumination: number;
}> = [
  { label: "first quarter", at: "2024-01-18T03:53:00Z", waxing: true, illumination: 0.5 },
  // At full and new moon the waxing/waning boundary is undefined.
  { label: "full moon", at: "2024-01-25T17:54:00Z", illumination: 1 },
  { label: "last quarter", at: "2024-02-02T23:18:00Z", waxing: false, illumination: 0.5 },
  { label: "new moon", at: "2024-02-09T22:59:00Z", illumination: 0 }
];

describe("Moon ephemeris", () => {
  it.each(PHASES)("estimates $label illumination and phase direction", (phase) => {
    const info = moonSkyInfo(observer, new Date(phase.at))!;
    expect(info).not.toBeNull();
    expect(info.illumination).toBeCloseTo(phase.illumination, 1);
    if (phase.waxing !== undefined) expect(info.waxing).toBe(phase.waxing);
    expect(info.azimuthDeg).toBeGreaterThanOrEqual(0);
    expect(info.azimuthDeg).toBeLessThan(360);
    expect(info.elevationDeg).toBeGreaterThanOrEqual(-90);
    expect(info.elevationDeg).toBeLessThanOrEqual(90);
  });

  it("keeps the geocentric direction unit length and lunar distance physical", () => {
    const moon = moonPositionEci(new Date("2026-12-21T12:00:00Z"));
    const length = Math.hypot(moon.eciDirection.x, moon.eciDirection.y, moon.eciDirection.z);
    expect(length).toBeCloseTo(1, 6);
    expect(moon.distanceKm).toBeGreaterThan(356_000);
    expect(moon.distanceKm).toBeLessThan(407_000);
  });

  it("returns null for a degenerate direction instead of throwing", () => {
    expect(
      lookAnglesForDirection(observer, { x: 0, y: 0, z: 0 }, new Date("2026-01-01T00:00:00Z"))
    ).toBeNull();
  });
});

describe("Sun look angles", () => {
  it("agrees with sunElevationDeg and returns a compass azimuth", () => {
    const at = new Date("2026-06-21T04:00:00Z");
    const look = sunLookAngles(observer, at)!;
    expect(look).not.toBeNull();
    expect(look.elevationDeg).toBeCloseTo(sunElevationDeg(observer, at), 6);
    expect(look.azimuthDeg).toBeGreaterThanOrEqual(0);
    expect(look.azimuthDeg).toBeLessThan(360);
  });

  it("keeps the sun above the horizon at local noon in summer and below at midnight", () => {
    const noon = sunLookAngles(observer, new Date("2026-06-21T04:15:00Z"))!;
    const midnight = sunLookAngles(observer, new Date("2026-06-21T16:15:00Z"))!;
    expect(noon.elevationDeg).toBeGreaterThan(60);
    expect(midnight.elevationDeg).toBeLessThan(-10);
  });

  it("matches the direction vector after ECF rotation", () => {
    const at = new Date("2026-03-20T06:00:00Z");
    const look = lookAnglesForDirection(observer, sunDirectionEci(at), at, 149_597_870.7)!;
    expect(look.elevationDeg).toBeCloseTo(sunElevationDeg(observer, at), 6);
  });
});
