"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";

import GlobeScene, { type GlobeSceneHandle } from "@/components/GlobeScene";
import type { CatalogDefinition } from "@/lib/catalogs";
import { AVAILABLE_CATALOGS, IS_SNAPSHOT_MODE } from "@/lib/dataAccess";
import {
  AUTO_ROTATE_KEY,
  COLOR_MODE_KEY,
  DRAWER_KEY,
  EMPTY_WATCHLIST,
  LOCALE_KEY,
  PASSES_TICK_MS,
  RIGHT_RAIL_KEY,
  SPEEDS,
  TRACK_TICK_MS,
  WATCHLIST_KEY,
  type AnalysisTab,
  type CatalogSummary,
  type DrawerId,
  type IndexedRecord,
  type RecordMeta
} from "@/lib/explorer-types";
import { copy, initialLocale, type Locale } from "@/lib/i18n";
import {
  dedupeByNorad,
  isSunSynchronous,
  keplerianSummary,
  launchYear,
  objectClass,
  orbitRegime,
  type ColorMode,
  type OmmRecord,
  type PropagatedObject,
  quantizeDown,
  type RendezvousScanHit,
  sampleOrbitTrack
} from "@/lib/orbit";
import { predictPasses } from "@/lib/passes";
import {
  downloadOmmRecord,
  fallbackCatalogs,
  initialDrawer,
  localizeCatalogError,
  prefersReducedMotion
} from "@/lib/explorer-utils";
import { SceneStore } from "@/lib/sceneStore";

import {
  AnalysisDrawer,
  CatalogDrawer,
  ExplorerDrawer,
  ExplorerInspector,
  FilterDrawer
} from "./ExplorerDrawer";
import {
  ExplorerLegend,
  ExplorerSearch,
  ExplorerTools,
  ShortcutsOverlay
} from "./ExplorerChrome";
import { ExplorerRail } from "./ExplorerRail";
import { ExplorerTopBar } from "./ExplorerTopBar";
import { TimeTimeline } from "./ExplorerTimeline";
import { StatusPanel, WatchlistPanel } from "./ExplorerPanels";
import { useCatalogLoader } from "@/hooks/useCatalogLoader";
import { useExplorerFilters } from "@/hooks/useExplorerFilters";
import { useExplorerShortcuts } from "@/hooks/useExplorerShortcuts";
import { useObserverLocation, useRendezvousScan } from "@/hooks/useOrbitAnalysis";
import { usePersistentState } from "@/hooks/usePersistentState";
import { useMedianEpoch, usePlaybackClock } from "@/hooks/usePlaybackClock";
import { usePropagationWorker } from "@/hooks/usePropagationWorker";
import {
  useSceneCounts,
  useSearchResults,
  useSelectedTelemetry,
  useSelectionSync,
  useWatchlistObjects
} from "@/hooks/useSceneStore";
import { useExplorerUrlSync } from "@/hooks/useUrlState";

export default function ExplorerShell() {
  // "zh" is the SSR/hydration snapshot; the browser language is only used as a
  // client-side fallback once running, and a stored choice always wins.
  const [locale, setLocale] = usePersistentState<Locale>(LOCALE_KEY, "zh", initialLocale());
  const t = copy[locale];
  const loader = useCatalogLoader();
  const {
    catalogs,
    catalogError,
    loadedGroups,
    loadingGroups,
    loadErrors,
    toggleGroup,
    refreshLoaded,
    loadAllGroups,
    retryAllGroups,
    unloadAllGroups,
    ensureGroupsLoaded
  } = loader;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dataNowMs, setDataNowMs] = useState(() => Date.now());
  const [autoRotate, setAutoRotate] = usePersistentState(
    AUTO_ROTATE_KEY, true, !prefersReducedMotion()
  );
  const [activeDrawer, setActiveDrawer] = usePersistentState<DrawerId | null>(
    DRAWER_KEY, "catalogs", initialDrawer()
  );
  const [rightRailCollapsed, setRightRailCollapsed] = usePersistentState(RIGHT_RAIL_KEY, false);
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>("rendezvous");
  const [watchlist, setWatchlist] = usePersistentState<string[]>(WATCHLIST_KEY, EMPTY_WATCHLIST);
  const [colorMode, setColorMode] = usePersistentState<ColorMode>(COLOR_MODE_KEY, "group");
  /** A URL-supplied color mode outranks the stored one until the user picks. */
  const [urlColorMode, setUrlColorMode] = useState<ColorMode | null>(null);
  const [compareNoradId, setCompareNoradId] = useState<string | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const globeRef = useRef<GlobeSceneHandle>(null);
  /** One external data store per explorer; never rebuilt on render. */
  const [store] = useState(() => new SceneStore());
  const selectedIdRef = useRef(selectedId);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  const { focusAfterNextSnapshot } = useSelectionSync(
    store, selectedIdRef, setSelectedId, globeRef
  );

  useEffect(() => {
    // Keep the document language in sync so screen readers switch voices when
    // the user toggles between Chinese and English.
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }, [locale]);

  useEffect(() => {
    if (!IS_SNAPSHOT_MODE) return;
    // Data age follows wall time, including while simulation playback is paused.
    const update = () => setDataNowMs(Date.now());
    const interval = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const toggleWatchlist = (id: string) => {
    setWatchlist((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  };

  const exportSelectedOmm = () => {
    if (selectedRecord) downloadOmmRecord(selectedRecord.record);
  };

  const indexedRecords = useMemo(() => {
    const rows: IndexedRecord[] = [];
    // Walk the available catalogs rather than key order so the group that
    // "wins" a duplicated NORAD id is deterministic regardless of the order in
    // which the groups finished loading.
    for (const catalog of AVAILABLE_CATALOGS) {
      const loaded = loadedGroups[catalog.id];
      if (!loaded) continue;
      for (const record of loaded.records) rows.push({ groupId: catalog.id, record, catalog });
    }
    return dedupeByNorad(rows);
  }, [loadedGroups]);

  // Static per-object description, in exactly the same order as the record set
  // handed to the workers — the propagation snapshot is indexed against it.
  const recordMeta = useMemo<RecordMeta[]>(
    () =>
      indexedRecords.map((row) => {
        const noradId = String(row.record.NORAD_CAT_ID);
        return {
          id: noradId,
          name: row.record.OBJECT_NAME,
          objectId: row.record.OBJECT_ID ?? null,
          noradId,
          epoch: row.record.EPOCH,
          objectType: objectClass(row.record),
          groupId: row.groupId,
          regime: orbitRegime(row.record),
          inclinationDeg: Number(row.record.INCLINATION),
          isSso: isSunSynchronous(row.record),
          launchYear: launchYear(row.record)
        };
      }),
    [indexedRecords]
  );

  const medianEpochMs = useMedianEpoch(indexedRecords);
  const {
    sceneTime, sceneTimeRef, clockAnchorRef, isPlaying, speedIndex, setIsPlaying,
    setSpeedIndex, setSceneTime, goLive, isLive, timeOffsetHours, timeScale, resetNonce,
    sliderOffsetHours, sliderAnchorMs, epochWarning, stepTime, setExactTime, commitSlider
  } = usePlaybackClock(medianEpochMs);

  const {
    propagationError,
    retryPropagation,
    workerNonce,
    recordsVersionRef,
    motionFrame
  } = usePropagationWorker(indexedRecords, recordMeta, sceneTime, {
    store,
    timeScale,
    resetNonce,
    clockAnchorRef
  });

  const recordByNorad = useMemo(() => {
    const map = new Map<string, { groupId: string; record: OmmRecord; catalog: CatalogDefinition }>();
    for (const row of indexedRecords) map.set(String(row.record.NORAD_CAT_ID), row);
    return map;
  }, [indexedRecords]);

  const filters = useExplorerFilters(store, recordMeta);
  const {
    query, setQuery, classFilter, altitudeMin, altitudeMax,
    regimes, ssoOnly, inclinationMin, inclinationMax, launchYearMin, launchYearMax,
    applyUrlFilters
  } = filters;

  // Only these numbers reach React; the 16k pass lives in the store.
  const counts = useSceneCounts(store);
  const searchResults = useSearchResults(store, query);

  const selectedRecord = useMemo(
    () => (selectedId ? recordByNorad.get(selectedId) ?? null : null),
    [recordByNorad, selectedId]
  );

  // The worker propagates one tick ahead; the inspector and popup must show
  // the instant on screen, so the selected object is re-propagated here.
  const selectedTelemetry = useSelectedTelemetry(selectedRecord, sceneTime);

  const selectedObject = selectedId ? store.getObject(selectedId) : null;

  const watchlistObjects = useWatchlistObjects(store, watchlist, activeDrawer === "watchlist");

  // Anchors snapped to a fixed grid: the expensive kinematics below only
  // recompute when the grid step is crossed, not on every 1 Hz clock tick.
  const trackAnchorMs = quantizeDown(sceneTime.getTime(), TRACK_TICK_MS);
  const passesAnchorMs = quantizeDown(sceneTime.getTime(), PASSES_TICK_MS);

  const selectedTrack = useMemo(() => {
    if (!selectedRecord) return [];
    return sampleOrbitTrack(selectedRecord.record, new Date(trackAnchorMs), selectedRecord.groupId);
  }, [selectedRecord, trackAnchorMs]);

  const selectedKeplerian = useMemo(
    () => (selectedRecord ? keplerianSummary(selectedRecord.record) : null),
    [selectedRecord]
  );

  const compareRecord = compareNoradId ? recordByNorad.get(compareNoradId) ?? null : null;
  const secondaryTrack = useMemo(
    () => (compareRecord ? sampleOrbitTrack(compareRecord.record, new Date(trackAnchorMs), compareRecord.groupId) : []),
    [compareRecord, trackAnchorMs]
  );

  // A comparison only makes sense for the object currently under inspection.
  useEffect(() => {
    setCompareNoradId(null);
  }, [selectedId]);

  useEffect(() => {
    if (compareNoradId && !recordByNorad.has(compareNoradId)) setCompareNoradId(null);
  }, [compareNoradId, recordByNorad]);

  const observerState = useObserverLocation(t.locationUnavailable);
  const { observerLat, observerLon, minElevationDeg, observer } = observerState;

  const passesVisible = activeDrawer === "analysis" && analysisTab === "passes";
  const passes = useMemo(() => {
    // A 48 h sweep is only useful while its results are visible. In particular,
    // accelerated playback crosses the scene-time minute grid every real tick.
    if (!passesVisible || !selectedRecord) return [];
    return predictPasses(
      selectedRecord.record,
      { latitudeDeg: observerLat, longitudeDeg: observerLon },
      new Date(passesAnchorMs),
      { windowHours: 48, minElevationDeg, maxResults: 6 }
    );
  }, [minElevationDeg, observerLat, observerLon, passesAnchorMs, passesVisible, selectedRecord]);

  const rendezvousVisible = activeDrawer === "analysis" && analysisTab === "rendezvous";
  const scan = useRendezvousScan({
    indexedRecords, selectedRecord, visible: rendezvousVisible,
    workerNonce, recordsVersionRef, sceneTimeRef
  });

  const handleScreenshot = () => {
    globeRef.current?.takeScreenshot();
  };

  const handleSelectAndFocus = useCallback((id: string) => {
    setSelectedId(id);
    globeRef.current?.focus(id);
  }, []);

  const effectiveColorMode = urlColorMode ?? colorMode;
  const chooseColorMode = useCallback((mode: ColorMode) => {
    setUrlColorMode(null);
    setColorMode(mode);
  }, [setColorMode]);

  const { getShareUrl } = useExplorerUrlSync({
    store,
    sceneTime,
    isLive,
    speed: SPEEDS[speedIndex],
    colorMode: effectiveColorMode,
    selectedId,
    loadedGroups,
    loadingGroups,
    loadErrors,
    classFilter,
    altitudeMin,
    altitudeMax,
    observerLat,
    observerLon,
    regimes,
    ssoOnly,
    inclinationMin,
    inclinationMax,
    launchYearMin,
    launchYearMax,
    ensureGroupsLoaded,
    onSceneTime: setExactTime,
    onSpeedIndex: setSpeedIndex,
    onColorMode: setUrlColorMode,
    onFilters: applyUrlFilters,
    onObserver: (latitudeDeg, longitudeDeg) => {
      observerState.updateObserverLat(latitudeDeg);
      observerState.updateObserverLon(longitudeDeg);
    },
    onSatellite: handleSelectAndFocus
  });

  const handleToggleCompare = useCallback(
    (noradId: string) =>
      setCompareNoradId((current) => (current === noradId ? null : noradId)),
    []
  );

  const handleJumpToTca = useCallback((hit: RendezvousScanHit) => {
    const tcaMs = Date.parse(hit.closestAt);
    if (!Number.isFinite(tcaMs)) return;
    setIsPlaying(false);
    setSceneTime(new Date(tcaMs));
    setCompareNoradId(hit.noradId);
    const id = selectedIdRef.current;
    if (id) focusAfterNextSnapshot(id);
  }, [focusAfterNextSnapshot, setIsPlaying, setSceneTime]);

  const popupLabels = useMemo(
    () => ({ classification: t.classification, altitude: t.altitudeKm, speed: t.velocity, period: t.orbitPeriod }),
    [t]
  );
  const followLabels = useMemo(() => ({ following: t.following, exit: t.exitFollow }), [t]);
  const classLabel = useCallback((type: PropagatedObject["objectType"]) => t[type], [t]);

  const displayCatalogs: CatalogSummary[] = catalogs.length ? catalogs : fallbackCatalogs();
  // The virtual custom group is local-only: in snapshot mode it has no
  // published snapshot to count or age, so leave it out of the totals.
  const countedCatalogs = IS_SNAPSHOT_MODE
    ? displayCatalogs.filter((catalog) => !catalog.virtual)
    : displayCatalogs;

  // Keep the empty globe explainable: when nothing loaded and the last attempt
  // failed, show the reason and a retry action over the scene itself.
  const dataError = catalogError ?? Object.values(loadErrors)[0] ?? null;
  const showDataError = indexedRecords.length === 0 && Boolean(dataError);
  const loadedGroupCount = countedCatalogs.filter((catalog) => loadedGroups[catalog.id]).length;
  const busyGroupCount = countedCatalogs.filter((catalog) => loadingGroups[catalog.id]).length;
  // A cold start has an empty globe for a few seconds while catalogs download
  // and propagate; say so instead of showing an unexplained empty scene.
  const showInitialLoading = !showDataError && counts.visibleCount === 0 && busyGroupCount > 0;
  // Genuinely empty (everything unloaded): point at the catalogs drawer.
  const showEmptyState = !showDataError && !showInitialLoading && indexedRecords.length === 0 && busyGroupCount === 0;

  useExplorerShortcuts({
    displayCatalogs, toggleGroup, setShowShortcuts, setIsPlaying, setSpeedIndex,
    setLocale, setAutoRotate, setActiveDrawer, setAnalysisTab, rescan: scan.rescan
  });

  const toggleAutoRotate = useCallback(() => setAutoRotate((value) => !value), [setAutoRotate]);
  const toggleLocale = useCallback(
    () => setLocale(locale === "zh" ? "en" : "zh"),
    [locale, setLocale]
  );
  const resetView = useCallback(() => globeRef.current?.home(), []);
  const togglePlayback = useCallback(() => setIsPlaying((value) => !value), [setIsPlaying]);
  const refreshCatalogs = useCallback(() => void refreshLoaded(), [refreshLoaded]);

  const selectDrawer = (drawer: DrawerId) =>
    setActiveDrawer((current) => (current === drawer ? null : drawer));
  const closeDrawer = () => setActiveDrawer(null);
  const resetLayout = () => {
    setActiveDrawer("catalogs");
    setRightRailCollapsed(false);
    setAutoRotate(true);
  };

  const drawerTitles: Record<DrawerId, string> = {
    catalogs: t.catalogs, search: t.search, filters: t.filter, analysis: t.analysis,
    watchlist: t.watchlist, status: t.sourceStatus, tools: t.tools
  };

  return (
    <main
      className={clsx(
        "app-shell",
        activeDrawer && "drawer-open",
        rightRailCollapsed && "right-rail-collapsed"
      )}
      style={{ position: "relative" }}
    >
      {showShortcuts ? (
        <ShortcutsOverlay t={t} onClose={() => setShowShortcuts(false)} />
      ) : null}

      <ExplorerRail
        t={t}
        active={activeDrawer}
        watchlistCount={watchlist.length}
        sourceAlert={Boolean(catalogError) || Object.keys(loadErrors).length > 0}
        onSelect={selectDrawer}
      />

      {activeDrawer ? (
        <ExplorerDrawer
          title={drawerTitles[activeDrawer]}
          closeLabel={t.closeDrawer}
          onClose={closeDrawer}
          actions={
            activeDrawer === "catalogs" ? (
              <>
                <button
                  className="mini-button"
                  type="button"
                  onClick={loadAllGroups}
                  disabled={busyGroupCount > 0 || loadedGroupCount === countedCatalogs.length}
                  title={t.loadAll}
                >
                  {t.loadAll}
                </button>
                <button
                  className="mini-button"
                  type="button"
                  onClick={unloadAllGroups}
                  disabled={loadedGroupCount === 0 && busyGroupCount === 0}
                  title={t.unloadAll}
                >
                  {t.unloadAll}
                </button>
              </>
            ) : undefined
          }
        >
          {activeDrawer === "catalogs" ? (
            <CatalogDrawer
              t={t}
              locale={locale}
              dataNowMs={dataNowMs}
              loader={loader}
              catalogs={displayCatalogs}
              onSelectObject={handleSelectAndFocus}
            />
          ) : null}

          {activeDrawer === "search" ? (
            <ExplorerSearch
              t={t}
              query={query}
              onQueryChange={setQuery}
              results={searchResults}
              onSelect={handleSelectAndFocus}
            />
          ) : null}

          {activeDrawer === "filters" ? (
            <FilterDrawer t={t} filters={filters} />
          ) : null}

          {activeDrawer === "analysis" ? (
            <AnalysisDrawer
              t={t}
              scan={scan}
              observer={observerState}
              compareNoradId={compareNoradId}
              onToggleCompare={handleToggleCompare}
              onJumpToTca={handleJumpToTca}
              analysisTab={analysisTab}
              onAnalysisTabChange={setAnalysisTab}
              selectedObject={selectedObject}
              selectedRecord={selectedRecord}
              selectedId={selectedId}
              onSelect={handleSelectAndFocus}
              passes={passes}
            />
          ) : null}

          {activeDrawer === "watchlist" ? (
            <WatchlistPanel
              t={t}
              watchlist={watchlist}
              watchlistObjects={watchlistObjects}
              selectedId={selectedId}
              onSelect={handleSelectAndFocus}
              onToggleWatchlist={toggleWatchlist}
            />
          ) : null}

          {activeDrawer === "status" ? (
            <StatusPanel
              t={t}
              locale={locale}
              loadedGroups={loadedGroups}
              loadErrors={loadErrors}
              dataNowMs={dataNowMs}
            />
          ) : null}

          {activeDrawer === "tools" ? (
            <ExplorerTools
              t={t}
              locale={locale}
              colorMode={effectiveColorMode}
              onColorModeChange={chooseColorMode}
              autoRotate={autoRotate}
              onRefresh={() => void refreshLoaded()}
              onScreenshot={handleScreenshot}
              onOpenShortcuts={() => setShowShortcuts(true)}
              onToggleAutoRotate={toggleAutoRotate}
              onToggleLocale={toggleLocale}
              onResetLayout={resetLayout}
              getShareUrl={getShareUrl}
            />
          ) : null}
        </ExplorerDrawer>
      ) : null}

      <section className="stage">
        <ExplorerTopBar
          t={t}
          store={store}
          indexedCount={indexedRecords.length}
          sceneTime={sceneTime}
          busy={busyGroupCount > 0}
          autoRotate={autoRotate}
          onToggleAutoRotate={toggleAutoRotate}
          onToggleLocale={toggleLocale}
          onRefresh={refreshCatalogs}
          onResetView={resetView}
        />

        <GlobeScene
          ref={globeRef}
          store={store}
          selectedId={selectedId}
          track={selectedTrack}
          onSelect={setSelectedId}
          observer={observer}
          sceneTime={sceneTime}
          autoRotate={autoRotate}
          popupLabels={popupLabels}
          followLabels={followLabels}
          classLabel={classLabel}
          secondaryTrack={secondaryTrack}
          colorMode={effectiveColorMode}
          timeScale={timeScale}
          motion={motionFrame}
          selectedTelemetry={selectedTelemetry}
          selectedPeriodMin={selectedKeplerian?.periodMinutes ?? null}
        />

        {showDataError ? (
          <div className="data-alert" role="alert">
            <span>{t.fetchError}: {localizeCatalogError(t, dataError)}</span>
            <button className="text-button" type="button" onClick={retryAllGroups}>{t.retry}</button>
          </div>
        ) : null}

        {propagationError ? (
          <div
            className="panel"
            role="alert"
            style={{ position: "absolute", top: 78, left: 16, right: 16, zIndex: 5 }}
          >
            <p className="error-text">{t.propagationFailed}: {propagationError}</p>
            <button className="text-button" type="button" onClick={retryPropagation}>{t.retry}</button>
          </div>
        ) : null}

        <ExplorerLegend
          t={t}
          locale={locale}
          colorMode={effectiveColorMode}
          onColorModeChange={chooseColorMode}
          hasSecondaryTrack={secondaryTrack.length > 0}
        />

        {showInitialLoading ? (
          <div className="stage-loading" role="status" aria-live="polite">
            <span className="stage-spinner" aria-hidden />
            <span>{t.loadingObjects}</span>
          </div>
        ) : null}

        {showEmptyState ? (
          <div className="stage-empty">
            <p>{t.emptyCatalogHint}</p>
            <button className="text-button" type="button" onClick={() => setActiveDrawer("catalogs")}>{t.openCatalogs}</button>
          </div>
        ) : null}

        <p className="stage-hint">{t.hoverHint}</p>

        <TimeTimeline
          t={t}
          isPlaying={isPlaying}
          isLive={isLive}
          timeOffsetHours={timeOffsetHours}
          speedIndex={speedIndex}
          onTogglePlay={togglePlayback}
          onScrub={(hours) => {
            setIsPlaying(false);
            setSceneTime(new Date(sliderAnchorMs + hours * 3_600_000));
          }}
          onGoLive={goLive}
          onSpeedChange={setSpeedIndex}
          sceneTime={sceneTime}
          sliderOffsetHours={sliderOffsetHours}
          onStepTime={stepTime}
          onSetExactTime={setExactTime}
          onCommitSlider={() => commitSlider(sliderOffsetHours)}
          epochWarning={epochWarning}
        />
      </section>

      <ExplorerInspector
        t={t}
        collapsed={rightRailCollapsed}
        onToggleCollapsed={() => setRightRailCollapsed((value) => !value)}
        selectedObject={selectedTelemetry ?? selectedObject}
        keplerian={selectedKeplerian}
        sceneTime={sceneTime}
        watchlist={watchlist}
        propagatedCount={counts.visibleCount}
        onToggleWatchlist={toggleWatchlist}
        onExportOmm={exportSelectedOmm}
        onFocusSelected={handleSelectAndFocus}
      />
    </main>
  );
}
