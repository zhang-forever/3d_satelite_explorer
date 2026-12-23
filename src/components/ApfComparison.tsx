"use client";

import { useEffect, useMemo, useState } from "react";
import type { Locale } from "@/lib/i18n";
import type { ReplayBatch, ReplayRun } from "@/lib/mpc-replay";
import { OrbitPlot, type XYZ } from "./OrbitPlot";

const modes = ["none", "init", "cost", "both"] as const;
const colors = ["#73c8ff", "#5be7b6", "#ffc05a", "#d9a0ff"];

function offset(a: XYZ, b: XYZ): XYZ {
  return [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
}

function compare(runs: ReplayRun[], relative: boolean) {
  const first = runs[0];
  if (!runs.every(run => run.primary === first.primary && run.secondary === first.secondary &&
    run.epoch === first.epoch && run.samples.at(-1)?.t === first.samples.at(-1)?.t &&
    run.samples[0].executed.every((v,k) => v === first.samples[0].executed[k]) &&
    run.samples[0].threat.every((v,k) => v === first.samples[0].threat[k]))) return null;

  // TCA and burn boundaries differ across runs. Compare only simultaneous source samples.
  const tables = runs.map(run => new Map(run.samples.map(p => [p.t,p])));
  const times = first.samples.map(p=>p.t).filter(t=>tables.every(table=>table.has(t)));
  if (times.length < 2) return null;
  const lines = tables.map((table,i)=>({
    color:colors[i], label:"apf_" + modes[i], dashed:i===1 || i===3,
    points:times.map(t=>{
      const point=table.get(t)!;
      const ref=tables[0].get(t)!;
      return offset(point.executed,relative ? ref.executed : ref.baseline);
    })
  }));
  return {times,lines};
}

function Playback({runs,locale}:{runs:ReplayRun[];locale:Locale}) {
  const zh = locale === "zh";
  const [relative,setRelative] = useState(true);
  const [index,setIndex] = useState(0);
  const [playing,setPlaying] = useState(false);
  const plot = useMemo(()=>compare(runs,relative),[runs,relative]);
  const last = (plot?.times.length ?? 1)-1;
  const active = playing && index<last;
  useEffect(()=>{
    if (!active) return;
    const timer = window.setTimeout(()=>setIndex(index+1),50);
    return ()=>window.clearTimeout(timer);
  },[active,index]);
  if (!plot) return <p role="alert">{zh?"星对、历元、初始位置、时窗或共同采样点不匹配。":"Check pair, epoch, initial positions, window and shared samples."}</p>;
  const {times,lines} = plot;
  return <>
    <div className="lab-controls">
      <button aria-pressed={relative} onClick={()=>setRelative(true)}>{zh?"相对 apf_none":"Relative to apf_none"}</button>
      <button aria-pressed={!relative} onClick={()=>setRelative(false)}>{zh?"相对无推力基线":"Relative to unpowered"}</button>
    </div>
    <OrbitPlot locale={locale} axes={["X","Y","Z"]} unit="km" lines={lines}
      markers={lines.map(line=>({...line,point:line.points[index]}))}/>
    <div className="lab-controls">
      <button onClick={()=>{if(index===last) setIndex(0);setPlaying(!active);}}>
        {active?(zh?"暂停":"Pause"):(zh?"播放":"Play")}
      </button>
      <input type="range" aria-label={zh?"同步样点":"Shared sample"} min={0} max={last} value={index}
        onChange={event=>{setPlaying(false);setIndex(Number(event.target.value));}}/>
      <output>+{times[index].toFixed(3)} s</output>
    </div>
    <div className="lab-metrics">
      {runs.map((run,i)=><div key={modes[i]}>
        <strong style={{color:colors[i]}}>apf_{modes[i]}</strong>
        <small>{zh?"当前偏移":"Offset"} · {(1000*Math.hypot(...lines[i].points[index])).toFixed(3)} m</small>
        <small>{zh?"最近距离":"Minimum"} · {run.minimumM.toFixed(3)} m</small>
        <small>{zh?"最大 Pc":"Peak Pc"} · {run.maxPc?.toExponential(6) ?? "—"}</small>
        <small>{zh?"累计点火":"Burn"} · {run.burns.reduce((s,b)=>s+b.end-b.start,0).toFixed(3)} s</small>
        <small>TCA · +{run.tca.toFixed(6)} s</small>
      </div>)}
    </div>
    <p>{zh?"仅播放四组共有的采样时刻。GCRS-like 惯性轴，轨迹可能重合。apf_none 仍可执行机动。最近距离和最大 Pc 各自取自完整回放。":
      "Only shared sample times are shown. Tracks can overlap on the GCRS-like axes. apf_none can still maneuver. Minima and peak Pc use each full replay."}</p>
  </>;
}

export function ApfComparison({data,locale}:{data:ReplayBatch;locale:Locale}) {
  const zh = locale === "zh";
  const [selected,setSelected] = useState("");
  const [side,setSide] = useState<"before"|"after">("after");
  const pairs = Object.keys(data).filter(name=>name.endsWith("_apf_none"))
    .map(name=>name.slice(0,-9)).filter(pair=>modes.every(mode=>data[pair+"_apf_"+mode]));
  const pair = pairs.includes(selected) ? selected : pairs[0];
  const runs = useMemo(()=>pair ? modes.map(mode=>data[pair+"_apf_"+mode][side]) : [],[data,pair,side]);
  if (!pair) return <p>{zh?"请选择包含同一星对四组 APF 配置的回放文件。":"Load a replay with all four APF profiles for the same pair."}</p>;
  return <div className="lab-view">
    <div className="lab-controls">
      <select aria-label={zh?"对比星对":"Comparison pair"} value={pair} onChange={e=>setSelected(e.target.value)}>
        {pairs.map(name=><option key={name} value={name}>{name.replace("_"," / ")}</option>)}
      </select>
      <button aria-pressed={side==="before"} onClick={()=>setSide("before")}>{zh?"修复前":"Before"}</button>
      <button aria-pressed={side==="after"} onClick={()=>setSide("after")}>{zh?"修复后":"After"}</button>
    </div>
    <Playback key={pair+side} runs={runs} locale={locale}/>
  </div>;
}
