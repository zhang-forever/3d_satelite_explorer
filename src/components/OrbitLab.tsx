"use client";

import { lazy, Suspense, useEffect, useRef } from "react";
import type { Locale } from "@/lib/i18n";
import type { ResearchTab } from "@/lib/research-route";
import type { OmmRecord, RendezvousScanHit } from "@/lib/orbit";

const Encounter = lazy(() => import("./EncounterView").then(m => ({ default: m.EncounterView })));
const Covariance = lazy(() => import("./CovarianceView").then(m => ({ default: m.CovarianceView })));
const Maneuver = lazy(() => import("./ManeuverView").then(m => ({ default: m.ManeuverView })));
const Research = lazy(() => import("./ResearchView").then(m => ({ default: m.ResearchView })));

export type LabSelection =
  | { mode: "encounter"; primary: OmmRecord; secondary: OmmRecord; hit: RendezvousScanHit }
  | { mode: "research"; tab?: ResearchTab }
  | { mode: "covariance" | "maneuver" };

type Props = { selection: LabSelection; locale: Locale; onClose: () => void };

export function OrbitLab({ selection, locale, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const zh = locale === "zh";
  const title = {
    research: zh ? "自主避碰 · 轨道实验室" : "Collision avoidance · Orbit lab",
    encounter: zh ? "双星三维交会" : "3D encounter",
    covariance: zh ? "位置协方差椭球" : "Position covariance",
    maneuver: zh ? "避碰方案回放" : "Maneuver replay"
  }[selection.mode];

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className="orbit-lab" aria-labelledby="lab-title"
      onCancel={onClose} onKeyDown={event => event.stopPropagation()}>
      <header>
        <h2 id="lab-title">{title}</h2>
        <button type="button" onClick={onClose}>{zh ? "关闭" : "Close"} ×</button>
      </header>
      <Suspense fallback={<p role="status">{zh ? "正在加载…" : "Loading…"}</p>}>
        {selection.mode === "encounter" ? <Encounter {...selection} locale={locale} />
          : selection.mode === "covariance" ? <Covariance locale={locale} />
          : selection.mode === "research" ? <Research key={selection.tab} initialTab={selection.tab} locale={locale} />
          : <Maneuver locale={locale} />}
      </Suspense>
    </dialog>
  );
}
