"use client";

import { useRef, useState } from "react";
import type { Locale } from "@/lib/i18n";

export type XYZ = [number, number, number];
type Style = { color: string; label: string };
type Ellipsoid = Style & { center: XYZ; vectors: [XYZ, XYZ, XYZ] };
type Props = {
  locale: Locale;
  axes: [string, string, string];
  unit: string;
  extentHint?: number;
  globeRadius?: number;
  arrow?: { origin: XYZ; direction: XYZ };
  lines?: (Style & { points: XYZ[]; dashed?: boolean })[];
  markers?: (Style & { point: XYZ })[];
  ellipsoids?: Ellipsoid[];
};

const initial = { yaw: -0.56, pitch: 0.43, zoom: 1 };
const basis: XYZ[] = [[1,0,0], [0,1,0], [0,0,1]];
const axisColors = ["#ffaf73", "#65d9cc", "#8fbaff"];
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

/** Orthographic projection. All axes use one physical scale, including the ellipsoid mesh. */
export function OrbitPlot({ locale, axes, unit, extentHint = 0, lines = [], markers = [], ellipsoids = [], globeRadius, arrow }: Props) {
  const zh = locale === "zh";
  const [view, setView] = useState(initial);
  const drag = useRef<{x: number; y: number; id: number} | null>(null);
  const legend = new Map([...lines, ...markers, ...ellipsoids].map(item => [item.label + item.color, item]));
  let extent = extentHint;
  for (const line of lines) {
    for (const point of line.points) extent = Math.max(extent, Math.hypot(...point));
  }
  for (const { center, vectors } of ellipsoids) {
    extent = Math.max(extent, Math.hypot(...center) + Math.max(...vectors.map(v => Math.hypot(...v))));
  }
  if (!extent) for (const {point} of markers) extent = Math.max(extent, Math.hypot(...point));
  const scale = 134 * view.zoom / (extent || 1);
  const c = Math.cos(view.yaw), s = Math.sin(view.yaw);
  const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  function project([x,y,z]: XYZ, k = scale): XYZ {
    const back = s*x + c*y;
    return [k*(c*x - s*y), -k*(sp*back + cp*z), k*(sp*z - cp*back)];
  }
  const path = (points: XYZ[]) => points.map(p => {
    const [x,y] = project(p);
    return x.toFixed(2) + "," + y.toFixed(2);
  }).join(" ");
  function shell({center, vectors, color, label}: Ellipsoid) {
    const [x,y] = project(center);
    const projected = vectors.map(v => project(v));
    // Each unit circle is mapped through two principal semiaxes.
    return <g key={label} transform={`translate(${x} ${y})`} stroke={color}>
      {projected.map(([a,b], index) => {
        const [d,e] = projected[(index + 1) % 3];
        const [f,g] = projected[(index + 2) % 3];
        return <g key={index}>
          <line x1={-a} y1={-b} x2={a} y2={b} strokeDasharray="4 4" opacity=".7" />
          {[-0.9,-0.7,-0.45,-0.23,0,0.23,0.45,0.7,0.9].map(h =>
            <circle key={h} r={Math.sqrt(1-h*h)} transform={`matrix(${d} ${e} ${f} ${g} ${a*h} ${b*h})`}
              vectorEffect="non-scaling-stroke" strokeOpacity={h ? 0.34 : 1}
              fill={color} fillOpacity={h ? 0.012 : 0.05} />
          )}
        </g>;
      })}
    </g>;
  }
  const zoom = (factor: number) => setView(v => ({...v, zoom: Math.min(256, Math.max(0.5, v.zoom * factor))}));
  const rotate = (dx: number, dy: number) => setView(v => ({
    ...v, yaw: v.yaw + dx, pitch: clamp(v.pitch + dy, Math.PI/2)
  }));
  const hint = zh ? "拖动或用方向键旋转" : "Drag or use arrow keys to rotate";
  return <div className="orbit-plot">
    <svg viewBox="-280 -170 560 340" role="img" aria-label={hint + " · " + axes.join(" / ")} tabIndex={0}
      onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {x:e.clientX,y:e.clientY,id:e.pointerId};
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onPointerMove={e => {
        const last = drag.current;
        if (!last || last.id !== e.pointerId) return;
        rotate((e.clientX-last.x)*0.012, (last.y-e.clientY)*0.012);
        last.x = e.clientX;
        last.y = e.clientY;
      }}
      onKeyDown={e => {
        if (!e.key.startsWith("Arrow")) return;
        e.preventDefault();
        rotate(e.key === "ArrowLeft" ? -0.1 : e.key === "ArrowRight" ? 0.1 : 0,
          e.key === "ArrowUp" ? 0.1 : e.key === "ArrowDown" ? -0.1 : 0);
      }}>
      {Array.from({length:11}, (_,i) => i-5).map(i => <g key={i} stroke="#78b2de" opacity=".14">
        {[0,1].map(j => {
          const [a,b] = project(j ? [i,-5,0] : [-5,i,0],27);
          const [x,y] = project(j ? [i,5,0] : [5,i,0],27);
          return <line key={j} x1={a} y1={b} x2={x} y2={y}/>;
        })}
      </g>)}
      {globeRadius && <g>
        <defs><radialGradient id="mpc-globe" cx=".3" cy=".25" r=".8">
          <stop stopColor="#29668c"/><stop offset="1" stopColor="#071525"/>
        </radialGradient></defs>
        <circle r={globeRadius*scale} fill="url(#mpc-globe)" stroke="#83d9ff" opacity=".8"/>
        {[-60,-30,0,30,60].map(deg => {
          const a = deg*Math.PI/180;
          const r = globeRadius*Math.cos(a);
          const h = globeRadius*Math.sin(a);
          return <g key={deg} fill="none" stroke="#c7eeff" opacity=".16">
            <polyline points={path(Array.from({length:97},(_,i)=>[r*Math.cos(i*Math.PI/48), r*Math.sin(i*Math.PI/48), h]))}/>
            <polyline points={path(Array.from({length:97},(_,i)=>[r*Math.cos(i*Math.PI/48), h*Math.cos(i*Math.PI/48), globeRadius*Math.sin(i*Math.PI/48)]))}/>
          </g>;
        })}
      </g>}
      {basis.map((v,i) => {
        const [x,y] = project(v,143);
        return <g key={i} fill={axisColors[i]}>
          <line x1={-x} y1={-y} x2="0" y2="0" stroke={axisColors[i]} strokeDasharray="3 5" opacity=".5"/>
          <line x2={x} y2={y} stroke={axisColors[i]} opacity=".8"/>
          {Math.hypot(x,y)>20 && <text x={x*1.1} y={y*1.1+5} textAnchor="middle">{axes[i]}</text>}
        </g>;
      })}
      {ellipsoids.map(shell)}
      {lines.map(({points,color,dashed,label},i) => <polyline key={i} points={path(points)}
        stroke={color} strokeWidth="2" strokeDasharray={dashed ? "6 5" : undefined} fill="none"><title>{label}</title></polyline>)}
      <circle r="2.5" fill="#fff"/>
      {markers.map(m => ({...m,p:project(m.point)})).sort((a,b)=>a.p[2]-b.p[2]).map(({p:[x,y],color,label},i)=>
        <g key={i} fill={color}><circle cx={x} cy={y} r="10" opacity=".2"/>
          <circle cx={x} cy={y} r="5" stroke="#fff"><title>{label}</title></circle></g>)}
      {arrow && (() => {
        const [x,y] = project(arrow.origin);
        const [dx,dy] = project(arrow.direction,42);
        return <g transform={`translate(${x} ${y}) rotate(${Math.atan2(dy,dx)*180/Math.PI})`} stroke="#ffbc47">
          <line x2={Math.hypot(dx,dy)} strokeWidth="2"/>
          <path transform={`translate(${Math.hypot(dx,dy)} 0)`} d="M0 0l-7 -4v8z" fill="#ffbc47"/>
        </g>;
      })()}
      <path d="M-258 144v6h54v-6" stroke="#aaa" fill="none"/>
      <text x="-258" y="137" fill="#ddd">{Number((54/scale).toPrecision(3))} {unit}</text>
    </svg>
    <div className="lab-controls plot-tools">
      <span>{hint}</span>
      <button type="button" aria-label={zh?"缩小":"Zoom out"} onClick={()=>zoom(0.5)}>−</button>
      <button type="button" aria-label={zh?"放大":"Zoom in"} onClick={()=>zoom(2)}>+</button>
      <button type="button" onClick={()=>setView({...initial,yaw:0,pitch:Math.PI/2})}>{axes[0]}–{axes[1]}</button>
      <button type="button" onClick={()=>setView({...initial,yaw:0,pitch:0})}>{axes[0]}–{axes[2]}</button>
      <button type="button" onClick={()=>setView(initial)}>{zh?"复位":"Reset"}</button>
    </div>
    <div className="plot-legend">{Array.from(legend.values()).map(({color,label},i)=>
      <span key={i}><i style={{background:color}}/>{label}</span>)}</div>
  </div>;
}
