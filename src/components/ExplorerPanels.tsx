"use client";

import { Fragment, memo, useMemo } from "react";
import type { CSSProperties } from "react";
import clsx from "clsx";
import {
  AlertTriangle,
  Database,
  Layers,
  Loader2,
  SlidersHorizontal,
  Star,
  StarOff
} from "lucide-react";

import { AVAILABLE_CATALOGS, IS_SNAPSHOT_MODE, snapshotIsStale } from "@/lib/dataAccess";
import { OBJECT_CLASS_COLORS, type PropagatedObject, type OrbitRegime } from "@/lib/orbit";
import { ALL_ORBIT_REGIMES, type PassAlertRule } from "@/lib/explorer-types";
import type { PassPlanItem } from "@/lib/passPlan";
import { azimuthToCompass } from "@/lib/passes";
import { matchObserverPlace } from "@/lib/places";
import { formatDateTimeShort, formatNumber, localizeCatalogError } from "@/lib/explorer-utils";
import type { Copy, Locale } from "@/lib/i18n";
import type { ObserverLocationState } from "@/hooks/useOrbitAnalysis";
import { summarizeCatalog } from "@/lib/insights";
import type {
  CatalogSummary,
  ClassFilter,
  CollapsiblePanelId,
  LoadedGroup,
  RecordMeta
} from "@/lib/explorer-types";

import { PanelSection } from "./ExplorerChrome";
import { ObserverFields } from "./ObserverFields";

type CatalogPanelProps = {
  t: Copy;
  locale: Locale;
  collapsed?: boolean;
  onToggle?: (panelId: CollapsiblePanelId) => void;
  catalogs: CatalogSummary[];
  loadedGroups: Record<string, LoadedGroup>;
  loadingGroups: Record<string, boolean>;
  loadErrors: Record<string, string>;
  catalogError: string | null;
  dataNowMs: number;
  onToggleGroup: (groupId: string) => void;
  onLoadAll: () => void;
  onUnloadAll: () => void;
  /** Render only the list, without the panel header. Used inside a drawer page. */
  bare?: boolean;
};

export const CatalogPanel = memo(function CatalogPanel({
  t,
  locale,
  collapsed = false,
  onToggle,
  catalogs,
  loadedGroups,
  loadingGroups,
  loadErrors,
  catalogError,
  dataNowMs,
  onToggleGroup,
  onLoadAll,
  onUnloadAll,
  bare = false
}: CatalogPanelProps) {
  const loadedGroupCount = catalogs.filter((catalog) => loadedGroups[catalog.id]).length;
  const busyGroupCount = catalogs.filter((catalog) => loadingGroups[catalog.id]).length;

  const content = (
    <>
      {IS_SNAPSHOT_MODE ? <p className="empty-state">{t.snapshotHint}</p> : null}
      {catalogError ? (
        <p className="error-text" role="alert">
          {t.fetchError}: <span title={catalogError}>{localizeCatalogError(t, catalogError)}</span>
        </p>
      ) : null}
      {Object.entries(loadErrors).map(([groupId, error]) => (
        <p key={groupId} className="error-text" role="alert">
          {AVAILABLE_CATALOGS.find((catalog) => catalog.id === groupId)?.label[locale]}:{" "}
          <span title={error}>{localizeCatalogError(t, error)}</span>
        </p>
      ))}
      {busyGroupCount > 0 ? (
        <div className="load-progress" role="status" aria-live="polite">
          <span
            className="load-progress-bar"
            style={{ width: `${(loadedGroupCount / catalogs.length) * 100}%` }}
          />
          <small>{t.loading} {loadedGroupCount}/{catalogs.length}</small>
        </div>
      ) : null}
      {!collapsed ? (
        <div className="catalog-list">
          {catalogs.map((catalog) => {
            const loaded = loadedGroups[catalog.id];
            const loading = loadingGroups[catalog.id];
            const error = loadErrors[catalog.id] ?? loaded?.error;
            const fetchedAt = loaded?.fetchedAt ?? catalog.fetchedAt;
            return (
              <button
                key={catalog.id}
                className={clsx("catalog-item", loaded && "active", loading && "pending")}
                onClick={() => onToggleGroup(catalog.id)}
                type="button"
                disabled={loading}
                title={loaded ? t.unload : t.load}
                aria-pressed={Boolean(loaded)}
                style={{ "--group-color": catalog.color } as CSSProperties}
              >
                <span>
                  <span className="catalog-label">
                    <strong>{catalog.label[locale]}</strong>
                  </span>
                  <small>{catalog.description[locale]}</small>
                  {IS_SNAPSHOT_MODE && fetchedAt ? (
                    <small>
                      {t.dataFetchedAt}:{" "}
                      <time dateTime={fetchedAt}>{formatDateTimeShort(fetchedAt)}</time>
                    </small>
                  ) : null}
                </span>
                <span className="catalog-meta" aria-busy={Boolean(loading)}>
                  <span className="catalog-state">
                    {loading ? <Loader2 className="spin" size={13} /> : loaded ? t.loaded : t.load}
                    {error ? <AlertTriangle size={13} /> : null}
                  </span>
                  <small>
                    {loaded?.records.length ?? catalog.cachedCount ?? 0} {t.objects}
                  </small>
                  {IS_SNAPSHOT_MODE && fetchedAt && snapshotIsStale(loaded ?? catalog, dataNowMs) ? (
                    <small>{t.snapshotStale}</small>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );

  if (bare) return content;

  return (
    <PanelSection
      panelId="catalogs"
      className="catalog-panel"
      collapsed={collapsed}
      onToggle={onToggle}
      t={t}
      label={t.catalogs}
      title={
        <>
          <Layers size={16} />
          <span>{t.catalogs}</span>
          <small className="panel-count">
            {loadedGroupCount}/{catalogs.length}
          </small>
        </>
      }
      actions={
        <>
          <button
            className="mini-button"
            type="button"
            onClick={onLoadAll}
            disabled={busyGroupCount > 0 || loadedGroupCount === catalogs.length}
            title={t.loadAll}
          >
            {t.loadAll}
          </button>
          <button
            className="mini-button"
            type="button"
            onClick={onUnloadAll}
            disabled={loadedGroupCount === 0 && busyGroupCount === 0}
            title={t.unloadAll}
          >
            {t.unloadAll}
          </button>
        </>
      }
    >
      {content}
    </PanelSection>
  );
});


type FilterPanelProps = {
  t: Copy;
  collapsed?: boolean;
  onToggle?: (panelId: CollapsiblePanelId) => void;
  classFilter: ClassFilter;
  onClassFilterChange: (value: ClassFilter) => void;
  showDebris: boolean;
  onShowDebrisChange: (value: boolean) => void;
  altitudeMin: number;
  altitudeMax: number;
  onAltitudeMinChange: (value: number) => void;
  onAltitudeMaxChange: (value: number) => void;
  regimes?: OrbitRegime[];
  onToggleRegime?: (regime: OrbitRegime) => void;
  ssoOnly?: boolean;
  onSsoOnlyChange?: (value: boolean) => void;
  inclinationMin?: number;
  inclinationMax?: number;
  onInclinationMinChange?: (value: number) => void;
  onInclinationMaxChange?: (value: number) => void;
  launchYearMin?: number | null;
  launchYearMax?: number | null;
  onLaunchYearMinChange?: (value: number | null) => void;
  onLaunchYearMaxChange?: (value: number | null) => void;
  availableLaunchYears?: { min: number; max: number } | null;
  onResetFilters?: () => void;
};

const REGIME_LABEL_KEYS: Record<OrbitRegime, keyof Copy> = {
  LEO: "regimeLeo",
  MEO: "regimeMeo",
  GEO: "regimeGeo",
  HEO: "regimeHeo"
};

const CLASS_KEYS = ["payload", "debris", "rocket", "unknown"] as const;
const REGIME_KEYS = ["LEO", "MEO", "GEO", "HEO"] as const;

function launchYearOptions(range: { min: number; max: number } | null | undefined) {
  if (!range) return [];
  const years: number[] = [];
  for (let year = range.max; year >= range.min; year -= 1) years.push(year);
  return years;
}

export function FilterPanel({
  t,
  collapsed = false,
  onToggle,
  classFilter,
  onClassFilterChange,
  showDebris,
  onShowDebrisChange,
  altitudeMin,
  altitudeMax,
  onAltitudeMinChange,
  onAltitudeMaxChange,
  regimes = ALL_ORBIT_REGIMES,
  onToggleRegime,
  ssoOnly = false,
  onSsoOnlyChange,
  inclinationMin = 0,
  inclinationMax = 180,
  onInclinationMinChange,
  onInclinationMaxChange,
  launchYearMin = null,
  launchYearMax = null,
  onLaunchYearMinChange,
  onLaunchYearMaxChange,
  availableLaunchYears = null,
  onResetFilters
}: FilterPanelProps) {
  const years = launchYearOptions(availableLaunchYears);
  return (
    <PanelSection
      panelId="filters"
      className="filter-panel"
      collapsed={collapsed}
      onToggle={onToggle}
      t={t}
      label={t.filter}
      title={
        <>
          <SlidersHorizontal size={16} />
          <span>{t.filter}</span>
        </>
      }
    >
      {!collapsed ? (
        <div className="filter-body">
          <div className="segmented">
            {(["all", "payload", "debris", "rocket", "unknown"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={classFilter === value ? "active" : ""}
                onClick={() => onClassFilterChange(value)}
              >
                {t[value]}
              </button>
            ))}
          </div>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={showDebris}
              onChange={(event) => onShowDebrisChange(event.target.checked)}
            />
            <span>{t.showDebris}</span>
          </label>
          <div className="dual-range">
            <span>{t.altitude} (km)</span>
            <label>
              <small>{t.minLabel}</small>
              <input
                type="number"
                value={altitudeMin}
                min={0}
                max={altitudeMax}
                step={50}
                onChange={(event) => onAltitudeMinChange(Number(event.target.value))}
              />
            </label>
            <label>
              <small>{t.maxLabel}</small>
              <input
                type="number"
                value={altitudeMax}
                min={altitudeMin}
                step={50}
                onChange={(event) => onAltitudeMaxChange(Number(event.target.value))}
              />
            </label>
          </div>

          <div className="filter-group" role="group" aria-label={t.regimes}>
            <span>{t.regimes}</span>
            <div className="segmented">
              {ALL_ORBIT_REGIMES.map((regime) => (
                <button
                  key={regime}
                  type="button"
                  className={regimes.includes(regime) ? "active" : ""}
                  aria-pressed={regimes.includes(regime)}
                  onClick={() => onToggleRegime?.(regime)}
                >
                  {t[REGIME_LABEL_KEYS[regime]]}
                </button>
              ))}
            </div>
          </div>

          <label className="toggle-row">
            <input
              type="checkbox"
              checked={ssoOnly}
              onChange={(event) => onSsoOnlyChange?.(event.target.checked)}
            />
            <span>{t.ssoOnly}</span>
          </label>

          <div className="dual-range">
            <span>{t.inclinationRange} (°)</span>
            <label>
              <small>{t.minLabel}</small>
              <input
                type="number"
                value={inclinationMin}
                min={0}
                max={inclinationMax}
                step={1}
                onChange={(event) => onInclinationMinChange?.(Number(event.target.value))}
              />
            </label>
            <label>
              <small>{t.maxLabel}</small>
              <input
                type="number"
                value={inclinationMax}
                min={inclinationMin}
                max={180}
                step={1}
                onChange={(event) => onInclinationMaxChange?.(Number(event.target.value))}
              />
            </label>
          </div>

          <div className="dual-range">
            <span>{t.launchYear}</span>
            <label>
              <small>{t.minLabel}</small>
              <select
                value={launchYearMin ?? ""}
                disabled={years.length === 0}
                onChange={(event) =>
                  onLaunchYearMinChange?.(event.target.value ? Number(event.target.value) : null)}
              >
                <option value="">{t.anyYear}</option>
                {years.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </label>
            <label>
              <small>{t.maxLabel}</small>
              <select
                value={launchYearMax ?? ""}
                disabled={years.length === 0}
                onChange={(event) =>
                  onLaunchYearMaxChange?.(event.target.value ? Number(event.target.value) : null)}
              >
                <option value="">{t.anyYear}</option>
                {years.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </label>
          </div>

          <button className="mini-button filter-reset" type="button" onClick={onResetFilters}>
            {t.resetFilters}
          </button>
        </div>
      ) : null}
    </PanelSection>
  );
}

type StatusPanelProps = {
  t: Copy;
  locale: Locale;
  collapsed?: boolean;
  onToggle?: (panelId: CollapsiblePanelId) => void;
  loadedGroups: Record<string, LoadedGroup>;
  loadErrors: Record<string, string>;
  dataNowMs: number;
  /** Indexed record metadata for the catalog overview (optional in fixtures). */
  records?: readonly RecordMeta[];
};

export function StatusPanel({
  t,
  locale,
  collapsed = false,
  onToggle,
  loadedGroups,
  loadErrors,
  dataNowMs,
  records
}: StatusPanelProps) {
  // A virtual group (the local custom catalog) has no published snapshot, so
  // it must not be aged or flagged stale here.
  const groups = Object.values(loadedGroups).filter((group) => !group.catalog.virtual);
  const insights = useMemo(
    () => (records && records.length > 0 ? summarizeCatalog(records) : null),
    [records]
  );
  const maxBand = insights
    ? Math.max(1, ...insights.altitudeBands.map((band) => band.count))
    : 1;
  return (
    <PanelSection
      panelId="status"
      className="status-panel"
      collapsed={collapsed}
      onToggle={onToggle}
      t={t}
      label={t.sourceStatus}
      title={
        <>
          <Database size={16} />
          <span>{t.sourceStatus}</span>
        </>
      }
    >
      {!collapsed ? (
        <>
          {insights ? (
            <section className="insights" aria-label={t.catalogInsights}>
              <h3 className="insights-title">
                <span>{t.catalogInsights}</span>
                <small>
                  {formatNumber(insights.total)} {t.objects}
                </small>
              </h3>
              <div className="insight-chips">
                {CLASS_KEYS.map((type) => (
                  <span key={type} className="insight-chip">
                    <span
                      className="legend-dot"
                      style={{ backgroundColor: OBJECT_CLASS_COLORS[type] }}
                      aria-hidden
                    />
                    {t[type]}
                    <strong>{formatNumber(insights.byClass[type])}</strong>
                  </span>
                ))}
              </div>
              <div className="insight-chips">
                {REGIME_KEYS.map((regime) => (
                  <span key={regime} className="insight-chip">
                    {t[REGIME_LABEL_KEYS[regime]]}
                    <strong>{formatNumber(insights.byRegime[regime])}</strong>
                  </span>
                ))}
              </div>
              <div className="insight-subtitle">{t.altitudeDistribution}</div>
              <div className="altitude-bars">
                {insights.altitudeBands.map((band) => (
                  <div
                    key={band.id}
                    className="altitude-bar-row"
                    title={`${band.label}: ${formatNumber(band.count)}`}
                  >
                    <span className="altitude-bar-label">{band.label}</span>
                    <span className="altitude-bar-track">
                      <span
                        className="altitude-bar-fill"
                        style={{
                          width: `${band.count > 0 ? Math.max(2, Math.round((band.count / maxBand) * 100)) : 0}%`
                        }}
                      />
                    </span>
                    <strong>{formatNumber(band.count)}</strong>
                  </div>
                ))}
              </div>
              {insights.topGroups.length ? (
                <>
                  <div className="insight-subtitle">{t.topGroups}</div>
                  <ul className="insight-groups">
                    {insights.topGroups.map((row) => {
                      const catalog = AVAILABLE_CATALOGS.find((item) => item.id === row.groupId);
                      return (
                        <li key={row.groupId}>
                          <span
                            className="legend-dot"
                            style={{ backgroundColor: catalog?.color ?? "#94a3b8" }}
                            aria-hidden
                          />
                          <span>{catalog?.label[locale] ?? row.groupId}</span>
                          <strong>{formatNumber(row.count)}</strong>
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : null}
            </section>
          ) : null}
          {groups.length ? (
            groups.map((group) => (
              <Fragment key={group.catalog.id}>
                <div className="status-row">
                  <span>{group.catalog.label[locale]}</span>
                  <strong>
                    {IS_SNAPSHOT_MODE ? (
                      <>
                        <span>{t.dataSnapshot}</span>
                        {snapshotIsStale(group, dataNowMs) ? (
                          <>
                            {" "}
                            · <span>{t.snapshotStale}</span>
                          </>
                        ) : null}
                      </>
                    ) : group.stale ? (
                      t.stale
                    ) : (
                      t.updated
                    )}
                  </strong>
                </div>
                {IS_SNAPSHOT_MODE && group.fetchedAt ? (
                  <div className="status-row">
                    <span>{t.dataFetchedAt}</span>
                    <time dateTime={group.fetchedAt}>{formatDateTimeShort(group.fetchedAt)}</time>
                  </div>
                ) : null}
                {IS_SNAPSHOT_MODE && group.sourceUpdatedAt ? (
                  <div className="status-row">
                    <span>{t.latestEpoch}</span>
                    <time dateTime={group.sourceUpdatedAt}>
                      {formatDateTimeShort(group.sourceUpdatedAt)}
                    </time>
                  </div>
                ) : null}
                {!IS_SNAPSHOT_MODE && group.source === "bundled" ? (
                  <div className="status-row">
                    <span>{t.bundledSnapshot}</span>
                    <strong>
                      {group.records.length} {t.objects}
                    </strong>
                  </div>
                ) : null}
              </Fragment>
            ))
          ) : (
            <p className="empty-state">{t.loading}</p>
          )}
          {Object.entries(loadErrors).map(([groupId, error]) => (
            <p key={groupId} className="error-text">
              {t.fetchError}: <span title={error}>{localizeCatalogError(t, error)}</span>
            </p>
          ))}
        </>
      ) : null}
    </PanelSection>
  );
}

type WatchlistPanelProps = {
  t: Copy;
  collapsed?: boolean;
  onToggle?: (panelId: CollapsiblePanelId) => void;
  watchlist: string[];
  /** Same order as `watchlist`; `null` means the object is not loaded right now. */
  watchlistObjects: Array<PropagatedObject | null>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggleWatchlist: (id: string) => void;
  /** Upcoming visible passes for the watched objects (next 24 h, wall clock). */
  upcomingPasses?: PassPlanItem[];
  upcomingLoading?: boolean;
  upcomingError?: string | null;
  alertRule?: PassAlertRule;
  notificationPermission?: NotificationPermission | "unsupported";
  onToggleAlerts?: () => void;
  onLeadMinutesChange?: (minutes: number) => void;
  onJumpToPass?: (item: PassPlanItem) => void;
  onExportPassesIcs?: () => void;
  /** Observer location used by the alert rule and the upcoming-pass list. */
  locale?: Locale;
  observer?: Pick<
    ObserverLocationState,
    | "observerLat"
    | "observerLon"
    | "updateObserverLat"
    | "updateObserverLon"
    | "locating"
    | "locationError"
    | "requestLocation"
  >;
};

export function WatchlistPanel({
  t,
  collapsed = false,
  onToggle,
  watchlist,
  watchlistObjects,
  selectedId,
  onSelect,
  onToggleWatchlist,
  upcomingPasses = [],
  upcomingLoading = false,
  upcomingError = null,
  alertRule,
  notificationPermission = "unsupported",
  onToggleAlerts,
  onLeadMinutesChange,
  onJumpToPass,
  onExportPassesIcs,
  locale,
  observer
}: WatchlistPanelProps) {
  const location =
    locale && observer
      ? {
          locale,
          observer,
          place: matchObserverPlace(observer.observerLat, observer.observerLon)
        }
      : null;
  return (
    <PanelSection
      panelId="watchlist"
      className="watchlist-panel"
      collapsed={collapsed}
      onToggle={onToggle}
      t={t}
      label={t.watchlist}
      title={
        <>
          <Star size={16} />
          <span>{t.watchlist}</span>
          <small>({watchlist.length})</small>
        </>
      }
    >
      {!collapsed ? (
        <>
          {watchlist.length === 0 ? (
            <p className="empty-state">{t.watchlistEmpty}</p>
          ) : (
            <div className="candidate-list">
              {watchlistObjects.map((obj, idx) => {
                const id = watchlist[idx];
                if (!obj) {
                  return (
                    <div key={id} className="candidate-item disabled">
                      <span>{id}</span>
                      <button
                        type="button"
                        className="icon-button compact"
                        onClick={() => onToggleWatchlist(id)}
                        title={t.removeFromWatchlist}
                      >
                        <StarOff size={14} />
                      </button>
                    </div>
                  );
                }
                return (
                  <div key={id} className={clsx("candidate-item", selectedId === id && "active")}>
                    <button
                      type="button"
                      className="candidate-summary"
                      onClick={() => onSelect(id)}
                    >
                      <span>{obj.name}</span>
                      <small>
                        {formatNumber(obj.altitudeKm, 0)} km · {obj.speedKmS.toFixed(2)} km/s
                      </small>
                    </button>
                    <button
                      type="button"
                      className="icon-button compact"
                      onClick={() => onToggleWatchlist(id)}
                      title={t.removeFromWatchlist}
                    >
                      <Star size={14} fill="#fbbf24" stroke="#fbbf24" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {onToggleAlerts && alertRule ? (
            <section className="watchlist-alerts" aria-label={t.passAlerts}>
              {location ? (
                <div className="watchlist-location">
                  <div className="watchlist-section-head">
                    <h3 className="elements-title">{t.alertLocation}</h3>
                    <small className="watchlist-location-current">
                      {location.place ? `${location.place.name[location.locale]} · ` : ""}
                      {location.observer.observerLat.toFixed(4)}°,{" "}
                      {location.observer.observerLon.toFixed(4)}°
                    </small>
                  </div>
                  <ObserverFields
                    t={t}
                    locale={location.locale}
                    observerLat={location.observer.observerLat}
                    observerLon={location.observer.observerLon}
                    onObserverLatChange={location.observer.updateObserverLat}
                    onObserverLonChange={location.observer.updateObserverLon}
                    locating={location.observer.locating}
                    locationError={location.observer.locationError}
                    onRequestLocation={location.observer.requestLocation}
                  />
                  <p className="hint-text">{t.alertLocationHint}</p>
                </div>
              ) : null}
              <label className="window-row alert-toggle">
                <span>{t.passAlerts}</span>
                <input
                  type="checkbox"
                  checked={alertRule.enabled}
                  onChange={onToggleAlerts}
                />
              </label>
              {alertRule.enabled ? (
                <>
                  <label className="window-row">
                    <span>{t.alertLeadTime}</span>
                    <select
                      value={alertRule.leadMinutes}
                      onChange={(event) => onLeadMinutesChange?.(Number(event.target.value))}
                    >
                      {[5, 10, 15, 30].map((minutes) => (
                        <option key={minutes} value={minutes}>
                          {minutes} {t.unitMinute}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="hint-text">
                    {notificationPermission === "granted"
                      ? t.passAlertsOn
                      : notificationPermission === "denied"
                        ? t.notificationDenied
                        : notificationPermission === "unsupported"
                          ? t.notificationsUnsupported
                          : t.passAlertsHint}
                  </p>
                </>
              ) : (
                <p className="hint-text">{t.passAlertsHint}</p>
              )}
              {watchlist.length > 0 ? (
                <>
                  <div className="watchlist-section-head">
                    <h3 className="elements-title">{t.upcomingPasses}</h3>
                    <button
                      className="mini-button"
                      type="button"
                      disabled={upcomingPasses.length === 0}
                      onClick={onExportPassesIcs}
                    >
                      {t.exportIcs}
                    </button>
                  </div>
                  {upcomingLoading ? (
                    <p className="hint-text">{t.computingPasses}</p>
                  ) : upcomingError ? (
                    <p className="error-text">
                      {t.passPlanError}: {upcomingError}
                    </p>
                  ) : upcomingPasses.length === 0 ? (
                    <p className="empty-state">{t.noUpcomingPasses}</p>
                  ) : (
                    <ul className="pass-list">
                      {upcomingPasses.map((item) => (
                        <li key={`${item.id}-${item.pass.startAt}`} className="pass-row">
                          <button
                            type="button"
                            className="pass-row-head as-button"
                            onClick={() => onJumpToPass?.(item)}
                            title={t.jumpToPass}
                          >
                            <strong>{item.name}</strong>
                            <span className="pass-row-head-meta">
                              <span>
                                {formatDateTimeShort(
                                  item.pass.visibleStartAt ?? item.pass.startAt
                                )}
                              </span>
                              <span>{Math.round(item.pass.peakElevationDeg)}°</span>
                            </span>
                          </button>
                          <div className="pass-row-body">
                            <span>
                              {t.riseAt} {azimuthToCompass(item.pass.startAzimuthDeg)}
                            </span>
                            <span>
                              {t.setAt} {azimuthToCompass(item.pass.endAzimuthDeg)}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
    </PanelSection>
  );
}
