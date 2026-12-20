// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SatelliteExplorer from "@/components/ExplorerShell";
import { StatusPanel } from "@/components/ExplorerPanels";
import { usePropagationWorker } from "@/hooks/usePropagationWorker";
import { CATALOGS } from "@/lib/catalogs";
import type {
  ClockAnchor,
  IndexedRecord,
  LoadedGroup,
  RecordMeta
} from "@/lib/explorer-types";
import { formatNumber } from "@/lib/explorer-utils";
import { copy } from "@/lib/i18n";
import { propagateOmm, type OmmRecord } from "@/lib/orbit";
import { SceneStore } from "@/lib/sceneStore";

/**
 * Render counters. The wrapper itself is memoised exactly like the real panel,
 * so a counter only moves when that panel would actually have rendered.
 */
const renders = vi.hoisted(() => ({ catalog: 0, analysis: 0, topbar: 0 }));

vi.mock("@/components/ExplorerPanels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ExplorerPanels")>();
  const React = await import("react");
  const Counted = React.memo(function CountedCatalog(
    props: React.ComponentProps<typeof actual.CatalogPanel>
  ) {
    renders.catalog += 1;
    return React.createElement(actual.CatalogPanel, props);
  });
  return { ...actual, CatalogPanel: Counted };
});

vi.mock("@/components/ExplorerAnalysis", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ExplorerAnalysis")>();
  const React = await import("react");
  const Counted = React.memo(function CountedAnalysis(
    props: React.ComponentProps<typeof actual.AnalysisPanel>
  ) {
    renders.analysis += 1;
    return React.createElement(actual.AnalysisPanel, props);
  });
  return { ...actual, AnalysisPanel: Counted };
});

vi.mock("@/components/ExplorerTopBar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ExplorerTopBar")>();
  const React = await import("react");
  const Counted = React.memo(function CountedTopBar(
    props: React.ComponentProps<typeof actual.ExplorerTopBar>
  ) {
    renders.topbar += 1;
    return React.createElement(actual.ExplorerTopBar, props);
  });
  return { ...actual, ExplorerTopBar: Counted };
});

vi.mock("@/components/GlobeScene", () => ({
  default: React.forwardRef<HTMLDivElement, {
    selectedTelemetry?: { altitudeKm: number } | null;
  }>(function GlobeStub({ selectedTelemetry }, ref) {
    return (
      <div
        ref={ref}
        data-testid="globe-stub"
        data-telemetry={selectedTelemetry ? selectedTelemetry.altitudeKm.toFixed(1) : ""}
      />
    );
  })
}));
vi.mock("@/lib/passes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/passes")>()),
  predictPasses: () => [],
  azimuthToCompass: () => "N"
}));
vi.mock("@/lib/orbit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/orbit")>()),
  sampleOrbitTrack: () => []
}));

class MockWorker {
  static instances: MockWorker[] = [];
  messages: Array<Record<string, unknown>> = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor() {
    MockWorker.instances.push(this);
  }
  postMessage(message: Record<string, unknown>) {
    this.messages.push(message);
  }
  terminate() {}
  deliver(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

const statusRecord: OmmRecord = {
  OBJECT_NAME: "TEST SATELLITE", OBJECT_ID: "1998-067A", NORAD_CAT_ID: 25544,
  EPOCH: "2026-11-11T00:00:00.000Z", MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007,
  INCLINATION: 51.6, RA_OF_ASC_NODE: 187.5, ARG_OF_PERICENTER: 359.4, MEAN_ANOMALY: 0.6
};
const catalog = CATALOGS.find((item) => item.id === "active")!;

function loadedGroup(overrides: Partial<LoadedGroup>): LoadedGroup {
  return {
    catalog,
    records: Array.from({ length: 72 }, () => statusRecord),
    fetchedAt: "2026-11-12T08:22:59.820Z",
    sourceUpdatedAt: "2026-11-11T23:16:06.844Z",
    stale: true,
    cacheState: "stale",
    error: null,
    ...overrides
  };
}

function renderPanel(group: LoadedGroup, locale: "zh" | "en" = "en") {
  render(
    <StatusPanel
      t={copy[locale]}
      locale={locale}
      loadedGroups={{ active: group }}
      loadErrors={{}}
      dataNowMs={Date.parse("2026-12-11T00:00:00.000Z")}
    />
  );
}

afterEach(cleanup);

describe("StatusPanel", () => {
  it("shows the bundled snapshot and its record count when the server falls back", () => {
    renderPanel(loadedGroup({ source: "bundled" }));

    expect(screen.getByText("Bundled snapshot")).toBeInTheDocument();
    expect(screen.getByText("72 objects")).toBeInTheDocument();
  });

  it("shows the same hint in Chinese", () => {
    renderPanel(loadedGroup({ source: "bundled" }), "zh");

    expect(screen.getByText("内置快照")).toBeInTheDocument();
    expect(screen.getByText("72 物体")).toBeInTheDocument();
  });

  it("does not claim a bundled snapshot for live server data", () => {
    renderPanel(loadedGroup({ source: "live" }));

    expect(screen.queryByText("Bundled snapshot")).not.toBeInTheDocument();
    expect(screen.getByText("Cached data")).toBeInTheDocument();
  });
});

const SYSTEM_TIME = "2026-10-05T12:00:01Z";





const telemetryRecord: OmmRecord = {
  OBJECT_NAME: "TELEMETRY TEST",
  OBJECT_ID: "1998-067A",
  NORAD_CAT_ID: 25544,
  EPOCH: "2026-10-05T00:00:00Z",
  MEAN_MOTION: 15.49,
  ECCENTRICITY: 0.0007,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 187.5,
  ARG_OF_PERICENTER: 359.4,
  MEAN_ANOMALY: 0.6
};

/** Altitude of the future lookahead snapshot: the panel must not show this. */
const LOOKAHEAD_ALTITUDE = 999;



describe("selected-object telemetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(SYSTEM_TIME));
    MockWorker.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("orbital-field:locale", JSON.stringify("en"));
    vi.stubGlobal("Worker", MockWorker);
    vi.stubGlobal("requestIdleCallback", vi.fn());
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const payload = url === "/api/catalogs"
        ? { catalogs: CATALOGS.map((group) => ({ ...group, cachedCount: 1, stale: false })) }
        : {
            group: CATALOGS.find(
              (group) => group.id === new URL(url, "http://localhost").searchParams.get("group")
            ),
            records: [telemetryRecord],
            stale: false
          };
      return new Response(JSON.stringify(payload), { status: 200 });
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("shows sceneTime telemetry, not the future lookahead snapshot", async () => {
    await act(async () => {
      render(<SatelliteExplorer />);
    });
    const worker = MockWorker.instances[0];
    const tick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
    // The first request follows a reset (new record version), so it asks for
    // sceneTime itself: A = B and the reply must describe the current instant.
    expect(tick.atMs).toBe(Date.parse(SYSTEM_TIME));
    // A steady tick while playing does look one interval ahead.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const steady = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
    expect(steady.atMs).toBeGreaterThan(Date.parse(SYSTEM_TIME));
    act(() => worker.onmessage?.({ data: {
      type: "propagated",
      requestId: tick.requestId,
      version: tick.version,
      atMs: tick.atMs,
      scene: new Float32Array([1.1, 0, 0]),
      ecf: new Float32Array([7000, 0, 0]),
      geo: new Float32Array([0, 0, LOOKAHEAD_ALTITUDE]),
      speed: new Float32Array([7.6]),
      flags: new Uint8Array([1])
    } } as MessageEvent));

    const expected = propagateOmm(telemetryRecord, new Date(SYSTEM_TIME), "active")!;
    expect(expected).not.toBeNull();
    expect(screen.getByTestId("globe-stub")).toHaveAttribute(
      "data-telemetry",
      expected.altitudeKm.toFixed(1)
    );
    const panel = document.querySelector(".selected-panel")!;
    expect(panel.textContent).toContain(`${formatNumber(expected.altitudeKm, 1)} km`);
    expect(panel.textContent).not.toContain(`${formatNumber(LOOKAHEAD_ALTITUDE, 1)} km`);
  });
});

const records: OmmRecord[] = [25544, 25545].map((id) => ({
  OBJECT_NAME: `TEST ${id}`,
  NORAD_CAT_ID: id,
  EPOCH: "2026-10-05T00:00:00Z",
  MEAN_MOTION: 15.49,
  ECCENTRICITY: 0.0007,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 187.5,
  ARG_OF_PERICENTER: 359.4,
  MEAN_ANOMALY: 0.6
}));



/** One constant-size reply, answering whichever tick is currently outstanding. */
function snapshot(worker: MockWorker) {
  const tick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
  return {
    type: "propagated",
    requestId: tick.requestId,
    version: tick.version,
    atMs: tick.atMs,
    scene: new Float32Array([1.1, 0, 0, 0, 1.1, 0]),
    ecf: new Float32Array(6),
    geo: new Float32Array([0, 0, 420, 0, 0, 430]),
    speed: new Float32Array([7.6, 7.6]),
    flags: new Uint8Array([1, 1])
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

async function mountExplorer() {
  await act(async () => {
    render(<SatelliteExplorer />);
  });
  const worker = MockWorker.instances[0];
  await act(async () => {
    await flushMicrotasks();
  });
  expect(
    worker.messages.filter((message) => message.type === "setRecords").at(-1)?.records
  ).toHaveLength(2);
  act(() => worker.deliver(snapshot(worker)));
  await act(async () => {
    await flushMicrotasks();
  });
  return worker;
}

describe("render isolation from propagation snapshots", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-05T12:00:01Z"));
    window.localStorage.clear();
    window.localStorage.setItem("orbital-field:locale", JSON.stringify("en"));
    MockWorker.instances = [];
    renders.catalog = 0;
    renders.analysis = 0;
    renders.topbar = 0;
    vi.stubGlobal("Worker", MockWorker);
    vi.stubGlobal("requestIdleCallback", vi.fn());
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const payload = url === "/api/catalogs"
        ? { catalogs: CATALOGS.map((group) => ({ ...group, cachedCount: 2, stale: false })) }
        : {
            group: CATALOGS.find(
              (group) => group.id === new URL(url, "http://localhost").searchParams.get("group")
            ),
            records,
            stale: false
          };
      return new Response(JSON.stringify(payload), { status: 200 });
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps Catalog, Analysis and TopBar render counts flat across ten replies", async () => {
    const worker = await mountExplorer();

    // Ten more replies with the same record count and altitude: nothing the
    // panels display changed, so no panel may re-render.
    const beforeSnapshots = { ...renders };
    expect(beforeSnapshots.catalog).toBeGreaterThan(0);
    expect(beforeSnapshots.topbar).toBeGreaterThan(0);
    // The first reply really did reach the store (otherwise this would be a
    // test of two idle components).
    expect(screen.getByTestId("propagated-count")).toHaveTextContent("2");
    act(() => {
      for (let i = 0; i < 10; i += 1) worker.deliver(snapshot(worker));
    });
    expect(renders.catalog).toBe(beforeSnapshots.catalog);
    expect(renders.topbar).toBe(beforeSnapshots.topbar);

    // Same guarantee for the analysis page, which is not open in the first pass.
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Orbit analysis" }));
    });
    await act(async () => {
      await flushMicrotasks();
    });
    const beforeAnalysis = { ...renders };
    expect(beforeAnalysis.analysis).toBeGreaterThan(0);

    act(() => {
      for (let i = 0; i < 10; i += 1) worker.deliver(snapshot(worker));
    });
    expect(renders.analysis).toBe(beforeAnalysis.analysis);
    expect(renders.topbar).toBe(beforeAnalysis.topbar);
  });
});

const motionRecord: OmmRecord = {
  OBJECT_NAME: "TEST SATELLITE",
  OBJECT_ID: "1998-067A",
  NORAD_CAT_ID: 25544,
  EPOCH: "2026-12-11T00:00:00.000Z",
  MEAN_MOTION: 15.49,
  ECCENTRICITY: 0.0007,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 187.5,
  ARG_OF_PERICENTER: 359.4,
  MEAN_ANOMALY: 0.6
};

const meta: RecordMeta[] = [{
  id: "25544",
  name: motionRecord.OBJECT_NAME,
  objectId: "1998-067A",
  noradId: "25544",
  epoch: motionRecord.EPOCH,
  objectType: "payload",
  groupId: "active",
  regime: "LEO",
  inclinationDeg: 51.6,
  isSso: false,
  launchYear: 1998
}];
const indexed = [{ groupId: "active", record: motionRecord, catalog: { id: "active" } }] as unknown as IndexedRecord[];
const T0 = Date.parse("2026-12-11T12:00:00Z");



function lastTick(worker: MockWorker) {
  return worker.messages.filter((message) => message.type === "propagate").at(-1)!;
}

function deliver(worker: MockWorker, x: number, reset?: boolean) {
  const tick = lastTick(worker);
  act(() =>
    worker.deliver({
      type: "propagated",
      requestId: tick.requestId,
      version: tick.version,
      atMs: tick.atMs,
      scene: new Float32Array([x, 0, 0]),
      ecf: new Float32Array([x * 6378, 0, 0]),
      geo: new Float32Array([0, 0, 420]),
      speed: new Float32Array([7.6]),
      flags: new Uint8Array([1]),
      reset
    })
  );
}

describe("propagation worker interpolation endpoints", () => {
  beforeEach(() => {
    MockWorker.instances = [];
    window.localStorage.clear();
    vi.stubGlobal("Worker", MockWorker);
    vi.stubGlobal("requestIdleCallback", vi.fn());
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("keeps the previous reply as A and collapses it onto B after a reset", () => {
    const clock: { current: ClockAnchor } = { current: { sceneMs: T0, perfMs: 0 } };
    const store = new SceneStore();
    const { result, rerender } = renderHook(
      ({ ms, reset }) =>
        usePropagationWorker(indexed, meta, new Date(ms), {
          store,
          timeScale: 1,
          resetNonce: reset,
          clockAnchorRef: clock
        }),
      { initialProps: { ms: T0, reset: 0 } }
    );
    const worker = MockWorker.instances[0];

    // First reply: there is no previous segment, so A = B.
    deliver(worker, 1);
    expect(store.getObject("25544")!.scene.x).toBe(1);
    expect(store.getObject("25544")!.prevScene?.x).toBe(1);

    // Next tick continues the same record set: A is the previous reply.
    rerender({ ms: T0 + 1000, reset: 0 });
    deliver(worker, 2);
    expect(store.getObject("25544")!.scene.x).toBe(2);
    expect(store.getObject("25544")!.prevScene?.x).toBe(1);
    expect(result.current.motionFrame.current.b).toBeGreaterThan(
      result.current.motionFrame.current.a
    );

    // A discontinuity must never interpolate across the jump.
    rerender({ ms: T0 + 2000, reset: 1 });
    deliver(worker, 5);
    expect(store.getObject("25544")!.scene.x).toBe(5);
    expect(store.getObject("25544")!.prevScene?.x).toBe(5);
  });
});
