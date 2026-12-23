import { describe, expect, it } from "vitest";
import { parseMpcReport } from "@/lib/mpc-report";

const sample = `MPC_AUTONOMY_RUN test
PRIMARY_NORAD 123 SECONDARY_NORAD 456
EXEC_HEADER epoch_utc=100 frame=ECI model=test
TICK index=0 now_utc=100 state=WAIT command=NONE status=OK plan=0 plan_updates=0 covered=0 verified=0 known_propellant_kg=0 known_delta_v_m_s=0 known_burn_sec=0
TICK index=1 now_utc=110 state=PLAN command=GO status=OK plan=1 plan_updates=1 covered=1 verified=1 min_distance_m=4900 minD_verified=5100 pc_verified=7e-7 known_propellant_kg=0.001 known_delta_v_m_s=0.01 known_burn_sec=5
MPC_FINAL mission_complete=1 status=OK failure_events=0 plan_updates=1 min_distance_m=5060 max_pc=8e-7 burn_sec=5 propellant_kg=0.001 delta_v_m_s=0.01 ticks_executed=2`;

describe("native MPC reports", () => {
  it("preserves unavailable forecasts and separates prediction, verification and final values", () => {
    const run = parseMpcReport(sample.replaceAll("\n", "\r\n"));
    expect(run.ticks[0]).toMatchObject({prediction:null, verifiedPc:null, verifiedDistance:null});
    expect(run.ticks[1]).toMatchObject({prediction:4900, verifiedDistance:5100, verifiedPc:7e-7});
    expect(run.distance).toBe(5060);
  });
  it.each([["index=1","index=2"], ["now_utc=110","now_utc=100"], ["pc_verified=7e-7","pc_verified=NaN"],
    ["ticks_executed=2","ticks_executed=3"], ["covered=1","covered=2"], ["epoch_utc=100","epoch_utc=101"]])(
    "rejects inconsistent %s", (from,to) => expect(() => parseMpcReport(sample.replace(from,to))).toThrow()
  );
});
