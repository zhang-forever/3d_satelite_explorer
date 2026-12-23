import { expect, it } from "vitest";
import * as THREE from "three";
import { flyAroundEarth, startFollow, stepFollowCamera } from "@/components/globe/followCamera";
import type { InstancedIndexEntry } from "@/components/globe/instancing";
import { MODEL_VIEW_DISTANCE } from "@/components/globe/models";

it("takes an exterior arc even between opposite sides of Earth", () => {
  const from = new THREE.Vector3(3, 0, 0);
  const to = new THREE.Vector3(-2, 0, 0);
  const position = new THREE.Vector3();
  for (let i = 0; i <= 20; i++) {
    flyAroundEarth(position, from, to, i / 20);
    expect(position.length()).toBeCloseTo(3 - i / 20, 8);
  }
  expect(position.distanceTo(to)).toBeLessThan(1e-8);
});

it("keeps the initial zoom and lands at the model distance for a moving target", () => {
  const entry = { object: { id: "1", name: "TEST", noradId: "1", objectType: "payload",
    scene: { x: 1.1, y: 0, z: 0 }, sceneVel: { x: 0, y: 0, z: 0.1 } } } as InstancedIndexEntry;
  const view = {
    camera: new THREE.PerspectiveCamera(),
    controls: { target: new THREE.Vector3(), minDistance: 1.55, maxDistance: 14 },
    models: { payload: new THREE.Group() }, modelAttitudes: {}, followLight: new THREE.PointLight()
  };
  view.camera.position.set(0, 0, 6);
  const follow = startFollow(entry, view, { now: 100, track: [] })!;
  expect(view.controls.maxDistance).toBeGreaterThanOrEqual(6);
  const point = new THREE.Vector3(0.8, 0, 0.8);
  stepFollowCamera(follow, entry, view, { now: 100 + follow.duration, dt: 0.2, point });
  expect(view.camera.position.distanceTo(view.controls.target)).toBeCloseTo(MODEL_VIEW_DISTANCE.payload, 8);
  expect(view.controls.target.distanceTo(view.models.payload.position)).toBeLessThan(1e-8);
  expect(view.controls.maxDistance).toBeCloseTo(3 * MODEL_VIEW_DISTANCE.payload);
});
