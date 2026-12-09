import { describe, expect, it, vi } from "vitest";
import type { OmmRecord } from "@/lib/orbit";
import { azimuthToCompass, predictPasses } from "@/lib/passes";

/**
 * `propagate` is wrapped so a test can punch a single-sample hole in the arc
 * (returning `false`, which SGP4 uses for a failed epoch) and verify that pass
 * detection does not stitch across it. Everything else delegates to the real
 * implementation.
 */
const satelliteMock = vi.hoisted(() => ({
  override: null as null | ((at: Date) => unknown)
}));

vi.mock("satellite.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("satellite.js")>();
  const propagate = (satrec: Parameters<typeof actual.propagate>[0], at: Date) => {
    const overridden = satelliteMock.override?.(at);
    return overridden === undefined
      ? actual.propagate(satrec, at)
      : (overridden as ReturnType<typeof actual.propagate>);
  };
  return { ...actual, propagate: propagate as typeof actual.propagate };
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

describe("predictPasses", () => {
  it("returns ordered passes with positive duration and elevation above threshold", () => {
    const passes = predictPasses(
      iss,
      { latitudeDeg: 40.0, longitudeDeg: 116.4 },
      new Date("2026-04-28T05:00:00Z"),
      { windowHours: 48, minElevationDeg: 10, maxResults: 4 }
    );

    expect(passes.length).toBeGreaterThan(0);
    for (const pass of passes) {
      expect(pass.peakElevationDeg).toBeGreaterThanOrEqual(10);
      expect(new Date(pass.endAt).getTime()).toBeGreaterThan(new Date(pass.startAt).getTime());
      expect(pass.durationSec).toBeGreaterThan(0);
    }
    for (let i = 1; i < passes.length; i += 1) {
      expect(new Date(passes[i].startAt).getTime()).toBeGreaterThan(
        new Date(passes[i - 1].startAt).getTime()
      );
    }
  });

  it("returns no passes for an unreachable observer threshold", () => {
    const passes = predictPasses(
      iss,
      { latitudeDeg: 40.0, longitudeDeg: 116.4 },
      new Date("2026-04-28T05:00:00Z"),
      { windowHours: 24, minElevationDeg: 89.5, maxResults: 4 }
    );
    expect(passes.length).toBe(0);
  });
});

describe("predictPasses sampling", () => {
  const observer = { latitudeDeg: 40.0, longitudeDeg: 116.4 };
  const windowStart = new Date("2026-04-28T05:00:00Z");

  it("catches a short LEO pass with the adaptive default step", () => {
    const adaptive = predictPasses(iss, observer, windowStart, {
      windowHours: 48, minElevationDeg: 60, maxResults: 12
    });
    const coarse = predictPasses(iss, observer, windowStart, {
      windowHours: 48, minElevationDeg: 60, maxResults: 12, stepSeconds: 60
    });

    // A 21 s pass exists in this window; a 60 s grid steps straight over it.
    expect(adaptive.some((pass) => pass.durationSec < 55)).toBe(true);
    expect(coarse.every((pass) => pass.durationSec >= 55)).toBe(true);
  });

  it("does not stitch two passes together across a propagation hole", () => {
    const options = { windowHours: 24, minElevationDeg: 10, maxResults: 8, stepSeconds: 10 };
    const baseline = predictPasses(iss, observer, windowStart, options);
    const interrupted = baseline.find(
      (pass) =>
        Date.parse(pass.endAt) - Date.parse(pass.startAt) > 120_000 &&
        Date.parse(pass.startAt) > windowStart.getTime() + 120_000
    );
    expect(interrupted).toBeDefined();

    const startMs = windowStart.getTime();
    const midMs = (Date.parse(interrupted!.startAt) + Date.parse(interrupted!.endAt)) / 2;
    const holeMs = startMs + Math.round((midMs - startMs) / 10_000) * 10_000;
    expect(holeMs).toBeGreaterThan(Date.parse(interrupted!.startAt));
    expect(holeMs).toBeLessThan(Date.parse(interrupted!.endAt));

    satelliteMock.override = (at) => (at.getTime() === holeMs ? false : undefined);
    try {
      const passes = predictPasses(iss, observer, windowStart, options);

      expect(passes.length).toBeGreaterThan(0);
      for (const pass of passes) {
        const spansHole =
          Date.parse(pass.startAt) < holeMs && holeMs < Date.parse(pass.endAt);
        expect(spansHole).toBe(false);
      }
      // The pass that owned the hole is dropped rather than merged into its
      // neighbours or truncated into a phantom arc.
      expect(passes.some((pass) => pass.startAt === interrupted!.startAt)).toBe(false);
    } finally {
      satelliteMock.override = null;
    }
  });

  it("reports a pass that is still in progress when the window ends", () => {
    const full = predictPasses(iss, observer, windowStart, {
      windowHours: 48, minElevationDeg: 10, maxResults: 8, stepSeconds: 10
    });
    const first = full[0];
    const midMs = (Date.parse(first.startAt) + Date.parse(first.endAt)) / 2;
    const windowHours = (midMs - windowStart.getTime()) / 3_600_000;

    const truncated = predictPasses(iss, observer, windowStart, {
      windowHours, minElevationDeg: 10, maxResults: 8
    });

    const last = truncated.at(-1);
    expect(last).toBeDefined();
    expect(Math.abs(Date.parse(last!.startAt) - Date.parse(first.startAt))).toBeLessThan(1_000);
    expect(Date.parse(last!.endAt)).toBeLessThan(Date.parse(first.endAt));
    const endMs = windowStart.getTime() + windowHours * 3_600_000;
    expect(endMs - Date.parse(last!.endAt)).toBeGreaterThanOrEqual(0);
    expect(endMs - Date.parse(last!.endAt)).toBeLessThanOrEqual(20_000);
    expect(last!.peakElevationDeg).toBeGreaterThanOrEqual(10);
  });
});

describe("azimuthToCompass", () => {
  it.each([
    [0, "N"],
    [90, "E"],
    [180, "S"],
    [270, "W"],
    [45, "NE"],
    [359, "N"]
  ])("maps %i deg to %s", (azimuth, expected) => {
    expect(azimuthToCompass(azimuth)).toBe(expected);
  });
});
