import { parseCovariance, type CovarianceData } from "./covariance-view";

type Vector = [number,number,number];
type Point = { label:string; n:number; one?:number; three:number; error?:Vector; sigma?:Vector;
  status?:string; ellipsoid?:CovarianceData; h?:number };
export type TleSeries = { satellite:string; model:string; reference:string; points:Point[] };

function requireValue(ok: unknown, key:string): asserts ok {
  if (!ok) throw new Error(key);
}
function value(x:unknown) {
  requireValue((typeof x==="number" || (typeof x==="string" && x.trim()!=="")) && Number.isFinite(Number(x)), "number");
  return Number(x);
}
function count(x:unknown, max=Number.MAX_SAFE_INTEGER) {
  const n = value(x);
  requireValue(Number.isSafeInteger(n) && n>=0 && n<=max,"count");
  return n;
}
function name(x:unknown) {
  requireValue(typeof x==="string" && x.trim() && x.length<=160, "identifier");
  return x;
}
function record(data:unknown) {
  requireValue(data && typeof data==="object" && !Array.isArray(data),"object");
  return data as Record<string,unknown>;
}
function triple(a:unknown): Vector {
  requireValue(Array.isArray(a) && a.length===3,"RTN");
  return [value(a[0]),value(a[1]),value(a[2])];
}

function summaries(text:string):TleSeries[] {
  const data = record(JSON.parse(text));
  if (data.schema==="covariance_7day_horizon_comparison_v1") {
    return Object.entries(record(data.models)).flatMap(([model,raw])=>{
      const byStar = record(record(raw).per_reference_bins);
      return Object.entries(byStar).map(([satellite,bins])=>{
        const points = Object.entries(record(bins)).map(([label,bin])=>{
          const row = record(bin);
          const n = count(row.count);
          const metric = (k:string)=>triple(["r","t","n"].map(a=>record(row[a])[k]));
          return {label,n,three:count(row.inside_3sigma_joint,n),error:metric("rmse_m"),sigma:metric("sigma_rms_m")};
        });
        return {model,satellite,reference:"",points};
      });
    });
  }
  requireValue(data.figure_quantity==="signed error / sigma" && Array.isArray(data.satellites) && data.h0_plotted===false,"schema");
  return data.satellites.map(raw=>{
    const row=record(raw), n=count(row.forecast_count);
    return {satellite:name(row.satellite),model:name(data.model),reference:name(record(row.reference).reference_id),
      points:[{label:"Σ",n,three:count(row.three_sigma_pass_count,n),
        error:triple(row.error_rmse_rtn_m),sigma:triple(row.sigma_rms_rtn_m)}]};
  });
}

function table(text:string) {
  const [head,...lines] = text.replace(/[\r\n]+$/, "").split(/\r?\n/);
  const keys = head.split("\t");
  requireValue(keys.length===new Set(keys).size && lines.length>0 && lines.length<=50000,"TSV");
  return lines.map(line=>{
    const cells=line.split("\t");
    requireValue(cells.length===keys.length,"TSV");
    return Object.fromEntries(keys.map((key,i)=>[key,cells[i]])) as Record<string,string>;
  });
}

function results(text:string, annex?:string) {
  const groups = new Map<string,TleSeries>();
  const matrices = new Map<string,Record<string,string>>();
  const seen = new Set<string>();
  const id = (r:Record<string,string>)=>JSON.stringify([name(r.satellite),name(r.reference_id),value(r.lead_hours)]);
  for (const row of annex ? table(annex) : []) {
    const key=id(row);
    requireValue(row.native_covariance_received==="1" && !matrices.has(key),"annex");
    matrices.set(key,row);
  }
  for (const row of table(text)) {
    const key=id(row);
    const h=value(row.lead_hours), status=row.point_status;
    requireValue(h>=0 && !seen.has(key) && ["PASS","OUTSIDE_3SIGMA","NO_TRUTH","FIT_UNAVAILABLE","ERROR"].includes(status),"point");
    seen.add(key);
    const group=JSON.stringify([row.satellite,row.reference_id]);
    const series:TleSeries=groups.get(group) ?? {satellite:row.satellite,reference:row.reference_id,model:"",points:[]};
    groups.set(group,series);
    const p:Point={label:h+" h",h,n:0,three:0,status};
    series.points.push(p);
    if (status!=="PASS" && status!=="OUTSIDE_3SIGMA") continue;
    requireValue(!series.model || series.model===row.model,"model");
    series.model=name(row.model);
    const vector = (k:string)=>triple(["r","t","n"].map(a=>row[k+"_"+a+"_m"]));
    const error=vector("error"), sigma=vector("sigma");
    requireValue(sigma.every(x=>x>0),"sigma");
    const inside = (k:number)=>Number(error.every((x,i)=>Math.abs(x)<=sigma[i]*k));
    requireValue(inside(3)===Number(status==="PASS"),"3σ");
    Object.assign(p,{error,sigma,n:1,one:inside(1),three:inside(3)});
    const m=matrices.get(key);
    if (m) {
      const [r,rt,rn,t,tn,n]=["rr","rt","rn","tt","tn","nn"].map(s=>value(m["p_"+s+"_m2"]));
      requireValue(m.model===row.model && [r,t,n].every((v,i)=>Math.abs(v-sigma[i]**2)<=v*1e-6),"annex σ");
      const result=parseCovariance({target:row.satellite,source:row.model,frame:"RTN",unit:"m2",epoch:row.target_utc,
        covariance:[[r,rt,rn],[rt,t,tn],[rn,tn,n]]});
      if ("error" in result) throw new Error(result.error);
      p.ellipsoid=result;
    }
  }
  requireValue([...matrices.keys()].every(k=>seen.has(k)),"annex ID");
  for (const series of groups.values()) series.points.sort((a,b)=>a.h!-b.h!);
  return [...groups.values()];
}

export function parseTleValidation(files:string[]) {
  const inputs=files.map(t=>t.trimStart());
  const result=inputs.find(t=>t.startsWith("{") || t.split("\n",1)[0].includes("point_status"));
  requireValue(result && inputs.length<=2,"JSON / results.tsv");
  const json=result.startsWith("{");
  requireValue(!json || inputs.length===1,"JSON");
  const series=json ? summaries(result) : results(result,inputs.find(t=>t!==result));
  requireValue(series.length && series.every(s=>s.points.length && s.points.every(p=>p.h!==undefined ||
    (p.n>0 && p.error?.every(x=>x>=0) && p.sigma?.every(x=>x>0)))),"series");
  return series.sort((a,b)=>Number(b.model==="adaptive_lead_plane")-Number(a.model==="adaptive_lead_plane"));
}

export function coverage({points}:TleSeries) {
  const rows=points.filter(p=>p.h!==0);
  const n=rows.reduce((v,p)=>v+p.n,0);
  const ratio=(k:"one"|"three")=>n && rows.every(p=>!p.n || p[k]!==undefined)
    ? rows.reduce((v,p)=>v+(p[k]??0),0)+"/"+n : "—";
  return {one:ratio("one"),three:ratio("three"),missing:rows.filter(p=>!p.n).length,
    first:rows.find(p=>p.status && p.status!=="PASS")};
}

export function syntheticTle():TleSeries[] {
  return ["DEMO-A","DEMO-B"].map((satellite,j)=>({
    satellite,model:"DEMO",reference:"",points:Array.from({length:49},(_,i)=>{
      const h=i/4;
      const sigma:Vector=[40+h*4,100+h*20,55+h*3];
      const error:Vector=[sigma[0]*Math.cos(h)*1.1,sigma[1]*Math.sin(h*.7)*(1+h*.25+j*.3),58*Math.sin(h)];
      const [r,t,n]=sigma;
      const ellipsoid=parseCovariance({target:satellite,source:"DEMO",frame:"RTN",unit:"m2",
        epoch:new Date(i*900000).toISOString(),covariance:[[r*r,.3*r*t,0],[.3*r*t,t*t,0],[0,0,n*n]]});
      if ("error" in ellipsoid) throw new Error(ellipsoid.error);
      const inside=(k:number)=>Number(error.every((x,a)=>Math.abs(x)<=sigma[a]*k));
      return {h,label:h+" h",error,sigma,one:inside(1),three:inside(3),n:1,
        status:inside(3)?"PASS":"OUTSIDE_3SIGMA",ellipsoid};
    })
  }));
}
