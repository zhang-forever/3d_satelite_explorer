import * as THREE from "three";
import { describe, expect, it } from "vitest";

import {
  CLICK_RADIUS_PX,
  HOVER_RADIUS_PX,
  isOccludedByEarth,
  pickNearestVisibleObject
} from "@/components/globe/globePicking";
import type { InstancedIndexEntry } from "@/components/GlobeObjects";
import type { PropagatedObject } from "@/lib/orbit";

const RECT = { left: 0, top: 0, width: 800, height: 600 };

function cameraAt(x: number, y: number, z: number) {
  const camera = new THREE.PerspectiveCamera(42, RECT.width / RECT.height, 0.01, 120);
  camera.position.set(x, y, z);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
}

function entry(id: string, scene: { x: number; y: number; z: number }): InstancedIndexEntry {
  const object: PropagatedObject = {
    id,
    name: `SAT-${id}`,
    objectId: null,
    noradId: id,
    epoch: "2026-01-01T00:00:00Z",
    latitude: 0,
    longitude: 0,
    altitudeKm: 500,
    speedKmS: 7.6,
    positionKm: { x: 0, y: 0, z: 0 },
    scene,
    error: null,
    objectType: "payload",
    groupId: "active",
    inShadow: false
  };
  return { group: "payload", index: 0, glowIndex: 0, baseColor: "#22d3ee", inShadow: false, object };
}

describe("isOccludedByEarth", () => {
  const camera = new THREE.Vector3(0, 0, 5);

  it("occludes a target on the far side", () => {
    expect(isOccludedByEarth(camera, new THREE.Vector3(0, 0, -2))).toBe(true);
  });

  it("keeps a target on the near side visible", () => {
    expect(isOccludedByEarth(camera, new THREE.Vector3(0, 0, 2))).toBe(false);
    expect(isOccludedByEarth(camera, new THREE.Vector3(0.5, 0.4, 2))).toBe(false);
  });

  it("does not treat the camera position or an inside-the-Earth target as occlusion", () => {
    expect(isOccludedByEarth(camera, camera.clone())).toBe(false);
    expect(isOccludedByEarth(camera, new THREE.Vector3(0, 0, 0.4))).toBe(false);
  });
});

describe("pickNearestVisibleObject", () => {
  const camera = cameraAt(0, 0, 5);

  it("picks the near-side object that projects onto the pointer", () => {
    const entries = new Map([["near", entry("near", { x: 0, y: 0, z: 2 })]]);
    expect(pickNearestVisibleObject(entries, camera, 400, 300, RECT, HOVER_RADIUS_PX)).toBe("near");
  });

  it("never picks a satellite hidden behind the Earth", () => {
    const farOnly = new Map([["far", entry("far", { x: 0, y: 0, z: -2 })]]);
    expect(pickNearestVisibleObject(farOnly, camera, 400, 300, RECT, HOVER_RADIUS_PX)).toBeNull();

    // Both project to the centre; only the near-side one may win.
    const both = new Map([
      ["far", entry("far", { x: 0, y: 0, z: -2 })],
      ["near", entry("near", { x: 0, y: 0, z: 2 })]
    ]);
    expect(pickNearestVisibleObject(both, camera, 400, 300, RECT, HOVER_RADIUS_PX)).toBe("near");
  });

  it("respects the pointer radius, with a larger click radius than hover", () => {
    const entries = new Map([["near", entry("near", { x: 0, y: 0, z: 2 })]]);
    expect(pickNearestVisibleObject(entries, camera, 430, 300, RECT, HOVER_RADIUS_PX)).toBeNull();
    expect(pickNearestVisibleObject(entries, camera, 430, 300, RECT, HOVER_RADIUS_PX + 20)).toBe(
      "near"
    );
    expect(CLICK_RADIUS_PX).toBeGreaterThan(HOVER_RADIUS_PX);
  });

  it("uses the extrapolated position when one is supplied", () => {
    const entries = new Map([["near", entry("near", { x: 0, y: 0, z: 2 })]]);
    const offscreen = () => new THREE.Vector3(10, 10, 10);
    expect(pickNearestVisibleObject(entries, camera, 400, 300, RECT, HOVER_RADIUS_PX, offscreen)).toBeNull();
  });

  it("ignores objects behind the camera", () => {
    const entries = new Map([["behind", entry("behind", { x: 0, y: 0, z: 8 })]]);
    expect(pickNearestVisibleObject(entries, camera, 400, 300, RECT, HOVER_RADIUS_PX)).toBeNull();
  });
});
