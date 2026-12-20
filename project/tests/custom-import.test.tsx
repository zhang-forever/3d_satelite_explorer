// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SatelliteExplorer from "@/components/ExplorerShell";
import { CATALOGS } from "@/lib/catalogs";
import type { OmmRecord } from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";
import { tleToOmm } from "@/lib/tle";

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

const ISS_NAME = "ISS (ZARYA)";
const ISS_LINE1 = "1 25544U 98067A   26344.87284597  .00007686  00000+0  14332-3 0  9991";
const ISS_LINE2 = "2 25544  51.6304 145.6523 0007214 116.1012 244.0720 15.49825926599141";
const ISS = tleToOmm(ISS_LINE1, ISS_LINE2, ISS_NAME);
const SECOND_CUSTOM: OmmRecord = {
  ...ISS,
  OBJECT_NAME: "SECOND CUSTOM",
  NORAD_CAT_ID: 25545
};

const activeRecord: OmmRecord = {
  OBJECT_NAME: "ACTIVE ONE",
  OBJECT_ID: "2024-001A",
  EPOCH: "2026-10-05T00:00:00Z",
  MEAN_MOTION: 15.49,
  ECCENTRICITY: 0.0007,
  INCLINATION: 51.6,
  RA_OF_ASC_NODE: 0,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 0,
  NORAD_CAT_ID: 99999
};

const summaries = CATALOGS.map((catalog) => ({
  ...catalog, cachedCount: 1, fetchedAt: null, sourceUpdatedAt: null, stale: false, error: null
}));

const CUSTOM_STORAGE_KEY = "orbital-field:custom-records";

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

function snapshot(worker: MockWorker, count: number) {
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

async function mountExplorer(initialCount = 1) {
  render(<SatelliteExplorer />);
  const worker = MockWorker.instances.at(-1)!;
  await deliverCount(worker, initialCount);
  return worker;
}

/** Answer the newest worker tick once the record set has been synced. */
async function deliverCount(worker: MockWorker, count: number) {
  await waitFor(() => {
    const lastRecords = worker.messages.filter((message) => message.type === "setRecords").at(-1)!;
    const lastTick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
    expect(lastRecords.records).toHaveLength(count);
    expect(lastTick.version).toBe(lastRecords.version);
  });
  act(() => worker.deliver(snapshot(worker, count)));
  await waitFor(() =>
    expect(screen.getByTestId("globe-stub")).toHaveTextContent(String(count)));
}

function ensureDrawer(name: string) {
  const button = screen.getByRole("button", { name });
  if (button.getAttribute("aria-pressed") !== "true") fireEvent.click(button);
}

function importText(text: string) {
  ensureDrawer("Catalogs");
  fireEvent.change(screen.getByRole("textbox", { name: "Import custom orbits" }),
    { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
}

describe("custom TLE/OMM import", () => {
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
            records: [activeRecord],
            stale: false
          };
      return new Response(JSON.stringify(payload), { status: 200 });
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("imports a three-line TLE into the scene, search and localStorage", async () => {
    const worker = await mountExplorer(1);

    importText(`${ISS_NAME}\n${ISS_LINE1}\n${ISS_LINE2}`);
    await deliverCount(worker, 2);

    expect(screen.getByTestId("globe-stub").getAttribute("data-ids")).toContain("25544");
    expect(JSON.parse(window.localStorage.getItem(CUSTOM_STORAGE_KEY)!)).toHaveLength(1);

    ensureDrawer("Search");
    fireEvent.change(
      screen.getByLabelText("Search name, NORAD ID, international ID"),
      { target: { value: "ISS" } }
    );
    const result = await screen.findByText(ISS_NAME);
    fireEvent.click(result.closest("button")!);
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-selected", "25544");
  });

  it("restores imported objects after a remount", async () => {
    const worker = await mountExplorer(1);
    importText(`${ISS_NAME}\n${ISS_LINE1}\n${ISS_LINE2}`);
    await deliverCount(worker, 2);

    cleanup();
    await mountExplorer(2);
    expect(screen.getByTestId("globe-stub").getAttribute("data-ids")).toContain("25544");
  });

  it("removes one import and clears the rest from the scene", async () => {
    const worker = await mountExplorer(1);
    importText(JSON.stringify([ISS, SECOND_CUSTOM]));
    await deliverCount(worker, 3);

    fireEvent.click(screen.getByRole("button", { name: `Remove ${ISS_NAME}` }));
    await deliverCount(worker, 2);
    expect(screen.getByTestId("globe-stub").getAttribute("data-ids")).not.toContain("25544");
    expect(screen.getByTestId("globe-stub").getAttribute("data-ids")).toContain("25545");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await deliverCount(worker, 1);
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-ids", "99999");
    expect(JSON.parse(window.localStorage.getItem(CUSTOM_STORAGE_KEY) ?? "[]")).toHaveLength(0);
  });

  it("caps the import at 200 objects and says so", async () => {
    await mountExplorer(1);
    const many = Array.from({ length: 201 }, (_, index) => ({
      ...ISS,
      NORAD_CAT_ID: 30000 + index,
      OBJECT_NAME: `CUSTOM ${30000 + index}`
    }));

    importText(JSON.stringify(many));

    expect(await screen.findByText("Only the first 200 objects are kept.")).toBeInTheDocument();
    expect(screen.getByText("Imported objects (200)")).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(CUSTOM_STORAGE_KEY)!)).toHaveLength(200);
  });
});
