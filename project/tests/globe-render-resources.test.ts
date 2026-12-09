import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";

import {
  createGlowLayer,
  createGroup,
  ensureCapacity,
  ensureGlowCapacity
} from "@/components/GlobeObjects";
import { ATMOSPHERE_FRAGMENT } from "@/components/globe/globeEnvironment";
import { ensureLineCapacity } from "@/components/globe/globeOverlays";

/** Mirrors the GLSL limb-normal math so the sign can be checked numerically. */
function limbNormal(vCenter: THREE.Vector3, rayDir: THREE.Vector3) {
  const direction = rayDir.clone().normalize();
  const along = vCenter.dot(direction);
  const offset = direction.multiplyScalar(along).sub(vCenter);
  const perp = offset.length();
  return offset.divideScalar(Math.max(perp, 1e-4));
}

describe("atmosphere limb normal", () => {
  it("derives the outward limb offset with a zero-length guard", () => {
    expect(ATMOSPHERE_FRAGMENT).toContain("rayDir * along - vCenter");
    expect(ATMOSPHERE_FRAGMENT).toContain("max(perp, 1e-4)");
  });

  it("faces the sun on the sunlit limb instead of pointing at the centre", () => {
    const centre = new THREE.Vector3(0, 0, -10);
    const sunlitLimb = new THREE.Vector3(1, 0, -10).normalize();
    const normal = limbNormal(centre, sunlitLimb);
    // A sunlit limb sample must light as day, so the normal and the view
    // direction to the sun agree.
    expect(normal.dot(sunlitLimb)).toBeGreaterThan(0);
    // And it points away from the planet centre, not into it.
    expect(normal.dot(sunlitLimb.clone().sub(centre))).toBeGreaterThan(0);
  });

  it("stays finite for a ray through the planet centre", () => {
    const normal = limbNormal(new THREE.Vector3(0, 0, -10), new THREE.Vector3(0, 0, 1));
    expect(Number.isFinite(normal.x + normal.y + normal.z)).toBe(true);
    expect(normal.length()).toBe(0);
  });
});

describe("instanced buffer growth", () => {
  it("gives the grown mesh a fresh geometry instead of mutating the old one", () => {
    const mesh = createGroup("payload", 4);
    const original = mesh.geometry;
    const grown = ensureCapacity(mesh, 10);

    expect(grown).not.toBe(mesh);
    expect(grown.geometry).not.toBe(original);
    // The clone keeps the exact merged triangle count the globe test asserts.
    expect(grown.geometry.getAttribute("position").count / 3).toBe(64);
    expect(grown.geometry.getAttribute("aVelocity").count).toBe(10);
    // The old mesh's buffer is untouched and now solely the caller's to free.
    expect(original.getAttribute("aVelocity").count).toBe(4);
  });

  it("reallocates the glow geometry and disposes the old one", () => {
    const layer = createGlowLayer(4);
    const original = layer.geometry;
    const disposed = vi.fn();
    original.addEventListener("dispose", disposed);

    ensureGlowCapacity(layer, 10);

    expect(layer.geometry).not.toBe(original);
    expect(layer.points.geometry).toBe(layer.geometry);
    expect(layer.geometry.getAttribute("position").count).toBe(10);
    expect(disposed).toHaveBeenCalledOnce();
  });

  it("reallocates a line geometry and disposes the old one", () => {
    const geometry = new THREE.BufferGeometry();
    const positions = new THREE.BufferAttribute(new Float32Array(4 * 3), 3);
    const colors = new THREE.BufferAttribute(new Float32Array(4 * 3), 3);
    geometry.setAttribute("position", positions);
    geometry.setAttribute("color", colors);
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial());
    const target = { line, positions, colors };
    const disposed = vi.fn();
    geometry.addEventListener("dispose", disposed);

    ensureLineCapacity(target, 10);

    expect(target.line.geometry).not.toBe(geometry);
    expect(target.positions.count).toBe(10);
    expect(target.colors!.count).toBe(10);
    expect(target.line.geometry.getAttribute("color")).toBe(target.colors);
    expect(disposed).toHaveBeenCalledOnce();
  });
});
