// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SatelliteExplorer from "@/components/ExplorerShell";
import {
  PassSkyPlot,
  SKY_PLOT_CENTER,
  SKY_PLOT_RADIUS,
  skyPlotPoint
} from "@/components/PassSkyPlot";
import { CATALOGS } from "@/lib/catalogs";
import { copy } from "@/lib/i18n";
import type { OmmRecord } from "@/lib/orbit";
import { azimuthToCompass, predictPasses } from "@/lib/passes";
import type { PassWindow } from "@/lib/passes";
import type { SceneStore } from "@/lib/sceneStore";

/** The explorer suite renders the real shell; the globe itself is a stub. */
vi.mock("@/components/GlobeScene", () => ({
  default: React.forwardRef<HTMLDivElement, {
    store: SceneStore; onSelect: (id: string) => void
  }>(function GlobeStub({ store, onSelect }, ref) {
    React.useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
    return <div ref={ref}>{store.getVisibleMeta().map((row) => <button key={row.id} onClick={() => onSelect(row.id)}>
      Select {row.id}
    </button>)}</div>;
  })
}));
vi.mock("@/lib/orbit", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/orbit")>(), sampleOrbitTrack: () => []
}));

/** The explorer suite replaces pass prediction with an empty list so a 48 h
 * sweep never runs behind the component test; everything else stays real. */
const passesMock = vi.hoisted(() => ({ override: null as null | (() => unknown[]) }));
vi.mock("@/lib/passes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/passes")>();
  return {
    ...actual,
    predictPasses: vi.fn((...args: Parameters<typeof actual.predictPasses>) =>
      passesMock.override
        ? (passesMock.override() as ReturnType<typeof actual.predictPasses>)
        : actual.predictPasses(...args)
    )
  };
});

/**
 * `propagate` and `sgp4` are wrapped so a test can punch a single-sample hole
 * in the arc (returning `false`, which SGP4 uses for a failed epoch) and verify
 * that pass detection does not stitch across it. Everything else delegates to
 * the real implementation. `predictPasses` calls `sgp4` directly with minutes
 * since epoch; the wrapper reconstructs the UTC instant for the override.
 */
const satelliteMock = vi.hoisted(() => ({
  override: null as null | ((at: Date) => unknown)
}));

vi.mock("satellite.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("satellite.js")>();
  const propagate = (satrec: Parameters<typeof actual.propagate>[0], at: Date) => {
    const overridden = satelliteMock.override?.(at);
    return overridden === undefined
      ? actual.propagate(satrec, at)
      : (overridden as ReturnType<typeof actual.propagate>);
  };
  const sgp4 = (satrec: Parameters<typeof actual.sgp4>[0], tsince: number) => {
    const at = new Date(
      Math.round((tsince / 1440 + satrec.jdsatepoch - 2440587.5) * 86_400_000)
    );
    const overridden = satelliteMock.override?.(at);
    return overridden === undefined
      ? actual.sgp4(satrec, tsince)
      : (overridden as ReturnType<typeof actual.sgp4>);
  };
  return {
    ...actual,
    propagate: propagate as typeof actual.propagate,
    sgp4: sgp4 as typeof actual.sgp4
  };
});

/**
 * Visibility inputs are forced per test: constructing real dates where the
 * observer sky is exactly at civil twilight and the satellite is exactly
 * sunlit would be brittle. Everything else in `orbit-elements` stays real.
 */
const visibilityMock = vi.hoisted(() => ({ sunElevationDeg: -20, shadowFactor: 1 }));

vi.mock("@/lib/orbit-elements", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/orbit-elements")>();
  return {
    ...actual,
    sunElevationDeg: () => visibilityMock.sunElevationDeg,
    shadowFactor: () => visibilityMock.shadowFactor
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
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: "U",
  NORAD_CAT_ID: 25544,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 56400,
  BSTAR: 0.00015976466,
  MEAN_MOTION_DOT: 0.00008365,
  MEAN_MOTION_DDOT: 0
};

describe("predictPasses", () => {
  it("returns ordered passes with positive duration and elevation above threshold", () => {
    const passes = predictPasses(
      iss,
      { latitudeDeg: 40.0, longitudeDeg: 116.4 },
      new Date("2026-04-28T05:00:00Z"),
      { windowHours: 48, minElevationDeg: 10, maxResults: 4 }
    );

    expect(passes.length).toBeGreaterThan(0);
    for (const pass of passes) {
      expect(pass.peakElevationDeg).toBeGreaterThanOrEqual(10);
      expect(new Date(pass.endAt).getTime()).toBeGreaterThan(new Date(pass.startAt).getTime());
      expect(pass.durationSec).toBeGreaterThan(0);
    }
    for (let i = 1; i < passes.length; i += 1) {
      expect(new Date(passes[i].startAt).getTime()).toBeGreaterThan(
        new Date(passes[i - 1].startAt).getTime()
      );
    }
  });

  it("returns no passes for an unreachable observer threshold", () => {
    const passes = predictPasses(
      iss,
      { latitudeDeg: 40.0, longitudeDeg: 116.4 },
      new Date("2026-04-28T05:00:00Z"),
      { windowHours: 24, minElevationDeg: 89.5, maxResults: 4 }
    );
    expect(passes.length).toBe(0);
  });
});

describe("predictPasses sampling", () => {
  const observer = { latitudeDeg: 40.0, longitudeDeg: 116.4 };
  const windowStart = new Date("2026-04-28T05:00:00Z");

  it("catches a short LEO pass with the adaptive default step", () => {
    const adaptive = predictPasses(iss, observer, windowStart, {
      windowHours: 48, minElevationDeg: 60, maxResults: 12
    });
    const coarse = predictPasses(iss, observer, windowStart, {
      windowHours: 48, minElevationDeg: 60, maxResults: 12, stepSeconds: 60
    });

    // A 21 s pass exists in this window; a 60 s grid steps straight over it.
    expect(adaptive.some((pass) => pass.durationSec < 55)).toBe(true);
    expect(coarse.every((pass) => pass.durationSec >= 55)).toBe(true);
  });

  it("does not stitch two passes together across a propagation hole", () => {
    const options = { windowHours: 24, minElevationDeg: 10, maxResults: 8, stepSeconds: 10 };
    const baseline = predictPasses(iss, observer, windowStart, options);
    const interrupted = baseline.find(
      (pass) =>
        Date.parse(pass.endAt) - Date.parse(pass.startAt) > 120_000 &&
        Date.parse(pass.startAt) > windowStart.getTime() + 120_000
    );
    expect(interrupted).toBeDefined();

    const startMs = windowStart.getTime();
    const midMs = (Date.parse(interrupted!.startAt) + Date.parse(interrupted!.endAt)) / 2;
    const holeMs = startMs + Math.round((midMs - startMs) / 10_000) * 10_000;
    expect(holeMs).toBeGreaterThan(Date.parse(interrupted!.startAt));
    expect(holeMs).toBeLessThan(Date.parse(interrupted!.endAt));

    satelliteMock.override = (at) => (at.getTime() === holeMs ? false : undefined);
    try {
      const passes = predictPasses(iss, observer, windowStart, options);

      expect(passes.length).toBeGreaterThan(0);
      for (const pass of passes) {
        const spansHole =
          Date.parse(pass.startAt) < holeMs && holeMs < Date.parse(pass.endAt);
        expect(spansHole).toBe(false);
      }
      // The pass that owned the hole is dropped rather than merged into its
      // neighbours or truncated into a phantom arc.
      expect(passes.some((pass) => pass.startAt === interrupted!.startAt)).toBe(false);
    } finally {
      satelliteMock.override = null;
    }
  });

  it("reports a pass that is still in progress when the window ends", () => {
    const full = predictPasses(iss, observer, windowStart, {
      windowHours: 48, minElevationDeg: 10, maxResults: 8, stepSeconds: 10
    });
    const first = full[0];
    const midMs = (Date.parse(first.startAt) + Date.parse(first.endAt)) / 2;
    const windowHours = (midMs - windowStart.getTime()) / 3_600_000;

    const truncated = predictPasses(iss, observer, windowStart, {
      windowHours, minElevationDeg: 10, maxResults: 8
    });

    const last = truncated.at(-1);
    expect(last).toBeDefined();
    expect(Math.abs(Date.parse(last!.startAt) - Date.parse(first.startAt))).toBeLessThan(1_000);
    expect(Date.parse(last!.endAt)).toBeLessThan(Date.parse(first.endAt));
    const endMs = windowStart.getTime() + windowHours * 3_600_000;
    expect(endMs - Date.parse(last!.endAt)).toBeGreaterThanOrEqual(0);
    expect(endMs - Date.parse(last!.endAt)).toBeLessThanOrEqual(20_000);
    expect(last!.peakElevationDeg).toBeGreaterThanOrEqual(10);
  });
});

describe("pass visibility", () => {
  const observer = { latitudeDeg: 40.0, longitudeDeg: 116.4 };
  const windowStart = new Date("2026-04-28T05:00:00Z");
  const options = { windowHours: 24, minElevationDeg: 10, maxResults: 3, stepSeconds: 10 };

  beforeEach(() => {
    visibilityMock.sunElevationDeg = -20;
    visibilityMock.shadowFactor = 1;
  });

  it("marks a daytime pass as not visible", () => {
    visibilityMock.sunElevationDeg = 40;
    const passes = predictPasses(iss, observer, windowStart, options);

    expect(passes.length).toBeGreaterThan(0);
    for (const pass of passes) {
      expect(pass.visible).toBe(false);
      expect(pass.visibleStartAt).toBeNull();
      expect(pass.visibleEndAt).toBeNull();
      expect(pass.visibleDurationSec).toBe(0);
      expect(pass.sunElevationAtPeakDeg).toBe(40);
      expect(pass.skyPoints!.length).toBeGreaterThan(1);
    }
  });

  it("marks a dark pass as not visible when the satellite is in Earth's shadow", () => {
    visibilityMock.sunElevationDeg = -30;
    visibilityMock.shadowFactor = 0.1;
    const passes = predictPasses(iss, observer, windowStart, options);

    expect(passes.length).toBeGreaterThan(0);
    for (const pass of passes) {
      expect(pass.visible).toBe(false);
      expect(pass.skyPoints!.every((point) => !point.visible)).toBe(true);
      expect(pass.sunElevationAtPeakDeg).toBe(-30);
    }
  });

  it("marks a twilight pass visible when the satellite is sunlit", () => {
    visibilityMock.sunElevationDeg = -12;
    visibilityMock.shadowFactor = 1;
    const passes = predictPasses(iss, observer, windowStart, options);
    const visiblePass = passes.find((pass) => pass.visible === true);

    expect(visiblePass).toBeDefined();
    const startMs = Date.parse(visiblePass!.startAt);
    const endMs = Date.parse(visiblePass!.endAt);
    const visibleStartMs = Date.parse(visiblePass!.visibleStartAt!);
    const visibleEndMs = Date.parse(visiblePass!.visibleEndAt!);

    expect(visibleStartMs).toBeGreaterThanOrEqual(startMs);
    expect(visibleEndMs).toBeLessThanOrEqual(endMs);
    expect(visibleStartMs).toBeLessThan(visibleEndMs);
    expect(visiblePass!.visibleDurationSec).toBeGreaterThan(0);
    expect(visiblePass!.sunElevationAtPeakDeg).toBe(-12);
    expect(visiblePass!.skyPoints!.some((point) => point.visible)).toBe(true);
    for (const point of visiblePass!.skyPoints!) {
      expect(point.azimuthDeg).toBeGreaterThanOrEqual(0);
      expect(point.azimuthDeg).toBeLessThan(360);
      expect(point.elevationDeg).toBeGreaterThanOrEqual(0);
      expect(point.elevationDeg).toBeLessThanOrEqual(90);
    }
  });
});

describe("azimuthToCompass", () => {
  it.each([
    [0, "N"],
    [90, "E"],
    [180, "S"],
    [270, "W"],
    [45, "NE"],
    [359, "N"]
  ])("maps %i deg to %s", (azimuth, expected) => {
    expect(azimuthToCompass(azimuth)).toBe(expected);
  });
});

const CX = SKY_PLOT_CENTER;
const CY = SKY_PLOT_CENTER;
const R = SKY_PLOT_RADIUS;

function passWith(skyPoints: PassWindow["skyPoints"]): PassWindow {
  return {
    startAt: "2026-10-05T18:00:00.000Z",
    peakAt: "2026-10-05T18:02:00.000Z",
    endAt: "2026-10-05T18:04:00.000Z",
    durationSec: 240,
    peakElevationDeg: 90,
    startAzimuthDeg: 0,
    endAzimuthDeg: 180,
    peakAzimuthDeg: 45,
    visible: true,
    visibleStartAt: "2026-10-05T18:00:00.000Z",
    visibleEndAt: "2026-10-05T18:04:00.000Z",
    visibleDurationSec: 240,
    sunElevationAtPeakDeg: -20,
    skyPoints
  };
}

function samplePosition(element: Element) {
  return {
    x: Number(element.getAttribute("cx")),
    y: Number(element.getAttribute("cy"))
  };
}

describe("skyPlotPoint", () => {
  it("puts azimuth 0/90/180/270 at elevation 0 on the top/right/bottom/left rim", () => {
    const top = skyPlotPoint(0, 0);
    expect(top.x).toBeCloseTo(CX, 6);
    expect(top.y).toBeCloseTo(CY - R, 6);

    const right = skyPlotPoint(90, 0);
    expect(right.x).toBeCloseTo(CX + R, 6);
    expect(right.y).toBeCloseTo(CY, 6);

    const bottom = skyPlotPoint(180, 0);
    expect(bottom.x).toBeCloseTo(CX, 6);
    expect(bottom.y).toBeCloseTo(CY + R, 6);

    const left = skyPlotPoint(270, 0);
    expect(left.x).toBeCloseTo(CX - R, 6);
    expect(left.y).toBeCloseTo(CY, 6);
  });

  it("puts the zenith at the centre and clamps elevations outside 0–90°", () => {
    expect(skyPlotPoint(135, 90)).toEqual({ x: CX, y: CY });
    const belowHorizon = skyPlotPoint(0, -5);
    expect(belowHorizon.y).toBeCloseTo(CY - R, 6);
  });
});

describe("PassSkyPlot", () => {
  afterEach(cleanup);

  it("renders each sky sample at its polar coordinate", () => {
    const { container } = render(
      <PassSkyPlot
        pass={passWith([
          { azimuthDeg: 0, elevationDeg: 0, visible: true },
          { azimuthDeg: 90, elevationDeg: 0, visible: false },
          { azimuthDeg: 180, elevationDeg: 0, visible: false },
          { azimuthDeg: 270, elevationDeg: 0, visible: true },
          { azimuthDeg: 45, elevationDeg: 90, visible: true }
        ])}
        t={copy.en}
      />
    );

    const samples = container.querySelectorAll("[data-sky-sample]");
    expect(samples).toHaveLength(5);

    const [top, right, bottom, left, zenith] = Array.from(samples).map(samplePosition);
    expect(top.x).toBeCloseTo(CX, 6);
    expect(top.y).toBeCloseTo(CY - R, 6);
    expect(right.x).toBeCloseTo(CX + R, 6);
    expect(right.y).toBeCloseTo(CY, 6);
    expect(bottom.x).toBeCloseTo(CX, 6);
    expect(bottom.y).toBeCloseTo(CY + R, 6);
    expect(left.x).toBeCloseTo(CX - R, 6);
    expect(left.y).toBeCloseTo(CY, 6);
    expect(zenith.x).toBeCloseTo(CX, 6);
    expect(zenith.y).toBeCloseTo(CY, 6);
  });

  it("renders rise, peak and set markers plus the visible badge", () => {
    const { container } = render(
      <PassSkyPlot
        pass={passWith([
          { azimuthDeg: 0, elevationDeg: 5, visible: true },
          { azimuthDeg: 45, elevationDeg: 20, visible: true },
          { azimuthDeg: 90, elevationDeg: 45, visible: false },
          { azimuthDeg: 135, elevationDeg: 30, visible: false },
          { azimuthDeg: 180, elevationDeg: 10, visible: true }
        ])}
        t={copy.en}
      />
    );

    expect(container.querySelector('[data-sky-marker="rise"]')).not.toBeNull();
    expect(container.querySelector('[data-sky-marker="peak"]')).not.toBeNull();
    expect(container.querySelector('[data-sky-marker="set"]')).not.toBeNull();
    expect(container.textContent).toContain(copy.en.visiblePass);
    expect(container.textContent).toContain(copy.en.visibleWindow);
    // Two visibility runs, so two coloured polylines.
    expect(container.querySelectorAll("polyline.sky-plot-path")).toHaveLength(2);
  });

  it("renders nothing without sky samples", () => {
    const { container } = render(<PassSkyPlot pass={passWith([])} t={copy.en} />);
    expect(container.querySelector("svg")).toBeNull();
  });
});

const records: OmmRecord[] = [25544, 25545].map((id) => ({
  OBJECT_NAME: `TEST ${id}`, NORAD_CAT_ID: id, EPOCH: "2026-10-05T00:00:00Z",
  MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007, INCLINATION: 51.6,
  RA_OF_ASC_NODE: 187.5, ARG_OF_PERICENTER: 359.4, MEAN_ANOMALY: 0.6
}));

class MockWorker {
  static instances: MockWorker[] = [];
  messages: Array<Record<string, unknown>> = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor() { MockWorker.instances.push(this); }
  postMessage(message: Record<string, unknown>) { this.messages.push(message); }
  terminate() {}
}

async function mountExplorer(select = true) {
  await act(async () => { render(<SatelliteExplorer />); });
  if (!select) return;
  const worker = MockWorker.instances[0];
  const tick = worker.messages.filter((message) => message.type === "propagate").at(-1)!;
  act(() => worker.onmessage?.({ data: {
    type: "propagated", requestId: tick.requestId, version: tick.version, atMs: tick.atMs,
    scene: new Float32Array([1.1, 0, 0, 0, 1.1, 0]), ecf: new Float32Array(6),
    geo: new Float32Array([0, 0, 420, 0, 0, 430]), speed: new Float32Array([7.6, 7.6]),
    flags: new Uint8Array([1, 1])
  } } as MessageEvent));
}


function ensureDrawer(name: string) {
  const button = screen.getByRole("button", { name });
  if (button.getAttribute("aria-pressed") !== "true") fireEvent.click(button);
}

describe("pass prediction visibility", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-05T12:00:01Z"));
    vi.mocked(predictPasses).mockClear();
    passesMock.override = () => [];
    MockWorker.instances = [];
    window.localStorage.clear();
    window.localStorage.setItem("orbital-field:locale", JSON.stringify("en"));
    vi.stubGlobal("Worker", MockWorker);
    vi.stubGlobal("requestIdleCallback", vi.fn());
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const payload = url === "/api/catalogs"
        ? { catalogs: CATALOGS.map((group) => ({ ...group, cachedCount: 2, stale: false })) }
        : { group: CATALOGS.find((group) => group.id === new URL(url, "http://localhost").searchParams.get("group")),
            records, stale: false };
      return new Response(JSON.stringify(payload), { status: 200 });
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    passesMock.override = null;
  });

  it("does not predict without a selected object", async () => {
    await mountExplorer(false);
    ensureDrawer("Orbit analysis");
    fireEvent.click(screen.getByRole("button", { name: "Passes" }));
    expect(predictPasses).not.toHaveBeenCalled();
  });

  it("only predicts while the analysis page is open and refreshes current inputs when reopened", async () => {
    await mountExplorer();
    ensureDrawer("Orbit analysis");
    // The default tab is rendezvous, even though a primary satellite is selected.
    expect(predictPasses).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Passes" }));
    expect(predictPasses).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(1000));
    expect(predictPasses).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Lat"), { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText("Lon"), { target: { value: "120" } });
    fireEvent.change(screen.getByLabelText("Min elevation"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Select 25545" }));
    expect(predictPasses).toHaveBeenCalledTimes(5);
    expect(predictPasses).toHaveBeenLastCalledWith(records[1],
      { latitudeDeg: 45, longitudeDeg: 120 }, new Date("2026-10-05T12:00:00Z"),
      { windowHours: 48, minElevationDeg: 20, maxResults: 6 });

    // Closing the page must stop the sweep; accelerated playback cannot keep
    // running 48 h predictions behind a hidden drawer.
    fireEvent.click(screen.getByRole("button", { name: "Orbit analysis" }));
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(window, { key: "+" });
    act(() => vi.advanceTimersByTime(2000));
    expect(predictPasses).toHaveBeenCalledTimes(5);
    fireEvent.click(screen.getByRole("button", { name: "Orbit analysis" }));
    expect(predictPasses).toHaveBeenCalledTimes(6);
    expect(vi.mocked(predictPasses).mock.calls.at(-1)![2]).toEqual(new Date("2026-10-05T12:20:00Z"));

    fireEvent.click(screen.getByRole("button", { name: "Rendezvous" }));
    act(() => vi.advanceTimersByTime(1000));
    expect(predictPasses).toHaveBeenCalledTimes(6);
    fireEvent.click(screen.getByRole("button", { name: "Select 25544" }));
    expect(predictPasses).toHaveBeenCalledTimes(6);
    fireEvent.click(screen.getByRole("button", { name: "Passes" }));
    expect(predictPasses).toHaveBeenCalledTimes(7);
    expect(predictPasses).toHaveBeenLastCalledWith(records[0],
      { latitudeDeg: 45, longitudeDeg: 120 }, new Date("2026-10-05T12:30:00Z"),
      { windowHours: 48, minElevationDeg: 20, maxResults: 6 });
    act(() => vi.advanceTimersByTime(1000));
    expect(predictPasses).toHaveBeenCalledTimes(8);
    expect(vi.mocked(predictPasses).mock.calls.at(-1)![2]).toEqual(new Date("2026-10-05T12:40:00Z"));
  });
});
