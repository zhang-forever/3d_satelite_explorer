"use client";

/**
 * Analysis state for the right-hand pages: the observer location used by pass
 * prediction, and the rendezvous scan worker.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";

import type { IndexedRecord } from "@/lib/explorer-types";
import { normalizeText } from "@/lib/explorer-utils";
import type { OmmRecord, RendezvousScanHit } from "@/lib/orbit";

// ---------------------------------------------------------------------------
// Observer location
// ---------------------------------------------------------------------------

function clampNumber(value: number, min: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

/**
 * Observer position for pass prediction, plus browser geolocation. The
 * `observer` object is memoized because `GlobeScene` re-runs an effect on it.
 */
export function useObserverLocation(locationUnavailable: string) {
  const [observerLat, setObserverLat] = useState<number>(40.0);
  const [observerLon, setObserverLon] = useState<number>(116.4);
  const [minElevationDeg, setMinElevationDeg] = useState(10);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const requestLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationError(locationUnavailable);
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setObserverLat(Number(position.coords.latitude.toFixed(4)));
        setObserverLon(Number(position.coords.longitude.toFixed(4)));
        setLocating(false);
      },
      () => {
        setLocationError(locationUnavailable);
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const updateObserverLat = (value: number) => setObserverLat(clampNumber(value, -90, 90));
  const updateObserverLon = (value: number) => setObserverLon(clampNumber(value, -180, 180));

  // Stable identity: GlobeScene re-runs an effect on `observer`.
  const observer = useMemo(
    () => ({ latitudeDeg: observerLat, longitudeDeg: observerLon }),
    [observerLat, observerLon]
  );

  return {
    observerLat,
    observerLon,
    minElevationDeg,
    setMinElevationDeg,
    locating,
    locationError,
    updateObserverLat,
    updateObserverLon,
    requestLocation,
    observer
  };
}

export type ObserverLocationState = ReturnType<typeof useObserverLocation>;

// ---------------------------------------------------------------------------
// Rendezvous scan
// ---------------------------------------------------------------------------

type RendezvousScanOptions = {
  indexedRecords: IndexedRecord[];
  selectedRecord: IndexedRecord | null;
  /** The Rendezvous page is open; a cold start must not spin up the scan worker. */
  visible: boolean;
  workerNonce: number;
  recordsVersionRef: RefObject<number>;
  sceneTimeRef: RefObject<Date>;
};

/**
 * Owns the rendezvous scan worker. Scans run on their own worker: a 16k-object
 * close-approach sweep takes seconds, and sharing a thread with propagation
 * would freeze the globe.
 *
 * The sweep is anchored to the scene time captured when it starts, so it is
 * driven by the selection / settings / explicit re-scan — never by the clock.
 */
export function useRendezvousScan({
  indexedRecords,
  selectedRecord,
  visible,
  workerNonce,
  recordsVersionRef,
  sceneTimeRef
}: RendezvousScanOptions) {
  const [rendezvousWindowHours, setRendezvousWindowHours] = useState(24);
  const [rendezvousMaxMissKm, setRendezvousMaxMissKm] = useState(50);
  const [rendezvousHits, setRendezvousHits] = useState<RendezvousScanHit[]>([]);
  const [rendezvousScanning, setRendezvousScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanAnchor, setScanAnchor] = useState<Date | null>(null);
  const [scanNonce, setScanNonce] = useState(0);
  const [expandedHitKey, setExpandedHitKey] = useState<string | null>(null);
  const [primaryQuery, setPrimaryQuery] = useState("");
  const scanWorkerRef = useRef<Worker | null>(null);
  const scanRequestIdRef = useRef(0);

  // Stable identity: the shortcut listener registers once and calls this.
  const rescan = useCallback(() => setScanNonce((value) => value + 1), []);

  const primaryCandidates = useMemo(() => {
    const needle = normalizeText(primaryQuery);
    if (!needle) return [];
    const matches: Array<{ groupId: string; record: OmmRecord }> = [];
    for (const row of indexedRecords) {
      const haystack = `${row.record.OBJECT_NAME} ${row.record.NORAD_CAT_ID} ${row.record.OBJECT_ID ?? ""}`.toLowerCase();
      if (!haystack.includes(needle)) continue;
      matches.push(row);
      if (matches.length >= 8) break;
    }
    return matches;
  }, [indexedRecords, primaryQuery]);

  useEffect(() => {
    const requestId = ++scanRequestIdRef.current;
    if (!visible || !selectedRecord) {
      scanWorkerRef.current?.terminate();
      scanWorkerRef.current = null;
      setRendezvousScanning(false);
      setScanProgress(0);
      setScanAnchor(null);
      return;
    }
    setRendezvousHits([]);
    setScanError(null);
    // A synchronous scan cannot process cancellation messages. Replacing its
    // worker cancels obsolete work immediately instead of queuing more scans.
    let worker: Worker;
    try {
      worker = new Worker(new URL("@/lib/propagationWorker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      setScanError(error instanceof Error ? error.message : "Unable to start scan worker");
      setRendezvousScanning(false);
      return;
    }
    scanWorkerRef.current = worker;
    const isCurrentScan = () => scanWorkerRef.current === worker && scanRequestIdRef.current === requestId;
    const failScan = (message: string) => {
      if (!isCurrentScan()) return;
      worker.terminate();
      scanWorkerRef.current = null;
      setScanError(message);
      setRendezvousScanning(false);
      setScanProgress(0);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      failScan(event.message || "Scan worker failed");
    };
    worker.onmessageerror = () => failScan("Invalid scan worker message");
    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type: "scanProgress"; requestId: number; done: number; total: number }
        | { type: "rendezvousScan"; requestId: number; atMs: number; hits: RendezvousScanHit[] }
        | { type: "workerError"; requestId: number; message: string };
      if (!isCurrentScan() || msg.requestId !== requestId) return;
      if (msg.type === "workerError") {
        failScan(msg.message);
      } else if (msg.type === "scanProgress") {
        setScanProgress(msg.total > 0 ? msg.done / msg.total : 1);
      } else if (msg.type === "rendezvousScan") {
        setRendezvousHits(msg.hits);
        setRendezvousScanning(false);
        setScanProgress(1);
      }
    };
    const startedAt = sceneTimeRef.current;
    setRendezvousScanning(true);
    setScanProgress(0);
    setScanAnchor(startedAt);
    worker.postMessage({ type: "setRecords", version: recordsVersionRef.current,
      records: indexedRecords.map((row) => ({ groupId: row.groupId, record: row.record })) });
    worker.postMessage({
      type: "scanRendezvous",
      requestId,
      primary: selectedRecord.record,
      atMs: startedAt.getTime(),
      options: {
        windowHours: rendezvousWindowHours,
        stepMinutes: 5,
        refinementSeconds: 30,
        hitMaxDistanceKm: rendezvousMaxMissKm,
        maxResults: 25
      }
    });
    return () => {
      worker.terminate();
      if (scanWorkerRef.current === worker) scanWorkerRef.current = null;
    };
  }, [
    indexedRecords,
    rendezvousMaxMissKm,
    visible,
    rendezvousWindowHours,
    scanNonce,
    selectedRecord,
    workerNonce,
    recordsVersionRef,
    sceneTimeRef
  ]);

  return {
    rendezvousWindowHours,
    setRendezvousWindowHours,
    rendezvousMaxMissKm,
    setRendezvousMaxMissKm,
    expandedHitKey,
    setExpandedHitKey,
    rendezvousHits,
    rendezvousScanning,
    scanError,
    scanProgress,
    scanAnchor,
    primaryQuery,
    setPrimaryQuery,
    primaryCandidates,
    rescan
  };
}

export type RendezvousScanState = ReturnType<typeof useRendezvousScan>;
