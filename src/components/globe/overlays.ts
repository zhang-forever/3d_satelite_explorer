/**
 * Globe scale overlays: orbit traces, ground track, coverage footprint,
 * observer marker and the selection ring. Every buffer is preallocated and
 * reused, so a 5-second orbit refresh never allocates new GPU buffers.
 */
import * as THREE from "three";

import { EARTH_RADIUS_KM, makeRingSprite } from "./glow";
import type { PropagatedObject } from "@/lib/orbit";

const TRACK_CAPACITY = 256;
/** Just above the cloud shell (1.012) so clouds never hide the ground track. */
const GROUND_TRACK_RADIUS = 1.015;
const FOOTPRINT_RADIUS = 1.014;
const FOOTPRINT_SEGMENTS = 96;
const OBSERVER_RADIUS = 1.005;

const TRACK_SUNLIT = "#fbbf24";
const TRACK_ECLIPSED = "#60a5fa";
const SECONDARY_TRACK_COLOR = "#f472b6";

export type GlobeObserver = { latitudeDeg: number; longitudeDeg: number };

export type GlobeOverlays = {
  trackLine: THREE.Line;
  secondaryTrackLine: THREE.Line;
  groundTrackLine: THREE.Line;
  footprintLine: THREE.LineLoop;
  footprintBand: THREE.Mesh;
  observerMarker: THREE.Mesh;
  selectedSprite: THREE.Sprite;
  updateTrack(track: PropagatedObject[]): void;
  updateSecondaryTrack(track: PropagatedObject[] | undefined | null): void;
  updateGroundTrack(track: PropagatedObject[]): void;
  updateFootprint(object: PropagatedObject | null): void;
  updateObserver(observer: GlobeObserver | null): void;
  updateSelection(object: PropagatedObject | null): void;
  setFollowing(following: boolean): void;
  dispose(): void;
};

type ColoredLine = {
  line: THREE.Line;
  positions: THREE.BufferAttribute;
  colors?: THREE.BufferAttribute;
};

function makeLine(vertexColors: boolean, color: string, opacity: number): ColoredLine {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(TRACK_CAPACITY * 3), 3);
  geometry.setAttribute("position", positions);
  geometry.setDrawRange(0, 0);
  let colors: THREE.BufferAttribute | undefined;
  if (vertexColors) {
    colors = new THREE.BufferAttribute(new Float32Array(TRACK_CAPACITY * 3), 3);
    geometry.setAttribute("color", colors);
  }
  const material = new THREE.LineBasicMaterial({
    color: vertexColors ? 0xffffff : color,
    vertexColors,
    transparent: true,
    opacity
  });
  const line = new THREE.Line(geometry, material);
  line.frustumCulled = false;
  line.visible = false;
  return { line, positions, colors };
}

/** Grow a reusable line buffer by swapping in a fresh geometry; the old one is freed. */
export function ensureLineCapacity(target: ColoredLine, needed: number) {
  const current = target.positions.count;
  if (needed <= current) return;
  const next = Math.max(needed, current * 2);
  const positions = new THREE.BufferAttribute(new Float32Array(next * 3), 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", positions);
  let colors: THREE.BufferAttribute | undefined;
  if (target.colors) {
    colors = new THREE.BufferAttribute(new Float32Array(next * 3), 3);
    geometry.setAttribute("color", colors);
  }
  target.line.geometry.dispose();
  target.line.geometry = geometry;
  target.positions = positions;
  target.colors = colors;
}

export function createGlobeOverlays(): GlobeOverlays {
  const primary = makeLine(true, TRACK_SUNLIT, 0.92);
  const secondary = makeLine(false, SECONDARY_TRACK_COLOR, 0.85);
  const ground = makeLine(false, "#fde68a", 0.85);

  // Selection ring.
  const selectedSprite = makeRingSprite();

  // Observer marker. renderOrder 2 is required by the Earth-fixed frame test.
  const observerGeo = new THREE.SphereGeometry(0.012, 12, 12);
  const observerMat = new THREE.MeshBasicMaterial({ color: "#86efac", depthTest: false });
  const observerMarker = new THREE.Mesh(observerGeo, observerMat);
  observerMarker.renderOrder = 2;
  observerMarker.visible = false;

  // Coverage footprint: a 97-vertex loop plus a translucent band for grazing
  // chase-camera angles.
  const footprintGeo = new THREE.BufferGeometry();
  const footprintPositions = new THREE.BufferAttribute(
    new Float32Array((FOOTPRINT_SEGMENTS + 1) * 3),
    3
  );
  footprintGeo.setAttribute("position", footprintPositions);
  const footprintMat = new THREE.LineBasicMaterial({
    color: "#fbbf24",
    transparent: true,
    opacity: 0.9
  });
  const footprintLine = new THREE.LineLoop(footprintGeo, footprintMat);
  footprintLine.frustumCulled = false;
  footprintLine.visible = false;

  const footprintBandGeo = new THREE.BufferGeometry();
  const bandPositions = new THREE.BufferAttribute(
    new Float32Array((FOOTPRINT_SEGMENTS + 1) * 2 * 3),
    3
  );
  footprintBandGeo.setAttribute("position", bandPositions);
  const bandIndex: number[] = [];
  for (let i = 0; i < FOOTPRINT_SEGMENTS; i += 1) {
    const a = i * 2;
    bandIndex.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  footprintBandGeo.setIndex(bandIndex);
  const footprintBandMat = new THREE.MeshBasicMaterial({
    color: "#fbbf24",
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  });
  const footprintBand = new THREE.Mesh(footprintBandGeo, footprintBandMat);
  footprintBand.frustumCulled = false;
  footprintBand.visible = false;

  // Visibility bookkeeping. `following` is why a 5-second track refresh during
  // the chase view cannot pop the globe-scale overlays back on.
  let following = false;
  let hasTrack = false;
  let hasSecondary = false;
  let hasGround = false;
  let hasSelection = false;
  let hasFootprint = false;
  let hasObserver = false;

  const refreshVisibility = () => {
    primary.line.visible = !following && hasTrack;
    secondary.line.visible = !following && hasSecondary;
    ground.line.visible = !following && hasGround;
    selectedSprite.visible = !following && hasSelection;
    // The observer sphere is tiny at globe scale but huge in the chase close-up
    // (and depthTest-free), so it steps aside with the other globe overlays.
    observerMarker.visible = !following && hasObserver;
    // Coverage is a close-up aid: it appears only while chasing.
    footprintLine.visible = following && hasFootprint;
    footprintBand.visible = following && hasFootprint;
  };

  const sunlit = new THREE.Color(TRACK_SUNLIT);
  const eclipsed = new THREE.Color(TRACK_ECLIPSED);
  const trackColor = new THREE.Color();

  const updateTrack = (track: PropagatedObject[]) => {
    hasTrack = track.length > 1;
    if (!hasTrack) {
      primary.line.geometry.setDrawRange(0, 0);
      refreshVisibility();
      return;
    }
    ensureLineCapacity(primary, track.length);
    const positions = primary.positions.array as Float32Array;
    const colors = primary.colors!.array as Float32Array;
    for (let i = 0; i < track.length; i += 1) {
      const point = track[i];
      const base = i * 3;
      positions[base] = point.scene.x;
      positions[base + 1] = point.scene.y;
      positions[base + 2] = point.scene.z;
      // Penumbra blends the track from eclipse blue into sunlit amber.
      const light =
        typeof point.light === "number"
          ? Math.min(1, Math.max(0, point.light))
          : point.inShadow
            ? 0
            : 1;
      trackColor.copy(eclipsed).lerp(sunlit, light);
      colors[base] = trackColor.r;
      colors[base + 1] = trackColor.g;
      colors[base + 2] = trackColor.b;
    }
    primary.positions.needsUpdate = true;
    primary.colors!.needsUpdate = true;
    primary.line.geometry.setDrawRange(0, track.length);
    refreshVisibility();
  };

  const updateSecondaryTrack = (track: PropagatedObject[] | undefined | null) => {
    hasSecondary = !!track && track.length > 1;
    if (!hasSecondary) {
      secondary.line.geometry.setDrawRange(0, 0);
      refreshVisibility();
      return;
    }
    ensureLineCapacity(secondary, track!.length);
    const positions = secondary.positions.array as Float32Array;
    for (let i = 0; i < track!.length; i += 1) {
      const point = track![i].scene;
      const base = i * 3;
      positions[base] = point.x;
      positions[base + 1] = point.y;
      positions[base + 2] = point.z;
    }
    secondary.positions.needsUpdate = true;
    secondary.line.geometry.setDrawRange(0, track!.length);
    refreshVisibility();
  };

  const updateGroundTrack = (track: PropagatedObject[]) => {
    hasGround = track.length > 1;
    if (!hasGround) {
      ground.line.geometry.setDrawRange(0, 0);
      refreshVisibility();
      return;
    }
    ensureLineCapacity(ground, track.length);
    const positions = ground.positions.array as Float32Array;
    for (let i = 0; i < track.length; i += 1) {
      const point = track[i];
      const lat = (point.latitude * Math.PI) / 180;
      const lon = (point.longitude * Math.PI) / 180;
      const base = i * 3;
      positions[base] = GROUND_TRACK_RADIUS * Math.cos(lat) * Math.cos(lon);
      positions[base + 1] = GROUND_TRACK_RADIUS * Math.sin(lat);
      positions[base + 2] = -GROUND_TRACK_RADIUS * Math.cos(lat) * Math.sin(lon);
    }
    ground.positions.needsUpdate = true;
    ground.line.geometry.setDrawRange(0, track.length);
    refreshVisibility();
  };

  const updateFootprint = (object: PropagatedObject | null) => {
    hasFootprint = !!object && Number.isFinite(object.altitudeKm);
    if (!hasFootprint) {
      refreshVisibility();
      return;
    }
    const R = EARTH_RADIUS_KM;
    const h = Math.max(object!.altitudeKm, 1);
    const halfAngle = Math.acos(R / (R + h));
    const lat = (object!.latitude * Math.PI) / 180;
    const lon = (object!.longitude * Math.PI) / 180;
    const cx = Math.cos(lat) * Math.cos(lon);
    const cy = Math.sin(lat);
    const cz = -Math.cos(lat) * Math.sin(lon);

    // Build a tangent basis around the sub-satellite point.
    const refDot = cy;
    let ux = -refDot * cx;
    let uy = 1 - refDot * cy;
    let uz = -refDot * cz;
    let uLen = Math.hypot(ux, uy, uz);
    if (uLen < 1e-6) {
      ux = 1 - cx * cx;
      uy = -cx * cy;
      uz = -cx * cz;
      uLen = Math.hypot(ux, uy, uz) || 1;
    }
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
    const vx = cy * uz - cz * uy;
    const vy = cz * ux - cx * uz;
    const vz = cx * uy - cy * ux;

    // Band width scales with the footprint, capped so a LEO ring stays a
    // readable outline instead of a thick halo, and clamped for GEO/HEO so the
    // band can never wrap over the horizon onto the far side of the Earth.
    const bandHalf = Math.min(0.022, Math.max(0.008, Math.sin(halfAngle) * 0.045));
    const outerAngle = Math.min(Math.PI / 2 - 0.01, halfAngle + bandHalf);
    const innerAngle = Math.max(0.005, halfAngle - bandHalf);

    const sinA = Math.sin(halfAngle);
    const cosA = Math.cos(halfAngle);
    const outerSin = Math.sin(outerAngle);
    const outerCos = Math.cos(outerAngle);
    const innerSin = Math.sin(innerAngle);
    const innerCos = Math.cos(innerAngle);

    for (let i = 0; i <= FOOTPRINT_SEGMENTS; i += 1) {
      const theta = (i / FOOTPRINT_SEGMENTS) * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const write = (sin: number, cos: number, slot: number) => {
        const x = (cos * cx + sin * (ct * ux + st * vx)) * FOOTPRINT_RADIUS;
        const y = (cos * cy + sin * (ct * uy + st * vy)) * FOOTPRINT_RADIUS;
        const z = (cos * cz + sin * (ct * uz + st * vz)) * FOOTPRINT_RADIUS;
        if (slot < 0) footprintPositions.setXYZ(i, x, y, z);
        else bandPositions.setXYZ(i * 2 + slot, x, y, z);
      };
      write(sinA, cosA, -1);
      write(innerSin, innerCos, 0);
      write(outerSin, outerCos, 1);
    }
    footprintPositions.needsUpdate = true;
    bandPositions.needsUpdate = true;
    refreshVisibility();
  };

  const updateObserver = (observer: GlobeObserver | null) => {
    if (
      !observer ||
      !Number.isFinite(observer.latitudeDeg) ||
      !Number.isFinite(observer.longitudeDeg)
    ) {
      hasObserver = false;
      refreshVisibility();
      return;
    }
    const lat = (observer.latitudeDeg * Math.PI) / 180;
    const lon = (observer.longitudeDeg * Math.PI) / 180;
    observerMarker.position.set(
      OBSERVER_RADIUS * Math.cos(lat) * Math.cos(lon),
      OBSERVER_RADIUS * Math.sin(lat),
      -OBSERVER_RADIUS * Math.cos(lat) * Math.sin(lon)
    );
    hasObserver = true;
    refreshVisibility();
  };

  const updateSelection = (object: PropagatedObject | null) => {
    hasSelection = !!object;
    if (object) {
      selectedSprite.position.set(object.scene.x, object.scene.y, object.scene.z);
    }
    refreshVisibility();
  };

  const setFollowing = (value: boolean) => {
    following = value;
    refreshVisibility();
  };

  const dispose = () => {
    for (const target of [primary, secondary, ground]) {
      target.line.geometry.dispose();
      (target.line.material as THREE.Material).dispose();
    }
    footprintGeo.dispose();
    footprintMat.dispose();
    footprintBandGeo.dispose();
    footprintBandMat.dispose();
    observerGeo.dispose();
    observerMat.dispose();
    const spriteMaterial = selectedSprite.material as THREE.SpriteMaterial;
    spriteMaterial.map?.dispose();
    spriteMaterial.dispose();
  };

  return {
    trackLine: primary.line,
    secondaryTrackLine: secondary.line,
    groundTrackLine: ground.line,
    footprintLine,
    footprintBand,
    observerMarker,
    selectedSprite,
    updateTrack,
    updateSecondaryTrack,
    updateGroundTrack,
    updateFootprint,
    updateObserver,
    updateSelection,
    setFollowing,
    dispose
  };
}
