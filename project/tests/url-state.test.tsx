// @vitest-environment jsdom
import React from "react";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SatelliteExplorer from "@/components/ExplorerShell";
import { ExplorerTools } from "@/components/ExplorerChrome";
import { CATALOGS } from "@/lib/catalogs";
import type { OmmRecord } from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";
import { usePersistentState } from "@/hooks/usePersistentState";
import {
  URL_SYNC_DEBOUNCE_MS,
  parseUrlState,
  serializeUrlState,
  useUrlState
} from "@/hooks/useUrlState";
import type { UrlExplorerState } from "@/hooks/useUrlState";
import {
  COLOR_MODE_KEY,
  INC_MAX_KEY,
  INC_MIN_KEY,
  REGIMES_FILTER_KEY,
  SSO_FILTER_KEY,
  YEAR_MAX_KEY,
  YEAR_MIN_KEY
} from "@/lib/explorer-types";
import { copy } from "@/lib/i18n";
import type { ColorMode } from "@/lib/orbit";

vi.mock("@/components/GlobeScene", () => ({
  default: React.forwardRef<
    HTMLDivElement,
    { store: SceneStore; selectedId: string | null; colorMode: string }
  >(function GlobeStub({ store, selectedId, colorMode }, ref) {
    React.useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
    const rows = store.getVisibleMeta();
    return (
      <div
        ref={ref}
        data-testid="globe-stub"
        data-color={colorMode}
        data-selected={selectedId ?? ""}
        data-ids={rows.map((row) => row.id).join(",")}
      >
        {rows.length}
      </div>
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

describe("URL state helpers", () => {
  const state: Partial<UrlExplorerState> = {
    sat: "25544",
    t: "2026-10-05T12:00:00.000Z",
    speed: 60,
    color: "altitude",
    groups: ["active", "stations"],
    classFilter: "payload",
    alt: [400, 600],
    obs: [45, 120],
    regime: ["LEO", "GEO"],
    sso: true,
    inc: [30, 60],
    year: [2024, 2025]
  };

  it("round-trips every parameter", () => {
    expect(parseUrlState(`?${serializeUrlState(state)}`)).toEqual(state);
  });

  it("ignores invalid values without throwing", () => {
    expect(
      parseUrlState(
        "?t=abc&color=foo&speed=999&obs=abc&sat=xyz&alt=bad&class=nope&regime=XYZ&inc=abc&year=abc&sso=maybe"
      )
    ).toEqual({});
  });

  it("validates ranges and clamps the observer", () => {
    expect(parseUrlState("?alt=600-400")).toEqual({});
    expect(parseUrlState("?alt=0-999999")).toEqual({});
    expect(parseUrlState("?obs=95,-200")).toEqual({ obs: [90, -180] });
    expect(parseUrlState("?regime=leo,geo")).toEqual({ regime: ["LEO", "GEO"] });
    expect(parseUrlState("?year=2024.5-2025")).toEqual({});
  });

  it("omits the timestamp while live", () => {
    const query = serializeUrlState(state, { isLive: true });
    expect(query).toContain("sat=25544");
    expect(new URLSearchParams(query).has("t")).toBe(false);
    expect(parseUrlState(`?${query}`).t).toBeUndefined();
  });

  it("round-trips one-sided launch-year bands", () => {
    expect(parseUrlState("?year=2020-")).toEqual({ year: [2020, null] });
    expect(parseUrlState("?year=-2000")).toEqual({ year: [null, 2000] });
    expect(parseUrlState(`?${serializeUrlState({ year: [2020, null] })}`)).toEqual({
      year: [2020, null]
    });
    expect(parseUrlState(`?${serializeUrlState({ year: [null, 2000] })}`)).toEqual({
      year: [null, 2000]
    });
    expect(parseUrlState("?year=2025-2020")).toEqual({});
    expect(parseUrlState("?year=-")).toEqual({});
  });

  it("normalizes the timestamp to ISO 8601", () => {
    expect(parseUrlState("?t=2026-10-05T12:00:00Z").t).toBe("2026-10-05T12:00:00.000Z");
  });
});

function UrlHarness() {
  const [stored] = usePersistentState<ColorMode>(COLOR_MODE_KEY, "group");
  const [override, setOverride] = useState<ColorMode | null>(null);
  const color: ColorMode = override ?? stored;
  const { hydrated } = useUrlState({
    state: { sat: "25544", color },
    apply: { onColorMode: setOverride }
  });
  return (
    <div>
      <span data-testid="color">{color}</span>
      <span data-testid="hydrated">{String(hydrated)}</span>
      <button type="button" onClick={() => setOverride("altitude")}>
        pick-altitude
      </button>
    </div>
  );
}

/** A `useUrlState` consumer whose write-back gate is controlled by the test. */
function GatedHarness({ ready }: { ready: boolean }) {
  const { hydrated } = useUrlState({ state: { sat: "25544" }, syncReady: () => ready });
  return <span data-testid="hydrated">{String(hydrated)}</span>;
}

describe("useUrlState", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.setItem(COLOR_MODE_KEY, JSON.stringify("group"));
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("applies URL overrides without overwriting localStorage", () => {
    window.history.replaceState(null, "", "/?color=altitude&sat=25544");
    const replace = vi.spyOn(window.history, "replaceState");

    render(<UrlHarness />);

    expect(screen.getByTestId("hydrated").textContent).toBe("true");
    expect(screen.getByTestId("color").textContent).toBe("altitude");
    expect(window.localStorage.getItem(COLOR_MODE_KEY)).toBe(JSON.stringify("group"));

    act(() => {
      vi.advanceTimersByTime(URL_SYNC_DEBOUNCE_MS);
    });
    expect(replace).toHaveBeenCalledWith(null, "", "/?sat=25544&color=altitude");
    expect(window.localStorage.getItem(COLOR_MODE_KEY)).toBe(JSON.stringify("group"));
  });

  it("writes state back with a 500 ms debounced replaceState", () => {
    const replace = vi.spyOn(window.history, "replaceState");
    render(<UrlHarness />);

    act(() => {
      vi.advanceTimersByTime(URL_SYNC_DEBOUNCE_MS);
    });
    expect(replace).toHaveBeenLastCalledWith(null, "", "/?sat=25544&color=group");

    replace.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "pick-altitude" }));

    act(() => {
      vi.advanceTimersByTime(URL_SYNC_DEBOUNCE_MS - 1);
    });
    expect(replace).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(replace).toHaveBeenCalledWith(null, "", "/?sat=25544&color=altitude");
  });

  it("holds the write-back while the deep link is still restoring", () => {
    window.history.replaceState(null, "", "/?sat=25544");
    const replace = vi.spyOn(window.history, "replaceState");
    const { rerender } = render(<GatedHarness ready={false} />);

    act(() => {
      vi.advanceTimersByTime(URL_SYNC_DEBOUNCE_MS * 3);
    });
    // Still restoring: the address bar keeps the deep link untouched.
    expect(replace).not.toHaveBeenCalled();

    rerender(<GatedHarness ready />);
    act(() => {
      vi.advanceTimersByTime(URL_SYNC_DEBOUNCE_MS);
    });
    expect(replace).toHaveBeenCalledWith(null, "", "/?sat=25544");
  });
});

const SHARE_URL = "https://example.test/explorer?sat=25544";

function renderTools() {
  return render(
    <ExplorerTools
      t={copy.en}
      locale="en"
      autoRotate={false}
      onRefresh={() => {}}
      onScreenshot={() => {}}
      onOpenShortcuts={() => {}}
      onToggleAutoRotate={() => {}}
      onToggleLocale={() => {}}
      onResetLayout={() => {}}
      getShareUrl={() => SHARE_URL}
    />
  );
}

describe("ExplorerTools share link", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("copies the share URL with the clipboard API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    renderTools();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy share link" }));
    });

    expect(writeText).toHaveBeenCalledWith(SHARE_URL);
    expect(screen.getByText("Copied")).toBeInTheDocument();
  });

  it("falls back to a selected readonly input when the clipboard rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    renderTools();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy share link" }));
    });

    const input = screen.getByLabelText("Copy share link") as HTMLInputElement;
    expect(input).toHaveValue(SHARE_URL);
    expect(input).toHaveAttribute("readonly");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(SHARE_URL.length);
  });

  it("falls back when the clipboard API is missing", async () => {
    vi.stubGlobal("navigator", {});

    renderTools();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy share link" }));
    });

    expect(screen.getByLabelText("Copy share link")).toHaveValue(SHARE_URL);
  });
});

const baseElements = {
  EPOCH: "2026-10-05T00:00:00Z",
  RA_OF_ASC_NODE: 0,
  ARG_OF_PERICENTER: 0,
  MEAN_ANOMALY: 0
};

const urlRecords: OmmRecord[] = [
  { ...baseElements, OBJECT_NAME: "ISS", OBJECT_ID: "1998-067A", NORAD_CAT_ID: 25544,
    MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007, INCLINATION: 51.6 },
  { ...baseElements, OBJECT_NAME: "SSO SAT", OBJECT_ID: "2020-001A", NORAD_CAT_ID: 55555,
    MEAN_MOTION: 14.28, ECCENTRICITY: 0.0001, INCLINATION: 98.5 },
  { ...baseElements, OBJECT_NAME: "GEO SAT", OBJECT_ID: "2015-001A", NORAD_CAT_ID: 40000,
    MEAN_MOTION: 1.0027, ECCENTRICITY: 0.0000001, INCLINATION: 0.001 }
];

class UrlWorker {
  static instances: UrlWorker[] = [];
  messages: Array<Record<string, unknown>> = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor() { UrlWorker.instances.push(this); }
  postMessage(message: Record<string, unknown>) { this.messages.push(message); }
  terminate() {}
  deliver(data: unknown) { this.onmessage?.({ data } as MessageEvent); }
}

describe("ExplorerShell URL restore", () => {
  const SHARED = "/?sat=55555&t=2026-10-05T12:00:00.000Z&color=altitude"
    + "&regime=LEO&sso=true&inc=90-180&year=2020-2025";

  beforeEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    window.localStorage.setItem("orbital-field:locale", JSON.stringify("en"));
    // Stored preferences the shared link must override without replacing.
    window.localStorage.setItem(COLOR_MODE_KEY, JSON.stringify("group"));
    window.localStorage.setItem(REGIMES_FILTER_KEY, JSON.stringify(["LEO", "MEO", "GEO", "HEO"]));
    window.localStorage.setItem(SSO_FILTER_KEY, JSON.stringify(false));
    window.localStorage.setItem(INC_MIN_KEY, JSON.stringify(0));
    window.localStorage.setItem(INC_MAX_KEY, JSON.stringify(180));
    window.localStorage.removeItem(YEAR_MIN_KEY);
    window.localStorage.removeItem(YEAR_MAX_KEY);
    window.history.replaceState(null, "", SHARED);

    UrlWorker.instances = [];
    vi.stubGlobal("Worker", UrlWorker);
    vi.stubGlobal("requestIdleCallback", vi.fn());
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const payload = url === "/api/catalogs"
        ? {
            catalogs: CATALOGS.map((catalog) => ({
              ...catalog, cachedCount: urlRecords.length, fetchedAt: null,
              sourceUpdatedAt: null, stale: false, error: null
            }))
          }
        : {
            group: CATALOGS.find(
              (group) => group.id === new URL(url, "http://localhost").searchParams.get("group")
            ),
            records: urlRecords,
            stale: false
          };
      return new Response(JSON.stringify(payload), { status: 200 });
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("restores sat, t, color and WP9 filters without rewriting localStorage", async () => {
    render(<SatelliteExplorer />);
    const worker = UrlWorker.instances[0];
    await waitFor(() => {
      const lastRecords = worker.messages.filter((message) => message.type === "setRecords").at(-1)!;
      const lastTick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
      expect(lastRecords.records).toHaveLength(urlRecords.length);
      expect(lastTick.version).toBe(lastRecords.version);
    });
    const tick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
    act(() => worker.deliver({
      type: "propagated", requestId: tick.requestId, version: tick.version, atMs: tick.atMs,
      scene: new Float32Array(9), ecf: new Float32Array(9),
      geo: new Float32Array([0, 0, 420, 0, 0, 420, 0, 0, 420]),
      speed: new Float32Array(3).fill(7.6), flags: new Uint8Array([1, 1, 1])
    }));

    // Only the sun-synchronous 2020 launch survives regime + SSO + inclination
    // + launch-year, and it is the URL-selected object.
    await waitFor(() =>
      expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-ids", "55555"));
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-selected", "55555");
    expect(screen.getByTestId("globe-stub")).toHaveAttribute("data-color", "altitude");
    expect(screen.getByText("2026-10-05 12:00 UTC")).toBeInTheDocument();

    // URL overrides never touch the stored preferences.
    expect(JSON.parse(window.localStorage.getItem(COLOR_MODE_KEY)!)).toBe("group");
    expect(JSON.parse(window.localStorage.getItem(REGIMES_FILTER_KEY)!))
      .toEqual(["LEO", "MEO", "GEO", "HEO"]);
    expect(JSON.parse(window.localStorage.getItem(SSO_FILTER_KEY)!)).toBe(false);
    expect(JSON.parse(window.localStorage.getItem(INC_MIN_KEY)!)).toBe(0);
    expect(JSON.parse(window.localStorage.getItem(INC_MAX_KEY)!)).toBe(180);
    expect(window.localStorage.getItem(YEAR_MIN_KEY)).toBeNull();
    expect(window.localStorage.getItem(YEAR_MAX_KEY)).toBeNull();
  });

  it("keeps a deep-linked sat and groups while the initial group is still loading", async () => {
    window.history.replaceState(null, "", "/?sat=55555&groups=active");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/catalogs") {
        return new Response(JSON.stringify({
          catalogs: CATALOGS.map((catalog) => ({
            ...catalog, cachedCount: urlRecords.length, fetchedAt: null,
            sourceUpdatedAt: null, stale: false, error: null
          }))
        }), { status: 200 });
      }
      await gate;
      return new Response(JSON.stringify({
        group: CATALOGS.find(
          (group) => group.id === new URL(url, "http://localhost").searchParams.get("group")
        ),
        records: urlRecords,
        stale: false
      }), { status: 200 });
    }));

    render(<SatelliteExplorer />);
    // The debounced write-back would fire here; the group is still downloading,
    // so the deep link must survive untouched.
    await new Promise((resolve) => setTimeout(resolve, URL_SYNC_DEBOUNCE_MS + 150));
    expect(window.location.search).toContain("sat=55555");
    expect(window.location.search).toContain("groups=active");

    release();
    await waitFor(() => expect(UrlWorker.instances[0]?.messages.some(
      (message) => message.type === "setRecords"
    )).toBe(true));
    expect(window.location.search).toContain("sat=55555");
  });
});
