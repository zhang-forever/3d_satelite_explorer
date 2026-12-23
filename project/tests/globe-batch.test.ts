import { describe, expect, it } from "vitest";
import { colorFor, createGlowLayer } from "@/components/globe/glow";
import {
  createGroup, createMotionUniforms, patchSelection, placeObjects,
  type PlaceObjectsOptions
} from "@/components/globe/instancing";
import type { PropagatedObject } from "@/lib/orbit";
import { Color, type BufferAttribute } from "three";

function catalog(count: number): PlaceObjectsOptions & { pickSlots: string[] } {
  const motion = createMotionUniforms();
  const objects = Array.from({ length: count }, (_, index): PropagatedObject => ({
    id: String(index), noradId: String(index), name: "TEST", objectId: null,
    epoch: "2026-12-23T00:00:00Z", latitude: 0, longitude: 0,
    altitudeKm: 420, speedKmS: 7.6, positionKm: { x: 6800, y: 0, z: 0 },
    scene: { x: 1.1, y: index / count, z: 0 }, error: null,
    objectType: index % 2 === 0 ? "payload" : "debris",
    groupId: "active", inShadow: false
  }));
  return {
    objects, motion, pickSlots: [], idToIndex: new Map(), glow: createGlowLayer(8, motion),
    groups: {
      payload: createGroup("payload", 8, motion), debris: createGroup("debris", 8, motion),
      rocket: createGroup("rocket", 8, motion), unknown: createGroup("unknown", 8, motion)
    },
    colorMode: "altitude", selectedId: "0", followingId: null
  };
}

describe("batched globe uploads", () => {
  it("keeps all 50k pick slots and uploads only active rows after filtering and reordering", () => {
    const batch = catalog(50_000);
    batch.groups = placeObjects(batch);
    expect(batch.pickSlots.length).toBe(50_000);
    expect(batch.pickSlots[49_999]).toBe("49999");
    expect(batch.groups.payload.count).toBe(25_000);
    const objects = batch.objects.slice(-40).reverse();
    placeObjects({ ...batch, objects });
    expect(batch.pickSlots).toEqual(objects.map((row) => row.id));
    expect(batch.idToIndex.size).toBe(40);
    expect(batch.glow.geometry.drawRange.count).toBe(40);
    const positions = batch.glow.geometry.getAttribute("position") as BufferAttribute;
    expect(positions.updateRanges).toEqual([{ start: 0, count: 120 }]);
    expect(batch.groups.payload.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 320 }]);
    const endPositions = batch.groups.debris.geometry.getAttribute("aPosB") as BufferAttribute;
    expect(endPositions.updateRanges).toEqual([{ start: 0, count: 60 }]);
    expect(batch.groups.unknown.instanceMatrix.version).toBe(0);
  });

  it("skips stable colors, updates altitude changes and patches two selections without losing pending writes", () => {
    const batch = catalog(100);
    batch.groups = placeObjects(batch);
    const attr = batch.groups.payload.instanceColor!;
    const other = batch.groups.debris.instanceColor!;
    const version = attr.version;
    const otherVersion = other.version;
    attr.clearUpdateRanges();
    placeObjects(batch);
    expect(attr.version).toBe(version);
    batch.objects[10].altitudeKm = 2001;
    placeObjects(batch);
    const color = new Color();
    batch.groups.payload.getColorAt(5, color);
    expect(color.getHexString()).toBe(colorFor(batch.objects[10], "altitude").slice(1));
    patchSelection({ ...batch, previousId: "0", selectedId: "98" });
    expect(other.version).toBe(otherVersion);
    expect(attr.updateRanges).toEqual(expect.arrayContaining([
      { start: 15, count: 3 }, { start: 0, count: 3 }, { start: 147, count: 3 }
    ]));
  });
});
