import { expect, it } from "vitest";
import { encounterFrame } from "@/lib/orbit";

const primary = { positionKm: { x: 7000, y: 0, z: 0 }, velocityKmS: { x: 1, y: 7, z: 0 } };

it("projects secondary minus primary in the primary RTN frame, even with radial motion", () => {
  const result = encounterFrame(primary, {
    positionKm: { x: 6998, y: 3, z: -4 }, velocityKmS: { x: 1, y: 0, z: 7 }
  });
  expect(result?.offsetKm).toEqual([-2, 3, -4]);
  expect(result?.velocityKmS).toEqual([0, -7, 7]);
  expect(result?.planeAngleDeg).toBeCloseTo(90);
});

it("omits undefined orbital frames and distinguishes retrograde motion", () => {
  expect(encounterFrame(primary, { ...primary, velocityKmS: primary.positionKm })).toBeNull();
  expect(encounterFrame(primary, { ...primary, velocityKmS: { x: 0, y: -7, z: 0 } })?.planeAngleDeg).toBeCloseTo(180);
});
