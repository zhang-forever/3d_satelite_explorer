/**
 * Earth-occlusion-aware picking, shared by hover and click so the object under
 * the pointer is always the object a click selects.
 */
import * as THREE from "three";

import type { InstancedIndexEntry } from "../GlobeObjects";

/** Pointer distance, in CSS pixels, that still counts as "on" an object. */
export const HOVER_RADIUS_PX = 14;
/** Click gets a slightly larger target than hover — same ranking, more slack. */
export const CLICK_RADIUS_PX = 18;

/** Earth is drawn at radius 1; the pick shell sits just inside it. */
const EARTH_OCCLUSION_RADIUS = 0.998;

type Point3 = { x: number; y: number; z: number };
type Rect = { left: number; top: number; width: number; height: number };

const projected = new THREE.Vector3();
const fallbackPoint = new THREE.Vector3();

/**
 * Exact ray/sphere test from the camera to the target. The satellite is hidden
 * when the sight line dips inside the Earth's radius before reaching it.
 */
export function isOccludedByEarth(
  cameraPos: THREE.Vector3 | Point3,
  targetPos: THREE.Vector3 | Point3,
  earthRadius = EARTH_OCCLUSION_RADIUS
): boolean {
  const dx = targetPos.x - cameraPos.x;
  const dy = targetPos.y - cameraPos.y;
  const dz = targetPos.z - cameraPos.z;
  const lengthSq = dx * dx + dy * dy + dz * dz;
  if (lengthSq < 1e-12) return false;

  // Closest approach of the segment to the Earth centre.
  const t = Math.min(
    Math.max(
      -(cameraPos.x * dx + cameraPos.y * dy + cameraPos.z * dz) / lengthSq,
      0
    ),
    1
  );
  // The target itself must be outside the occluding sphere, and the crossing
  // must happen between camera and target (not behind either end).
  const targetLengthSq =
    targetPos.x * targetPos.x + targetPos.y * targetPos.y + targetPos.z * targetPos.z;
  if (targetLengthSq <= earthRadius * earthRadius) return false;
  if (t <= 0 || t >= 1) return false;

  const px = cameraPos.x + t * dx;
  const py = cameraPos.y + t * dy;
  const pz = cameraPos.z + t * dz;
  return px * px + py * py + pz * pz < earthRadius * earthRadius;
}

/**
 * Pick the nearest on-screen object within `radiusPx`, skipping anything behind
 * the camera or hidden by the Earth. Positions may be extrapolated to match the
 * GPU displacement so the pick agrees with what is actually drawn.
 *
 * @returns the winning object id, or null when nothing is close enough.
 */
export function pickNearestVisibleObject(
  entries: Iterable<readonly [string, InstancedIndexEntry]>,
  camera: THREE.PerspectiveCamera,
  clientX: number,
  clientY: number,
  rect: Rect,
  radiusPx: number,
  extrapolatedPosFn?: (entry: InstancedIndexEntry) => THREE.Vector3
): string | null {
  if (rect.width <= 0 || rect.height <= 0) return null;

  let bestId: string | null = null;
  let bestDistance = radiusPx;
  let bestDepth = Infinity;

  for (const [id, entry] of entries) {
    const point = extrapolatedPosFn
      ? extrapolatedPosFn(entry)
      : fallbackPoint.set(entry.object.scene.x, entry.object.scene.y, entry.object.scene.z);

    projected.copy(point).project(camera);
    // `z` outside [-1, 1] means behind the camera or past the far plane.
    if (projected.z < -1 || projected.z > 1) continue;

    if (isOccludedByEarth(camera.position, point)) continue;

    const screenX = rect.left + (projected.x * 0.5 + 0.5) * rect.width;
    const screenY = rect.top + (-projected.y * 0.5 + 0.5) * rect.height;
    const distance = Math.hypot(screenX - clientX, screenY - clientY);
    if (distance > radiusPx) continue;

    // Nearest in 2D wins; equal screen distance breaks towards the camera.
    const closerDepth = projected.z < bestDepth;
    const better =
      bestId === null ||
      distance < bestDistance - 0.5 ||
      (Math.abs(distance - bestDistance) <= 0.5 && closerDepth);
    if (better) {
      bestDistance = distance;
      bestDepth = projected.z;
      bestId = id;
    }
  }

  return bestId;
}
