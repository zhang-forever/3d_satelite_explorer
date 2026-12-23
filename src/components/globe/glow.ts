/**
 * Paint mode, additive glow layer and its per-object colour writes.
 *
 * `colorFor` is the one colour lookup for every paint mode: it is what lets the
 * instanced cloud, the glow layer and the selection patch agree on the same hue
 * for an object.
 *
 * The instanced meshes read well up close, but at a full-globe zoom 16k
 * satellites shrink to a few pixels of dark geometry. Reference trackers
 * (satellitemap.space, stuffin.space) draw each object as a bright additive
 * point, so a single `Points` layer carries the read-at-a-glance signal while
 * the meshes keep supplying shape when the camera moves in.
 *
 * The glow is a custom shader rather than a canvas sprite: no texture upload,
 * no DOM canvas (keeps the jsdom tests working), and the falloff is computed
 * per pixel. Position/shape follows the same cubic Hermite segment as the
 * instanced meshes (see `@/lib/motion`).
 *
 * The store -> GPU pass that fills these buffers lives in `./storePack`, so
 * this module never imports `./instancing`.
 */
import * as THREE from "three";

import { CATALOGS, CUSTOM_CATALOG } from "@/lib/catalogs";
import {
  OBJECT_CLASS_COLORS,
  type ColorMode,
  type PropagatedObject
} from "@/lib/orbit";

import { encodePickId } from "./picking";

// ---- paint modes ----------------------------------------------------------

const GROUP_COLOR: Record<string, string> = Object.fromEntries(
  [...CATALOGS, CUSTOM_CATALOG].map((catalog) => [catalog.id, catalog.color])
);

export const ALTITUDE_REGIME_COLORS = {
  LEO: "#22d3ee",
  MEO: "#f59e0b",
  GEO: "#a855f7",
  HEO: "#fb7185"
} as const;

export const SHADOW_MODE_COLORS = {
  sunlit: "#fbbf24",
  eclipsed: "#64748b"
} as const;

export function colorFor(obj: PropagatedObject, colorMode: ColorMode = "group"): string {
  switch (colorMode) {
    case "class":
      return OBJECT_CLASS_COLORS[obj.objectType];
    case "altitude": {
      const km = obj.altitudeKm;
      if (km <= 2000) return ALTITUDE_REGIME_COLORS.LEO;
      if (km >= 33000 && km <= 39000) return ALTITUDE_REGIME_COLORS.GEO;
      if (km > 39000) return ALTITUDE_REGIME_COLORS.HEO;
      return ALTITUDE_REGIME_COLORS.MEO;
    }
    case "shadow":
      // Continuous penumbra: interpolate from the eclipse hue to sunlight.
      return mixHex(
        SHADOW_MODE_COLORS.eclipsed,
        SHADOW_MODE_COLORS.sunlit,
        lightLevel(obj)
      );
    default:
      return GROUP_COLOR[obj.groupId] ?? OBJECT_CLASS_COLORS[obj.objectType];
  }
}

/**
 * Three.js instance/vertex colours live in the linear working space, so a
 * plain hex lookup has to run the same sRGB -> linear transfer `Color.set`
 * does; skipping it would brighten and shift every catalog hue.
 */
function srgbChannelToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

/** Cached linear 0..1 RGB channels per hex string; avoids per-object parsing. */
const rgbByHex = new Map<string, readonly [number, number, number]>();
/** Cached raw 0..255 sRGB channels, for shadow blending before conversion. */
const srgbByHex = new Map<string, readonly [number, number, number]>();

function srgbBytes(hex: string): readonly [number, number, number] {
  const cached = srgbByHex.get(hex);
  if (cached) return cached;
  const value = /^#([0-9a-f]{6})$/i.exec(hex);
  const rgb: [number, number, number] = value
    ? [
        parseInt(value[1].slice(0, 2), 16),
        parseInt(value[1].slice(2, 4), 16),
        parseInt(value[1].slice(4, 6), 16)
      ]
    : [255, 255, 255];
  srgbByHex.set(hex, rgb);
  return rgb;
}

function hexRgb(hex: string): readonly [number, number, number] {
  const cached = rgbByHex.get(hex);
  if (cached) return cached;
  const [r, g, b] = srgbBytes(hex);
  const rgb: [number, number, number] = [
    srgbChannelToLinear(r / 255),
    srgbChannelToLinear(g / 255),
    srgbChannelToLinear(b / 255)
  ];
  rgbByHex.set(hex, rgb);
  return rgb;
}

const SUNLIT_SRGB = srgbBytes(SHADOW_MODE_COLORS.sunlit);
const ECLIPSED_SRGB = srgbBytes(SHADOW_MODE_COLORS.eclipsed);

/**
 * Hot-path twin of `colorFor`: writes 0..1 RGB channels into `out` without
 * allocating a hex string or parsing one back. `placeObjects` runs this for
 * tens of thousands of objects on every propagation reply, so the string
 * round-trip `colorFor` performs for the legend/DOM is pure overhead there.
 */
export function colorRgbFor(
  obj: PropagatedObject,
  colorMode: ColorMode,
  out: { r: number; g: number; b: number }
) {
  let rgb: readonly [number, number, number];
  if (colorMode === "shadow") {
    // Match `colorFor` exactly: blend 8-bit sRGB channels, then linearize.
    const t = lightLevel(obj);
    const blend = (index: number) =>
      srgbChannelToLinear(
        Math.round(ECLIPSED_SRGB[index] + (SUNLIT_SRGB[index] - ECLIPSED_SRGB[index]) * t) / 255
      );
    out.r = blend(0);
    out.g = blend(1);
    out.b = blend(2);
    return out;
  }
  if (colorMode === "class") {
    rgb = hexRgb(OBJECT_CLASS_COLORS[obj.objectType]);
  } else if (colorMode === "altitude") {
    const km = obj.altitudeKm;
    rgb =
      km <= 2000
        ? hexRgb(ALTITUDE_REGIME_COLORS.LEO)
        : km >= 33000 && km <= 39000
          ? hexRgb(ALTITUDE_REGIME_COLORS.GEO)
          : km > 39000
            ? hexRgb(ALTITUDE_REGIME_COLORS.HEO)
            : hexRgb(ALTITUDE_REGIME_COLORS.MEO);
  } else {
    rgb = hexRgb(GROUP_COLOR[obj.groupId] ?? OBJECT_CLASS_COLORS[obj.objectType]);
  }
  out.r = rgb[0];
  out.g = rgb[1];
  out.b = rgb[2];
  return out;
}

/** `light` when present, otherwise the binary shadow flag (fixtures). */
export function lightLevel(obj: Pick<PropagatedObject, "light" | "inShadow">): number {
  if (typeof obj.light === "number" && Number.isFinite(obj.light)) {
    return Math.min(1, Math.max(0, obj.light));
  }
  return obj.inShadow ? 0 : 1;
}

/** Brightness multiplier for the non-shadow paint modes. */
export function shadowBlend(colorMode: ColorMode, light: number): number {
  if (colorMode === "shadow") return 1;
  return SHADOW_DIM + (1 - SHADOW_DIM) * Math.min(1, Math.max(0, light));
}

function mixHex(from: string, to: string, t: number) {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const parse = (hex: string, offset: number) => parseInt(hex.slice(offset, offset + 2), 16);
  const channel = (offset: number) =>
    Math.round(parse(from, offset) + (parse(to, offset) - parse(from, offset)) * t)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

export const SELECTED_COLOR = "#fbbf24";
export const SHADOW_DIM = 0.32;

/** Eclipse dimming, applied in every mode except "shadow" (already explicit). */
export function shadowDim(colorMode: ColorMode): number {
  return colorMode === "shadow" ? 1 : SHADOW_DIM;
}

const EARTH_MU = 398600.4418;
export const EARTH_RADIUS_KM = 6378.137;

export const CLICK_SLOP_PX = 5;

/**
 * Circular-orbit period estimate from altitude alone. Named distinctly so it
 * cannot be confused with the ephemeris-based `orbitalPeriodMinutes` in
 * `@/lib/orbit-elements`.
 */
export function approxCircularPeriodMinutes(altitudeKm: number) {
  if (!Number.isFinite(altitudeKm) || altitudeKm <= 0) return 0;
  const a = EARTH_RADIUS_KM + altitudeKm;
  return (2 * Math.PI * Math.sqrt((a * a * a) / EARTH_MU)) / 60;
}

/** Ephemeris-based period lives in `@/lib/orbit-elements`; import it from there. */

// ---- glow layer -----------------------------------------------------------

/** Glow points are additive; eclipse dimming keeps them a step below sunlit. */
export const GLOW_SHADOW_DIM = 0.6;

const GLOW_VERTEX = /* glsl */ `
  attribute vec3 color;
  attribute vec3 aVelA;
  attribute vec3 aPosB;
  attribute vec3 aVelB;
  uniform float uS;
  uniform float uSpan;
  uniform float uOverrun;
  uniform float uScale;
  uniform float uSize;
  uniform float uMaxPx;
  varying vec3 vColor;
  void main() {
    vColor = color;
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
    // Capped in pixels: a point a few kilometres from the camera would otherwise
    // become a disc large enough to hide the planet. The render loop lowers
    // the cap when zoomed in / chasing so background objects stay subtle.
    gl_PointSize = clamp(uSize * uScale / max(-view.z, 0.001), 1.5, uMaxPx);
    gl_Position = projectionMatrix * view;
  }
`;

const GLOW_FRAGMENT = /* glsl */ `
  uniform float uFade;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    // Bright core with a wide soft halo.
    float halo = 1.0 - smoothstep(0.04, 0.5, d);
    float core = 1.0 - smoothstep(0.0, 0.30, d);
    // A near-white core keeps the dot legible on both black space and the
    // brightly lit day side of the Earth.
    vec3 tint = mix(vColor, vec3(1.0), core * 0.45);
    // uFade thins the layer when tens of thousands of additive dots stack up,
    // so a dense shell never hides the planet underneath.
    gl_FragColor = vec4(tint, (halo * 0.34 + core) * uFade);
    #include <colorspace_fragment>
  }
`;

export type GlowLayer = {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
};

/**
 * The `{ uS, uSpan, uOverrun }` uniform shape `createMotionUniforms()` returns,
 * declared structurally so this module needs no import from `./instancing`.
 */
export type GlowMotionUniforms = {
  uS: { value: number };
  uSpan: { value: number };
  uOverrun: { value: number };
};

/** Position holds endpoint A; `aPosB` the lookahead reply. */
function setMotionAttributes(geometry: THREE.BufferGeometry, capacity: number) {
  const attribute = (name: string) => {
    const next = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3);
    next.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, next);
  };
  attribute("position");
  attribute("aPosB");
  attribute("aVelA");
  attribute("aVelB");
  // GPU picking shares this geometry, so every slot carries its own id. The
  // values only depend on the index (`slot + 1` in RGB), so they are static.
  const pickIds = new Float32Array(capacity * 3);
  for (let i = 0; i < capacity; i += 1) {
    const [r, g, b] = encodePickId(i);
    pickIds[i * 3] = r / 255;
    pickIds[i * 3 + 1] = g / 255;
    pickIds[i * 3 + 2] = b / 255;
  }
  geometry.setAttribute("aPickId", new THREE.BufferAttribute(pickIds, 3));
}

export function createGlowLayer(
  capacity: number,
  // Same uniform shape `createMotionUniforms()` returns; built inline so the
  // glow layer needs no runtime import from instancing.
  motion: GlowMotionUniforms = {
    uS: { value: 0 },
    uSpan: { value: 0 },
    uOverrun: { value: 0 }
  }
): GlowLayer {
  const geometry = new THREE.BufferGeometry();
  setMotionAttributes(geometry, capacity);
  geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(capacity * 3), 3));
  const material = new THREE.ShaderMaterial({
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    uniforms: {
      uScale: { value: 400 },
      uSize: { value: 0.018 },
      uMaxPx: { value: 16 },
      uFade: { value: 1 },
      uS: motion.uS,
      uSpan: motion.uSpan,
      uOverrun: motion.uOverrun
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 1;
  return { points, geometry, material };
}

/** Grow the glow buffers by swapping in a fresh geometry; the old one is freed. */
export function ensureGlowCapacity(layer: GlowLayer, needed: number) {
  const current = layer.geometry.getAttribute("position").count;
  if (needed <= current) return;
  const next = Math.max(needed, current * 2);
  const geometry = new THREE.BufferGeometry();
  setMotionAttributes(geometry, next);
  geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(next * 3), 3));
  layer.points.geometry = geometry;
  layer.geometry.dispose();
  layer.geometry = geometry;
}

export function makeRingSprite() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 8, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: tex,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NormalBlending
    })
  );
  sprite.scale.set(0.1, 0.1, 1);
  sprite.visible = false;
  return sprite;
}

// A hidden icon layer can go many snapshots without a GPU upload. Preserve
// pending edits while bounding both the queue and the number of WebGL calls.
const MAX_PENDING_RANGES = 8;
export function queueRows(attribute: THREE.BufferAttribute, first: number, last = first) {
  const start = first * attribute.itemSize;
  const count = (last - first + 1) * attribute.itemSize;
  if (attribute.updateRanges.length >= MAX_PENDING_RANGES) {
    let min = start;
    let max = start + count;
    for (const range of attribute.updateRanges) {
      min = Math.min(min, range.start);
      max = Math.max(max, range.start + range.count);
    }
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(min, max - min);
  } else {
    attribute.addUpdateRange(start, count);
  }
  attribute.needsUpdate = true;
}

/** Hidden glow dot for the object whose detailed model is on screen. */
export function writeGlowColor(glow: GlowLayer, glowIndex: number, color: THREE.Color | null) {
  if (glowIndex < 0) return;
  const attribute = glow.geometry.getAttribute("color") as THREE.BufferAttribute;
  const colors = attribute.array as Float32Array;
  const base = glowIndex * 3;
  if (color) {
    colors[base] = color.r;
    colors[base + 1] = color.g;
    colors[base + 2] = color.b;
  } else {
    colors[base] = 0;
    colors[base + 1] = 0;
    colors[base + 2] = 0;
  }
  queueRows(attribute, glowIndex);
}
