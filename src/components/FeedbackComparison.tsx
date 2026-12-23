"use client";

import { useMemo, useState } from "react";
import type { Locale } from "@/lib/i18n";
import {
  FEEDBACK_DISTANCE_M, FEEDBACK_FILE_LIMIT, FEEDBACK_MAX_PC, pairFeedback, parseFeedback
} from "@/lib/feedback-comparison";

type Side = "before" | "after";
type Props = { locale: Locale; initial?: Record<Side, string>; onInspect?: (name:string) => void };
const sides = ["before", "after"] as const;

function read(text?: string) {
  try {
    return { rows: text === undefined ? [] : parseFeedback(text), error: "" };
  } catch (error) {
    return { rows: [], error: error instanceof Error ? error.message : "CSV" };
  }
}

export function FeedbackComparison({ locale, initial, onInspect }: Props) {
  const zh = locale === "zh";
  const labels = { before: zh ? "修复前" : "Before", after: zh ? "修复后" : "After" };
  const [data, setData] = useState(() => ({ before: read(initial?.before), after: read(initial?.after) }));
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState("check_180");
  const pairs = useMemo(() => pairFeedback(data.before.rows, data.after.rows), [data]);
  const current = pairs.find(pair => pair.before.profile === profile)
    ?? pairs.find(pair => pair.before.meets_both !== pair.after.meets_both) ?? pairs[0];
  const mismatched = sides.every(side => data[side].rows.length) &&
    sides.some(side => data[side].rows.length !== pairs.length);

  async function load(side: Side, file: File) {
    setLoading(true);
    setProfile("");
    try {
      if (file.size > FEEDBACK_FILE_LIMIT) throw new Error();
      const result = read(await file.text());
      setData(previous => ({ ...previous, [side]: result }));
    } catch {
      setData(previous => ({ ...previous, [side]: { rows: [], error: "UTF-8 CSV ≤ 1 MiB" } }));
    } finally {
      setLoading(false);
    }
  }

  const verdict = (pass: number) => pass ? (zh ? "达标" : "Pass") : (zh ? "未达标" : "Fail");
  return <div className="lab-view">
    <p className="lab-note">
      {!initial && (zh ? "分别选择 before 和 after 目录中的 results.csv。" : "Select results.csv from each retest folder. ")}
      {zh ? "独立回放覆盖整个时窗。最近距离 ≥ 5000 m 且最大 Pc ≤ 10⁻⁶ 时达标。"
          : "Full-window independent replay requires minimum range ≥ 5000 m and peak Pc ≤ 10⁻⁶."}
    </p>
    {!initial && sides.map(side => <div className="lab-import" key={side}>
      <label>{labels[side]} · {side}/results.csv{" "}
        <input type="file" accept=".csv,text/csv" disabled={loading} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(side, file);
        }}/>
      </label>
      <span>{data[side].rows.length} {zh ? "组" : "profiles"}</span>
      {data[side].error && <p className="lab-error" role="alert">{zh ? "请核对" : "Check"} {data[side].error}</p>}
    </div>)}
    {mismatched && <p className="lab-error" role="alert">{zh
      ? "两批工况名称不一致，请核对文件后再比较。"
      : "Profile sets differ. Check both inputs before comparing."}</p>}
    {!loading && !mismatched && current && <>
      <div className="lab-metrics">
        {[true, false].map(check => {
          const group = pairs.filter(pair => pair.before.profile.startsWith("check_") === check);
          if (!group.length) return null;
          return <div key={String(check)}>
            <small>{check ? (zh ? "提前停机达标" : "Early cutoff passes") : (zh ? "名义工况达标" : "Nominal passes")}</small>
            <strong>{sides.map(side => group.filter(pair => pair[side].meets_both).length + "/" + group.length).join(" → ")}</strong>
            {sides.map(side => <div className="mpc-gates" key={side}>
              <small>{labels[side]}</small>
              {group.map(pair => <i key={pair.before.profile} data-pass={pair[side].meets_both}
                title={pair.before.profile + " · " + verdict(pair[side].meets_both)}/>)}
            </div>)}
          </div>;
        })}
      </div>
      <div className="lab-controls">
      <label>{zh ? "工况" : "Profile"}{" "}
        <select value={current.before.profile} onChange={event => setProfile(event.target.value)} style={{maxWidth:"100%"}}>
          {pairs.map(({before}) => <option key={before.profile}>{before.profile}</option>)}
        </select>
      </label>
      {onInspect && <button onClick={()=>onInspect(current.before.profile)}>{zh?"查看该组控制周期 →":"Inspect ticks →"}</button>}
      </div>
      <div className="lab-metrics">
        {sides.map(side => {
          const row = current[side];
          return <div key={side}>
            <small>{labels[side]} · {zh ? "独立回放" : "Replay"} · {verdict(row.meets_both)}</small>
            <strong>{row.replay_m.toFixed(6)} m</strong>
            <strong>Pc {row.replay_pc.toExponential(9)}</strong>
            <small>{zh ? "程序报告" : "Reported"} · {row.reported_m.toFixed(6)} m · Pc {row.reported_pc.toExponential(9)}</small>
            <small>{zh ? "回放 − 报告" : "Replay − report"} · {row.diff_m.toFixed(6)} m</small>
            <small>{row.burn_sec.toFixed(3)} s · Δv {row.delta_v_m_s.toFixed(6)} m/s</small>
            <small>{zh ? "计划更新" : "Plan updates"} {row.plan_updates} · {zh ? "燃烧段" : "Burns"} {row.burn_segments}</small>
            {(row.exit_code || !row.mission_complete || row.failure_events) ? <p className="lab-error">
              exit {row.exit_code} · complete {row.mission_complete} · failures {row.failure_events}
            </p> : null}
          </div>;
        })}
      </div>
      <p className="lab-note">{zh ? "回放对比 · 红色表示超出对应门限，点击工况查看报告值。" : "Replay comparison · Red marks a failed gate. Select a profile for reported values."}</p>
      <div className="lab-table-scroll">
        <table>
          <thead><tr><th>{zh ? "工况" : "Profile"}</th><th>{zh ? "达标变化" : "Gates"}</th>
            <th>{zh ? "最近距离" : "Range"} (m)</th><th>Pc</th></tr></thead>
          <tbody>{pairs.map(pair => <tr key={pair.before.profile}>
            <td><button type="button" aria-pressed={pair === current} onClick={() => setProfile(pair.before.profile)}>{pair.before.profile}</button></td>
            <td>{sides.map(side => verdict(pair[side].meets_both)).join(" → ")}</td>
            {(["replay_m", "replay_pc"] as const).map(metric => <td key={metric}>
              {sides.map(side => {
                const value = pair[side][metric];
                const range = metric === "replay_m";
                const failed = range ? value < FEEDBACK_DISTANCE_M : value > FEEDBACK_MAX_PC;
                return <div key={side} style={{color:failed ? "#ff9595" : "inherit",whiteSpace:"nowrap"}}>
                  {labels[side]} · {range ? value.toFixed(6) : value.toExponential(9)}
                </div>;
              })}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </div>;
}
