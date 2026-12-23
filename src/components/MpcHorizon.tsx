"use client";

import { useEffect, useState } from "react";
import type { Locale } from "@/lib/i18n";
import { demoPredictions, MAX_PREDICTION_BYTES, parsePredictions, type Predictions, type HorizonSample } from "@/lib/mpc-horizon";
import { OrbitPlot, type XYZ } from "./OrbitPlot";

function subtract(a:XYZ,b:XYZ):XYZ {
  return [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
}

function Player({data,zh}:{data:Predictions;zh:boolean}) {
  const [step,setStep]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [close,setClose]=useState(false);
  const [sample,setSample]=useState<number|null>(null);
  const plan=data.plans[step];
  const last=data.plans.length-1;
  const active=playing && step<last;
  useEffect(()=>{
    if (!active) return;
    const id=setTimeout(()=>{setStep(step+1);setSample(null);},1800);
    return ()=>clearTimeout(id);
  },[active,step]);
  function seek(i:number) {
    setPlaying(false);
    setStep(i);
    setSample(null);
  }
  const focus=plan.samples.reduce((best,row,i)=>Math.abs(row.t-plan.tca)<Math.abs(plan.samples[best].t-plan.tca)?i:best,0);
  const nearby=plan.samples.filter(row=>Math.abs(row.t-plan.tca)<=1.00001);
  const rows=close ? (nearby.length>=3 ? nearby : plan.samples.slice(Math.max(0,focus-2),focus+3)) : plan.samples;
  const index=sample ?? rows.indexOf(plan.samples[focus]);
  const point=rows[index];
  const burn=plan.burns.find(b=>b.start<=point.t && point.t<b.end);
  const relative=(row:HorizonSample,key:"baseline"|"primary"|"threat")=>subtract(row[key],close?row.threat:row.baseline);
  const keys:("baseline"|"primary"|"threat")[]=close?["baseline","primary","threat"]:["baseline","primary"];
  const styles={
    primary:{label:zh?"本轮预测":"Current forecast",color:"#65e3c2"},
    baseline:{label:zh?"本轮无机动基线":"Unpowered baseline",color:"#7dbaff"},
    threat:{label:zh?"次目标":"Secondary",color:"#ff8888"}
  };
  const stride=Math.ceil(rows.length/1200);
  const path=rows.filter((_,i)=>i%stride===0 || i===rows.length-1);
  return <>
    <div className="lab-controls">
      <strong>{data.primary} / {data.secondary}</strong>
      <span>GCRS-like · {zh?"求解":"Solve"} #{plan.call} · {zh?"规划历元":"Plan epoch"} +{plan.t.toFixed(2)} s</span>
      <span>{plan.accepted?(zh?"求解器接受":"Accepted"):(zh?"未接受":"Rejected")}</span>
    </div>
    <div className="lab-controls">
      <button disabled={!last} onClick={()=>{if(step===last) seek(0);setPlaying(!active);}}>
        {active?(zh?"暂停":"Pause"):(zh?"滚动播放":"Play solves")}</button>
      <button disabled={!step} onClick={()=>seek(step-1)}>{zh?"上一轮":"Previous"}</button>
      <input type="range" min={0} max={last} value={step} aria-label={zh?"求解轮次":"Solve index"} onChange={e=>seek(+e.target.value)}/>
      <output>{step+1} / {last+1}</output>
      <button disabled={step===last} onClick={()=>seek(step+1)}>{zh?"下一轮":"Next"}</button>
    </div>
    <div className="lab-metrics">
      <div><small>{zh?"计划最近距离":"Plan minimum"}</small><strong>{plan.minimumM.toFixed(3)} m</strong></div>
      <div><small>{zh?"计划最大 Pc":"Plan peak Pc"}</small><strong>{plan.maxPc?.toExponential(5) ?? "—"}</strong></div>
      <div><small>{zh?"距预计最近接":"Time to TCA"}</small><strong>{(plan.tca-plan.t).toFixed(2)} s</strong></div>
      <div><small>{zh?"计划点火时长":"Planned burn"}</small><strong>{plan.burns.reduce((s,b)=>s+b.end-b.start,0).toFixed(2)} s</strong></div>
    </div>
    <div className="lab-controls">
      {([false,true] as const).map(mode=><button key={String(mode)} aria-pressed={close===mode}
        onClick={()=>{setClose(mode);setSample(null);}}>{mode?(zh?"最近接局部":"Near TCA"):(zh?"全窗机动偏移":"Full-window displacement")}</button>)}
      <small>+{rows[0].t.toFixed(2)} … +{rows.at(-1)!.t.toFixed(2)} s</small>
    </div>
    <OrbitPlot locale={zh?"zh":"en"} axes={["X","Y","Z"]} unit="km"
      lines={keys.map(k=>({...styles[k],dashed:k==="baseline",points:path.map(row=>relative(row,k))}))}
      markers={keys.map(k=>({...styles[k],point:relative(point,k)}))}/>
    <div className="lab-controls">
      <span>{zh?"本轮采样":"Sample"} +{point.t.toFixed(3)} s</span>
      <input type="range" min={0} max={rows.length-1} value={index} aria-label={zh?"未来采样点":"Future sample"}
        onChange={e=>{setPlaying(false);setSample(+e.target.value);}}/>
      <button onClick={()=>setSample(null)}>{zh?"最接近 TCA 的样点":"Nearest TCA sample"}</button>
    </div>
    <div className="lab-controls">
      <strong>{zh?"样点星间距":"Sample range"} {(1000*Math.hypot(...subtract(point.primary,point.threat))).toFixed(3)} m</strong>
      <span>RTN · {burn?burn.rtn.map(n=>n.toFixed(5)).join(" / "):"0 / 0 / 0"} N</span>
    </div>
    {plan.burns.length>0 && <details><summary>{zh?"计划推力段":"Scheduled thrust"} · {plan.burns.length}</summary>
      {plan.burns.map((b,i)=><p key={i}>+{b.start.toFixed(3)} → +{b.end.toFixed(3)} s · RTN {b.rtn.map(v=>v.toFixed(6)).join(" / ")} N</p>)}
    </details>}
    <p>{zh?"上方按求解轮次播放，下方查看该轮的未来样点。全窗以本轮无机动主星为原点，局部以次目标为原点。各轮从更新后的状态重新预测，计划可能被下一轮替换。图中时间相对仿真起点，离散样点距离可能与求解器最小值不同。":
      "Play successive solves above and inspect future samples below. Full-window coordinates follow the unpowered primary, close-up coordinates follow the secondary. Plans can be superseded. Times are relative to simulation start. Sampled distances may differ from the solver minimum."}</p>
  </>;
}

export function MpcHorizon({locale,visible,initial}:{locale:Locale;visible:boolean;initial?:Predictions}) {
  const zh=locale==="zh";
  const [loaded,setLoaded]=useState<{name:string;data:Predictions}|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  if(!visible) return null;
  const data=loaded?.data ?? initial ?? demoPredictions;
  return <div className="lab-view">
    <div className="lab-import"><label>{zh?"导入规划序列":"Import plans"} · predictions.json
      <input type="file" accept=".json" disabled={busy} onChange={async e=>{
        const file=e.target.files?.[0];
        e.target.value="";
        if (!file) return;
        setBusy(true);setError("");
        try {
          if(file.size>MAX_PREDICTION_BYTES) throw new Error("32 MiB");
          setLoaded({name:file.name,data:parsePredictions(await file.text())});
        } catch(err) {setError(err instanceof Error?err.message:"JSON");}
        finally {setBusy(false);}
      }}/>
    </label>
    {loaded && <button onClick={()=>{setLoaded(null);setError("");}}>{zh?"还原":"Reset data"}</button>}</div>
    {error && <p role="alert" className="lab-error">{zh?"导入失败，仍显示原数据":"Import failed, previous data retained"} · {error}</p>}
    {data===demoPredictions ? <p className="mpc-demo">{zh?"合成几何示例 · 仅演示滚动操作，未进行动力学求解。":"Synthetic geometry for interaction only. No dynamics solver used."}</p> :
      <small>{loaded?.name ?? "predictions.json"} · {zh?"求解计划，非执行回放":"Proposed plans, not executed trajectories"}</small>}
    {!busy && <Player key={loaded?.name??"initial"} data={data} zh={zh}/>}
  </div>;
}
