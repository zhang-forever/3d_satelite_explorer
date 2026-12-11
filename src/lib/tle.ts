/**
 * Two-line element (TLE) parsing into the OMM records the rest of the app
 * consumes. Custom imports are user input, so every malformed line is reported
 * with its line number instead of being dropped.
 */
import { isOmmArray, isOmmRecord, type OmmRecord } from "@/lib/orbit";

/** Hard cap for one import and for everything stored in localStorage. */
export const MAX_CUSTOM_RECORDS = 200;

const TLE_LINE_LENGTH = 69;
const MS_PER_DAY = 86_400_000;
const MICROS_PER_DAY = 86_400_000_000;
/** Two-digit years 57-99 are 19xx, 00-56 are 20xx (same rule as satellite.js). */
const TWO_DIGIT_YEAR_PIVOT = 57;

export type TleParseError = { line: number; reason: string };

export type TleParseResult = {
  records: OmmRecord[];
  errors: TleParseError[];
};

export type CustomParseResult = TleParseResult & { truncated: boolean };

export function tleChecksumValid(line: string): boolean {
  if (line.length < TLE_LINE_LENGTH || !/^[0-9]$/.test(line[68])) return false;
  let sum = 0;
  for (let index = 0; index < 68; index += 1) {
    const char = line[index];
    if (char >= "0" && char <= "9") sum += Number(char);
    else if (char === "-") sum += 1;
  }
  return sum % 10 === Number(line[68]);
}

function fullYear(twoDigitYear: number) {
  return twoDigitYear >= TWO_DIGIT_YEAR_PIVOT ? 1900 + twoDigitYear : 2000 + twoDigitYear;
}

/** `" 15976-3"` -> `0.15976e-3`, `"-11606-4"` -> `-0.11606e-4`. */
function parseAssumedDecimal(field: string, label: string): number {
  const match = /^([+-]?)(\d+)([+-]\d)$/.exec(field.trim());
  if (!match) throw new Error(`TLE line 1: invalid ${label} field "${field}"`);
  return Number(`${match[1]}0.${match[2]}e${match[3]}`);
}

function parseNumber(field: string, label: string, integer = false): number {
  const trimmed = field.trim();
  const value = integer ? Number(trimmed) : parseFloat(trimmed);
  if (!Number.isFinite(value)) throw new Error(`TLE: invalid ${label} field "${field}"`);
  return value;
}

function parseEpoch(line1: string): string {
  const epochYearField = line1.slice(18, 20);
  const epochYear = Number(epochYearField);
  const dayOfYear = Number(line1.slice(20, 32));
  if (
    !/^\d{2}$/.test(epochYearField) ||
    !Number.isInteger(epochYear) ||
    !Number.isFinite(dayOfYear) ||
    dayOfYear < 1 ||
    dayOfYear >= 367
  ) {
    throw new Error(`TLE line 1: invalid epoch "${line1.slice(18, 32)}"`);
  }
  // Day 1.0 is Jan 1 00:00:00Z. A TLE epoch has eight decimal places of a day
  // (~0.86 ms), so convert to whole microseconds instead of letting `Date`
  // round the instant to a millisecond.
  const offsetMicros = Math.round((dayOfYear - 1) * MICROS_PER_DAY);
  const dayIndex = Math.floor(offsetMicros / MICROS_PER_DAY);
  const withinDayMicros = offsetMicros - dayIndex * MICROS_PER_DAY;
  const wholeMs = Math.floor(withinDayMicros / 1000);
  const subMilli = withinDayMicros % 1000;
  const iso = new Date(Date.UTC(fullYear(epochYear), 0, 1) + dayIndex * MS_PER_DAY + wholeMs)
    .toISOString();
  const fraction = subMilli ? String(subMilli).padStart(3, "0") : "";
  return `${iso.slice(0, -1)}${fraction}Z`;
}

function parseObjectId(line1: string): string | undefined {
  const designator = line1.slice(9, 17).trim();
  if (!designator) return undefined;
  if (!/^\d{2}/.test(designator)) return undefined;
  return `${fullYear(Number(designator.slice(0, 2)))}-${designator.slice(2)}`;
}

function validateLine(line: string, prefix: "1 " | "2 ", label: string) {
  if (!line.startsWith(prefix)) throw new Error(`${label} must start with "${prefix.trim()}"`);
  if (line.length < TLE_LINE_LENGTH) {
    throw new Error(`${label} is too short (${line.length} of ${TLE_LINE_LENGTH} columns)`);
  }
  if (!tleChecksumValid(line)) throw new Error(`${label} failed the mod-10 checksum`);
}

function parseEccentricity(line2: string): number {
  const digits = line2.slice(26, 33).trim();
  const value = Number(`0.${digits}`);
  if (!digits || !Number.isFinite(value) || value >= 1) {
    throw new Error(`TLE line 2: invalid eccentricity "${line2.slice(26, 33)}"`);
  }
  return value;
}

/**
 * Convert a TLE pair into an OMM record.
 *
 * Throws with a descriptive message when either line is malformed, fails its
 * checksum, or the two catalog numbers disagree.
 */
export function tleToOmm(line1: string, line2: string, name?: string): OmmRecord {
  validateLine(line1, "1 ", "TLE line 1");
  validateLine(line2, "2 ", "TLE line 2");

  // The catalog number is space-padded on the left, so a 1-5 digit id is valid.
  const noradField = line1.slice(2, 7);
  const noradId = noradField.trim();
  const noradValue = Number(noradId);
  if (
    !/^\s*\d{1,5}$/.test(noradField) ||
    noradValue < 1 ||
    noradValue > 99999 ||
    line2.slice(2, 7).trim() !== noradId
  ) {
    throw new Error(
      `TLE catalog numbers differ between lines ("${noradField}" vs "${line2.slice(2, 7)}")`
    );
  }

  const classification = line1.slice(7, 8).trim() || "U";
  if (!["U", "C", "S"].includes(classification)) {
    throw new Error(`TLE line 1: invalid classification "${classification}"`);
  }

  const objectId = parseObjectId(line1);

  return {
    OBJECT_NAME: name?.trim() || `CUSTOM ${noradId}`,
    ...(objectId ? { OBJECT_ID: objectId } : {}),
    CLASSIFICATION_TYPE: classification,
    EPOCH: parseEpoch(line1),
    MEAN_MOTION_DOT: parseNumber(line1.slice(33, 43), "mean motion derivative"),
    MEAN_MOTION_DDOT: parseAssumedDecimal(line1.slice(44, 52), "second mean motion derivative"),
    BSTAR: parseAssumedDecimal(line1.slice(53, 61), "BSTAR"),
    EPHEMERIS_TYPE: parseNumber(line1.slice(62, 63).trim() || "0", "ephemeris type", true),
    NORAD_CAT_ID: noradValue,
    ELEMENT_SET_NO: parseNumber(line1.slice(64, 68).trim() || "999", "element set number", true),
    INCLINATION: parseNumber(line2.slice(8, 16), "inclination"),
    RA_OF_ASC_NODE: parseNumber(line2.slice(17, 25), "right ascension of the ascending node"),
    ECCENTRICITY: parseEccentricity(line2),
    ARG_OF_PERICENTER: parseNumber(line2.slice(34, 42), "argument of pericenter"),
    MEAN_ANOMALY: parseNumber(line2.slice(43, 51), "mean anomaly"),
    MEAN_MOTION: parseNumber(line2.slice(52, 63), "mean motion"),
    REV_AT_EPOCH: parseNumber(line2.slice(63, 68).trim() || "0", "revolution at epoch", true)
  };
}

function addTleSet(
  result: TleParseResult,
  line1: string,
  line2: string,
  name: string | undefined,
  line1Number: number,
  line2Number: number
) {
  try {
    result.records.push(tleToOmm(line1, line2, name));
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Invalid TLE";
    result.errors.push({ line: reason.startsWith("TLE line 2") ? line2Number : line1Number, reason });
  }
}

/** Parse any mix of 2-line and 3-line TLE sets from one block of text. */
export function parseTleText(text: string): TleParseResult {
  const result: TleParseResult = { records: [], errors: [] };
  const lines = text.split(/\r?\n/);
  let index = 0;
  while (index < lines.length) {
    const current = lines[index];
    if (!current.trim()) {
      index += 1;
      continue;
    }
    if (current.startsWith("1 ")) {
      const next = lines[index + 1];
      if (next?.startsWith("2 ")) {
        addTleSet(result, current, next, undefined, index + 1, index + 2);
        index += 2;
      } else {
        result.errors.push({ line: index + 1, reason: "TLE line 1 has no matching line 2" });
        index += 1;
      }
      continue;
    }
    if (current.startsWith("2 ")) {
      result.errors.push({ line: index + 1, reason: "TLE line 2 has no preceding line 1" });
      index += 1;
      continue;
    }
    const line1 = lines[index + 1];
    const line2 = lines[index + 2];
    if (line1?.startsWith("1 ") && line2?.startsWith("2 ")) {
      addTleSet(result, line1, line2, current, index + 2, index + 3);
      index += 3;
      continue;
    }
    result.errors.push({
      line: index + 1,
      reason: "Unrecognized line: expected a TLE line 1, line 2, or an object name followed by both"
    });
    index += 1;
  }
  return result;
}

function parseOmmJson(text: string): TleParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unparseable";
    return { records: [], errors: [{ line: 1, reason: `Invalid JSON: ${detail}` }] };
  }
  if (isOmmArray(parsed)) return { records: parsed, errors: [] };
  if (Array.isArray(parsed)) {
    const records: OmmRecord[] = [];
    const errors: TleParseError[] = [];
    parsed.forEach((item, itemIndex) => {
      if (isOmmRecord(item)) records.push(item);
      else errors.push({ line: itemIndex + 1, reason: `Item ${itemIndex + 1} is not a valid OMM record` });
    });
    return { records, errors };
  }
  if (isOmmRecord(parsed)) return { records: [parsed], errors: [] };
  return { records: [], errors: [{ line: 1, reason: "JSON object is not a valid OMM record" }] };
}

/**
 * Auto-detect OMM JSON or TLE text and cap the import at `limit` records.
 * Errors keep their source line (TLE) or array index (JSON), 1-based.
 */
export function parseCustomInput(text: string, limit = MAX_CUSTOM_RECORDS): CustomParseResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { records: [], errors: [{ line: 1, reason: "Input is empty" }], truncated: false };
  }
  const parsed = trimmed.startsWith("[") || trimmed.startsWith("{")
    ? parseOmmJson(trimmed)
    : parseTleText(text);
  const truncated = parsed.records.length > limit;
  return {
    records: truncated ? parsed.records.slice(0, limit) : parsed.records,
    errors: parsed.errors,
    truncated
  };
}
