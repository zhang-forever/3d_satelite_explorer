import { publicAssetUrl } from "@/lib/dataAccess";

/** Satellite catalog metadata for one NORAD catalog number. */
export type SatcatEntry = {
  owner?: string;
  launch?: string;
  site?: string;
  decay?: string;
  rcs?: number;
  status?: string;
  type?: string;
};

/** One active radio transmitter or transponder entry. */
export type RadioTransmitter = {
  mode?: string;
  downlinkHz?: number;
  uplinkHz?: number;
  description?: string;
};

type UnknownRecord = Record<string, unknown>;

const SATCAT_STRING_FIELDS = ["owner", "launch", "site", "decay", "status", "type"] as const;
const NORAD_ID_PATTERN = /^[1-9]\d*$/;

let satcatIndexRequest: Promise<Map<string, SatcatEntry>> | null = null;
let transmittersIndexRequest: Promise<Map<string, RadioTransmitter[]>> | null = null;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function parseSatcatEntry(value: unknown): SatcatEntry | null {
  if (!isRecord(value)) return null;
  const entry: SatcatEntry = {};
  for (const field of SATCAT_STRING_FIELDS) {
    const raw = value[field];
    if (raw === undefined) continue;
    if (typeof raw !== "string" || raw.length === 0) return null;
    entry[field] = raw;
  }
  if (value.rcs !== undefined) {
    if (typeof value.rcs !== "number" || !Number.isFinite(value.rcs)) return null;
    entry.rcs = value.rcs;
  }
  return Object.keys(entry).length > 0 ? entry : null;
}

function parseTransmitter(value: unknown): RadioTransmitter | null {
  if (!isRecord(value)) return null;
  const entry: RadioTransmitter = {};
  if (value.mode !== undefined) {
    if (typeof value.mode !== "string" || value.mode.length === 0) return null;
    entry.mode = value.mode;
  }
  if (value.description !== undefined) {
    if (typeof value.description !== "string" || value.description.length === 0) return null;
    entry.description = value.description;
  }
  if (value.downlinkHz !== undefined) {
    if (!isPositiveNumber(value.downlinkHz)) return null;
    entry.downlinkHz = value.downlinkHz;
  }
  if (value.uplinkHz !== undefined) {
    if (!isPositiveNumber(value.uplinkHz)) return null;
    entry.uplinkHz = value.uplinkHz;
  }
  if (entry.downlinkHz === undefined && entry.uplinkHz === undefined) return null;
  return entry;
}

function parseSatcatPayload(payload: unknown): Map<string, SatcatEntry> {
  const index = new Map<string, SatcatEntry>();
  if (!isRecord(payload)) return index;
  for (const key of Object.keys(payload).sort((a, b) => Number(a) - Number(b))) {
    if (!NORAD_ID_PATTERN.test(key)) continue;
    const entry = parseSatcatEntry(payload[key]);
    if (entry) index.set(key, entry);
  }
  return index;
}

function parseTransmittersPayload(payload: unknown): Map<string, RadioTransmitter[]> {
  const index = new Map<string, RadioTransmitter[]>();
  if (!isRecord(payload)) return index;
  for (const key of Object.keys(payload).sort((a, b) => Number(a) - Number(b))) {
    if (!NORAD_ID_PATTERN.test(key)) continue;
    const list = payload[key];
    if (!Array.isArray(list)) continue;
    const entries: RadioTransmitter[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const entry = parseTransmitter(item);
      if (!entry) continue;
      const dedupeKey = [entry.mode ?? "", entry.downlinkHz ?? 0, entry.uplinkHz ?? 0, entry.description ?? ""].join("|");
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      entries.push(entry);
    }
    if (entries.length > 0) index.set(key, entries);
  }
  return index;
}

async function fetchJsonAsset(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} while loading ${url}`);
  const payload: unknown = await response.json();
  return payload;
}

/**
 * Load satellite catalog metadata keyed by NORAD catalog number.
 *
 * The first call starts the request and shares its promise with concurrent
 * callers; later calls reuse the resolved index. Fetch, HTTP, or parse errors
 * warn once and resolve to an empty map so the UI keeps working without it.
 *
 * @returns Map from NORAD catalog number string to validated metadata entry
 */
export function loadSatcatIndex(): Promise<Map<string, SatcatEntry>> {
  if (!satcatIndexRequest) {
    satcatIndexRequest = fetchJsonAsset(publicAssetUrl("/data/satcat.json"))
      .then(parseSatcatPayload)
      .catch((error: unknown) => {
        console.warn("[enrichment] Unable to load satellite catalog metadata", error);
        return new Map<string, SatcatEntry>();
      });
  }
  return satcatIndexRequest;
}

/**
 * Load active radio transmitters keyed by NORAD catalog number.
 *
 * The first call starts the request and shares its promise with concurrent
 * callers; later calls reuse the resolved index. Fetch, HTTP, or parse errors
 * warn once and resolve to an empty map so the UI keeps working without it.
 *
 * @returns Map from NORAD catalog number string to validated transmitters
 */
export function loadTransmittersIndex(): Promise<Map<string, RadioTransmitter[]>> {
  if (!transmittersIndexRequest) {
    transmittersIndexRequest = fetchJsonAsset(publicAssetUrl("/data/transmitters.json"))
      .then(parseTransmittersPayload)
      .catch((error: unknown) => {
        console.warn("[enrichment] Unable to load radio transmitter data", error);
        return new Map<string, RadioTransmitter[]>();
      });
  }
  return transmittersIndexRequest;
}

/**
 * Look up a satellite's catalog metadata.
 *
 * @param index Map returned by loadSatcatIndex
 * @param noradId NORAD catalog number as a string or number
 * @returns Metadata entry, or undefined when the satellite is unknown
 */
export function getSatcatEntry(
  index: ReadonlyMap<string, SatcatEntry>,
  noradId: string | number
): SatcatEntry | undefined {
  return index.get(String(noradId));
}

/**
 * Look up a satellite's active radio transmitters.
 *
 * @param index Map returned by loadTransmittersIndex
 * @param noradId NORAD catalog number as a string or number
 * @returns Transmitter entries, or an empty array when none are listed
 */
export function getTransmitters(
  index: ReadonlyMap<string, RadioTransmitter[]>,
  noradId: string | number
): RadioTransmitter[] {
  return index.get(String(noradId)) ?? [];
}
