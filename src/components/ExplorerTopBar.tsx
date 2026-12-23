"use client";

import { memo } from "react";
import clsx from "clsx";
import {
  Clock3,
  Database,
  Eye,
  Home,
  Languages,
  LocateFixed,
  RefreshCw,
  RotateCw
} from "lucide-react";

import { IS_SNAPSHOT_MODE } from "@/lib/dataAccess";
import { formatDateTime } from "@/lib/explorer-utils";
import type { Copy } from "@/lib/i18n";
import type { SceneStore } from "@/lib/sceneStore";

import { useSceneCounts } from "@/hooks/useSceneStore";

import { AnimatedNumber } from "./AnimatedNumber";

type ExplorerTopBarProps = {
  t: Copy;
  /** Visible count comes from the store, so a snapshot only re-renders on change. */
  store: SceneStore;
  indexedCount: number;
  sceneTime: Date;
  busy?: boolean;
  autoRotate: boolean;
  onToggleAutoRotate: () => void;
  onToggleLocale: () => void;
  onRefresh: () => void;
  /** Fly back to the opening overview; also leaves the chase view. */
  onResetView: () => void;
  /** Toggle the ground-level sky overlay. */
  skyView?: boolean;
  onToggleSkyView?: () => void;
};

export const ExplorerTopBar = memo(function ExplorerTopBar({
  t,
  store,
  indexedCount,
  sceneTime,
  busy = false,
  autoRotate,
  onToggleAutoRotate,
  onToggleLocale,
  onRefresh,
  onResetView,
  skyView = false,
  onToggleSkyView
}: ExplorerTopBarProps) {
  const { visibleCount } = useSceneCounts(store);
  return (
    <div className="topbar">
      <div className="metric">
        <Database size={16} />
        <AnimatedNumber value={indexedCount} />
        <small>{t.objects}</small>
      </div>
      <div className="metric">
        <LocateFixed size={16} />
        <AnimatedNumber value={visibleCount} data-testid="propagated-count" />
        <small>{t.visible}</small>
      </div>
      <div className="metric wide">
        <Clock3 size={16} />
        {/* The clock is a live wall-clock time: the server formats it in its
            own locale/timezone and the values differ by the time hydration
            runs. Suppressing the check here is the documented fix for
            timestamps; the 1 Hz tick corrects the text immediately after. */}
        <span suppressHydrationWarning>{formatDateTime(sceneTime)}</span>
      </div>
      {onToggleSkyView ? (
        <button
          className={clsx("icon-button", skyView && "toggled")}
          type="button"
          onClick={onToggleSkyView}
          aria-pressed={skyView}
          aria-label={t.skyView}
          title={t.skyView}
        >
          <Eye size={18} />
        </button>
      ) : null}
      <button
        className="icon-button"
        type="button"
        onClick={onResetView}
        title={t.resetView}
        aria-label={t.resetView}
      >
        <Home size={18} />
      </button>
      <button
        className={clsx("icon-button", autoRotate && "toggled")}
        type="button"
        onClick={onToggleAutoRotate}
        aria-pressed={autoRotate}
        aria-label={t.autoRotate}
        title={`${t.autoRotate} (A)`}
      >
        <RotateCw size={18} />
      </button>
      <button
        className="icon-button"
        type="button"
        onClick={onToggleLocale}
        aria-label={t.language}
        title={t.language}
      >
        <Languages size={18} />
      </button>
      <button
        className="icon-button"
        type="button"
        onClick={onRefresh}
        aria-busy={busy}
        aria-label={IS_SNAPSHOT_MODE ? t.refreshSnapshot : t.refresh}
        title={IS_SNAPSHOT_MODE ? t.refreshSnapshot : t.refresh}
      >
        <RefreshCw size={18} className={busy ? "spin" : undefined} />
      </button>
    </div>
  );
});
