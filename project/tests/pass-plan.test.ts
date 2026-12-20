// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { findDuePassAlerts, usePassAlerts } from "@/hooks/usePassAlerts";
import { useWatchlistPasses } from "@/hooks/useWatchlistPasses";
import {
  predictPassesForObjects,
  type PassPlanEntry,
  type PassPlanItem
} from "@/lib/passPlan";
import type { OmmRecord } from "@/lib/orbit-types";
import type { PassWindow } from "@/lib/passes";

const predictPassesMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/passes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/passes")>()),
  predictPasses: predictPassesMock
}));

function pass(startIso: string, overrides: Partial<PassWindow> = {}): PassWindow {
  const startMs = Date.parse(startIso);
  return {
    startAt: startIso,
    peakAt: new Date(startMs + 120_000).toISOString(),
    endAt: new Date(startMs + 240_000).toISOString(),
    durationSec: 240,
    peakElevationDeg: 40,
    startAzimuthDeg: 220,
    endAzimuthDeg: 40,
    peakAzimuthDeg: 180,
    visible: true,
    visibleStartAt: startIso,
    visibleEndAt: new Date(startMs + 180_000).toISOString(),
    visibleDurationSec: 180,
    sunElevationAtPeakDeg: -15,
    ...overrides
  };
}

const recordA: OmmRecord = {
  OBJECT_NAME: "A",
  NORAD_CAT_ID: 1,
  EPOCH: "2026-04-28T00:00:00.000Z",
  MEAN_MOTION: 15.49,
  ECCENTRICITY: 0.0007,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 187.5,
  ARG_OF_PERICENTER: 359.4,
  MEAN_ANOMALY: 0.6
};
const recordB: OmmRecord = { ...recordA, OBJECT_NAME: "B", NORAD_CAT_ID: 2 };

const entries: PassPlanEntry[] = [
  { id: "1", name: "A", record: recordA },
  { id: "2", name: "B", record: recordB }
];

const early = pass("2026-04-28T12:00:00.000Z");
const middle = pass("2026-04-28T13:00:00.000Z");
const late = pass("2026-04-28T14:00:00.000Z", { visible: false });

beforeEach(() => {
  predictPassesMock.mockReset();
  predictPassesMock.mockImplementation((record: OmmRecord) =>
    String(record.NORAD_CAT_ID) === "1" ? [early, late] : [middle]
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("predictPassesForObjects", () => {
  const observer = { latitudeDeg: 40, longitudeDeg: 116 };
  const start = new Date("2026-04-28T11:00:00Z");

  it("merges per-object passes into one chronological list", () => {
    const items = predictPassesForObjects(entries, observer, start, {
      windowHours: 24,
      perObjectMax: 4
    });
    expect(items.map((item) => `${item.name}@${item.pass.startAt}`)).toEqual([
      `A@${early.startAt}`,
      `B@${middle.startAt}`,
      `A@${late.startAt}`
    ]);
    expect(predictPassesMock).toHaveBeenCalledTimes(2);
    expect(predictPassesMock.mock.calls[0][3]).toMatchObject({
      windowHours: 24,
      maxResults: 4
    });
  });

  it("filters to optical-visible passes before sorting", () => {
    const items = predictPassesForObjects(entries, observer, start, {
      windowHours: 24,
      visibleOnly: true
    });
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.pass.visible)).toBe(true);
  });
});

describe("findDuePassAlerts", () => {
  const nowMs = Date.parse("2026-04-28T12:00:00Z");
  const items: PassPlanItem[] = [
    { id: "1", name: "IN 8 MIN", pass: pass("2026-04-28T12:08:00Z") },
    { id: "2", name: "IN 12 MIN", pass: pass("2026-04-28T12:12:00Z") },
    { id: "3", name: "STARTED", pass: pass("2026-04-28T11:59:00Z") }
  ];

  it("selects passes entering the lead window and not yet started", () => {
    const due = findDuePassAlerts(items, nowMs, 10, new Set());
    expect(due.map((alert) => alert.id)).toEqual(["1"]);
    expect(due[0].name).toBe("IN 8 MIN");
  });

  it("skips passes that already fired", () => {
    const due = findDuePassAlerts(items, nowMs, 10, new Set(["1|2026-04-28T12:08:00Z|10"]));
    expect(due).toEqual([]);
  });

  it("fires once the clock reaches the lead window", () => {
    const due = findDuePassAlerts(items, Date.parse("2026-04-28T12:02:00Z"), 10, new Set());
    expect(due.map((alert) => alert.id)).toEqual(["1", "2"]);
  });
});

describe("usePassAlerts", () => {
  it("fires once per pass, exposes the active alert and dismisses it", () => {
    vi.useFakeTimers();
    const nowMs = Date.parse("2026-04-28T12:00:00Z");
    const items: PassPlanItem[] = [
      { id: "1", name: "IN 8 MIN", pass: pass("2026-04-28T12:08:00Z") }
    ];
    const onNotify = vi.fn();
    const { result } = renderHook(() =>
      usePassAlerts({
        enabled: true,
        leadMinutes: 10,
        items,
        onNotify,
        now: () => nowMs,
        checkIntervalMs: 1_000
      })
    );

    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(result.current.activeAlert?.name).toBe("IN 8 MIN");

    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(onNotify).toHaveBeenCalledTimes(1);

    act(() => result.current.dismissAlert());
    expect(result.current.activeAlert).toBeNull();
  });

  it("does nothing while disabled", () => {
    vi.useFakeTimers();
    const onNotify = vi.fn();
    const { result } = renderHook(() =>
      usePassAlerts({
        enabled: false,
        leadMinutes: 10,
        items: [{ id: "1", name: "SOON", pass: pass("2026-04-28T12:08:00Z") }],
        onNotify,
        now: () => Date.parse("2026-04-28T12:00:00Z"),
        checkIntervalMs: 1_000
      })
    );
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(onNotify).not.toHaveBeenCalled();
    expect(result.current.activeAlert).toBeNull();
  });
});

class MockWorker {
  static instances: MockWorker[] = [];
  messages: Array<Record<string, unknown>> = [];
  terminated = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  constructor() {
    MockWorker.instances.push(this);
  }
  postMessage(message: Record<string, unknown>) {
    this.messages.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  deliver(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

describe("useWatchlistPasses", () => {
  const base = {
    entries,
    observer: { latitudeDeg: 40, longitudeDeg: 116 },
    enabled: true,
    anchorMs: Date.parse("2026-04-28T12:00:00Z"),
    windowHours: 24,
    minElevationDeg: 10
  };

  it("posts watched records to the worker and consumes its reply", async () => {
    MockWorker.instances = [];
    vi.stubGlobal("Worker", MockWorker);
    const { result, unmount } = renderHook(() => useWatchlistPasses(base));

    await waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    const worker = MockWorker.instances[0];
    const request = worker.messages[0];
    expect(request.type).toBe("predict");
    expect(request.entries).toHaveLength(2);
    expect(request.options).toMatchObject({ visibleOnly: true, windowHours: 24 });

    const planned: PassPlanItem[] = [{ id: "1", name: "A", pass: early }];
    act(() =>
      worker.deliver({
        type: "plans",
        requestId: request.requestId,
        items: planned
      })
    );
    expect(result.current.items).toEqual(planned);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();

    unmount();
    expect(worker.terminated).toBe(true);
  });

  it("falls back to the synchronous predictor when Worker is unavailable", async () => {
    const { result } = renderHook(() => useWatchlistPasses(base));
    // The hook defaults to visible-only, so the invisible `late` pass is dropped.
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    expect(result.current.items.map((item) => item.name)).toEqual(["A", "B"]);
    expect(result.current.loading).toBe(false);
  });

  it("clears results and does no work while disabled", async () => {
    predictPassesMock.mockClear();
    const { result } = renderHook(() =>
      useWatchlistPasses({ ...base, enabled: false })
    );
    expect(result.current.items).toEqual([]);
    expect(result.current.loading).toBe(false);
    expect(predictPassesMock).not.toHaveBeenCalled();
  });
});
