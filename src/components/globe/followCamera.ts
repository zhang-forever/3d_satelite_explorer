"use client";

/**
 * Chase camera and render-clock plumbing.
 *
 * - `motionAt`/`writeMotion`/`syncFrameMotion`: which point of a worker segment
 *   the current frame shows, and how that reaches the shared shader uniforms.
 *   The Hermite math itself lives in `@/lib/motion`.
 * - `useMeasuredVelocities`: frame-to-frame motion for fixtures and records
 *   that predate the SGP4 `sceneVel`.
 * - The chase camera: state, entry move, and the per-frame step that keeps the
 *   pivot and the detailed model glued to the followed object.
 *
 * Kept out of `GlobeScene` so the scene file only wires React to the render
 * loop.
 */
import { useEffect, useRef } from "react";
import * as THREE from "three";

import type { ClockAnchor } from "@/lib/explorer-types";
import { motionParameter, sceneTimeAt, type MotionParameter } from "@/lib/motion";
import type { PropagatedObject } from "@/lib/orbit";

import { hasVelocity, type InstancedIndexEntry, type MotionUniforms } from "./instancing";
import { MODEL_ATTITUDE, MODEL_VIEW_DISTANCE, resolveModelKey } from "./models";

// ---- render-clock plumbing ------------------------------------------------

/**
 * Parameters for `now`, measured from the playback clock anchor. `b <= 0`
 * means no worker segment yet (tests, first frame): the scene then renders
 * exactly at each object's own position.
 */
export function motionAt(
  clock: ClockAnchor | undefined,
  a: number,
  b: number,
  now: number,
  timeScale: number
): MotionParameter {
  const hasFrames = b > 0;
  const tR =
    hasFrames && clock ? sceneTimeAt(clock.sceneMs, clock.perfMs, now, timeScale) : 0;
  return motionParameter(tR, a, b, hasFrames ? timeScale : 0);
}

export function writeMotion(uniforms: MotionUniforms, params: MotionParameter) {
  uniforms.uS.value = params.s;
  uniforms.uSpan.value = params.h;
  uniforms.uOverrun.value = params.overrun;
}

/** One frame of shader motion for the segment the GPU buffers hold. */
export function syncFrameMotion(
  scene: { motion: MotionUniforms; motionA: number; motionB: number } | null,
  clock: ClockAnchor | undefined,
  now: number,
  timeScale: number
) {
  if (!scene) return;
  writeMotion(scene.motion, motionAt(clock, scene.motionA, scene.motionB, now, timeScale));
}

// ---- measured velocities --------------------------------------------------

/**
 * Frame-to-frame motion of every object, in scene space, for fixtures and
 * records that predate the SGP4 `sceneVel`. The chase camera only uses it as a
 * heading hint; SGP4's Earth-fixed velocity stays authoritative when present.
 */
export function useMeasuredVelocities(objects: PropagatedObject[]) {
  const velocityRef = useRef(new Map<string, THREE.Vector3>());
  const lastScenesRef = useRef(new Map<string, { x: number; y: number; z: number }>());

  useEffect(() => {
    const previous = lastScenesRef.current;
    const next = new Map<string, { x: number; y: number; z: number }>();
    for (const obj of objects) {
      // Store plain clones: worker writes mutate pooled objects in place, so
      // keeping the live `scene` reference made every delta read zero.
      next.set(obj.id, { x: obj.scene.x, y: obj.scene.y, z: obj.scene.z });
      const before = previous.get(obj.id);
      if (!before) continue;
      const dx = obj.scene.x - before.x;
      const dy = obj.scene.y - before.y;
      const dz = obj.scene.z - before.z;
      // Ignore re-renders that merely rebuild the array (positions unchanged):
      // zeroing the heading would freeze the chase camera's rotation.
      if (dx * dx + dy * dy + dz * dz < 1e-14) continue;
      const velocity = velocityRef.current.get(obj.id) ?? new THREE.Vector3();
      velocity.set(dx, dy, dz);
      velocityRef.current.set(obj.id, velocity);
    }
    lastScenesRef.current = next;
    // Drop velocities for unloaded ids so the map tracks the live catalog.
    for (const id of velocityRef.current.keys()) {
      if (!next.has(id)) velocityRef.current.delete(id);
    }
  }, [objects]);

  return velocityRef;
}

// ---- chase camera ---------------------------------------------------------

/**
 * Chase camera pitch above the orbit plane, in radians. The camera still sits
 * behind the body along the direction of travel, but it is lifted enough to
 * look down at the ground: at a bare tangent the coverage footprint collapses
 * onto the horizon line and cannot be read.
 */
export const FOLLOW_ELEVATION = 0.7;

const ENTRY_DURATION_MS = 900;

export type FollowState = {
  id: string;
  /** Smoothed, extrapolated object position: propagation is 1 Hz, the camera is not. */
  smooth: THREE.Vector3;
  /** Entry move, from the current view to the chase offset. */
  from: THREE.Vector3;
  to: THREE.Vector3;
  targetFrom: THREE.Vector3;
  /** Camera up at entry, blended to the local zenith. */
  upFrom: THREE.Vector3;
  start: number;
  duration: number;
  /** Direction of travel in scene space, eased towards measured motion. */
  forward: THREE.Vector3;
  /** Camera offset in the local orbital frame (x normal, y zenith, z travel). */
  local: THREE.Vector3;
  lastSmooth: THREE.Vector3;
  prevRight: THREE.Vector3;
  prevUp: THREE.Vector3;
  prevForward: THREE.Vector3;
  chase: boolean;
  /** Earth-fixed velocity in scene units per second, used for the heading. */
  velocity: THREE.Vector3;
};

export type FollowView = {
  camera: THREE.PerspectiveCamera;
  controls: {
    target: THREE.Vector3;
    minDistance: number;
    maxDistance: number;
  };
  models: Record<string, THREE.Group>;
  modelAttitudes: Partial<Record<string, THREE.Quaternion>>;
  followLight: THREE.PointLight;
};

export type StartFollowOptions = {
  now: number;
  /** Measured 1 Hz motion, for mocks without an SGP4 `sceneVel`. */
  fallbackVelocity?: THREE.Vector3;
  track: PropagatedObject[];
};

/**
 * Horizontal tangent at `radial` for a heading-less fallback. `(0, 0, 1)` is
 * collinear with the radial at the poles, so pick an axis that cannot be.
 */
const FALLBACK_TANGENT_X = new THREE.Vector3(1, 0, 0);
const FALLBACK_TANGENT_Z = new THREE.Vector3(0, 0, 1);
const FALLBACK_TANGENT_Y = new THREE.Vector3(0, 1, 0);

function horizontalTangent(radial: THREE.Vector3, target: THREE.Vector3) {
  const axis = Math.abs(radial.z) > 0.9 ? FALLBACK_TANGENT_X : FALLBACK_TANGENT_Z;
  target.crossVectors(radial, axis);
  if (target.lengthSq() < 1e-12) target.crossVectors(radial, FALLBACK_TANGENT_Y);
  return target.normalize();
}

/**
 * The SGP4 ECF velocity is authoritative. Older fixtures omit it, so the caller
 * can hand over the measured 1 Hz position delta or the track tangent instead.
 */
function resolveVelocity(
  entry: InstancedIndexEntry,
  fallback: THREE.Vector3 | undefined,
  track: PropagatedObject[]
): THREE.Vector3 {
  const sceneVel = entry.object.sceneVel;
  if (hasVelocity(sceneVel)) return new THREE.Vector3(sceneVel!.x, sceneVel!.y, sceneVel!.z);
  if (hasVelocity(fallback)) return fallback!.clone();
  if (track.length > 2 && track[0].id === entry.object.id) {
    const a = track[0].scene;
    const b = track[1].scene;
    const tangent = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    if (hasVelocity(tangent)) return tangent;
  }
  return new THREE.Vector3();
}

/** Build the chase state; returns null if the object has no usable position. */
export function startFollow(
  entry: InstancedIndexEntry,
  view: FollowView,
  options: StartFollowOptions
): FollowState | null {
  const point = entry.object.scene;
  const position = new THREE.Vector3(point.x, point.y, point.z);
  if (position.lengthSq() < 1e-9) return null;

  const radial = position.clone().normalize();
  const velocity = resolveVelocity(entry, options.fallbackVelocity, options.track);

  const forward = new THREE.Vector3();
  if (hasVelocity(velocity)) {
    forward.copy(velocity).normalize();
  } else {
    horizontalTangent(radial, forward);
  }
  // Chase in the local horizontal plane: strip any climb/sink component.
  forward.addScaledVector(radial, -forward.dot(radial));
  if (forward.lengthSq() < 1e-12) horizontalTangent(radial, forward);
  forward.normalize();
  const right = new THREE.Vector3().crossVectors(radial, forward).normalize();

  const modelKey = resolveModelKey(entry.object);
  for (const model of Object.values(view.models)) model.visible = false;
  view.models[modelKey].visible = true;

  const distance = MODEL_VIEW_DISTANCE[modelKey] ?? MODEL_VIEW_DISTANCE.payload;
  const chaseOffset = new THREE.Vector3()
    .addScaledVector(forward, -Math.cos(FOLLOW_ELEVATION) * distance)
    .addScaledVector(radial, Math.sin(FOLLOW_ELEVATION) * distance);

  view.followLight.visible = true;
  view.controls.minDistance = 0.05;
  // OrbitControls clamps after every step, including the very first frame.
  view.controls.maxDistance = Math.max(14, view.camera.position.distanceTo(view.controls.target));

  return {
    id: entry.object.id,
    smooth: position.clone(),
    from: view.camera.position.clone(),
    to: position.clone().add(chaseOffset),
    targetFrom: view.controls.target.clone(),
    upFrom: view.camera.up.clone(),
    start: options.now,
    duration: ENTRY_DURATION_MS,
    forward,
    local: new THREE.Vector3(
      chaseOffset.dot(right),
      chaseOffset.dot(radial),
      chaseOffset.dot(forward)
    ),
    lastSmooth: position.clone(),
    prevRight: right.clone(),
    prevUp: radial.clone(),
    prevForward: forward.clone(),
    chase: false,
    // Position fill uses only the authoritative ECF velocity. The fallback
    // above is a heading hint measured per tick, not a per-second rate.
    velocity: hasVelocity(entry.object.sceneVel)
      ? new THREE.Vector3(
          entry.object.sceneVel!.x,
          entry.object.sceneVel!.y,
          entry.object.sceneVel!.z
        )
      : new THREE.Vector3()
  };
}

/** Return the camera, models and fill light to the globe overview. */
export function stopFollowView(view: FollowView) {
  view.camera.up.set(0, 1, 0);
  for (const model of Object.values(view.models)) model.visible = false;
  view.followLight.visible = false;
  view.controls.minDistance = 1.55;
  view.controls.maxDistance = 14;
}

// Scratch vectors: the step runs synchronously, so one set serves every scene.
const followPosition = new THREE.Vector3();
const followDelta = new THREE.Vector3();
const followRadial = new THREE.Vector3();
const followForward = new THREE.Vector3();
const followDesired = new THREE.Vector3();
const followRight = new THREE.Vector3();
const followBasis = new THREE.Matrix4();
const arcFrom = new THREE.Vector3();
const arcTo = new THREE.Vector3();
const arcRotation = new THREE.Quaternion();
const arcStep = new THREE.Quaternion();

/** Interpolate direction and radius separately so long flights never cut through Earth. */
export function flyAroundEarth(out: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3, t: number) {
  const radius = THREE.MathUtils.lerp(from.length(), to.length(), t);
  arcFrom.copy(from).normalize();
  arcTo.copy(to).normalize();
  arcRotation.setFromUnitVectors(arcFrom, arcTo);
  arcStep.identity().slerp(arcRotation, t);
  return out.copy(arcFrom).applyQuaternion(arcStep).multiplyScalar(radius);
}

export type StepFollowOptions = {
  now: number;
  dt: number;
  fallbackVelocity?: THREE.Vector3;
  /** Hermite position for this frame — the same point the GPU draws. */
  point: THREE.Vector3;
};

/**
 * One frame of chase-camera motion. The pivot is the interpolated position
 * supplied by the caller (see `@/lib/motion`), so the chase view, picking and
 * the drawn instances never disagree about where the body is.
 */
export function stepFollowCamera(
  state: FollowState,
  entry: InstancedIndexEntry,
  view: FollowView,
  options: StepFollowOptions
) {
  const { camera, controls } = view;

  const authoritative = hasVelocity(entry.object.sceneVel);
  if (authoritative) {
    state.velocity.set(entry.object.sceneVel!.x, entry.object.sceneVel!.y, entry.object.sceneVel!.z);
  } else {
    // Never treat the measured per-tick delta as a per-second rate.
    state.velocity.set(0, 0, 0);
  }

  followPosition.copy(options.point);
  state.smooth.lerp(followPosition, 1 - Math.exp(-options.dt * 10));

  // Local basis: +X orbit normal, +Y local zenith, +Z the direction of travel.
  followRadial.copy(state.smooth).normalize();
  const fallback = options.fallbackVelocity;
  if (authoritative) {
    // Authoritative velocity already carries the true travel direction.
    followDesired.copy(state.velocity).normalize();
  } else if (hasVelocity(fallback)) {
    followDesired.set(fallback!.x, fallback!.y, fallback!.z).normalize();
    // A measured position delta is an unsigned tangent; keep the heading
    // continuous across ticks instead of flipping the camera 180 degrees.
    if (followDesired.dot(state.forward) < 0) followDesired.negate();
  }
  if (authoritative || hasVelocity(fallback)) {
    followForward.copy(state.forward).lerp(followDesired, 1 - Math.exp(-options.dt * 6));
    if (followForward.lengthSq() < 1e-10) followForward.copy(followDesired);
  } else {
    followForward.copy(state.forward);
  }
  // Keep the heading tangential to the local horizon.
  followForward.addScaledVector(followRadial, -followForward.dot(followRadial));
  if (followForward.lengthSq() < 1e-10) horizontalTangent(followRadial, followForward);
  followForward.normalize();
  state.forward.copy(followForward);
  followRight.crossVectors(followRadial, followForward).normalize();

  if (state.start > 0) {
    const t = THREE.MathUtils.clamp((options.now - state.start) / state.duration, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    state.to.copy(state.smooth)
      .addScaledVector(followRight, state.local.x)
      .addScaledVector(followRadial, state.local.y)
      .addScaledVector(followForward, state.local.z);
    flyAroundEarth(camera.position, state.from, state.to, eased);
    controls.target.lerpVectors(state.targetFrom, state.smooth, eased);
    flyAroundEarth(camera.up, state.upFrom, followRadial, eased);
    if (t >= 1) {
      state.start = 0;
      state.chase = true;
      state.lastSmooth.copy(state.smooth);
      state.prevRight.copy(followRight);
      state.prevUp.copy(followRadial);
      state.prevForward.copy(followForward);
    }
  } else {
    if (!state.chase) {
      // The entry move was interrupted by a drag: adopt the current camera
      // position as the local offset so there is no jump.
      state.chase = true;
      state.lastSmooth.copy(state.smooth);
      state.prevRight.copy(followRight);
      state.prevUp.copy(followRadial);
      state.prevForward.copy(followForward);
    }
    // Carry the user's orbit/zoom offset across the rotating basis, then
    // rebuild the world position for the new frame.
    followDelta.copy(camera.position).sub(state.lastSmooth);
    state.local.set(
      followDelta.dot(state.prevRight),
      followDelta.dot(state.prevUp),
      followDelta.dot(state.prevForward)
    );
    camera.position
      .copy(state.smooth)
      .addScaledVector(followRight, state.local.x)
      .addScaledVector(followRadial, state.local.y)
      .addScaledVector(followForward, state.local.z);
    controls.target.copy(state.smooth);
    camera.up.copy(followRadial);
    state.lastSmooth.copy(state.smooth);
    state.prevRight.copy(followRight);
    state.prevUp.copy(followRadial);
    state.prevForward.copy(followForward);
  }

  // Orient the body: +Y is the local zenith, +Z the direction of travel.
  followBasis.makeBasis(followRight, followRadial, followForward);
  const modelKey = resolveModelKey(entry.object);
  if (state.chase) controls.maxDistance = Math.max(0.6, MODEL_VIEW_DISTANCE[modelKey] * 3);
  const model = view.models[modelKey] ?? view.models.payload;
  model.position.copy(state.smooth);
  model.quaternion.setFromRotationMatrix(followBasis);
  const attitude = view.modelAttitudes[modelKey];
  if (attitude) model.quaternion.multiply(attitude);

  // Orbiting the pivot must not sink the camera below the surface.
  const radius = camera.position.length();
  if (radius < 1e-9) camera.position.copy(followRadial).multiplyScalar(1.05);
  else if (radius < 1.05) camera.position.multiplyScalar(1.05 / radius);
  // Sit the fill light up and to one side so the body gets a modelled highlight.
  view.followLight.position
    .copy(camera.position)
    .addScaledVector(followRadial, 0.16)
    .addScaledVector(followRight, 0.07);
}

/** Reusable attitude quaternions for the chase models. */
export function createModelAttitudes() {
  return Object.fromEntries(
    Object.entries(MODEL_ATTITUDE).map(([type, angles]) => [
      type,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(angles![0], angles![1], angles![2]))
    ])
  ) as Partial<Record<string, THREE.Quaternion>>;
}
