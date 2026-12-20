/**
 * Object picking, shared by hover and click so the object under the pointer is
 * always the object a click selects.
 *
 * The GPU path renders a tiny patch around the pointer into an offscreen target
 * where every object is painted as its 24-bit slot id, then reads the patch back
 * and keeps the non-empty pixel nearest the pointer. Cost is one small draw +
 * one small readback, independent of the object count, and the hit is exactly
 * what the glow layer drew: same Hermite segment, same point size, and the far
 * side of the Earth is depth-occluded.
 *
 * The CPU scan (`pickNearestVisibleObject`) stays as the fallback for jsdom, a
 * lost context or a failed readback.
 */
import * as THREE from "three";

import type { GlowLayer } from "./glow";
import type { InstancedIndexEntry } from "./instancing";

// ---- CPU picking ----------------------------------------------------------

/** Pointer distance, in CSS pixels, that still counts as "on" an object. */
export const HOVER_RADIUS_PX = 14;
/** Click gets a slightly larger target than hover — same ranking, more slack. */
export const CLICK_RADIUS_PX = 18;

/** Earth is drawn at radius 1; the pick shell sits just inside it. */
export const EARTH_OCCLUSION_RADIUS = 0.998;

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

// ---- GPU picking ----------------------------------------------------------

/** Slots 0 .. 16777214 fit in 24 bits; id `0` is reserved for empty space. */
export const MAX_PICK_SLOTS = 0xffffff - 1;

/** A 24-bit pick id as `[r, g, b]` bytes. `0, 0, 0` means "nothing here". */
export function encodePickId(slot: number): [number, number, number] {
  const id = Math.floor(slot) + 1;
  if (!Number.isFinite(id) || id < 1 || id > 0xffffff) {
    throw new RangeError(`pick slot out of range: ${slot}`);
  }
  return [(id >> 16) & 0xff, (id >> 8) & 0xff, id & 0xff];
}

/** Inverse of `encodePickId`; `null` for the empty (0, 0, 0) background. */
export function decodePickId(r: number, g: number, b: number): number | null {
  const id = ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
  return id === 0 ? null : id - 1;
}

/**
 * Nearest non-empty pixel in an RGBA patch, searched in a disc of `radiusPx`
 * around `(centerX, centerY)`.
 *
 * Equal screen distances break toward the closer object: when `depthAt` is
 * given it returns a "nearness" byte (larger = closer), which the pick shader
 * writes into alpha. Pixels that also tie on nearness keep the first one in
 * row-major order, so the result is deterministic.
 *
 * @returns the packed 24-bit id (1 .. 0xffffff), or null when nothing is there.
 */
export function selectNearestPickPixel(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  radiusPx: number,
  depthAt?: (pixelIndex: number) => number
): number | null {
  let bestId: number | null = null;
  let bestDistance = radiusPx * radiusPx;
  let bestDepth = -1;

  for (let y = 0; y < height; y += 1) {
    const dy = y - centerY;
    for (let x = 0; x < width; x += 1) {
      const base = (y * width + x) * 4;
      const id =
        (pixels[base] << 16) | (pixels[base + 1] << 8) | pixels[base + 2];
      if (id === 0) continue;
      const dx = x - centerX;
      const distance = dx * dx + dy * dy;
      if (distance > bestDistance) continue;
      const depth = depthAt ? depthAt(y * width + x) : 0;
      // Strictly nearer wins; on an exact tie the closer object wins.
      if (bestId === null || distance < bestDistance || (distance === bestDistance && depth > bestDepth)) {
        bestDistance = distance;
        bestDepth = depth;
        bestId = id;
      }
    }
  }

  return bestId;
}

const PICK_VERTEX = /* glsl */ `
  attribute vec3 aVelA;
  attribute vec3 aPosB;
  attribute vec3 aVelB;
  attribute vec3 aPickId;
  uniform float uS;
  uniform float uSpan;
  uniform float uOverrun;
  uniform float uScale;
  uniform float uSize;
  varying vec3 vPickColor;
  varying float vDepth;
  void main() {
    // Branch for branch the glow layer's Hermite segment: pick == what is drawn.
    vec3 center;
    if ( uSpan == 0.0 || uS <= 0.0 ) {
      center = position + aVelA * uOverrun;
    } else if ( uS >= 1.0 ) {
      center = aPosB + aVelB * uOverrun;
    } else {
      float s2 = uS * uS;
      float s3 = s2 * uS;
      center = (2.0 * s3 - 3.0 * s2 + 1.0) * position
        + (s3 - 2.0 * s2 + uS) * uSpan * aVelA
        + (-2.0 * s3 + 3.0 * s2) * aPosB
        + (s3 - s2) * uSpan * aVelB;
    }
    vec4 view = modelViewMatrix * vec4(center, 1.0);
    // The drawn dot, with a floor so a distant 1.5 px point stays hittable.
    gl_PointSize = clamp(uSize * uScale / max(-view.z, 0.001), 3.0, 16.0);
    gl_Position = projectionMatrix * view;
    vPickColor = aPickId;
    vDepth = -view.z;
  }
`;

const PICK_FRAGMENT = /* glsl */ `
  varying vec3 vPickColor;
  varying float vDepth;
  uniform float uLogNear;
  uniform float uLogSpan;
  void main() {
    if (length(gl_PointCoord - vec2(0.5)) > 0.5) discard;
    // Solid id colour; alpha carries nearness so equal-distance ties break
    // toward the closer object (8-bit, a tie-break hint only).
    float nearness = clamp(
      1.0 - (log2(max(vDepth, 0.001)) - uLogNear) / uLogSpan,
      0.0,
      1.0
    );
    gl_FragColor = vec4(vPickColor, nearness);
  }
`;

/** Fixed initial patch; grows to the largest radius asked for. */
const INITIAL_PATCH_PX = 37;

export type GpuPick = {
  scene: THREE.Scene;
  points: THREE.Points;
  material: THREE.ShaderMaterial;
  earth: THREE.Mesh;
  target: THREE.WebGLRenderTarget;
  pixels: Uint8Array;
  /** slot -> object id, rebuilt by `syncPickSlots` after every GPU pack. */
  slots: string[];
};

export type GpuPickContext = {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  glow: GlowLayer;
};

const drawingBuffer = new THREE.Vector2();

function createTarget(size: number) {
  return new THREE.WebGLRenderTarget(size, size, {
    depthBuffer: true,
    stencilBuffer: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType
  });
}

/**
 * The pick scene: an Earth sphere that only writes depth (so satellites behind
 * the planet are occluded exactly as they are hidden on screen) plus a point
 * layer sharing the glow geometry and motion uniforms.
 */
export function createGpuPick(glow: GlowLayer): GpuPick {
  const material = new THREE.ShaderMaterial({
    vertexShader: PICK_VERTEX,
    fragmentShader: PICK_FRAGMENT,
    uniforms: {
      uS: glow.material.uniforms.uS,
      uSpan: glow.material.uniforms.uSpan,
      uOverrun: glow.material.uniforms.uOverrun,
      uScale: glow.material.uniforms.uScale,
      uSize: glow.material.uniforms.uSize,
      uLogNear: { value: 0 },
      uLogSpan: { value: 1 }
    },
    depthTest: true,
    depthWrite: true,
    transparent: false,
    blending: THREE.NoBlending
  });
  // `geometry` is assigned to `glow.geometry` on every pick; the glow layer
  // owns that buffer, so it is never disposed from here.
  const points = new THREE.Points(glow.geometry, material);
  points.frustumCulled = false;
  // Opaque draws sort by depth of the object origin, and the Points object sits
  // at the origin like the Earth does. Draw the occluder first explicitly so a
  // far-side satellite can never paint over the pixel the Earth now hides.
  points.renderOrder = 1;

  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_OCCLUSION_RADIUS, 48, 48),
    new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true })
  );

  const scene = new THREE.Scene();
  // Empty pixels must decode to the reserved slot 0, i.e. pure black. The
  // renderer clears to the scene background, so make it explicit instead of
  // inheriting whatever the main scene left behind.
  scene.background = new THREE.Color(0x000000);
  scene.add(earth, points);
  const target = createTarget(INITIAL_PATCH_PX);
  return {
    scene,
    points,
    material,
    earth,
    target,
    pixels: new Uint8Array(INITIAL_PATCH_PX * INITIAL_PATCH_PX * 4),
    slots: []
  };
}

/** Free everything the pick scene owns. The shared glow geometry stays alive. */
export function disposeGpuPick(pick: GpuPick) {
  pick.scene.remove(pick.points, pick.earth);
  pick.target.dispose();
  pick.material.dispose();
  pick.earth.geometry.dispose();
  (pick.earth.material as THREE.Material).dispose();
}

/** slot -> id reverse index; one pass per GPU pack, never per pointer move. */
export function syncPickSlots(pick: GpuPick, entries: Map<string, InstancedIndexEntry>) {
  for (const entry of entries.values()) {
    if (entry.glowIndex >= 0) pick.slots[entry.glowIndex] = entry.object.id;
  }
}

function ensureTarget(pick: GpuPick, side: number) {
  if (pick.target.width >= side) return;
  pick.target.setSize(side, side);
  pick.pixels = new Uint8Array(side * side * 4);
}

/** Vertical centre of the readback patch, clamped when the pointer is at an edge. */
export function pickPatchCenterY(patchH: number, topY: number, originY: number): number {
  return Math.min(patchH - 1, Math.max(0, patchH - 1 - (Math.round(topY) - originY)));
}

/**
 * Pick the object under `(clientX, clientY)` by rendering a sub-viewport patch
 * around it.
 *
 * @returns the object id; `null` when the patch is empty (a real miss — the
 *   CPU scan would only double the work), or `undefined` when the GPU path is
 *   unavailable so the caller can fall back to the CPU scan.
 */
export function pickObjectGpu(
  pick: GpuPick,
  { renderer, camera, glow }: GpuPickContext,
  rect: Rect,
  clientX: number,
  clientY: number,
  radiusPx: number
): string | null | undefined {
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    typeof renderer.getDrawingBufferSize !== "function" ||
    typeof renderer.setRenderTarget !== "function" ||
    typeof renderer.getRenderTarget !== "function" ||
    typeof renderer.readRenderTargetPixels !== "function"
  ) {
    return undefined;
  }

  renderer.getDrawingBufferSize(drawingBuffer);
  if (drawingBuffer.x <= 0 || drawingBuffer.y <= 0) return undefined;

  // CSS pixels -> drawing-buffer pixels; WebGL's y axis points up.
  const scaleX = drawingBuffer.x / rect.width;
  const scaleY = drawingBuffer.y / rect.height;
  const px = (clientX - rect.left) * scaleX;
  const py = drawingBuffer.y - (clientY - rect.top) * scaleY;
  const radiusDevice = Math.max(1, Math.round(radiusPx * Math.max(scaleX, scaleY)));
  ensureTarget(pick, 2 * radiusDevice + 1);

  const patchW = pick.target.width;
  const patchH = pick.target.height;
  // `setViewOffset` measures y from the top; keep the patch inside the buffer
  // and track where the pointer lands when it is clamped at an edge.
  const topY = drawingBuffer.y - py;
  const originX = Math.min(
    Math.max(Math.round(px) - (patchW - 1) / 2, 0),
    Math.max(0, drawingBuffer.x - patchW)
  );
  const originY = Math.min(
    Math.max(Math.round(topY) - (patchH - 1) / 2, 0),
    Math.max(0, drawingBuffer.y - patchH)
  );
  const centerX = Math.round(px) - originX;
  // Readback rows run bottom-up, so convert the centre to the target's frame.
  const centerY = pickPatchCenterY(patchH, topY, originY);

  const uLogNear = pick.material.uniforms.uLogNear;
  const uLogSpan = pick.material.uniforms.uLogSpan;
  uLogNear.value = Math.log2(Math.max(camera.near, 1e-4));
  uLogSpan.value = Math.max(Math.log2(camera.far) - uLogNear.value, 1e-3);

  let previousTarget: THREE.WebGLRenderTarget | null = null;
  let targetBound = false;
  try {
    // A capacity regrow swaps the glow geometry under us; re-read it here.
    pick.points.geometry = glow.geometry;
    previousTarget = renderer.getRenderTarget();
    camera.setViewOffset(drawingBuffer.x, drawingBuffer.y, originX, originY, patchW, patchH);
    renderer.setRenderTarget(pick.target);
    targetBound = true;
    renderer.render(pick.scene, camera);
    renderer.readRenderTargetPixels(pick.target, 0, 0, patchW, patchH, pick.pixels);
  } finally {
    camera.clearViewOffset();
    if (targetBound) renderer.setRenderTarget(previousTarget);
  }

  const packed = selectNearestPickPixel(
    pick.pixels,
    patchW,
    patchH,
    centerX,
    centerY,
    radiusDevice,
    (index) => pick.pixels[index * 4 + 3]
  );
  if (packed === null) return null;
  const slot = decodePickId((packed >> 16) & 0xff, (packed >> 8) & 0xff, packed & 0xff);
  return slot === null ? null : pick.slots[slot] ?? null;
}
