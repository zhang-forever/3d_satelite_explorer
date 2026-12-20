// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SatelliteExplorer from "@/components/ExplorerShell";
import { CATALOGS } from "@/lib/catalogs";
import type { OmmRecord } from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";

vi.mock("@/components/GlobeScene", () => ({
  default: React.forwardRef<HTMLDivElement, { store: SceneStore; selectedId: string | null }>(
    function GlobeStub({ store, selectedId }, ref) {
      React.useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
      const rows = store.getVisibleMeta();
      return (
        <div
          ref={ref}
          data-testid="globe-stub"
          data-selected={selectedId ?? ""}
          data-ids={rows.map((row) => row.id).join(",")}
        >
          {rows.length}
        </div>
      );
    }
  )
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

const base = {
  EPOCH: "2026-10-05T00:00:00Z",
  RA_OF_ASC_NODE: 0,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 0
};

// One representative per regime plus an ISS-like orbit and a Sentinel-like
// sun-synchronous orbit. Launch years span 1998-2020.
const records: OmmRecord[] = [
  { ...base, OBJECT_NAME: "ISS", OBJECT_ID: "1998-067A", NORAD_CAT_ID: 25544,
    MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007, INCLINATION: 51.6 },
  { ...base, OBJECT_NAME: "SSO SAT", OBJECT_ID: "2020-001A", NORAD_CAT_ID: 55555,
    MEAN_MOTION: 14.28, ECCENTRICITY: 0.0001, INCLINATION: 98.5 },
  { ...base, OBJECT_NAME: "GEO SAT", OBJECT_ID: "2015-001A", NORAD_CAT_ID: 40000,
    MEAN_MOTION: 1.0027, ECCENTRICITY: 0.0000001, INCLINATION: 0.001 },
  { ...base, OBJECT_NAME: "MEO SAT", OBJECT_ID: "2010-001A", NORAD_CAT_ID: 50000,
    MEAN_MOTION: 2, ECCENTRICITY: 0.01, INCLINATION: 55 },
  { ...base, OBJECT_NAME: "HEO SAT", OBJECT_ID: "2005-001A", NORAD_CAT_ID: 60000,
    MEAN_MOTION: 2, ECCENTRICITY: 0.7, INCLINATION: 63 }
];

const summaries = CATALOGS.map((catalog) => ({
  ...catalog, cachedCount: records.length, fetchedAt: null, sourceUpdatedAt: null,
  stale: false, error: null
}));

class MockWorker {
  static instances: MockWorker[] = [];
  messages: Array<Record<string, unknown>> = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() { MockWorker.instances.push(this); }
  postMessage(message: Record<string, unknown>) { this.messages.push(message); }
  terminate() {}
  deliver(data: unknown) { this.onmessage?.({ data } as MessageEvent); }
}

function snapshot(worker: MockWorker, count = records.length) {
  const tick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
  return {
    type: "propagated", requestId: tick.requestId, version: tick.version, atMs: tick.atMs,
    scene: new Float32Array(count * 3),
    ecf: new Float32Array(count * 3),
    geo: new Float32Array(Array.from({ length: count }, () => [0, 0, 420]).flat()),
    speed: new Float32Array(count).fill(7.6),
    flags: new Uint8Array(count).fill(1)
  };
}

async function mountExplorer() {
  render(<SatelliteExplorer />);
  const worker = MockWorker.instances[0];
  await waitFor(() => {
    const lastRecords = worker.messages.filter((message) => message.type === "setRecords").at(-1)!;
    const lastTick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
    expect(lastTick.version).toBe(lastRecords.version);
    expect(lastRecords.records).toHaveLength(records.length);
  });
  act(() => worker.deliver(snapshot(worker)));
  // Stored filters can survive from an earlier test in this file, so only
  // require that the data reached the scene; each test resets filters first.
  await waitFor(() =>
    expect(Number(screen.getByTestId("globe-stub").textContent)).toBeGreaterThan(0));
  return worker;
}

function ensureDrawer(name: string) {
  const button = screen.getByRole("button", { name });
  if (button.getAttribute("aria-pressed") !== "true") fireEvent.click(button);
}

function openFilters() {
  ensureDrawer("Filters");
}

function resetFilters() {
  fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
}

function visibleIds() {
  return screen.getByTestId("globe-stub").getAttribute("data-ids");
}

describe("extended filters", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("orbital-field:locale", JSON.stringify("en"));
    MockWorker.instances = [];
    vi.stubGlobal("Worker", MockWorker);
    vi.stubGlobal("requestIdleCallback", vi.fn());
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const payload = url === "/api/catalogs"
        ? { catalogs: summaries }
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
    vi.unstubAllGlobals();
  });

  it("narrows the visible set with the regime multi-select and falls back when the selection is filtered out", async () => {
    await mountExplorer();

    // Select the ISS deterministically, then clear the search so it no longer
    // hides the other records.
    ensureDrawer("Search");
    const search = screen.getByLabelText("Search name, NORAD ID, international ID");
    fireEvent.change(search, { target: { value: "25544" } });
    fireEvent.click(await screen.findByRole("button", { name: /25544/ }));
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-selected", "25544");

    openFilters();
    resetFilters();
    expect(visibleIds()).toBe("25544,55555,40000,50000,60000");

    // Keep only LEO by clearing the other three regimes.
    fireEvent.click(screen.getByRole("button", { name: "MEO" }));
    fireEvent.click(screen.getByRole("button", { name: "GEO" }));
    fireEvent.click(screen.getByRole("button", { name: "HEO" }));
    await waitFor(() => expect(visibleIds()).toBe("25544,55555"));
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-selected", "25544");

    // Back to everything, then hide the selected ISS by turning LEO off: the
    // selection falls back to the first object that is still visible.
    resetFilters();
    fireEvent.click(screen.getByRole("button", { name: "LEO" }));
    await waitFor(() => expect(visibleIds()).toBe("40000,50000,60000"));
    await waitFor(() =>
      expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-selected", "40000"));

    // Leave the stored filters at their defaults for the next test.
    resetFilters();
  });

  it("keeps only sun-synchronous orbits when the toggle is on", async () => {
    await mountExplorer();
    openFilters();
    resetFilters();

    fireEvent.click(screen.getByRole("checkbox", { name: "Sun-synchronous only" }));
    await waitFor(() => expect(visibleIds()).toBe("55555"));
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-selected", "55555");
  });

  it("applies the inclination and launch-year ranges", async () => {
    await mountExplorer();
    openFilters();
    resetFilters();

    const inclination = document.querySelectorAll(".filter-panel .dual-range")[1];
    const minInclination = inclination.querySelectorAll("input")[0];
    fireEvent.change(minInclination, { target: { value: "90" } });
    await waitFor(() => expect(visibleIds()).toBe("55555"));

    resetFilters();
    await waitFor(() => expect(visibleIds()).toBe("25544,55555,40000,50000,60000"));

    const yearMin = document.querySelectorAll(".filter-panel select")[0] as HTMLSelectElement;
    fireEvent.change(yearMin, { target: { value: "2020" } });
    await waitFor(() => expect(visibleIds()).toBe("55555"));
  });

  it("restores the full set with reset filters", async () => {
    await mountExplorer();
    openFilters();
    resetFilters();

    fireEvent.click(screen.getByRole("button", { name: "GEO" }));
    await waitFor(() => expect(visibleIds()).toBe("25544,55555,50000,60000"));

    resetFilters();
    await waitFor(() => expect(visibleIds()).toBe("25544,55555,40000,50000,60000"));
    expect(screen.getByRole("button", { name: "LEO" })).toHaveClass("active");
    expect(
      (screen.getByRole("checkbox", { name: "Sun-synchronous only" }) as HTMLInputElement).checked
    ).toBe(false);
  });
});
