/**
 * RFC 5545 calendar export for predicted passes.
 *
 * Pure builders return CRLF text so tests can assert the payload without a
 * DOM; `downloadIcs` is the only browser-facing wrapper. Visible passes use
 * their visible window (when there is one) so the calendar entry matches the
 * time the satellite can actually be seen, and an optional VALARM reminds the
 * user ahead of time — the closed-app equivalent of the in-page alert.
 */
import { formatDateTimeShort } from "@/lib/explorer-utils";
import type { Copy } from "@/lib/i18n";
import { azimuthToCompass, type PassWindow } from "@/lib/passes";

export type IcsPassEvent = {
  objectName: string;
  noradId?: string;
  pass: PassWindow;
};

export type IcsEventText = {
  summary: string;
  description: string;
};

export type IcsOptions = {
  calendarName?: string;
  /** Minutes between the alarm and the event start; `0` disables the alarm. */
  alarmMinutes?: number;
  /** Fixed DTSTAMP for deterministic output; defaults to now. */
  stamp?: Date;
  /** Localised summary/description; defaults to concise English. */
  describe?: (event: IcsPassEvent) => IcsEventText;
  /** Optional LOCATION value (for example the observer's coordinates). */
  location?: string;
};

const CRLF = "\r\n";

function icsEscape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function icsUtc(value: string | number | Date): string | null {
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return null;
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function eventStart(event: IcsPassEvent): string {
  const { pass } = event;
  if (pass.visible && pass.visibleStartAt && pass.visibleEndAt) {
    const start = Date.parse(pass.visibleStartAt);
    const end = Date.parse(pass.visibleEndAt);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) return pass.visibleStartAt;
  }
  return pass.startAt;
}

function eventEnd(event: IcsPassEvent): string {
  const { pass } = event;
  if (pass.visible && pass.visibleStartAt && pass.visibleEndAt) {
    const start = Date.parse(pass.visibleStartAt);
    const end = Date.parse(pass.visibleEndAt);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) return pass.visibleEndAt;
  }
  const startMs = Date.parse(pass.startAt);
  const endMs = Date.parse(pass.endAt);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) return pass.endAt;
  // Unparseable start: hand the original back so the caller drops the event.
  if (!Number.isFinite(startMs)) return pass.endAt;
  // Degenerate window: give calendar clients a one-minute block.
  return new Date(startMs + 60_000).toISOString();
}

function durationText(durationSec: number): string {
  const total = Math.max(0, Math.round(durationSec));
  if (total < 60) return `${total}s`;
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

function defaultDescribe(event: IcsPassEvent): IcsEventText {
  const { pass, objectName } = event;
  const summary = `${objectName} ${pass.visible ? "visible pass" : "pass"} · max ${Math.round(pass.peakElevationDeg)}°`;
  const lines = [
    `Max elevation: ${pass.peakElevationDeg.toFixed(0)}°`,
    `Rise: ${azimuthToCompass(pass.startAzimuthDeg)} · Set: ${azimuthToCompass(pass.endAzimuthDeg)} · Duration: ${durationText(pass.durationSec)}`
  ];
  if (pass.visible && pass.visibleStartAt && pass.visibleEndAt) {
    lines.push(`Visible window: ${pass.visibleStartAt} – ${pass.visibleEndAt}`);
  }
  return { summary, description: lines.join("\n") };
}

/** Localised summary/description for one pass calendar entry. */
export function passIcsDescribe(t: Copy, event: IcsPassEvent): IcsEventText {
  const { pass, objectName } = event;
  const lines = [
    `${t.peakElevation}: ${pass.peakElevationDeg.toFixed(0)}°`,
    `${t.riseAt}: ${azimuthToCompass(pass.startAzimuthDeg)} · ${t.setAt}: ${azimuthToCompass(pass.endAzimuthDeg)} · ${t.duration}: ${durationText(pass.durationSec)}`
  ];
  if (pass.visible && pass.visibleStartAt && pass.visibleEndAt) {
    lines.push(
      `${t.visibleWindow}: ${formatDateTimeShort(pass.visibleStartAt)} – ${formatDateTimeShort(pass.visibleEndAt)}`
    );
  }
  return {
    summary: `${objectName} · ${pass.visible ? t.visiblePass : t.passes} · ${Math.round(pass.peakElevationDeg)}°`,
    description: lines.join("\n")
  };
}

function uidFor(event: IcsPassEvent, index: number): string {
  const key = (event.noradId ?? event.objectName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "object";
  const stamp = icsUtc(event.pass.startAt) ?? String(index);
  return `${key}-${stamp}-${index}@orbital-field`;
}

function foldLine(line: string): string {
  // RFC 5545 §3.1 limits content lines to 75 octets; fold long descriptions
  // on a character boundary with a leading space on continuation lines.
  if (line.length <= 72) return line;
  const parts: string[] = [];
  let current = "";
  for (const char of line) {
    if (current.length >= 72) {
      parts.push(current);
      current = " ";
    }
    current += char;
  }
  if (current) parts.push(current);
  return parts.join(CRLF);
}

/** Serialise one or more passes into a complete VCALENDAR document. */
export function buildPassesIcs(
  events: readonly IcsPassEvent[],
  options: IcsOptions = {}
): string {
  const {
    calendarName = "Orbital Field passes",
    alarmMinutes = 10,
    stamp = new Date(),
    describe = defaultDescribe,
    location
  } = options;
  const dtstamp = icsUtc(stamp) ?? icsUtc(new Date()) ?? "19700101T000000Z";
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Orbital Field//Satellite Passes//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(calendarName)}`
  ];

  events.forEach((event, index) => {
    const start = icsUtc(eventStart(event));
    const end = icsUtc(eventEnd(event));
    if (!start || !end) return;
    const text = describe(event);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uidFor(event, index)}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${foldLine(icsEscape(text.summary))}`,
      `DESCRIPTION:${foldLine(icsEscape(text.description))}`
    );
    if (location) lines.push(`LOCATION:${foldLine(icsEscape(location))}`);
    lines.push("STATUS:CONFIRMED", "TRANSP:OPAQUE");
    if (alarmMinutes > 0) {
      lines.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        `TRIGGER:-PT${Math.round(alarmMinutes)}M`,
        `DESCRIPTION:${foldLine(icsEscape(text.summary))}`,
        "END:VALARM"
      );
    }
    lines.push("END:VEVENT");
  });

  lines.push("END:VCALENDAR");
  return `${lines.join(CRLF)}${CRLF}`;
}

/** Browser download wrapper, matching `downloadCsv` in export.ts. */
export function downloadIcs(filename: string, ics: string) {
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
