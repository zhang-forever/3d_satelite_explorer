// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExplorerSearch, ExplorerTools } from "@/components/ExplorerChrome";
import { useObserverLocation } from "@/hooks/useOrbitAnalysis";
import { OBSERVER_LAT_KEY, OBSERVER_LON_KEY, MIN_ELEVATION_KEY } from "@/lib/explorer-types";
import { copy } from "@/lib/i18n";
import type { PropagatedObject } from "@/lib/orbit";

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
