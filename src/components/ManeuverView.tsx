"use client";

import { useEffect, useMemo, useState } from "react";
import type { Locale } from "@/lib/i18n";
import {
  closestApproach, difference, maneuverExample, parseManeuver, sampleAt
} from "@/lib/maneuver-view";
import { OrbitPlot } from "./OrbitPlot";

const exampleUrl = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(maneuverExample, null, 2));
const beforeColor = "#60c6ff";
const afterColor = "#fbbf24";

export function ManeuverView({ locale }: { locale: Locale }) {
  const zh = locale === "zh";
  const [plan, setPlan] = useState(maneuverExample);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const end = plan.samples[plan.samples.length - 1].t;
  const before = zh ? "机动前方案" : "Baseline";
  const after = zh ? "机动后方案" : "Maneuver";
  const threat = zh ? "威胁目标" : "Threat";
  const metrics = useMemo(() => [
    { name: before, closest: closestApproach(plan.samples, "beforeKm"), fuel: plan.fuelKg?.before },
    { name: after, closest: closestApproach(plan.samples, "afterKm"), fuel: plan.fuelKg?.after }
  ], [plan, before, after]);
  const lines = useMemo(() => {
    const stride = Math.ceil(plan.samples.length / 600);
    const rows = plan.samples.filter((_, i, all) => i % stride === 0 || i === all.length - 1);
    return [
      { label: before, color: beforeColor, dashed: true, points: rows.map((r) => difference(r.beforeKm, r.threatKm)) },
      { label: after, color: afterColor, points: rows.map((r) => difference(r.afterKm, r.threatKm)) }
    ];
  }, [plan, before, after]);
  const current = sampleAt(plan.samples, t);

  useEffect(() => {
    if (!playing) return;
    // Cover the imported time span in 30 wall-clock seconds.
    const interval = window.setInterval(() => setT((value) => Math.min(end, value + end / 600)), 50);
    return () => window.clearInterval(interval);
  }, [playing, end]);
  useEffect(() => {
    if (t >= end) setPlaying(false);
  }, [t, end]);

  function seek(value: number) {
    setPlaying(false);
    setT(value);
  }

  async function load(file: File) {
    setLoading(true);
    setError("");
    setPlaying(false);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("5 MiB");
      const parsed = parseManeuver(JSON.parse(await file.text()));
      setPlan(parsed);
      seek(0);
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof SyntaxError) ? cause.message : "JSON");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="lab-view">
      <div className="lab-import">
        <label>{zh ? "导入回放 JSON" : "Import replay JSON"}
          <input type="file" accept=".json,application/json" disabled={loading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void load(file);
            }} />
        </label>
        <a href={exampleUrl} download="maneuver-synthetic.json">{zh ? "下载合成示例" : "Download synthetic example"}</a>
        <button type="button" disabled={loading} onClick={() => {
          setPlan(maneuverExample);
          setError("");
          seek(0);
        }}>{zh ? "恢复示例" : "Load example"}</button>
      </div>
      {error && <p className="lab-error" role="alert">
        {zh ? "导入失败，仍显示上一方案。请检查 " : "Import failed. Previous plan retained. Check "}{error}
      </p>}
      <p className="lab-note">
        {plan.synthetic && <strong>{zh ? "合成演示 · " : "Synthetic demo · "}</strong>}
        {plan.source} · {plan.primary} / {plan.threat} · {plan.frame} · {plan.epochUtc}
      </p>
      <div className="lab-metrics">
        {metrics.map(({ name, closest, fuel }) => (
          <div key={name}>
            <small>{name} · {zh ? "最近距离" : "Minimum range"}</small>
            <strong>{closest.km.toFixed(4)} km</strong>
            <small>{zh ? "推进剂消耗" : "Propellant used"} {fuel === undefined ? (zh ? "未提供" : "Unavailable") : fuel + " kg"}</small>
            <button type="button" onClick={() => seek(closest.t)}>
              {zh ? "跳至最近接" : "Jump to TCA"} +{closest.t.toFixed(2)} s
            </button>
          </div>
        ))}
      </div>
      <p className="lab-note">
        {zh ? "推进剂数据来源 " : "Propellant source "}
        {plan.fuelKg?.source ?? (zh ? "未提供，不从指令估算。" : "None. No inference from commands.")}
      </p>
      <OrbitPlot locale={locale} axes={plan.frame.toUpperCase() === "RTN" ? ["R", "T", "N"] : ["X", "Y", "Z"]}
        unit="km" lines={lines} markers={[
          { label: threat, color: "#fb7185", point: [0, 0, 0] },
          { label: before, color: beforeColor, point: difference(current.beforeKm, current.threatKm) },
          { label: after, color: afterColor, point: difference(current.afterKm, current.threatKm) }
        ]} />
      <div className="lab-controls">
        <button type="button" onClick={() => {
          if (t >= end) setT(0);
          setPlaying(!playing);
        }}>{playing ? (zh ? "暂停" : "Pause") : (zh ? "播放" : "Play")}</button>
        <input type="range" min={0} max={end} step="any" value={t}
          aria-label={zh ? "回放时间" : "Replay time"}
          onChange={(event) => seek(Number(event.target.value))} />
        <output>+{t.toFixed(2)} / {end} s</output>
      </div>
      <p className="lab-note">{zh
        ? "以威胁目标为原点，沿用文件坐标轴。轨迹预览最多约 600 点。距离按全部样本分段线性插值，指令仅供对照，未重新积分。"
        : "Threat at origin, axes as supplied. Preview uses up to about 600 points. Ranges use piecewise linear interpolation of all samples. Commands are annotations, not re-integrated."}</p>
      <details>
        <summary>{zh ? "机动指令 · 点击跳转" : "Commands · Click to seek"} ({plan.commands.length})</summary>
        <div className="lab-controls">
          {plan.commands.map((event, index) => (
            <button type="button" key={index} onClick={() => seek(event.t)}>
              +{event.t} s · {"deltaVMps" in event
                ? "Δv [" + event.deltaVMps.join(", ") + "] m/s"
                : "F [" + event.thrustN.join(", ") + "] N × " + event.durationS + " s"}
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}
