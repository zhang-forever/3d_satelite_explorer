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
import type { AnalysisTab, CatalogSummary } from "@/lib/explorer-types";
import type { Copy, Locale } from "@/lib/i18n";
import { customImportLabels } from "@/lib/i18n";
import type { KeplerianSummary, PropagatedObject, RendezvousScanHit } from "@/lib/orbit";
import type { PassWindow } from "@/lib/passes";

import { CustomImportPanel } from "./CustomImportPanel";
import { AnalysisPanel, SelectedPanel, type PrimaryCandidate } from "./ExplorerAnalysis";
import { CatalogPanel, FilterPanel } from "./ExplorerPanels";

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
};

export function FilterDrawer({ t, filters }: FilterDrawerProps) {
  return (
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
  );
}

type AnalysisDrawerProps = {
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
};

export function AnalysisDrawer({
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
  passes
}: AnalysisDrawerProps) {
  return (
    <AnalysisPanel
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
  onFocusSelected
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
        />
      ) : null}
    </aside>
  );
}
