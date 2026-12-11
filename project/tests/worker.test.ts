import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OmmRecord } from "@/lib/orbit";

const calculations = vi.hoisted(() => ({
  propagate: vi.fn(),
  scan: vi.fn(),
  createSatrec: vi.fn(),
  originals: null as null | {
    propagateBatch: typeof import("@/lib/orbit").propagateBatch;
    createSatrec: typeof import("@/lib/orbit").createSatrec;
  }
}));

vi.mock("@/lib/orbit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/orbit")>();
  calculations.originals = {
    propagateBatch: original.propagateBatch,
    createSatrec: original.createSatrec
  };
  return {
    ...original,
    propagateBatch: calculations.propagate,
    scanRendezvous: calculations.scan,
    createSatrec: calculations.createSatrec
  };
});

const iss: OmmRecord = {
  OBJECT_NAME: "ISS (ZARYA)",
  OBJECT_ID: "1998-067A",
  EPOCH: "2026-04-28T04:47:58.358400",
  MEAN_MOTION: 15.49001185,
  ECCENTRICITY: 0.00070642,
  INCLINATION: 51.632,
  RA_OF_ASC_NODE: 187.5201,
  ARG_OF_PERICENTER: 359.4554,
  MEAN_ANOMALY: 0.6426,
  NORAD_CAT_ID: 25544,
  BSTAR: 0.00015976466
};

const AT_MS = Date.parse("2026-04-28T05:00:00Z");

describe("orbital worker failures", () => {
  beforeEach(() => {
    vi.resetModules();
    calculations.propagate.mockReset();
    calculations.scan.mockReset();
    calculations.createSatrec.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function createWorkerHarness() {
    let handleMessage!: (event: { data: unknown }) => void;
    const replies = vi.fn();
    vi.stubGlobal("self", {
      addEventListener: (_type: string, handler: typeof handleMessage) => { handleMessage = handler; },
      postMessage: replies
    });
    await import("@/lib/propagationWorker");
    // The mock factory has run by now; restore the real implementations that
    // individual tests override.
    calculations.propagate.mockImplementation(calculations.originals!.propagateBatch);
    calculations.createSatrec.mockImplementation(calculations.originals!.createSatrec);
    return { send: (data: unknown) => handleMessage({ data }), replies };
  }

  it("reports a propagation exception with its request ID", async () => {
    const worker = await createWorkerHarness();
    calculations.propagate.mockImplementation(() => { throw new Error("Propagation failed"); });
    worker.send({ type: "setRecords", version: 1, records: [] });
    worker.send({ type: "propagate", version: 1, requestId: 7, atMs: 0 });
    expect(worker.replies).toHaveBeenCalledExactlyOnceWith({
      type: "workerError", requestId: 7, message: "Propagation failed"
    });
  });

  it("reports a scan exception so the caller can stop its progress indicator", async () => {
    const worker = await createWorkerHarness();
    calculations.scan.mockImplementation(() => { throw new Error("Scan failed"); });
    worker.send({ type: "scanRendezvous", requestId: 9, primary: {}, atMs: 0 });
    expect(worker.replies).toHaveBeenCalledExactlyOnceWith({
      type: "workerError", requestId: 9, message: "Scan failed"
    });
  });

  it("reuses satrecs for unchanged records and prunes unloaded ones", async () => {
    const worker = await createWorkerHarness();
    const sendRecordSet = (version: number, records: OmmRecord[]) => {
      worker.send({ type: "setRecords", version, records: records.map((record) => ({ groupId: "stations", record })) });
      worker.send({ type: "propagate", version, requestId: version, atMs: AT_MS });
    };

    sendRecordSet(1, [iss]);
    expect(calculations.createSatrec).toHaveBeenCalledTimes(1);

    // A reload with the same elements must not re-parse them.
    sendRecordSet(2, [iss]);
    expect(calculations.createSatrec).toHaveBeenCalledTimes(1);

    // A new epoch is a new element set.
    const updated = { ...iss, EPOCH: "2026-04-29T00:00:00.000" };
    sendRecordSet(3, [updated]);
    expect(calculations.createSatrec).toHaveBeenCalledTimes(2);

    // Unloading every group prunes the cache; re-adding parses again.
    sendRecordSet(4, []);
    sendRecordSet(5, [iss]);
    expect(calculations.createSatrec).toHaveBeenCalledTimes(3);
  });

  it("posts Earth-fixed scene velocity alongside positions", async () => {
    const worker = await createWorkerHarness();
    worker.send({
      type: "setRecords", version: 1,
      records: [{ groupId: "stations", record: iss }]
    });
    worker.send({ type: "propagate", version: 1, requestId: 3, atMs: AT_MS });

    const reply = worker.replies.mock.calls[0][0];
    expect(reply.type).toBe("propagated");
    expect(reply.sceneVel).toBeInstanceOf(Float32Array);
    expect(reply.sceneVel).toHaveLength(3);
    // ISS ground-relative speed is ~7.2 km/s = ~0.00113 Earth radii/s.
    const speed = Math.hypot(reply.sceneVel[0], reply.sceneVel[1], reply.sceneVel[2]);
    expect(speed).toBeGreaterThan(0.0008);
    expect(speed).toBeLessThan(0.0015);
    expect(reply.speed[0]).toBeGreaterThan(7);
  });
});

/**
 * Harness that models the real thread boundary: `postMessage` detaches the
 * transferred ArrayBuffers and keeps the clone the main thread would receive.
 */
async function createTransferHarness() {
  let handleMessage!: (event: { data: unknown }) => void;
  const replies: Array<{
    message: Record<string, unknown> & {
      scene: Float32Array;
      sceneVel: Float32Array;
      ecf: Float32Array;
      geo: Float32Array;
      speed: Float32Array;
      flags: Uint8Array;
      light: Uint8Array;
    };
    transfer?: ArrayBuffer[];
  }> = [];
  vi.stubGlobal("self", {
    addEventListener: (_type: string, handler: typeof handleMessage) => {
      handleMessage = handler;
    },
    postMessage: (
      message: unknown,
      transfer?: ArrayBuffer[] | { transfer?: ArrayBuffer[] }
    ) => {
      const list = Array.isArray(transfer) ? transfer : transfer?.transfer;
      const clone = structuredClone(message, list?.length ? { transfer: list } : undefined);
      replies.push({ message: clone as (typeof replies)[number]["message"], transfer: list });
    }
  });
  const workerModule = await import("@/lib/propagationWorker");
  calculations.propagate.mockImplementation(calculations.originals!.propagateBatch);
  calculations.createSatrec.mockImplementation(calculations.originals!.createSatrec);
  return {
    send: (data: unknown) => handleMessage({ data }),
    replies,
    stats: () => workerModule.getWorkerDebugStats()
  };
}

describe("orbital worker transferable double buffering", () => {
  beforeEach(() => {
    vi.resetModules();
    calculations.propagate.mockReset();
    calculations.scan.mockReset();
    calculations.createSatrec.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("transfers the snapshot buffers and detaches the worker's copy", async () => {
    const worker = await createTransferHarness();
    worker.send({
      type: "setRecords", version: 1,
      records: [{ groupId: "stations", record: iss }]
    });
    worker.send({ type: "propagate", version: 1, requestId: 1, atMs: AT_MS });

    expect(worker.replies).toHaveLength(1);
    const { message, transfer } = worker.replies[0];
    expect(message.type).toBe("propagated");
    // scene, sceneVel, ecf, geo, speed, flags, light — each its own ArrayBuffer.
    expect(transfer).toHaveLength(7);
    expect(new Set(transfer).size).toBe(7);
    // The worker no longer owns these arrays; only the main thread's clone does.
    expect(message.scene.byteLength).toBeGreaterThan(0);
    expect(message.speed.byteLength).toBeGreaterThan(0);
    expect(message.flags.byteLength).toBeGreaterThan(0);
    expect(message.light).toBeInstanceOf(Uint8Array);
    expect(message.light).toHaveLength(1);
    expect(message.light[0]).toBeLessThanOrEqual(255);
    // The binary flag mirrors the 50 % light threshold.
    expect((message.flags[0] & 2) !== 0).toBe(message.light[0] < 128);
    // The replying worker's own arrays were handed over and are now detached.
    expect(worker.stats().freeBuffers).toBe(1);
  });

  it("returns a recycled snapshot to the pool without reallocating", async () => {
    const worker = await createTransferHarness();
    worker.send({
      type: "setRecords", version: 1,
      records: [{ groupId: "stations", record: iss }]
    });
    worker.send({ type: "propagate", version: 1, requestId: 1, atMs: AT_MS });

    const allocatedBefore = worker.stats().allocatedBuffers;
    expect(allocatedBefore).toBe(2); // the two-buffer pool, seeded on setRecords

    worker.send({ type: "recycle", buffers: worker.replies[0].message });
    expect(worker.stats().freeBuffers).toBe(2);

    worker.send({ type: "propagate", version: 1, requestId: 2, atMs: AT_MS });
    expect(worker.replies).toHaveLength(2);
    expect(worker.stats().allocatedBuffers).toBe(allocatedBefore);
    expect(worker.stats().droppedTicks).toBe(0);
  });

  it("rebuilds a missing light array when an older snapshot is recycled", async () => {
    const worker = await createTransferHarness();
    worker.send({
      type: "setRecords", version: 1,
      records: [{ groupId: "stations", record: iss }]
    });
    worker.send({ type: "propagate", version: 1, requestId: 1, atMs: AT_MS });

    const snapshot = worker.replies[0].message;
    const withoutLight = {
      scene: snapshot.scene,
      sceneVel: snapshot.sceneVel,
      ecf: snapshot.ecf,
      geo: snapshot.geo,
      speed: snapshot.speed,
      flags: snapshot.flags
    };
    worker.send({ type: "recycle", buffers: withoutLight });
    expect(worker.stats().freeBuffers).toBe(2);

    worker.send({ type: "propagate", version: 1, requestId: 2, atMs: AT_MS });
    const reply = worker.replies[1].message;
    expect(reply.light).toBeInstanceOf(Uint8Array);
    expect(reply.light).toHaveLength(1);
    expect(reply.light[0]).toBeLessThanOrEqual(255);
  });

  it("drops a tick instead of allocating a third buffer while both are out", async () => {
    const worker = await createTransferHarness();
    worker.send({
      type: "setRecords", version: 1,
      records: [{ groupId: "stations", record: iss }]
    });
    worker.send({ type: "propagate", version: 1, requestId: 1, atMs: AT_MS });
    worker.send({ type: "propagate", version: 1, requestId: 2, atMs: AT_MS });
    worker.send({ type: "propagate", version: 1, requestId: 3, atMs: AT_MS });

    expect(worker.replies).toHaveLength(2);
    expect(worker.stats().droppedTicks).toBe(1);
    expect(worker.stats().freeBuffers).toBe(0);
    expect(worker.stats().allocatedBuffers).toBe(2);
  });
});
