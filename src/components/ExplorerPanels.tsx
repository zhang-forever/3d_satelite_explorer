"use client";

import { Fragment, memo } from "react";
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
import type { PropagatedObject, OrbitRegime } from "@/lib/orbit";
import { ALL_ORBIT_REGIMES } from "@/lib/explorer-types";
import { formatDateTimeShort, formatNumber, localizeCatalogError } from "@/lib/explorer-utils";
import type { Copy, Locale } from "@/lib/i18n";
import type {
  CatalogSummary,
  ClassFilter,
  CollapsiblePanelId,
  LoadedGroup
} from "@/lib/explorer-types";

import { PanelSection } from "./ExplorerChrome";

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
          <small>{t.loading}</small>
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
            <span>{t.altitude}</span>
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
            <span>{t.inclinationRange}</span>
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
};

export function StatusPanel({
  t,
  locale,
  collapsed = false,
  onToggle,
  loadedGroups,
  loadErrors,
  dataNowMs
}: StatusPanelProps) {
  // A virtual group (the local custom catalog) has no published snapshot, so
  // it must not be aged or flagged stale here.
  const groups = Object.values(loadedGroups).filter((group) => !group.catalog.virtual);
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
};

export function WatchlistPanel({
  t,
  collapsed = false,
  onToggle,
  watchlist,
  watchlistObjects,
  selectedId,
  onSelect,
  onToggleWatchlist
}: WatchlistPanelProps) {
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
        watchlist.length === 0 ? (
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
        )
      ) : null}
    </PanelSection>
  );
}
