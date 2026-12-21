"use client";

/**
 * "Tonight" page: the next 24 h of visible passes over the observer for the
 * watchlist plus the curated notable satellites, with estimated magnitudes,
 * jump-to-pass and an .ics export.
 */
import { useState } from "react";
import { Sparkles } from "lucide-react";

import { formatNumber, formatDateTimeShort } from "@/lib/explorer-utils";
import { csvTimestamp } from "@/lib/export";
import { buildPassesIcs, downloadIcs, passIcsDescribe } from "@/lib/ics";
import type { Copy, Locale } from "@/lib/i18n";
import { formatMagnitude, type MagnitudeEstimate } from "@/lib/magnitude";
import type { PassPlanItem } from "@/lib/passPlan";
import { azimuthToCompass } from "@/lib/passes";

import { ObserverFields } from "./ObserverFields";

export type TonightRow = PassPlanItem & {
  magnitude: MagnitudeEstimate | null;
};

type TonightPanelProps = {
  t: Copy;
  locale: Locale;
  rows: TonightRow[];
  loading: boolean;
  error: string | null;
  /** True when at least one target (watchlist or notable) is loaded. */
  hasTargets: boolean;
  observerLat: number;
  observerLon: number;
  onObserverLatChange: (value: number) => void;
  onObserverLonChange: (value: number) => void;
  minElevationDeg: number;
  onMinElevationDegChange: (value: number) => void;
  locating: boolean;
  locationError: string | null;
  onRequestLocation: () => void;
  onJumpToPass: (item: PassPlanItem) => void;
};

/** Magnitude thresholds (smaller = brighter); "all" keeps everything. */
const MAGNITUDE_FILTERS = ["all", "4", "3", "2", "1"] as const;

export function TonightPanel({
  t,
  locale,
  rows,
  loading,
  error,
  hasTargets,
  observerLat,
  observerLon,
  onObserverLatChange,
  onObserverLonChange,
  minElevationDeg,
  onMinElevationDegChange,
  locating,
  locationError,
  onRequestLocation,
  onJumpToPass
}: TonightPanelProps) {
  // Default to "≤ 4 mag" so deep-space objects far below naked-eye visibility
  // (e.g. a 100,000 km apogee pass) do not crowd out the bright passes; custom
  // watchlist objects without a curated magnitude are always kept.
  const [magFilter, setMagFilter] = useState<(typeof MAGNITUDE_FILTERS)[number]>("4");
  const threshold = magFilter === "all" ? null : Number(magFilter);
  const shown = threshold === null
    ? rows
    : rows.filter((row) => row.magnitude === null || row.magnitude.magnitude <= threshold);

  const exportIcs = () => {
    if (shown.length === 0) return;
    const events = shown.map((row) => ({
      objectName: row.name,
      noradId: row.id,
      pass: row.pass
    }));
    downloadIcs(
      `orbital-field-tonight-${csvTimestamp()}.ics`,
      buildPassesIcs(events, {
        calendarName: `${t.tonight} · ${t.appName}`,
        alarmMinutes: 10,
        describe: (event) => passIcsDescribe(t, event),
        location: `${observerLat.toFixed(4)}, ${observerLon.toFixed(4)}`
      })
    );
  };

  return (
    <div className="sky-now-body tonight-body">
      <ObserverFields
        t={t}
        locale={locale}
        observerLat={observerLat}
        observerLon={observerLon}
        onObserverLatChange={onObserverLatChange}
        onObserverLonChange={onObserverLonChange}
        minElevationDeg={minElevationDeg}
        onMinElevationDegChange={onMinElevationDegChange}
        locating={locating}
        locationError={locationError}
        onRequestLocation={onRequestLocation}
      />
      <p className="hint-text">{t.tonightHint}</p>
      <div className="passes-toolbar">
        <label className="window-row">
          <span>{t.brighterThan}</span>
          <select
            value={magFilter}
            onChange={(event) =>
              setMagFilter(event.target.value as (typeof MAGNITUDE_FILTERS)[number])
            }
            aria-label={t.brighterThan}
          >
            {MAGNITUDE_FILTERS.map((value) => (
              <option key={value} value={value}>
                {value === "all" ? t.allMagnitudes : `≤ ${Number(value).toFixed(1)} mag`}
              </option>
            ))}
          </select>
        </label>
        <button
          className="mini-button"
          type="button"
          disabled={shown.length === 0}
          onClick={exportIcs}
        >
          {t.exportIcs}
        </button>
      </div>
      {loading ? (
        <p className="hint-text">{t.computingPasses}</p>
      ) : error ? (
        <p className="error-text">
          {t.passPlanError}: {error}
        </p>
      ) : !hasTargets ? (
        <p className="empty-state">{t.tonightNoTargets}</p>
      ) : rows.length === 0 ? (
        <p className="empty-state">{t.tonightEmpty}</p>
      ) : shown.length === 0 ? (
        <p className="empty-state">{t.tonightNoBrightPasses}</p>
      ) : (
        <ul className="pass-list">
          {shown.map((row) => (
            <li key={`${row.id}-${row.pass.startAt}`} className="pass-row">
              <button
                type="button"
                className="pass-row-head as-button"
                title={t.jumpToPass}
                onClick={() => onJumpToPass(row)}
              >
                <strong>{row.name}</strong>
                <span className="pass-row-head-meta">
                  {row.magnitude ? (
                    <span className="status-pill regime">
                      {formatMagnitude(row.magnitude.magnitude)}
                    </span>
                  ) : null}
                  <span>
                    {formatDateTimeShort(row.pass.visibleStartAt ?? row.pass.startAt)}
                  </span>
                  <span>{Math.round(row.pass.peakElevationDeg)}°</span>
                </span>
              </button>
              <div className="pass-row-body">
                <span>
                  {t.riseAt} {azimuthToCompass(row.pass.startAzimuthDeg)}
                </span>
                <span>
                  {t.setAt} {azimuthToCompass(row.pass.endAzimuthDeg)}
                </span>
                {row.pass.visibleStartAt && row.pass.visibleEndAt ? (
                  <span>
                    {t.visibleWindow} {formatDateTimeShort(row.pass.visibleStartAt)} –{" "}
                    {formatDateTimeShort(row.pass.visibleEndAt)}
                  </span>
                ) : null}
                {row.magnitude ? (
                  <span>{formatNumber(row.magnitude.rangeKm, 0)} km</span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="hint-text">{t.magnitudeEstimateHint}</p>
      <Sparkles size={0} aria-hidden />
    </div>
  );
}
