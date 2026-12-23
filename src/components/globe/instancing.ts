/**
 * Instanced rendering for the globe: geometry factories, capacity management,
 * and the per-catalog write pass that fills the instance, velocity and glow
 * buffers. Kept out of `GlobeScene` so that file only owns the scene lifecycle.
 */
import * as THREE from "three";

import {
  type ColorMode,
  type ObjectClass,
  type PropagatedObject
} from "@/lib/orbit";

import {
  GLOW_SHADOW_DIM,
  SELECTED_COLOR,
  colorFor,
  colorRgbFor,
  ensureGlowCapacity,
  lightLevel,
  queueRows,
  shadowBlend,
  writeGlowColor,
  type GlowLayer
} from "./glow";

export type InstancedIndexEntry = {
  group: ObjectClass;
  index: number;
  /** Slot in the shared glow buffer, used to hide one dot while following. */
  glowIndex: number;
  /** Last discrete hue for modes that can change independently of light. */
  baseColor?: string;
  inShadow: boolean;
  /** Light fraction carried by the last pack, for in-place repaints. */
  light?: number;
  object: PropagatedObject;
  /** Pass that last wrote this entry, so stale entries can be pruned. */
  pass?: number;
  /** Snapshot of the last colour write, so a 1 Hz pack skips unchanged colours. */
  paintedMode?: ColorMode;
  paintedLight?: number;
  paintedSelected?: boolean;
  paintedHidden?: boolean;
};

/** Monotonic per-pack pass id; entries from an older pass are stale. */
let packPass = 0;

// -- tiny geometry factories for each object type --

function geoPayload() {
  // central bus (box shape)
  const bus = new THREE.BoxGeometry(0.009, 0.009, 0.014);
  // solar panels (two large flat rectangles)
  const panelL = new THREE.BoxGeometry(0.022, 0.002, 0.008);
  panelL.translate(-0.016, 0, 0);
  const panelR = new THREE.BoxGeometry(0.022, 0.002, 0.008);
  panelR.translate(0.016, 0, 0);
  // antenna dish (small cone pointing up)
  const dish = new THREE.ConeGeometry(0.005, 0.008, 6);
  dish.translate(0, 0.008, 0);
  // antenna stem
  const stem = new THREE.CylinderGeometry(0.0012, 0.0012, 0.006, 4);
  stem.translate(0, 0.004, 0);
  return mergeGeometries([bus, panelL, panelR, dish, stem]);
}

function geoDebris() {
  const geo = new THREE.TetrahedronGeometry(0.013, 0);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, pos.getX(i) * (0.6 + Math.random() * 0.8));
    pos.setY(i, pos.getY(i) * (0.6 + Math.random() * 0.8));
    pos.setZ(i, pos.getZ(i) * (0.6 + Math.random() * 0.8));
  }
  geo.computeVertexNormals();
  return geo;
}

function geoRocket() {
  const body = new THREE.CylinderGeometry(0.007, 0.009, 0.026, 8);
  const nose = new THREE.ConeGeometry(0.007, 0.01, 8);
  nose.translate(0, 0.018, 0);
  return mergeGeometries([body, nose]);
}

function geoUnknown() {
  return new THREE.SphereGeometry(0.012, 8, 6);
}

function mergeGeometries(geos: THREE.BufferGeometry[]) {
  const positions: number[] = [];
  const normals: number[] = [];
  for (const geo of geos) {
    // Indexed primitives reuse vertices; flatten their triangles before merging.
    const triangles = geo.index ? geo.toNonIndexed() : geo;
    const pa = triangles.getAttribute("position") as THREE.BufferAttribute;
    const na = triangles.getAttribute("normal") as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      positions.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      normals.push(na.getX(i), na.getY(i), na.getZ(i));
    }
    if (triangles !== geo) triangles.dispose();
    geo.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}

const GEOMETRIES: Record<ObjectClass, THREE.BufferGeometry> = {
  payload: geoPayload(),
  debris: geoDebris(),
  rocket: geoRocket(),
  unknown: geoUnknown()
};

// -- helpers for instanced rendering --

export type InstancedGroups = Record<ObjectClass, THREE.InstancedMesh>;

export const OBJECT_CLASSES: ObjectClass[] = ["payload", "debris", "rocket", "unknown"];

/** Capacity is grown on demand — no point reserving 10k instances per class. */
export const INITIAL_CAPACITY = 1024;

/**
 * Simulated seconds of linear extrapolation applied to the GPU buffers. One
 * second of LEO travel is a short chord, but 600x playback would otherwise
 * shoot bodies off on a tangent, so the fill-in is capped.
 *
 * WP1: the renderer now interpolates between two lookahead snapshots, so this
 * only remains as the flat cap / legacy helper. `motion.ts` owns the cap that
 * `motionParameter()` applies.
 */
export function extrapolationSeconds(elapsedSec: number, timeScale: number): number {
  if (!(timeScale > 0)) return 0;
  const realLimit = timeScale > 60 ? 2 : 1.25;
  return Math.min(Math.min(Math.max(elapsedSec, 0), realLimit) * timeScale, 15);
}

/**
 * Shared per-frame Hermite state: `uS` is the position inside the A -> B
 * segment, `uSpan` its length in simulated seconds, `uOverrun` the capped
 * tangent extrapolation used when the render instant falls outside it. One
 * object, so every instanced mesh and the glow layer stay in lockstep.
 */
export type MotionUniforms = {
  uS: { value: number };
  uSpan: { value: number };
  uOverrun: { value: number };
};

export function createMotionUniforms(): MotionUniforms {
  return { uS: { value: 0 }, uSpan: { value: 0 }, uOverrun: { value: 0 } };
}

/** Base glow hue for an entry in the active paint mode. */
export function glowColor(entry: InstancedIndexEntry, colorMode: ColorMode, target: THREE.Color) {
  target.set(colorFor(entry.object, colorMode));
  // Continuous penumbra, identical to the instanced meshes' eclipse dimming.
  if (colorMode !== "shadow") {
    target.multiplyScalar(GLOW_SHADOW_DIM + (1 - GLOW_SHADOW_DIM) * lightLevel(entry.object));
  }
  return target;
}

/**
 * True only for a real, non-degenerate velocity. The `{0, 0, 0}` that older
 * fixtures carry means "unknown", not "stationary", so callers must treat it
 * as absent instead of letting it mask a fallback.
 */
export function hasVelocity(v?: { x: number; y: number; z: number } | null): boolean {
  return Boolean(v && v.x * v.x + v.y * v.y + v.z * v.z > 1e-18);
}

/**
 * Instances are never rotated or scaled, so their matrices stay the identity
 * with a translated origin. Seeding the identity once per allocation lets the
 * per-tick loop write three floats instead of composing a full matrix.
 */
export function seedIdentityMatrices(mesh: THREE.InstancedMesh) {
  const array = mesh.instanceMatrix.array as Float32Array;
  for (let i = 0; i < mesh.instanceMatrix.count; i += 1) {
    const base = i * 16;
    array[base] = 1;
    array[base + 5] = 1;
    array[base + 10] = 1;
    array[base + 15] = 1;
  }
}

/**
 * Every instance carries both endpoints of its interpolation segment (A is
 * the instance matrix translation) so the vertex shader can place it between
 * the lookahead snapshots without a per-frame CPU pass.
 */
function createVec3Attribute(capacity: number) {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  attribute.setUsage(THREE.DynamicDrawUsage);
  return attribute;
}

/**
 * Cubic Hermite placement in the vertex shader, branch for branch identical to
 * `sampleMotion()` in `@/lib/motion`. `uSpan == 0` (A = B, paused, or a single
 * snapshot) degenerates to the linear fill; outside [0, 1] the tangent at the
 * nearer endpoint is extrapolated by `uOverrun`, already capped on the CPU.
 * The material colour stays white: three multiplies `material.color *
 * instanceColor`, so tinting the material would corrupt every catalog hue and
 * the amber selection highlight.
 */
/**
 * On-screen size cap for the instanced icons. `uIconScale` is the projection
 * scale in pixels per unit of angular size (kept in sync with the glow layer
 * by the render loop); `uIconSize` is the icon's half-width in Earth radii.
 * Together they let the vertex shader hold every icon under `uIconMaxPx`
 * pixels however close the camera flies, so a zoomed-in shell stays a field of
 * small markers instead of a wall of overlapping silhouettes.
 */
export const iconSizeUniforms = {
  uIconScale: { value: 1200 },
  uIconMaxPx: { value: 7 },
  uIconSize: { value: 0.027 },
  /** 0 hides the detailed meshes at overview zoom; 1 shows them up close. */
  uIconFade: { value: 1 }
};

export function applyMotionShader(material: THREE.MeshBasicMaterial, motion: MotionUniforms) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uS = motion.uS;
    shader.uniforms.uSpan = motion.uSpan;
    shader.uniforms.uOverrun = motion.uOverrun;
    shader.uniforms.uIconScale = iconSizeUniforms.uIconScale;
    shader.uniforms.uIconMaxPx = iconSizeUniforms.uIconMaxPx;
    shader.uniforms.uIconSize = iconSizeUniforms.uIconSize;
    shader.uniforms.uIconFade = iconSizeUniforms.uIconFade;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
        attribute vec3 aVelA;
        attribute vec3 aPosB;
        attribute vec3 aVelB;
        uniform float uS;
        uniform float uSpan;
        uniform float uOverrun;
        uniform float uIconScale;
        uniform float uIconMaxPx;
        uniform float uIconSize;
        uniform float uIconFade;`
      )
      .replace(
        "#include <project_vertex>",
        /* glsl */ `
        vec4 mvPosition = instanceMatrix * vec4( transformed, 1.0 );
        vec3 motionA = instanceMatrix[3].xyz;
        // Shape offset in model space; the instance matrix only translates.
        vec3 motionLocal = mvPosition.xyz - motionA;
        vec3 motionCenter;
        if ( uSpan == 0.0 || uS <= 0.0 ) {
          motionCenter = motionA + aVelA * uOverrun;
        } else if ( uS >= 1.0 ) {
          motionCenter = aPosB + aVelB * uOverrun;
        } else {
          float s2 = uS * uS;
          float s3 = s2 * uS;
          motionCenter = (2.0 * s3 - 3.0 * s2 + 1.0) * motionA
            + (s3 - 2.0 * s2 + uS) * uSpan * aVelA
            + (-2.0 * s3 + 3.0 * s2) * aPosB
            + (s3 - s2) * uSpan * aVelB;
        }
        // Cap the apparent size: satellites close to the camera would otherwise
        // balloon into silhouettes that bury the planet.
        float iconDist = distance( cameraPosition, motionCenter );
        motionLocal *= uIconFade
          * min( 1.0, ( uIconMaxPx * iconDist ) / ( uIconScale * uIconSize ) );
        mvPosition = modelViewMatrix * vec4( motionCenter + motionLocal, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        `
      );
  };
}

function createGroupGeometry(type: ObjectClass, capacity: number) {
  // The clone keeps the source geometry immutable (and its vertex count, which
  // the merge test asserts on) while giving each live mesh its own motion
  // buffers. `position` counts are identical to the source.
  const geometry = GEOMETRIES[type].clone();
  geometry.setAttribute("aVelA", createVec3Attribute(capacity));
  geometry.setAttribute("aPosB", createVec3Attribute(capacity));
  geometry.setAttribute("aVelB", createVec3Attribute(capacity));
  return geometry;
}

function createGroupMaterial(motion: MotionUniforms) {
  // White so `material.color * instanceColor` leaves the per-instance hue
  // untouched — a tinted material darkened every catalog colour.
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  applyMotionShader(material, motion);
  return material;
}

export function createGroup(
  type: ObjectClass,
  capacity: number,
  motion: MotionUniforms = createMotionUniforms()
) {
  // Unlit, so an object reads the same on the day and night side — the classic
  // tracker look, and the per-instance colour then carries all the meaning
  // (class hue, eclipse dimming, selection).
  const mesh = new THREE.InstancedMesh(
    createGroupGeometry(type, capacity),
    createGroupMaterial(motion),
    capacity
  );
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  seedIdentityMatrices(mesh);
  return mesh;
}

export function ensureCapacity(
  mesh: THREE.InstancedMesh,
  needed: number,
  motion: MotionUniforms = createMotionUniforms()
) {
  const current = mesh.instanceMatrix.count;
  if (needed <= current) return mesh;

  const capacity = Math.max(needed, current * 2);
  // A fresh clone owns the resized motion buffers. Mutating the old geometry
  // in place left its previous GPU buffer with no owner to free it.
  const geometry = mesh.geometry.clone();
  geometry.setAttribute("aVelA", createVec3Attribute(capacity));
  geometry.setAttribute("aPosB", createVec3Attribute(capacity));
  geometry.setAttribute("aVelB", createVec3Attribute(capacity));
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  applyMotionShader(material, motion);
  const next = new THREE.InstancedMesh(geometry, material, capacity);
  next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  next.frustumCulled = false;
  next.count = 0;
  seedIdentityMatrices(next);
  return next;
}

// -- per-catalog buffer writes ---------------------------------------------

export type PlaceObjectsOptions = {
  objects: PropagatedObject[];
  pickSlots?: string[];
  groups: InstancedGroups;
  idToIndex: Map<string, InstancedIndexEntry>;
  glow: GlowLayer;
  motion: MotionUniforms;
  colorMode: ColorMode;
  selectedId: string | null;
  followingId: string | null;
};

const reusableColor = new THREE.Color();
const selectedColor = new THREE.Color(SELECTED_COLOR);
const baseRgb = { r: 0, g: 0, b: 0 };

// Every live motion row is rewritten. Replace pending updates instead of
// uploading the unused capacity left behind after a catalog filter.
function uploadMotion(attribute: THREE.BufferAttribute, count: number) {
  if (!count) return;
  attribute.clearUpdateRanges();
  queueRows(attribute, 0, count - 1);
}

/**
 * Fill the instance matrices, motion buffers and glow points for one catalog
 * snapshot. Returns the (possibly regrown) group map: a grown mesh is a new
 * instance and the caller must store it back on the scene state.
 *
 * Instance translation holds endpoint A; `aPosB`/`aVelB` the lookahead reply
 * and `aVelA` the tangent at A. Objects without a previous snapshot (fixtures,
 * single-reply builds) seed A = B = `object.scene`, which the shader renders
 * unchanged.
 */
export function placeObjects({
  objects,
  pickSlots,
  groups: initialGroups,
  idToIndex,
  glow,
  motion,
  colorMode,
  selectedId,
  followingId
}: PlaceObjectsOptions): InstancedGroups {
  let groups = initialGroups;

  // Grow the glow buffers here, with the instance meshes: every caller routes
  // through this pass, so no path can write past the initial 1,024 slots and
  // silently drop glow dots (and their `aPickId` picking ids).
  const glowBefore = glow.geometry;
  ensureGlowCapacity(glow, objects.length);
  let regrown = glow.geometry !== glowBefore;

  // count per type & ensure capacity
  const counts: Record<ObjectClass, number> = { payload: 0, debris: 0, rocket: 0, unknown: 0 };
  for (const obj of objects) counts[obj.objectType] += 1;

  for (const type of OBJECT_CLASSES) {
    const needed = counts[type];
    let mesh = groups[type];
    if (needed > mesh.instanceMatrix.count) {
      const old = mesh;
      const next = ensureCapacity(old, needed, motion);
      if (next !== old) {
        const parent = old.parent;
        old.removeFromParent();
        (old.material as THREE.Material).dispose();
        // The grown mesh owns a fresh cloned geometry; release the old VBOs.
        old.geometry.dispose();
        old.dispose();
        parent?.add(next);
        groups = { ...groups, [type]: next };
        // Fresh instance/glow buffers start blank, so every colour must repaint.
        regrown = true;
      }
      mesh = next;
    }
    mesh.count = needed;
  }

  const pass = (packPass += 1);
  let written = 0;
  const forceColors = regrown;

  // Next free instance slot per class; the id map is the only reverse index.
  const slotCounts: Record<ObjectClass, number> = {
    payload: 0,
    debris: 0,
    rocket: 0,
    unknown: 0
  };

  /** Per-class buffer views, resolved once instead of per object. */
  const motionBuffers = Object.fromEntries(
    OBJECT_CLASSES.map((type) => {
      const geometry = groups[type].geometry;
      return [
        type,
        {
          matrix: groups[type].instanceMatrix.array as Float32Array,
          velA: (geometry.getAttribute("aVelA") as THREE.BufferAttribute).array as Float32Array,
          posB: (geometry.getAttribute("aPosB") as THREE.BufferAttribute).array as Float32Array,
          velB: (geometry.getAttribute("aVelB") as THREE.BufferAttribute).array as Float32Array
        }
      ];
    })
  ) as Record<ObjectClass, {
    matrix: Float32Array;
    velA: Float32Array;
    posB: Float32Array;
    velB: Float32Array;
  }>;

  const firstColor = { payload: -1, debris: -1, rocket: -1, unknown: -1 };
  const lastColor = { ...firstColor };
  let firstGlow = -1;
  let lastGlow = -1;

  // The glow layer mirrors the same list, so it is written here instead of in
  // a second pass over 16k objects.
  const glowPosition = glow.geometry.getAttribute("position") as THREE.BufferAttribute;
  const glowColorAttr = glow.geometry.getAttribute("color") as THREE.BufferAttribute;
  const glowVelA = glow.geometry.getAttribute("aVelA") as THREE.BufferAttribute;
  const glowPosB = glow.geometry.getAttribute("aPosB") as THREE.BufferAttribute;
  const glowVelB = glow.geometry.getAttribute("aVelB") as THREE.BufferAttribute;
  const glowPositions = glowPosition.array as Float32Array;
  const glowColors = glowColorAttr.array as Float32Array;
  const glowVelocitiesA = glowVelA.array as Float32Array;
  const glowPositionsB = glowPosB.array as Float32Array;
  const glowVelocitiesB = glowVelB.array as Float32Array;
  let glowIndex = 0;

  for (const obj of objects) {
    const type = obj.objectType;
    const mesh = groups[type];
    const buffers = motionBuffers[type];
    const index = slotCounts[type];
    if (index >= mesh.instanceMatrix.count) continue;
    slotCounts[type] = index + 1;

    // A is the previous reply; a fixture without one renders exactly at B.
    const posA = obj.prevScene ?? obj.scene;
    const velA = obj.prevSceneVel ?? obj.sceneVel;
    const velB = obj.sceneVel;

    // Position only: the identity part of the matrix was seeded once when the
    // buffer was allocated, so three floats per instance are enough.
    const base = index * 16;
    buffers.matrix[base + 12] = posA.x;
    buffers.matrix[base + 13] = posA.y;
    buffers.matrix[base + 14] = posA.z;
    // Always write the full scale: a previous slot left at 0 would make the
    // object vanish permanently after a follow/shift rebuild.
    const isHidden = obj.id === followingId;
    const scale = isHidden ? 0 : 1;
    buffers.matrix[base] = scale;
    buffers.matrix[base + 5] = scale;
    buffers.matrix[base + 10] = scale;

    const velocityBase = index * 3;
    buffers.velA[velocityBase] = velA?.x ?? 0;
    buffers.velA[velocityBase + 1] = velA?.y ?? 0;
    buffers.velA[velocityBase + 2] = velA?.z ?? 0;
    buffers.posB[velocityBase] = obj.scene.x;
    buffers.posB[velocityBase + 1] = obj.scene.y;
    buffers.posB[velocityBase + 2] = obj.scene.z;
    buffers.velB[velocityBase] = velB?.x ?? 0;
    buffers.velB[velocityBase + 1] = velB?.y ?? 0;
    buffers.velB[velocityBase + 2] = velB?.z ?? 0;

    const light = lightLevel(obj);
    const isSelected = obj.id === selectedId;
    const glowBase = glowIndex * 3;

    // Reuse the entry when the id survived the previous pass: a 1 Hz pack must
    // not allocate 16k index objects (that churn is what a major GC feeds on).
    let entry = idToIndex.get(obj.id);
    const hue = colorMode === "altitude" || colorMode === "group"
      ? colorFor(obj, colorMode)
      : undefined;
    const needsColor =
      forceColors ||
      !entry ||
      entry.index !== index ||
      entry.glowIndex !== glowIndex ||
      entry.group !== type ||
      entry.baseColor !== hue ||
      entry.paintedMode !== colorMode ||
      entry.paintedLight !== light ||
      entry.paintedSelected !== isSelected ||
      entry.paintedHidden !== isHidden;

    if (needsColor) {
      colorRgbFor(obj, colorMode, baseRgb);
      if (isSelected) {
        mesh.setColorAt(index, selectedColor);
      } else {
        const blend = shadowBlend(colorMode, light);
        reusableColor.setRGB(baseRgb.r * blend, baseRgb.g * blend, baseRgb.b * blend);
        mesh.setColorAt(index, reusableColor);
      }
      if (firstColor[type] < 0) firstColor[type] = index;
      lastColor[type] = index;
      if (firstGlow < 0) firstGlow = glowIndex;
      lastGlow = glowIndex;

      // Glow: brighter than the mesh so objects read at full-globe zoom, and
      // dimmed in eclipse — the same cue the meshes use.
      if (isHidden) {
        glowColors[glowBase] = 0;
        glowColors[glowBase + 1] = 0;
        glowColors[glowBase + 2] = 0;
      } else if (isSelected) {
        glowColors[glowBase] = selectedColor.r;
        glowColors[glowBase + 1] = selectedColor.g;
        glowColors[glowBase + 2] = selectedColor.b;
      } else {
        const glowBlend =
          colorMode === "shadow"
            ? 1
            : GLOW_SHADOW_DIM + (1 - GLOW_SHADOW_DIM) * light;
        glowColors[glowBase] = baseRgb.r * glowBlend;
        glowColors[glowBase + 1] = baseRgb.g * glowBlend;
        glowColors[glowBase + 2] = baseRgb.b * glowBlend;
      }
    }

    if (!entry) {
      entry = {
        group: type,
        index,
        glowIndex,
        inShadow: obj.inShadow,
        light,
        object: obj
      };
      idToIndex.set(obj.id, entry);
    } else {
      entry.group = type;
      entry.index = index;
      entry.glowIndex = glowIndex;
      entry.inShadow = obj.inShadow;
      entry.light = light;
      entry.object = obj;
    }
    if (needsColor) {
      entry.baseColor = hue;
      entry.paintedMode = colorMode;
      entry.paintedLight = light;
      entry.paintedSelected = isSelected;
      entry.paintedHidden = isHidden;
    }
    entry.pass = pass;
    if (pickSlots) pickSlots[glowIndex] = obj.id;
    written += 1;

    glowPositions[glowBase] = posA.x;
    glowPositions[glowBase + 1] = posA.y;
    glowPositions[glowBase + 2] = posA.z;
    glowVelocitiesA[glowBase] = velA?.x ?? 0;
    glowVelocitiesA[glowBase + 1] = velA?.y ?? 0;
    glowVelocitiesA[glowBase + 2] = velA?.z ?? 0;
    glowPositionsB[glowBase] = obj.scene.x;
    glowPositionsB[glowBase + 1] = obj.scene.y;
    glowPositionsB[glowBase + 2] = obj.scene.z;
    glowVelocitiesB[glowBase] = velB?.x ?? 0;
    glowVelocitiesB[glowBase + 1] = velB?.y ?? 0;
    glowVelocitiesB[glowBase + 2] = velB?.z ?? 0;
    glowIndex += 1;
  }

  // Drop entries for ids that are no longer visible; `written` short-circuits
  // the scan when the whole previous set was repacked.
  if (idToIndex.size > written) {
    for (const [id, entry] of idToIndex) {
      if (entry.pass !== pass) idToIndex.delete(id);
    }
  }

  if (pickSlots) pickSlots.length = glowIndex;
  uploadMotion(glowPosition, glowIndex);
  if (firstGlow >= 0) queueRows(glowColorAttr, firstGlow, lastGlow);
  uploadMotion(glowVelA, glowIndex);
  uploadMotion(glowPosB, glowIndex);
  uploadMotion(glowVelB, glowIndex);
  glow.points.geometry.setDrawRange(0, glowIndex);

  for (const type of OBJECT_CLASSES) {
    const mesh = groups[type];
    uploadMotion(mesh.instanceMatrix, mesh.count);
    mesh.boundingSphere = null;
    if (firstColor[type] >= 0 && mesh.instanceColor) {
      queueRows(mesh.instanceColor, firstColor[type], lastColor[type]);
    }
    for (const name of ["aVelA", "aPosB", "aVelB"]) {
      const attribute = mesh.geometry.getAttribute(name);
      if (attribute) uploadMotion(attribute as THREE.BufferAttribute, mesh.count);
    }
  }

  return groups;
}

/**
 * The modelled object keeps its instanced copy in the buffer; collapsing its
 * scale hides it so the small unlit primitive cannot poke through the detailed
 * body. Only the uniform scale terms are touched.
 */
export function setInstanceScale(
  entry: InstancedIndexEntry,
  scale: number,
  groups: InstancedGroups
) {
  const mesh = groups[entry.group];
  const array = mesh.instanceMatrix.array as Float32Array;
  const base = entry.index * 16;
  array[base] = scale;
  array[base + 5] = scale;
  array[base + 10] = scale;
  queueRows(mesh.instanceMatrix, entry.index);
}

/** Give one instance its catalog colour and glow point back after a chase. */
export function restoreInstanceEntry(
  entry: InstancedIndexEntry,
  groups: InstancedGroups,
  glow: GlowLayer,
  selectedId: string | null,
  colorMode: ColorMode
) {
  // A selected object keeps its amber glow; painting it back to the catalog
  // hue would drop the selection cue until the next React effect.
  const isSelected = entry.object.id === selectedId;
  const color = isSelected
    ? new THREE.Color(SELECTED_COLOR)
    : glowColor(entry, colorMode, new THREE.Color());
  writeGlowColor(glow, entry.glowIndex, color);
  setInstanceScale(entry, 1, groups);
  entry.paintedMode = colorMode;
  entry.paintedLight = lightLevel(entry.object);
  entry.paintedSelected = isSelected;
  entry.paintedHidden = false;
}

export type PatchSelectionOptions = {
  groups: InstancedGroups;
  glow: GlowLayer;
  idToIndex: Map<string, InstancedIndexEntry>;
  previousId: string | null;
  selectedId: string | null;
  colorMode: ColorMode;
  followingId: string | null;
};

/**
 * Selection highlight: patches at most two objects in place instead of
 * rebuilding 16k instances.
 */
export function patchSelection({
  groups,
  glow,
  idToIndex,
  previousId,
  selectedId,
  colorMode,
  followingId
}: PatchSelectionOptions) {
  const selectedColor = new THREE.Color(SELECTED_COLOR);
  const reusableColor = new THREE.Color();

  if (previousId && previousId !== selectedId) {
    const prev = idToIndex.get(previousId);
    if (prev) {
      const light = lightLevel(prev.object);
      reusableColor.set(colorFor(prev.object, colorMode));
      reusableColor.multiplyScalar(shadowBlend(colorMode, light));
      groups[prev.group].setColorAt(prev.index, reusableColor);
      queueRows(groups[prev.group].instanceColor!, prev.index);
      const hidden = followingId === prev.object.id;
      writeGlowColor(
        glow,
        prev.glowIndex,
        hidden ? null : glowColor(prev, colorMode, reusableColor)
      );
      prev.paintedMode = colorMode;
      prev.paintedLight = light;
      prev.paintedSelected = false;
      prev.paintedHidden = hidden;
    }
  }
  if (selectedId) {
    const info = idToIndex.get(selectedId);
    if (info) {
      groups[info.group].setColorAt(info.index, selectedColor);
      queueRows(groups[info.group].instanceColor!, info.index);
      const hidden = followingId === selectedId;
      writeGlowColor(glow, info.glowIndex, hidden ? null : selectedColor);
      info.paintedMode = colorMode;
      info.paintedLight = lightLevel(info.object);
      info.paintedSelected = true;
      info.paintedHidden = hidden;
    }
  }
}
