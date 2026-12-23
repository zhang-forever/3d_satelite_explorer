"use client";

import { useEffect, useMemo, useState } from "react";
import { Vector3 } from "three";
import { OrbitPlot, type XYZ } from "./OrbitPlot";
import { ApfComparison } from "./ApfComparison";
import { sampleTracks } from "@/lib/research-demo";
import type { Locale } from "@/lib/i18n";
import { parseReplay, REPLAY_FILE_LIMIT, type ReplayRun, type ReplaySample } from "@/lib/mpc-replay";

type View = "earth" | "encounter" | "offset";
type Tracks = ReturnType<typeof parseReplay>;

function delta(a: XYZ, b: XYZ): XYZ {
  return [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
}

// RTN components refer to the maneuvering spacecraft, even in a translated view.
function thrustDirection(point: ReplaySample, force: XYZ): XYZ | undefined {
  if (!point.executedV || !Math.hypot(...force)) return;
  const r = new Vector3(...point.executed).normalize();
  const n = new Vector3().crossVectors(r, new Vector3(...point.executedV)).normalize();
  const t = new Vector3().crossVectors(n,r);
  return r.multiplyScalar(force[0]).addScaledVector(t,force[1]).addScaledVector(n,force[2]).normalize().toArray();
}

function nearest(points: ReplaySample[], time: number) {
  return points.reduce((best,p,i) => Math.abs(p.t-time)<Math.abs(points[best].t-time) ? i : best, 0);
}

function Scene({run,locale}:{run:ReplayRun;locale:Locale}) {
  const zh = locale === "zh";
  const [view,setView] = useState<View>("encounter");
  const [time,setTime] = useState(run.tca);
  const [playing,setPlaying] = useState(false);
  const close = view === "encounter";
  const earth = view === "earth";
  const samples = useMemo(()=>close ? run.samples.filter(p=>Math.abs(p.t-run.tca)<=1.000001) : run.samples,[close,run]);
  const i = nearest(samples,time);
  const p = samples[i];
  const last = samples.length-1;
  const burn = run.burns.find(b=>p.t>=b.start && p.t<b.end);
  const direction = burn && thrustDirection(p,burn.rtn);
  const plan = run.plans?.filter(event=>event.t<=p.t).at(-1);
  function seek(t:number, mode:View=view) {
    setPlaying(false);
    setView(mode);
    setTime(t);
  }
  useEffect(()=>{
    if (!playing || i===last) return;
    const timer = setTimeout(()=>setTime(samples[i+1].t),close ? 70 : 45);
    return ()=>clearTimeout(timer);
  },[playing,samples,i,last,close]);
  const active = playing && i<last;
  function position(point:ReplaySample,key:"baseline"|"executed"|"threat"):XYZ {
    return earth ? point[key] : delta(point[key],close ? point.threat : point.baseline);
  }
  const styles = {
    baseline:{color:"#72bfff",label:zh?"无推力基线":"Unpowered"},
    executed:{color:"#55e3b4",label:zh?"执行回放":"Executed replay"},
    threat:{color:"#ff8383",label:zh?"次目标":"Secondary"}
  };
  const tracks = (["baseline","executed","threat"] as const).filter(key=>key!=="threat" || view!=="offset");
  const modes = {earth:zh?"地心全轨":"Earth",encounter:zh?"最近接 ±1 s":"TCA ±1 s",offset:zh?"机动偏移":"Displacement"};
  return <>
    <div className="lab-controls">
      {(Object.keys(modes) as View[]).map(mode=><button key={mode} aria-pressed={view===mode}
        onClick={()=>seek(mode==="encounter"?run.tca:p.t,mode)}>{modes[mode]}</button>)}
      <small>{run.primary} / {run.secondary} · GCRS-like · km</small>
    </div>
    <div className="lab-metrics">
      <div><small>{zh?"无推力最近距离":"Unpowered minimum"}</small><strong>{run.baselineMinimumM?.toFixed(3) ?? "—"} m</strong></div>
      <div><small>{zh?"回放最近距离":"Replay minimum"}</small><strong>{run.minimumM.toFixed(3)} m</strong></div>
      <div><small>{zh?"全窗最大 Pc":"Peak Pc"}</small><strong>{run.maxPc?.toExponential(6) ?? "—"}</strong></div>
      <div><small>{zh?"当前星间距离":"Current separation"}</small><strong>{(Math.hypot(...delta(p.executed,p.threat))*1000).toFixed(3)} m</strong></div>
    </div>
    <OrbitPlot key={view} locale={locale} axes={["X","Y","Z"]} unit="km" globeRadius={earth?6371:undefined}
      lines={tracks.map(key=>({...styles[key],dashed:key==="baseline",points:samples.map(row=>position(row,key))}))}
      markers={tracks.map(key=>({...styles[key],point:position(p,key)}))}
      arrow={direction ? {origin:position(p,"executed"),direction}:undefined}/>
    <div className="lab-controls">
      <button onClick={()=>{if (i===last || (close && time===run.tca && !active)) setTime(samples[0].t);setPlaying(!active);}}>{active?(zh?"暂停":"Pause"):(zh?"播放":"Play")}</button>
      <input type="range" min={0} max={last} value={i} aria-label={zh?"轨迹样点":"Trajectory sample"} onChange={e=>seek(samples[Number(e.target.value)].t)}/>
      <output>+{p.t.toFixed(3)} s · TCA {p.t>=run.tca?"+":""}{(p.t-run.tca).toFixed(3)} s</output>
    </div>
    <div className="lab-controls">
      <button onClick={()=>seek(samples[0].t)}>{zh?"从头看":"Start"}</button>
      {run.burns.map((b,j)=><span key={j}>
        <button onClick={()=>seek(b.start,"offset")}>{zh?"点火":"Ignite"} {j+1}</button>{" "}
        <button onClick={()=>seek(b.end,"offset")}>{zh?"停机":"Cutoff"} {j+1}</button>
      </span>)}
      {run.plans?.map(event=><button key={event.t} aria-pressed={plan===event} onClick={()=>seek(event.t,"offset")}>{zh?"计划":"Plan"} #{event.plan}</button>)}
      <button onClick={()=>seek(run.tca,"encounter")}>TCA</button>
    </div>
    <div className="lab-controls">
      <strong>{burn?(zh?"推力开启":"Thrust on"):(zh?"滑行":"Coasting")}</strong>
      <span>RTN · {burn ? burn.rtn.map(v=>v.toFixed(6)).join(" / ") : "0 / 0 / 0"} N</span>
      <span>{zh?"相对基线偏移":"Offset"} · {(1000*Math.hypot(...delta(p.executed,p.baseline))).toFixed(3)} m</span>
    </div>
    <p>{earth ? (zh?"地球为透明参考球，轨迹可能重合。":"Transparent Earth. Tracks may overlap.") :
      close ? (zh?"以次目标为原点，展示回放最近接前后 1 秒。":"Secondary-centred view within one second of replay TCA.") :
      (zh?"以无推力主星为原点，显示机动产生的位置偏移。":"Positions relative to the unpowered primary.")}
      {zh?" 各视图保持惯性轴方向。黄色箭头表示推力方向。逐样点播放，采样间隔不等。各方案最近距离取各自全窗最小值。":" Inertial axes. Amber arrow shows thrust direction. Playback steps through irregular samples. Minima are evaluated separately."}</p>
  </>;
}

type ReplayProps = {
  locale:Locale;
  initial?:Tracks;
  profile:string;
  side:"before"|"after";
  onProfile:(name:string)=>void;
  onSide:(side:"before"|"after")=>void;
  visible:boolean;
  compare:boolean;
};

export function MpcReplay({locale,initial,profile,side,onProfile,onSide,visible,compare}:ReplayProps) {
  const zh = locale==="zh";
  const [data,setData] = useState<Tracks | undefined>(initial ?? sampleTracks);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const name = data && (Object.hasOwn(data,profile) ? profile : data.check_180 ? "check_180" : Object.keys(data)[0]);
  if (!visible) return null;
  return <div className="lab-view">
    {!initial && <label>{zh?"导入独立回放":"Load replay"} · replay.json
      <input type="file" accept=".json" disabled={busy} onChange={async e=>{
        const file=e.target.files?.[0];
        e.target.value="";
        if (!file) return;
        setBusy(true);setError("");setData(undefined);onProfile("");
        try {
          if (file.size>REPLAY_FILE_LIMIT) throw new Error("32 MiB");
          setData(parseReplay(await file.text()));
        } catch (err) {setError(err instanceof Error ? err.message : "JSON");}
        finally {setBusy(false);}
      }}/>
    </label>}
    {error && <p role="alert" className="lab-error">{zh?"无法读取轨迹":"Invalid replay"} · {error}</p>}
    {data===sampleTracks && <p className="mpc-demo">{zh?"合成示例 · 仅演示操作。四条曲线为人为设置，不能用于评价算法。导入 replay.json 可查看自己的实验。":"Synthetic illustration only. Hand-set curves cannot establish algorithm performance. Import replay.json for your own runs."}</p>}
    {data && compare && <ApfComparison data={data} locale={locale}/>}
    {data && name && !compare && <>
      <div className="lab-controls">
        <select aria-label={zh?"回放工况":"Replay profile"} value={name} onChange={e=>onProfile(e.target.value)}>
          {Object.keys(data).map(key=><option key={key}>{key}</option>)}
        </select>
        {(["before","after"] as const).map(k=><button key={k} aria-pressed={side===k} onClick={()=>onSide(k)}>
          {k==="before"?(zh?"修复前":"Before"):(zh?"修复后":"After")}</button>)}
      </div>
      <Scene key={side+name} run={data[name][side]} locale={locale}/>
    </>}
    {data!==sampleTracks && <p>{zh?"独立动力学回放 · 从初态和限时执行指令重建，非实测轨道。":"Independent simulation from initial states and duration-limited commands. No tracking observations."}</p>}
  </div>;
}
