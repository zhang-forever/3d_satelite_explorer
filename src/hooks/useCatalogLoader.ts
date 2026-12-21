"use client";

import { useEffect, useRef, useState } from "react";

import { AVAILABLE_CATALOGS, catalogsDataUrl, groupDataUrl, IS_SNAPSHOT_MODE } from "@/lib/dataAccess";
import { CUSTOM_CATALOG, type CatalogDefinition } from "@/lib/catalogs";
import { isOmmRecord as isStrictOmmRecord } from "@/lib/orbit";
import { MAX_CUSTOM_RECORDS } from "@/lib/tle";
import type { OmmRecord } from "@/lib/orbit";

import { fallbackCatalogs, isApiObject, isOmmRecord, readApiResponse } from "@/lib/explorer-utils";
import { DATA_REQUEST_TIMEOUT_MS } from "@/lib/explorer-types";
import type { CatalogSummary, LoadedGroup } from "@/lib/explorer-types";
import type { SceneStore } from "@/lib/sceneStore";

// Stale-while-revalidate replies are served from the old cache while the
// server refreshes upstream. Re-request a group a few times so the refreshed
// records reach the UI without a manual reload.
const STALE_RETRY_DELAYS_MS = [5_000, 15_000, 30_000];
/** Background preloading is polite to CelesTrak: three groups at a time. */
const MAX_BACKGROUND_CONCURRENCY = 3;
/**
 * When the shell hands over its scene store, background preloading waits until
 * the first propagated snapshot is actually on screen: loading 17 sibling groups
 * immediately flooded the network and forced the worker to re-pack every
 * cumulative record set while the first frame was still being drawn.
 */
const PRELOAD_SAFETY_MS = 8000;

type CatalogLoaderOptions = {
  /** Scene store whose first visible snapshot gates background preloading. */
  preloadStore?: Pick<SceneStore, "getCounts" | "subscribe">;
};
/** localStorage key is local to this hook; `explorer-types` owns the shared keys. */
const CUSTOM_STORAGE_KEY = "orbital-field:custom-records";

function readStoredCustomRecords(): OmmRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isStrictOmmRecord).slice(0, MAX_CUSTOM_RECORDS);
  } catch (error) {
    console.warn("[Catalog] Custom record storage could not be read", {
      kind: error instanceof Error ? error.name : "UnknownError"
    });
    return [];
  }
}

function writeStoredCustomRecords(records: OmmRecord[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(records));
  } catch (error) {
    console.warn("[Catalog] Custom records could not be persisted", {
      kind: error instanceof Error ? error.name : "UnknownError"
    });
  }
}

function mergeCatalogSummaries(summaries: unknown, customCount = 0): CatalogSummary[] | null {
  if (!Array.isArray(summaries) || !summaries.every((catalog) =>
    isApiObject(catalog) && AVAILABLE_CATALOGS.some((known) => known.id === catalog.id) &&
    typeof catalog.cachedCount === "number" && Number.isFinite(catalog.cachedCount) &&
    typeof catalog.stale === "boolean")) return null;
  return fallbackCatalogs().map((known) => {
    // The server never knows about the local-only group: keep the count the
    // importer wrote instead of resetting it to the fallback zero.
    if (known.virtual) return { ...known, cachedCount: customCount, stale: false };
    const summary = (summaries as CatalogSummary[]).find((catalog) => catalog.id === known.id);
    return summary ? { ...known, cachedCount: summary.cachedCount,
      fetchedAt: typeof summary.fetchedAt === "string" ? summary.fetchedAt : null,
      checkedAt: typeof summary.checkedAt === "string" ? summary.checkedAt : null,
      sourceUpdatedAt: typeof summary.sourceUpdatedAt === "string" ? summary.sourceUpdatedAt : null,
      stale: summary.stale, error: typeof summary.error === "string" ? summary.error : null } : known;
  });
}

/**
 * Catalog metadata plus on-demand group loading.
 *
 * Catalog membership is tracked separately from propagation so the UI can keep
 * an object listed (or hide it) independently of whether the worker has caught
 * up with the latest record set.
 */
export function useCatalogLoader(options: CatalogLoaderOptions = {}) {
  const preloadStore = options.preloadStore;
  const [catalogs, setCatalogs] = useState<CatalogSummary[]>(fallbackCatalogs);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loadedGroups, setLoadedGroups] = useState<Record<string, LoadedGroup>>({});
  const [loadingGroups, setLoadingGroups] = useState<Record<string, boolean>>({});
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});
  const loadedGroupsRef = useRef<Record<string, LoadedGroup>>({});
  const groupRequestsRef = useRef(new Map<string, AbortController>());
  const staleRetryTimersRef = useRef(new Map<string, number>());
  const staleRetryCountsRef = useRef(new Map<string, number>());
  /** Groups the user explicitly unloaded: background preloading must not re-add them. */
  const unloadedGroupsRef = useRef(new Set<string>());
  const [customRecords, setCustomRecords] = useState<OmmRecord[]>([]);
  const customRecordsRef = useRef<OmmRecord[]>([]);

  /**
   * Commit the custom record set: persist it, then hydrate (or remove) the
   * virtual group. No network call is ever involved.
   */
  const applyCustomRecords = (records: OmmRecord[]) => {
    const capped = records.slice(0, MAX_CUSTOM_RECORDS);
    customRecordsRef.current = capped;
    setCustomRecords(capped);
    writeStoredCustomRecords(capped);
    const nextLoaded = { ...loadedGroupsRef.current };
    if (capped.length === 0) {
      delete nextLoaded[CUSTOM_CATALOG.id];
    } else {
      nextLoaded[CUSTOM_CATALOG.id] = {
        catalog: CUSTOM_CATALOG,
        records: capped,
        fetchedAt: null,
        sourceUpdatedAt: null,
        stale: false,
        cacheState: "hit",
        error: null
      };
    }
    loadedGroupsRef.current = nextLoaded;
    setLoadedGroups(nextLoaded);
    setCatalogs((current) => current.map((catalog) =>
      catalog.id === CUSTOM_CATALOG.id
        ? { ...catalog, cachedCount: capped.length, stale: false, error: null }
        : catalog));
  };

  // Hydrate imported objects from localStorage before the default groups load.
  // StrictMode mounts twice; re-reading the same storage is idempotent.
  useEffect(() => {
    const stored = readStoredCustomRecords();
    if (stored.length > 0) applyCustomRecords(stored);
    // Mount-only: `applyCustomRecords` only closes over refs and setters.
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // Development StrictMode mounts effects twice. Aborting in the cleanup
    // would cancel a perfectly good request and show net::ERR_ABORTED in the
    // console, so the response is ignored instead of cancelled; only the
    // timeout may abort.
    let active = true;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, DATA_REQUEST_TIMEOUT_MS);
    fetch(catalogsDataUrl(), { signal: controller.signal })
      .then(readApiResponse)
      .then((payload) => {
        if (!active || controller.signal.aborted) return;
        const merged = mergeCatalogSummaries(payload.catalogs, customRecordsRef.current.length);
        if (!merged) throw new Error("Invalid catalog response");
        setCatalogs(merged);
      })
      .catch((error: unknown) => {
        if (!active || (controller.signal.aborted && !timedOut)) return;
        setCatalogError(timedOut ? "Catalog request timed out" : error instanceof Error ? error.message : "Unable to load catalogs");
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, []);

  const clearStaleRetry = (groupId: string) => {
    const timer = staleRetryTimersRef.current.get(groupId);
    if (timer !== undefined) window.clearTimeout(timer);
    staleRetryTimersRef.current.delete(groupId);
    staleRetryCountsRef.current.delete(groupId);
  };

  const scheduleStaleRetry = (groupId: string) => {
    if (staleRetryTimersRef.current.has(groupId)) return;
    const attempt = staleRetryCountsRef.current.get(groupId) ?? 0;
    if (attempt >= STALE_RETRY_DELAYS_MS.length) return;
    staleRetryCountsRef.current.set(groupId, attempt + 1);
    const timer = window.setTimeout(() => {
      staleRetryTimersRef.current.delete(groupId);
      // A plain reload: the server answers from its refreshed cache when ready.
      void loadGroup(groupId, false, true);
    }, STALE_RETRY_DELAYS_MS[attempt]);
    staleRetryTimersRef.current.set(groupId, timer);
  };

  // After an automatic reload picks up a background refresh, re-read the
  // catalog summaries so the status panel matches the server cache.
  const refreshCatalogSummaries = () => {
    void fetch(catalogsDataUrl())
      .then(readApiResponse)
      .then((payload) => {
        const merged = mergeCatalogSummaries(payload.catalogs, customRecordsRef.current.length);
        if (merged) setCatalogs(merged);
      })
      .catch(() => undefined);
  };

  const loadGroup = async (groupId: string, force = false, reload = false) => {
    // The custom group only ever comes from localStorage.
    if (groupId === CUSTOM_CATALOG.id) return;
    if (groupRequestsRef.current.has(groupId)) return;
    if (!force && !reload && loadedGroupsRef.current[groupId]) return;
    unloadedGroupsRef.current.delete(groupId);
    const catalog = AVAILABLE_CATALOGS.find((item) => item.id === groupId);
    if (!catalog) return;
    const controller = new AbortController();
    groupRequestsRef.current.set(groupId, controller);
    const isCurrentRequest = () => groupRequestsRef.current.get(groupId) === controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, DATA_REQUEST_TIMEOUT_MS);
    setLoadingGroups((current) => ({ ...current, [groupId]: true }));
    setLoadErrors((current) => {
      const next = { ...current };
      delete next[groupId];
      return next;
    });
    try {
      const response = await fetch(groupDataUrl(groupId, force), { signal: controller.signal });
      const payload = await readApiResponse(response);
      if (!isCurrentRequest() || controller.signal.aborted) return;
      if (!isApiObject(payload.group) || payload.group.id !== groupId ||
          !Array.isArray(payload.records) || !payload.records.every(isOmmRecord)) {
        throw new Error("Invalid GP catalog response");
      }
      loadedGroupsRef.current = {
        ...loadedGroupsRef.current,
        [groupId]: {
          catalog,
          records: payload.records,
          fetchedAt: typeof payload.fetchedAt === "string" ? payload.fetchedAt : null,
          checkedAt: typeof payload.checkedAt === "string" ? payload.checkedAt : null,
          sourceUpdatedAt: typeof payload.sourceUpdatedAt === "string" ? payload.sourceUpdatedAt : null,
          stale: Boolean(payload.stale),
          cacheState: typeof payload.cacheState === "string" ? payload.cacheState : "miss",
          error: typeof payload.error === "string" ? payload.error : null,
          source: payload.source === "bundled" ? "bundled" : payload.source === "live" ? "live" : undefined
        }
      };
      setLoadedGroups(loadedGroupsRef.current);
      setCatalogError(null);
      setCatalogs((current) =>
        current.map((catalog) =>
          catalog.id === groupId
            ? {
                ...catalog,
                cachedCount: (payload.records as OmmRecord[]).length,
                fetchedAt: typeof payload.fetchedAt === "string" ? payload.fetchedAt : catalog.fetchedAt,
                checkedAt: typeof payload.checkedAt === "string" ? payload.checkedAt : null,
                sourceUpdatedAt: typeof payload.sourceUpdatedAt === "string" ? payload.sourceUpdatedAt : catalog.sourceUpdatedAt,
                stale: Boolean(payload.stale),
                error: typeof payload.error === "string" ? payload.error : null
              }
            : catalog
        )
      );
      // A static export cannot refresh its own snapshots; only the server path
      // has a background refresh worth polling.
      if (!IS_SNAPSHOT_MODE && payload.stale && !force) scheduleStaleRetry(groupId);
      else {
        clearStaleRetry(groupId);
        if (reload && !IS_SNAPSHOT_MODE) refreshCatalogSummaries();
      }
    } catch (error) {
      if (!isCurrentRequest() || (controller.signal.aborted && !timedOut)) return;
      setLoadErrors((current) => ({
        ...current,
        [groupId]: timedOut ? "Data request timed out" : error instanceof Error ? error.message : "Unable to load catalog"
      }));
    } finally {
      window.clearTimeout(timeout);
      if (isCurrentRequest()) {
        groupRequestsRef.current.delete(groupId);
        setLoadingGroups((current) => ({ ...current, [groupId]: false }));
      }
    }
  };

  /**
   * Snapshot builds ship every group as a static file, so the background wave
   * can fetch all remaining groups in parallel and commit them in ONE state
   * update. That re-indexes the catalog and re-propagates the worker once
   * instead of 17 times, cutting full-catalog load time dramatically.
   */
  const loadSnapshotGroups = async (catalogs: CatalogDefinition[]) => {
    if (catalogs.length === 0) return;
    const controllers = new Map<string, AbortController>();
    setLoadingGroups((current) => {
      const next = { ...current };
      for (const catalog of catalogs) next[catalog.id] = true;
      return next;
    });
    setLoadErrors((current) => {
      const next = { ...current };
      for (const catalog of catalogs) delete next[catalog.id];
      return next;
    });
    const results = await Promise.all(
      catalogs.map(async (catalog) => {
        const controller = new AbortController();
        controllers.set(catalog.id, controller);
        groupRequestsRef.current.set(catalog.id, controller);
        let timedOut = false;
        const timeout = window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, DATA_REQUEST_TIMEOUT_MS);
        try {
          const response = await fetch(groupDataUrl(catalog.id), { signal: controller.signal });
          const payload = await readApiResponse(response);
          if (
            !isApiObject(payload.group) ||
            payload.group.id !== catalog.id ||
            !Array.isArray(payload.records) ||
            !payload.records.every(isOmmRecord)
          ) {
            throw new Error("Invalid GP catalog response");
          }
          return { catalog, payload, error: null as string | null };
        } catch (error) {
          return {
            catalog,
            payload: null,
            error: timedOut
              ? "Data request timed out"
              : error instanceof Error
                ? error.message
                : "Unable to load catalog"
          };
        } finally {
          window.clearTimeout(timeout);
        }
      })
    );

    const nextGroups = { ...loadedGroupsRef.current };
    const errors: Record<string, string> = {};
    const loadedIds = new Set<string>();
    const summaries = new Map<string, { count: number; payload: Record<string, unknown> }>();
    for (const { catalog, payload, error } of results) {
      if (groupRequestsRef.current.get(catalog.id) !== controllers.get(catalog.id)) continue;
      groupRequestsRef.current.delete(catalog.id);
      if (unloadedGroupsRef.current.has(catalog.id)) continue;
      if (!payload) {
        if (error) errors[catalog.id] = error;
        continue;
      }
      const data = payload as Record<string, unknown>;
      loadedIds.add(catalog.id);
      nextGroups[catalog.id] = {
        catalog,
        records: data.records as OmmRecord[],
        fetchedAt: typeof data.fetchedAt === "string" ? data.fetchedAt : null,
        checkedAt: typeof data.checkedAt === "string" ? data.checkedAt : null,
        sourceUpdatedAt: typeof data.sourceUpdatedAt === "string" ? data.sourceUpdatedAt : null,
        stale: Boolean(data.stale),
        cacheState: typeof data.cacheState === "string" ? data.cacheState : "snapshot",
        error: typeof data.error === "string" ? data.error : null,
        source: data.source === "bundled" ? "bundled" : undefined
      };
      summaries.set(catalog.id, { count: (data.records as OmmRecord[]).length, payload: data });
    }
    loadedGroupsRef.current = nextGroups;
    setLoadedGroups(nextGroups);
    if (Object.keys(errors).length > 0) {
      setLoadErrors((current) => ({ ...current, ...errors }));
    }
    if (loadedIds.size > 0) setCatalogError(null);
    setCatalogs((current) =>
      current.map((catalog) => {
        const summary = summaries.get(catalog.id);
        if (!summary) return catalog;
        const data = summary.payload;
        return {
          ...catalog,
          cachedCount: summary.count,
          fetchedAt: typeof data.fetchedAt === "string" ? data.fetchedAt : catalog.fetchedAt,
          checkedAt: typeof data.checkedAt === "string" ? data.checkedAt : null,
          sourceUpdatedAt:
            typeof data.sourceUpdatedAt === "string" ? data.sourceUpdatedAt : catalog.sourceUpdatedAt,
          stale: Boolean(data.stale),
          error: typeof data.error === "string" ? data.error : null
        };
      })
    );
    setLoadingGroups((current) => {
      const next = { ...current };
      for (const catalog of catalogs) {
        if (groupRequestsRef.current.get(catalog.id) === undefined) next[catalog.id] = false;
      }
      return next;
    });
  };

  const unloadGroup = (groupId: string) => {
    clearStaleRetry(groupId);
    unloadedGroupsRef.current.add(groupId);
    groupRequestsRef.current.get(groupId)?.abort();
    groupRequestsRef.current.delete(groupId);
    const next = { ...loadedGroupsRef.current };
    delete next[groupId];
    loadedGroupsRef.current = next;
    setLoadedGroups(next);
    setLoadingGroups((current) => ({ ...current, [groupId]: false }));
    setLoadErrors((current) => {
      if (!current[groupId]) return current;
      const next = { ...current };
      delete next[groupId];
      return next;
    });
  };

  const toggleGroup = (groupId: string) => {
    if (groupId === CUSTOM_CATALOG.id) {
      // Local membership only: hide the group, or bring the stored records back.
      if (loadedGroupsRef.current[groupId]) unloadGroup(groupId);
      else if (customRecordsRef.current.length > 0) applyCustomRecords(customRecordsRef.current);
      return;
    }
    if (loadingGroups[groupId]) return;
    if (loadedGroups[groupId]) {
      unloadGroup(groupId);
    } else {
      // A group that previously failed should retry immediately instead of
      // returning the stored cooldown error until the cooldown expires.
      void loadGroup(groupId, Boolean(loadErrors[groupId]));
    }
  };

  useEffect(() => {
    // Captured once so the cleanup closes over stable map instances (the refs
    // are never reassigned, only mutated).
    const staleTimers = staleRetryTimersRef.current;
    const staleCounts = staleRetryCountsRef.current;
    // 先发出默认分组的请求，保证画面在 ~800ms 内出现卫星，不会空窗。
    const defaults = AVAILABLE_CATALOGS.filter((item) => item.defaultSelected);
    for (const catalog of defaults.length ? defaults : AVAILABLE_CATALOGS.slice(0, 1)) {
      void loadGroup(catalog.id);
    }

    // 默认全选：等默认目录的传播跑起来后，再在主线程空闲时把剩余分组拉上。
    // 已经在请求中、已加载、或用户明确卸载的分组会被跳过。并发上限为 3。
    let cancelled = false;
    let idleHandle: number | undefined;
    let fallbackTimer: number | undefined;
    let safetyTimer: number | undefined;
    let unsubscribeStore: (() => void) | undefined;
    let preloadStarted = false;
    const kick = () => {
      if (cancelled) return;
      const queue = AVAILABLE_CATALOGS.filter(
        (catalog) =>
          !catalog.virtual &&
          !groupRequestsRef.current.has(catalog.id) &&
          !loadedGroupsRef.current[catalog.id] &&
          !unloadedGroupsRef.current.has(catalog.id)
      );
      if (IS_SNAPSHOT_MODE) {
        if (queue.length > 0) void loadSnapshotGroups(queue);
        return;
      }
      let next = 0;
      let active = 0;
      const pump = () => {
        while (!cancelled && active < MAX_BACKGROUND_CONCURRENCY && next < queue.length) {
          const catalog = queue[next];
          next += 1;
          // The queue was captured when preloading started; re-check the live
          // refs so an unload (or an explicit load) during the pump is honored
          // instead of resurrecting the group.
          if (
            groupRequestsRef.current.has(catalog.id) ||
            loadedGroupsRef.current[catalog.id] ||
            unloadedGroupsRef.current.has(catalog.id)
          ) {
            continue;
          }
          active += 1;
          void loadGroup(catalog.id).finally(() => {
            active -= 1;
            pump();
          });
        }
      };
      pump();
    };
    const scheduleKick = () => {
      if (cancelled || preloadStarted) return;
      preloadStarted = true;
      if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
        idleHandle = window.requestIdleCallback(kick, { timeout: 2500 });
      } else {
        fallbackTimer = window.setTimeout(kick, 300);
      }
    };
    if (preloadStore) {
      const snapshotVisible = () => preloadStore.getCounts().visibleCount > 0;
      if (snapshotVisible()) {
        scheduleKick();
      } else {
        unsubscribeStore = preloadStore.subscribe(() => {
          if (!snapshotVisible()) return;
          unsubscribeStore?.();
          unsubscribeStore = undefined;
          if (safetyTimer !== undefined) window.clearTimeout(safetyTimer);
          scheduleKick();
        });
      }
      safetyTimer = window.setTimeout(scheduleKick, PRELOAD_SAFETY_MS);
    } else {
      // Standalone hook callers (tests, embedders) have no scene store to wait on.
      scheduleKick();
    }

    // No abort on cleanup: StrictMode remounts this effect immediately and
    // cancelling the in-flight download only produced net::ERR_ABORTED. Late
    // replies are still discarded by `isCurrentRequest`, and the timeout in
    // `loadGroup` aborts a stalled request. Timers, however, must never fire
    // after unmount.
    return () => {
      cancelled = true;
      unsubscribeStore?.();
      if (safetyTimer !== undefined) window.clearTimeout(safetyTimer);
      if (idleHandle !== undefined) window.cancelIdleCallback?.(idleHandle);
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      for (const timer of staleTimers.values()) window.clearTimeout(timer);
      staleTimers.clear();
      staleCounts.clear();
    };
    // Mount-only bootstrap: depending on loadGroup would restart the initial
    // catalog loads on every render. Ref-based dedupe keeps it idempotent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshLoaded = async () => {
    await Promise.all(Object.keys(loadedGroups)
      .filter((groupId) => !loadedGroups[groupId].catalog.virtual)
      .map((groupId) => loadGroup(groupId, true)));
  };

  const loadAllGroups = () => {
    if (IS_SNAPSHOT_MODE) {
      const queue = AVAILABLE_CATALOGS.filter(
        (catalog) =>
          !catalog.virtual &&
          !groupRequestsRef.current.has(catalog.id) &&
          !loadedGroupsRef.current[catalog.id]
      );
      if (queue.length > 0) void loadSnapshotGroups(queue);
      return;
    }
    for (const catalog of AVAILABLE_CATALOGS) {
      if (catalog.virtual || loadingGroups[catalog.id]) continue;
      if (!loadedGroups[catalog.id]) void loadGroup(catalog.id, Boolean(loadErrors[catalog.id]));
    }
  };

  /** Explicit retry from the error banner: bypasses the server-side cooldown. */
  const retryAllGroups = () => {
    for (const catalog of AVAILABLE_CATALOGS) {
      if (catalog.virtual) continue;
      if (!loadingGroups[catalog.id]) void loadGroup(catalog.id, true);
    }
  };

  const unloadAllGroups = () => {
    for (const catalog of AVAILABLE_CATALOGS) unloadedGroupsRef.current.add(catalog.id);
    for (const timer of staleRetryTimersRef.current.values()) window.clearTimeout(timer);
    staleRetryTimersRef.current.clear();
    staleRetryCountsRef.current.clear();
    for (const controller of groupRequestsRef.current.values()) controller.abort();
    groupRequestsRef.current.clear();
    loadedGroupsRef.current = {};
    setLoadedGroups({});
    setLoadingGroups({});
    setLoadErrors({});
  };

  /**
   * Merge imported records by NORAD id. New ids beyond the 200-record cap are
   * dropped and reported; an existing id is replaced in place.
   */
  const importCustomRecords = (records: OmmRecord[]) => {
    const next = new Map<string, OmmRecord>();
    for (const record of customRecordsRef.current) next.set(String(record.NORAD_CAT_ID), record);
    let added = 0;
    let updated = 0;
    let droppedForLimit = 0;
    for (const record of records) {
      const id = String(record.NORAD_CAT_ID);
      if (next.has(id)) {
        next.set(id, record);
        updated += 1;
      } else if (next.size >= MAX_CUSTOM_RECORDS) {
        droppedForLimit += 1;
      } else {
        next.set(id, record);
        added += 1;
      }
    }
    applyCustomRecords([...next.values()]);
    return { added, updated, droppedForLimit };
  };

  const removeCustomRecord = (noradId: string) => {
    applyCustomRecords(customRecordsRef.current.filter(
      (record) => String(record.NORAD_CAT_ID) !== noradId));
  };

  /** Bring a list of catalogs up without toggling off the ones already loaded. */
  const ensureGroupsLoaded = (groupIds: string[]) => {
    for (const groupId of groupIds) {
      if (groupId === CUSTOM_CATALOG.id) continue;
      if (!AVAILABLE_CATALOGS.some((catalog) => catalog.id === groupId)) continue;
      if (groupRequestsRef.current.has(groupId) || loadedGroupsRef.current[groupId]) continue;
      unloadedGroupsRef.current.delete(groupId);
      void loadGroup(groupId);
    }
  };

  const clearCustomRecords = () => applyCustomRecords([]);

  return {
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
    ensureGroupsLoaded,
    customRecords,
    importCustomRecords,
    removeCustomRecord,
    clearCustomRecords
  };
}

export type CatalogLoaderState = ReturnType<typeof useCatalogLoader>;
