import { describe, expect, it } from "vitest";
import { parseReplay, type ReplayRun } from "@/lib/mpc-replay";

function run(): ReplayRun {
  return {
    primary: "123", secondary: "456", epoch: 800_000_000,
    tca: 10, minimumM: 5000, baselineTca: 10, baselineMinimumM: 4000,
    samples: [0, 10, 20].map(t => ({
      t, baseline: [7000, 0, 0], executed: [7000, 0, -1], threat: [7000, t - 10, 4]
    })),
    burns: [{start: 0, end: 10, rtn: [0, 0.17, 0]}],
    plans: [{t: 0, plan: 1}, {t: 10, plan: 2}]
  };
}

function read(after: ReplayRun) {
  return parseReplay(JSON.stringify({check_180: {before: run(), after}})).check_180.after;
}

describe("independent MPC replay", () => {
  it("keeps baseline and executed distances separate and accepts rounding", () => {
    const data = run();
    data.minimumM += 0.049;
    data.burns[0].end += 1e-7;
    data.samples[1].executedV = [0, 7.5, 0];
    expect(read(data)).toEqual(data);
  });

  it("accepts an unpowered run without optional fields", () => {
    const {primary, secondary, epoch, tca, minimumM, samples} = run();
    const data = {primary, secondary, epoch, tca, minimumM, samples, burns: []};
    expect(read(data)).toEqual(data);
  });

  const invalid: [string, (data: ReplayRun) => void][] = [
    ["duplicate time", d => d.samples[1].t = 0],
    ["missing origin", d => d.samples[0].t = 1],
    ["invalid vector", d => d.samples[1].executed.pop()],
    ["invalid velocity", d => d.samples[1].threatV = [0, NaN, 0]],
    ["missing TCA sample", d => d.tca = 10.5],
    ["inconsistent minimum", d => d.minimumM += 0.051],
    ["wrong baseline distance", d => d.baselineMinimumM = 5000],
    ["closer sample elsewhere", d => d.samples[0].threat = [7000, 0, 2]],
    ["reversed burn", d => d.burns[0].end = 0],
    ["off-grid burn", d => d.burns[0].start = 2],
    ["overlapping burns", d => d.burns.push(d.burns[0])],
    ["invalid RTN", d => d.burns[0].rtn[1] = Infinity],
    ["unsorted plan changes", d => d.plans?.reverse()],
    ["plan beyond replay", d => d.plans?.push({t: 30, plan: 3})],
    ["invalid Pc", d => d.maxPc = 1.01],
    ["different satellite pair", d => d.primary = "124"],
    ["different epoch", d => d.epoch += 30]
  ];
  it.each(invalid)("rejects %s", (_, change) => {
    const after = run();
    change(after);
    expect(() => read(after)).toThrow();
  });
  it.each(["{}", "[]", "null", '{"check_180":{}}'])("rejects incomplete JSON %s", text => {
    expect(() => parseReplay(text)).toThrow();
  });
});
