"use client";

/**
 * Upcoming visible passes for the watchlist, computed off the main thread.
 *
 * A minute-grid anchor keeps the sweep to one run per minute; only the watched
 * records are sent to the worker. In environments without `Worker` (jsdom) the
 * pure predictor runs synchronously so the panel still works.
 */
import { useEffect, useRef, useState } from "react";

import {
  predictPassesForObjects,
  type PassPlanEntry,
  type PassPlanItem,
  type PassPlanOptions
} from "@/lib/passPlan";
import type { ObserverLocation } from "@/lib/passes";

export type WatchlistPassesOptions = {
  entries: PassPlanEntry[];
  observer: ObserverLocation;
  /** Only run while the results are shown or alerts need them. */
  enabled: boolean;
  /** Minute-grid anchor in ms (real wall clock for alerts). */
  anchorMs: number;
  windowHours: number;
  minElevationDeg: number;
  visibleOnly?: boolean;
};

type PlanReply =
  | { type: "plans"; requestId: number; items: PassPlanItem[] }
  | { type: "workerError"; requestId: number; message: string };

export function useWatchlistPasses({
  entries,
  observer,
  enabled,
  anchorMs,
  windowHours,
  minElevationDeg,
  visibleOnly = true
}: WatchlistPassesOptions) {
  const [items, setItems] = useState<PassPlanItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const requestRef = useRef(0);
  const entriesRef = useRef(entries);

  const entriesKey = entries.map((entry) => `${entry.id}:${entry.record.EPOCH}`).join("|");
  const observerLat = observer.latitudeDeg;
  const observerLon = observer.longitudeDeg;

  // Synced after commit so the effect below always posts the latest entries
  // without depending on a freshly allocated array identity.
  useEffect(() => {
    entriesRef.current = entries;
  });

  useEffect(() => {
    const requestId = ++requestRef.current;
    if (!enabled || entriesKey === "") {
      setItems([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    const options: PassPlanOptions = {
      windowHours,
      minElevationDeg,
      perObjectMax: 10,
      visibleOnly
    };
    const site: ObserverLocation = { latitudeDeg: observerLat, longitudeDeg: observerLon };

    const runSync = () => {
      try {
        const next = predictPassesForObjects(
          entriesRef.current,
          site,
          new Date(anchorMs),
          options
        );
        if (requestRef.current !== requestId) return;
        setItems(next);
        setLoading(false);
      } catch (err) {
        if (requestRef.current !== requestId) return;
        setError(err instanceof Error ? err.message : "Pass prediction failed");
        setItems([]);
        setLoading(false);
      }
    };

    if (typeof Worker === "undefined") {
      runSync();
      return;
    }

    if (!workerRef.current) {
      try {
        workerRef.current = new Worker(new URL("@/lib/passPlanWorker.ts", import.meta.url), {
          type: "module"
        });
      } catch {
        workerRef.current = null;
      }
    }
    const worker = workerRef.current;
    if (!worker) {
      runSync();
      return;
    }

    worker.onmessage = (event: MessageEvent<PlanReply>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestRef.current) return;
      if (msg.type === "plans") {
        setItems(msg.items);
        setLoading(false);
      } else {
        setError(msg.message);
        setItems([]);
        setLoading(false);
      }
    };
    worker.onerror = (event) => {
      if (requestRef.current !== requestId) return;
      event.preventDefault();
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
      runSync();
    };
    worker.postMessage({
      type: "predict",
      requestId,
      entries: entriesRef.current,
      observer: site,
      startMs: anchorMs,
      options
    });
  }, [
    anchorMs,
    enabled,
    entriesKey,
    minElevationDeg,
    observerLat,
    observerLon,
    visibleOnly,
    windowHours
  ]);

  useEffect(
    () => () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    },
    []
  );

  return { items, loading, error };
}
