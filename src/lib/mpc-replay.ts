type Vector = [number, number, number];

/** Relative seconds, GCRS-like positions in km and velocities in km/s. */
export type ReplaySample = {
  t: number;
  baseline: Vector;
  executed: Vector;
  threat: Vector;
  baselineV?: Vector;
  executedV?: Vector;
  threatV?: Vector;
};

export type ReplayRun = {
  primary: string;
  secondary: string;
  epoch: number;
  tca: number;
  minimumM: number;
  baselineTca?: number;
  baselineMinimumM?: number;
  maxPc?: number;
  samples: ReplaySample[];
  burns: { start: number; end: number; rtn: Vector }[];
  plans?: { t: number; plan: number }[];
  source?: Record<string, string>;
};

export type ReplayBatch = Record<string, Record<"before" | "after", ReplayRun>>;
export const REPLAY_FILE_LIMIT = 32 * 1024 * 1024;
const TIME_TOLERANCE_S = 1e-6;
const RANGE_TOLERANCE_M = 0.05;

function check(ok: unknown, field: string): asserts ok {
  if (!ok) throw new Error(field);
}

function object(value: unknown, field: string): asserts value is Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), field);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e12;
}

function vector(value: unknown, field: string): asserts value is Vector {
  check(Array.isArray(value) && value.length === 3 && value.every(finite), field);
}

function validateRun(run: unknown, path: string): asserts run is ReplayRun {
  object(run, path);
  for (const key of ["primary", "secondary"]) {
    check(typeof run[key] === "string" && /^\d{1,12}$/.test(run[key]), path + "." + key);
  }
  check(run.primary !== run.secondary, path + ".secondary");
  check(finite(run.epoch), path + ".epoch");
  if (run.maxPc !== undefined) check(finite(run.maxPc) && run.maxPc >= 0 && run.maxPc <= 1, path + ".maxPc");
  if (run.source !== undefined) {
    object(run.source, path + ".source");
    for (const hash of Object.values(run.source)) {
      check(typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash), path + ".source");
    }
  }

  const samples = run.samples;
  check(Array.isArray(samples) && samples.length >= 2 && samples.length <= 20_000, path + ".samples");
  let last = 0;
  for (const [index, row] of samples.entries()) {
    const key = path + ".samples[" + index + "]";
    object(row, key);
    check(finite(row.t) && (index ? row.t > last : Math.abs(row.t) <= TIME_TOLERANCE_S), key + ".t");
    last = row.t;
    for (const name of ["baseline", "executed", "threat"]) {
      vector(row[name], key + "." + name);
      const velocity = name + "V";
      if (row[velocity] !== undefined) vector(row[velocity], key + "." + velocity);
    }
  }

  // Verify against a real sample, never a minimum interpolated along a chord.
  function minimum(track: "executed" | "baseline", time: unknown, range: unknown) {
    const field = path + "." + track + " TCA";
    check(finite(time) && finite(range) && range >= 0, field);
    let matched = false;
    for (const row of samples as ReplaySample[]) {
      const [x,y,z] = row[track];
      const [a,b,c] = row.threat;
      const distanceM = Math.hypot(x - a, y - b, z - c) * 1000;
      check(distanceM >= range - RANGE_TOLERANCE_M, field);
      if (Math.abs(row.t - time) <= TIME_TOLERANCE_S && distanceM <= range + RANGE_TOLERANCE_M) matched = true;
    }
    check(matched, field);
  }
  minimum("executed", run.tca, run.minimumM);
  if (run.baselineTca !== undefined || run.baselineMinimumM !== undefined) {
    minimum("baseline", run.baselineTca, run.baselineMinimumM);
  }

  const burns = run.burns;
  check(Array.isArray(burns) && burns.length <= 1000, path + ".burns");
  let previousEnd = 0;
  let cursor = 0;
  for (const [i, burn] of burns.entries()) {
    const field = path + ".burns[" + i + "]";
    object(burn, field);
    check(finite(burn.start) && finite(burn.end) && burn.start >= previousEnd - TIME_TOLERANCE_S &&
      burn.end > burn.start && burn.end <= last + TIME_TOLERANCE_S, field);
    for (const t of [burn.start, burn.end]) {
      while (cursor < samples.length && samples[cursor].t < t - TIME_TOLERANCE_S) cursor++;
      check(cursor < samples.length && samples[cursor].t <= t + TIME_TOLERANCE_S, field);
    }
    vector(burn.rtn, field + ".rtn");
    previousEnd = burn.end;
  }
  if (run.plans !== undefined) {
    check(Array.isArray(run.plans) && run.plans.length <= samples.length, path + ".plans");
    let previous = -Infinity;
    for (const [i, change] of run.plans.entries()) {
      const field = path + ".plans[" + i + "]";
      object(change, field);
      check(finite(change.t) && change.t >= -TIME_TOLERANCE_S && change.t > previous &&
        change.t <= last + TIME_TOLERANCE_S, field + ".t");
      check(finite(change.plan) && Number.isSafeInteger(change.plan) && change.plan >= 0, field + ".plan");
      previous = change.t;
    }
  }
}

export function parseReplay(text: string): ReplayBatch {
  check(text.length <= REPLAY_FILE_LIMIT, "replay.json");
  const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
  object(data, "replay.json");
  const entries = Object.entries(data);
  check(entries.length > 0 && entries.length <= 2000, "profiles");
  const batch: ReplayBatch = Object.create(null);
  for (const [name, pair] of entries) {
    check(/^[a-zA-Z0-9_.-]{1,160}$/.test(name), "profile");
    object(pair, name);
    const {before, after} = pair;
    validateRun(before, name + ".before");
    validateRun(after, name + ".after");
    check(before.primary === after.primary && before.secondary === after.secondary, name + ".NORAD");
    check(Math.abs(before.epoch - after.epoch) <= TIME_TOLERANCE_S, name + ".epoch");
    batch[name] = {before, after};
  }
  return batch;
}
