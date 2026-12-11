import { propagate, twoline2satrec, type SatRec } from "satellite.js";
import { describe, expect, it } from "vitest";

import { createSatrec } from "@/lib/orbit";
import {
  MAX_CUSTOM_RECORDS,
  parseCustomInput,
  parseTleText,
  tleChecksumValid,
  tleToOmm
} from "@/lib/tle";

// Published ISS (ZARYA) elements; the epoch keeps its real 8-decimal day.
const ISS_NAME = "ISS (ZARYA)";
const ISS_LINE1 = "1 25544U 98067A   26344.87284597  .00007686  00000+0  14332-3 0  9991";
const ISS_LINE2 = "2 25544  51.6304 145.6523 0007214 116.1012 244.0720 15.49825926599141";
// ISS element set with negative ndot and BSTAR fields; the check digit is
// recomputed below because the epoch year was changed for this fixture.
const NEGATIVE_LINE1 = withChecksum("1 25544U 98067A   08264.51782528 -.00002182  00000+0 -11606-4 0  2920");
const NEGATIVE_LINE2 = "2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537";

function withChecksum(line: string) {
  const body = line.slice(0, 68);
  let sum = 0;
  for (let index = 0; index < 68; index += 1) {
    const char = body[index];
    if (char >= "0" && char <= "9") sum += Number(char);
    else if (char === "-") sum += 1;
  }
  return `${body}${sum % 10}`;
}

function withNorad(line: string, noradId: string) {
  return withChecksum(`${line.slice(0, 2)}${noradId}${line.slice(7, 68)}`);
}

function eciPosition(satrec: SatRec, at: Date) {
  const result = propagate(satrec, at);
  if (!result) throw new Error("Propagation failed");
  return result.position;
}

describe("TLE parsing", () => {
  it("validates the mod-10 checksum", () => {
    expect(tleChecksumValid(ISS_LINE1)).toBe(true);
    expect(tleChecksumValid(ISS_LINE2)).toBe(true);
    const broken = `${ISS_LINE1.slice(0, 68)}${(Number(ISS_LINE1[68]) + 1) % 10}`;
    expect(tleChecksumValid(broken)).toBe(false);
    expect(tleChecksumValid(ISS_LINE1.slice(0, 60))).toBe(false);
  });

  it("maps every fixed column of the element set", () => {
    const omm = tleToOmm(NEGATIVE_LINE1, NEGATIVE_LINE2, "  ISS (ZARYA)  ");
    expect(omm).toMatchObject({
      OBJECT_NAME: "ISS (ZARYA)",
      OBJECT_ID: "1998-067A",
      CLASSIFICATION_TYPE: "U",
      NORAD_CAT_ID: 25544,
      EPOCH: "2008-09-20T12:25:40.104192Z",
      MEAN_MOTION_DOT: -0.00002182,
      MEAN_MOTION_DDOT: 0,
      BSTAR: -0.11606e-4,
      EPHEMERIS_TYPE: 0,
      ELEMENT_SET_NO: 292,
      INCLINATION: 51.6416,
      RA_OF_ASC_NODE: 247.4627,
      ECCENTRICITY: 0.0006703,
      ARG_OF_PERICENTER: 130.536,
      MEAN_ANOMALY: 325.0288,
      MEAN_MOTION: 15.72125391,
      REV_AT_EPOCH: 56353
    });
  });

  it("falls back to CUSTOM <NORAD> when no name is given", () => {
    expect(tleToOmm(ISS_LINE1, ISS_LINE2).OBJECT_NAME).toBe("CUSTOM 25544");
    expect(tleToOmm(ISS_LINE1, ISS_LINE2, "   ").OBJECT_NAME).toBe("CUSTOM 25544");
  });

  it("maps two-digit years 57-99 to 19xx and 00-56 to 20xx", () => {
    const line1998 = withChecksum(`${ISS_LINE1.slice(0, 18)}98${ISS_LINE1.slice(20, 68)}`);
    expect(tleToOmm(line1998, ISS_LINE2).EPOCH.startsWith("1998-")).toBe(true);
    expect(tleToOmm(ISS_LINE1, ISS_LINE2).EPOCH.startsWith("2026-")).toBe(true);
  });

  it("rejects a blank epoch year instead of reading it as 2000", () => {
    const blankYear = withChecksum(`${ISS_LINE1.slice(0, 18)}  ${ISS_LINE1.slice(20, 68)}`);
    expect(blankYear).not.toBe(ISS_LINE1);
    expect(() => tleToOmm(blankYear, ISS_LINE2)).toThrow("invalid epoch");
  });

  it("accepts a space-padded short NORAD catalog number", () => {
    const shortLine1 = withNorad(ISS_LINE1, "  753");
    const shortLine2 = withNorad(ISS_LINE2, "  753");
    const omm = tleToOmm(shortLine1, shortLine2);
    expect(omm.NORAD_CAT_ID).toBe(753);
    expect(omm.OBJECT_NAME).toBe("CUSTOM 753");
  });

  it("reports checksum, length and catalog-number mismatches", () => {
    const brokenChecksum = `${ISS_LINE1.slice(0, 68)}${(Number(ISS_LINE1[68]) + 1) % 10}`;
    expect(() => tleToOmm(brokenChecksum, ISS_LINE2)).toThrow("checksum");
    expect(() => tleToOmm(ISS_LINE1, ISS_LINE2.slice(0, 50))).toThrow("too short");
    expect(() => tleToOmm(ISS_LINE1, withNorad(ISS_LINE2, "25545"))).toThrow("catalog numbers differ");
  });

  describe("accuracy against satellite.js", () => {
    it("propagates a real ISS TLE within a metre of twoline2satrec", () => {
      const omm = tleToOmm(ISS_LINE1, ISS_LINE2, ISS_NAME);
      // The TLE epoch carries sub-millisecond precision; the OMM text keeps it
      // and `createSatrec` propagates from that exact instant.
      expect(omm.EPOCH).toBe("2026-12-10T20:56:53.891808Z");
      const converted = createSatrec(omm);
      const reference = twoline2satrec(ISS_LINE1, ISS_LINE2);
      const at = new Date(Date.parse(omm.EPOCH) + 3_600_000);
      const actual = eciPosition(converted, at);
      const expected = eciPosition(reference, at);
      const distanceKm = Math.hypot(actual.x - expected.x, actual.y - expected.y, actual.z - expected.z);
      expect(distanceKm).toBeLessThan(0.001);
    });

    it("matches twoline2satrec to better than a metre when the epoch is millisecond-exact", () => {
      // Only the epoch fraction is snapped to a millisecond-exact value
      // (87284625 / 125 is an integer, so the day fraction is a whole number of
      // milliseconds). Every orbital element is the published ISS element set.
      const exactLine1 = withChecksum(`${ISS_LINE1.slice(0, 20)}344.87284625${ISS_LINE1.slice(32, 68)}`);
      const omm = tleToOmm(exactLine1, ISS_LINE2, ISS_NAME);
      const converted = createSatrec(omm);
      const reference = twoline2satrec(exactLine1, ISS_LINE2);
      const at = new Date(Date.parse(omm.EPOCH) + 3_600_000);
      const actual = eciPosition(converted, at);
      const expected = eciPosition(reference, at);
      const distanceKm = Math.hypot(actual.x - expected.x, actual.y - expected.y, actual.z - expected.z);
      expect(distanceKm).toBeLessThan(0.001);
    });
  });
});

describe("TLE block parsing", () => {
  it("accepts a mix of 3-line and 2-line sets", () => {
    const text = [
      ISS_NAME,
      ISS_LINE1,
      ISS_LINE2,
      "",
      withNorad(ISS_LINE1, "25545"),
      withNorad(ISS_LINE2, "25545")
    ].join("\r\n");
    const parsed = parseTleText(text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.records.map((record) => record.OBJECT_NAME)).toEqual(["ISS (ZARYA)", "CUSTOM 25545"]);
    expect(parsed.records.map((record) => record.NORAD_CAT_ID)).toEqual([25544, 25545]);
  });

  it("reports every failed line with its 1-based line number", () => {
    const brokenChecksum = `${ISS_LINE1.slice(0, 68)}${(Number(ISS_LINE1[68]) + 1) % 10}`;
    const text = [
      brokenChecksum, // 1: bad checksum
      ISS_LINE2, // 2: consumed with line 1
      "", // 3
      ISS_LINE2, // 4: orphan line 2
      "NOT A TLE" // 5: no element set follows
    ].join("\n");
    const parsed = parseTleText(text);
    expect(parsed.records).toEqual([]);
    expect(parsed.errors.map((error) => error.line)).toEqual([1, 4, 5]);
    expect(parsed.errors[0].reason).toContain("checksum");
    expect(parsed.errors[1].reason).toContain("no preceding line 1");
    expect(parsed.errors[2].reason).toContain("Unrecognized line");
  });

  it("points a broken second line at its own line number", () => {
    const parsed = parseTleText([ISS_NAME, ISS_LINE1, ISS_LINE2.slice(0, 50)].join("\n"));
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0].line).toBe(3);
    expect(parsed.errors[0].reason).toContain("too short");
  });
});

describe("custom input detection", () => {
  it("parses a single OMM object and an OMM array", () => {
    const omm = tleToOmm(ISS_LINE1, ISS_LINE2, ISS_NAME);
    const single = parseCustomInput(JSON.stringify(omm));
    expect(single).toMatchObject({ truncated: false, errors: [] });
    expect(single.records).toHaveLength(1);

    const array = parseCustomInput(JSON.stringify([
      omm,
      { ...omm, OBJECT_NAME: "SECOND", NORAD_CAT_ID: 25545 }
    ]));
    expect(array.errors).toEqual([]);
    expect(array.records.map((record) => record.NORAD_CAT_ID)).toEqual([25544, 25545]);
  });

  it("reports invalid JSON items by index without dropping the valid ones", () => {
    const omm = tleToOmm(ISS_LINE1, ISS_LINE2, ISS_NAME);
    const parsed = parseCustomInput(JSON.stringify([omm, { OBJECT_NAME: "BROKEN" }]));
    expect(parsed.records).toHaveLength(1);
    expect(parsed.errors).toEqual([{ line: 2, reason: "Item 2 is not a valid OMM record" }]);

    expect(parseCustomInput("{\"OBJECT_NAME\": \"BROKEN\"}").errors[0].line).toBe(1);
    expect(parseCustomInput("{not json").errors[0].reason).toContain("Invalid JSON");
  });

  it("auto-detects TLE text and reports an empty input", () => {
    const parsed = parseCustomInput(`${ISS_NAME}\n${ISS_LINE1}\n${ISS_LINE2}`);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.errors).toEqual([]);
    expect(parseCustomInput("   ").errors[0].reason).toBe("Input is empty");
  });

  it(`caps imports at ${MAX_CUSTOM_RECORDS} records and flags the truncation`, () => {
    const base = tleToOmm(ISS_LINE1, ISS_LINE2, ISS_NAME);
    const many = Array.from({ length: MAX_CUSTOM_RECORDS + 50 }, (_, index) => ({
      ...base,
      NORAD_CAT_ID: 10000 + index,
      OBJECT_NAME: `CUSTOM ${10000 + index}`
    }));
    const parsed = parseCustomInput(JSON.stringify(many));
    expect(parsed.records).toHaveLength(MAX_CUSTOM_RECORDS);
    expect(parsed.truncated).toBe(true);
    expect(parsed.records.at(-1)?.NORAD_CAT_ID).toBe(10000 + MAX_CUSTOM_RECORDS - 1);
  });
});
