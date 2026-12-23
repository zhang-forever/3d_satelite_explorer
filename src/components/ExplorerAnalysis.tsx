"use client";

import { memo, useMemo, useState } from "react";
import clsx from "clsx";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Loader2,
  Radar,
  Search,
  Sparkles,
  Telescope
} from "lucide-react";

import type {
  EncounterFrame,
  ObjectClass,
  OmmRecord,
  PropagatedObject,
  RendezvousScanHit
} from "@/lib/orbit";
import {
  azimuthToCompass,
  skyPhaseForSunElevation,
  type PassWindow,
  type SkyPhase
} from "@/lib/passes";
import { VISIBLE_PASSES_ONLY_KEY } from "@/lib/explorer-types";
import { formatDateTimeShort, formatNumber } from "@/lib/explorer-utils";
import {
  buildPassesCsv,
  buildRendezvousCsv,
  csvTimestamp,
  downloadCsv,
  safeFilename
} from "@/lib/export";
import { buildPassesIcs, downloadIcs, passIcsDescribe } from "@/lib/ics";
import type { PassPlanItem } from "@/lib/passPlan";
import { estimatePassMagnitude, formatMagnitude } from "@/lib/magnitude";
import {
  dopplerShiftHz,
  formatDopplerShift,
  lookAnglesAt
} from "@/lib/observer";
import type { Copy, Locale } from "@/lib/i18n";
import type { AnalysisTab, CollapsiblePanelId } from "@/lib/explorer-types";
import type { SceneStore } from "@/lib/sceneStore";
import { usePersistentState } from "@/hooks/usePersistentState";

import { PanelSection } from "./ExplorerChrome";
import { PassSkyPlot } from "./PassSkyPlot";
import { OrbitLab, type LabSelection } from "./OrbitLab";
import { PlaceSelect } from "./ObserverFields";
import { SkyNowPanel } from "./SkyView";
import { TonightPanel, type TonightRow } from "./TonightPanel";

export type PrimaryCandidate = { groupId: string; record: OmmRecord };

function EncounterDetails({ frame, t }: { frame: EncounterFrame; t: Copy }) {
  const extent = Math.max(1e-9, ...frame.offsetKm.map(Math.abs));
  return (
    <div className="encounter-frame">
      <table>
        <caption>{t.encounterAxes}</caption>
        <thead>
          <tr><th>RTN</th><th>Δr (km)</th><th>Δv (km/s)</th></tr>
        </thead>
        <tbody>
          {["R", "T", "N"].map((axis, index) => {
            const value = frame.offsetKm[index];
            const width = Math.abs(value) / extent * 50;
            return (
              <tr key={axis}>
                <th scope="row">{axis}</th>
                <td>
                  {value.toFixed(3)}
                  <span className="offset-track" aria-hidden="true">
                    <i style={{ left: (value < 0 ? 50 - width : 50) + "%", width: width + "%" }} />
                  </span>
                </td>
                <td>{frame.velocityKmS[index].toFixed(3)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div>{t.planeAngle} <strong>{frame.planeAngleDeg.toFixed(2)}°</strong></div>
      <small>{t.encounterNote}</small>
    </div>
  );
}

/** Short passes must not round down to a meaningless "0m". */
function formatPassDuration(durationSec: number) {
  const total = Math.max(0, Math.round(durationSec));
  if (total < 60) return `${total}s`;
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

const SKY_PHASE_KEYS: Record<SkyPhase, keyof Copy> = {
  day: "skyDay",
  civil: "skyCivilTwilight",
  nautical: "skyNauticalTwilight",
  astronomical: "skyAstronomicalTwilight",
  night: "skyNight"
};

type AnalysisPanelProps = {
  records?: ReadonlyMap<string, PrimaryCandidate>;
  t: Copy;
  collapsed?: boolean;
  onToggle?: (panelId: CollapsiblePanelId) => void;
  compareNoradId?: string | null;
  onToggleCompare?: (noradId: string) => void;
  onJumpToTca?: (hit: RendezvousScanHit) => void;
  analysisTab: AnalysisTab;
  onAnalysisTabChange: (tab: AnalysisTab) => void;
  selectedObject: PropagatedObject | null;
  selectedRecord: PrimaryCandidate | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  primaryQuery: string;
  onPrimaryQueryChange: (value: string) => void;
  primaryCandidates: PrimaryCandidate[];
  rendezvousWindowHours: number;
  onRendezvousWindowHoursChange: (hours: number) => void;
  rendezvousMaxMissKm: number;
  onRendezvousMaxMissKmChange: (km: number) => void;
  rendezvousTypeFilter: "all" | ObjectClass;
  onRendezvousTypeFilterChange: (value: "all" | ObjectClass) => void;
  rendezvousHits: RendezvousScanHit[];
  rendezvousScanning: boolean;
  scanError: string | null;
  scanProgress: number;
  scanAnchor: Date | null;
  expandedHitKey: string | null;
  onExpandedHitKeyChange: (key: string | null) => void;
  onRescan: () => void;
  observerLat: number;
  observerLon: number;
  onObserverLatChange: (value: number) => void;
  onObserverLonChange: (value: number) => void;
  minElevationDeg: number;
  onMinElevationDegChange: (value: number) => void;
  locating: boolean;
  locationError: string | null;
  onRequestLocation: () => void;
  passes: PassWindow[];
  observerSunElevationDeg?: number | null;
  locale?: Locale;
  store?: SceneStore | null;
  sceneTime?: Date;
  passWindowHours?: number;
  onPassWindowHoursChange?: (hours: number) => void;
  onJumpToPass?: (pass: PassWindow) => void;
  frequencyMhz?: string;
  tonightRows?: TonightRow[];
  tonightLoading?: boolean;
  tonightError?: string | null;
  tonightHasTargets?: boolean;
  onJumpToTonightPass?: (item: PassPlanItem) => void;
};

export const AnalysisPanel = memo(function AnalysisPanel({
  records,
  t,
  collapsed = false,
  onToggle,
  compareNoradId = null,
  onToggleCompare,
  onJumpToTca,
  analysisTab,
  onAnalysisTabChange,
  selectedObject,
  selectedRecord,
  selectedId,
  onSelect,
  primaryQuery,
  onPrimaryQueryChange,
  primaryCandidates,
  rendezvousWindowHours,
  onRendezvousWindowHoursChange,
  rendezvousMaxMissKm,
  onRendezvousMaxMissKmChange,
  rendezvousTypeFilter,
  onRendezvousTypeFilterChange,
  rendezvousHits,
  rendezvousScanning,
  scanError,
  scanProgress,
  scanAnchor,
  expandedHitKey,
  onExpandedHitKeyChange,
  onRescan,
  observerLat,
  observerLon,
  onObserverLatChange,
  onObserverLonChange,
  minElevationDeg,
  onMinElevationDegChange,
  locating,
  locationError,
  onRequestLocation,
  passes,
  observerSunElevationDeg = null,
  locale = "zh",
  store = null,
  sceneTime,
  passWindowHours = 48,
  onPassWindowHoursChange,
  onJumpToPass,
  frequencyMhz = "",
  tonightRows = [],
  tonightLoading = false,
  tonightError = null,
  tonightHasTargets = false,
  onJumpToTonightPass
}: AnalysisPanelProps) {
  const [visibleOnly, setVisibleOnly] = usePersistentState<boolean>(
    VISIBLE_PASSES_ONLY_KEY,
    false
  );
  const [expandedPassKey, setExpandedPassKey] = useState<string | null>(null);
  const [lab, setLab] = useState<LabSelection | null>(null);
  const shownPasses = visibleOnly ? passes.filter((pass) => pass.visible) : passes;
  const observerSite = useMemo(
    () => ({ latitudeDeg: observerLat, longitudeDeg: observerLon }),
    [observerLat, observerLon]
  );
  const frequencyHz = Number(frequencyMhz.replace(",", ".")) * 1e6;
  const hasFrequency = Number.isFinite(frequencyHz) && frequencyHz > 0;

  // Conjunction result controls are view-only: the worker already scanned the
  // chosen class/window/threshold, so sorting and text filtering stay instant.
  const [hitSort, setHitSort] = useState<"miss" | "time" | "speed" | "current">("miss");
  const [hitQuery, setHitQuery] = useState("");
  const shownHits = useMemo(() => {
    const needle = hitQuery.trim().toLowerCase();
    const rows = needle
      ? rendezvousHits.filter(
          (hit) => hit.name.toLowerCase().includes(needle) || hit.noradId.includes(needle)
        )
      : [...rendezvousHits];
    const value = (hit: RendezvousScanHit) => {
      switch (hitSort) {
        case "time":
          return Date.parse(hit.closestAt);
        case "speed":
          return hit.relativeSpeedKmS;
        case "current":
          return hit.currentDistanceKm ?? Number.POSITIVE_INFINITY;
        default:
          return hit.missDistanceKm;
      }
    };
    rows.sort((a, b) => {
      const diff = value(a) - value(b);
      if (Number.isFinite(diff) && diff !== 0) return hitSort === "speed" ? -diff : diff;
      return a.missDistanceKm - b.missDistanceKm;
    });
    return rows;
  }, [rendezvousHits, hitQuery, hitSort]);

  return (
    <PanelSection
      panelId="analysis"
      className="analysis-panel"
      collapsed={collapsed}
      onToggle={onToggle}
      t={t}
      label={t.analysis}
      title={
        <>
          <Radar size={16} />
          <span>{t.analysis}</span>
        </>
      }
    >
      {!collapsed ? (
        <>
          <div className="segmented analysis-tabs">
            <button
              type="button"
              className={analysisTab === "rendezvous" ? "active" : ""}
              aria-pressed={analysisTab === "rendezvous"}
              onClick={() => onAnalysisTabChange("rendezvous")}
            >
              <Radar size={14} /> {t.rendezvous}
            </button>
            <button
              type="button"
              className={analysisTab === "passes" ? "active" : ""}
              aria-pressed={analysisTab === "passes"}
              onClick={() => onAnalysisTabChange("passes")}
            >
              <Telescope size={14} /> {t.passes}
            </button>
            <button
              type="button"
              className={analysisTab === "sky" ? "active" : ""}
              aria-pressed={analysisTab === "sky"}
              onClick={() => onAnalysisTabChange("sky")}
            >
              <Eye size={14} /> {t.skyNow}
            </button>
            <button
              type="button"
              className={analysisTab === "tonight" ? "active" : ""}
              aria-pressed={analysisTab === "tonight"}
              onClick={() => onAnalysisTabChange("tonight")}
            >
              <Sparkles size={14} /> {t.tonight}
            </button>
          </div>

          {analysisTab === "rendezvous" ? (
            <div className="rendezvous-body">
              <div className="lab-launch">
                <button type="button" className="mini-button" style={{flexBasis:"100%"}} onClick={() => setLab({mode:"research"})}>
                  {locale === "zh" ? "自主避碰 · MPC 实验" : "Autopilot · MPC experiments"}
                </button>
                <button type="button" className="mini-button" onClick={() => setLab({mode:"covariance"})}>
                  {locale === "zh" ? "协方差椭球" : "Covariance"}
                </button>
                <button type="button" className="mini-button" onClick={() => setLab({mode:"maneuver"})}>
                  {locale === "zh" ? "避碰回放" : "Maneuver replay"}
                </button>
              </div>
              {lab && <OrbitLab selection={lab} locale={locale} onClose={() => setLab(null)} />}
              <div className="mini-field">
                <span>{t.primaryTarget}</span>
                <strong>{selectedObject?.name ?? t.needSelection}</strong>
              </div>
              <div className="search-box compact-search">
                <Search size={15} />
                <input
                  type="search"
                  value={primaryQuery}
                  onChange={(event) => onPrimaryQueryChange(event.target.value)}
                  placeholder={t.searchTarget}
                  aria-label={t.searchTarget}
                />
              </div>
              {primaryCandidates.length > 0 ? (
                <div className="candidate-list">
                  {primaryCandidates.map((row) => {
                    const id = String(row.record.NORAD_CAT_ID);
                    return (
                      <button
                        key={`${row.groupId}-${id}`}
                        className={clsx("candidate-item", selectedId === id && "active")}
                        type="button"
                        onClick={() => {
                          onSelect(id);
                          onPrimaryQueryChange("");
                        }}
                      >
                        <span>{row.record.OBJECT_NAME}</span>
                        <small>{id}</small>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <small>{t.rendezvousScanHint}</small>
              <label className="window-row">
                <span>{t.analysisWindow}</span>
                <select
                  value={rendezvousWindowHours}
                  onChange={(event) => onRendezvousWindowHoursChange(Number(event.target.value))}
                >
                  {[6, 12, 24, 48, 72].map((hours) => (
                    <option key={hours} value={hours}>
                      {hours} {t.hoursShort}
                    </option>
                  ))}
                </select>
              </label>
              <label className="window-row">
                <span>{t.maxMissDistance}</span>
                <select
                  value={rendezvousMaxMissKm}
                  onChange={(event) => onRendezvousMaxMissKmChange(Number(event.target.value))}
                >
                  {[5, 10, 25, 50, 100, 200].map((km) => (
                    <option key={km} value={km}>
                      {km} km
                    </option>
                  ))}
                </select>
              </label>
              <label className="window-row">
                <span>{t.secondaryClass}</span>
                <select
                  value={rendezvousTypeFilter}
                  onChange={(event) =>
                    onRendezvousTypeFilterChange(event.target.value as "all" | ObjectClass)
                  }
                >
                  <option value="all">{t.all}</option>
                  {(["payload", "debris", "rocket", "unknown"] as const).map((type) => (
                    <option key={type} value={type}>
                      {t[type]}
                    </option>
                  ))}
                </select>
              </label>
              <div className="scan-action-row">
                <button
                  className="text-button scan-button"
                  type="button"
                  onClick={onRescan}
                  disabled={!selectedRecord || rendezvousScanning}
                >
                  {rendezvousScanning ? (
                    <Loader2 className="spin" size={14} />
                  ) : (
                    <Radar size={14} />
                  )}
                  {rendezvousScanning ? t.rendezvousScanning : t.rescan}
                </button>
                {scanAnchor ? (
                  <small className="scan-anchor" title={t.scanAnchor}>
                    {formatDateTimeShort(scanAnchor)}
                  </small>
                ) : null}
              </div>
              {rendezvousScanning ? (
                <div
                  className="scan-progress"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(scanProgress * 100)}
                >
                  <span
                    className="scan-progress-bar"
                    style={{ width: `${Math.max(2, scanProgress * 100)}%` }}
                  />
                </div>
              ) : null}
              <div className="status-row">
                <span>{rendezvousScanning ? t.scanProgress : t.scanResultsCount}</span>
                <strong>
                  {rendezvousScanning
                    ? `${Math.round(scanProgress * 100)}%`
                    : shownHits.length === rendezvousHits.length
                      ? formatNumber(rendezvousHits.length)
                      : `${formatNumber(shownHits.length)} / ${formatNumber(rendezvousHits.length)}`}
                </strong>
              </div>
              {scanError ? (
                <p className="error-text" role="alert">
                  {t.scanFailed}: {scanError}
                </p>
              ) : null}
              {rendezvousHits.length > 0 ? (
                <div className="hit-toolbar">
                  <div className="search-box compact-search">
                    <Search size={14} />
                    <input
                      type="search"
                      value={hitQuery}
                      onChange={(event) => setHitQuery(event.target.value)}
                      placeholder={t.filterHits}
                      aria-label={t.filterHits}
                    />
                  </div>
                  <div className="hit-controls">
                    <label className="window-row">
                      <span>{t.sortBy}</span>
                      <select
                        value={hitSort}
                        onChange={(event) =>
                          setHitSort(event.target.value as "miss" | "time" | "speed" | "current")
                        }
                      >
                        <option value="miss">{t.sortByMiss}</option>
                        <option value="time">{t.sortByTime}</option>
                        <option value="speed">{t.sortBySpeed}</option>
                        <option value="current">{t.currentSeparation}</option>
                      </select>
                    </label>
                    <button
                      className="mini-button"
                      type="button"
                      disabled={shownHits.length === 0}
                      onClick={() =>
                        downloadCsv(
                          `orbital-field-conjunctions-${safeFilename(selectedObject?.name ?? selectedRecord?.record.OBJECT_NAME ?? "primary")}-${csvTimestamp()}.csv`,
                          buildRendezvousCsv(shownHits)
                        )
                      }
                    >
                      {t.exportCsv}
                    </button>
                  </div>
                </div>
              ) : null}
              {!selectedRecord ? (
                <p className="empty-state">{t.needSelection}</p>
              ) : scanError ? null : rendezvousHits.length === 0 ? (
                rendezvousScanning ? null : <p className="empty-state">{t.noRendezvous}</p>
              ) : shownHits.length === 0 ? (
                <p className="empty-state">{t.noRendezvousMatches}</p>
              ) : (
                <ul className="pass-list">
                  {shownHits.map((hit) => {
                    const key = `${hit.groupId}-${hit.noradId}`;
                    const secondary = records?.get(hit.noradId)?.record;
                    const expanded = expandedHitKey === key;
                    return (
                      <li key={key} className="pass-row hit-row">
                        <div className="hit-row-head">
                          <button
                            type="button"
                            className="hit-row-toggle"
                            aria-expanded={expanded}
                            aria-label={expanded ? t.collapsePanel : t.expandPanel}
                            onClick={() => onExpandedHitKeyChange(expanded ? null : key)}
                          >
                            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </button>
                          <button
                            type="button"
                            className="hit-row-summary"
                            onClick={() => onSelect(hit.noradId)}
                          >
                            <strong>{hit.name}</strong>
                            <span>{formatNumber(hit.missDistanceKm, 1)} km</span>
                          </button>
                        </div>
                        {expanded ? (
                          <div className="pass-row-body hit-row-body">
                            <span>
                              {t.closestApproach} {formatDateTimeShort(hit.closestAt)}
                            </span>
                            {hit.closestLatitudeDeg !== null &&
                            hit.closestLongitudeDeg !== null ? (
                              <span>
                                {hit.closestLatitudeDeg.toFixed(2)}°,{" "}
                                {hit.closestLongitudeDeg.toFixed(2)}°
                                {hit.closestAltitudeKm !== null
                                  ? ` · ${formatNumber(hit.closestAltitudeKm, 0)} km`
                                  : ""}
                              </span>
                            ) : null}
                            <span>
                              {t.relativeSpeed} {hit.relativeSpeedKmS.toFixed(2)} km/s
                            </span>
                            <span>
                              {t.currentSeparation}{" "}
                              {hit.currentDistanceKm === null
                                ? "—"
                                : `${formatNumber(hit.currentDistanceKm, 0)} km`}
                            </span>
                            {hit.frame ? <EncounterDetails frame={hit.frame} t={t} /> : null}
                            {secondary || onJumpToTca || onToggleCompare ? (
                              <div className="hit-actions">
                                {secondary && selectedRecord && (
                                  <button type="button" className="mini-button"
                                    onClick={() => setLab({mode:"encounter",primary:selectedRecord.record,secondary,hit})}>
                                    {locale === "zh" ? "双星三维交会" : "3D encounter"}
                                  </button>
                                )}
                                {onJumpToTca ? (
                                  <button
                                    className="mini-button"
                                    type="button"
                                    onClick={() => onJumpToTca(hit)}
                                  >
                                    {t.jumpToTca}
                                  </button>
                                ) : null}
                                {onToggleCompare ? (
                                  <button
                                    className="mini-button"
                                    type="button"
                                    aria-pressed={compareNoradId === hit.noradId}
                                    onClick={() => onToggleCompare(hit.noradId)}
                                  >
                                    {compareNoradId === hit.noradId
                                      ? t.clearCompare
                                      : t.compareOrbit}
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : analysisTab === "passes" ? (
            <div className="passes-body">
              <PlaceSelect
                t={t}
                locale={locale}
                observerLat={observerLat}
                observerLon={observerLon}
                onObserverLatChange={onObserverLatChange}
                onObserverLonChange={onObserverLonChange}
              />
              <div className="observer-row">
                <label>
                  <small>{t.latitudeLabel}</small>
                  <input
                    type="number"
                    step={0.0001}
                    value={observerLat}
                    onChange={(event) => onObserverLatChange(Number(event.target.value))}
                  />
                </label>
                <label>
                  <small>{t.longitudeLabel}</small>
                  <input
                    type="number"
                    step={0.0001}
                    value={observerLon}
                    onChange={(event) => onObserverLonChange(Number(event.target.value))}
                  />
                </label>
                <button
                  type="button"
                  className="text-button"
                  onClick={onRequestLocation}
                  disabled={locating}
                  title={t.useMyLocation}
                >
                  {locating ? t.locating : t.useMyLocation}
                </button>
              </div>
              {typeof observerSunElevationDeg === "number" ? (
                <div className="observer-sky" role="status">
                  <span>{t.sunElevationLabel}</span>
                  <strong>
                    {observerSunElevationDeg.toFixed(1)}° ·{" "}
                    {t[SKY_PHASE_KEYS[skyPhaseForSunElevation(observerSunElevationDeg)]]}
                  </strong>
                </div>
              ) : null}
              <label className="window-row">
                <span>{t.minElevation}</span>
                <select
                  value={minElevationDeg}
                  onChange={(event) => onMinElevationDegChange(Number(event.target.value))}
                >
                  {[0, 5, 10, 20, 30].map((deg) => (
                    <option key={deg} value={deg}>
                      {deg} deg
                    </option>
                  ))}
                </select>
              </label>
              <label className="window-row">
                <span>{t.analysisWindow}</span>
                <select
                  value={passWindowHours}
                  onChange={(event) => onPassWindowHoursChange?.(Number(event.target.value))}
                >
                  {[24, 48, 168].map((hours) => (
                    <option key={hours} value={hours}>
                      {hours >= 48
                        ? `${hours / 24} ${t.unitDay}`
                        : `${hours} ${t.hoursShort}`}
                    </option>
                  ))}
                </select>
              </label>
              {locationError ? <p className="error-text">{locationError}</p> : null}
              {!selectedRecord ? (
                <p className="empty-state">{t.needSelection}</p>
              ) : passes.length === 0 ? (
                <p className="empty-state">{t.noPasses}</p>
              ) : (
                <>
                  <div className="passes-toolbar">
                    <label className="window-row visible-only-row">
                      <span>{t.visiblePassesOnly}</span>
                      <input
                        type="checkbox"
                        checked={visibleOnly}
                        onChange={(event) => setVisibleOnly(event.target.checked)}
                      />
                    </label>
                    <button
                      className="mini-button"
                      type="button"
                      disabled={passes.length === 0}
                      onClick={() =>
                        downloadCsv(
                          `orbital-field-passes-${safeFilename(selectedObject?.name ?? selectedRecord?.record.OBJECT_NAME ?? "object")}-${csvTimestamp()}.csv`,
                          buildPassesCsv(passes)
                        )
                      }
                    >
                      {t.exportCsv}
                    </button>
                    <button
                      className="mini-button"
                      type="button"
                      disabled={shownPasses.length === 0}
                      onClick={() => {
                        const objectName =
                          selectedObject?.name ??
                          selectedRecord?.record.OBJECT_NAME ??
                          "object";
                        const events = shownPasses.map((pass) => ({
                          objectName,
                          noradId: selectedObject?.noradId ?? String(selectedRecord?.record.NORAD_CAT_ID ?? ""),
                          pass
                        }));
                        downloadIcs(
                          `orbital-field-passes-${safeFilename(objectName)}-${csvTimestamp()}.ics`,
                          buildPassesIcs(events, {
                            calendarName: `${objectName} · ${t.passes}`,
                            alarmMinutes: 10,
                            describe: (event) => passIcsDescribe(t, event),
                            location: `${observerLat.toFixed(4)}, ${observerLon.toFixed(4)}`
                          })
                        );
                      }}
                    >
                      {t.exportIcs}
                    </button>
                  </div>
                  {shownPasses.length === 0 ? (
                    <p className="empty-state">{t.noPasses}</p>
                  ) : (
                    <ul className="pass-list">
                      {shownPasses.map((pass) => {
                        const expanded = expandedPassKey === pass.startAt;
                        const dopplerReading = (iso: string) => {
                          if (!hasFrequency || !selectedRecord) return null;
                          const ms = Date.parse(iso);
                          if (!Number.isFinite(ms)) return null;
                          const look = lookAnglesAt(selectedRecord.record, observerSite, new Date(ms));
                          return look ? dopplerShiftHz(frequencyHz, look.rangeRateKmS) : null;
                        };
                        const doppler =
                          expanded && hasFrequency && selectedRecord
                            ? {
                                rise: dopplerReading(pass.visibleStartAt ?? pass.startAt),
                                peak: dopplerReading(pass.peakAt),
                                set: dopplerReading(pass.visibleEndAt ?? pass.endAt)
                              }
                            : null;
                        const passMagnitude = selectedRecord
                          ? estimatePassMagnitude(selectedRecord.record, observerSite, pass)
                          : null;
                        return (
                          <li key={pass.startAt} className="pass-row">
                            <button
                              type="button"
                              className="pass-row-head as-button"
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedPassKey(expanded ? null : pass.startAt)
                              }
                            >
                              <strong>{formatDateTimeShort(pass.startAt)}</strong>
                              <span className="pass-row-head-meta">
                                {pass.visible ? (
                                  <span className="status-pill visible-badge">
                                    {t.visiblePass}
                                  </span>
                                ) : null}
                                {passMagnitude ? (
                                  <span
                                    className="status-pill regime"
                                    title={t.magnitudeEstimateHint}
                                  >
                                    ≈ {formatMagnitude(passMagnitude.magnitude)}
                                  </span>
                                ) : null}
                                <span>{Math.round(pass.peakElevationDeg)} deg</span>
                              </span>
                            </button>
                            <div className="pass-row-body">
                              <span>
                                {t.riseAt} {azimuthToCompass(pass.startAzimuthDeg)}
                              </span>
                              <span>
                                {t.setAt} {azimuthToCompass(pass.endAzimuthDeg)}
                              </span>
                              <span>
                                {t.duration} {formatPassDuration(pass.durationSec)}
                              </span>
                              {typeof pass.sunElevationAtPeakDeg === "number" ? (
                                <span>
                                  {t.sunAtPeak} {pass.sunElevationAtPeakDeg.toFixed(0)}°
                                </span>
                              ) : null}
                            </div>
                            {onJumpToPass ? (
                              <div className="pass-row-actions">
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() => onJumpToPass(pass)}
                                >
                                  {t.jumpToPass}
                                </button>
                              </div>
                            ) : null}
                            {expanded && doppler ? (
                              <div className="pass-doppler">
                                <span>
                                  {t.riseAt}{" "}
                                  {doppler.rise === null ? "-" : formatDopplerShift(doppler.rise)}
                                </span>
                                <span>
                                  {t.peakElevation}{" "}
                                  {doppler.peak === null ? "-" : formatDopplerShift(doppler.peak)}
                                </span>
                                <span>
                                  {t.setAt}{" "}
                                  {doppler.set === null ? "-" : formatDopplerShift(doppler.set)}
                                </span>
                              </div>
                            ) : null}
                            {expanded ? <PassSkyPlot pass={pass} t={t} /> : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
            </div>
          ) : analysisTab === "tonight" ? (
            <TonightPanel
              t={t}
              locale={locale}
              rows={tonightRows}
              loading={tonightLoading}
              error={tonightError}
              hasTargets={tonightHasTargets}
              observerLat={observerLat}
              observerLon={observerLon}
              onObserverLatChange={onObserverLatChange}
              onObserverLonChange={onObserverLonChange}
              minElevationDeg={minElevationDeg}
              onMinElevationDegChange={onMinElevationDegChange}
              locating={locating}
              locationError={locationError}
              onRequestLocation={onRequestLocation}
              onJumpToPass={(item) => onJumpToTonightPass?.(item)}
            />
          ) : store ? (
            <SkyNowPanel
              t={t}
              locale={locale}
              store={store}
              observer={observerSite}
              observerLat={observerLat}
              observerLon={observerLon}
              onObserverLatChange={onObserverLatChange}
              onObserverLonChange={onObserverLonChange}
              minElevationDeg={minElevationDeg}
              onMinElevationDegChange={onMinElevationDegChange}
              locating={locating}
              locationError={locationError}
              onRequestLocation={onRequestLocation}
              sceneTime={sceneTime ?? new Date()}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          ) : null}
        </>
      ) : null}
    </PanelSection>
  );
});

export { SelectedPanel } from "./SelectedPanel";
export type { SelectedPanelProps } from "./SelectedPanel";
