/**
 * The eight procedural chase-camera models: one builder per object class plus
 * well-known stations and constellations, resolved from the object's coarse
 * class and a few well-known names. Shared materials and part helpers live in
 * `modelParts`.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

import type { PropagatedObject } from "@/lib/orbit";

import {
  MODEL_MATERIALS,
  addSolarWings,
  bellGeometry,
  dishGeometry,
  link,
  ogiveGeometry,
  part
} from "./modelParts";
import type { ModelAssetSpec } from "./modelAssets";

/** Camera distance that frames each model nicely, in Earth radii. */
export const MODEL_VIEW_DISTANCE: Record<string, number> = {
  payload: 0.78,
  hubble: 0.78,
  starlink: 0.62,
  iss: 0.95,
  css: 0.86,
  oneweb: 0.6,
  gps: 0.64,
  glonass: 0.64,
  galileo: 0.62,
  beidou: 0.64,
  debris1: 0.4,
  debris2: 0.38,
  debris3: 0.42,
  rocket: 0.68,
  unknown: 0.5
};

/** Extra body attitude on top of the along-track frame (pitch, yaw, roll): stages and debris tumble. */
export const MODEL_ATTITUDE: Partial<Record<string, [number, number, number]>> = {
  rocket: [0.52, 0.16, 0.24],
  debris1: [0.85, 0.45, 0.2],
  debris2: [0.62, 0.3, 0.15],
  debris3: [0.9, 0.2, 0.7],
  iss: [0, 0.12, 0],
  css: [0, 0.18, 0],
  starlink: [0.2, 0.5, 0.05],
  oneweb: [0.12, 0.4, 0.05],
  gps: [0.1, 0.4, 0],
  glonass: [0.1, 0.4, 0],
  galileo: [0.1, 0.4, 0],
  beidou: [0.1, 0.4, 0],
  hubble: [0.22, Math.PI / 2, 0.12]
};

// Model resolution keys: finer than ObjectClass for known stations/constellations.

export const MODEL_KEYS = {
  genericPayload: "payload",
  starlink: "starlink",
  iss: "iss",
  css: "css",
  oneweb: "oneweb",
  gps: "gps",
  glonass: "glonass",
  galileo: "galileo",
  beidou: "beidou",
  hubble: "hubble",
  debris1: "debris1",
  debris2: "debris2",
  debris3: "debris3",
  rocket: "rocket",
  unknown: "unknown"
} as const;

export type ModelKey = (typeof MODEL_KEYS)[keyof typeof MODEL_KEYS];

/**
 * Choose the detailed chase-camera model: manned stations first (their ids and
 * names must not be swallowed by a constellation heuristic), then the Starlink
 * name, a deterministic debris style, and the coarse class as the fallback.
 */
export function resolveModelKey(obj: PropagatedObject): ModelKey {
  const name = obj.name.toUpperCase();
  const norad = Number(obj.noradId);
  if (obj.objectType === "payload") {
    // Chinese station first: its names (CSS / Tianhe) must not fall into the
    // ISS branch below.
    if (
      norad === 48274 || // Tianhe
      norad === 54216 || // Shenzhou 12
      norad === 54565 || // Shenzhou 13
      norad === 55318 || // Shenzhou 14
      norad === 56176 || // Shenzhou 15
      name.includes("TIANGONG") || name.includes("TIANHE") ||
      name.includes("WENTIAN") || name.includes("MENGTIAN") ||
      name.includes("CSS") || name.includes("SHENZHOU") ||
      name.includes("神舟") || name.includes("天宫") || name.includes("天和") ||
      name.includes("问天") || name.includes("梦天")
    ) {
      return MODEL_KEYS.css;
    }
    if (
      norad === 25544 || // ISS
      name.includes("ISS") || name.includes("ZARYA")
    ) {
      return MODEL_KEYS.iss;
    }
    if (name.includes("STARLINK")) {
      return MODEL_KEYS.starlink;
    }
    if (name.includes("ONEWEB")) {
      return MODEL_KEYS.oneweb;
    }
    if (norad === 20580 || name.includes("HUBBLE") || /\bHST\b/.test(name)) {
      return MODEL_KEYS.hubble;
    }
    if (/\bGPS\b/.test(name) || name.includes("NAVSTAR")) {
      return MODEL_KEYS.gps;
    }
    if (name.includes("GLONASS")) {
      return MODEL_KEYS.glonass;
    }
    if (name.includes("GALILEO")) {
      return MODEL_KEYS.galileo;
    }
    if (name.includes("BEIDOU") || name.includes("BDS-")) {
      return MODEL_KEYS.beidou;
    }
    return MODEL_KEYS.genericPayload;
  }
  if (obj.objectType === "debris") {
    // Hash id to pick a debris style deterministically.
    let hash = 0;
    for (let i = 0; i < obj.id.length; i += 1) {
      hash = (hash * 31 + obj.id.charCodeAt(i)) >>> 0;
    }
    const style = hash % 3;
    if (style === 0) return MODEL_KEYS.debris1;
    if (style === 1) return MODEL_KEYS.debris2;
    return MODEL_KEYS.debris3;
  }
  if (obj.objectType === "rocket") return MODEL_KEYS.rocket;
  return MODEL_KEYS.unknown;
}

/**
 * Detailed GLB models loaded lazily on first chase (see `modelAssets.ts`).
 * Sources and licences are listed in `public/models/NOTICE.md`; NASA assets are
 * public domain / not subject to US copyright (credit NASA), and the satvis
 * generated models are MIT (c) Florian Mauracher.
 */
export const MODEL_ASSETS: Record<string, ModelAssetSpec> = {
  iss: {
    url: "models/iss.glb",
    maxSize: 0.27,
    rotation: [0, 0, 0],
    panelMaterials: []
  },
  css: {
    url: "models/css.glb",
    maxSize: 0.24,
    rotation: [0, 0, 0],
    panelMaterials: ["cells"]
  },
  payload: {
    url: "models/payload.glb",
    maxSize: 0.26,
    rotation: [0, Math.PI / 2, 0],
    panelMaterials: []
  },
  starlink: {
    url: "models/starlink.glb",
    maxSize: 0.2,
    rotation: [0, 0, 0],
    panelMaterials: ["cells"]
  },
  oneweb: {
    url: "models/oneweb.glb",
    maxSize: 0.14,
    rotation: [0, 0, 0],
    panelMaterials: ["cells"]
  },
  gps: {
    url: "models/gps.glb",
    maxSize: 0.15,
    rotation: [0, 0, 0],
    panelMaterials: ["cells"]
  },
  glonass: {
    url: "models/glonass.glb",
    maxSize: 0.15,
    rotation: [0, 0, 0],
    panelMaterials: ["cells"]
  },
  galileo: {
    url: "models/galileo.glb",
    maxSize: 0.14,
    rotation: [0, 0, 0],
    panelMaterials: ["cells"]
  },
  beidou: {
    url: "models/beidou.glb",
    maxSize: 0.15,
    rotation: [0, 0, 0],
    panelMaterials: ["cells"]
  },
  hubble: {
    url: "models/hubble.glb",
    maxSize: 0.26,
    rotation: [0, 0, 0],
    panelMaterials: []
  }
};

export function createSatelliteModels(): Record<string, THREE.Group> {
  return {
    [MODEL_KEYS.genericPayload]: buildPayload(),
    [MODEL_KEYS.starlink]: buildStarlink(),
    [MODEL_KEYS.iss]: buildISS(),
    [MODEL_KEYS.css]: buildISS(),
    [MODEL_KEYS.oneweb]: buildStarlink(),
    [MODEL_KEYS.gps]: buildPayload(),
    [MODEL_KEYS.glonass]: buildPayload(),
    [MODEL_KEYS.galileo]: buildPayload(),
    [MODEL_KEYS.beidou]: buildPayload(),
    [MODEL_KEYS.hubble]: buildPayload(),
    [MODEL_KEYS.debris1]: buildDebris1(),
    [MODEL_KEYS.debris2]: buildDebris2(),
    [MODEL_KEYS.debris3]: buildDebris3(),
    [MODEL_KEYS.rocket]: buildRocket(),
    [MODEL_KEYS.unknown]: buildUnknown()
  };
}

const SHARED_MATERIALS = new Set<THREE.Material>(Object.values(MODEL_MATERIALS));

export function disposeSatelliteModels(models: Record<string, THREE.Group>) {
  // Procedural materials are module-level singletons shared by every mount
  // (React Strict Mode mounts twice), so only geometry is released for them.
  // Lazy-loaded GLB materials/textures are per-mount and disposed too.
  for (const group of Object.values(models)) {
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (!material || SHARED_MATERIALS.has(material)) continue;
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        material.dispose();
      }
    });
  }
}

export { SHARED_MATERIALS };

/**
 * Manned station: truss core, cylindrical modules, and large solar wings.
 * Scale is deliberately small (~10 m span → 0.008 Earth radii) so the station
 * reads as a single object in the chase frame, not a city block.
 */
export function buildISS() {
  const group = new THREE.Group();
  // Main truss (white): the backbone of the station, axis +X.
  group.add(
    part({
      geo: new THREE.BoxGeometry(0.04, 0.004, 0.004),
      mat: MODEL_MATERIALS.white,
      x: -0.01
    })
  );
  // Six cylindrical modules attached to the truss: different sizes for major nodes.
  const modules = [
    { r: 0.006, l: 0.012, x: -0.025, y: 0.003, z: 0, rx: Math.PI / 2, mat: MODEL_MATERIALS.white },
    { r: 0.005, l: 0.009, x: -0.018, y: -0.003, z: 0, rx: Math.PI / 2, mat: MODEL_MATERIALS.silver },
    { r: 0.007, l: 0.014, x: -0.008, y: 0.003, z: 0, rx: Math.PI / 2, mat: MODEL_MATERIALS.white },
    { r: 0.004, l: 0.005, x: 0.002, y: -0.003, z: 0, rx: Math.PI / 2, mat: MODEL_MATERIALS.gold }
  ];
  for (const m of modules) {
    group.add(
      part({
        geo: new THREE.CylinderGeometry(m.r, m.r, m.l, 12),
        mat: m.mat,
        x: m.x,
        y: m.y,
        z: m.z,
        rx: m.rx
      })
    );
  }
  // Cupola: spherical observation module at the bottom.
  group.add(part({ geo: new THREE.SphereGeometry(0.0045, 12, 10), mat: MODEL_MATERIALS.dark, x: -0.014, y: -0.007, z: 0 }));

  // Solar trusses extending along +Y and -Y from the main truss.
  for (const sign of [-1, 1]) {
    group.add(
      part({
        geo: new THREE.BoxGeometry(0.004, 0.018, 0.003),
        mat: MODEL_MATERIALS.white,
        x: -0.01,
        y: sign * 0.01
      })
    );
    // Four solar panels per side, stacked along the truss.
    for (let i = 0; i < 4; i += 1) {
      group.add(
        part({
          geo: new THREE.BoxGeometry(0.022, 0.0012, 0.01),
          mat: MODEL_MATERIALS.panel,
          x: -0.022 + i * 0.008,
          y: sign * 0.019
        })
      );
      group.add(
        part({
          geo: new THREE.BoxGeometry(0.022, 0.0016, 0.0008),
          mat: MODEL_MATERIALS.silver,
          x: -0.022 + i * 0.008,
          y: sign * 0.013
        })
      );
    }
  }
  return group;
}


/** Starlink broadband satellite: white body, large solar wings, phased array. */
export function buildStarlink() {
  const group = new THREE.Group();
  // Body axis +Z is the direction of travel; the phased array points -Y (nadir).
  group.add(
    part({
      geo: new RoundedBoxGeometry(0.018, 0.009, 0.022, 2, 0.0015),
      mat: MODEL_MATERIALS.white
    })
  );
  // Phased array antenna — black panel on the nadir face.
  group.add(
    part({
      geo: new THREE.BoxGeometry(0.016, 0.0012, 0.018),
      mat: MODEL_MATERIALS.dark,
      y: -0.005
    })
  );
  // Small zenith antenna (top).
  group.add(part({ geo: new THREE.CylinderGeometry(0.001, 0.0014, 0.004, 6), mat: MODEL_MATERIALS.dark, y: 0.007 }));
  group.add(part({ geo: new THREE.SphereGeometry(0.0012, 8, 6), mat: MODEL_MATERIALS.silver, y: 0.009 }));

  // Deployed solar wings — two panels per side, spread to either side of the body.
  for (const sign of [-1, 1]) {
    // Hinge arm from the body wall to the panel root.
    group.add(
      part({
        geo: new THREE.CylinderGeometry(0.0014, 0.0014, 0.007, 6),
        mat: MODEL_MATERIALS.silver,
        x: sign * (0.009 + 0.0035),
        rz: Math.PI / 2
      })
    );
    // Two panels per side, unfolded to +X.
    for (let index = 0; index < 2; index += 1) {
      group.add(
        part({
          geo: new THREE.BoxGeometry(0.026, 0.0014, 0.014),
          mat: MODEL_MATERIALS.panel,
          x: sign * (0.0125 + 0.013 + index * 0.026 + 0.013),
          z: index === 0 ? 0 : 0.008
        })
      );
      // Silver rail on the panel edge.
      group.add(
        part({
          geo: new THREE.BoxGeometry(0.026, 0.0018, 0.0008),
          mat: MODEL_MATERIALS.silver,
          x: sign * (0.0125 + 0.013 + index * 0.026 + 0.013),
          z: index === 0 ? -0.0074 : 0.0154
        })
      );
    }
  }
  return group;
}


/** Comms / Earth-observation payload: gold MLI bus, nadir dish, solar wings. */
export function buildPayload() {
  const group = new THREE.Group();
  // Gold thermal blanket bus with softened edges, a dark radiator deck and a
  // white equipment bay so the body reads as a real spacecraft, not a brick.
  group.add(
    part({
      geo: new RoundedBoxGeometry(0.034, 0.036, 0.052, 3, 0.0035),
      mat: MODEL_MATERIALS.gold
    })
  );
  group.add(
    part({
      geo: new RoundedBoxGeometry(0.028, 0.0022, 0.044, 2, 0.0008),
      mat: MODEL_MATERIALS.dark,
      y: 0.0184
    })
  );
  group.add(
    part({
      geo: new THREE.BoxGeometry(0.03, 0.0022, 0.046),
      mat: MODEL_MATERIALS.white,
      y: -0.0184
    })
  );
  // Side radiator and equipment boxes break up the bus silhouette.
  group.add(part({ geo: new THREE.BoxGeometry(0.0022, 0.02, 0.03), mat: MODEL_MATERIALS.white, x: 0.0174 }));
  group.add(part({ geo: new THREE.BoxGeometry(0.008, 0.006, 0.01), mat: MODEL_MATERIALS.white, x: -0.009, y: 0.021, z: -0.014 }));
  group.add(part({ geo: new THREE.BoxGeometry(0.007, 0.004, 0.007), mat: MODEL_MATERIALS.silver, x: 0.007, y: 0.0215, z: 0.012 }));

  addSolarWings(group, 0.017, 0.07, 0.04);

  // Nadir-pointing dish (local -Y): mast, parabolic reflector, feed on struts.
  group.add(part({ geo: new THREE.CylinderGeometry(0.0022, 0.0022, 0.012, 10), mat: MODEL_MATERIALS.silver, y: -0.025 }));
  const nadirDish = part({
    geo: dishGeometry(0.017, 0.006),
    mat: MODEL_MATERIALS.dish,
    y: -0.031,
    rx: Math.PI
  });
  group.add(nadirDish);
  const feed = new THREE.Vector3(0, -0.0395, 0);
  for (let i = 0; i < 3; i += 1) {
    const angle = (i / 3) * Math.PI * 2 + 0.4;
    group.add(
      link(
        new THREE.Vector3(Math.cos(angle) * 0.0155, -0.0365, Math.sin(angle) * 0.0155),
        feed,
        0.0007,
        MODEL_MATERIALS.silver
      )
    );
  }
  group.add(part({ geo: new THREE.CylinderGeometry(0.0016, 0.0016, 0.005, 8), mat: MODEL_MATERIALS.dark, y: -0.041 }));
  group.add(part({ geo: new THREE.SphereGeometry(0.0018, 8, 6), mat: MODEL_MATERIALS.silver, y: -0.0435 }));

  // Zenith TT&C antenna: small dish on a short mast.
  group.add(part({ geo: new THREE.CylinderGeometry(0.0014, 0.0014, 0.01, 6), mat: MODEL_MATERIALS.silver, y: 0.023 }));
  group.add(part({ geo: dishGeometry(0.009, 0.0032, 18), mat: MODEL_MATERIALS.dish, y: 0.028 }));
  group.add(part({ geo: new THREE.SphereGeometry(0.0016, 8, 6), mat: MODEL_MATERIALS.dark, y: 0.0325 }));

  // Star tracker and a deployed boom across one corner of the bus.
  group.add(part({ geo: new THREE.CylinderGeometry(0.0032, 0.0032, 0.008, 10), mat: MODEL_MATERIALS.dark, x: 0.011, y: 0.021, z: -0.018 }));
  group.add(part({ geo: new THREE.CylinderGeometry(0.0036, 0.0036, 0.003, 10), mat: MODEL_MATERIALS.white, x: 0.011, y: 0.0245, z: -0.018 }));
  group.add(
    link(
      new THREE.Vector3(-0.017, 0.006, -0.02),
      new THREE.Vector3(-0.048, 0.016, -0.042),
      0.0012,
      MODEL_MATERIALS.silver
    )
  );
  group.add(part({ geo: new THREE.SphereGeometry(0.0022, 8, 6), mat: MODEL_MATERIALS.dark, x: -0.048, y: 0.016, z: -0.042 }));

  // Rear-facing apogee engine: a rear-on view of the bus needs a focal point.
  group.add(part({ geo: new THREE.CylinderGeometry(0.005, 0.005, 0.004, 12), mat: MODEL_MATERIALS.dark, z: -0.028 }));
  group.add(
    part({
      geo: bellGeometry(0.0032, 0.0062, 0.008),
      mat: MODEL_MATERIALS.dish,
      z: -0.03,
      rx: -Math.PI / 2
    })
  );
  // The chase camera looks straight at this face, so it gets an inset service
  // panel, a battery box and four corner thrusters instead of bare foil.
  group.add(part({ geo: new THREE.BoxGeometry(0.028, 0.03, 0.0012), mat: MODEL_MATERIALS.dark, z: -0.0262 }));
  group.add(
    part({
      geo: new THREE.BoxGeometry(0.011, 0.007, 0.0024),
      mat: MODEL_MATERIALS.silver,
      x: -0.0045,
      y: 0.0115,
      z: -0.0274
    })
  );
  for (const [tx, ty] of [
    [-0.0125, -0.0135],
    [0.0125, -0.0135],
    [-0.0125, 0.0135],
    [0.0125, 0.0135]
  ]) {
    group.add(
      part({
        geo: new THREE.CylinderGeometry(0.0022, 0.0034, 0.0034, 8),
        mat: MODEL_MATERIALS.silver,
        x: tx,
        y: ty,
        z: -0.0278,
        rx: Math.PI / 2
      })
    );
  }
  return group;
}


/** Spent upper stage: white tank, ogive nose, foil bands, bell nozzle, tanks. */
export function buildRocket() {
  const group = new THREE.Group();
  // Body axis is local +Z so the stage flies nose-first along its velocity.
  group.add(
    part({
      geo: new THREE.CylinderGeometry(0.0145, 0.0145, 0.086, 24),
      mat: MODEL_MATERIALS.white,
      rx: Math.PI / 2
    })
  );
  group.add(
    part({
      geo: ogiveGeometry(0.0145, 0.03),
      mat: MODEL_MATERIALS.white,
      z: 0.043,
      rx: Math.PI / 2
    })
  );
  // Gold thermal band and dark interstage ring break up the white tube.
  group.add(
    part({
      geo: new THREE.CylinderGeometry(0.0148, 0.0148, 0.016, 24),
      mat: MODEL_MATERIALS.gold,
      z: -0.028,
      rx: Math.PI / 2
    })
  );
  group.add(
    part({
      geo: new THREE.CylinderGeometry(0.0148, 0.0148, 0.006, 24),
      mat: MODEL_MATERIALS.dark,
      z: 0.028,
      rx: Math.PI / 2
    })
  );
  group.add(
    part({
      geo: new THREE.CylinderGeometry(0.0152, 0.0152, 0.004, 24),
      mat: MODEL_MATERIALS.silver,
      z: 0.045,
      rx: Math.PI / 2
    })
  );
  // Bell nozzle, opening along -Z.
  group.add(
    part({
      geo: bellGeometry(0.0055, 0.016, 0.022),
      mat: MODEL_MATERIALS.dish,
      z: -0.043,
      rx: -Math.PI / 2
    })
  );
  group.add(
    part({
      geo: new THREE.CylinderGeometry(0.0062, 0.0062, 0.006, 16),
      mat: MODEL_MATERIALS.dark,
      z: -0.044,
      rx: Math.PI / 2
    })
  );
  // Spherical propellant tanks clustered around the rear bulkhead.
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    group.add(
      part({
        geo: new THREE.SphereGeometry(0.0058, 12, 10),
        mat: MODEL_MATERIALS.gold,
        x: Math.cos(angle) * 0.0135,
        y: Math.sin(angle) * 0.0135,
        z: -0.022
      })
    );
  }
  // Cable raceway and a pair of separation struts along the tank wall.
  group.add(part({ geo: new THREE.BoxGeometry(0.0022, 0.0022, 0.06), mat: MODEL_MATERIALS.dark, x: 0.0135, y: 0.003, z: 0.004 }));
  for (const sign of [-1, 1]) {
    group.add(part({ geo: new THREE.BoxGeometry(0.0016, 0.0016, 0.03), mat: MODEL_MATERIALS.silver, x: sign * 0.011, y: -0.009, z: 0.012 }));
  }
  return group;
}


/** Debris style 1: torn solar panel, broken rod, foil chunk. */
export function buildDebris1() {
  const group = new THREE.Group();
  const tornPanel = (radius: number, depth: number) => {
    const shape = new THREE.Shape();
    const points = 9;
    for (let i = 0; i < points; i += 1) {
      const angle = (i / points) * Math.PI * 2;
      const r = radius * (0.68 + Math.random() * 0.5);
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r * 0.82;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
    geometry.center();
    return geometry;
  };
  group.add(part({ geo: tornPanel(0.022, 0.0016), mat: MODEL_MATERIALS.panel, rx: 0.55, rz: 0.3 }));
  group.add(part({ geo: tornPanel(0.016, 0.0012), mat: MODEL_MATERIALS.debris, x: 0.02, y: -0.012, z: 0.008, rx: -0.5, ry: 0.4, rz: 0.9 }));
  group.add(link(new THREE.Vector3(-0.028, -0.01, 0.004), new THREE.Vector3(0.026, 0.02, -0.012), 0.0014, MODEL_MATERIALS.silver));
  group.add(part({ geo: new THREE.DodecahedronGeometry(0.006, 0), mat: MODEL_MATERIALS.gold, x: -0.016, y: 0.014, z: -0.014, rx: 0.8 }));
  return group;
}


/** Debris style 2: broken rocket stage section, bolt, antenna stub. */
export function buildDebris2() {
  const group = new THREE.Group();
  // Broken rocket tube section (white cylinder cut short).
  group.add(part({ geo: new THREE.CylinderGeometry(0.012, 0.012, 0.03, 16), mat: MODEL_MATERIALS.white, rx: Math.PI / 2, ry: 0.3 }));
  // Golden insulation band around one end.
  group.add(part({ geo: new THREE.CylinderGeometry(0.0125, 0.0125, 0.006, 16), mat: MODEL_MATERIALS.gold, z: -0.014, rx: Math.PI / 2 }));
  // Broken nozzle fragment on the end.
  group.add(part({ geo: new THREE.ConeGeometry(0.008, 0.01, 10, 1, true), mat: MODEL_MATERIALS.dish, z: -0.03, rx: Math.PI / 2, ry: 0.3 }));
  // A few loose bolts / washers.
  for (let i = 0; i < 3; i += 1) {
    group.add(
      part({
        geo: new THREE.CylinderGeometry(0.0016, 0.0016, 0.002, 6),
        mat: MODEL_MATERIALS.silver,
        x: (Math.random() - 0.5) * 0.04,
        y: (Math.random() - 0.5) * 0.01,
        z: (Math.random() - 0.5) * 0.02,
        rx: Math.random() * Math.PI,
        ry: Math.random() * Math.PI
      })
    );
  }
  // Antenna stub sticking out.
  group.add(part({ geo: new THREE.CylinderGeometry(0.0006, 0.0006, 0.012, 4), mat: MODEL_MATERIALS.silver, x: 0.018, y: 0.008, rz: 0.6 }));
  return group;
}


/** Debris style 3: crumpled MLI foil, electronics box, solar cell shard. */
export function buildDebris3() {
  const group = new THREE.Group();
  // Crumpled foil chunk: irregular box with gold material.
  group.add(
    part({
      geo: new THREE.BoxGeometry(0.02, 0.012, 0.014),
      mat: MODEL_MATERIALS.gold,
      rx: 0.4,
      ry: 0.6
    })
  );
  // Small electronics box.
  group.add(part({ geo: new THREE.BoxGeometry(0.007, 0.004, 0.006), mat: MODEL_MATERIALS.silver, x: -0.012, y: 0.008, z: 0.01, rx: 0.3, ry: 0.2 }));
  // Solar cell shard (single cell from a panel).
  group.add(part({ geo: new THREE.BoxGeometry(0.012, 0.001, 0.009), mat: MODEL_MATERIALS.panel, x: 0.022, y: -0.006, z: -0.005, rx: -0.7, ry: 0.5, rz: 0.8 }));
  // Thin wire.
  group.add(link(new THREE.Vector3(-0.005, 0.012, 0.005), new THREE.Vector3(0.008, 0.016, -0.003), 0.0004, MODEL_MATERIALS.silver));
  return group;
}


/** Unclassified object: octagonal bus, small wing, beacon mast. */
export function buildUnknown() {
  const group = new THREE.Group();
  group.add(part({ geo: new THREE.CylinderGeometry(0.019, 0.019, 0.042, 8), mat: MODEL_MATERIALS.white }));
  group.add(part({ geo: new THREE.CylinderGeometry(0.019, 0.019, 0.006, 8), mat: MODEL_MATERIALS.gold, y: -0.018 }));
  group.add(part({ geo: new THREE.CylinderGeometry(0.006, 0.019, 0.012, 8), mat: MODEL_MATERIALS.white, y: 0.026 }));
  group.add(part({ geo: new THREE.BoxGeometry(0.005, 0.0024, 0.026), mat: MODEL_MATERIALS.silver, x: 0.024 }));
  group.add(part({ geo: new THREE.BoxGeometry(0.03, 0.0022, 0.022), mat: MODEL_MATERIALS.panel, x: 0.041 }));
  group.add(part({ geo: new THREE.CylinderGeometry(0.0014, 0.0014, 0.024, 6), mat: MODEL_MATERIALS.dark, y: 0.043 }));
  group.add(part({ geo: new THREE.SphereGeometry(0.0022, 8, 6), mat: MODEL_MATERIALS.silver, y: 0.056 }));
  return group;
}
