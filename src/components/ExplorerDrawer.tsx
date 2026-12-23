"use client";

/**
 * One page of the rail: a header, optional actions, and scrollable content.
 *
 * The drawer bodies live here too so `ExplorerShell` only wires one prop per
 * drawer instead of carrying every panel's prop shape.
 */
import type { ReactNode } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";

import type { CatalogLoaderState } from "@/hooks/useCatalogLoader";
import type { ExplorerFilters } from "@/hooks/useExplorerFilters";
import type { ObserverLocationState, RendezvousScanState } from "@/hooks/useOrbitAnalysis";
import { RENDER_LIMIT, type AnalysisTab, type CatalogSummary } from "@/lib/explorer-types";
import type { Copy, Locale } from "@/lib/i18n";
import { customImportLabels } from "@/lib/i18n";
import type { IlluminationTransition, KeplerianSummary, PropagatedObject, RendezvousScanHit } from "@/lib/orbit";
import type { ObserverLookAngles, PassWindow } from "@/lib/passes";
import type { ObserverObjectLook } from "@/lib/observer";
import type { SceneStore } from "@/lib/sceneStore";
import type { PassPlanItem } from "@/lib/passPlan";
import type { MagnitudeEstimate } from "@/lib/magnitude";
import type { RadioTransmitter, SatcatEntry } from "@/lib/enrichment";
import { formatNumber } from "@/lib/explorer-utils";

import { CustomImportPanel } from "./CustomImportPanel";
import { AnalysisPanel, SelectedPanel, type PrimaryCandidate } from "./ExplorerAnalysis";
import { CatalogPanel, FilterPanel } from "./ExplorerPanels";
import type { TonightRow } from "./TonightPanel";

type ExplorerDrawerProps = {
  title: string;
  closeLabel: string;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
};

export function ExplorerDrawer({
  title,
  closeLabel,
  onClose,
  actions,
  children
}: ExplorerDrawerProps) {
  return (
    <aside className="drawer" aria-label={title}>
      <div className="drawer-header">
        <span className="drawer-title">{title}</span>
        <span className="drawer-actions">
          {actions}
          <button
            className="icon-button compact"
            type="button"
            aria-label={closeLabel}
            title={closeLabel}
            onClick={onClose}
          >
            ✕
          </button>
        </span>
      </div>
      <div className="drawer-body">{children}</div>
    </aside>
  );
}

type CatalogDrawerProps = {
  t: Copy;
  locale: Locale;
  dataNowMs: number;
  loader: CatalogLoaderState;
  catalogs: CatalogSummary[];
  onSelectObject: (id: string) => void;
};

export function CatalogDrawer({
  t,
  locale,
  dataNowMs,
  loader,
  catalogs,
  onSelectObject
}: CatalogDrawerProps) {
  return (
    <>
      <CatalogPanel
        t={t}
        locale={locale}
        bare
        catalogs={catalogs}
        loadedGroups={loader.loadedGroups}
        loadingGroups={loader.loadingGroups}
        loadErrors={loader.loadErrors}
        catalogError={loader.catalogError}
        dataNowMs={dataNowMs}
        onToggleGroup={loader.toggleGroup}
        onLoadAll={loader.loadAllGroups}
        onUnloadAll={loader.unloadAllGroups}
      />
      <CustomImportPanel
        className="custom-import-panel"
        records={loader.customRecords}
        onImport={loader.importCustomRecords}
        onRemove={loader.removeCustomRecord}
        onClear={loader.clearCustomRecords}
        onSelectObject={onSelectObject}
        labels={customImportLabels(t)}
      />
    </>
  );
}

type FilterDrawerProps = {
  t: Copy;
  filters: ExplorerFilters;
  visibleCount?: number;
  indexedCount?: number;
};

export function FilterDrawer({ t, filters, visibleCount, indexedCount }: FilterDrawerProps) {
  return (
    <>
      {visibleCount !== undefined && indexedCount !== undefined ? (
        <p className="filter-summary" role="status">
          <span>{t.showingCount}</span>
          <strong>{formatNumber(visibleCount)}</strong>
          <span>/ {formatNumber(indexedCount)} {t.objects}</span>
        </p>
      ) : null}
      <label className="window-row">
        <span>{t.drawLimit}</span>
        <select value={filters.renderLimit} aria-describedby="draw-limit-hint"
          onChange={(event) => filters.setRenderLimit(Number(event.target.value))}>
          {[10_000, RENDER_LIMIT, 50_000].map((limit) => (
            <option key={limit} value={limit}>{formatNumber(limit)}</option>
          ))}
        </select>
      </label>
      <small id="draw-limit-hint">{t.drawHint}</small>
      <FilterPanel
        t={t}
        classFilter={filters.classFilter}
        onClassFilterChange={filters.setClassFilter}
        showDebris={filters.showDebris}
        onShowDebrisChange={filters.setShowDebris}
        altitudeMin={filters.altitudeMin}
        altitudeMax={filters.altitudeMax}
        onAltitudeMinChange={filters.updateAltitudeMin}
        onAltitudeMaxChange={filters.updateAltitudeMax}
        regimes={filters.regimes}
        onToggleRegime={filters.toggleRegime}
        ssoOnly={filters.ssoOnly}
        onSsoOnlyChange={filters.setSsoOnly}
        inclinationMin={filters.inclinationMin}
        inclinationMax={filters.inclinationMax}
        onInclinationMinChange={filters.updateInclinationMin}
        onInclinationMaxChange={filters.updateInclinationMax}
        launchYearMin={filters.launchYearMin}
        launchYearMax={filters.launchYearMax}
        onLaunchYearMinChange={filters.updateLaunchYearMin}
        onLaunchYearMaxChange={filters.updateLaunchYearMax}
        availableLaunchYears={filters.availableLaunchYears}
        onResetFilters={filters.resetFilters}
      />
    </>
  );
}

type AnalysisDrawerProps = {
  records: ReadonlyMap<string, PrimaryCandidate>;
  t: Copy;
  scan: RendezvousScanState;
  observer: ObserverLocationState;
  compareNoradId: string | null;
  onToggleCompare: (noradId: string) => void;
  onJumpToTca: (hit: RendezvousScanHit) => void;
  analysisTab: AnalysisTab;
  onAnalysisTabChange: (tab: AnalysisTab) => void;
  selectedObject: PropagatedObject | null;
  selectedRecord: PrimaryCandidate | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  passes: PassWindow[];
  observerSunElevationDeg?: number | null;
  locale: Locale;
  store: SceneStore;
  sceneTime: Date;
  passWindowHours: number;
  onPassWindowHoursChange: (hours: number) => void;
  onJumpToPass?: (pass: PassWindow) => void;
  frequencyMhz: string;
  tonightRows: TonightRow[];
  tonightLoading: boolean;
  tonightError: string | null;
  tonightHasTargets: boolean;
  onJumpToTonightPass: (item: PassPlanItem) => void;
};

export function AnalysisDrawer({
  records,
  t,
  scan,
  observer,
  compareNoradId,
  onToggleCompare,
  onJumpToTca,
  analysisTab,
  onAnalysisTabChange,
  selectedObject,
  selectedRecord,
  selectedId,
  onSelect,
  passes,
  observerSunElevationDeg = null,
  locale,
  store,
  sceneTime,
  passWindowHours,
  onPassWindowHoursChange,
  onJumpToPass,
  frequencyMhz,
  tonightRows,
  tonightLoading,
  tonightError,
  tonightHasTargets,
  onJumpToTonightPass
}: AnalysisDrawerProps) {
  return (
    <AnalysisPanel
      records={records}
      t={t}
      compareNoradId={compareNoradId}
      onToggleCompare={onToggleCompare}
      onJumpToTca={onJumpToTca}
      analysisTab={analysisTab}
      onAnalysisTabChange={onAnalysisTabChange}
      selectedObject={selectedObject}
      selectedRecord={selectedRecord}
      selectedId={selectedId}
      onSelect={onSelect}
      primaryQuery={scan.primaryQuery}
      onPrimaryQueryChange={scan.setPrimaryQuery}
      primaryCandidates={scan.primaryCandidates}
      rendezvousWindowHours={scan.rendezvousWindowHours}
      onRendezvousWindowHoursChange={scan.setRendezvousWindowHours}
      rendezvousMaxMissKm={scan.rendezvousMaxMissKm}
      onRendezvousMaxMissKmChange={scan.setRendezvousMaxMissKm}
      rendezvousTypeFilter={scan.rendezvousTypeFilter}
      onRendezvousTypeFilterChange={scan.setRendezvousTypeFilter}
      rendezvousHits={scan.rendezvousHits}
      rendezvousScanning={scan.rendezvousScanning}
      scanError={scan.scanError}
      scanProgress={scan.scanProgress}
      scanAnchor={scan.scanAnchor}
      expandedHitKey={scan.expandedHitKey}
      onExpandedHitKeyChange={scan.setExpandedHitKey}
      onRescan={scan.rescan}
      observerLat={observer.observerLat}
      observerLon={observer.observerLon}
      onObserverLatChange={observer.updateObserverLat}
      onObserverLonChange={observer.updateObserverLon}
      minElevationDeg={observer.minElevationDeg}
      onMinElevationDegChange={observer.setMinElevationDeg}
      locating={observer.locating}
      locationError={observer.locationError}
      onRequestLocation={observer.requestLocation}
      passes={passes}
      observerSunElevationDeg={observerSunElevationDeg}
      locale={locale}
      store={store}
      sceneTime={sceneTime}
      passWindowHours={passWindowHours}
      onPassWindowHoursChange={onPassWindowHoursChange}
      onJumpToPass={onJumpToPass}
      frequencyMhz={frequencyMhz}
      tonightRows={tonightRows}
      tonightLoading={tonightLoading}
      tonightError={tonightError}
      tonightHasTargets={tonightHasTargets}
      onJumpToTonightPass={onJumpToTonightPass}
    />
  );
}

type ExplorerInspectorProps = {
  t: Copy;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  selectedObject: PropagatedObject | null;
  keplerian: KeplerianSummary | null;
  sceneTime: Date;
  watchlist: string[];
  propagatedCount: number;
  onToggleWatchlist: (id: string) => void;
  onExportOmm: () => void;
  onFocusSelected: (id: string) => void;
  nextIllumination?: IlluminationTransition | null;
  lookAngles?: ObserverLookAngles | null;
  observerLook?: ObserverObjectLook | null;
  frequencyMhz: string;
  onFrequencyChange: (value: string) => void;
  onFindLaunch?: (designator: string) => void;
  locale: Locale;
  satcat?: SatcatEntry | null;
  transmitters?: RadioTransmitter[];
  magnitude?: MagnitudeEstimate | null;
};

export function ExplorerInspector({
  t,
  collapsed,
  onToggleCollapsed,
  selectedObject,
  keplerian,
  sceneTime,
  watchlist,
  propagatedCount,
  onToggleWatchlist,
  onExportOmm,
  onFocusSelected,
  nextIllumination = null,
  lookAngles = null,
  observerLook = null,
  frequencyMhz,
  onFrequencyChange,
  onFindLaunch,
  locale,
  satcat = null,
  transmitters = [],
  magnitude = null
}: ExplorerInspectorProps) {
  return (
    <aside className={collapsed ? "inspector side-collapsed" : "inspector"}>
      <div className="inspector-rail-row">
        <button
          className="icon-button compact side-toggle"
          type="button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? t.expandRightRail : t.collapseRightRail}
          title={collapsed ? t.expandRightRail : t.collapseRightRail}
          onClick={onToggleCollapsed}
        >
          {collapsed ? <PanelRightOpen size={17} /> : <PanelRightClose size={17} />}
        </button>
      </div>

      {!collapsed ? (
        <SelectedPanel
          t={t}
          selectedObject={selectedObject}
          keplerian={keplerian}
          sceneTime={sceneTime}
          watchlist={watchlist}
          propagatedCount={propagatedCount}
          onToggleWatchlist={onToggleWatchlist}
          onExportOmm={onExportOmm}
          onFocusSelected={onFocusSelected}
          nextIllumination={nextIllumination}
          lookAngles={lookAngles}
          observerLook={observerLook}
          frequencyMhz={frequencyMhz}
          onFrequencyChange={onFrequencyChange}
          onFindLaunch={onFindLaunch}
          locale={locale}
          satcat={satcat}
          transmitters={transmitters}
          magnitude={magnitude}
        />
      ) : null}
    </aside>
  );
}
