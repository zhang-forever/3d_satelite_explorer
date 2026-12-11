/**
 * Cubic Hermite interpolation between two propagation snapshots.
 *
 * The worker propagates ahead of the scene clock, so every frame renders inside
 * the segment `A -> B` instead of extrapolating a single 1 Hz position. The
 * CPU (picking, selection ring, chase camera, popup placement) and the GPU
 * vertex shaders must agree to the last float, so both consume the numbers
 * `motionParameter()` returns — never a second copy of the formula.
 *
 * Units follow `scene` / `sceneVel`: Earth radii and Earth radii per simulated
 * second. `h` is the segment length in simulated seconds and may be negative
 * for reverse playback; the Hermite basis handles both signs unchanged.
 */
import type { Vector3 } from "three";

export type Vec3 = { x: number; y: number; z: number };

export type MotionParameter = { s: number; h: number; overrun: number };

/**
 * Flat cap on tangent extrapolation past a snapshot, in simulated seconds.
 * Matches the cap `extrapolationSeconds()` applies to the old GPU fill-in.
 */
export const MAX_OVERRUN_SIM_SECONDS = 15;

/**
 * Playback clock period. Above 60x the worker needs a shorter lead so a late
 * reply costs less of the segment.
 */
export function tickIntervalMs(timeScale: number): number {
  return Math.abs(timeScale) >= 600 ? 500 : 1000;
}

/** Render instant for the current frame, advancing from the clock anchor. */
export function sceneTimeAt(
  anchorSceneMs: number,
  anchorPerfMs: number,
  nowPerfMs: number,
  timeScale: number
): number {
  if (timeScale === 0) return anchorSceneMs;
  return anchorSceneMs + (nowPerfMs - anchorPerfMs) * timeScale;
}

/**
 * `p(s) = (2s³ − 3s² + 1)·pA + (s³ − 2s² + s)·h·vA + (−2s³ + 3s²)·pB + (s³ − s²)·h·vB`
 *
 * Callers clamp `s` first; this is the pure polynomial.
 */
export function hermitePosition(
  out: Vector3,
  pA: Vec3,
  vA: Vec3,
  pB: Vec3,
  vB: Vec3,
  s: number,
  h: number
): Vector3 {
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  out.x = h00 * pA.x + h10 * h * vA.x + h01 * pB.x + h11 * h * vB.x;
  out.y = h00 * pA.y + h10 * h * vA.y + h01 * pB.y + h11 * h * vB.y;
  out.z = h00 * pA.z + h10 * h * vA.z + h01 * pB.z + h11 * h * vB.z;
  return out;
}

/**
 * A span-proportional cap lets the renderer bridge the worker round-trip at
 * high playback speeds. The flat 15 s cap alone would freeze 600x for the
 * length of every reply; half a segment is still too short to shoot the body
 * off along a tangent.
 */
function clampOverrun(overrun: number, h: number): number {
  const cap = Math.max(MAX_OVERRUN_SIM_SECONDS, Math.abs(h) / 2);
  return Math.min(Math.max(overrun, -cap), cap);
}

/**
 * Locate the render instant `tR` inside the `A -> B` segment.
 *
 * - `s` in [0, 1] interpolates; `overrun` is 0.
 * - `s > 1` (late B) extrapolates linearly past B along `vB`.
 * - `s < 0` (only in reverse playback) extrapolates back from A along `vA`.
 * - `tA === tB` (single snapshot, reset, paused) degenerates to the linear fill.
 */
export function motionParameter(
  tR: number,
  tA: number,
  tB: number,
  timeScale: number
): MotionParameter {
  const h = (tB - tA) / 1000;
  if (tB === tA) {
    if (timeScale === 0) return { s: 0, h: 0, overrun: 0 };
    // Signed elapsed time: before A it extrapolates backwards, after A forwards.
    const seconds = (tR - tA) / 1000;
    return { s: 0, h: 0, overrun: clampOverrun(seconds, 0) };
  }

  const rawS = (tR - tA) / (tB - tA);
  if (rawS >= 0 && rawS <= 1) return { s: rawS, h, overrun: 0 };
  if (rawS > 1) return { s: 1, h, overrun: clampOverrun((tR - tB) / 1000, h) };
  return { s: 0, h, overrun: clampOverrun((tR - tA) / 1000, h) };
}

/**
 * Position for one object at `params`. Mirrors the GLSL branch for branch so
 * the picked point, the selection ring and the drawn instance never diverge.
 */
export function sampleMotion(
  out: Vector3,
  pA: Vec3,
  vA: Vec3,
  pB: Vec3,
  vB: Vec3,
  params: MotionParameter
): Vector3 {
  if (params.h === 0 || params.s <= 0) {
    out.x = pA.x + vA.x * params.overrun;
    out.y = pA.y + vA.y * params.overrun;
    out.z = pA.z + vA.z * params.overrun;
    return out;
  }
  if (params.s >= 1) {
    out.x = pB.x + vB.x * params.overrun;
    out.y = pB.y + vB.y * params.overrun;
    out.z = pB.z + vB.z * params.overrun;
    return out;
  }
  return hermitePosition(out, pA, vA, pB, vB, params.s, params.h);
}
