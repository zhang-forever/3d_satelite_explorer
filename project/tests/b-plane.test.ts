import { expect, it } from "vitest";
import { diskProbability, peakProbability } from "@/lib/b-plane";

const event = {miss:100,radius:12,major:65,aspect:2,angle:0};

it("matches the closed form for a centered circular Gaussian",()=>{
  const pc = diskProbability({...event,miss:0,aspect:1});
  expect(pc).toBeCloseTo(-Math.expm1(-.5*(12/65)**2),12);
});

it("matches independent Cartesian integration and the maximizing scale",()=>{
  // scipy.integrate.quad over disk slices, using ndtr for the inner integral.
  expect(diskProbability(event)).toBeCloseTo(.010321924381613605,11);
  const maximum = peakProbability(event);
  expect(maximum.pc).toBeCloseTo(.010482146965087183,11);
  expect(maximum.major).toBeCloseTo(70.8334501,4);
});

it("keeps the worst orientation independent of nominal rotation",()=>{
  const side = {...event,angle:90};
  expect(diskProbability(side)).toBeLessThan(diskProbability(event));
  expect(peakProbability(side)).toEqual(peakProbability(event));
  expect(diskProbability({...side,aspect:1})).toBeCloseTo(diskProbability({...event,aspect:1}),12);
});

it("handles contact and overlap as vanishing-scale limits",()=>{
  expect(peakProbability({...event,miss:12})).toEqual({major:0,pc:.5});
  expect(peakProbability({...event,miss:10})).toEqual({major:0,pc:1});
  expect(diskProbability({...event,miss:12,major:.1})).toBeCloseTo(.5,2);
  expect(()=>diskProbability({...event,major:0})).toThrow();
});
