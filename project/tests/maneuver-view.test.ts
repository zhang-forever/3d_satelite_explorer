import { describe, expect, it } from "vitest";
import { closestApproach, maneuverExample, parseManeuver, sampleAt } from "@/lib/maneuver-view";

describe("maneuver comparison", () => {
  it("recovers the minimum between samples on an irregular timeline", () => {
    const { samples } = parseManeuver({
      ...maneuverExample,
      commands: [{ t: 0, thrustN: [1, 0, 0], durationS: 5 }],
      samples: [0, 2, 11].map((t) => ({
        t, beforeKm: [t, 0, 0], afterKm: [t, 1, 0], threatKm: [5, 0, 0]
      }))
    });
    expect(closestApproach(samples, "beforeKm")).toEqual({ t: 5, km: 0 });
    expect(closestApproach(samples, "afterKm")).toEqual({ t: 5, km: 1 });
    expect(sampleAt(samples, 5).beforeKm).toEqual([5, 0, 0]);
    expect(sampleAt(samples, 11)).toEqual(samples[2]);
  });

  it("keeps fuel optional, handles identical states and preserves impulse vectors", () => {
    const plan = parseManeuver({ ...maneuverExample, fuelKg: undefined });
    expect(plan.fuelKg).toBeUndefined();
    expect(plan.commands).toEqual(maneuverExample.commands);
    expect(closestApproach(plan.samples, "beforeKm")).toEqual({ km: 0.06, t: 300 });
    const constant = plan.samples.map((s) => ({ ...s, threatKm: s.beforeKm }));
    expect(closestApproach(constant, "beforeKm")).toEqual({ km: 0, t: 0 });
  });

  it.each([
    { source: " " }, { frame: "" }, { epochUtc: "2026-02-29T00:00:00Z" },
    { fuelKg: { before: 0, after: -1, source: "solver" } },
    { commands: [{ t: 600, thrustN: [0, 3, 4], durationS: 2 }] },
    { commands: [{ t: 0, thrustN: [0, 3, 4], durationS: 2, deltaVMps: [1, 0, 0] }] },
    { samples: [maneuverExample.samples[0], maneuverExample.samples[0]] },
    { samples: [maneuverExample.samples[0], { ...maneuverExample.samples[1], afterKm: [1, 2, Infinity] }] }
  ])("rejects malformed timelines and metadata %#", (invalid) => {
    expect(() => parseManeuver({ ...maneuverExample, ...invalid })).toThrow();
  });
});
