// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TonightPanel, type TonightRow } from "@/components/TonightPanel";
import { copy } from "@/lib/i18n";
import type { PassWindow } from "@/lib/passes";

const t = copy.en;

function pass(startIso: string, peak: number): PassWindow {
  const start = Date.parse(startIso);
  return {
    startAt: startIso,
    peakAt: new Date(start + 120_000).toISOString(),
    endAt: new Date(start + 240_000).toISOString(),
    durationSec: 240,
    peakElevationDeg: peak,
    startAzimuthDeg: 220,
    endAzimuthDeg: 40,
    peakAzimuthDeg: 180,
    visible: true,
    visibleStartAt: startIso,
    visibleEndAt: new Date(start + 180_000).toISOString(),
    visibleDurationSec: 180,
    sunElevationAtPeakDeg: -15
  };
}

const rows: TonightRow[] = [
  {
    id: "25544",
    name: "ISS (ZARYA)",
    pass: pass("2026-04-28T19:01:00.000Z", 42),
    magnitude: { magnitude: -2.1, rangeKm: 512, phaseAngleDeg: 40 }
  },
  {
    id: "20580",
    name: "HST",
    pass: pass("2026-04-28T20:10:00.000Z", 30),
    magnitude: { magnitude: 3.8, rangeKm: 640, phaseAngleDeg: 70 }
  },
  {
    id: "99999",
    name: "UNKNOWN SAT",
    pass: pass("2026-04-28T21:00:00.000Z", 20),
    magnitude: null
  }
];

function renderPanel(overrides: Record<string, unknown> = {}) {
  const handlers = {
    onObserverLatChange: vi.fn(),
    onObserverLonChange: vi.fn(),
    onMinElevationDegChange: vi.fn(),
    onRequestLocation: vi.fn(),
    onJumpToPass: vi.fn()
  };
  const utils = render(
    <TonightPanel
      t={t}
      locale="en"
      rows={rows}
      loading={false}
      error={null}
      hasTargets
      observerLat={31.2304}
      observerLon={121.4737}
      minElevationDeg={10}
      locating={false}
      locationError={null}
      {...handlers}
      {...overrides}
    />
  );
  return { ...utils, handlers };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TonightPanel", () => {
  it("lists bright passes with magnitudes and jumps to the clicked pass", () => {
    const { handlers } = renderPanel();
    expect(screen.getByText("ISS (ZARYA)")).toBeInTheDocument();
    expect(screen.getByText("−2.1 mag")).toBeInTheDocument();
    expect(screen.getByText("+3.8 mag")).toBeInTheDocument();
    expect(screen.getByText("UNKNOWN SAT")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /ISS \(ZARYA\)/ }));
    expect(handlers.onJumpToPass).toHaveBeenCalledWith(rows[0]);
  });

  it("filters faint passes by magnitude while keeping unknown-magnitude targets", () => {
    renderPanel();
    expect(screen.getByText("HST")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Brightness"), { target: { value: "2" } });
    expect(screen.getByText("ISS (ZARYA)")).toBeInTheDocument();
    expect(screen.queryByText("HST")).not.toBeInTheDocument();
    expect(screen.getByText("UNKNOWN SAT")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Brightness"), { target: { value: "1" } });
    // −2.1 mag is brighter than the ≤1 threshold, so ISS stays.
    expect(screen.getByText("ISS (ZARYA)")).toBeInTheDocument();
    expect(screen.queryByText("HST")).not.toBeInTheDocument();
  });

  it("says so when the brightness filter hides everything", () => {
    renderPanel({
      rows: [rows[1]],
      hasTargets: true
    });
    fireEvent.change(screen.getByLabelText("Brightness"), { target: { value: "2" } });
    expect(
      screen.getByText("No visible passes match the current brightness filter")
    ).toBeInTheDocument();
  });

  it("explains when no targets are loaded or while computing", () => {
    const { rerender } = renderPanel({ hasTargets: false, rows: [] });
    expect(
      screen.getByText("Load a catalog or add watched satellites to see bright passes here.")
    ).toBeInTheDocument();

    rerender(
      <TonightPanel
        t={t}
        locale="en"
        rows={[]}
        loading
        error={null}
        hasTargets
        observerLat={31.2304}
        observerLon={121.4737}
        minElevationDeg={10}
        locating={false}
        locationError={null}
        onObserverLatChange={vi.fn()}
        onObserverLonChange={vi.fn()}
        onMinElevationDegChange={vi.fn()}
        onRequestLocation={vi.fn()}
        onJumpToPass={vi.fn()}
      />
    );
    expect(screen.getByText("Computing passes…")).toBeInTheDocument();
  });
});
