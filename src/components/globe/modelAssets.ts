/**
 * Lazy loader for the high-detail GLB chase models (NASA / satvis-3d-models).
 *
 * The procedural models in `models.ts` stay as the synchronous fallback so the
 * scene — and every jsdom test — still has a model per key. When the chase
 * camera first locks onto an object, its GLB is fetched on demand, normalised
 * around the origin and swapped into the model group in place. The decoder and
 * model bytes therefore never touch first load.
 */
import * as THREE from "three";

import { publicAssetUrl } from "@/lib/dataAccess";

export type ModelAssetSpec = {
  /** Path under `public/`, resolved against the deployment base path. */
  url: string;
  /** Longest bounding-box side after normalisation, in Earth radii. */
  maxSize: number;
  /** Optional local-axis correction (pitch, yaw, roll) before normalising. */
  rotation?: [number, number, number];
  /** Target mesh material names whose colour/emissive should read as solar cells. */
  panelMaterials?: string[];
};

export type ModelAssetLoader = {
  /** Fetch and swap in the detailed model for `key`; a no-op if absent or loaded. */
  ensure: (key: string) => void;
  dispose: () => void;
};

function isWebGLAvailable() {
  return typeof window !== "undefined" && typeof WebGLRenderingContext !== "undefined";
}

function disposeObject(root: THREE.Object3D, sharedMaterials: ReadonlySet<THREE.Material>) {
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry?.dispose();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (!material || sharedMaterials.has(material)) continue;
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    }
  });
}

/**
 * Make a loaded glTF legible under the scene's single sun + fill light: metals
 * without an environment map otherwise go black on the night side, and thin
 * solar-array planes need double-sided shading.
 */
function tuneMaterials(root: THREE.Object3D, panelNames: readonly string[] | undefined) {
  const panelSet = new Set((panelNames ?? []).map((name) => name.toLowerCase()));
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      const name = material.name.toLowerCase();
      const isPanel =
        panelSet.has(name) ||
        /cell|solar|panel|wing|array/.test(name);
      if (isPanel && panelNames !== undefined) {
        material.color.set("#245fd1");
        material.metalness = 0.2;
        material.roughness = 0.34;
        material.emissive.set("#0f2f78");
        material.emissiveIntensity = 0.55;
      } else {
        material.metalness = Math.min(material.metalness ?? 0, 0.55);
        material.roughness = Math.max(material.roughness ?? 0.5, 0.32);
        if (!material.emissiveMap && material.emissive.getHex() === 0) {
          material.emissive.copy(material.color).multiplyScalar(0.24);
          material.emissiveIntensity = 0.6;
        }
      }
      material.side = THREE.DoubleSide;
      material.needsUpdate = true;
    }
  });
}

function prepareModel(scene: THREE.Group, spec: ModelAssetSpec): THREE.Group {
  if (spec.rotation) {
    scene.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2]);
  }
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z) || 1;
  tuneMaterials(scene, spec.panelMaterials);

  // Re-centre the geometry, then scale the wrapper to the representative size
  // used by the chase camera's framing distances.
  scene.position.sub(center);
  const wrapper = new THREE.Group();
  wrapper.name = "detailed-model";
  wrapper.add(scene);
  wrapper.scale.setScalar(spec.maxSize / span);
  wrapper.traverse((child) => child.layers.enable(1));
  return wrapper;
}

let loaderPromise: Promise<import("three/examples/jsm/loaders/GLTFLoader.js").GLTFLoader> | null = null;

function getGltfLoader() {
  if (!loaderPromise) {
    loaderPromise = Promise.all([
      import("three/examples/jsm/loaders/GLTFLoader.js"),
      import("three/examples/jsm/loaders/DRACOLoader.js")
    ]).then(([{ GLTFLoader }, { DRACOLoader }]) => {
      const draco = new DRACOLoader();
      draco.setDecoderPath(publicAssetUrl("draco/"));
      const loader = new GLTFLoader();
      loader.setDRACOLoader(draco);
      return loader;
    });
  }
  return loaderPromise;
}

export function createModelAssetLoader(
  models: Record<string, THREE.Group>,
  specs: Record<string, ModelAssetSpec>,
  sharedMaterials: ReadonlySet<THREE.Material>
): ModelAssetLoader {
  const pending = new Map<string, Promise<void>>();
  const loaded = new Set<string>();
  let disposed = false;

  const ensure = (key: string) => {
    if (disposed || loaded.has(key) || pending.has(key) || !specs[key]) return;
    // jsdom has no WebGL; tests keep the procedural models synchronously.
    if (!isWebGLAvailable()) return;
    const spec = specs[key];
    const task = getGltfLoader()
      .then((loader) => loader.loadAsync(publicAssetUrl(spec.url)))
      .then((gltf) => {
        if (disposed) {
          disposeObject(gltf.scene, sharedMaterials);
          return;
        }
        const group = models[key];
        if (!group) {
          disposeObject(gltf.scene, sharedMaterials);
          return;
        }
        const prepared = prepareModel(gltf.scene, spec);
        for (const child of [...group.children]) {
          group.remove(child);
          disposeObject(child, sharedMaterials);
        }
        group.add(prepared);
        loaded.add(key);
      })
      .catch((error: unknown) => {
        // Keep the procedural fallback on any network/decode failure.
        if (process.env.NODE_ENV !== "production") {
          console.warn("[model] Detailed model unavailable", {
            key,
            kind: error instanceof Error ? error.name : "UnknownError"
          });
        }
      })
      .finally(() => {
        pending.delete(key);
      });
    pending.set(key, task);
  };

  return {
    ensure,
    dispose: () => {
      disposed = true;
      pending.clear();
      loaded.clear();
    }
  };
}
