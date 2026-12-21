// @vitest-environment node
import { geodeticToEcf } from "satellite.js";
import { describe, expect, it } from "vitest";

import {
  SPEED_OF_LIGHT_KM_S,
  buildSkyObjects,
  dopplerShiftHz,
  dopplerShiftedHz,
  formatDopplerShift,
  lookAnglesAt,
  rangeRateKmS,
  type SkySourceObject
} from "@/lib/observer";
import { sunElevationDeg } from "@/lib/orbit-elements";
import { lookAnglesFromEcf, skyPhaseForSunElevation } from "@/lib/passes";
import type { OmmRecord } from "@/lib/orbit-types";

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

const observer = { latitudeDeg: 40.0, longitudeDeg: 116.4 };
const at = new Date("2026-04-28T05:00:00Z");

describe("lookAnglesAt", () => {
  it("returns finite observer-relative geometry consistent with the visibility rule", () => {
    const look = lookAnglesAt(iss, observer, at);
    expect(look).not.toBeNull();
    expect(look!.azimuthDeg).toBeGreaterThanOrEqual(0);
    expect(look!.azimuthDeg).toBeLessThan(360);
    expect(look!.elevationDeg).toBeGreaterThanOrEqual(-90);
    expect(look!.elevationDeg).toBeLessThanOrEqual(90);
    expect(look!.rangeKm).toBeGreaterThan(100);
    expect(look!.rangeKm).toBeLessThan(15_000);
    expect(Math.abs(look!.rangeRateKmS)).toBeLessThan(8);
    expect(look!.aboveHorizon).toBe(look!.elevationDeg > 0);
    expect(look!.sunElevationDeg).toBeCloseTo(sunElevationDeg(observer, at), 6);
    expect(look!.visibleNow).toBe(
      look!.aboveHorizon && look!.sunlit && look!.sunElevationDeg < -6
    );
  });

  it("returns null for an unpropagatable record instead of throwing", () => {
    const broken = { ...iss, EPOCH: "not-a-date" };
    expect(lookAnglesAt(broken, observer, at)).toBeNull();
  });
});

describe("Doppler helpers", () => {
  it("shifts higher when approaching and lower when receding", () => {
    const frequency = 145.8e6;
    // Approaching: range rate is negative, so the received frequency rises.
    const approaching = dopplerShiftHz(frequency, -5);
    const receding = dopplerShiftHz(frequency, 5);
    expect(approaching).toBeGreaterThan(0);
    expect(receding).toBeLessThan(0);
    expect(approaching).toBeCloseTo(-receding, 6);
    expect(approaching).toBeCloseTo((frequency * 5) / SPEED_OF_LIGHT_KM_S, 3);
    expect(dopplerShiftedHz(frequency, -5)).toBeCloseTo(frequency + approaching, 3);
    expect(dopplerShiftHz(0, -5)).toBe(0);
    expect(dopplerShiftHz(frequency, Number.NaN)).toBe(0);
  });

  it("formats shifts in Hz below 1 kHz and kHz above", () => {
    expect(formatDopplerShift(0)).toBe("0 Hz");
    expect(formatDopplerShift(423.4)).toBe("+423 Hz");
    expect(formatDopplerShift(-2427)).toBe("−2.43 kHz");
    expect(formatDopplerShift(Number.NaN)).toBe("-");
  });
});

describe("buildSkyObjects", () => {
  // Equator/prime-meridian observer; geodeticToEcf gives (R, 0, 0).
  const site = { latitudeDeg: 0, longitudeDeg: 0 };
  const observerEcf = geodeticToEcf({ latitude: 0, longitude: 0, height: 0 });
  const overhead = { x: observerEcf.x + 1000, y: 100, z: 0 };
  const below = { x: -observerEcf.x, y: 100, z: 0 };

  function source(overrides: Partial<SkySourceObject>): SkySourceObject {
    return {
      id: "1",
      name: "TEST SAT",
      noradId: "1",
      objectType: "payload",
      groupId: "active",
      positionKm: overhead,
      sceneVel: { x: 0, y: 0, z: 0 },
      light: 1,
      ...overrides
    };
  }

  it("keeps objects above the horizon, sorts by elevation and drops the rest", () => {
    const low = { x: observerEcf.x, y: 3000, z: 0 };
    const items = buildSkyObjects(
      [
        source({ id: "overhead", name: "HIGH" }),
        source({ id: "low", name: "LOW", positionKm: low }),
        source({ id: "below", name: "BELOW", positionKm: below })
      ],
      site,
      { darkSky: true }
    );

    expect(items.map((item) => item.id)).toEqual(["overhead", "low"]);
    expect(items[0].elevationDeg).toBeGreaterThan(80);
    expect(items[0].aboveHorizon).toBe(true);
    expect(items[0].elevationDeg).toBeGreaterThan(items[1].elevationDeg);
  });

  it("applies the min-elevation filter", () => {
    const low = { x: observerEcf.x, y: 3000, z: 0 };
    const items = buildSkyObjects(
      [source({ id: "overhead" }), source({ id: "low", positionKm: low })],
      site,
      { darkSky: true, minElevationDeg: 30 }
    );
    expect(items.map((item) => item.id)).toEqual(["overhead"]);
  });

  it("requires both sunlight and a dark sky for the visible flag", () => {
    const lit = buildSkyObjects([source({ light: 1 })], site, { darkSky: true })[0];
    const litDay = buildSkyObjects([source({ light: 1 })], site, { darkSky: false })[0];
    const shadow = buildSkyObjects([source({ light: 0 })], site, { darkSky: true })[0];
    expect(lit.visible).toBe(true);
    expect(litDay.visible).toBe(false);
    expect(shadow.sunlit).toBe(false);
    expect(shadow.visible).toBe(false);
  });

  it("derives range rate from the scene-basis velocity", () => {
    // Scene basis: (vx, vz, -vy) in Earth radii/s, so an ECF velocity of
    // (0, -7.66, 0) km/s — approaching — becomes sceneVel.z = +7.66 / R.
    const R = 6378.137;
    const items = buildSkyObjects(
      [source({ sceneVel: { x: 0, y: 0, z: 7.66 / R } })],
      site,
      { darkSky: true }
    );
    const expected = rangeRateKmS(site, overhead, { x: 0, y: -7.66, z: 0 });
    expect(items[0].rangeRateKmS).toBeCloseTo(expected, 6);
    expect(items[0].rangeRateKmS).toBeLessThan(0);
    expect(dopplerShiftHz(145.8e6, items[0].rangeRateKmS)).toBeGreaterThan(0);
  });
});

describe("lookAnglesFromEcf", () => {
  it("reports an object directly overhead at the zenith", () => {
    const look = lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      { x: 6378.137 + 420, y: 0, z: 0 }
    )!;
    expect(look).not.toBeNull();
    expect(look.elevationDeg).toBeCloseTo(90, 3);
    expect(look.rangeKm).toBeCloseTo(420, 3);
  });

  it("reports an object on the far side below the horizon", () => {
    const look = lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      { x: -(6378.137 + 420), y: 0, z: 0 }
    )!;
    expect(look).not.toBeNull();
    expect(look.elevationDeg).toBeLessThan(-60);
    expect(look.rangeKm).toBeGreaterThan(13_000);
  });

  it("maps azimuth around the compass and rejects non-finite positions", () => {
    const slant = 1_000;
    const east = lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      {
        x: 6378.137 + slant * Math.SQRT1_2,
        y: slant * Math.SQRT1_2,
        z: 0
      }
    )!;
    expect(east.azimuthDeg).toBeCloseTo(90, 0);
    expect(east.elevationDeg).toBeCloseTo(45, 0);
    expect(east.rangeKm).toBeCloseTo(slant, 0);
    expect(lookAnglesFromEcf(
      { latitudeDeg: 0, longitudeDeg: 0 },
      { x: Number.NaN, y: 0, z: 0 }
    )).toBeNull();
  });
});

describe("skyPhaseForSunElevation", () => {
  it.each([
    [10, "day"],
    [0.1, "day"],
    [0, "civil"],
    [-3, "civil"],
    [-6, "nautical"],
    [-9, "nautical"],
    [-12, "astronomical"],
    [-15, "astronomical"],
    [-18, "night"],
    [-40, "night"]
  ])("classifies %s° as %s", (elevation, phase) => {
    expect(skyPhaseForSunElevation(elevation)).toBe(phase);
  });

  it("falls back to day for non-finite input", () => {
    expect(skyPhaseForSunElevation(Number.NaN)).toBe("day");
  });
});
