import type { ReplayBatch, ReplayRun, ReplaySample } from "./mpc-replay";
import type { MpcReport } from "./mpc-report";

// Hand-set geometry for the public controls. No solver or experimental inputs.
function illustration(y: number, z: number): ReplayRun {
  const samples = Array.from({length: 301}, (_,i): ReplaySample => {
    const t = i / 50;
    const u = Math.min(t / 2, 1);
    const shift = u*u*(3-2*u);
    return {
      t, baseline:[7000,7*t,0], executed:[7000,7*t+y*shift,z*shift],
      threat:[7000+10*(t-3),7*t-4,0]
    };
  });
  return {primary:"10001",secondary:"10002",epoch:0,tca:3,minimumM:1000*Math.hypot(4+y,z),
    baselineTca:3,baselineMinimumM:4000,samples,burns:[]};
}

export const sampleTracks: ReplayBatch = Object.fromEntries(
  (["none","init","cost","both"] as const).map((mode,i)=>{
    const y = [1.2,0.6,1.1,0.8][i], z = [0,1.2,-0.9,-1.6][i];
    return ["10001_10002_apf_"+mode,{before:illustration(y/2,z/2),after:illustration(y,z)}];
  })
);

export const sampleReport: MpcReport = {
  primary:"10001",secondary:"10002",model:"DEMO",frame:"GCRS-like",complete:true,status:"demo",
  failures:0,updates:2,distance:5210,pc:8e-7,burn:40,fuel:0.001,dv:0.02,ignition:"",
  ticks:Array.from({length:101},(_,index)=>{
    const plan = index<20 ? 0 : index<60 ? 1 : 2;
    const burn = Math.min(20,Math.max(0,index-20))+Math.min(20,Math.max(0,index-60));
    const firing = (index>=20 && index<40) || (index>=60 && index<80);
    return {index,time:index,state:firing?"burn":"coast",command:firing?"on":"off",status:"demo",
      plan,updates:plan,prediction:[4000,4900,5210][plan]+30*Math.sin(index/6),
      verifiedDistance:index===20?5050:index===60?5210:null,
      verifiedPc:index===20?9e-7:index===60?8e-7:null,
      fuel:burn/40000,dv:burn/2000,burn};
  })
};
