type Vector = [number,number,number];
export type HorizonSample = {t:number; primary:Vector; baseline:Vector; threat:Vector};
export type HorizonPlan = {
  call:number; t:number; tca:number; minimumM:number; maxPc:number|null; accepted:boolean;
  burns:{start:number;end:number;rtn:Vector}[];
  samples:HorizonSample[];
};
export type Predictions = {
  primary:string; secondary:string; epoch:number; frame:"GCRS_like"; plans:HorizonPlan[];
};
export const MAX_PREDICTION_BYTES = 32*1024*1024;

function check(ok:unknown,field:string):asserts ok {
  if (!ok) throw new Error(field);
}
function finite(value:unknown):value is number {
  return typeof value==="number" && Number.isFinite(value) && Math.abs(value)<1e12;
}
function vector(value:unknown) {
  return Array.isArray(value) && value.length===3 && value.every(finite);
}

export function parsePredictions(text:string):Predictions {
  check(text.length<=MAX_PREDICTION_BYTES,"32 MiB");
  const data:Predictions = JSON.parse(text.replace(/^\uFEFF/,""));
  check(data?.frame==="GCRS_like" && finite(data.epoch),"frame / epoch");
  check([data.primary,data.secondary].every(id=>typeof id==="string" && /^\d{1,12}$/.test(id))
    && data.primary!==data.secondary,"NORAD");
  check(Array.isArray(data.plans) && data.plans.length>0 && data.plans.length<=2000,"plans");
  let lastCall=-1, lastTime=0;
  for (const plan of data.plans) {
    check(Number.isSafeInteger(plan?.call) && plan.call>lastCall && finite(plan.t) && plan.t>=lastTime,"call / t");
    lastCall=plan.call;
    lastTime=plan.t;
    check(typeof plan.accepted==="boolean" && finite(plan.minimumM) && plan.minimumM>=0 &&
      (plan.maxPc===null || (finite(plan.maxPc) && plan.maxPc>=0 && plan.maxPc<=1)),"metrics");
    check(Array.isArray(plan.samples) && plan.samples.length>=2 && plan.samples.length<=50000,"samples");
    let end=-Infinity;
    for (const sample of plan.samples) {
      check(finite(sample?.t) && sample.t>end && vector(sample.primary) &&
        vector(sample.baseline) && vector(sample.threat),"samples · "+plan.call);
      end=sample.t;
    }
    check(Math.abs(plan.samples[0].t-plan.t)<1e-4 && finite(plan.tca) &&
      plan.tca>=plan.t-1e-4 && plan.tca<=end+1e-4,"tca");
    check(Array.isArray(plan.burns) && plan.burns.length<=1000,"burns");
    let cursor=plan.t;
    for (const burn of plan.burns) {
      check(finite(burn?.start) && finite(burn.end) && burn.start>=cursor-1e-4 &&
        burn.end>burn.start && burn.end<=end+1e-4 && vector(burn.rtn),"burns · "+plan.call);
      cursor=burn.end;
    }
  }
  return data;
}

// Algebraic illustration of a shifting horizon, unrelated to any flight or solver run.
function examplePlan(call:number):HorizonPlan {
  const t=(call-1)*20, tca=120;
  const samples:HorizonSample[]=[];
  for(let s=t;s<=150;s++) {
    const u=Math.min(1,(s-t)/30);
    const y=4+0.2*(call-1);
    samples.push({t:s,primary:[7000,s*7+y+(1.3-0.13*call)*u*u,0],
      baseline:[7000,s*7+y,0],threat:[7000+0.5*(s-tca),s*7,0]});
  }
  return {call,t,tca,minimumM:(5.1+0.07*call)*1000,maxPc:null,accepted:true,
    burns:[{start:t,end:t+30,rtn:[0,0.1,0]}],samples};
}
export const demoPredictions:Predictions = {
  primary:"10001",secondary:"10002",epoch:0,frame:"GCRS_like",plans:[1,2,3,4].map(examplePlan)
};
