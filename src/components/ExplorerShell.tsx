"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { OrbitLab } from "./OrbitLab";
import { researchRoute, type ResearchTab } from "@/lib/research-route";

import GlobeScene, { type GlobeSceneHandle } from "@/components/GlobeScene";
import type { CatalogDefinition } from "@/lib/catalogs";
import { AVAILABLE_CATALOGS, IS_SNAPSHOT_MODE } from "@/lib/dataAccess";
import {
  AUTO_ROTATE_KEY,
  COLOR_MODE_KEY,
  DEFAULT_PASS_ALERT_RULE,
  DRAWER_KEY,
  EMPTY_WATCHLIST,
  LOCALE_KEY,
  NIGHT_MODE_KEY,
  PASS_ALERTS_KEY,
  PASSES_TICK_MS,
  PASS_WINDOW_KEY,
  RADIO_FREQ_KEY,
  RIGHT_RAIL_KEY,
  SPEEDS,
  TRACK_TICK_MS,
  WATCHLIST_KEY,
  type AnalysisTab,
  type CatalogSummary,
  type DrawerId,
  type IndexedRecord,
  type PassAlertRule,
  type RecordMeta
} from "@/lib/explorer-types";
import { copy, initialLocale, type Locale } from "@/lib/i18n";
import {
  altitudeRangeKm,
  dedupeByNorad,
  isSunSynchronous,
  keplerianSummary,
  launchYear,
  nextIlluminationTransition,
  objectClass,
  orbitRegime,
  type ColorMode,
  type OmmRecord,
  type PropagatedObject,
  quantizeDown,
  type RendezvousScanHit,
  sampleOrbitTrack,
  sunElevationDeg
} from "@/lib/orbit";
import { azimuthToCompass, lookAnglesFromEcf, predictPasses, type PassWindow } from "@/lib/passes";
import { buildCatalogCsv, csvTimestamp, downloadCsv } from "@/lib/export";
import { buildPassesIcs, downloadIcs, passIcsDescribe } from "@/lib/ics";
import { lookAnglesAt } from "@/lib/observer";
import { NOTABLE_OBJECTS, estimateMagnitude, estimatePassMagnitude } from "@/lib/magnitude";
import type { PassPlanEntry, PassPlanItem } from "@/lib/passPlan";
import {
  downloadOmmRecord,
  fallbackCatalogs,
  formatDateTimeShort,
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
  SearchDrawer,
  ExplorerTools,
  ShortcutsOverlay
} from "./ExplorerChrome";
import { ExplorerRail } from "./ExplorerRail";
import { OrbitalLoader } from "./OrbitalLoader";
import { ExplorerTopBar } from "./ExplorerTopBar";
import { useInterfaceEffects } from "@/hooks/useInterfaceEffects";
import { TimeTimeline } from "./ExplorerTimeline";
import { StatusPanel, WatchlistPanel } from "./ExplorerPanels";
import { SkyStage } from "./SkyView";
import { useCatalogLoader } from "@/hooks/useCatalogLoader";
import { useExplorerFilters } from "@/hooks/useExplorerFilters";
import { useExplorerShortcuts } from "@/hooks/useExplorerShortcuts";
import { useObserverLocation, useRendezvousScan } from "@/hooks/useOrbitAnalysis";
import { usePassAlerts, type PassAlert } from "@/hooks/usePassAlerts";
import { usePersistentState } from "@/hooks/usePersistentState";
import { useMedianEpoch, usePlaybackClock } from "@/hooks/usePlaybackClock";
import { usePropagationWorker } from "@/hooks/usePropagationWorker";
import {
  useSceneCounts,
  useSelectedTelemetry,
  useSelectionSync,
  useWatchlistObjects
} from "@/hooks/useSceneStore";
import { useExplorerUrlSync } from "@/hooks/useUrlState";
import { useWatchlistPasses } from "@/hooks/useWatchlistPasses";
import { useEnrichment } from "@/hooks/useEnrichment";
import type { TonightRow } from "./TonightPanel";

/** Well-known targets offered in the search drawer when they are loaded. */
const QUICK_PICK_NORADS = ["25544", "48274", "20580", "43013", "26407", "41866"];

export default function ExplorerShell() {
  useInterfaceEffects();
  // "zh" is the SSR/hydration snapshot; the browser language is only used as a
  // client-side fallback once running, and a stored choice always wins.
  const [locale, setLocale] = usePersistentState<Locale>(LOCALE_KEY, "zh", initialLocale());
  const t = copy[locale];
  // One external data store per explorer; created before the loader so the
  // first visible snapshot can gate background catalog preloading.
  const [store] = useState(() => new SceneStore());
  const loader = useCatalogLoader({ preloadStore: store });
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
  const [researchOpen, setResearchOpen] = useState<ResearchTab | null>(null);
  useEffect(() => {
    const sync = () => setResearchOpen(researchRoute(window.location.hash));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const [watchlist, setWatchlist] = usePersistentState<string[]>(WATCHLIST_KEY, EMPTY_WATCHLIST);
  const [colorMode, setColorMode] = usePersistentState<ColorMode>(COLOR_MODE_KEY, "group");
  /** A URL-supplied color mode outranks the stored one until the user picks. */
  const [urlColorMode, setUrlColorMode] = useState<ColorMode | null>(null);
  const [compareNoradId, setCompareNoradId] = useState<string | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [passWindowHours, setPassWindowHours] = usePersistentState<number>(PASS_WINDOW_KEY, 48);
  const [frequencyMhz, setFrequencyMhz] = usePersistentState<string>(RADIO_FREQ_KEY, "");
  const [nightMode, setNightMode] = usePersistentState<boolean>(NIGHT_MODE_KEY, false);
  const [alertRule, setAlertRule] = usePersistentState<PassAlertRule>(
    PASS_ALERTS_KEY,
    DEFAULT_PASS_ALERT_RULE
  );
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | "unsupported"
  >("default");
  const [skyView, setSkyView] = useState(false);
  const [wallMinuteMs, setWallMinuteMs] = useState(() => quantizeDown(Date.now(), 60_000));
  const globeRef = useRef<GlobeSceneHandle>(null);
  const stageRef = useRef<HTMLElement>(null);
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
    // The timeline wraps onto extra rows as the stage narrows; publish its
    // live height so the legend and hint sit above it instead of behind it.
    const stage = stageRef.current;
    const timeline = stage?.querySelector<HTMLElement>(".timeline");
    if (!stage || !timeline) return;
    const sync = () => {
      stage.style.setProperty("--timeline-height", `${timeline.getBoundingClientRect().height}px`);
    };
    sync();
    window.addEventListener("resize", sync);
    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", sync);
    }
    const observer = new ResizeObserver(sync);
    observer.observe(timeline);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, []);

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

  useEffect(() => {
    // Red night-vision palette is a body attribute so portalled tooltips follow.
    if (nightMode) document.body.dataset.night = "true";
    else delete document.body.dataset.night;
    return () => {
      delete document.body.dataset.night;
    };
  }, [nightMode]);

  useEffect(() => {
    setNotificationPermission(
      typeof Notification === "undefined" ? "unsupported" : Notification.permission
    );
  }, []);

  useEffect(() => {
    // Upcoming-pass alerts use the real wall clock, not the simulated scene,
    // and must refresh even while playback is paused.
    const interval = window.setInterval(
      () => setWallMinuteMs(quantizeDown(Date.now(), 60_000)),
      30_000
    );
    return () => window.clearInterval(interval);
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
        const altitude = altitudeRangeKm(row.record);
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
          launchYear: launchYear(row.record),
          meanAltitudeKm: altitude ? (altitude.minKm + altitude.maxKm) / 2 : null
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

  const selectedRecord = useMemo(
    () => (selectedId ? recordByNorad.get(selectedId) ?? null : null),
    [recordByNorad, selectedId]
  );

  // Quick picks shown before the user types: well-known targets when loaded,
  // otherwise the first few loaded objects so the panel is never a dead end.
  const searchQuickPicks = useMemo(() => {
    const picks: Array<{ id: string; name: string }> = [];
    const seen = new Set<string>();
    for (const id of QUICK_PICK_NORADS) {
      const row = recordByNorad.get(id);
      if (!row || seen.has(id)) continue;
      seen.add(id);
      picks.push({ id, name: row.record.OBJECT_NAME });
      if (picks.length >= 4) break;
    }
    if (picks.length === 0) {
      for (const row of indexedRecords) {
        const id = String(row.record.NORAD_CAT_ID);
        if (seen.has(id)) continue;
        seen.add(id);
        picks.push({ id, name: row.record.OBJECT_NAME });
        if (picks.length >= 4) break;
      }
    }
    return picks;
  }, [indexedRecords, recordByNorad]);

  // Group-mode legend reflects the catalogs actually loaded right now.
  const legendGroups = useMemo(() => {
    const groups: Array<{ id: string; label: string; color: string }> = [];
    for (const catalog of AVAILABLE_CATALOGS) {
      const loaded = loadedGroups[catalog.id];
      if (!loaded || loaded.records.length === 0) continue;
      groups.push({ id: catalog.id, label: catalog.label[locale], color: catalog.color });
    }
    return groups;
  }, [loadedGroups, locale]);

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

  // The next shadow/sunlight crossing changes slowly; a 30 s anchor keeps the
  // 24 h SGP4 scan off the per-tick path even at 600x playback.
  const illuminationAnchorMs = quantizeDown(sceneTime.getTime(), 30_000);
  const nextIllumination = useMemo(
    () =>
      selectedRecord
        ? nextIlluminationTransition(selectedRecord.record, new Date(illuminationAnchorMs), {
            windowHours: 24,
            stepSeconds: 30
          })
        : null,
    [selectedRecord, illuminationAnchorMs]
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

  // Topocentric look angles for the selected object at the instant on screen.
  const selectedLookAngles = useMemo(() => {
    const source = selectedTelemetry ?? selectedObject;
    return source ? lookAnglesFromEcf(observer, source.positionKm) : null;
  }, [observer, selectedObject, selectedTelemetry]);

  // Same look plus range rate / sunlight for the radio Doppler and visibility rows.
  const selectedObserverLook = useMemo(
    () => (selectedRecord ? lookAnglesAt(selectedRecord.record, observer, sceneTime) : null),
    [observer, sceneTime, selectedRecord]
  );

  // Observer sky darkness follows the same coarse minute anchor as passes.
  const observerSunElevationDeg = useMemo(
    () => sunElevationDeg(observer, new Date(passesAnchorMs)),
    [observer, passesAnchorMs]
  );

  const passesVisible = activeDrawer === "analysis" && analysisTab === "passes";
  const passes = useMemo(() => {
    // A pass sweep is only useful while its results are visible. In particular,
    // accelerated playback crosses the scene-time minute grid every real tick.
    if (!passesVisible || !selectedRecord) return [];
    return predictPasses(
      selectedRecord.record,
      observer,
      new Date(passesAnchorMs),
      {
        windowHours: passWindowHours,
        minElevationDeg,
        maxResults: passWindowHours > 48 ? 12 : 6
      }
    );
  }, [minElevationDeg, observer, passesAnchorMs, passesVisible, passWindowHours, selectedRecord]);

  const rendezvousVisible = activeDrawer === "analysis" && analysisTab === "rendezvous";
  const scan = useRendezvousScan({
    indexedRecords, selectedRecord, visible: rendezvousVisible,
    workerNonce, recordsVersionRef, sceneTimeRef
  });

  // Watchlist pass planner: only watched records cross to its worker, and only
  // while the watchlist is open or pass alerts are switched on. Anchored to the
  // real wall clock so alerts line up with notifications.
  const watchlistEntries = useMemo(() => {
    const entries: PassPlanEntry[] = [];
    for (const id of watchlist) {
      const row = recordByNorad.get(id);
      if (row) entries.push({ id, name: row.record.OBJECT_NAME, record: row.record });
    }
    return entries;
  }, [recordByNorad, watchlist]);
  const watchlistPassesEnabled = activeDrawer === "watchlist" || alertRule.enabled;
  const {
    items: watchlistPasses,
    loading: watchlistPassesLoading,
    error: watchlistPassesError
  } = useWatchlistPasses({
    entries: watchlistEntries,
    observer,
    enabled: watchlistPassesEnabled,
    anchorMs: wallMinuteMs,
    windowHours: 24,
    minElevationDeg,
    visibleOnly: true
  });

  // "Tonight": visible passes over the next 24 h for the curated notable
  // objects plus the watchlist. Only computed while the Tonight page is open.
  const tonightVisible = activeDrawer === "analysis" && analysisTab === "tonight";
  const tonightEntries = useMemo(() => {
    const entries: PassPlanEntry[] = [];
    const seen = new Set<string>();
    for (const notable of NOTABLE_OBJECTS) {
      if (seen.has(notable.noradId)) continue;
      const row = recordByNorad.get(notable.noradId);
      if (!row) continue;
      seen.add(notable.noradId);
      entries.push({ id: notable.noradId, name: row.record.OBJECT_NAME, record: row.record });
    }
    for (const id of watchlist) {
      if (seen.has(id)) continue;
      const row = recordByNorad.get(id);
      if (!row) continue;
      seen.add(id);
      entries.push({ id, name: row.record.OBJECT_NAME, record: row.record });
    }
    return entries;
  }, [recordByNorad, watchlist]);
  const {
    items: tonightItems,
    loading: tonightLoading,
    error: tonightError
  } = useWatchlistPasses({
    entries: tonightEntries,
    observer,
    enabled: tonightVisible,
    anchorMs: passesAnchorMs,
    windowHours: 24,
    minElevationDeg,
    visibleOnly: true
  });
  const tonightRows = useMemo<TonightRow[]>(
    () =>
      tonightItems.map((item) => {
        const row = recordByNorad.get(item.id);
        return {
          ...item,
          magnitude: row ? estimatePassMagnitude(row.record, observer, item.pass) : null
        };
      }),
    [observer, recordByNorad, tonightItems]
  );
  const selectedMagnitude = useMemo(
    () => (selectedRecord ? estimateMagnitude(selectedRecord.record, observer, sceneTime) : null),
    [observer, sceneTime, selectedRecord]
  );
  const enrichment = useEnrichment(selectedId);

  const notifyPassAlert = useCallback(
    (alert: PassAlert) => {
      if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
      const start = alert.pass.visibleStartAt ?? alert.pass.startAt;
      const body = `${formatDateTimeShort(start)} · ${Math.round(alert.pass.peakElevationDeg)}° · ${azimuthToCompass(alert.pass.startAzimuthDeg)} · ${observerLat.toFixed(2)}°, ${observerLon.toFixed(2)}°`;
      try {
        new Notification(`${alert.name} · ${t.passAlertTitle}`, { body, tag: alert.key });
      } catch {
        // Some browsers throw when notifications are blocked at the OS level.
      }
    },
    [observerLat, observerLon, t]
  );

  const { activeAlert, dismissAlert } = usePassAlerts({
    enabled: alertRule.enabled,
    leadMinutes: alertRule.leadMinutes,
    items: watchlistPasses,
    onNotify: notifyPassAlert
  });

  const handleToggleAlerts = useCallback(() => {
    const next = !alertRule.enabled;
    if (next && typeof Notification !== "undefined") {
      if (Notification.permission === "default") {
        void Notification.requestPermission()
          .then((permission) => setNotificationPermission(permission))
          .catch(() => setNotificationPermission("denied"));
      } else {
        setNotificationPermission(Notification.permission);
      }
    }
    setAlertRule({ ...alertRule, enabled: next });
  }, [alertRule, setAlertRule]);

  const handleLeadMinutesChange = useCallback(
    (leadMinutes: number) => setAlertRule({ ...alertRule, leadMinutes }),
    [alertRule, setAlertRule]
  );

  const jumpToPass = useCallback(
    (id: string, pass: PassWindow) => {
      const peakMs = Date.parse(pass.peakAt);
      if (Number.isFinite(peakMs)) setExactTime(new Date(peakMs));
      setSelectedId(id);
      focusAfterNextSnapshot(id);
    },
    [focusAfterNextSnapshot, setExactTime]
  );

  const handleJumpToSelectedPass = useCallback(
    (pass: PassWindow) => {
      const id = selectedIdRef.current;
      if (id) jumpToPass(id, pass);
    },
    [jumpToPass]
  );

  const handleJumpToWatchlistPass = useCallback(
    (item: PassPlanItem) => jumpToPass(item.id, item.pass),
    [jumpToPass]
  );

  const exportWatchlistIcs = useCallback(() => {
    if (watchlistPasses.length === 0) return;
    const events = watchlistPasses.map((item) => ({
      objectName: item.name,
      noradId: item.id,
      pass: item.pass
    }));
    downloadIcs(
      `orbital-field-watchlist-${csvTimestamp()}.ics`,
      buildPassesIcs(events, {
        calendarName: `${t.watchlist} · ${t.appName}`,
        alarmMinutes: alertRule.leadMinutes || 10,
        describe: (event) => passIcsDescribe(t, event),
        location: `${observerLat.toFixed(4)}, ${observerLon.toFixed(4)}`
      })
    );
  }, [alertRule.leadMinutes, observerLat, observerLon, t, watchlistPasses]);

  const handleFindLaunch = useCallback(
    (designator: string) => {
      setQuery(designator);
      setActiveDrawer("search");
    },
    [setActiveDrawer, setQuery]
  );

  const toggleNightMode = useCallback(() => setNightMode((value) => !value), [setNightMode]);
  const toggleSkyView = useCallback(() => setSkyView((value) => !value), []);

  const handleScreenshot = () => {
    globeRef.current?.takeScreenshot();
  };

  const exportVisibleCsv = useCallback(() => {
    // Both getters read the same snapshot synchronously; the pooled views are
    // consumed into CSV text before any later reply can mutate them.
    const objects = store.getVisibleObjects();
    const meta = store.getVisibleMeta();
    const labels = new Map(AVAILABLE_CATALOGS.map((catalog) => [catalog.id, catalog.label[locale]]));
    const csv = buildCatalogCsv(
      objects.map((object, index) => ({ object, meta: meta[index] })),
      { groupLabel: (id) => labels.get(id) ?? id }
    );
    downloadCsv(`orbital-field-visible-${csvTimestamp()}.csv`, csv);
  }, [store, locale]);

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
      {researchOpen && <OrbitLab locale={locale} selection={{mode:"research", tab:researchOpen}} onClose={() => {
        setResearchOpen(null);
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }}/>}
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
            <SearchDrawer
              t={t}
              query={query}
              onQueryChange={setQuery}
              store={store}
              onSelect={handleSelectAndFocus}
              quickPicks={searchQuickPicks}
            />
          ) : null}

          {activeDrawer === "filters" ? (
            <FilterDrawer
              t={t}
              filters={filters}
              visibleCount={counts.visibleCount}
              indexedCount={indexedRecords.length}
            />
          ) : null}

          {activeDrawer === "analysis" ? (
            <AnalysisDrawer
              records={recordByNorad}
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
              observerSunElevationDeg={observerSunElevationDeg}
              locale={locale}
              store={store}
              sceneTime={sceneTime}
              passWindowHours={passWindowHours}
              onPassWindowHoursChange={setPassWindowHours}
              onJumpToPass={handleJumpToSelectedPass}
              frequencyMhz={frequencyMhz}
              tonightRows={tonightRows}
              tonightLoading={tonightLoading}
              tonightError={tonightError}
              tonightHasTargets={tonightEntries.length > 0}
              onJumpToTonightPass={handleJumpToWatchlistPass}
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
              upcomingPasses={watchlistPasses}
              upcomingLoading={watchlistPassesLoading}
              upcomingError={watchlistPassesError}
              alertRule={alertRule}
              notificationPermission={notificationPermission}
              onToggleAlerts={handleToggleAlerts}
              onLeadMinutesChange={handleLeadMinutesChange}
              onJumpToPass={handleJumpToWatchlistPass}
              onExportPassesIcs={exportWatchlistIcs}
              locale={locale}
              observer={observerState}
            />
          ) : null}

          {activeDrawer === "status" ? (
            <StatusPanel
              t={t}
              locale={locale}
              loadedGroups={loadedGroups}
              loadErrors={loadErrors}
              dataNowMs={dataNowMs}
              records={recordMeta}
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
              visibleCount={counts.visibleCount}
              onExportCsv={exportVisibleCsv}
              nightMode={nightMode}
              onToggleNightMode={toggleNightMode}
            />
          ) : null}
        </ExplorerDrawer>
      ) : null}

      <section className={clsx("stage", skyView && "sky-mode")} ref={stageRef}>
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
          skyView={skyView}
          onToggleSkyView={toggleSkyView}
        />

        {activeAlert ? (
          <div className="pass-alert" role="alert">
            <span className="pass-alert-dot" aria-hidden />
            <div className="pass-alert-text">
              <strong>
                {activeAlert.name} · {t.passAlertTitle}
              </strong>
              <small>
                {formatDateTimeShort(
                  activeAlert.pass.visibleStartAt ?? activeAlert.pass.startAt
                )}{" "}
                · {Math.round(activeAlert.pass.peakElevationDeg)}° ·{" "}
                {azimuthToCompass(activeAlert.pass.startAzimuthDeg)} ·{" "}
                {observerLat.toFixed(2)}°, {observerLon.toFixed(2)}°
              </small>
            </div>
            <button
              className="mini-button"
              type="button"
              onClick={() => {
                jumpToPass(activeAlert.id, activeAlert.pass);
                dismissAlert();
              }}
            >
              {t.jumpToPass}
            </button>
            <button
              className="icon-button compact"
              type="button"
              onClick={dismissAlert}
              aria-label={t.close}
              title={t.close}
            >
              ✕
            </button>
          </div>
        ) : null}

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

        {skyView ? (
          <SkyStage
            t={t}
            store={store}
            observer={observer}
            sceneTime={sceneTime}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onClose={() => setSkyView(false)}
          />
        ) : null}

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
          groups={legendGroups}
        />

        {showInitialLoading ? <OrbitalLoader label={t.loadingObjects} /> : null}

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
        nextIllumination={nextIllumination}
        lookAngles={selectedLookAngles}
        observerLook={selectedObserverLook}
        frequencyMhz={frequencyMhz}
        onFrequencyChange={setFrequencyMhz}
        onFindLaunch={handleFindLaunch}
        locale={locale}
        satcat={enrichment.satcat}
        transmitters={enrichment.transmitters}
        magnitude={selectedMagnitude}
      />
    </main>
  );
}
