"use client";

import { useId, useMemo, useState } from "react";
import { diskProbability, peakProbability, type Plane } from "@/lib/b-plane";
import type { Locale } from "@/lib/i18n";

const start: Plane = {miss:100,radius:12,major:65,aspect:2,angle:30};
const controls = [
  ["miss","最近距离","Miss distance",0,300,1," m"],
  ["radius","组合硬体半径","Combined HBR",1,30,1," m"],
  ["major","长轴标准差","Major σ",20,180,1," m"],
  ["aspect","长短轴比","Aspect ratio",1,3,.05,""],
  ["angle","长轴夹角","Major-axis angle",0,90,1,"°"]
] as const;

export function BPlane({locale}:{locale:Locale}) {
  const zh = locale==="zh";
  const [params,setParams] = useState(start);
  const [worst,setWorst] = useState(false);
  const id = useId();
  const pc = useMemo(()=>diskProbability(params),[params]);
  const peak = useMemo(()=>peakProbability(params),[params]);
  const {miss,radius,aspect} = params;
  const showPeak = worst && peak.major>0;
  const major = showPeak ? peak.major : params.major;
  const minor = major/aspect;
  const angle = showPeak ? 0 : params.angle;
  const scale = Math.min(148/(3*major), 530/(miss+radius+3*major), 246/(3*major));
  const cx = 300-Math.max(0,miss+radius-3*major)*scale/2;
  const body = cx+miss*scale;
  const bar = 10**Math.floor(Math.log10(120/scale));
  const title = zh?"B 平面 · 二维高斯碰撞概率":"B plane · Gaussian collision probability";
  const probability = (value:number) => value===0 ? "< 1e−300" : value.toExponential(6);
  return <div className="lab-view">
    <div className="lab-controls">
      <strong>{title}</strong>
      <button aria-pressed={!showPeak} onClick={()=>setWorst(false)}>{zh?"名义":"Nominal"}</button>
      <button aria-pressed={showPeak} disabled={!peak.major} onClick={()=>setWorst(true)}>Pc_max</button>
      <button onClick={()=>{setParams(start);setWorst(false);}}>{zh?"复位":"Reset"}</button>
    </div>
    <div className="lab-metrics">
      <div><small>{zh?"名义 Pc":"Nominal Pc"}</small><strong>{probability(pc)}</strong></div>
      <div><small>Pc_max</small><strong>{probability(peak.pc)}</strong></div>
      <div><small>{zh?"峰值对应长轴 σ":"Peak major σ"}</small><strong>{peak.major ? peak.major.toFixed(3)+" m" : "→ 0 m"}</strong></div>
      <div><small>{zh?"图中长轴 / 短轴 σ":"Displayed σ · major / minor"}</small><strong>{major.toFixed(1)} / {minor.toFixed(1)} m</strong></div>
    </div>
    <div className="orbit-plot">
      <svg viewBox="0 0 600 350" role="img" aria-label={title} style={{cursor:"default",touchAction:"auto"}}>
        <defs>
          <radialGradient id={id}>
            {Array.from({length:31},(_,i)=><stop key={i} offset={i/30} stopColor="#42dbca" stopOpacity={.9*Math.exp(-i*i/200)}/>)}
          </radialGradient>
        </defs>
        <g transform={`translate(${cx} 165)`}>
          <path d={`M${24-cx} 0H${576-cx} M0 -150V150`} stroke="#647b94" strokeDasharray="4 4"/>
          <g transform={`rotate(${-angle})`}>
            <ellipse rx={3*major*scale} ry={3*minor*scale} fill={`url(#${id})`}/>
            {[1,2,3].map(n=><ellipse key={n} rx={n*major*scale} ry={n*minor*scale}
              stroke="#69f7dc" strokeOpacity={1-n*.16} strokeDasharray={n===1?undefined:"4 3"} fill="none"/>)}
            <path d={`M${-3*major*scale} 0H${3*major*scale}`} stroke="#8efaea" opacity=".6"/>
          </g>
          <line x2={miss*scale} stroke="#fff" strokeWidth="1.8"/>
          <circle r="3" fill="#fff"/>
        </g>
        <circle cx={body} cy="165" r={radius*scale} fill="#ff7d5b" fillOpacity=".46" stroke="#ffab79" strokeWidth="2"/>
        <path d={`M${body} 165v-55h${body>490?-26:26}`} stroke="#ffab79" fill="none"/>
        <text x={body+(body>490?-28:28)} textAnchor={body>490?"end":"start"} y="114" fill="#ffd4ae">R {radius} m</text>
        <path d={`M24 330v5h${bar*scale}v-5`} stroke="#e6eef9" fill="none"/>
        <text x={30+bar*scale} y="339" fill="#e6eef9">{bar} m</text>
        <text x="576" y="339" textAnchor="end" fill="#e6eef9">d = {miss} m</text>
      </svg>
      <div className="plot-legend">
        <span><i style={{background:"#42dbca"}}/>{zh?"相对密度 · 1σ / 2σ / 3σ":"Relative density · 1σ / 2σ / 3σ"}</span>
        <span><i style={{background:"#ffab79"}}/>{zh?"硬体圆内积分":"Integrated disk"}</span>
        <span>{showPeak?"Pc_max":"Pc"} · {probability(showPeak?peak.pc:pc)}</span>
      </div>
    </div>
    <div className="lab-metrics">
      {controls.map(([key,cn,en,min,max,step,unit])=><div key={key}>
        <label>{zh?cn:en}<strong>{params[key]}{unit}</strong>
          <input type="range" aria-label={zh?cn:en} min={min} max={max} step={step} value={params[key]}
            onChange={e=>{setParams({...params,[key]:Number(e.target.value)});setWorst(false);}}/>
        </label>
      </div>)}
    </div>
    <p>{zh
      ?"交互示例 · 短时直线交会，合并位置误差在垂直于相对速度的平面上服从二维高斯分布。白线连接误差均值和硬体圆心。Pc 对整个橙色圆盘积分，图中仅画到 3σ。"
      :"Illustration for a short linear encounter. Combined position error is Gaussian in the plane normal to relative velocity. The white segment joins the mean to the disk centre. Pc integrates the whole disk, including tails beyond the displayed 3σ."}</p>
    <p>{zh
      ?"Pc_max 固定输入的投影轴比，将长轴对准偏差方向并搜索标准差。相交或相切时取 σ 趋零的极限 1 或 ½。这里手动指定投影参数，不从轨道反推协方差。"
      :"Pc_max fixes the projected aspect ratio, aligns the major axis with the miss vector and optimizes scale. Inside or at contact, the limit as σ tends to zero is 1 or ½. Projected parameters are manual inputs."}</p>
  </div>;
}
