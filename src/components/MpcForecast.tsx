"use client";

import type { Locale } from "@/lib/i18n";
import type { MpcReport } from "@/lib/mpc-report";
import { FEEDBACK_DISTANCE_M } from "@/lib/feedback-comparison";

const series = [
  { key: "prediction", color: "#57d7d1", zh: "预测", en: "Predicted" },
  { key: "verifiedDistance", color: "#ffca71", zh: "方案复核", en: "Verified plan" }
] as const;

export function MpcForecast({ report, locale, index }: { report: MpcReport; locale: Locale; index: number }) {
  const zh = locale === "zh";
  const current = report.ticks[index];
  if (!current) return null;
  const rows = report.ticks.slice(Math.max(0, index - 60), index + 1);
  const first = rows[0].time;
  const span = current.time - first || 1;
  const x = (time: number) => 780 - (current.time - time) / span * 665;
  // After encounter, predicted ranges can exceed the threshold by hundreds of km.
  // A symmetric logarithmic scale keeps small margins visible near the gate.
  const log = (margin: number) => Math.sign(margin) * Math.log10(1 + Math.abs(margin));
  const margins = rows.flatMap(row => series.flatMap(({key}) =>
    row[key] === null ? [] : [Math.abs(row[key] - FEEDBACK_DISTANCE_M)]));
  const power = Math.max(1, Math.ceil(Math.log10(Math.max(1, ...margins))));
  const y = (margin: number) => 112 - 90 * log(margin) / log(10 ** power);
  const levels = power > 1 ? [10 ** power, 10 ** Math.floor(power / 2)] : [10, 1];
  const title = zh ? "滚动预测 · 最近距离裕量" : "Rolling forecast · Minimum distance margin";
  return <section className="mpc-chart">
    <div className="lab-controls">
      <strong>{title}</strong>
      <small>{zh ? "计划" : "Plan"} #{current.plan}</small>
      {series.map(({key,color,zh:cn,en}) => <span key={key} style={{color}}>
        {zh ? cn : en} {current[key] === null ? "—" : current[key].toFixed(3) + " m"}
      </span>)}
    </div>
    <svg viewBox="0 0 800 242" role="img" aria-label={title}>
      {[...levels,0,-levels[1],-levels[0]].map(margin => <g key={margin}>
        <line x1="115" x2="780" y1={y(margin)} y2={y(margin)}
          stroke={margin ? "#354251" : "#ff9595"} strokeDasharray={margin ? undefined : "6 4"}/>
        <text x="104" textAnchor="end" y={y(margin)+5} fill={margin ? "#adbbcc" : "#ff9595"}>
          {margin > 0 ? "+" : ""}{Math.abs(margin)>=1e5 ? margin.toExponential(0) : margin} m
        </text>
      </g>)}
      {rows.map(row => row.index > 0 && row.plan !== report.ticks[row.index-1].plan &&
        <line key={row.index} x1={x(row.time)} x2={x(row.time)} y1="12" y2="207" stroke="#bba1ff" strokeDasharray="3 4">
          <title>#{row.plan} · +{(row.time-report.ticks[0].time).toFixed(2)} s</title>
        </line>)}
      {series.map(({key,color}) => <g key={key} fill={color}>
        {rows.map(row => row[key] !== null && <circle key={row.index} cx={x(row.time)}
          cy={y(row[key]-FEEDBACK_DISTANCE_M)} r={row===current ? 5 : 2.6}>
          <title>#{row.index} · {row[key].toFixed(3)} m</title>
        </circle>)}
      </g>)}
      {rows.length>1 && <text x="115" y="232" fill="#adbbcc">+{(first-report.ticks[0].time).toFixed(1)} s</text>}
      <text x="780" y="232" fill="#edf3fa" textAnchor="end">+{(current.time-report.ticks[0].time).toFixed(1)} s</text>
    </svg>
    <p>{zh
      ? "最近 61 个周期内的预测与复核记录。纵轴为最近距离减去 5000 m 参考门限，采用对称对数刻度。紫色虚线表示计划变更，缺失值留空。"
      : "Last 61 ticks. The symmetric log axis shows minimum distance minus the 5000 m reference gate. Violet lines mark plan changes. Missing samples are blank."}</p>
  </section>;
}
