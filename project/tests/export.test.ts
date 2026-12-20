import { describe, expect, it } from "vitest";

import {
  buildCatalogCsv,
  buildPassesCsv,
  buildRendezvousCsv,
  csvCell,
  safeFilename
} from "@/lib/export";
import type { RecordMeta } from "@/lib/explorer-types";
import type { PropagatedObject, RendezvousScanHit } from "@/lib/orbit";
import type { PassWindow } from "@/lib/passes";

const object: PropagatedObject = {
  id: "25544",
  name: "ISS (ZARYA)",
  objectId: "1998-067A",
  noradId: "25544",
  epoch: "2026-04-28T04:47:58.000Z",
  latitude: 12.34567,
  longitude: -45.6789,
  altitudeKm: 420.123,
  speedKmS: 7.6601,
  positionKm: { x: 0, y: 0, z: 0 },
  scene: { x: 0, y: 0, z: 0 },
  error: null,
  objectType: "payload",
  groupId: "stations",
  inShadow: false
};

const meta: RecordMeta = {
  id: "25544",
  name: "ISS (ZARYA)",
  objectId: "1998-067A",
  noradId: "25544",
  epoch: object.epoch,
  objectType: "payload",
  groupId: "stations",
  regime: "LEO",
  inclinationDeg: 51.632,
  isSso: false,
  launchYear: 1998
};

describe("CSV cells", () => {
  it("quotes separators, quotes and newlines", () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
  });

  it("neutralizes spreadsheet formulas in text cells only", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+cmd")).toBe("'+cmd");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell(-5)).toBe("-5");
  });

  it("renders missing and non-finite numbers as empty cells", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(true)).toBe("true");
  });
});

describe("catalog CSV", () => {
  it("writes a header plus one row per visible object", () => {
    const csv = buildCatalogCsv(
      [{ object, meta }],
      { groupLabel: (id) => (id === "stations" ? "Stations" : id) }
    );
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "name,norad_id,object_id,class,group,regime,inclination_deg,launch_year,altitude_km,latitude_deg,longitude_deg,speed_km_s,sunlit,epoch"
    );
    expect(lines[1]).toBe(
      `ISS (ZARYA),25544,1998-067A,payload,Stations,LEO,51.632,1998,420.1,12.3457,-45.6789,7.66,true,${object.epoch}`
    );
  });

  it("falls back to the group id and leaves unknown metadata blank", () => {
    const csv = buildCatalogCsv([{ object, meta: null }]);
    const row = csv.trim().split("\r\n")[1];
    expect(row).toContain(",payload,stations,,,,");
  });
});

describe("pass CSV", () => {
  const pass: PassWindow = {
    startAt: "2026-10-05T12:00:00.000Z",
    peakAt: "2026-10-05T12:05:00.000Z",
    endAt: "2026-10-05T12:10:00.000Z",
    durationSec: 600,
    peakElevationDeg: 33.333,
    startAzimuthDeg: 10,
    endAzimuthDeg: 190,
    peakAzimuthDeg: 100,
    visible: true,
    visibleStartAt: "2026-10-05T12:01:00.000Z",
    visibleEndAt: "2026-10-05T12:09:00.000Z"
  };

  it("writes the pass window and visibility columns", () => {
    const lines = buildPassesCsv([pass]).trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "start_utc,peak_utc,end_utc,duration_sec,peak_elevation_deg,start_azimuth_deg,end_azimuth_deg,peak_azimuth_deg,visible,visible_start_utc,visible_end_utc"
    );
    expect(lines[1]).toBe(
      "2026-10-05T12:00:00.000Z,2026-10-05T12:05:00.000Z,2026-10-05T12:10:00.000Z,600,33.33,10,190,100,true,2026-10-05T12:01:00.000Z,2026-10-05T12:09:00.000Z"
    );
  });

  it("leaves invisible-pass windows empty", () => {
    const row = buildPassesCsv([{ ...pass, visible: false, visibleStartAt: null, visibleEndAt: null }])
      .trim()
      .split("\r\n")[1];
    expect(row.endsWith(",false,,")).toBe(true);
  });
});

describe("safeFilename", () => {
  it("keeps object names filesystem-friendly", () => {
    expect(safeFilename("ISS (ZARYA)")).toBe("ISS_ZARYA");
    expect(safeFilename("风云一号 C 碎片")).toBe("风云一号_C_碎片");
  });
});

describe("conjunction CSV", () => {
  const hit: RendezvousScanHit = {
    noradId: "25545",
    name: "COSMOS TEST",
    groupId: "active",
    objectType: "debris",
    closestAt: "2026-10-05T12:34:56.000Z",
    missDistanceKm: 3.214,
    relativeSpeedKmS: 0.4215,
    currentDistanceKm: 120.44,
    closestLatitudeDeg: 10.12345,
    closestLongitudeDeg: 20.54321,
    closestAltitudeKm: 634.2
  };

  it("includes type, miss distance, speed and sub-point", () => {
    const lines = buildRendezvousCsv([hit]).trim().split("\r\n");
    expect(lines[0]).toBe(
      "name,norad_id,class,closest_at_utc,miss_distance_km,relative_speed_km_s,current_distance_km,closest_latitude_deg,closest_longitude_deg,closest_altitude_km"
    );
    expect(lines[1]).toBe(
      "COSMOS TEST,25545,debris,2026-10-05T12:34:56.000Z,3.214,0.421,120.4,10.1235,20.5432,634.2"
    );
  });

  it("leaves unknown optional fields blank", () => {
    const row = buildRendezvousCsv([
      {
        ...hit,
        objectType: undefined,
        currentDistanceKm: null,
        closestLatitudeDeg: null,
        closestLongitudeDeg: null,
        closestAltitudeKm: null
      }
    ])
      .trim()
      .split("\r\n")[1];
    expect(row).toBe("COSMOS TEST,25545,,2026-10-05T12:34:56.000Z,3.214,0.421,,,,");
  });
});
