"use client";

/**
 * Ground-level sky views built from the scene store's live positions:
 * an all-sky dome, the drawer panel listing what is above the observer, and
 * the full-stage overlay. No extra propagation: the renderer already holds the
 * Earth-fixed position and velocity of every visible object.
 */
import { memo, useMemo, useState } from "react";
import clsx from "clsx";
import { Eye, X } from "lucide-react";

import { formatNumber } from "@/lib/explorer-utils";
import type { Copy, Locale } from "@/lib/i18n";
import {
  buildSkyObjects,
  isSkyDark,
  type ObserverSite,
  type SkyObject
} from "@/lib/observer";
import { sunElevationDeg } from "@/lib/orbit-elements";
import { azimuthToCompass, skyPhaseForSunElevation, type SkyPhase } from "@/lib/passes";
import type { SceneStore } from "@/lib/sceneStore";
import { useStoreVersion } from "@/hooks/useSceneStore";

import { ObserverFields } from "./ObserverFields";
import {
  SKY_PLOT_CENTER,
  SKY_PLOT_RADIUS,
  SKY_PLOT_SIZE,
  skyPlotPoint
} from "./PassSkyPlot";

const EMPTY_SKY: SkyObject[] = [];
const SKY_NOW_LIMIT = 60;
const SKY_STAGE_LIMIT = 40;

/** Above-horizon objects derived from the store's current visible set. */
export function useSkyObjects(
  store: SceneStore | null,
  observer: ObserverSite,
  darkSky: boolean,
  minElevationDeg: number,
  enabled = true
): SkyObject[] {
  const version = useStoreVersion(store, enabled);
  return useMemo(() => {
    if (!enabled || !store) return EMPTY_SKY;
    // `version` is the subscription trigger: a new store snapshot invalidates
    // the memo even though the pooled rows it returns are mutated in place.
    void version;
    return buildSkyObjects(store.getVisibleObjects(), observer, {
      darkSky,
      minElevationDeg
    });
  }, [darkSky, enabled, minElevationDeg, observer, store, version]);
}

type SkyDomeProps = {
  t: Copy;
  objects: SkyObject[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  className?: string;
};

/** All-sky polar plot: zenith at centre, horizon on the rim, north up. */
export const SkyDome = memo(function SkyDome({
  t,
  objects,
  selectedId = null,
  onSelect,
  className
}: SkyDomeProps) {
  const cx = SKY_PLOT_CENTER;
  const cy = SKY_PLOT_CENTER;
  const R = SKY_PLOT_RADIUS;
  // Paint the selection last so it stays on top of denser fields.
  const ordered = selectedId
    ? [...objects.filter((object) => object.id !== selectedId), ...objects.filter((object) => object.id === selectedId)]
    : objects;

  return (
    <svg
      className={clsx("sky-dome", className)}
      viewBox={`0 0 ${SKY_PLOT_SIZE} ${SKY_PLOT_SIZE}`}
      role="img"
      aria-label={t.skyNow}
      data-sky-count={objects.length}
    >
      <circle className="sky-plot-horizon" cx={cx} cy={cy} r={R} />
      {[30, 60].map((elevation) => (
        <circle
          key={elevation}
          className="sky-plot-ring"
          cx={cx}
          cy={cy}
          r={R * (1 - elevation / 90)}
        />
      ))}
      <line className="sky-plot-axis" x1={cx} y1={cy - R} x2={cx} y2={cy + R} />
      <line className="sky-plot-axis" x1={cx - R} y1={cy} x2={cx + R} y2={cy} />
      <text className="sky-plot-label" x={cx} y={cy - R - 5} textAnchor="middle">
        {t.northShort}
      </text>
      <text className="sky-plot-label" x={cx + R + 7} y={cy + 4}>
        {t.eastShort}
      </text>
      <text className="sky-plot-label" x={cx} y={cy + R + 13} textAnchor="middle">
        {t.southShort}
      </text>
      <text className="sky-plot-label" x={cx - R - 7} y={cy + 4} textAnchor="end">
        {t.westShort}
      </text>
      <text className="sky-plot-label sky-plot-zenith" x={cx} y={cy - 4} textAnchor="middle">
        {t.zenith}
      </text>

      {ordered.map((object) => {
        const point = skyPlotPoint(object.azimuthDeg, object.elevationDeg, cx, cy, R);
        const selected = object.id === selectedId;
        return (
          <circle
            key={object.id}
            data-sky-object={object.id}
            className={clsx(
              "sky-dome-dot",
              object.visible ? "visible" : object.sunlit ? "sunlit" : "eclipsed",
              selected && "selected",
              onSelect && "interactive"
            )}
            cx={point.x}
            cy={point.y}
            r={selected ? 3.4 : object.visible ? 2.2 : 1.5}
            onClick={onSelect ? () => onSelect(object.id) : undefined}
          >
            <title>
              {`${object.name} · ${object.elevationDeg.toFixed(0)}° ${azimuthToCompass(object.azimuthDeg)} · ${formatNumber(object.rangeKm, 0)} km`}
            </title>
          </circle>
        );
      })}
    </svg>
  );
});

const SKY_PHASE_LABEL: Record<SkyPhase, keyof Copy> = {
  day: "skyDay",
  civil: "skyCivilTwilight",
  nautical: "skyNauticalTwilight",
  astronomical: "skyAstronomicalTwilight",
  night: "skyNight"
};

function skyStateLabel(t: Copy, sunElevation: number): string {
  return t[SKY_PHASE_LABEL[skyPhaseForSunElevation(sunElevation)]];
}

type SkyRowsProps = {
  t: Copy;
  objects: SkyObject[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  limit: number;
};

function SkyRows({ t, objects, selectedId, onSelect, limit }: SkyRowsProps) {
  const rows = objects.slice(0, limit);
  return (
    <>
      <ul className="sky-list">
        {rows.map((object) => (
          <li key={object.id} className={clsx("sky-row", selectedId === object.id && "active")}>
            <button
              type="button"
              className="sky-row-main"
              onClick={() => onSelect(object.id)}
              aria-pressed={selectedId === object.id}
            >
              <span className="sky-row-name">{object.name}</span>
              <span className="sky-row-meta">
                {object.elevationDeg.toFixed(0)}° · {azimuthToCompass(object.azimuthDeg)} ·{" "}
                {formatNumber(object.rangeKm, 0)} km
              </span>
              {object.visible ? (
                <span className="status-pill visible-badge">{t.visibleNow}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      {objects.length > rows.length ? (
        <p className="hint-text">
          {t.showingTop} {rows.length} / {objects.length}
        </p>
      ) : null}
    </>
  );
}

type SkyNowPanelProps = {
  t: Copy;
  locale: Locale;
  store: SceneStore;
  observer: ObserverSite;
  observerLat: number;
  observerLon: number;
  onObserverLatChange: (value: number) => void;
  onObserverLonChange: (value: number) => void;
  minElevationDeg: number;
  onMinElevationDegChange: (value: number) => void;
  locating: boolean;
  locationError: string | null;
  onRequestLocation: () => void;
  sceneTime: Date;
  selectedId: string | null;
  onSelect: (id: string) => void;
};

/** "Sky now" analysis page: what is above the observer at the scene instant. */
export function SkyNowPanel({
  t,
  locale,
  store,
  observer,
  observerLat,
  observerLon,
  onObserverLatChange,
  onObserverLonChange,
  minElevationDeg,
  onMinElevationDegChange,
  locating,
  locationError,
  onRequestLocation,
  sceneTime,
  selectedId,
  onSelect
}: SkyNowPanelProps) {
  const [visibleOnly, setVisibleOnly] = useState(false);
  const sunElevation = sunElevationDeg(observer, sceneTime);
  const darkSky = isSkyDark(sunElevation);
  const objects = useSkyObjects(store, observer, darkSky, minElevationDeg);
  const visibleCount = objects.reduce((count, object) => count + (object.visible ? 1 : 0), 0);
  const shown = visibleOnly ? objects.filter((object) => object.visible) : objects;

  return (
    <div className="sky-now-body">
      <ObserverFields
        t={t}
        locale={locale}
        observerLat={observerLat}
        observerLon={observerLon}
        onObserverLatChange={onObserverLatChange}
        onObserverLonChange={onObserverLonChange}
        minElevationDeg={minElevationDeg}
        onMinElevationDegChange={onMinElevationDegChange}
        locating={locating}
        locationError={locationError}
        onRequestLocation={onRequestLocation}
      />
      <p className="filter-summary" role="status">
        <span>{t.aboveHorizon}</span>
        <strong>{formatNumber(objects.length)}</strong>
        <span>· {t.visibleNow}</span>
        <strong>{formatNumber(visibleCount)}</strong>
        <span className="sky-state">
          · {skyStateLabel(t, sunElevation)} ({sunElevation.toFixed(0)}°)
        </span>
      </p>
      <label className="window-row visible-only-row">
        <span>{t.visibleOnly}</span>
        <input
          type="checkbox"
          checked={visibleOnly}
          onChange={(event) => setVisibleOnly(event.target.checked)}
        />
      </label>
      <SkyDome t={t} objects={shown} selectedId={selectedId} onSelect={onSelect} />
      {shown.length === 0 ? (
        <p className="empty-state">{t.skyEmpty}</p>
      ) : (
        <SkyRows
          t={t}
          objects={shown}
          selectedId={selectedId}
          onSelect={onSelect}
          limit={SKY_NOW_LIMIT}
        />
      )}
      <p className="hint-text">{t.skyNowHint}</p>
    </div>
  );
}

type SkyStageProps = {
  t: Copy;
  store: SceneStore;
  observer: ObserverSite;
  sceneTime: Date;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClose: () => void;
};

/** Full-stage ground-level sky view: "what can I see above me right now". */
export function SkyStage({
  t,
  store,
  observer,
  sceneTime,
  selectedId,
  onSelect,
  onClose
}: SkyStageProps) {
  const [visibleOnly, setVisibleOnly] = useState(false);
  const sunElevation = sunElevationDeg(observer, sceneTime);
  const darkSky = isSkyDark(sunElevation);
  const objects = useSkyObjects(store, observer, darkSky, 0);
  const visibleCount = objects.reduce((count, object) => count + (object.visible ? 1 : 0), 0);
  const shown = visibleOnly ? objects.filter((object) => object.visible) : objects;

  return (
    <div className="sky-stage" role="region" aria-label={t.skyView}>
      <div className="sky-stage-head">
        <strong className="sky-stage-title">
          <Eye size={16} /> {t.skyView}
        </strong>
        <span className="sky-stage-meta">
          {t.observerLocation}: {observer.latitudeDeg.toFixed(2)}°, {observer.longitudeDeg.toFixed(2)}°
        </span>
        <span className="sky-stage-meta">
          {skyStateLabel(t, sunElevation)} ({sunElevation.toFixed(0)}°) · {objects.length} {t.aboveHorizon} ·{" "}
          {visibleCount} {t.visibleNow}
        </span>
        <label className="sky-toggle">
          <input
            type="checkbox"
            checked={visibleOnly}
            onChange={(event) => setVisibleOnly(event.target.checked)}
          />
          <span>{t.visibleOnly}</span>
        </label>
        <button
          className="icon-button compact sky-stage-close"
          type="button"
          onClick={onClose}
          aria-label={t.close}
          title={t.close}
        >
          <X size={16} />
        </button>
      </div>
      <div className="sky-stage-body">
        <SkyDome
          t={t}
          objects={shown}
          selectedId={selectedId}
          onSelect={onSelect}
          className="sky-dome-large"
        />
        <div className="sky-stage-list">
          {shown.length === 0 ? (
            <p className="empty-state">{t.skyEmpty}</p>
          ) : (
            <SkyRows
              t={t}
              objects={shown}
              selectedId={selectedId}
              onSelect={onSelect}
              limit={SKY_STAGE_LIMIT}
            />
          )}
        </div>
      </div>
    </div>
  );
}
