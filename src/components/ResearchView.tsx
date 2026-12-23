"use client";

import { useEffect, useMemo, useState } from "react";
import type { Locale } from "@/lib/i18n";
import { parseMpcReport, type MpcReport } from "@/lib/mpc-report";
import { FeedbackComparison } from "./FeedbackComparison";
import { MpcReplay } from "./MpcReplay";
import { MpcForecast } from "./MpcForecast";
import { ApfField } from "./ApfField";
import { BPlane } from "./BPlane";
import { TleValidation } from "./TleValidation";
import { MpcHorizon } from "./MpcHorizon";
import { researchTabs, type ResearchTab } from "@/lib/research-route";
import { sampleReport } from "@/lib/research-demo";
import type { ReplayBatch } from "@/lib/mpc-replay";
import type { Predictions } from "@/lib/mpc-horizon";

export type ResearchBatch = {
  predictions?: Predictions;
  tleText?: string;
  replay?: ReplayBatch;
  name: string;
  profiles: string[];
  csv: { before: string; after: string };
  report: (side: "before" | "after", profile: string) => MpcReport;
};

function Timeline({ report, locale }: { report: MpcReport; locale: Locale }) {
  const zh = locale === "zh";
  const { ticks } = report;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = ticks.length - 1;
  const tick = ticks[index];
  const elapsed = (i: number) => ticks[i].time - ticks[0].time;
  const events = ticks.filter((point, i) => i && point.plan !== ticks[i - 1].plan);
  useEffect(() => {
    if (!playing || index === last) return;
    const timer = window.setTimeout(() => setIndex(index + 1), 75);
    return () => window.clearTimeout(timer);
  }, [playing, index, last]);
  function seek(i: number) {
    setPlaying(false);
    setIndex(i);
  }
  const active = playing && index < last;
  const x = (i: number) => 16 + 768 * elapsed(i) / (elapsed(last) || 1);
  const paths = useMemo(() => {
    const span = ticks[ticks.length - 1].time - ticks[0].time || 1;
    return (["fuel", "dv"] as const).map(key => {
      const max = ticks.reduce((v, t) => Math.max(v, t[key]), 0) || 1;
      // A tick records the latest feedback. Do not interpolate between updates.
      return ticks.map((point,i) => {
        const px = 16 + 768 * (point.time - ticks[0].time) / span;
        const py = (key === "fuel" ? 94 : 202) - 68 * point[key] / max;
        return i ? "H" + px + "V" + py : "M" + px + " " + py;
      }).join("");
    });
  }, [ticks]);
  return <>
    <div className="lab-controls">
      <strong>{report.primary} / {report.secondary}</strong>
      <span>{report.model} · {report.frame} · {ticks.length} ticks</span>
      <span>{zh ? "任务完成" : "Complete"} {Number(report.complete)} · {report.status} · {zh ? "失败事件" : "Failures"} {report.failures}</span>
    </div>
    <div className="lab-metrics">
      <div><small>{zh ? "报告最近距离" : "Reported minimum"}</small><strong>{report.distance.toFixed(6)} m</strong></div>
      <div><small>{zh ? "报告最大 Pc" : "Reported maximum Pc"}</small><strong>{report.pc.toExponential(6)}</strong></div>
      <div><small>{zh ? "累计点火" : "Burn time"}</small><strong>{report.burn.toFixed(3)} s</strong></div>
      <div><small>{zh ? "推进剂消耗" : "Propellant"}</small><strong>{(report.fuel * 1000).toFixed(5)} g</strong></div>
    </div>
    <MpcForecast report={report} index={index} locale={locale}/>
    <div className="mpc-chart">
      <svg viewBox="0 0 800 236" role="img" aria-label={zh ? "累计推进剂与速度增量随时间的变化" : "Cumulative propellant and delta-v by tick"}>
        {[0,1,2,3,4].map(i => <g key={i} stroke="#354251">
          <line x1={16+i*192} x2={16+i*192} y1="24" y2="205"/>
          <text x={16+i*192} y="227" textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} fill="#adbbcc" stroke="none">{(elapsed(last)*i/4).toFixed(0)} s</text>
        </g>)}
        {events.map(p => <line key={p.index} stroke="#73869c" strokeDasharray="3 4" x1={x(p.index)} x2={x(p.index)} y1="23" y2="205"/>)}
        {paths.map((d,i) => <g key={i} fill={i ? "#fbbf24" : "#57d7d1"}>
          <text x="16" y={i ? 125 : 17}>{i ? "Δv" : zh ? "推进剂" : "Propellant"} · {i ? tick.dv.toFixed(6)+" m/s" : (tick.fuel*1000).toFixed(6)+" g"}</text>
          <path d={d} fill="none" stroke={i ? "#fbbf24" : "#57d7d1"} strokeWidth="2.5"/>
        </g>)}
        <line x1={x(index)} x2={x(index)} y1="22" y2="206" stroke="#fff" strokeWidth="2"/>
      </svg>
      <input aria-label={zh ? "控制周期" : "Control tick"} type="range" min={0} max={last} value={index} onChange={e => seek(Number(e.target.value))}/>
    </div>
    <div className="lab-controls">
      <button onClick={() => { if (index === last) setIndex(0); setPlaying(!active); }}>{active ? (zh?"暂停":"Pause") : (zh?"播放":"Play")}</button>
      <output>#{index} · +{elapsed(index).toFixed(2)} s · {tick.state} / {tick.command} · {tick.status}</output>
    </div>
    <div className="lab-controls">
      <span>{zh ? "跳至计划" : "Jump to plan"}</span>
      {events.map(point => <button key={point.index} aria-pressed={point.plan === tick.plan} onClick={() => seek(point.index)}>#{point.plan} · +{elapsed(point.index).toFixed(1)} s</button>)}
    </div>
    <div className="lab-metrics">
      <div><small>{zh?"当时预测最近距离":"Predicted minimum"}</small><strong>{tick.prediction === null ? "—" : tick.prediction.toFixed(3)+" m"}</strong></div>
      <div><small>{zh?"方案复核最近距离":"Verified minimum"}</small><strong>{tick.verifiedDistance === null ? "—" : tick.verifiedDistance.toFixed(3)+" m"}</strong></div>
      <div><small>{zh?"方案复核最大 Pc":"Verified maximum Pc"}</small><strong>{tick.verifiedPc?.toExponential(6) ?? "—"}</strong></div>
      <div><small>{zh?"已知点火时长":"Known burn time"}</small><strong>{tick.burn.toFixed(3)} s</strong></div>
    </div>
    <p>{zh ? "横轴为首个控制周期起的秒数。虚线标记计划切换，每步播放一条反馈。预测与方案复核值不表示瞬时星间距离。最终报告与独立回放可能不同。" : "Seconds from the first tick. Dashed lines mark plan changes. Each step shows one feedback sample. Predicted and verified minima are forecasts. Independent replay may differ from the report."}</p>
  </>;
}

export function ResearchView({ locale, batch, initialTab }: {locale: Locale; batch?: ResearchBatch; initialTab?: ResearchTab}) {
  const zh = locale === "zh";
  const [tab,setTab] = useState<ResearchTab>(initialTab ?? (batch?.replay ? "replay" : batch ? "compare" : "field"));
  const [side,setSide] = useState<"before"|"after">("after");
  const [importProfile,setImportProfile] = useState("");
  const [profile,setProfile] = useState(batch?.profiles.includes("check_180") ? "check_180" : batch?.profiles[0] ?? "");
  const [local,setLocal] = useState<{name:string; text:string} | null>(null);
  const [busy,setBusy] = useState(false);
  const parsed = useMemo(() => {
    try {
      const report = local ? parseMpcReport(local.text) : batch?.report(side,profile);
      return report ? { report } : null;
    } catch (e) { return { error: e instanceof Error ? e.message : "TXT" }; }
  }, [profile,side,local,batch]);
  return <div className="lab-view">
    <nav className="research-tabs" aria-label={zh?"实验模块":"Experiments"}>
      {(Object.keys(researchTabs) as ResearchTab[]).map(key=>
        <button key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{researchTabs[key][zh?0:1]}</button>)}
    </nav>
    {batch && !["bplane","field","predictions","tle"].includes(tab) && <small>{batch.name}</small>}
    {tab==="bplane" && <BPlane locale={locale}/>}
    <TleValidation visible={tab==="tle"} locale={locale} initialText={batch?.tleText}/>
    <MpcHorizon locale={locale} visible={tab==="predictions"} initial={batch?.predictions}/>
    {tab==="field" && <ApfField locale={locale}/>}
    <MpcReplay locale={locale} initial={batch?.replay} visible={tab==="replay" || tab==="ablation"} compare={tab==="ablation"}
      profile={batch?.replay ? profile : importProfile} side={side} onSide={setSide}
      onProfile={batch?.replay ? name=>{setProfile(name);setLocal(null);} : setImportProfile}/>
    <div hidden={tab!=="compare"}><FeedbackComparison locale={locale} initial={batch?.csv}
      onInspect={batch ? name => {setProfile(name);setLocal(null);setTab("timeline");} : undefined}/></div>
    {tab==="timeline" && <>
      {batch && <div className="lab-controls">
        <select aria-label={zh?"报告工况":"Run profile"} value={profile} onChange={e=>{setLocal(null);setProfile(e.target.value);}}>
          {batch.profiles.map(name=><option key={name}>{name}</option>)}
        </select>
        {(["before","after"] as const).map(key=><button key={key} aria-pressed={!local && side===key} onClick={()=>{setLocal(null);setSide(key);}}>
          {key==="before" ? (zh?"修复前":"Before") : (zh?"修复后":"After")}</button>)}
      </div>}
      <div className="lab-import"><label>{zh?"导入 MPC 报告":"Import MPC report"} <input type="file" accept=".txt" disabled={busy} onChange={async e=>{
        const file=e.target.files?.[0];
        e.target.value="";
        if (!file) return;
        setBusy(true);
        setLocal(null);
        try {
          if (file.size > 8*1024*1024) throw new Error();
          setLocal({name:file.name,text:await file.text()});
        } catch { setLocal({name:file.name,text:""}); }
        finally { setBusy(false); }
      }}/></label><small>{local?.name ?? "mpc_run_report.txt"} · 8 MiB</small></div>
      {!busy && parsed?.report && <Timeline key={side+profile+(local?.name ?? "")} report={parsed.report} locale={locale}/>}
      {!busy && parsed?.error && <p role="alert" className="lab-error">{zh?"无法读取报告，请检查文件大小和字段":"Check file size and field"} · {parsed.error}</p>}
      {!parsed && !busy && <>
        <p className="mpc-demo">{zh?"合成示例 · 演示预测与计划更新。导入 mpc_run_report.txt 可查看真实记录，文件在本地读取。":"Synthetic forecast demo. Select a local mpc_run_report.txt for actual records."}</p>
        <Timeline report={sampleReport} locale={locale}/>
      </>}
    </>}
  </div>;
}
