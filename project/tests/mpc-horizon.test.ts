import { expect, it } from "vitest";
import { demoPredictions, parsePredictions } from "@/lib/mpc-horizon";
import { researchRoute } from "@/lib/research-route";

it("keeps the time origin, baseline and planned controls for every solve",()=>{
  expect(parsePredictions(JSON.stringify(demoPredictions))).toEqual(demoPredictions);
});
it("rejects ambiguous frames, out-of-window or malformed future samples",()=>{
  const first=demoPredictions.plans[0];
  for(const change of [{tca:200},{call:-1},{t:-1},{maxPc:1.1},{samples:first.samples.slice().reverse()},
    {burns:[{start:0,end:1,rtn:[1,2]}]},{samples:[first.samples[0],{t:1}]}]){
    expect(()=>parsePredictions(JSON.stringify({...demoPredictions,plans:[{...first,...change}]}))).toThrow();
  }
  expect(()=>parsePredictions(JSON.stringify({...demoPredictions,frame:"RTN"}))).toThrow();
});
it("opens only supported research deep links",()=>{
  expect(researchRoute("#research")).toBe("field");
  for(const tab of ["predictions","tle","bplane"]) expect(researchRoute("#research/"+tab)).toBe(tab);
  expect(researchRoute("#research/constructor")).toBeNull();
});
