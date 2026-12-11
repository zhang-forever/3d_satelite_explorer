"use client";

import { memo, useEffect, useState } from "react";
import clsx from "clsx";
import { Pause, Play } from "lucide-react";

import type { Copy } from "@/lib/i18n";

import { SPEEDS } from "@/lib/explorer-types";

type TimeTimelineProps = {
  t: Copy;
  isPlaying: boolean;
  isLive: boolean;
  timeOffsetHours: number;
  speedIndex: number;
  onTogglePlay: () => void;
  onScrub: (offsetHours: number) => void;
  onGoLive: () => void;
  onSpeedChange: (index: number) => void;
  /** Instant on screen; falls back to the offset when no clock is supplied. */
  sceneTime?: Date;
  /** Offset from the ±24 h slider anchor, in hours. */
  sliderOffsetHours?: number;
  onStepTime?: (deltaMs: number) => void;
  onSetExactTime?: (date: Date) => void;
  onCommitSlider?: () => void;
  epochWarning?: boolean;
};

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

const STEP_BUTTONS: Array<{ deltaMs: number; amount: number; unit: "unitDay" | "unitHour" | "unitMinute" }> = [
  { deltaMs: -86_400_000, amount: 1, unit: "unitDay" },
  { deltaMs: -HOUR_MS, amount: 1, unit: "unitHour" },
  { deltaMs: -10 * MINUTE_MS, amount: 10, unit: "unitMinute" },
  { deltaMs: -MINUTE_MS, amount: 1, unit: "unitMinute" },
  { deltaMs: MINUTE_MS, amount: 1, unit: "unitMinute" },
  { deltaMs: 10 * MINUTE_MS, amount: 10, unit: "unitMinute" },
  { deltaMs: HOUR_MS, amount: 1, unit: "unitHour" },
  { deltaMs: 86_400_000, amount: 1, unit: "unitDay" }
];

const pad = (value: number) => String(value).padStart(2, "0");

/** `datetime-local` value in the browser's zone — no UTC shift. */
function formatLocalInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Parse a local `YYYY-MM-DDTHH:mm` value back to a `Date` in the same zone. */
function parseLocalInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value);
  if (!match) return null;
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] ?? 0)
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

function timezoneLabel(date: Date): string {
  try {
    return (
      new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
        .formatToParts(date)
        .find((part) => part.type === "timeZoneName")?.value ?? ""
    );
  } catch {
    return "";
  }
}

function formatOffsetText(hours: number, t: Copy): string {
  const sign = hours < 0 ? "−" : "+";
  const abs = Math.abs(hours);
  const days = Math.floor(abs / 24);
  const wholeHours = Math.floor(abs % 24);
  const minutes = Math.round((abs - Math.floor(abs)) * 60);
  const parts: string[] = [];
  if (days) parts.push(`${days}${t.unitDay}`);
  if (wholeHours) parts.push(`${wholeHours}${t.unitHour}`);
  if (minutes) parts.push(`${minutes}${t.unitMinute}`);
  return parts.length ? `${sign}${parts.join(" ")}` : "0";
}

function formatSpeed(speed: number): string {
  if (speed === 0) return "0×";
  return speed < 0 ? `◀ ${-speed}×` : `${speed}×`;
}

export const TimeTimeline = memo(function TimeTimeline({
  t,
  isPlaying,
  isLive,
  timeOffsetHours,
  speedIndex,
  onTogglePlay,
  onScrub,
  onGoLive,
  onSpeedChange,
  sceneTime,
  sliderOffsetHours,
  onStepTime,
  onSetExactTime,
  onCommitSlider,
  epochWarning = false
}: TimeTimelineProps) {
  // The wall-clock readout and the local input are built from the browser's
  // time zone and the current instant, which the prerendered HTML cannot know.
  // Keep both blank until after hydration so the first client render matches.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const instant = sceneTime ?? new Date(Date.now() + timeOffsetHours * HOUR_MS);
  const offsetHours = sliderOffsetHours ?? timeOffsetHours;
  const utcText = mounted ? `${instant.toISOString().slice(0, 16).replace("T", " ")} UTC` : "--:-- UTC";
  const zone = mounted ? timezoneLabel(instant) : "";

  // Fall back to the offset-based scrub when no dedicated step callback is
  // supplied, so the controls are never dead.
  const step = (deltaMs: number) => {
    if (onStepTime) onStepTime(deltaMs);
    else onScrub(timeOffsetHours + deltaMs / HOUR_MS);
  };
  const jumpTo = (date: Date) => {
    if (onSetExactTime) onSetExactTime(date);
    else onScrub((date.getTime() - Date.now()) / HOUR_MS);
  };

  return (
    <div className={clsx("timeline", epochWarning && "timeline-warning-on")}>
      <div className="timeline-transport">
        <button
          className="icon-button strong"
          type="button"
          onClick={onTogglePlay}
          title={isPlaying ? t.pause : t.play}
          aria-label={isPlaying ? t.pause : t.play}
        >
          {isPlaying ? <Pause size={19} /> : <Play size={19} />}
        </button>
        <button
          className={clsx("text-button", isLive && "toggled")}
          type="button"
          onClick={onGoLive}
          aria-pressed={isLive}
        >
          {t.now}
        </button>
        <select
          value={speedIndex}
          onChange={(event) => onSpeedChange(Number(event.target.value))}
          aria-label={t.speed}
        >
          {SPEEDS.map((speed, index) => (
            <option key={speed} value={index}>
              {formatSpeed(speed)}
            </option>
          ))}
        </select>
      </div>

      <div className="timeline-steps">
        {STEP_BUTTONS.map(({ deltaMs, amount, unit }) => (
          <button
            key={deltaMs}
            className="timeline-step"
            type="button"
            onClick={() => step(deltaMs)}
          >
            {`${deltaMs < 0 ? "−" : "+"}${amount}${t[unit]}`}
          </button>
        ))}
      </div>

      <div className="timeline-jump">
        <input
          type="datetime-local"
          value={mounted ? formatLocalInput(instant) : ""}
          aria-label={t.localTime}
          onChange={(event) => {
            const next = parseLocalInput(event.target.value);
            if (next) jumpTo(next);
          }}
        />
        <span className="timeline-clock">
          {zone ? <span>{zone}</span> : null}
          <span>{utcText}</span>
        </span>
      </div>

      <label className="range-label">
        <span>{t.time}</span>
        <input
          type="range"
          min={-24}
          max={24}
          step={0.25}
          value={offsetHours}
          aria-label={t.time}
          onChange={(event) => onScrub(Number(event.target.value))}
          onPointerUp={() => onCommitSlider?.()}
          onKeyUp={() => onCommitSlider?.()}
          onBlur={() => onCommitSlider?.()}
        />
        <output className="timeline-offset">{formatOffsetText(offsetHours, t)}</output>
      </label>

      {epochWarning ? (
        <p className="timeline-epoch-warning" role="status">
          {t.epochExtrapolationWarning}
        </p>
      ) : null}
    </div>
  );
});
