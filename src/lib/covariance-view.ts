type Triple = [number, number, number];
type Matrix = [Triple, Triple, Triple];
type Axis = { direction: Triple; sigma: number };
export type CovarianceData = {
  target: string;
  source: string;
  epoch: string;
  frame: string;
  lengthUnit: "m" | "km";
  axes: Axis[];
};
type ImportError = "metadata" | "epoch" | "frame" | "unit" | "matrix" | "symmetry" | "positive";

export const covarianceExample = {
  target: "DEMO-01",
  source: "Synthetic example",
  epoch: "2026-12-23T00:00:00Z",
  frame: "RTN",
  unit: "m2",
  covariance: [[400, 520, -70], [520, 6400, 180], [-70, 180, 900]]
};

function isMatrix(value: unknown): value is Matrix {
  return Array.isArray(value) && value.length === 3 &&
    value.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite));
}

function isEpoch(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

// Symmetric Jacobi rotations on a scale-normalized matrix. Columns of V
// accumulate the principal directions while the diagonal converges.
function principalAxes(matrix: Matrix, scale: number): Axis[] | null {
  const a = matrix.map((row) => row.map((value) => value / scale));
  const v: Matrix = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const pairs = [[0, 1], [0, 2], [1, 2]];
  for (const [p, q] of pairs) a[p][q] = a[q][p] = (a[p][q] + a[q][p]) / 2;
  for (let sweep = 0; sweep < 16; sweep++) {
    let rotated = false;
    for (const [p, q] of pairs) {
      const off = a[p][q];
      if (Math.abs(off) <= Number.EPSILON) continue;
      rotated = true;
      const tau = (a[q][q] - a[p][p]) / (2 * off);
      const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau));
      const c = 1 / Math.hypot(1, t);
      const s = t * c;
      a[p][p] -= t * off;
      a[q][q] += t * off;
      a[p][q] = a[q][p] = 0;
      const k = 3 - p - q;
      const x = a[k][p], y = a[k][q];
      a[k][p] = a[p][k] = c * x - s * y;
      a[k][q] = a[q][k] = s * x + c * y;
      for (const row of v) {
        const left = row[p], right = row[q];
        row[p] = c * left - s * right;
        row[q] = s * left + c * right;
      }
    }
    if (!rotated) break;
  }
  // Flat or numerically unresolved ellipsoids cannot be shown as 3D volumes.
  if (a.some((row, i) => row[i] <= 64 * Number.EPSILON)) return null;
  return [0, 1, 2].map((i): Axis => ({
    direction: [v[0][i], v[1][i], v[2][i]],
    sigma: Math.sqrt(a[i][i]) * Math.sqrt(scale)
  })).sort((a, b) => b.sigma - a.sigma);
}

export function parseCovariance(input: unknown): CovarianceData | { error: ImportError } {
  if (!input || typeof input !== "object") return { error: "metadata" };
  const { target, source, frame, epoch, unit, covariance } = input as Record<string, unknown>;
  if (typeof target !== "string" || !target.trim() || typeof source !== "string" || !source.trim()) {
    return { error: "metadata" };
  }
  if (!isEpoch(epoch)) return { error: "epoch" };
  if (typeof frame !== "string" || !["RTN", "TEME", "GCRF", "ITRF", "EME2000"].includes(frame)) {
    return { error: "frame" };
  }
  if (unit !== "m2" && unit !== "km2") return { error: "unit" };
  if (!isMatrix(covariance)) return { error: "matrix" };
  const scale = Math.max(...covariance.flat().map(Math.abs));
  if (!scale) return { error: "positive" };
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < i; j++) {
      const x = covariance[i][j], y = covariance[j][i];
      if (Math.abs(x - y) > 1e-10 * Math.max(Math.abs(x), Math.abs(y))) return { error: "symmetry" };
    }
  }
  const axes = principalAxes(covariance, scale);
  if (!axes) return { error: "positive" };
  return { target: target.trim(), source: source.trim(), frame, epoch, lengthUnit: unit === "m2" ? "m" : "km", axes };
}
