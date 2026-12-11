/// <reference lib="webworker" />

import {
  PROPAGATION_SHADOW,
  allocatePropagationBuffers,
  createSatrec,
  propagateBatch,
  scanRendezvous,
  sunDirectionEci,
  type OmmRecord,
  type PropagationBuffers,
  type RendezvousScanHit,
  type RendezvousScanOptions
} from "@/lib/orbit";
import type { RecycleBuffers } from "@/lib/explorer-types";

type IndexedRecord = { groupId: string; record: OmmRecord };

type InboundMessage =
  | { type: "setRecords"; version: number; records: IndexedRecord[] }
  | { type: "propagate"; requestId: number; version: number; atMs: number; reset?: boolean }
  | { type: "recycle"; buffers: RecycleBuffers }
  | {
      type: "scanRendezvous";
      requestId: number;
      primary: OmmRecord;
      atMs: number;
      options?: RendezvousScanOptions;
    };

/**
 * Positions travel as typed arrays rather than as one object per satellite.
 * A snapshot is a flat copy of the reusable buffers — no per-object allocation
 * on either side of the thread boundary, no GC churn at 1 Hz.
 */
type PropagationSnapshot = {
  type: "propagated";
  requestId: number;
  version: number;
  atMs: number;
  scene: Float32Array;
  ecf: Float32Array;
  sceneVel: Float32Array;
  geo: Float32Array;
  speed: Float32Array;
  flags: Uint8Array;
  /** Conical shadow light fraction, `0` umbra … `255` full sunlight. */
  light: Uint8Array;
  /** Discontinuity flag echoed from the request, so the renderer resets A = B. */
  reset?: boolean;
};

type OutboundMessage =
  | PropagationSnapshot
  | { type: "workerError"; requestId: number | null; message: string }
  | {
      type: "rendezvousScan";
      requestId: number;
      atMs: number;
      hits: RendezvousScanHit[];
    }
  | {
      type: "scanProgress";
      requestId: number;
      done: number;
      total: number;
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let records: IndexedRecord[] = [];
let satrecs: Array<ReturnType<typeof createSatrec> | null> = [];
let recordsVersion = 0;
let satrecsStale = true;
let lastProgressAt = 0;

/**
 * Two-buffer pool. A buffer is either checked out (posted to the main thread,
 * its ArrayBuffers detached here) or sitting in `freePool`. Two is enough for a
 * 1 Hz tick: the main thread recycles the previous reply before the next one is
 * due. When both are still out, the tick is dropped instead of allocating a
 * third buffer — a late frame is cheaper than steady GC churn.
 */
type PooledBuffer = { buffers: PropagationBuffers; version: number };

const POOL_SIZE = 2;
const freePool: PooledBuffer[] = [];
let allocatedBuffers = 0;
let droppedTicks = 0;
/** True after `setRecords` until the next propagate refills the pool. */
let primingNeeded = false;

function allocatePooled(version: number, length: number): PooledBuffer {
  allocatedBuffers += 1;
  return { buffers: allocatePropagationBuffers(length), version };
}

/**
 * A recycled buffer from an older snapshot may predate the `light` array;
 * rebuild it from the binary flag so the pool never hands out an all-umbra
 * array.
 */
function lightFromFlags(flags: Uint8Array, length: number) {
  const light = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    light[i] = (flags[i] & PROPAGATION_SHADOW) !== 0 ? 0 : 255;
  }
  return light;
}

/** Test/diagnostics hook: pool occupancy and drop count. */
export function getWorkerDebugStats() {
  return { freeBuffers: freePool.length, allocatedBuffers, droppedTicks };
}

/**
 * Parsed element sets keyed by NORAD id + epoch. A catalog reload usually
 * carries the same records forward, so building the cache incrementally keeps
 * a refresh cheap; entries for groups that have been unloaded are pruned.
 */
const satrecCache = new Map<string, ReturnType<typeof createSatrec> | null>();

function satrecKey(record: OmmRecord) {
  return `${record.NORAD_CAT_ID}|${record.EPOCH}`;
}

/**
 * Parsing the record set is the expensive part of a `setRecords`, and the scan
 * worker never propagates anything itself (`scanRendezvous` builds what it
 * needs). Building the satrec cache lazily means only the worker that actually
 * ticks the clock pays for it.
 */
function buildSatrecs() {
  satrecs = new Array(records.length);
  const liveKeys = new Set<string>();
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i].record;
    const key = satrecKey(record);
    liveKeys.add(key);
    const cached = satrecCache.get(key);
    if (cached !== undefined) {
      satrecs[i] = cached;
      continue;
    }
    let satrec: ReturnType<typeof createSatrec> | null = null;
    try {
      satrec = createSatrec(record);
    } catch {
      satrec = null;
    }
    satrecCache.set(key, satrec);
    satrecs[i] = satrec;
  }
  for (const key of satrecCache.keys()) {
    if (!liveKeys.has(key)) satrecCache.delete(key);
  }
  satrecsStale = false;
}

function handleMessage(msg: InboundMessage) {
  if (msg.type === "setRecords") {
    records = msg.records;
    recordsVersion = msg.version;
    satrecsStale = true;
    satrecs = [];
    // Buffers sitting in the free pool are resized to the new record count; the
    // checked-out ones come back through `recycle` and are revalidated there.
    for (const pooled of freePool) {
      if (pooled.version !== recordsVersion || pooled.buffers.length !== records.length) {
        pooled.buffers = allocatePropagationBuffers(records.length);
        pooled.version = recordsVersion;
      }
    }
    // A fresh record set refills the pool on the next propagate, so the scan
    // worker (which only ever scans) never pays for propagation buffers.
    primingNeeded = freePool.length < POOL_SIZE;
    return;
  }

  if (msg.type === "recycle") {
    const returned = msg.buffers;
    const length = records.length;
    const usable =
      returned != null &&
      returned.scene instanceof Float32Array &&
      returned.scene.length === length * 3 &&
      returned.flags instanceof Uint8Array &&
      returned.flags.length === length &&
      returned.geo instanceof Float32Array &&
      returned.geo.length === length * 3 &&
      returned.ecf instanceof Float32Array &&
      returned.ecf.length === length * 3 &&
      returned.speed instanceof Float32Array &&
      returned.speed.length === length &&
      (returned.light == null ||
        (returned.light instanceof Uint8Array && returned.light.length === length)) &&
      (returned.sceneVel == null ||
        (returned.sceneVel instanceof Float32Array && returned.sceneVel.length === length * 3));
    if (freePool.length >= POOL_SIZE) return;

    if (!usable) {
      // A reply from an older record set: its buffers mean nothing now. Replace
      // rather than reuse, so the pool never ends up empty.
      freePool.push(allocatePooled(recordsVersion, length));
      return;
    }
    const buffers: PropagationBuffers = {
      length,
      scene: returned.scene,
      ecf: returned.ecf,
      sceneVel: returned.sceneVel ?? new Float32Array(length * 3),
      geo: returned.geo,
      speed: returned.speed,
      flags: returned.flags,
      light: returned.light ?? lightFromFlags(returned.flags, length)
    };
    freePool.push({ buffers, version: recordsVersion });
    return;
  }

  if (msg.type === "propagate") {
    // A stale request would index into a record set we no longer have.
    if (msg.version !== recordsVersion) return;
    if (satrecsStale) buildSatrecs();

    if (primingNeeded) {
      while (freePool.length < POOL_SIZE) {
        freePool.push(allocatePooled(recordsVersion, records.length));
      }
      primingNeeded = false;
    }

    const pooled = freePool.pop();
    if (!pooled) {
      // Both buffers are still on the main thread: skip this tick.
      droppedTicks += 1;
      return;
    }
    if (pooled.version !== recordsVersion || pooled.buffers.length !== records.length) {
      pooled.buffers = allocatePropagationBuffers(records.length);
      pooled.version = recordsVersion;
    }

    const at = new Date(msg.atMs);
    try {
      propagateBatch(satrecs, at, pooled.buffers, sunDirectionEci(at));
      const buffers = pooled.buffers;

      const reply: PropagationSnapshot = {
        type: "propagated",
        requestId: msg.requestId,
        version: recordsVersion,
        atMs: msg.atMs,
        scene: buffers.scene,
        ecf: buffers.ecf,
        sceneVel: buffers.sceneVel,
        geo: buffers.geo,
        speed: buffers.speed,
        flags: buffers.flags,
        light: buffers.light,
        reset: msg.reset === true
      };
      // Transfer the backing ArrayBuffers so the reply costs no copy. `scene` and
      // `sceneVel` never share storage with the others, but dedupe defensively:
      // a duplicate in the transfer list throws a DataCloneError.
      const transferables = Array.from(
        new Set<ArrayBuffer>(
          [
            buffers.scene,
            buffers.sceneVel,
            buffers.ecf,
            buffers.geo,
            buffers.speed,
            buffers.flags,
            buffers.light
          ]
            .map((array) => array.buffer as ArrayBuffer)
            .filter((buffer) => buffer.byteLength > 0)
        )
      );
      ctx.postMessage(reply, transferables);
    } catch (error) {
      // The popped buffer was never posted, so its storage is still here; put
      // it back or the pool shrinks by one on every failed tick.
      if (freePool.length < POOL_SIZE) freePool.push(pooled);
      throw error;
    }
    return;
  }

  if (msg.type === "scanRendezvous") {
    const at = new Date(msg.atMs);
    const hits = scanRendezvous(msg.primary, records, at, msg.options, (done, total) => {
      // Throttle progress traffic; the UI only needs a few updates per second.
      const now = Date.now();
      if (done < total && now - lastProgressAt < 120) return;
      lastProgressAt = now;
      const progress: OutboundMessage = {
        type: "scanProgress",
        requestId: msg.requestId,
        done,
        total
      };
      ctx.postMessage(progress);
    });
    const reply: OutboundMessage = {
      type: "rendezvousScan",
      requestId: msg.requestId,
      atMs: msg.atMs,
      hits
    };
    ctx.postMessage(reply);
    return;
  }
}

ctx.addEventListener("message", (event: MessageEvent<InboundMessage>) => {
  const msg = event.data;
  try {
    handleMessage(msg);
  } catch (error) {
    const reply: OutboundMessage = {
      type: "workerError",
      requestId: "requestId" in msg ? msg.requestId : null,
      message: error instanceof Error ? error.message : "Orbital calculation failed"
    };
    ctx.postMessage(reply);
  }
});

export {};
