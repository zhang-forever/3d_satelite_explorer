"use client";

import { useEffect, useMemo, useState } from "react";
import { sampleEncounterTrack, TCA_INDEX, type EncounterWindow } from "@/lib/encounter-track";
import type { Locale } from "@/lib/i18n";
import type { OmmRecord, RendezvousScanHit } from "@/lib/orbit";
import { OrbitPlot, type XYZ } from "./OrbitPlot";

type EncounterProps = {
  primary: OmmRecord;
  secondary: OmmRecord;
  hit: RendezvousScanHit;
  locale: Locale;
};

const windows: EncounterWindow[] = [6, 60, 600];
const origin: XYZ = [0, 0, 0];

export function EncounterView(props: EncounterProps) {
  const { primary, secondary, hit } = props;
  return (
    <EncounterPlayback
      key={`${primary.NORAD_CAT_ID}-${secondary.NORAD_CAT_ID}-${hit.closestAt}`}
      {...props}
    />
  );
}

function EncounterPlayback({ primary, secondary, hit, locale }: EncounterProps) {
  const zh = locale === "zh";
  const [halfWindow, setHalfWindow] = useState<EncounterWindow>(60);
  const track = useMemo(
    () => sampleEncounterTrack(primary, secondary, hit, halfWindow),
    [primary, secondary, hit, halfWindow]
  );
  const last = track ? track.length - 1 : 0;
  const center = TCA_INDEX;
  const [index, setIndex] = useState(center);
  const [playing, setPlaying] = useState(false);
  const lines = useMemo(() => track ? [
    { points: track.slice(0, center + 1).map((p) => p.offsetKm), color: "#60a5fa", label: zh ? "TCA 前" : "Before TCA" },
    { points: track.slice(center).map((p) => p.offsetKm), color: "#fbbf24", label: zh ? "TCA 后" : "After TCA" },
    { points: [origin, track[center].offsetKm], color: "#fb7185", label: zh ? "最近距离" : "Miss distance", dashed: true }
  ] : [], [track, center, zh]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setIndex((current) => Math.min(last, current + 1));
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, last]);

  useEffect(() => {
    if (index >= last) setPlaying(false);
  }, [index, last]);

  const seek = (next: number) => {
    setPlaying(false);
    setIndex(next);
  };

  const controls = (
    <div className="lab-controls">
      <label>
        {zh ? "TCA 前后" : "Window around TCA"}{" "}
        <select value={halfWindow} onChange={(event) => {
          setHalfWindow(Number(event.target.value) as EncounterWindow);
          seek(center);
        }}>
          {windows.map((value) => <option key={value} value={value}>±{value} s</option>)}
        </select>
      </label>
    </div>
  );

  if (!track) {
    return (
      <div className="lab-view">
        {controls}
        <p className="lab-error" role="alert">
          {zh ? "轨道数据与扫描结果不符，或无法完成传播。请缩短窗口或重新扫描。"
            : "Orbit data changed or propagation failed. Shorten the window or rescan."}
        </p>
      </div>
    );
  }

  const current = track[index];
  const seconds = (current.atMs - track[center].atMs) / 1000;
  const offset = `TCA ${seconds >= 0 ? "+" : "−"} ${Math.abs(seconds).toFixed(1)} s`;
  return (
    <div className="lab-view">
      <div className="lab-metrics">
        <div><small>{zh ? "主目标 · 原点" : "Primary · origin"} · {primary.NORAD_CAT_ID}</small><strong>{primary.OBJECT_NAME}</strong></div>
        <div><small>{zh ? "次目标" : "Secondary"} · {secondary.NORAD_CAT_ID}</small><strong>{secondary.OBJECT_NAME}</strong></div>
        <div><small>{zh ? "扫描最近距离" : "Scan miss distance"}</small><strong>{hit.missDistanceKm.toFixed(3)} km</strong></div>
        <div><small>TCA · UTC</small><strong>{hit.closestAt.replace("T", " ").replace("Z", "")}</strong></div>
      </div>
      <OrbitPlot
        locale={locale} axes={["R", "T", "N"]} unit="km" lines={lines}
        markers={[
          { point: origin, color: "#86efac", label: zh ? "主目标" : "Primary" },
          { point: track[center].offsetKm, color: "#fb7185", label: "TCA" },
          { point: current.offsetKm, color: "#ffffff", label: zh ? "次目标" : "Secondary" }
        ]}
      />
      <div className="lab-controls">
        <button type="button" onClick={() => {
          if (index === last) setIndex(0);
          setPlaying(!playing);
        }}>
          {playing ? (zh ? "暂停" : "Pause") : (zh ? "播放" : "Play")}
        </button>
        <button type="button" onClick={() => seek(0)}>{zh ? "起点" : "Start"}</button>
        <button type="button" onClick={() => seek(center)}>{zh ? "跳至 TCA" : "Go to TCA"}</button>
        <strong>{offset}</strong>
      </div>
      <input
        type="range" min={0} max={last} value={index}
        aria-label={zh ? "交会回放时间" : "Encounter replay time"}
        aria-valuetext={offset} onChange={(event) => seek(Number(event.target.value))}
      />
      {controls}
      <div className="lab-metrics">
        <div><small>{zh ? "回放距离" : "Range"}</small><strong>{current.distanceKm.toFixed(3)} km</strong></div>
        <div><small>{zh ? "惯性相对速度" : "Inertial relative speed"}</small><strong>{current.speedKmS.toFixed(3)} km/s</strong></div>
        {current.offsetKm.map((value, i) => (
          <div key={i}><small>Δ{"RTN"[i]}</small><strong>{value.toFixed(3)} km</strong></div>
        ))}
      </div>
      <p className="lab-note">
        {zh ? "两星按同一时刻用 SGP4 传播。主目标 RTN 坐标系随轨道转动，R 径向、T 横向、N 法向。回放可延伸至扫描窗口外，TCA 取自原扫描。几何距离不能直接换算为碰撞概率。"
          : "Both objects use SGP4 at the same instant. Relative positions use the primary’s rotating radial, transverse and normal frame. Playback may extend beyond the scan. TCA comes from the original scan. Distance alone does not give collision probability."}
      </p>
    </div>
  );
}
