// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SelectedPanel } from "@/components/ExplorerAnalysis";
import { WatchlistPanel } from "@/components/ExplorerPanels";
import { PlaceSelect } from "@/components/ObserverFields";
import { skyPlotPoint } from "@/components/PassSkyPlot";
import { SkyDome } from "@/components/SkyView";
import { copy } from "@/lib/i18n";
import type { PropagatedObject } from "@/lib/orbit";
import type { ObserverObjectLook, SkyObject } from "@/lib/observer";
import type { PassPlanItem } from "@/lib/passPlan";
import type { PassWindow } from "@/lib/passes";

const t = copy.en;

const satellite: PropagatedObject = {
  id: "25544",
  name: "ISS (ZARYA)",
  objectId: "1998-067A",
  noradId: "25544",
  epoch: "2026-04-28T04:47:58.358400Z",
  latitude: 0,
  longitude: 0,
  altitudeKm: 420,
  speedKmS: 7.66,
  positionKm: { x: 6800, y: 0, z: 0 },
  scene: { x: 1, y: 0, z: 0 },
  sceneVel: { x: 0, y: 0, z: 0 },
  prevScene: { x: 1, y: 0, z: 0 },
  prevSceneVel: { x: 0, y: 0, z: 0 },
  error: null,
  objectType: "payload",
  groupId: "stations",
  inShadow: false,
  light: 1
};

const pass: PassWindow = {
  startAt: "2026-04-28T19:01:00.000Z",
  peakAt: "2026-04-28T19:03:00.000Z",
  endAt: "2026-04-28T19:05:00.000Z",
  durationSec: 240,
  peakElevationDeg: 42,
  startAzimuthDeg: 225,
  endAzimuthDeg: 45,
  peakAzimuthDeg: 180,
  visible: true,
  visibleStartAt: "2026-04-28T19:01:30.000Z",
  visibleEndAt: "2026-04-28T19:04:30.000Z",
  visibleDurationSec: 180,
  sunElevationAtPeakDeg: -15
};

const planned: PassPlanItem = { id: "25544", name: "ISS (ZARYA)", pass };

function skyObject(overrides: Partial<SkyObject>): SkyObject {
  return {
    id: "1",
    name: "OBJ",
    noradId: "1",
    objectType: "payload",
    groupId: "active",
    azimuthDeg: 90,
    elevationDeg: 45,
    rangeKm: 600,
    rangeRateKmS: -1.2,
    aboveHorizon: true,
    sunlit: true,
    visible: true,
    ...overrides
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SkyDome", () => {
  it("groups dots into colour paths and resolves clicks and hover to the nearest object", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <SkyDome
        t={t}
        selectedId="a"
        onSelect={onSelect}
        objects={[
          skyObject({ id: "a", name: "ALPHA", azimuthDeg: 10, elevationDeg: 80 }),
          skyObject({ id: "b", name: "BETA", azimuthDeg: 200, elevationDeg: 20, visible: false })
        ]}
      />
    );

    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("data-sky-count")).toBe("2");
    const visiblePath = container.querySelector('[data-sky-group="visible"]')!;
    const sunlitPath = container.querySelector('[data-sky-group="sunlit"]')!;
    expect((visiblePath.getAttribute("d") ?? "").match(/M/g)).toHaveLength(1);
    expect((sunlitPath.getAttribute("d") ?? "").match(/M/g)).toHaveLength(1);
    expect(container.querySelector('[data-sky-selected="a"]')).not.toBeNull();

    const rect = {
      left: 0,
      top: 0,
      width: 220,
      height: 220,
      right: 220,
      bottom: 220,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect;
    svg.getBoundingClientRect = () => rect;
    const point = skyPlotPoint(200, 20);

    fireEvent.mouseMove(svg, { clientX: point.x, clientY: point.y });
    expect(screen.getByText(/BETA · 20° SSW/)).toBeInTheDocument();

    fireEvent.click(svg, { clientX: point.x, clientY: point.y });
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  it("draws Sun and Moon markers only when they are above the horizon", () => {
    const { container, rerender } = render(
      <SkyDome
        t={t}
        objects={[]}
        sun={{ azimuthDeg: 180, elevationDeg: 40 }}
        moon={{ azimuthDeg: 90, elevationDeg: 20, illumination: 0.5, waxing: true, distanceKm: 384000 }}
      />
    );
    expect(container.querySelector("[data-sky-sun]")).not.toBeNull();
    const moonMarker = container.querySelector("[data-sky-moon]");
    expect(moonMarker).not.toBeNull();
    expect(moonMarker?.querySelector("title")?.textContent).toContain("Moon · 50%");
    expect(container.querySelector("[data-sky-sun] title")?.textContent).toContain("Sun · 40°");

    rerender(
      <SkyDome
        t={t}
        objects={[]}
        sun={{ azimuthDeg: 0, elevationDeg: -20 }}
        moon={{ azimuthDeg: 0, elevationDeg: -5, illumination: 0.9, waxing: false, distanceKm: 384000 }}
      />
    );
    expect(container.querySelector("[data-sky-sun]")).toBeNull();
    expect(container.querySelector("[data-sky-moon]")).toBeNull();
  });

  it("renders the empty dome without dots", () => {
    const { container } = render(<SkyDome t={t} objects={[]} />);
    expect(container.querySelector("svg")?.getAttribute("data-sky-count")).toBe("0");
    expect(container.querySelectorAll("[data-sky-group]")).toHaveLength(3);
    expect(container.querySelector('[data-sky-group="visible"]')?.getAttribute("d")).toBe("");
    expect(screen.getByRole("img", { name: "Sky now" })).toBeInTheDocument();
  });
});

describe("WatchlistPanel pass planner", () => {
  function renderWatchlist(overrides: Record<string, unknown> = {}) {
    const handlers = {
      onSelect: vi.fn(),
      onToggleWatchlist: vi.fn(),
      onToggleAlerts: vi.fn(),
      onLeadMinutesChange: vi.fn(),
      onJumpToPass: vi.fn(),
      onExportPassesIcs: vi.fn()
    };
    const utils = render(
      <WatchlistPanel
        t={t}
        watchlist={["25544"]}
        watchlistObjects={[satellite]}
        selectedId={null}
        upcomingPasses={[planned]}
        alertRule={{ enabled: false, leadMinutes: 10 }}
        notificationPermission="default"
        {...handlers}
        {...overrides}
      />
    );
    return { ...utils, handlers };
  }

  it("lists upcoming visible passes and wires the row actions", () => {
    const { container, handlers } = renderWatchlist();
    expect(screen.getByText("Upcoming visible passes (24 h)")).toBeInTheDocument();
    const alerts = container.querySelector(".watchlist-alerts")!;
    expect(alerts.textContent).toContain("ISS (ZARYA)");
    expect(alerts.textContent).toContain("42°");

    fireEvent.click(alerts.querySelector(".pass-row-head")!);
    expect(handlers.onJumpToPass).toHaveBeenCalledWith(planned);

    fireEvent.click(screen.getByRole("button", { name: "Export calendar (ICS)" }));
    expect(handlers.onExportPassesIcs).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("checkbox"));
    expect(handlers.onToggleAlerts).toHaveBeenCalledTimes(1);
  });

  it("shows the permission state and lead-time picker when alerts are on", () => {
    const { handlers } = renderWatchlist({
      alertRule: { enabled: true, leadMinutes: 15 },
      notificationPermission: "denied"
    });
    expect(
      screen.getByText("Browser notifications were denied — in-page alerts still work.")
    ).toBeInTheDocument();
    const select = screen.getByDisplayValue("15 m");
    fireEvent.change(select, { target: { value: "30" } });
    expect(handlers.onLeadMinutesChange).toHaveBeenCalledWith(30);
  });

  it("lets the user set the alert observer location by preset, coordinates or geolocation", () => {
    const onLat = vi.fn();
    const onLon = vi.fn();
    const onLocate = vi.fn();
    render(
      <WatchlistPanel
        t={t}
        locale="en"
        watchlist={["25544"]}
        watchlistObjects={[satellite]}
        selectedId={null}
        onSelect={vi.fn()}
        onToggleWatchlist={vi.fn()}
        upcomingPasses={[]}
        alertRule={{ enabled: false, leadMinutes: 10 }}
        onToggleAlerts={vi.fn()}
        observer={{
          observerLat: 40,
          observerLon: 116.4,
          updateObserverLat: onLat,
          updateObserverLon: onLon,
          locating: false,
          locationError: null,
          requestLocation: onLocate
        }}
      />
    );

    expect(screen.getByText("Alert location")).toBeInTheDocument();
    expect(screen.getByText(/40\.0000°, 116\.4000°/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Observer place"), {
      target: { value: "shanghai" }
    });
    expect(onLat).toHaveBeenCalledWith(31.2304);
    expect(onLon).toHaveBeenCalledWith(121.4737);

    fireEvent.change(screen.getByLabelText("Lat"), { target: { value: "51.5" } });
    expect(onLat).toHaveBeenCalledWith(51.5);

    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    expect(onLocate).toHaveBeenCalledTimes(1);
  });

  it("reports loading and empty states", () => {
    const { rerender } = renderWatchlist({ upcomingLoading: true, upcomingPasses: [] });
    expect(screen.getByText("Computing passes…")).toBeInTheDocument();
    rerender(
      <WatchlistPanel
        t={t}
        watchlist={["25544"]}
        watchlistObjects={[satellite]}
        selectedId={null}
        onSelect={vi.fn()}
        onToggleWatchlist={vi.fn()}
        upcomingPasses={[]}
        alertRule={{ enabled: false, leadMinutes: 10 }}
        onToggleAlerts={vi.fn()}
      />
    );
    expect(screen.getByText("No visible passes in the next 24 hours")).toBeInTheDocument();
  });
});

describe("SelectedPanel observer + radio rows", () => {
  const lookAngle = { azimuthDeg: 123.4, elevationDeg: 30, rangeKm: 500 };
  const observerLook: ObserverObjectLook = {
    ...lookAngle,
    rangeRateKmS: -5,
    aboveHorizon: true,
    sunlit: true,
    sunElevationDeg: -20,
    visibleNow: true
  };

  const baseProps = {
    t,
    selectedObject: satellite,
    keplerian: null,
    sceneTime: new Date("2026-04-28T19:00:00Z"),
    watchlist: [],
    propagatedCount: 1,
    onToggleWatchlist: vi.fn(),
    onExportOmm: vi.fn(),
    onFocusSelected: vi.fn(),
    lookAngles: lookAngle,
    observerLook
  };

  it("shows range rate and Doppler shift for the entered frequency", () => {
    const onFrequencyChange = vi.fn();
    render(
      <SelectedPanel
        {...baseProps}
        frequencyMhz="145.800"
        onFrequencyChange={onFrequencyChange}
      />
    );
    expect(screen.getByText("−5.00 km/s")).toBeInTheDocument();
    expect(screen.getByText("+2.43 kHz")).toBeInTheDocument();
    expect(screen.getByText("145.8024 MHz")).toBeInTheDocument();
    expect(screen.getByText("Visible now")).toBeInTheDocument();

    const input = screen.getByLabelText("Radio frequency");
    fireEvent.change(input, { target: { value: "437.8" } });
    expect(onFrequencyChange).toHaveBeenCalledWith("437.8");
  });

  it("prompts for a frequency when none is entered", () => {
    render(<SelectedPanel {...baseProps} frequencyMhz="" onFrequencyChange={vi.fn()} />);
    expect(screen.getByText(/Enter a downlink frequency/)).toBeInTheDocument();
    expect(screen.queryByText(/kHz/)).not.toBeInTheDocument();
  });

  it("offers a same-launch search for objects with a launch designator", () => {
    const onFindLaunch = vi.fn();
    render(
      <SelectedPanel
        {...baseProps}
        frequencyMhz=""
        onFrequencyChange={vi.fn()}
        onFindLaunch={onFindLaunch}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Same launch 1998-067" }));
    expect(onFindLaunch).toHaveBeenCalledWith("1998-067");
  });
});

describe("PlaceSelect", () => {
  it("sets the observer coordinates from a preset and reflects unknown ones as custom", () => {
    const onLat = vi.fn();
    const onLon = vi.fn();
    const { rerender } = render(
      <PlaceSelect
        t={t}
        locale="en"
        observerLat={40}
        observerLon={116.4}
        onObserverLatChange={onLat}
        onObserverLonChange={onLon}
      />
    );
    const select = screen.getByLabelText("Observer place") as HTMLSelectElement;
    expect(select.value).toBe("");
    fireEvent.change(select, { target: { value: "shanghai" } });
    expect(onLat).toHaveBeenCalledWith(31.2304);
    expect(onLon).toHaveBeenCalledWith(121.4737);

    rerender(
      <PlaceSelect
        t={t}
        locale="en"
        observerLat={31.2304}
        observerLon={121.4737}
        onObserverLatChange={onLat}
        onObserverLonChange={onLon}
      />
    );
    expect((screen.getByLabelText("Observer place") as HTMLSelectElement).value).toBe("shanghai");
  });
});
