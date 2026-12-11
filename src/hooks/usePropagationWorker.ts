"use client";

import { useEffect, useRef, useState } from "react";

import { tickIntervalMs } from "@/lib/motion";
import type { SceneStore } from "@/lib/sceneStore";

import type {
  ClockAnchor,
  IndexedRecord,
  MotionFrame,
  PropagationSnapshot,
  RecordMeta,
  RecycleBuffers
} from "@/lib/explorer-types";

/** Used when a caller has no playback clock (unit fixtures): no time advance. */
const NO_CLOCK = { current: { sceneMs: 0, perfMs: 0 } };

type PropagationWorkerOptions = {
  /** External data sink; the worker hook never puts a snapshot in React state. */
  store: SceneStore;
  /** Simulated seconds per real second; 0 while paused. */
  timeScale?: number;
  /** Bumped by the clock on every discontinuity (seek, speed, play/pause). */
  resetNonce?: number;
  /** Render clock anchor shared with `GlobeScene`. */
  clockAnchorRef?: { current: ClockAnchor };
};

type WorkerReply =
  | ({ type: "propagated" } & PropagationSnapshot)
  | { type: "workerError"; message: string };

/** Real typed arrays only: unit fixtures may omit a field or pass a plain one. */
function transferable(array: unknown): ArrayBuffer | null {
  if (!ArrayBuffer.isView(array)) return null;
  const buffer = array.buffer as ArrayBuffer;
  return buffer.byteLength > 0 ? buffer : null;
}

/**
 * Hand a reply's transferred arrays back to the worker. The store already
 * copied them, so they are dead weight here; returning them keeps the worker's
 * two-buffer pool full without a third allocation. Dropped replies are
 * recycled too, otherwise a stale reply would permanently shrink the pool.
 */
function recycleSnapshot(worker: Worker, msg: PropagationSnapshot) {
  const buffers: RecycleBuffers = {
    scene: msg.scene,
    sceneVel: msg.sceneVel,
    ecf: msg.ecf,
    geo: msg.geo,
    speed: msg.speed,
    flags: msg.flags,
    light: msg.light
  };
  const transferables = Array.from(
    new Set(
      [
        buffers.scene,
        buffers.sceneVel,
        buffers.ecf,
        buffers.geo,
        buffers.speed,
        buffers.flags,
        buffers.light
      ]
        .map(transferable)
        .filter((buffer): buffer is ArrayBuffer => buffer !== null)
    )
  );
  worker.postMessage(
    { type: "recycle", buffers },
    transferables.length ? { transfer: transferables } : undefined
  );
}

/**
 * Owns the propagation Web Worker: record sync, the playback tick, and the
 * hand-off of transferred snapshots into the external scene store.
 *
 * The worker is asked for the instant one tick *ahead* of the scene clock, so
 * the renderer always has both endpoints of a Hermite segment. The reply is
 * memcpy'd into the store's reusable A/B arrays — outside React, so a 1 Hz tick
 * never commits a component tree — and its ArrayBuffers are immediately
 * transferred back to the worker for the next tick.
 *
 * `recordsVersionRef` is exposed because the rendezvous scan runs on its own
 * worker and must tag its record set with the same version counter — a stale
 * reply from either worker is then dropped for the same reason.
 */
export function usePropagationWorker(
  indexedRecords: IndexedRecord[],
  recordMeta: RecordMeta[],
  sceneTime: Date,
  options: PropagationWorkerOptions
) {
  const { store, timeScale = 0, resetNonce = 0, clockAnchorRef } = options;
  const [propagationError, setPropagationError] = useState<string | null>(null);
  const [workerNonce, setWorkerNonce] = useState(0);
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const latestRequestIdRef = useRef(0);
  /** Requests below this id predate a discontinuity and must not be applied. */
  const resetFloorRef = useRef(0);
  const pendingResetRef = useRef(true);
  const recordsVersionRef = useRef(0);
  const lastVersionRef = useRef(0);
  const lastResetNonceRef = useRef(resetNonce);
  const lastReplyVersionRef = useRef(0);
  const clockRef = clockAnchorRef ?? NO_CLOCK;
  /** Latest clock ref without restarting the worker if the prop identity moves. */
  const liveClockRef = useRef(clockRef);
  useEffect(() => {
    liveClockRef.current = clockRef;
  }, [clockRef]);
  /** Latest playback scale, readable from the worker reply handler. */
  const timeScaleRef = useRef(timeScale);
  useEffect(() => {
    timeScaleRef.current = timeScale;
  }, [timeScale]);
  /** Swapped in the same tick as the store write; see `MotionFrame`. */
  const motionFrameRef = useRef<MotionFrame["current"]>({
    a: 0,
    b: 0,
    clock: clockRef
  });

  useEffect(() => {
    if (typeof window === "undefined") return;

    let propagateWorker: Worker;
    try {
      propagateWorker = new Worker(new URL("@/lib/propagationWorker.ts", import.meta.url), {
        type: "module"
      });
    } catch (error) {
      setPropagationError(error instanceof Error ? error.message : "Unable to start orbital worker");
      return;
    }
    const failPropagation = (message: string) => {
      if (workerRef.current !== propagateWorker) return;
      propagateWorker.terminate();
      workerRef.current = null;
      setPropagationError(message);
    };
    propagateWorker.onerror = (event) => {
      event.preventDefault();
      failPropagation(event.message || "Orbital worker failed");
    };
    propagateWorker.onmessageerror = () => failPropagation("Invalid orbital worker message");
    propagateWorker.onmessage = (event: MessageEvent) => {
      if (workerRef.current !== propagateWorker) return;
      const msg = event.data as WorkerReply;
      if (msg.type === "workerError") {
        failPropagation(msg.message);
        return;
      }
      if (msg.type !== "propagated") return;
      if (msg.requestId < latestRequestIdRef.current) {
        recycleSnapshot(propagateWorker, msg);
        return;
      }
      if (msg.requestId < resetFloorRef.current) {
        recycleSnapshot(propagateWorker, msg);
        return;
      }
      // Snapshots are indexed into the worker's copy of the record set — drop
      // any reply that belongs to a set we have already replaced.
      if (msg.version !== recordsVersionRef.current) {
        recycleSnapshot(propagateWorker, msg);
        return;
      }
      latestRequestIdRef.current = msg.requestId;

      // Anything but a clean continuation of the same record set starts a new
      // segment: a reset, a version change, or the very first reply.
      const reset =
        pendingResetRef.current ||
        msg.reset === true ||
        lastReplyVersionRef.current !== msg.version;
      pendingResetRef.current = false;
      lastReplyVersionRef.current = msg.version;

      store.applyWorkerSnapshot(msg, reset);
      const motion = store.getMotion();
      // Endpoints and instants must move together: the store was written in the
      // same synchronous block, so a pick can never read new positions with the
      // previous segment's instants.
      motionFrameRef.current = { a: motion.a, b: motion.b, clock: liveClockRef.current };

      // A reset reply covers a single instant (A = B) because the request asked
      // for sceneTime itself. Without a second endpoint the renderer would stall
      // until the next clock tick, so request the lookahead segment immediately.
      const scale = timeScaleRef.current;
      if (reset && scale !== 0 && msg.requestId === requestIdRef.current) {
        propagateWorker.postMessage({
          type: "propagate",
          requestId: (requestIdRef.current += 1),
          version: recordsVersionRef.current,
          atMs: msg.atMs + tickIntervalMs(scale) * scale,
          reset: false
        });
      }
      recycleSnapshot(propagateWorker, msg);
    };

    workerRef.current = propagateWorker;

    return () => {
      propagateWorker.terminate();
      if (workerRef.current === propagateWorker) workerRef.current = null;
    };
  }, [workerNonce, store]);

  useEffect(() => {
    store.setCatalogRecords(recordMeta);
    // The new record set carries its own instants; an old segment's timestamps
    // must never be read against the new positions by `createPickPosition`.
    const motion = store.getMotion();
    motionFrameRef.current = { a: motion.a, b: motion.b, clock: liveClockRef.current };
    const propagateWorker = workerRef.current;
    if (!propagateWorker) return;

    const version = recordsVersionRef.current + 1;
    recordsVersionRef.current = version;
    const records = indexedRecords.map((row) => ({ groupId: row.groupId, record: row.record }));
    propagateWorker.postMessage({ type: "setRecords", version, records });
  }, [indexedRecords, recordMeta, workerNonce, store]);

  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;
    const version = recordsVersionRef.current;
    // A record swap or any clock discontinuity invalidates both endpoints.
    const reset =
      timeScale === 0 ||
      resetNonce !== lastResetNonceRef.current ||
      version !== lastVersionRef.current;
    lastResetNonceRef.current = resetNonce;
    lastVersionRef.current = version;

    const requestId = ++requestIdRef.current;
    if (reset) {
      pendingResetRef.current = true;
      resetFloorRef.current = requestId;
    }
    // While playing, ask for the instant one tick ahead: that reply becomes B
    // and the renderer walks from the previous reply (A) towards it.
    // A reset starts a new segment in which A = B, so the lookahead would make
    // the first reply land in the future and leave the picker one tick ahead.
    const lookaheadMs = reset || timeScale === 0 ? 0 : tickIntervalMs(timeScale) * timeScale;
    const atMs = sceneTime.getTime() + lookaheadMs;
    worker.postMessage({ type: "propagate", requestId, version, atMs, reset });
  }, [sceneTime, recordMeta, workerNonce, timeScale, resetNonce]);

  const retryPropagation = () => {
    setPropagationError(null);
    setWorkerNonce((value) => value + 1);
  };

  return {
    propagationError,
    retryPropagation,
    workerNonce,
    recordsVersionRef,
    motionFrame: motionFrameRef
  };
}
