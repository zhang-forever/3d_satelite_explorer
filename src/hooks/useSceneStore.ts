"use client";

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { MutableRefObject, RefObject } from "react";

import type { GlobeSceneHandle } from "@/components/GlobeScene";
import type { IndexedRecord } from "@/lib/explorer-types";
import {
  createSatrec,
  objectClass,
  propagateWithSatrec,
  type PropagatedObject
} from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";

/** Stable empty result for the disabled subscription path. */
const EMPTY_OBJECTS: PropagatedObject[] = [];

/**
 * Narrow React bindings for the scene store. Each hook subscribes to exactly
 * the slice a panel shows, so a 1 Hz snapshot only re-renders a component when
 * the value it displays actually changed.
 */
export function useStoreVersion(
  store: SceneStore | null | undefined,
  enabled = true
): number {
  const active = Boolean(store) && enabled;
  const subscribe = useCallback(
    (listener: () => void) => (active && store ? store.subscribe(listener) : () => {}),
    [store, active]
  );
  const getSnapshot = useCallback(
    () => (active && store ? store.getVersion() : 0),
    [store, active]
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Counts are a stable object: the consumer re-renders only when they change. */
export function useSceneCounts(store: SceneStore) {
  return useSyncExternalStore(store.subscribe, store.getCounts, store.getCounts);
}

/** Search rows are only materialised while the query is non-empty. */
export function useSearchResults(store: SceneStore, query: string) {
  const enabled = query.trim().length > 0;
  // Re-renders on every store version, so the rows below are always fresh;
  // when the query is empty the subscription is dropped entirely.
  useStoreVersion(store, enabled);
  return enabled ? store.getSearchResults(40, query) : EMPTY_OBJECTS;
}

/** Watchlist telemetry subscribes only while its drawer is open. */
export function useWatchlistObjects(
  store: SceneStore,
  watchlist: string[],
  enabled: boolean
) {
  useStoreVersion(store, enabled);
  return enabled ? store.getWatchlistObjects(watchlist) : EMPTY_OBJECTS;
}

// ---------------------------------------------------------------------------
// Selection sync
// ---------------------------------------------------------------------------

/**
 * Keeps the selection consistent with the record set and defers camera focus
 * until the worker has produced a snapshot for the requested instant.
 *
 * Selection belongs to the record set, not to the filters: an object hidden by
 * a search stays selected, but unloading its catalog falls back to the first
 * visible object. Both paths run from store subscriptions, never a render.
 */
export function useSelectionSync(
  store: SceneStore,
  selectedIdRef: MutableRefObject<string | null>,
  setSelectedId: (id: string | null) => void,
  globeRef: RefObject<GlobeSceneHandle | null>
) {
  useEffect(() => {
    const syncSelection = () => {
      const current = selectedIdRef.current;
      // A record removed from the set falls back, and so does a record hidden
      // by a filter — but a search hit stays selected even while not drawn.
      if (current && store.hasRecord(current) && store.isVisibleByFilters(current)) return;
      const first = store.getFirstVisibleId();
      if (first !== current) setSelectedId(first);
    };
    syncSelection();
    return store.subscribe(syncSelection);
  }, [store, selectedIdRef, setSelectedId]);

  const pendingFocusRef = useRef<{ id: string; afterPerf: number } | null>(null);

  useEffect(() => {
    return store.subscribe(() => {
      const pending = pendingFocusRef.current;
      if (!pending) return;
      // The worker is still propagating the new scene time; focusing now would
      // fly the camera to the satellite's previous position.
      if (store.getSnapshotPerfMs() === pending.afterPerf) return;
      pendingFocusRef.current = null;
      if (store.hasRecord(pending.id)) globeRef.current?.focus(pending.id);
    });
  }, [store, globeRef]);

  const focusAfterNextSnapshot = useCallback(
    (id: string) => {
      pendingFocusRef.current = { id, afterPerf: store.getSnapshotPerfMs() };
    },
    [store]
  );

  return { focusAfterNextSnapshot };
}

// ---------------------------------------------------------------------------
// Selected-object telemetry
// ---------------------------------------------------------------------------

/**
 * Telemetry for the selected object at the exact `sceneTime`.
 *
 * The worker propagates one tick ahead, so its reply (and everything derived
 * from it) is in the future. The inspector must show the instant the user is
 * looking at, so the selected record is re-propagated here on the main thread —
 * one object per clock tick, which is cheap, and the parsed satrec is reused
 * until the record changes.
 */
export function useSelectedTelemetry(
  record: IndexedRecord | null,
  sceneTime: Date
): PropagatedObject | null {
  const satrec = useMemo(() => {
    if (!record) return null;
    try {
      return createSatrec(record.record);
    } catch {
      return null;
    }
  }, [record]);

  return useMemo(() => {
    if (!record || !satrec) return null;
    return propagateWithSatrec(
      satrec,
      record.record,
      sceneTime,
      record.groupId,
      objectClass(record.record)
    );
  }, [record, satrec, sceneTime]);
}
