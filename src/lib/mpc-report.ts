type Fields = Record<string, string>;

function fields(line: string): Fields {
  const result: Fields = Object.create(null);
  for (const token of line.split(/\s+/).slice(1)) {
    const i = token.indexOf("=");
    if (i < 1) continue;
    const key = token.slice(0, i);
    if (key in result) throw new Error(key);
    result[key] = token.slice(i + 1);
  }
  return result;
}

function num(row: Fields, key: string) {
  const value = row[key];
  if (!value || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ||
      !Number.isFinite(Number(value))) throw new Error(key);
  return Number(value);
}

function flag(row: Fields, key: string) {
  const value = num(row, key);
  if (value !== 0 && value !== 1) throw new Error(key);
  return value === 1;
}

function tick(line: string) {
  const row = fields(line);
  if (!row.state || !row.command || !row.status) throw new Error("TICK");
  const verified = flag(row, "verified");
  return {
    index: num(row, "index"), time: num(row, "now_utc"),
    state: row.state, command: row.command, status: row.status,
    plan: num(row, "plan"), updates: num(row, "plan_updates"),
    prediction: flag(row, "covered") ? num(row, "min_distance_m") : null,
    verifiedDistance: verified ? num(row, "minD_verified") : null,
    verifiedPc: verified ? num(row, "pc_verified") : null,
    fuel: num(row, "known_propellant_kg"), dv: num(row, "known_delta_v_m_s"),
    burn: num(row, "known_burn_sec")
  };
}

/** Read the native report without inferring positions or converting the project UTC origin. */
export function parseMpcReport(text: string) {
  const lines = text.trim().split(/\r?\n/);
  function one(prefix: string) {
    const rows = lines.filter(line => line.startsWith(prefix + " "));
    if (rows.length !== 1) throw new Error(prefix);
    return rows[0];
  }
  one("MPC_AUTONOMY_RUN");
  const ids = /^PRIMARY_NORAD (\d+) SECONDARY_NORAD (\d+)\s*$/.exec(one("PRIMARY_NORAD"));
  if (!ids) throw new Error("NORAD");
  const header = fields(one("EXEC_HEADER"));
  const final = fields(one("MPC_FINAL"));
  const ticks = lines.filter(line => line.startsWith("TICK ")).map(tick);
  if (!header.frame || !header.model || !final.status || !ticks.length ||
      ticks.length !== num(final, "ticks_executed")) throw new Error("ticks_executed");
  const start = num(header, "epoch_utc");
  if (Math.abs(ticks[0].time - start) > 0.001) throw new Error("epoch_utc");
  ticks.forEach((point, i) => {
    if (point.index !== i || (i && point.time <= ticks[i - 1].time)) throw new Error("TICK " + i);
  });
  return {
    primary: ids[1], secondary: ids[2], model: header.model, frame: header.frame, ticks,
    complete: flag(final, "mission_complete"), status: final.status,
    failures: num(final, "failure_events"), updates: num(final, "plan_updates"),
    distance: num(final, "min_distance_m"), pc: num(final, "max_pc"),
    burn: num(final, "burn_sec"), fuel: num(final, "propellant_kg"),
    dv: num(final, "delta_v_m_s"), ignition: final.first_burn_start_iso
  };
}

export type MpcReport = ReturnType<typeof parseMpcReport>;
