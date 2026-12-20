// @vitest-environment node
import { describe, expect, it } from "vitest";

import { buildPassesIcs, passIcsDescribe, type IcsPassEvent } from "@/lib/ics";
import { copy } from "@/lib/i18n";
import type { PassWindow } from "@/lib/passes";

const visiblePass: PassWindow = {
  startAt: "2026-04-28T19:01:00.000Z",
  peakAt: "2026-04-28T19:03:00.000Z",
  endAt: "2026-04-28T19:05:00.000Z",
  durationSec: 240,
  peakElevationDeg: 42.4,
  startAzimuthDeg: 225,
  endAzimuthDeg: 45,
  peakAzimuthDeg: 180,
  visible: true,
  visibleStartAt: "2026-04-28T19:01:30.000Z",
  visibleEndAt: "2026-04-28T19:04:30.000Z",
  visibleDurationSec: 180,
  sunElevationAtPeakDeg: -18
};

const daytimePass: PassWindow = {
  ...visiblePass,
  startAt: "2026-04-29T03:00:00.000Z",
  peakAt: "2026-04-29T03:02:00.000Z",
  endAt: "2026-04-29T03:04:00.000Z",
  visible: false,
  visibleStartAt: null,
  visibleEndAt: null,
  visibleDurationSec: 0,
  sunElevationAtPeakDeg: 35
};

/** Undo RFC 5545 line folding so assertions can match whole values. */
function unfold(ics: string) {
  return ics.replace(/\r\n /g, "");
}

const events: IcsPassEvent[] = [
  { objectName: "ISS (ZARYA)", noradId: "25544", pass: visiblePass },
  { objectName: "ISS (ZARYA)", noradId: "25544", pass: daytimePass }
];

describe("buildPassesIcs", () => {
  const ics = buildPassesIcs(events, {
    calendarName: "Orbital Field test",
    alarmMinutes: 10,
    stamp: new Date("2026-04-28T00:00:00Z"),
    location: "40.0000, 116.4000"
  });

  it("emits a complete CRLF calendar with one event per pass", () => {
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("VERSION:2.0\r\n");
    expect(ics).toContain("CALSCALE:GREGORIAN\r\n");
    expect(ics).toContain("X-WR-CALNAME:Orbital Field test\r\n");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics.match(/END:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("DTSTAMP:20260428T000000Z\r\n");
    expect(ics).not.toMatch(/[^\r]\n/);
  });

  it("uses the visible window when there is one and the pass window otherwise", () => {
    const text = unfold(ics);
    expect(text).toContain("DTSTART:20260428T190130Z\r\nDTEND:20260428T190430Z");
    expect(text).toContain("DTSTART:20260429T030000Z\r\nDTEND:20260429T030400Z");
    expect(text).toContain("LOCATION:40.0000\\, 116.4000");
  });

  it("adds a VALARM before each event with the configured lead time", () => {
    expect(ics.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(ics.match(/TRIGGER:-PT10M/g)).toHaveLength(2);
    expect(ics).toContain("ACTION:DISPLAY");
  });

  it("uses unique UIDs tied to the object and pass start", () => {
    const uids = ics.match(/^UID:.*$/gm) ?? [];
    expect(uids).toHaveLength(2);
    expect(new Set(uids).size).toBe(2);
    expect(uids[0]).toContain("25544-20260428T190100Z");
  });

  it("can omit alarms and escape reserved characters", () => {
    const plain = buildPassesIcs(
      [{ objectName: "SAT; ONE, TWO\\THREE", noradId: "1", pass: visiblePass }],
      { alarmMinutes: 0, stamp: new Date("2026-04-28T00:00:00Z") }
    );
    expect(plain).not.toContain("BEGIN:VALARM");
    const text = unfold(plain);
    expect(text).toContain("SUMMARY:SAT\\; ONE\\, TWO\\\\THREE visible pass · max 42°");
    expect(text).toContain("DESCRIPTION:Max elevation: 42°\\nRise:");
  });

  it("skips events whose times cannot be parsed", () => {
    const broken = buildPassesIcs(
      [
        {
          objectName: "BROKEN",
          pass: { ...daytimePass, startAt: "nope", peakAt: "nope", endAt: "nope" }
        }
      ],
      { stamp: new Date("2026-04-28T00:00:00Z") }
    );
    expect(broken).not.toContain("BEGIN:VEVENT");
    expect(broken).toContain("END:VCALENDAR");
  });
});

describe("passIcsDescribe", () => {
  it("localises the summary and includes the visible window", () => {
    const en = passIcsDescribe(copy.en, events[0]);
    expect(en.summary).toBe("ISS (ZARYA) · Visible · 42°");
    expect(en.description).toContain("Peak elevation: 42°");
    expect(en.description).toContain("Visible window:");

    const zh = passIcsDescribe(copy.zh, events[1]);
    expect(zh.summary).toBe("ISS (ZARYA) · 过境预测 · 42°");
    expect(zh.description).not.toContain("可见窗口");
  });
});
