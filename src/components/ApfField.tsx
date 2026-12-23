"use client";

import { useState } from "react";
import type { Locale } from "@/lib/i18n";

// Mirrors apf_evaluate_event_repulsion for a single encounter.
function repulsion(ratio: number) {
  return 0.5 * Math.max(0, (1 - ratio) * (1 + ratio)) ** 2;
}

const contours = [0.02, 0.1, 0.2, 0.3, 0.4];
const radius = 156;

export function ApfField({locale}: {locale: Locale}) {
  const zh = locale === "zh";
  const [limit, setLimit] = useState(5);
  const [distance, setDistance] = useState(3);
  const [ratio, setRatio] = useState(1);
  const [angle, setAngle] = useState(34);
  const rad = angle * Math.PI / 180;
  const yScale = Math.sin(rad);
  const height = 300 * Math.cos(rad);
  const d = distance / limit;
  const value = repulsion(d);
  const scale = radius / Math.max(1, d / 1.25);
  const y = (r: number) => -height * repulsion(r);
  const label = zh ? "距离排斥势与等势线" : "Distance potential and contours";
  return <div className="lab-view">
    <div className="lab-controls">
      <strong>{label}</strong>
      <button onClick={()=>setAngle(34)} aria-pressed={angle===34}>{zh?"立体":"Surface"}</button>
      <button onClick={()=>setAngle(90)} aria-pressed={angle===90}>{zh?"俯视":"Top"}</button>
      <label>{zh?"仰角":"Elevation"} {angle}°
        <input type="range" min="12" max="90" value={angle} onChange={e=>setAngle(+e.target.value)}/>
      </label>
    </div>
    <div className="orbit-plot">
      <svg viewBox="-252 -180 504 370" role="img" aria-label={label}
        style={{cursor:"auto",touchAction:"auto"}}>
        <g stroke="#345069" strokeWidth=".65" transform={`scale(1 ${yScale})`}>
          {Array.from({length:17},(_,i)=>(i-8)*21).map(v=><g key={v}>
            <line x1="-180" x2="180" y1={v} y2={v}/>
            <line y1="-168" y2="168" x1={v} x2={v}/>
          </g>)}
        </g>
        {/* Orthographic projection of nested horizontal slices of the radial field. */}
        {Array.from({length:121},(_,i)=>{
          const r=1-i/121;
          const fraction=2*repulsion(r);
          return <ellipse key={i} rx={r*scale} ry={r*scale*yScale} cy={y(r)}
            fill={`hsl(${192-160*fraction} 75% ${24+35*fraction}%)`}/>;
        })}
        <path d={`M${-scale} 0 a${scale} ${scale*yScale} 0 0 0 ${2*scale} 0`}
          fill="none" stroke="#71eaff" strokeDasharray="5 4"/>
        {angle===90 && <ellipse rx={scale} ry={scale} fill="none" stroke="#71eaff" strokeDasharray="5 4"/>}
        {contours.map(level=>{
          const r=Math.sqrt(1-Math.sqrt(2*level));
          const bottom=y(r)+scale*r*yScale;
          const labelY=bottom+(0.21-level)*190;
          return <g key={level}>
            <path d={`M${-r*scale} ${y(r)} a${r*scale} ${r*scale*yScale} 0 0 0 ${2*r*scale} 0`}
              fill="none" stroke="#fff" opacity=".65"/>
            {angle===90 && <ellipse rx={r*scale} ry={r*scale} fill="none" stroke="#fff" opacity=".5"/>}
            <path d={`M0 ${bottom} L-185 ${labelY}`} stroke="#daeafe" opacity=".42"/>
            <text x="-190" y={labelY+4} fill="#d3e5ff" textAnchor="end">{level.toFixed(2)}</text>
          </g>;
        })}
        <line x1={scale*d} y1="0" x2={scale*d} y2={-height*value} stroke="#fff" strokeDasharray="3 3"/>
        <circle cx={scale*d} cy={-height*value} r="5" fill="white" stroke="#172334" strokeWidth="2"/>
        <text x={scale*d} y={-height*value-11} textAnchor="middle" fill="white">d</text>
        <text x="0" y={scale*yScale+21} textAnchor="middle" fill="#71eaff">dₛ = {limit.toFixed(1)} km</text>
      </svg>
    </div>
    <div className="lab-metrics">
      <div><small>{zh?"距离门限":"Distance threshold"} dₛ</small><strong>{limit.toFixed(1)} km</strong>
        <input aria-label="dₛ (km)" type="range" min="1" max="10" step=".1" value={limit} onChange={e=>setLimit(+e.target.value)}/></div>
      <div><small>{zh?"最近距离":"Miss distance"} d</small><strong>{distance.toFixed(1)} km</strong>
        <input aria-label="d (km)" type="range" min="0" max="12" step=".1" value={distance} onChange={e=>setDistance(+e.target.value)}/></div>
      <div><small>{zh?"概率比":"Probability ratio"} Pc / Pref</small><strong>{ratio.toFixed(2)}</strong>
        <input aria-label="Pc / Pref" type="range" min="0" max="10" step=".01" value={ratio} onChange={e=>setRatio(+e.target.value)}/></div>
    </div>
    <div className="lab-metrics">
      <div><small>Ψd = ½ max(0, 1 − (d/dₛ)²)²</small><strong>{value.toFixed(6)}</strong></div>
      <div><small>Ψp = ln(1 + Pc / Pref)</small><strong>{Math.log1p(ratio).toFixed(6)}</strong></div>
    </div>
    <p>{zh
      ? "示意参数 · 相遇平面上距原点 d 处的高度和颜色表示无量纲距离势。青色虚线为距离门限，线外距离势为零。概率比单独输入，不能仅由距离推算碰撞概率。此图不表示实际推力或安全判定。"
      : "Illustrative inputs. Height and colour show dimensionless distance potential at radius d on the encounter plane. Beyond the dashed cyan threshold the distance term is zero. The probability ratio is independent. Range alone cannot determine Pc. This plot does not show thrust or certify safety."}</p>
  </div>;
}
