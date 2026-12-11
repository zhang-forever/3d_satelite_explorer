import * as THREE from "three";
import { describe, expect, it } from "vitest";

import {
  CLICK_RADIUS_PX,
  HOVER_RADIUS_PX,
  MAX_PICK_SLOTS,
  createGpuPick,
  decodePickId,
  disposeGpuPick,
  encodePickId,
  isOccludedByEarth,
  pickNearestVisibleObject,
  pickPatchCenterY,
  selectNearestPickPixel,
  syncPickSlots
} from "@/components/globe/picking";
import { createGlowLayer } from "@/components/globe/glow";
import { createPicker } from "@/components/globe/runtime";
import type { InstancedIndexEntry } from "@/components/globe/instancing";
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

describe("pick id encoding", () => {
  it("round-trips every 24-bit slot boundary", () => {
    for (const slot of [0, 1, 65535, MAX_PICK_SLOTS]) {
      const [r, g, b] = encodePickId(slot);
      expect(decodePickId(r, g, b)).toBe(slot);
    }
    expect(decodePickId(...encodePickId(0))).toBe(0);
    expect(encodePickId(MAX_PICK_SLOTS)).toEqual([255, 255, 255]);
  });

  it("treats a black pixel as empty and rejects out-of-range slots", () => {
    expect(decodePickId(0, 0, 0)).toBeNull();
    expect(() => encodePickId(-1)).toThrow(RangeError);
    expect(() => encodePickId(MAX_PICK_SLOTS + 1)).toThrow(RangeError);
  });
});

type PatchPoint = { x: number; y: number; id: number; alpha?: number };

/** Build an RGBA patch with the given packed ids painted at single pixels. */
function buildPatch(width: number, height: number, points: PatchPoint[]) {
  const pixels = new Uint8Array(width * height * 4);
  for (const point of points) {
    const base = (point.y * width + point.x) * 4;
    pixels[base] = (point.id >> 16) & 0xff;
    pixels[base + 1] = (point.id >> 8) & 0xff;
    pixels[base + 2] = point.id & 0xff;
    pixels[base + 3] = point.alpha ?? 255;
  }
  return pixels;
}

describe("selectNearestPickPixel", () => {
  it("returns null for an empty patch", () => {
    expect(selectNearestPickPixel(new Uint8Array(5 * 5 * 4), 5, 5, 2, 2, 2)).toBeNull();
  });

  it("keeps the non-empty pixel closest to the centre", () => {
    const pixels = buildPatch(5, 5, [
      { x: 2, y: 1, id: 1 }, // distance 1
      { x: 0, y: 2, id: 2 } // distance 2
    ]);
    expect(selectNearestPickPixel(pixels, 5, 5, 2, 2, 2)).toBe(1);
  });

  it("ignores pixels outside the pointer radius", () => {
    const pixels = buildPatch(5, 5, [{ x: 0, y: 0, id: 7 }]);
    expect(selectNearestPickPixel(pixels, 5, 5, 4, 4, 2)).toBeNull();
  });

  it("breaks exact distance ties toward the closer depth, then row order", () => {
    // (1, 2) and (3, 2) are both one pixel from the centre.
    const tie = buildPatch(5, 5, [
      { x: 1, y: 2, id: 1, alpha: 40 },
      { x: 3, y: 2, id: 2, alpha: 200 }
    ]);
    expect(selectNearestPickPixel(tie, 5, 5, 2, 2, 2, (i) => tie[i * 4 + 3])).toBe(2);
    // Same patch without a depth hint: the first pixel in row-major order wins.
    expect(selectNearestPickPixel(tie, 5, 5, 2, 2, 2)).toBe(1);
  });
});

describe("pickPatchCenterY", () => {
  it("centres the pointer inside the patch and clamps it at the edges", () => {
    // A 9 px patch with the pointer in the middle of the buffer.
    expect(pickPatchCenterY(9, 104, 100)).toBe(4);
    // Pointer at the top of the drawing buffer: last readback row.
    expect(pickPatchCenterY(9, 0, 0)).toBe(8);
    // Pointer at the bottom: the patch is clamped and the centre is row 0.
    expect(pickPatchCenterY(9, 600, 591)).toBe(0);
  });
});

describe("createPicker", () => {
  const camera = cameraAt(0, 0, 5);
  const pickPosition = (item: InstancedIndexEntry) =>
    new THREE.Vector3(item.object.scene.x, item.object.scene.y, item.object.scene.z);
  const entries = new Map([["near", entry("near", { x: 0, y: 0, z: 2 })]]);

  it("falls back to the CPU scan when the GPU path throws", () => {
    const glow = createGlowLayer(4);
    const picking = createGpuPick(glow);
    const renderer = {
      getDrawingBufferSize() {
        throw new Error("no webgl in jsdom");
      }
    } as unknown as THREE.WebGLRenderer;
    syncPickSlots(picking, entries);

    const pick = createPicker({
      readRect: () => RECT,
      getScene: () => ({ idToIndex: entries, camera, picking, renderer, glow }),
      pickPosition
    });

    try {
      const expected = pickNearestVisibleObject(
        entries,
        camera,
        400,
        300,
        RECT,
        HOVER_RADIUS_PX,
        pickPosition
      );
      expect(expected).toBe("near");
      expect(pick(400, 300, HOVER_RADIUS_PX)).toBe(expected);
    } finally {
      disposeGpuPick(picking);
      glow.geometry.dispose();
      glow.material.dispose();
    }
  });

  it("uses the CPU scan when no GPU resources are wired", () => {
    const pick = createPicker({
      readRect: () => RECT,
      getScene: () => ({ idToIndex: entries, camera }),
      pickPosition
    });
    expect(pick(400, 300, HOVER_RADIUS_PX)).toBe("near");
  });

  it("maps the picked slot back to its object id", () => {
    const glow = createGlowLayer(4);
    const picking = createGpuPick(glow);
    const withHit = new Map<string, InstancedIndexEntry>([
      ["hit", { ...entry("hit", { x: 0, y: 0, z: 2 }), glowIndex: 3 }]
    ]);
    syncPickSlots(picking, withHit);

    const [r, g, b] = encodePickId(3);
    const renderer = {
      getDrawingBufferSize: (target: THREE.Vector2) => target.set(800, 600),
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      render: () => {},
      readRenderTargetPixels: (
        _target: unknown,
        _x: number,
        _y: number,
        width: number,
        height: number,
        buffer: Uint8Array
      ) => {
        // Paint the whole patch with slot 3, as if a dot covered the pointer.
        for (let i = 0; i < width * height; i += 1) {
          buffer[i * 4] = r;
          buffer[i * 4 + 1] = g;
          buffer[i * 4 + 2] = b;
          buffer[i * 4 + 3] = 255;
        }
      }
    } as unknown as THREE.WebGLRenderer;

    const pick = createPicker({
      readRect: () => RECT,
      getScene: () => ({ idToIndex: withHit, camera, picking, renderer, glow }),
      pickPosition
    });

    try {
      expect(pick(400, 300, HOVER_RADIUS_PX)).toBe("hit");
    } finally {
      disposeGpuPick(picking);
      glow.geometry.dispose();
      glow.material.dispose();
    }
  });
});
