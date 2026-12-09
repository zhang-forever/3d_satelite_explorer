import { describe, expect, it } from "vitest";

import {
  ALTITUDE_REGIME_COLORS,
  MODEL_KEYS,
  SHADOW_MODE_COLORS,
  approxCircularPeriodMinutes,
  colorFor,
  extrapolationSeconds,
  resolveModelKey,
  shadowDim
} from "@/components/GlobeObjects";
import { OBJECT_CLASS_COLORS, type PropagatedObject } from "@/lib/orbit";

function object(overrides: Partial<PropagatedObject> = {}): PropagatedObject {
  return {
    id: "1",
    name: "TEST OBJECT",
    objectId: null,
    noradId: "1",
    epoch: "2026-01-01T00:00:00Z",
    latitude: 0,
    longitude: 0,
    altitudeKm: 500,
    speedKmS: 7.6,
    positionKm: { x: 6378 + 500, y: 0, z: 0 },
    scene: { x: 1.1, y: 0, z: 0 },
    error: null,
    objectType: "payload",
    groupId: "active",
    inShadow: false,
    ...overrides
  };
}

describe("resolveModelKey", () => {
  it("keeps Tianhe (48274) on the station model, not Starlink", () => {
    expect(resolveModelKey(object({ noradId: "48274", name: "TIANHE CORE MODULE" }))).toBe(
      MODEL_KEYS.iss
    );
  });

  it("keeps the ISS on the station model", () => {
    expect(resolveModelKey(object({ noradId: "25544", name: "ISS (ZARYA)" }))).toBe(MODEL_KEYS.iss);
    expect(resolveModelKey(object({ noradId: "90000", name: "CSS (TIANHE)" }))).toBe(MODEL_KEYS.iss);
  });

  it("only treats the Starlink name as Starlink", () => {
    expect(resolveModelKey(object({ noradId: "45713", name: "STARLINK-1043" }))).toBe(
      MODEL_KEYS.starlink
    );
  });

  it("no longer hijacks other 43000-49999 payloads as Starlink", () => {
    for (const name of ["GPS BIIR-2 (PRN 13)", "ONEWEB-0012", "GALILEO 5", "BEIDOU-3 M1", "PLANET LABS"]) {
      expect(resolveModelKey(object({ noradId: "45854", name }))).toBe(MODEL_KEYS.genericPayload);
    }
  });

  it("classifies debris deterministically and rockets explicitly", () => {
    const debris = object({ id: "debris-a", objectType: "debris", noradId: "40000" });
    expect(resolveModelKey(debris)).toBe(resolveModelKey({ ...debris }));
    expect(Object.values(MODEL_KEYS)).toContain(resolveModelKey(debris));
    expect(resolveModelKey(object({ objectType: "rocket" }))).toBe(MODEL_KEYS.rocket);
    expect(resolveModelKey(object({ objectType: "unknown" }))).toBe(MODEL_KEYS.unknown);
  });
});

describe("colorFor", () => {
  it("uses the catalog hue in group mode", () => {
    expect(colorFor(object({ groupId: "stations" })).toLowerCase()).toBe("#fbbf24");
  });

  it("falls back to the class hue when the catalog is unknown", () => {
    expect(colorFor(object({ groupId: "not-a-catalog" }), "group")).toBe(
      OBJECT_CLASS_COLORS.payload
    );
  });

  it("uses the object class in class mode", () => {
    expect(colorFor(object({ objectType: "debris" }), "class")).toBe(OBJECT_CLASS_COLORS.debris);
  });

  it("classifies altitude bands in altitude mode", () => {
    expect(colorFor(object({ altitudeKm: 420 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.LEO);
    expect(colorFor(object({ altitudeKm: 2000 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.LEO);
    expect(colorFor(object({ altitudeKm: 2001 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.MEO);
    expect(colorFor(object({ altitudeKm: 20200 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.MEO);
    expect(colorFor(object({ altitudeKm: 33000 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.GEO);
    expect(colorFor(object({ altitudeKm: 39000 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.GEO);
    expect(colorFor(object({ altitudeKm: 39001 }), "altitude")).toBe(ALTITUDE_REGIME_COLORS.HEO);
  });

  it("distinguishes sunlit and eclipsed in shadow mode without extra dimming", () => {
    expect(colorFor(object({ inShadow: false }), "shadow")).toBe(SHADOW_MODE_COLORS.sunlit);
    expect(colorFor(object({ inShadow: true }), "shadow")).toBe(SHADOW_MODE_COLORS.eclipsed);
    expect(shadowDim("shadow")).toBe(1);
    expect(shadowDim("group")).toBeLessThan(1);
  });
});

describe("extrapolationSeconds", () => {
  it("is zero while paused", () => {
    expect(extrapolationSeconds(0.5, 0)).toBe(0);
  });

  it("fills real elapsed time at normal speeds", () => {
    expect(extrapolationSeconds(0.4, 1)).toBeCloseTo(0.4, 10);
    expect(extrapolationSeconds(5, 1)).toBeCloseTo(1.25, 10);
  });

  it("caps high playback so LEO chords never overshoot the orbit", () => {
    expect(extrapolationSeconds(1, 60)).toBe(15);
    expect(extrapolationSeconds(1, 600)).toBe(15);
    expect(extrapolationSeconds(-3, 10)).toBe(0);
  });
});

describe("approxCircularPeriodMinutes", () => {
  it("matches a low-Earth orbit and rejects invalid altitudes", () => {
    const iss = approxCircularPeriodMinutes(420);
    expect(iss).toBeGreaterThan(90);
    expect(iss).toBeLessThan(95);
    expect(approxCircularPeriodMinutes(0)).toBe(0);
    expect(approxCircularPeriodMinutes(Number.NaN)).toBe(0);
  });
});
