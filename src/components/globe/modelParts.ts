/**
 * Shared parts and materials for the procedural chase-camera models: solar
 * textures, the small primitive helpers, and the lathe profiles.
 *
 * A real satellite is a few metres across: at globe scale it is far below one
 * pixel, so the follow view uses a representative body per object class — the
 * familiar bus + solar wings + dish for payloads, a spent stage for rocket
 * bodies, an irregular shard for debris. The chase camera looks along the
 * orbit tangent, so the rear of each body gets as much detail as the front.
 * Lights are the scene's real sun plus the camera fill light, so the model is
 * shaded like everything else.
 */
import * as THREE from "three";

/**
 * Solar-cell texture, built as a DataTexture so it needs no DOM canvas (the
 * scene also mounts under jsdom in tests). Cells sit on a silver busbar grid
 * with a subtle per-row sheen instead of one flat blue.
 */
function makePanelTexture() {
  const size = 256;
  const cell = 32;
  const gap = 2;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      const cx = x % cell;
      const cy = y % cell;
      if (cx < gap || cy < gap) {
        data[offset] = 148;
        data[offset + 1] = 156;
        data[offset + 2] = 168;
        data[offset + 3] = 255;
        continue;
      }
      const cellX = Math.floor(x / cell);
      const cellY = Math.floor(y / cell);
      const tone = 0.78 + 0.22 * Math.sin(cellX * 1.7 + cellY * 2.3);
      const sheen = 0.6 + 0.4 * (cy / cell);
      data[offset] = 12 + 10 * tone;
      data[offset + 1] = 42 + 44 * tone;
      data[offset + 2] = 88 + 74 * tone * sheen;
      data[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Faint crinkle bump for multi-layer insulation foil. */
function makeFoilBump() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      const wave = Math.sin(x * 1.9 + y * 2.7) + Math.sin(x * 0.7 - y * 1.3);
      const value = 128 + wave * 26 + Math.random() * 18;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.needsUpdate = true;
  return texture;
}

export const PANEL_TEXTURE = makePanelTexture();
const FOIL_BUMP = makeFoilBump();

export const MODEL_MATERIALS = {
  // Metals need an environment map to read as metal; without one they go
  // black on the night side, so these sit low-metalness with a faint
  // self-illumination that keeps the silhouette legible in eclipse.
  gold: new THREE.MeshStandardMaterial({
    color: "#b5904f",
    metalness: 0.42,
    roughness: 0.36,
    bumpMap: FOIL_BUMP,
    bumpScale: 0.6,
    emissive: "#241a09",
    emissiveIntensity: 0.55
  }),
  silver: new THREE.MeshStandardMaterial({
    color: "#c3c9d3",
    metalness: 0.5,
    roughness: 0.34,
    emissive: "#20242b",
    emissiveIntensity: 0.45
  }),
  panel: new THREE.MeshStandardMaterial({
    color: "#ffffff",
    map: PANEL_TEXTURE,
    metalness: 0.32,
    roughness: 0.3,
    emissive: "#0d2a55",
    emissiveMap: PANEL_TEXTURE,
    emissiveIntensity: 0.9
  }),
  dish: new THREE.MeshStandardMaterial({
    color: "#cdd3dc",
    metalness: 0.45,
    roughness: 0.36,
    emissive: "#1f242c",
    emissiveIntensity: 0.45,
    side: THREE.DoubleSide
  }),
  dark: new THREE.MeshStandardMaterial({
    color: "#2a2f36",
    metalness: 0.32,
    roughness: 0.55,
    emissive: "#0c0e12",
    emissiveIntensity: 0.45
  }),
  white: new THREE.MeshStandardMaterial({
    color: "#e6e9ee",
    metalness: 0.12,
    roughness: 0.58,
    emissive: "#14171c",
    emissiveIntensity: 0.45
  }),
  debris: new THREE.MeshStandardMaterial({
    color: "#a7adb6",
    metalness: 0.45,
    roughness: 0.62,
    emissive: "#1a1e24",
    emissiveIntensity: 0.5,
    flatShading: true
  })
};

export type Part = {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
};

export function part({ geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 }: Part) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

/** Thin structural member between two points (booms, struts, feed arms). */
export function link(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material) {
  const direction = new THREE.Vector3().subVectors(b, a);
  const length = direction.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 8), mat);
  mesh.position.copy(a).addScaledVector(direction, 0.5);
  mesh.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.normalize()
  );
  return mesh;
}

/** Parabolic dish, axis +Y, opening at the rim (rotate to aim it). */
export function dishGeometry(radius: number, depth: number, segments = 24) {
  const points: THREE.Vector2[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push(new THREE.Vector2(radius * t, depth * t * t));
  }
  return new THREE.LatheGeometry(points, segments);
}

/** Tangent ogive nose cone, base at y=0 and tip at y=length, axis +Y. */
export function ogiveGeometry(radius: number, length: number, segments = 24) {
  const points: THREE.Vector2[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push(
      new THREE.Vector2(
        Math.max(0.0004, radius * Math.sqrt(Math.max(0, 1 - t * t))),
        length * t
      )
    );
  }
  return new THREE.LatheGeometry(points, segments);
}

/** Bell nozzle, throat at y=0 and exit at y=length, axis +Y. */
export function bellGeometry(throat: number, exit: number, length: number, segments = 22) {
  const points: THREE.Vector2[] = [];
  const steps = 9;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    points.push(new THREE.Vector2(throat + (exit - throat) * Math.pow(t, 1.7), length * t));
  }
  return new THREE.LatheGeometry(points, segments);
}

/** Two solar wings with aluminium rails, split panels and a hinge bar. */
export function addSolarWings(
  group: THREE.Group,
  hingeOffset: number,
  span: number,
  depth: number
) {
  const half = span / 2;
  for (const sign of [-1, 1]) {
    // Hinge arm bridges the bus wall and the panel root.
    group.add(
      part({
        geo: new THREE.CylinderGeometry(0.0016, 0.0016, 0.014, 8),
        mat: MODEL_MATERIALS.silver,
        x: sign * (hingeOffset + 0.007),
        rz: Math.PI / 2
      })
    );
    for (let index = 0; index < 2; index += 1) {
      const panelSpan = half - 0.0016;
      const centerX = sign * (hingeOffset + 0.014 + half * (index + 0.5));
      group.add(
        part({
          geo: new THREE.BoxGeometry(panelSpan, 0.0022, depth),
          mat: MODEL_MATERIALS.panel,
          x: centerX
        })
      );
      // Rails read as cell strings and catch the sun at grazing angles.
      for (const zSign of [-1, 1]) {
        group.add(
          part({
            geo: new THREE.BoxGeometry(panelSpan, 0.0026, 0.0016),
            mat: MODEL_MATERIALS.silver,
            x: centerX,
            z: zSign * (depth / 2 + 0.0009)
          })
        );
      }
    }
    // Junction spar and tip bar tie the two panels together.
    for (const edge of [half, span]) {
      group.add(
        part({
          geo: new THREE.BoxGeometry(0.0018, 0.003, depth + 0.003),
          mat: MODEL_MATERIALS.silver,
          x: sign * (hingeOffset + 0.014 + edge)
        })
      );
    }
  }
}
