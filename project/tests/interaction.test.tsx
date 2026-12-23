// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExplorerLegend, ExplorerSearch, ExplorerTools } from "@/components/ExplorerChrome";
import { useObserverLocation } from "@/hooks/useOrbitAnalysis";
import { OBSERVER_LAT_KEY, OBSERVER_LON_KEY, MIN_ELEVATION_KEY } from "@/lib/explorer-types";
import { copy } from "@/lib/i18n";
import type { PropagatedObject } from "@/lib/orbit";
import type { RecordMeta } from "@/lib/explorer-types";
import { SceneStore } from "@/lib/sceneStore";

function object(id: string, name: string): PropagatedObject {
  return {
    id,
    name,
    objectId: null,
    noradId: id,
    epoch: "2026-09-30T00:00:00Z",
    latitude: 0,
    longitude: 0,
    altitudeKm: 420,
    speedKmS: 7.6,
    positionKm: { x: 0, y: 0, z: 0 },
    scene: { x: 1, y: 0, z: 0 },
    error: null,
    objectType: "payload",
    groupId: "active",
    inShadow: false
  };
}

const results = [
  object("10001", "FIRST MATCH"),
  object("10002", "SECOND MATCH"),
  object("10003", "THIRD MATCH")
];

afterEach(cleanup);

describe("search keyboard navigation", () => {
  it("leaves candidate navigation and confirmation to the input method", () => {
    const onSelect = vi.fn();
    const onQueryChange = vi.fn();
    render(<ExplorerSearch t={copy.en} query="match" results={results}
      onSelect={onSelect} onQueryChange={onQueryChange} />);
    const input = screen.getByLabelText(copy.en.searchPlaceholder);
    for (const key of ["ArrowDown", "Enter", "Escape"]) {
      expect(fireEvent.keyDown(input, { key, isComposing: true })).toBe(true);
    }
    expect(onSelect).not.toHaveBeenCalled();
    expect(onQueryChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("10001");
  });

  it("moves the highlight with arrow keys and selects the active row on Enter", () => {
    const onSelect = vi.fn();
    const onQueryChange = vi.fn();
    render(
      <ExplorerSearch
        t={copy.en}
        query="match"
        onQueryChange={onQueryChange}
        results={results}
        onSelect={onSelect}
      />
    );
    const input = screen.getByLabelText(copy.en.searchPlaceholder);
    expect(screen.getAllByRole("button", { name: /MATCH/ })[0]).toHaveAttribute("aria-current", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("button", { name: /MATCH/ })[1]).toHaveAttribute("aria-current", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("button", { name: /MATCH/ })[2]).toHaveAttribute("aria-current", "true");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(screen.getAllByRole("button", { name: /MATCH/ })[1]).toHaveAttribute("aria-current", "true");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("10002");
  });

  it("clears the query with Escape and with the clear button", () => {
    const onQueryChange = vi.fn();
    render(
      <ExplorerSearch
        t={copy.en}
        query="match"
        onQueryChange={onQueryChange}
        results={results}
        onSelect={vi.fn()}
      />
    );
    const input = screen.getByLabelText(copy.en.searchPlaceholder);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onQueryChange).toHaveBeenCalledWith("");
    onQueryChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: copy.en.clearSearch }));
    expect(input).toHaveFocus();
    expect(onQueryChange).toHaveBeenCalledWith("");
  });

  it("shows quick picks before typing", () => {
    const onSelect = vi.fn();
    render(
      <ExplorerSearch
        t={copy.en}
        query=""
        onQueryChange={vi.fn()}
        results={[]}
        onSelect={onSelect}
        quickPicks={[{ id: "25544", name: "ISS (ZARYA)" }]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /ISS \(ZARYA\)/ }));
    expect(onSelect).toHaveBeenCalledWith("25544");
  });
});

describe("tools export action", () => {
  it("shows the visible count and triggers the CSV callback", () => {
    const onExportCsv = vi.fn();
    render(
      <ExplorerTools
        t={copy.en}
        locale="en"
        autoRotate
        onRefresh={vi.fn()}
        onScreenshot={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onToggleAutoRotate={vi.fn()}
        onToggleLocale={vi.fn()}
        onResetLayout={vi.fn()}
        visibleCount={1234}
        onExportCsv={onExportCsv}
      />
    );
    const button = screen.getByRole("button", { name: /Export visible \(CSV\)/ });
    expect(button).toHaveTextContent("1,234");
    fireEvent.click(button);
    expect(onExportCsv).toHaveBeenCalledOnce();
  });
});

describe("observer preferences", () => {
  it("persists coordinates and minimum elevation across reloads", () => {
    window.localStorage.clear();
    const { result } = renderHook(() => useObserverLocation("unavailable"));
    act(() => {
      result.current.updateObserverLat(31.2304);
      result.current.updateObserverLon(121.4737);
      result.current.setMinElevationDeg(20);
    });
    expect(JSON.parse(window.localStorage.getItem(OBSERVER_LAT_KEY)!)).toBe(31.2304);
    expect(JSON.parse(window.localStorage.getItem(OBSERVER_LON_KEY)!)).toBe(121.4737);
    expect(JSON.parse(window.localStorage.getItem(MIN_ELEVATION_KEY)!)).toBe(20);
  });
});

function meta(id: string, name: string, noradId: string, objectId: string | null): RecordMeta {
  return {
    id,
    name,
    objectId,
    noradId,
    epoch: "2026-09-30T00:00:00Z",
    objectType: "payload",
    groupId: "active",
    regime: "LEO",
    inclinationDeg: 51.6,
    isSso: false,
    launchYear: null
  };
}

const rows = [
  meta("1", "SWISS CUBE", "10001", "2020-001A"),
  meta("2", "MISSILE TRACKER", "10002", null),
  meta("3", "ISS (ZARYA)", "25544", "1998-067A"),
  meta("4", "PROJECT ISS RELAY", "25545", "1998-067B"),
  meta("5", "KISS SAT", "10005", null),
  meta("6", "25544 RELAY", "10006", "2024-001A"),
  meta("7", "STARLINK-1007", "44713", "2019-029F")
];

function loadedStore() {
  const store = new SceneStore();
  store.setCatalogRecords(rows);
  store.applyWorkerSnapshot({
    requestId: 1,
    version: 1,
    atMs: 1_000,
    scene: new Float32Array(rows.length * 3),
    ecf: new Float32Array(rows.length * 3),
    geo: new Float32Array(rows.length * 3).map((_, index) => (index % 3 === 2 ? 420 : 0)),
    speed: new Float32Array(rows.length).fill(7.6),
    flags: new Uint8Array(rows.length).fill(1)
  });
  return store;
}

describe("ranked search", () => {
  it("orders exact ids, name prefixes, word starts and substrings", () => {
    const store = loadedStore();
    const hits = store.getSearchResults(40, "iss").map((object) => object.name);
    expect(hits).toEqual([
      "ISS (ZARYA)", // name prefix
      "PROJECT ISS RELAY", // word start
      "SWISS CUBE", // substring, earliest record breaks ties
      "MISSILE TRACKER",
      "KISS SAT"
    ]);
  });

  it("puts an exact NORAD match ahead of names containing the digits", () => {
    const store = loadedStore();
    const hits = store.getSearchResults(40, "25544").map((object) => object.name);
    expect(hits[0]).toBe("ISS (ZARYA)");
    expect(hits).toContain("25544 RELAY");
  });

  it("matches international designators and honors the limit", () => {
    const store = loadedStore();
    const designator = store.getSearchResults(10, "1998-067").map((object) => object.noradId);
    expect(designator).toEqual(["25544", "25545"]);
    expect(store.getSearchResults(2, "iss").map((hit) => hit.name)).toEqual([
      "ISS (ZARYA)", "PROJECT ISS RELAY"
    ]);
    expect(store.getSearchResults(10, "  ")).toEqual([]);
  });

  it("uses the supplied query before the filter effect has updated the store", () => {
    const store = loadedStore();
    expect(store.getSearchResults(10, "starlink").map((object) => object.objectId)).toEqual([
      "2019-029F"
    ]);
  });
});

describe("collapsible legend", () => {
  it("starts collapsed with its items in the DOM and toggles aria-expanded", () => {
    render(<ExplorerLegend t={copy.en} locale="en" colorMode="class" />);
    const toggle = screen.getByRole("button", { name: `Expand ${copy.en.legend}` });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(copy.en.debris)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: `Collapse ${copy.en.legend}` })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });
});
