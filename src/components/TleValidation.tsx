"use client";

import { useState } from "react";
import type { Locale } from "@/lib/i18n";
import { coverage, parseTleValidation, syntheticTle, type TleSeries } from "@/lib/tle-validation";
import { OrbitPlot, type XYZ } from "./OrbitPlot";

const axes = ["R","T","N"] as const;
const colors = ["#62deb7","#ffbb61","#91bafa"];

function LeadChart({series,index,zh}:{series:TleSeries;index:number;zh:boolean}) {
  const {points}=series;
  const raw=points[0].h!==undefined;
  const maxH=points.at(-1)?.h || 1;
  const x=(i:number)=>70+650*(raw?points[i].h!/maxH:(i+.5)/points.length);
  const normalized=points.map(p=>p.error?.map((v,i)=>v/p.sigma![i]));
  const bound=normalized.reduce((m,row)=>Math.max(m,...(row??[]).map(Math.abs)),3.5);
  const y=(v:number)=>raw?114-95*v/bound:207-180*v/bound;
  const label=raw?(zh?"误差 / σ":"Error / σ"):"RMSE / RMS(σ)";
  return <div className="mpc-chart">
    <div className="lab-controls"><strong>{label}</strong>
      {axes.map((a,i)=><span key={a} style={{color:colors[i]}}>{a}</span>)}
      <small>{zh?"横轴为预报时长":"Forecast age"}</small>
    </div>
    <svg viewBox="0 0 800 250" role="img" aria-label={label}>
      {(raw?[-3,-1,0,1,3]:[0,1,2,3]).map(n=><g key={n}>
        <line x1="60" x2="740" y1={y(n)} y2={y(n)} stroke={Math.abs(n)===3 && raw?"#f98f92":"#486174"} strokeDasharray="4 4"/>
        <text x="46" y={y(n)+5} textAnchor="end" fill="#d1def1">{n}</text>
      </g>)}
      <line x1={x(index)} x2={x(index)} y1="10" y2="210" stroke="#fff" opacity=".5"/>
      {points.map((p,i)=><g key={i}>
        {normalized[i]?.map((v,k)=>raw ?
          <circle key={k} cx={x(i)} cy={y(v)} r={i===index?5:2.6} fill={colors[k]}/> :
          <rect key={k} x={x(i)+(k-1)*15-6} y={y(v)} width="12" height={y(0)-y(v)} fill={colors[k]}/>)}
        {(!raw || i===0 || i===points.length-1) && <text x={x(i)} y="234" textAnchor="middle" fill="#c1cedc">{p.label}</text>}
      </g>)}
    </svg>
  </div>;
}

function read(initialText?:string) {
  if (initialText===undefined) return {rows:syntheticTle(),source:"",error:""};
  try { return {rows:parseTleValidation([initialText]),source:"JSON",error:""}; }
  catch {return {rows:[],source:"",error:"JSON"};}
}

export function TleValidation({locale,initialText,visible=true}:{locale:Locale;initialText?:string;visible?:boolean}) {
  const zh=locale==="zh";
  const [{rows,source,error},setData]=useState(()=>read(initialText));
  const [busy,setBusy]=useState(false);
  const [selected,setSelected]=useState(0);
  const [index,setIndex]=useState(0);
  if (!visible) return null;
  function choose(i:number) { setSelected(i);setIndex(0); }
  async function load(files:File[]) {
    if (!files.length) return;
    setBusy(true);
    choose(0);
    try {
      if (files.length>2 || files.some(file=>file.size>8*1024*1024)) throw new Error("8 MiB");
      const series=parseTleValidation(await Promise.all(files.map(file=>file.text())));
      setData({rows:series,source:files.map(file=>file.name).join(" + "),error:""});
    } catch(e) {setData({rows:[],source:"",error:e instanceof Error?e.message:"JSON / TSV"});}
    finally {setBusy(false);}
  }
  const current=rows[selected];
  const point=current?.points[index];
  const summary=current && coverage(current);
  const raw=point?.h!==undefined;
  const ellipsoid=point?.ellipsoid;
  return <div className="lab-view">
    <div className="lab-import">
      <label>{zh?"导入验证结果":"Load validation"} <input type="file" multiple accept=".json,.tsv" disabled={busy}
        onChange={e=>{void load(Array.from(e.target.files??[])); e.target.value="";}}/></label>
      <button disabled={busy} onClick={()=>{choose(0);setData(read());}}>{zh?"合成示例":"Synthetic demo"}</button>
      {initialText && <button disabled={busy} onClick={()=>{choose(0);setData(read(initialText));}}>{zh?"恢复原始数据":"Reset data"}</button>}
    </div>
    <p>{zh?"选择 7 天或 12 h 图表 JSON，或同时选择 results.tsv 和可选的 covariance_annex.tsv。单文件 ≤ 8 MiB。本机读取。":
      "Choose a 7-day or 12 h plot JSON, or results.tsv together with optional covariance_annex.tsv. Local only, ≤ 8 MiB each."}</p>
    {error && <p role="alert" className="lab-error">{zh?"无法解析":"Invalid file"} · {error}</p>}
    {current && !busy && <>
      <p className={source?"lab-note":"mpc-demo"}>{source || (zh?"合成示例 · 非实测结果":"Synthetic example · no measurements")}</p>
      <div className="lab-controls">
        <select aria-label={zh?"卫星与模型":"Satellite and model"} value={selected} onChange={e=>choose(+e.target.value)}>
          {rows.map((s,i)=><option key={i} value={i}>{s.satellite} · {s.model} {s.reference}</option>)}
        </select>
        <output>{point.label} · {point.status ?? ("3σ "+point.three+"/"+point.n)}</output>
      </div>
      <div className="lab-metrics">
        <div><small>{zh?"三轴联合 1σ":"Joint 1σ"}</small><strong>{summary.one}</strong></div>
        <div><small>{zh?"三轴联合 3σ":"Joint 3σ"}</small><strong>{summary.three}</strong></div>
        {raw && <div><small>{zh?"首个未通过或中断":"First non-pass"}</small>
          <strong>{summary.first ? summary.first.label+" · "+summary.first.status : "—"}</strong></div>}
      </div>
      {raw?<p>{zh?"覆盖按每轴 |误差| ≤ kσ 同时成立计数，排除 h=0 和不可评估点。缺真值、拟合不可用和技术错误均为中断。":
        "Joint coverage requires all |errors| ≤ kσ. Excludes h=0 and unavailable samples. Missing truth, unavailable fits and errors interrupt the sequence."} · {summary.missing}</p>:
        <p>{zh?"汇总文件仅含 3σ 计数和误差尺度，不还原逐点残差、1σ 计数或协方差椭球。":
          "Aggregates only. Individual residuals, 1σ counts and covariance ellipsoids are unavailable."}</p>}
      {current.points.length>1 && <>
        <LeadChart series={current} index={index} zh={zh}/>
        <div className="lab-controls">
          <input type="range" min="0" max={current.points.length-1} value={index} aria-label={zh?"预报时长":"Forecast age"} onChange={e=>setIndex(+e.target.value)}/>
          <strong>{point.label}</strong>
        </div>
      </>}
      <div className="lab-metrics">
        {axes.map((a,i)=><div key={a}>
          <small style={{color:colors[i]}}>{a} · {raw?(zh?"精轨 − SGP4":"Truth − SGP4"):"RMSE"}</small>
          <strong>{point.error ? point.error[i].toFixed(2)+" m" : "—"}</strong>
          <small>{raw?"σ":"RMS(σ)"} · {point.sigma ? point.sigma[i].toFixed(2)+" m" : "—"}</small>
        </div>)}
      </div>
      {ellipsoid && point.error && <OrbitPlot locale={locale} axes={["R","T","N"]} unit="m"
        extentHint={Math.hypot(...point.error)}
        markers={[{point:point.error,label:zh?"位置误差":"Position error",color:"#fff"}]}
        ellipsoids={[1,3].map(k=>({label:k+"σ",color:colors[k===1?0:1],center:[0,0,0],
          vectors:ellipsoid.axes.map(a=>a.direction.map(v=>v*a.sigma*k)) as [XYZ,XYZ,XYZ]}))}/>}
      <div className="lab-table-scroll"><table>
        <thead><tr><th>{zh?"卫星 / 模型":"Satellite / model"}</th><th>1σ</th><th>3σ</th></tr></thead>
        <tbody>{rows.map((s,i)=>{
          const c=coverage(s);
          return <tr key={i}><td><button aria-pressed={selected===i} onClick={()=>choose(i)}>{s.satellite} · {s.model} {s.reference}</button></td>
            <td>{c.one}</td><td>{c.three}</td></tr>;
        })}</tbody>
      </table></div>
      <p>{zh?"误差来自同历元精轨与参考 TLE 的 SGP4 预报之差。σ 反映 TLE 内部散布。三轴盒覆盖不同于椭球覆盖，采样点通过不能证明连续时间精度。":
        "Errors compare precision orbits with same-epoch SGP4 forecasts. σ reflects internal TLE scatter. Joint axis bounds differ from ellipsoid containment. Coverage applies only to samples."}</p>
    </>}
  </div>;
}
