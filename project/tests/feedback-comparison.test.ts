import { expect, it } from "vitest";
import { pairFeedback, parseFeedback } from "@/lib/feedback-comparison";

const header = "profile,exit_code,mission_complete,failure_events,plan_updates,burn_segments,burn_sec,delta_v_m_s,reported_m,reported_pc,replay_m,replay_pc,diff_m,meets_both";
const boundary = "check_2,0,1,0,1,1,20,0.02,5100,0,5000,1e-6,-100,1";
const failed = "check_10,0,1,0,1,1,30,0.03,5100,0,5001,1.01e-6,-99,0";

it("joins by profile in numeric cutoff order, preserving failure and reported values", () => {
  const before = parseFeedback(["\uFEFF" + header, failed, boundary].join("\r\n"));
  const after = parseFeedback([header, boundary, failed.replace("1.01e-6,-99,0", "1e-7,-99,1")].join("\n"));
  const pairs = pairFeedback(before, after);
  expect(pairs[0].before.profile).toBe("check_2");
  expect(pairs[1].before).toMatchObject({ reported_m: 5100, replay_m: 5001, meets_both: 0 });
  expect(pairs[1].after.meets_both).toBe(1);
});

it.each([
  boundary + "\n" + boundary, boundary.replace("1e-6", "NaN"), boundary.replace("-100", "-90"),
  boundary.replace("5000", "4999").replace("-100", "-101"), failed.replace("1.01e-6", "0"),
  boundary.replace("5100", "")
])("rejects duplicate, inconsistent and malformed rows (%#)", line => {
  expect(() => parseFeedback(header + "\n" + line)).toThrow();
});
