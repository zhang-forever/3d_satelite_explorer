/**
 * Client-side CSV export for the visible catalog and predicted passes.
 *
 * Pure builders return RFC 4180 text so tests can assert the payload without a
 * DOM; `downloadCsv` is the only browser-facing wrapper. Cells that start with
 * a spreadsheet formula character are prefixed with `'` (CSV injection guard),
 * and a UTF-8 BOM keeps non-ASCII object names readable in Excel.
 */
import type { RecordMeta } from "@/lib/explorer-types";
import type { PropagatedObject, RendezvousScanHit } from "@/lib/orbit";
import type { PassWindow } from "@/lib/passes";

export type CsvValue = string | number | boolean | null | undefined;

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  // Neutralize spreadsheet formulas without mangling ordinary names.
  const text = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: CsvValue[][]): string {
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export type CatalogExportRow = {
  object: PropagatedObject;
  meta?: RecordMeta | null;
};

export type CatalogCsvOptions = {
  /** Human-readable group name; falls back to the group id. */
  groupLabel?: (groupId: string) => string;
};

const CATALOG_COLUMNS = [
  "name",
  "norad_id",
  "object_id",
  "class",
  "group",
  "regime",
  "inclination_deg",
  "launch_year",
  "altitude_km",
  "latitude_deg",
  "longitude_deg",
  "speed_km_s",
  "sunlit",
  "epoch"
];

function fixed(value: number, digits: number): number | string {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : "";
}

/** One row per visible object, in the order the globe draws them. */
export function buildCatalogCsv(
  rows: readonly CatalogExportRow[],
  options: CatalogCsvOptions = {}
): string {
  const { groupLabel } = options;
  const out: CsvValue[][] = [CATALOG_COLUMNS];
  for (const { object, meta } of rows) {
    out.push([
      object.name,
      object.noradId,
      object.objectId ?? "",
      object.objectType,
      groupLabel ? groupLabel(object.groupId) : object.groupId,
      meta?.regime ?? "",
      meta ? fixed(meta.inclinationDeg, 3) : "",
      meta?.launchYear ?? "",
      fixed(object.altitudeKm, 1),
      fixed(object.latitude, 4),
      fixed(object.longitude, 4),
      fixed(object.speedKmS, 3),
      !object.inShadow,
      object.epoch
    ]);
  }
  return toCsv(out);
}

const PASS_COLUMNS = [
  "start_utc",
  "peak_utc",
  "end_utc",
  "duration_sec",
  "peak_elevation_deg",
  "start_azimuth_deg",
  "end_azimuth_deg",
  "peak_azimuth_deg",
  "visible",
  "visible_start_utc",
  "visible_end_utc"
];

function isoInstant(value: string | null | undefined): string {
  if (!value) return "";
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

/** Predicted passes for the selected object, in the order shown in the panel. */
export function buildPassesCsv(passes: readonly PassWindow[]): string {
  const out: CsvValue[][] = [PASS_COLUMNS];
  for (const pass of passes) {
    out.push([
      isoInstant(pass.startAt),
      isoInstant(pass.peakAt),
      isoInstant(pass.endAt),
      pass.durationSec,
      fixed(pass.peakElevationDeg, 2),
      fixed(pass.startAzimuthDeg, 2),
      fixed(pass.endAzimuthDeg, 2),
      fixed(pass.peakAzimuthDeg, 2),
      Boolean(pass.visible),
      isoInstant(pass.visibleStartAt),
      isoInstant(pass.visibleEndAt)
    ]);
  }
  return toCsv(out);
}

const CONJUNCTION_COLUMNS = [
  "name",
  "norad_id",
  "class",
  "closest_at_utc",
  "miss_distance_km",
  "relative_speed_km_s",
  "current_distance_km",
  "closest_latitude_deg",
  "closest_longitude_deg",
  "closest_altitude_km"
];

/** Close-approach hits in the order currently shown in the panel. */
export function buildRendezvousCsv(hits: readonly RendezvousScanHit[]): string {
  const out: CsvValue[][] = [CONJUNCTION_COLUMNS];
  for (const hit of hits) {
    out.push([
      hit.name,
      hit.noradId,
      hit.objectType ?? "",
      isoInstant(hit.closestAt),
      fixed(hit.missDistanceKm, 3),
      fixed(hit.relativeSpeedKmS, 3),
      hit.currentDistanceKm === null ? "" : fixed(hit.currentDistanceKm, 1),
      hit.closestLatitudeDeg === null ? "" : fixed(hit.closestLatitudeDeg, 4),
      hit.closestLongitudeDeg === null ? "" : fixed(hit.closestLongitudeDeg, 4),
      hit.closestAltitudeKm === null ? "" : fixed(hit.closestAltitudeKm, 1)
    ]);
  }
  return toCsv(out);
}

export function safeFilename(name: string): string {
  // Keep Unicode letters so non-Latin object names survive in the download.
  return name
    .replace(/[^\p{L}\p{N}_.-]+/gu, "_")
    .replace(/^[_.]+|[_.]+$/g, "") || "objects";
}

export function csvTimestamp(date = new Date()): string {
  return date.toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

/** Trigger a browser download. No-op outside the browser (SSR, unit tests). */
export function downloadCsv(filename: string, csv: string) {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
