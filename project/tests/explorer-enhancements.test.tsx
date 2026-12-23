// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SatelliteExplorer from "@/components/ExplorerShell";
import { AnalysisPanel, SelectedPanel } from "@/components/ExplorerAnalysis";
import { ExplorerLegend } from "@/components/ExplorerChrome";
import { CATALOGS } from "@/lib/catalogs";
import { copy } from "@/lib/i18n";
import { keplerianSummary } from "@/lib/orbit";
import type { OmmRecord, PropagatedObject, RendezvousScanHit } from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";
import type { PassWindow } from "@/lib/passes";

const { sampleOrbitTrackMock, predictPassesMock } = vi.hoisted(() => ({
  sampleOrbitTrackMock: vi.fn((_record: OmmRecord) => [] as PropagatedObject[]),
  predictPassesMock: vi.fn(() => [] as PassWindow[])
}));

vi.mock("@/components/GlobeScene", () => ({
  default: React.forwardRef<HTMLDivElement, {
    store: SceneStore;
    sceneTime: Date;
    secondaryTrack?: PropagatedObject[];
    colorMode?: string;
    timeScale?: number;
    selectedPeriodMin?: number | null;
  }>(function GlobeStub(
    { store, sceneTime, secondaryTrack, colorMode, timeScale, selectedPeriodMin },
    ref
  ) {
    React.useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
    return (
      <div
        ref={ref}
        data-testid="globe-stub"
        data-count={store.getVisibleMeta().length}
        data-scene-time={sceneTime.toISOString()}
        data-secondary={String(secondaryTrack?.length ?? 0)}
        data-color-mode={colorMode ?? ""}
        data-time-scale={String(timeScale ?? "")}
        data-period={selectedPeriodMin == null ? "" : String(selectedPeriodMin)}
      />
    );
  })
}));

// The real hook caches preferences at module scope, which leaks drawer state
// between tests. Read localStorage per mount instead so each test starts from
// the state it wrote in `beforeEach`.
vi.mock("@/hooks/usePersistentState", async () => {
  const React = await import("react");
  return {
    usePersistentState: <T,>(key: string, serverValue: T, clientValue?: T) => {
      const [value, setValue] = React.useState<T>(() => {
        if (typeof window === "undefined") return serverValue;
        try {
          const raw = window.localStorage.getItem(key);
          if (raw !== null) return JSON.parse(raw) as T;
        } catch {
          // ignore corrupt storage
        }
        return clientValue === undefined ? serverValue : clientValue;
      });
      const set = React.useCallback(
        (next: T | ((current: T) => T)) => {
          setValue((current) => {
            const resolved = typeof next === "function" ? (next as (input: T) => T)(current) : next;
            try {
              window.localStorage.setItem(key, JSON.stringify(resolved));
            } catch {
              // ignore unavailable storage
            }
            return resolved;
          });
        },
        [key]
      );
      return [value, set] as const;
    }
  };
});

vi.mock("@/lib/passes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/passes")>()),
  predictPasses: (...args: unknown[]) => predictPassesMock(...(args as [])),
  azimuthToCompass: () => "N"
}));

vi.mock("@/lib/orbit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/orbit")>()),
  sampleOrbitTrack: (...args: unknown[]) => sampleOrbitTrackMock(...(args as [OmmRecord]))
}));

const t = copy.en;

const primary: OmmRecord = {
  OBJECT_NAME: "TEST 25544", OBJECT_ID: "1998-067A", NORAD_CAT_ID: 25544,
  EPOCH: "2026-10-05T00:00:00.000Z", MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007,
  INCLINATION: 51.6, RA_OF_ASC_NODE: 187.5, ARG_OF_PERICENTER: 359.4, MEAN_ANOMALY: 0.6
};
const secondary: OmmRecord = { ...primary, OBJECT_NAME: "TEST 25545", NORAD_CAT_ID: 25545 };

function propagated(record: OmmRecord, overrides: Partial<PropagatedObject> = {}): PropagatedObject {
  return {
    id: String(record.NORAD_CAT_ID),
    name: record.OBJECT_NAME,
    objectId: record.OBJECT_ID ?? null,
    noradId: String(record.NORAD_CAT_ID),
    epoch: record.EPOCH,
    latitude: 10,
    longitude: 20,
    altitudeKm: 420,
    speedKmS: 7.6,
    positionKm: { x: 7000, y: 0, z: 0 },
    scene: { x: 1.1, y: 0, z: 0 },
    error: null,
    objectType: "payload",
    groupId: "active",
    inShadow: false,
    ...overrides
  };
}

const summaries = CATALOGS.map((catalog) => ({
  ...catalog, cachedCount: 2, fetchedAt: null, sourceUpdatedAt: null, stale: false, error: null
}));

class MockWorker {
  static instances: MockWorker[] = [];
  messages: Array<Record<string, unknown>> = [];
  terminated = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() { MockWorker.instances.push(this); }
  postMessage(message: Record<string, unknown>) { this.messages.push(message); }
  terminate() { this.terminated = true; }
  deliver(data: unknown) { this.onmessage?.({ data } as MessageEvent); }
}

function installFetch() {
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    const payload = url === "/api/catalogs"
      ? { catalogs: summaries }
      : {
          group: CATALOGS.find(
            (catalog) => catalog.id === new URL(url, "http://localhost").searchParams.get("group")
          ),
          records: [primary, secondary],
          stale: false
        };
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
  }));
}

async function mountExplorer() {
  render(<SatelliteExplorer />);
  const worker = MockWorker.instances[0];
  await waitFor(() =>
    expect(
      worker.messages.filter((message) => message.type === "setRecords").at(-1)?.records
    ).toHaveLength(2)
  );
  const tick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
  act(() =>
    worker.deliver({
      type: "propagated",
      requestId: tick.requestId,
      version: tick.version,
      atMs: tick.atMs,
      scene: new Float32Array([1.1, 0, 0, 0, 1.1, 0]),
      ecf: new Float32Array(6),
      geo: new Float32Array([0, 0, 420, 0, 0, 430]),
      speed: new Float32Array([7.6, 7.6]),
      flags: new Uint8Array([1, 1])
    })
  );
  return worker;
}

const hit: RendezvousScanHit = {
  frame: { offsetKm: [0, -3.2, 0], velocityKmS: [0.42, 0, 0], planeAngleDeg: 0 },
  noradId: "25545",
  name: "TEST 25545",
  groupId: "active",
  closestAt: "2026-10-05T12:34:56.000Z",
  missDistanceKm: 3.2,
  relativeSpeedKmS: 0.42,
  currentDistanceKm: 120,
  closestLatitudeDeg: 10,
  closestLongitudeDeg: 20,
  closestAltitudeKm: 400
};

const passWindow: PassWindow = {
  startAt: "2026-10-05T12:00:00.000Z",
  peakAt: "2026-10-05T12:00:21.000Z",
  endAt: "2026-10-05T12:00:42.000Z",
  durationSec: 42,
  peakElevationDeg: 33,
  startAzimuthDeg: 10,
  endAzimuthDeg: 190,
  peakAzimuthDeg: 100
};

function analysisPanelProps() {
  return {
    t,
    analysisTab: "passes" as const,
    onAnalysisTabChange: () => {},
    selectedObject: propagated(primary),
    selectedRecord: { groupId: "active", record: primary },
    selectedId: "25544",
    onSelect: () => {},
    primaryQuery: "",
    onPrimaryQueryChange: () => {},
    primaryCandidates: [],
    rendezvousWindowHours: 24,
    onRendezvousWindowHoursChange: () => {},
    rendezvousMaxMissKm: 50,
    onRendezvousMaxMissKmChange: () => {},
    rendezvousTypeFilter: "all" as const,
    onRendezvousTypeFilterChange: () => {},
    rendezvousHits: [],
    rendezvousScanning: false,
    scanError: null,
    scanProgress: 0,
    scanAnchor: null,
    expandedHitKey: null,
    onExpandedHitKeyChange: () => {},
    onRescan: () => {},
    observerLat: 40,
    observerLon: 116,
    onObserverLatChange: () => {},
    onObserverLonChange: () => {},
    minElevationDeg: 10,
    onMinElevationDegChange: () => {},
    locating: false,
    locationError: null,
    onRequestLocation: () => {},
    passes: [passWindow]
  };
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("orbital-field:locale", JSON.stringify("en"));
  MockWorker.instances = [];
  predictPassesMock.mockClear();
  sampleOrbitTrackMock.mockReset();
  sampleOrbitTrackMock.mockImplementation((record: OmmRecord) =>
    String(record.NORAD_CAT_ID) === "25545" ? [propagated(secondary)] : []
  );
  vi.stubGlobal("Worker", MockWorker);
  // Only the default catalog may load: background preloading would replace the
  // record set mid-test and legitimately restart the sweep.
  vi.stubGlobal("requestIdleCallback", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("rendezvous scan gating", () => {
  it("only scans while the Rendezvous page is open", async () => {
    installFetch();
    await mountExplorer();
    // A selection exists, but the open page is Catalogs: no sweep, no worker.
    expect(screen.getByRole("button", { name: "Catalogs" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(MockWorker.instances).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Orbit analysis" }));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(2));
    const scanWorker = MockWorker.instances[1];
    expect(scanWorker.messages.some((message) => message.type === "scanRendezvous")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Passes" }));
    await waitFor(() => expect(scanWorker.terminated).toBe(true));
    expect(MockWorker.instances).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Rendezvous" }));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(3));
  });

  it("opens the Rendezvous page when S is pressed elsewhere", async () => {
    installFetch();
    await mountExplorer();
    fireEvent.keyDown(window, { key: "s" });
    expect(screen.getByRole("button", { name: "Orbit analysis" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByRole("button", { name: "Rendezvous" })).toHaveClass("active");
    await waitFor(() => expect(MockWorker.instances).toHaveLength(2));
  });
});

describe("selected object inspector", () => {
  it("renders Keplerian elements and illumination state", () => {
    const object = propagated(primary, { inShadow: true });
    const summary = keplerianSummary(primary)!;
    render(
      <SelectedPanel
        t={t}
        selectedObject={object}
        keplerian={summary}
        sceneTime={new Date("2026-10-05T12:00:00.000Z")}
        watchlist={[]}
        propagatedCount={2}
        onToggleWatchlist={() => {}}
        onExportOmm={() => {}}
        onFocusSelected={() => {}}
      />
    );

    expect(screen.getByText("Orbital elements")).toBeInTheDocument();
    expect(screen.getByText("Eclipsed")).toBeInTheDocument();
    expect(screen.getAllByText("LEO").length).toBeGreaterThan(0);
    expect(screen.getByText(`${summary.periodMinutes.toFixed(1)} min`)).toBeInTheDocument();
    expect(screen.getByText(`${summary.inclinationDeg.toFixed(2)}°`)).toBeInTheDocument();
    expect(screen.getByText(summary.eccentricity.toFixed(5))).toBeInTheDocument();
    expect(screen.getByText(`${summary.raanDeg.toFixed(2)}°`)).toBeInTheDocument();
    // No `onToggle`, so no dead collapse chevron is rendered.
    expect(screen.queryByRole("button", { name: /Collapse|Expand/ })).not.toBeInTheDocument();
  });

  it("formats short pass durations in seconds", () => {
    render(<AnalysisPanel {...analysisPanelProps()} />);
    expect(screen.getByText(/42s/)).toBeInTheDocument();
    expect(screen.queryByText(/0m/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Collapse|Expand/ })).not.toBeInTheDocument();
  });
});

describe("rendezvous hit actions", () => {
  it("jumps to TCA, pauses playback and activates the comparison orbit", async () => {
    installFetch();
    await mountExplorer();
    fireEvent.click(screen.getByRole("button", { name: "Orbit analysis" }));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(2));

    const scanWorker = MockWorker.instances[1];
    const request = scanWorker.messages.find((message) => message.type === "scanRendezvous")!;
    act(() =>
      scanWorker.deliver({
        type: "rendezvousScan",
        requestId: request.requestId,
        atMs: request.atMs,
        hits: [hit]
      })
    );

    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    const frame = screen.getByRole("table", { name: /Primary RTN/ });
    expect(frame).toHaveTextContent("-3.200");
    expect(frame).toHaveTextContent("0.420");
    fireEvent.click(screen.getByRole("button", { name: "Jump to TCA" }));

    const globe = screen.getByTestId("globe-stub");
    expect(globe).toHaveAttribute("data-scene-time", hit.closestAt);
    expect(globe).toHaveAttribute("data-secondary", "1");
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear comparison" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear comparison" }));
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-secondary", "0");
  });
});

describe("legend color modes", () => {
  it("swaps its items to match the active color mode", () => {
    const onColorModeChange = vi.fn();
    const { rerender } = render(
      <ExplorerLegend t={t} locale="en" colorMode="class" onColorModeChange={onColorModeChange} />
    );
    expect(screen.getByText("Payload")).toBeInTheDocument();
    expect(screen.getByText("Debris")).toBeInTheDocument();

    rerender(<ExplorerLegend t={t} locale="en" colorMode="altitude" onColorModeChange={onColorModeChange} />);
    expect(screen.queryByText("Payload")).not.toBeInTheDocument();
    expect(screen.getByText("LEO")).toBeInTheDocument();
    expect(screen.getByText("HEO")).toBeInTheDocument();

    rerender(<ExplorerLegend t={t} locale="en" colorMode="shadow" onColorModeChange={onColorModeChange} />);
    expect(screen.getByText("Sunlit")).toBeInTheDocument();
    expect(screen.getByText("Eclipsed")).toBeInTheDocument();

    rerender(<ExplorerLegend t={t} locale="en" colorMode="group" onColorModeChange={onColorModeChange} />);
    expect(screen.queryByText("Sunlit")).not.toBeInTheDocument();
    expect(screen.getByText(CATALOGS[0].label.en)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sunlight" }));
    expect(onColorModeChange).toHaveBeenCalledWith("shadow");
  });

  it("shows the secondary orbit row only when a comparison track is present", () => {
    const { rerender } = render(<ExplorerLegend t={t} locale="en" colorMode="group" />);
    expect(screen.queryByText("Secondary orbit")).not.toBeInTheDocument();
    rerender(<ExplorerLegend t={t} locale="en" colorMode="group" hasSecondaryTrack />);
    expect(screen.getByText("Secondary orbit")).toBeInTheDocument();
  });
});
