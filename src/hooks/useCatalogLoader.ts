"use client";

import { useEffect, useRef, useState } from "react";

import { AVAILABLE_CATALOGS, catalogsDataUrl, groupDataUrl, IS_SNAPSHOT_MODE } from "@/lib/dataAccess";
import type { OmmRecord } from "@/lib/orbit";

import { fallbackCatalogs, isApiObject, isOmmRecord, readApiResponse } from "@/lib/explorer-api";
import { DATA_REQUEST_TIMEOUT_MS } from "@/lib/explorer-constants";
import type { CatalogSummary, LoadedGroup } from "@/lib/explorer-types";

// Stale-while-revalidate replies are served from the old cache while the
// server refreshes upstream. Re-request a group a few times so the refreshed
// records reach the UI without a manual reload.
const STALE_RETRY_DELAYS_MS = [5_000, 15_000, 30_000];
/** Background preloading is polite to CelesTrak: three groups at a time. */
const MAX_BACKGROUND_CONCURRENCY = 3;

function mergeCatalogSummaries(summaries: unknown): CatalogSummary[] | null {
  if (!Array.isArray(summaries) || !summaries.every((catalog) =>
    isApiObject(catalog) && AVAILABLE_CATALOGS.some((known) => known.id === catalog.id) &&
    typeof catalog.cachedCount === "number" && Number.isFinite(catalog.cachedCount) &&
    typeof catalog.stale === "boolean")) return null;
  return fallbackCatalogs().map((known) => {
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
export function useCatalogLoader() {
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
        const merged = mergeCatalogSummaries(payload.catalogs);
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
        const merged = mergeCatalogSummaries(payload.catalogs);
        if (merged) setCatalogs(merged);
      })
      .catch(() => undefined);
  };

  const loadGroup = async (groupId: string, force = false, reload = false) => {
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
          error: typeof payload.error === "string" ? payload.error : null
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

    // 默认全选：在主线程空闲时再把剩余分组拉上。已经在请求中、已加载、
    // 或用户明确卸载的分组会被跳过。并发上限为 3，既避免首屏空窗期，也不
    // 让上游 CelesTrak 被瞬时 17 路并发直接打挂。
    let cancelled = false;
    let idleHandle: number | undefined;
    let fallbackTimer: number | undefined;
    const kick = () => {
      if (cancelled) return;
      const queue = AVAILABLE_CATALOGS.filter(
        (catalog) =>
          !groupRequestsRef.current.has(catalog.id) &&
          !loadedGroupsRef.current[catalog.id] &&
          !unloadedGroupsRef.current.has(catalog.id)
      );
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
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      idleHandle = window.requestIdleCallback(kick, { timeout: 3000 });
    } else {
      fallbackTimer = window.setTimeout(kick, 500);
    }

    // No abort on cleanup: StrictMode remounts this effect immediately and
    // cancelling the in-flight download only produced net::ERR_ABORTED. Late
    // replies are still discarded by `isCurrentRequest`, and the timeout in
    // `loadGroup` aborts a stalled request. Timers, however, must never fire
    // after unmount.
    return () => {
      cancelled = true;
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
    await Promise.all(Object.keys(loadedGroups).map((groupId) => loadGroup(groupId, true)));
  };

  const loadAllGroups = () => {
    for (const catalog of AVAILABLE_CATALOGS) {
      if (loadingGroups[catalog.id]) continue;
      if (!loadedGroups[catalog.id]) void loadGroup(catalog.id, Boolean(loadErrors[catalog.id]));
    }
  };

  /** Explicit retry from the error banner: bypasses the server-side cooldown. */
  const retryAllGroups = () => {
    for (const catalog of AVAILABLE_CATALOGS) {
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
    unloadAllGroups
  };
}
