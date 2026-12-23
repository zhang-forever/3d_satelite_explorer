/** Column order and replay gates for the MPC early-cutoff retest export. */
const columns = [
  "profile", "exit_code", "mission_complete", "failure_events", "plan_updates", "burn_segments",
  "burn_sec", "delta_v_m_s", "reported_m", "reported_pc", "replay_m", "replay_pc", "diff_m", "meets_both"
] as const;

export const FEEDBACK_FILE_LIMIT = 1024 * 1024;
export const FEEDBACK_DISTANCE_M = 5000;
export const FEEDBACK_MAX_PC = 1e-6;

export type FeedbackRow = { profile: string } & Record<Exclude<typeof columns[number], "profile">, number>;

/** Native output contains plain, comma-free profile identifiers and numeric columns only. */
export function parseFeedback(text: string): FeedbackRow[] {
  const [header, ...lines] = text.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
  if (header !== columns.join(",") || !lines.length || lines.length > 2000) {
    throw new Error("results.csv (1–2000)");
  }
  const seen = new Set<string>();
  return lines.map((line, index) => {
    const fields = line.split(",");
    const profile = fields[0];
    const fail = (field: string): never => { throw new Error("#" + (index + 2) + " · " + field); };
    if (fields.length !== columns.length) fail("CSV");
    if (!/^[a-zA-Z0-9_.-]{1,160}$/.test(profile) || seen.has(profile)) fail("profile");
    seen.add(profile);
    const row = { profile } as FeedbackRow;
    columns.forEach((column, i) => {
      if (column === "profile") return;
      const value = Number(fields[i]);
      if (!/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(fields[i]) || !Number.isFinite(value)) fail(column);
      if (column !== "diff_m" && column !== "exit_code" && value < 0) fail(column);
      if ((i <= 5 || column === "meets_both") && !Number.isSafeInteger(value)) fail(column);
      if ((column.endsWith("_pc") || column === "mission_complete" || column === "meets_both") && value > 1) fail(column);
      row[column] = value;
    });
    // Three distances are independently rounded to six decimal places.
    if (Math.abs(row.replay_m - row.reported_m - row.diff_m) > 1.51e-6) fail("diff_m");
    const passed = row.replay_m >= FEEDBACK_DISTANCE_M && row.replay_pc <= FEEDBACK_MAX_PC;
    if (Number(passed) !== row.meets_both) fail("meets_both");
    return row;
  });
}

export function pairFeedback(before: FeedbackRow[], after: FeedbackRow[]) {
  const next = new Map(after.map(row => [row.profile, row]));
  return before.flatMap(row => {
    const match = next.get(row.profile);
    return match ? [{ before: row, after: match }] : [];
  }).sort((a, b) => {
    const cutoff = (row: FeedbackRow) => /^check_\d+(?:\.\d+)?$/.test(row.profile)
      ? Number(row.profile.slice(6)) : Infinity;
    return cutoff(a.before) - cutoff(b.before) || a.before.profile.localeCompare(b.before.profile);
  });
}
