"use client";

/**
 * Ground-level sky views built from the scene store's live positions:
 * an all-sky dome, the drawer panel listing what is above the observer, and
 * the full-stage overlay. No extra propagation: the renderer already holds the
 * Earth-fixed position and velocity of every visible object.
 */
import { memo, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { Eye, X } from "lucide-react";

import { formatNumber } from "@/lib/explorer-utils";
import {
  moonSkyInfo,
  sunLookAngles,
  type MoonSkyInfo,
  type SkyBody
} from "@/lib/ephemeris";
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
  /** Sun / Moon markers; bodies below the horizon are omitted. */
  sun?: SkyBody | null;
  moon?: MoonSkyInfo | null;
};

const DOT_STYLES = {
  visible: { color: "#fbbf24", width: 4.2 },
  sunlit: { color: "#60a5fa", width: 3 },
  eclipsed: { color: "#64748b", width: 2.2 }
} as const;

type SkyDotGroup = keyof typeof DOT_STYLES;

/**
 * All-sky polar plot: zenith at centre, horizon on the rim, north up.
 *
 * Dots collapse into three colour-grouped SVG paths (a zero-length `h.01`
 * stroke per dot with a round cap). Updating a handful of attributes per tick
 * is far cheaper than reconciling 1,400 React <circle> nodes, which showed up
 * as ~50 ms long tasks while the sky overlay was open. Click and hover resolve
 * to the nearest dot in plot coordinates.
 */
export const SkyDome = memo(function SkyDome({
  t,
  objects,
  selectedId = null,
  onSelect,
  className,
  sun = null,
  moon = null
}: SkyDomeProps) {
  const cx = SKY_PLOT_CENTER;
  const cy = SKY_PLOT_CENTER;
  const R = SKY_PLOT_RADIUS;
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  const { paths, points } = useMemo(() => {
    const nextPaths: Record<SkyDotGroup, string> = { visible: "", sunlit: "", eclipsed: "" };
    const nextPoints: Array<{ id: string; x: number; y: number }> = [];
    for (const object of objects) {
      const point = skyPlotPoint(object.azimuthDeg, object.elevationDeg, cx, cy, R);
      const group: SkyDotGroup = object.visible
        ? "visible"
        : object.sunlit
          ? "sunlit"
          : "eclipsed";
      nextPaths[group] += `M${point.x.toFixed(1)} ${point.y.toFixed(1)}h.01`;
      nextPoints.push({ id: object.id, x: point.x, y: point.y });
    }
    return { paths: nextPaths, points: nextPoints };
  }, [objects, cx, cy, R]);

  const selected = selectedId
    ? objects.find((object) => object.id === selectedId)
    : undefined;
  const hovered = hoverId ? objects.find((object) => object.id === hoverId) : undefined;

  const nearestId = (clientX: number, clientY: number) => {
    const element = svgRef.current;
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = ((clientX - rect.left) / rect.width) * SKY_PLOT_SIZE;
    const y = ((clientY - rect.top) / rect.height) * SKY_PLOT_SIZE;
    let best: string | null = null;
    let bestDist = 7 * 7;
    for (const point of points) {
      const dx = point.x - x;
      const dy = point.y - y;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = point.id;
      }
    }
    return best;
  };

  const selectedPoint = selected
    ? skyPlotPoint(selected.azimuthDeg, selected.elevationDeg, cx, cy, R)
    : null;
  const sunPoint = sun && sun.elevationDeg >= 0
    ? skyPlotPoint(sun.azimuthDeg, sun.elevationDeg, cx, cy, R)
    : null;
  const moonPoint = moon && moon.elevationDeg >= 0
    ? skyPlotPoint(moon.azimuthDeg, moon.elevationDeg, cx, cy, R)
    : null;

  return (
    <svg
      ref={svgRef}
      className={clsx("sky-dome", className)}
      viewBox={`0 0 ${SKY_PLOT_SIZE} ${SKY_PLOT_SIZE}`}
      role="img"
      aria-label={t.skyNow}
      data-sky-count={objects.length}
      style={onSelect ? { cursor: "crosshair" } : undefined}
      onClick={
        onSelect
          ? (event) => {
              const id = nearestId(event.clientX, event.clientY);
              if (id) onSelect(id);
            }
          : undefined
      }
      onMouseMove={
        onSelect
          ? (event) => {
              const id = nearestId(event.clientX, event.clientY);
              setHoverId((current) => (current === id ? current : id));
            }
          : undefined
      }
      onMouseLeave={onSelect ? () => setHoverId(null) : undefined}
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

      {sunPoint ? (
        <g data-sky-sun pointerEvents="none">
          <circle cx={sunPoint.x} cy={sunPoint.y} r={5.6} fill="none" stroke="#fbbf24" strokeWidth={1} opacity={0.75} />
          <circle cx={sunPoint.x} cy={sunPoint.y} r={3} fill="#fbbf24" />
          <title>{`${t.sun} · ${sun!.elevationDeg.toFixed(0)}°`}</title>
        </g>
      ) : null}
      {moonPoint ? (
        <g data-sky-moon pointerEvents="none">
          <circle
            cx={moonPoint.x}
            cy={moonPoint.y}
            r={3.4}
            fill="#e2e8f0"
            fillOpacity={0.18 + 0.82 * moon!.illumination}
            stroke="#cbd5e1"
            strokeWidth={0.8}
          />
          <title>{`${t.moon} · ${Math.round(moon!.illumination * 100)}%`}</title>
        </g>
      ) : null}

      {(Object.keys(DOT_STYLES) as SkyDotGroup[]).map((group) => (
        <path
          key={group}
          data-sky-group={group}
          d={paths[group]}
          fill="none"
          stroke={DOT_STYLES[group].color}
          strokeWidth={DOT_STYLES[group].width}
          strokeLinecap="round"
        />
      ))}
      {selected && selectedPoint ? (
        <circle
          data-sky-selected={selected.id}
          className="sky-dome-dot selected"
          cx={selectedPoint.x}
          cy={selectedPoint.y}
          r={3.4}
          fill={
            selected.visible
              ? DOT_STYLES.visible.color
              : selected.sunlit
                ? DOT_STYLES.sunlit.color
                : DOT_STYLES.eclipsed.color
          }
          stroke="#ffffff"
          strokeWidth={1.4}
        />
      ) : null}
      {hovered ? (
        <text
          x={4}
          y={12}
          fontSize={10}
          fill="currentColor"
          pointerEvents="none"
        >
          {`${hovered.name} · ${hovered.elevationDeg.toFixed(0)}° ${azimuthToCompass(hovered.azimuthDeg)}`}
        </text>
      ) : null}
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
  const sun = useMemo(() => sunLookAngles(observer, sceneTime), [observer, sceneTime]);
  const moon = useMemo(() => moonSkyInfo(observer, sceneTime), [observer, sceneTime]);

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
          {moon ? ` · ${t.moon} ${Math.round(moon.illumination * 100)}%` : ""}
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
      <SkyDome
        t={t}
        objects={shown}
        selectedId={selectedId}
        onSelect={onSelect}
        sun={sun}
        moon={moon}
      />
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
  const sun = useMemo(() => sunLookAngles(observer, sceneTime), [observer, sceneTime]);
  const moon = useMemo(() => moonSkyInfo(observer, sceneTime), [observer, sceneTime]);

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
          {skyStateLabel(t, sunElevation)} ({sunElevation.toFixed(0)}°)
          {moon ? ` · ${t.moon} ${Math.round(moon.illumination * 100)}%` : ""} ·{" "}
          {objects.length} {t.aboveHorizon} · {visibleCount} {t.visibleNow}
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
          sun={sun}
          moon={moon}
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
