import { describe, expect, it } from "vitest";
import * as THREE from "three";

import type { RecordMeta } from "@/lib/explorer-types";
import { copy } from "@/lib/i18n";
import {
  MAX_OVERRUN_SIM_SECONDS,
  hermitePosition,
  motionParameter,
  sampleMotion,
  tickIntervalMs
} from "@/lib/motion";
import {
  EARTH_RADIUS_KM,
  propagateOmm,
  type OmmRecord,
  type PropagatedObject
} from "@/lib/orbit";
import { SceneStore } from "@/lib/sceneStore";

describe("i18n", () => {
  it("keeps the zh and en key sets identical", () => {
    expect(Object.keys(copy.zh).sort()).toEqual(Object.keys(copy.en).sort());
  });

  it("covers every string the analysis panels ask for", () => {
    const required: Array<keyof typeof copy.zh> = [
      "colorMode", "colorByGroup", "colorByClass", "colorByAltitude", "colorByShadow",
      "regimeLeo", "regimeMeo", "regimeGeo", "regimeHeo",
      "sunlit", "eclipsed", "orbitSunlit", "orbitEclipsed", "secondaryOrbit",
      "orbitalElements", "regime", "apogee", "perigee", "inclination", "eccentricity",
      "raan", "argOfPericenter", "meanAnomaly", "bstar",
      "jumpToTca", "compareOrbit", "clearCompare",
      "visiblePassesOnly", "visiblePass", "skyPlot", "zenith",
      "northShort", "eastShort", "southShort", "westShort", "visibleWindow"
    ];
    for (const key of required) {
      expect(copy.zh[key]).toBeTruthy();
      expect(copy.en[key]).toBeTruthy();
    }
  });
});

function meta(id: string): RecordMeta {
  return {
    id,
    name: `TEST ${id}`,
    objectId: null,
    noradId: id,
    epoch: "2026-10-05T00:00:00Z",
    objectType: "payload",
    groupId: "active",
    regime: "LEO",
    inclinationDeg: 51.6,
    isSso: false,
    launchYear: null
  };
}

const IDS = ["a", "b", "c", "d"];

function loadedStore() {
  const store = new SceneStore();
  store.setCatalogRecords(IDS.map(meta));
  store.applyWorkerSnapshot({
    requestId: 1,
    version: 1,
    atMs: 1_000,
    scene: new Float32Array(IDS.length * 3),
    ecf: new Float32Array(IDS.length * 3),
    geo: new Float32Array(IDS.flatMap(() => [0, 0, 420])),
    speed: new Float32Array(IDS.length).fill(7.6),
    flags: new Uint8Array(IDS.length).fill(1)
  });
  return store;
}

describe("SceneStore visibility mask", () => {
  it("clears the trailing mask after a narrower render limit", () => {
    const store = loadedStore();

    store.setFilters({ renderLimit: 4 });
    expect(Array.from(store.visibleMask)).toEqual([1, 1, 1, 1]);

    // The wider pass filled the mask; the next pass must not stop early and
    // leave stale 1s behind the new limit.
    store.setFilters({ renderLimit: 2 });
    expect(store.getCounts().visibleCount).toBe(2);
    expect(Array.from(store.visibleMask)).toEqual([1, 1, 0, 0]);
    expect(store.getVisibleMeta().map((record) => record.id)).toEqual(["a", "b"]);
  });

  it("clears records that stop passing a filter", () => {
    const store = loadedStore();
    store.setFilters({ query: "TEST a" });
    expect(Array.from(store.visibleMask)).toEqual([1, 0, 0, 0]);
    store.setFilters({ query: "" });
    expect(Array.from(store.visibleMask)).toEqual([1, 1, 1, 1]);
  });
});

const ISS: OmmRecord = {
  OBJECT_NAME: "ISS (ZARYA)",
  OBJECT_ID: "1998-067A",
  NORAD_CAT_ID: 25544,
  EPOCH: "2026-12-11T00:00:00.000Z",
  MEAN_MOTION: 15.49,
  ECCENTRICITY: 0.0007,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 187.5,
  ARG_OF_PERICENTER: 359.4,
  MEAN_ANOMALY: 0.6,
  BSTAR: 0.0001,
  MEAN_MOTION_DOT: 0.0001
};

/** Scene is ECF rotated into (x, z, -y) Earth radii; undo it for a km compare. */
function sceneToKmDistance(scene: THREE.Vector3, object: PropagatedObject) {
  const x = scene.x * EARTH_RADIUS_KM;
  const y = -scene.z * EARTH_RADIUS_KM;
  const z = scene.y * EARTH_RADIUS_KM;
  return Math.hypot(
    x - object.positionKm.x,
    y - object.positionKm.y,
    z - object.positionKm.z
  );
}

describe("hermitePosition", () => {
  it("reproduces constant-velocity linear motion exactly", () => {
    const pA = new THREE.Vector3(1, 2, 3);
    const velocity = { x: 0.1, y: -0.2, z: 0.3 };
    const h = 10;
    const pB = pA.clone().addScaledVector(velocity, h);
    for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      const out = hermitePosition(new THREE.Vector3(), pA, velocity, pB, velocity, s, h);
      const expected = pA.clone().addScaledVector(velocity, s * h);
      expect(out.distanceTo(expected)).toBeLessThan(1e-12);
    }
  });

  it("handles a reversed segment (negative span) with the same basis", () => {
    const pA = new THREE.Vector3(1, 0, 0);
    const velocity = { x: 0.001, y: 0, z: 0 };
    const h = -20;
    const pB = pA.clone().addScaledVector(velocity, h);
    const out = hermitePosition(new THREE.Vector3(), pA, velocity, pB, velocity, 0.5, h);
    expect(out.x).toBeCloseTo(1 + 0.001 * -10, 12);
  });

  it("stays within 0.1 km of SGP4 over a 150 s ISS segment", () => {
    const tA = Date.parse(ISS.EPOCH) + 3_600_000;
    const h = 150;
    const a = propagateOmm(ISS, new Date(tA))!;
    const b = propagateOmm(ISS, new Date(tA + h * 1000))!;
    const mid = propagateOmm(ISS, new Date(tA + (h / 2) * 1000))!;
    const out = hermitePosition(
      new THREE.Vector3(),
      a.scene,
      a.sceneVel!,
      b.scene,
      b.sceneVel!,
      0.5,
      h
    );
    expect(sceneToKmDistance(out, mid)).toBeLessThan(0.1);
  });

  it("stays within 5 km of SGP4 over a 600 s ISS segment", () => {
    const tA = Date.parse(ISS.EPOCH) + 3_600_000;
    const h = 600;
    const a = propagateOmm(ISS, new Date(tA))!;
    const b = propagateOmm(ISS, new Date(tA + h * 1000))!;
    const mid = propagateOmm(ISS, new Date(tA + (h / 2) * 1000))!;
    const out = hermitePosition(
      new THREE.Vector3(),
      a.scene,
      a.sceneVel!,
      b.scene,
      b.sceneVel!,
      0.5,
      h
    );
    expect(sceneToKmDistance(out, mid)).toBeLessThan(5);
  });
});

describe("motionParameter", () => {
  it("interpolates inside the segment and reports the span", () => {
    const params = motionParameter(30_000, 0, 60_000, 60);
    expect(params.s).toBeCloseTo(0.5, 12);
    expect(params.h).toBe(60);
    expect(params.overrun).toBe(0);
  });

  it("collapses a reset (A = B) to the linear fill instead of interpolating", () => {
    const t = 1_800_000;
    const params = motionParameter(t, t, t, 1);
    expect(params).toEqual({ s: 0, h: 0, overrun: 0 });

    const pA = new THREE.Vector3(1, 0, 0);
    const velocity = { x: 0.001, y: 0, z: 0 };
    // A discontinuity: B is a world away from A. A reset must never blend the
    // two, so the result is A plus its own tangent.
    const jumped = { x: 99, y: 99, z: 99 };
    const ahead = motionParameter(t + 3000, t, t, 1);
    expect(ahead.h).toBe(0);
    const out = sampleMotion(new THREE.Vector3(), pA, velocity, jumped, jumped, ahead);
    expect(out.x).toBeCloseTo(1 + 0.001 * 3, 12);
    expect(out.y).toBe(0);
    expect(out.z).toBe(0);
  });

  it("uses the signed elapsed time when the render clock runs behind A", () => {
    // The sign comes from (tR - tA), not from the playback direction, so a
    // paused-then-stepped clock never extrapolates the wrong way.
    expect(motionParameter(1_790_000, 1_800_000, 1_800_000, 1).overrun).toBe(-10);
    expect(motionParameter(1_806_000, 1_800_000, 1_800_000, -1).overrun).toBe(6);
    expect(motionParameter(1_800_000, 1_800_000, 1_800_000, 60)).toEqual({
      s: 0,
      h: 0,
      overrun: 0
    });
  });

  it("clamps overrun past B to the extrapolation cap", () => {
    // Short segment: the flat 15 simulated-second cap applies.
    const short = motionParameter(60_000 + 3_600_000, 0, 20_000, 20);
    expect(short.s).toBe(1);
    expect(short.overrun).toBe(MAX_OVERRUN_SIM_SECONDS);

    // Long segment: at most half a span, so a late reply cannot shoot the
    // body off along the tangent for minutes of simulated time.
    const long = motionParameter(60_000 + 3_600_000, 0, 60_000, 60);
    expect(long.s).toBe(1);
    expect(long.overrun).toBe(30);
  });

  it("extrapolates behind A in reverse playback", () => {
    // Reverse: A is later than B, and the render instant has run past B.
    const params = motionParameter(-3600_000, 60_000, 0, -60);
    expect(params.s).toBe(1);
    expect(params.overrun).toBeLessThan(0);
    expect(Math.abs(params.overrun)).toBeLessThanOrEqual(30);
  });

  it("scales the worker lead with playback speed", () => {
    expect(tickIntervalMs(1)).toBe(1000);
    expect(tickIntervalMs(60)).toBe(1000);
    expect(tickIntervalMs(600)).toBe(500);
    expect(tickIntervalMs(-600)).toBe(500);
  });
});
