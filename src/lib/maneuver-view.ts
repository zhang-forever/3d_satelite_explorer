type Point = [number, number, number];
export type ManeuverSample = {
  t: number;
  beforeKm: Point;
  afterKm: Point;
  threatKm: Point;
};
type Command = { t: number } & (
  | { deltaVMps: Point }
  | { thrustN: Point; durationS: number }
);

export type ManeuverPlan = {
  source: string;
  synthetic: boolean;
  frame: string;
  epochUtc: string;
  primary: string;
  threat: string;
  samples: ManeuverSample[];
  commands: Command[];
  fuelKg?: { before: number; after: number; source: string };
};

export const maneuverExample: ManeuverPlan = {
  source: "Synthetic · linear test trajectories",
  synthetic: true,
  frame: "RTN",
  epochUtc: "2026-01-01T00:00:00Z",
  primary: "DEMO A",
  threat: "DEMO B",
  samples: Array.from({ length: 61 }, (_, i) => {
    const t = i * 10;
    return {
      t,
      beforeKm: [0, 0, 0],
      afterKm: [Math.max(0, t - 60) * 0.0016, 0, 0],
      threatKm: [-0.06, (t - 300) * 0.004, (t - 300) * 0.002]
    };
  }),
  commands: [{ t: 60, deltaVMps: [1.6, 0, 0] }],
  fuelKg: { before: 0, after: 0.35, source: "Synthetic · illustrative input" }
};

function requireField(ok: unknown, field: string): asserts ok {
  if (!ok) throw new Error(field);
}

function object(value: unknown, field: string): Record<string, unknown> {
  requireField(value && typeof value === "object" && !Array.isArray(value), field);
  return value as Record<string, unknown>;
}

function label(value: unknown, field: string) {
  requireField(typeof value === "string" && value.trim() && value.length <= 160, field);
  return value.trim();
}

function scalar(value: unknown, field: string) {
  requireField(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1e12, field);
  return value;
}

function vector(value: unknown, field: string): Point {
  requireField(Array.isArray(value) && value.length === 3 &&
    value.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e12), field);
  return [value[0], value[1], value[2]];
}

export function parseManeuver(input: unknown): ManeuverPlan {
  const data = object(input, "JSON");
  const epochUtc = label(data.epochUtc, "epochUtc");
  const epoch = Date.parse(epochUtc);
  requireField(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(epochUtc) &&
    Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 19) === epochUtc.slice(0, 19), "epochUtc");
  requireField(typeof data.synthetic === "boolean", "synthetic");
  requireField(Array.isArray(data.samples) && data.samples.length >= 2 && data.samples.length <= 20_000, "samples");
  let previous = -1;
  const samples = data.samples.map((raw, i) => {
    const path = "samples[" + i + "]";
    const row = object(raw, path);
    const t = scalar(row.t, path + ".t");
    requireField(i === 0 ? t === 0 : t > previous, path + ".t");
    previous = t;
    return {
      t,
      beforeKm: vector(row.beforeKm, path + ".beforeKm"),
      afterKm: vector(row.afterKm, path + ".afterKm"),
      threatKm: vector(row.threatKm, path + ".threatKm")
    };
  });
  const end = samples[samples.length - 1].t;
  requireField(Array.isArray(data.commands) && data.commands.length > 0 && data.commands.length <= 1000, "commands");
  previous = -1;
  const commands = data.commands.map((raw, i): Command => {
    const path = "commands[" + i + "]";
    const row = object(raw, path);
    const t = scalar(row.t, path + ".t");
    requireField(t >= previous && t <= end, path + ".t");
    previous = t;
    if ("deltaVMps" in row) {
      requireField(!("thrustN" in row) && !("durationS" in row), path);
      return { t, deltaVMps: vector(row.deltaVMps, path + ".deltaVMps") };
    }
    const durationS = scalar(row.durationS, path + ".durationS");
    requireField(durationS > 0 && t + durationS <= end, path + ".durationS");
    return { t, durationS, thrustN: vector(row.thrustN, path + ".thrustN") };
  });
  const fuel = data.fuelKg === undefined ? undefined : object(data.fuelKg, "fuelKg");
  return {
    source: label(data.source, "source"),
    synthetic: data.synthetic,
    frame: label(data.frame, "frame"),
    primary: label(data.primary, "primary"),
    threat: label(data.threat, "threat"),
    epochUtc, samples, commands,
    fuelKg: fuel && {
      before: scalar(fuel.before, "fuelKg.before"),
      after: scalar(fuel.after, "fuelKg.after"),
      source: label(fuel.source, "fuelKg.source")
    }
  };
}

export function difference(a: Point, b: Point): Point {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function mix(a: Point, b: Point, fraction: number): Point {
  return [
    a[0] + fraction * (b[0] - a[0]),
    a[1] + fraction * (b[1] - a[1]),
    a[2] + fraction * (b[2] - a[2])
  ];
}

export function sampleAt(samples: ManeuverSample[], t: number): ManeuverSample {
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const f = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
  return {
    t: a.t + f * (b.t - a.t),
    beforeKm: mix(a.beforeKm, b.beforeKm, f),
    afterKm: mix(a.afterKm, b.afterKm, f),
    threatKm: mix(a.threatKm, b.threatKm, f)
  };
}

/** Minimize each relative line segment, including both time-window boundaries. */
export function closestApproach(samples: ManeuverSample[], key: "beforeKm" | "afterKm") {
  let best = { km: Infinity, t: 0 };
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const start = difference(a[key], a.threatKm);
    const end = difference(b[key], b.threatKm);
    const delta = difference(end, start);
    const lengthSq = delta.reduce((sum, v) => sum + v * v, 0);
    const dot = delta.reduce((sum, v, j) => sum + v * start[j], 0);
    const f = lengthSq > 0 ? Math.min(1, Math.max(0, -dot / lengthSq)) : 0;
    const km = Math.hypot(...mix(start, end, f));
    if (km < best.km) best = { km, t: a.t + f * (b.t - a.t) };
  }
  return best;
}
