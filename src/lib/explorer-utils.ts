/**
 * Small explorer helpers that are not orbital mechanics: browser environment
 * probes, OMM download, localized error text, API response reading, and the
 * cached `Intl` formatters.
 */
import { AVAILABLE_CATALOGS } from "@/lib/dataAccess";
import type { CatalogSummary, DrawerId } from "@/lib/explorer-types";
import type { Copy } from "@/lib/i18n";
import { parseOmmEpoch, type OmmRecord } from "@/lib/orbit";

// ---------------------------------------------------------------------------
// Browser environment
// ---------------------------------------------------------------------------

export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Phones get the globe first: the catalog drawer is one tap away on the rail,
 * but covering the entire scene on first paint hides the point of the app.
 */
export function initialDrawer(): DrawerId | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "catalogs";
  return window.matchMedia("(max-width: 760px)").matches ? null : "catalogs";
}

// ---------------------------------------------------------------------------
// OMM export
// ---------------------------------------------------------------------------

/** Browser download of one OMM record. */
export function downloadOmmRecord(record: OmmRecord) {
  if (typeof window === "undefined") return;
  const blob = new Blob([JSON.stringify(record, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const safeName = record.OBJECT_NAME.replace(/[^a-z0-9_-]+/gi, "_");
  link.download = `${safeName}-${record.NORAD_CAT_ID}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Localized error messages
// ---------------------------------------------------------------------------

/**
 * Map upstream/cache failure text to a translated message.
 *
 * The server reports human-readable English so that operators see the detail in
 * logs and API responses; the UI shows a localized summary and keeps the raw
 * text as a tooltip. Unknown messages pass through unchanged rather than being
 * hidden.
 */
export function localizeCatalogError(t: Copy, message: string | null | undefined): string {
  if (!message) return "";
  if (/bundled snapshot/i.test(message)) return t.errorSnapshot;
  if (/timed out|timeout/i.test(message)) return t.errorTimeout;
  if (/\b(403|404)\b/.test(message)) return t.errorRejected;
  if (/invalid OMM|not valid JSON|invalid catalog response|Invalid GP catalog response/i.test(message)) {
    return t.errorInvalidData;
  }
  if (/cache (persistence )?unavailable|stored CelesTrak cache|could not be read or validated/i.test(message)) {
    return t.errorCache;
  }
  if (/CelesTrak returned \d{3}|Unable to fetch (GP data|CelesTrak data)|Unable to load catalog|failed to fetch/i.test(message)) {
    return t.errorUpstream;
  }
  return message;
}

// ---------------------------------------------------------------------------
// API response reading
// ---------------------------------------------------------------------------

export function isApiObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readApiResponse(response: Response) {
  const payload: unknown = await response.json();
  if (!isApiObject(payload)) throw new Error("Invalid data response");
  if (!response.ok) {
    throw new Error(
      typeof payload.error === "string" ? payload.error : `Request failed (${response.status})`
    );
  }
  return payload;
}

/** Fast wire-shape check; the strict validator lives in `@/lib/orbit`. */
export function isOmmRecord(value: unknown): value is OmmRecord {
  if (
    !isApiObject(value) ||
    typeof value.OBJECT_NAME !== "string" ||
    typeof value.EPOCH !== "string" ||
    !parseOmmEpoch(value.EPOCH)
  ) {
    return false;
  }
  return [
    "NORAD_CAT_ID", "MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE",
    "ARG_OF_PERICENTER", "MEAN_ANOMALY"
  ].every(
    (key) =>
      (typeof value[key] === "number" || typeof value[key] === "string") &&
      value[key] !== "" &&
      Number.isFinite(Number(value[key]))
  );
}

export function fallbackCatalogs(): CatalogSummary[] {
  return AVAILABLE_CATALOGS.map((catalog) => ({
    ...catalog,
    cachedCount: 0,
    fetchedAt: null,
    sourceUpdatedAt: null,
    stale: true,
    error: null
  }));
}

export function normalizeText(value: string) {
  return value.trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Cached Intl formatters
// ---------------------------------------------------------------------------

// `new Intl.NumberFormat(...)` is surprisingly expensive: it resolves the
// locale, builds a pattern tree and instantiates a plural-rules object. The UI
// formats hundreds of values on every render (metrics, altitudes, hit list,
// watchlist), so allocating a formatter per call used to be one of the largest
// single costs of a re-render. One instance per digit-count is enough.

const numberFormats = new Map<number, Intl.NumberFormat>();
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

function clampDigits(digits: number) {
  if (!Number.isFinite(digits)) return 0;
  return Math.max(0, Math.min(6, Math.trunc(digits)));
}

export function formatNumber(value: number, digits = 0) {
  const key = clampDigits(digits);
  let formatter = numberFormats.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(undefined, {
      maximumFractionDigits: key,
      minimumFractionDigits: key
    });
    numberFormats.set(key, formatter);
  }
  return formatter.format(Number.isFinite(value) ? value : 0);
}

const DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
};

const DATE_TIME_MINUTE_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit"
};

/**
 * Locale-appropriate compact date AND time. The bare `Intl.DateTimeFormat`
 * default is date-only in most locales, which silently dropped the time of
 * day from pass windows and conjunction events.
 */
const DATE_TIME_SHORT_OPTIONS: Intl.DateTimeFormatOptions = {
  dateStyle: "short",
  timeStyle: "short"
};

function dateTimeFormat(kind: "full" | "short" | "minute") {
  let formatter = dateTimeFormats.get(kind);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(
      undefined,
      kind === "full"
        ? DATE_TIME_OPTIONS
        : kind === "minute"
          ? DATE_TIME_MINUTE_OPTIONS
          : DATE_TIME_SHORT_OPTIONS
    );
    dateTimeFormats.set(kind, formatter);
  }
  return formatter;
}

function toDate(value: string | number | Date) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** `2026/06/15 12:19:10` — used for the scene clock and epoch fields. */
export function formatDateTime(value: string | number | Date) {
  const date = toDate(value);
  return date ? dateTimeFormat("full").format(date) : "-";
}

/** Browser-default date + time, equivalent to `toLocaleString()` but cached. */
export function formatDateTimeShort(value: string | number | Date) {
  const date = toDate(value);
  return date ? dateTimeFormat("short").format(date) : "-";
}

/** Date with hours and minutes — precise enough for a TLE epoch. */
export function formatDateTimeMinute(value: string | number | Date) {
  const date = toDate(value);
  return date ? dateTimeFormat("minute").format(date) : "-";
}

/**
 * Human-friendly data age: minutes under an hour, hours under a day, then
 * whole days with the remaining hours ("8d 15.8h" / "8天 15.8小时").
 */
export function formatDataAge(hours: number, t: Copy) {
  const abs = Math.abs(hours);
  if (!Number.isFinite(abs)) return "-";
  if (abs < 1) return `${Math.round(abs * 60)}${t.unitMinute}`;
  if (abs < 24) return `${abs.toFixed(1)}${t.unitHour}`;
  const days = Math.floor(abs / 24);
  const remainder = Math.round((abs - days * 24) * 10) / 10;
  return remainder > 0
    ? `${days}${t.unitDay} ${remainder}${t.unitHour}`
    : `${days}${t.unitDay}`;
}
