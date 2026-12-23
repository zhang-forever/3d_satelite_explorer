// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";

import { createGlobeEnvironment } from "@/components/globe/environment";

afterEach(() => vi.restoreAllMocks());

describe("Earth lighting and deferred textures", () => {
  it("does not render a white shell while the cloud map is missing", () => {
    const pending = new Map<string, () => void>();
    vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation((url, onLoad) => {
      const texture = new THREE.Texture(new Image());
      pending.set(url.split("/").pop()!, () => onLoad?.(texture));
      return texture;
    });
    const env = createGlobeEnvironment(new Date(0));
    try {
      expect(env.cloudMesh.visible).toBe(false);
      pending.get("earth_clouds_1024.webp")!();
      expect(env.cloudMesh.visible).toBe(true);
      expect(env.cloudMat.map?.colorSpace).toBe(THREE.SRGBColorSpace);
      // The blue fallback is still needed if only the night map has arrived.
      pending.get("earth_night_2048.webp")!();
      expect(env.earthMat.emissiveIntensity).toBeGreaterThan(0);
      pending.get("earth_atmos_2048.webp")!();
      expect(env.earthMat.emissiveIntensity).toBe(0);
    } finally {
      env.dispose();
    }
  });

  it("shares the sun direction across the ground, city lights and outer limb", () => {
    vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation(() => new THREE.Texture());
    const env = createGlobeEnvironment(new Date(0));
    try {
      const shader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: THREE.ShaderLib.phong.vertexShader,
        fragmentShader: THREE.ShaderLib.phong.fragmentShader
      };
      (env.earthMat.onBeforeCompile as (shader: unknown) => void)(shader);
      env.updateSun({ x: 3, y: 4, z: 0 });
      const sun = shader.uniforms.uSunDir.value as THREE.Vector3;
      expect(sun).toBe(env.atmosphereMat.uniforms.uSunDir.value);
      expect(sun.length()).toBeCloseTo(1);
      expect(sun.distanceTo(env.sunLight.position.clone().normalize())).toBeLessThan(1e-6);
      expect(env.sunLight.position.length()).toBeCloseTo(8);
    } finally {
      env.dispose();
    }
  });
});
