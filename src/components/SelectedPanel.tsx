"use client";

/**
 * Selected-object inspector panel: identity, live telemetry, orbital elements,
 * observer-relative look angles and radio Doppler. Kept out of
 * `ExplorerAnalysis` so the analysis pages and the inspector stay readable.
 */
import clsx from "clsx";
import {
  Crosshair,
  Download,
  Rocket,
  Satellite,
  Star,
  StarOff
} from "lucide-react";

import {
  dataAgeHours,
  EARTH_RADIUS_KM,
  parseOmmEpoch,
  type IlluminationTransition,
  type KeplerianSummary,
  type OrbitRegime,
  type PropagatedObject
} from "@/lib/orbit";
import type { ObserverLookAngles } from "@/lib/passes";
import {
  dopplerShiftHz,
  dopplerShiftedHz,
  formatDopplerShift,
  type ObserverObjectLook
} from "@/lib/observer";
import {
  formatDataAge,
  formatDateTimeMinute,
  formatDateTimeShort,
  formatNumber
} from "@/lib/explorer-utils";
import type { Copy, Locale } from "@/lib/i18n";
import type { CollapsiblePanelId } from "@/lib/explorer-types";
import type { RadioTransmitter, SatcatEntry } from "@/lib/enrichment";
import {
  formatLaunchSite,
  formatMHz,
  formatOpsStatus,
  formatOwner,
  formatRcs
} from "@/lib/enrichmentFormat";
import { formatMagnitude, type MagnitudeEstimate } from "@/lib/magnitude";

import { PanelSection } from "./ExplorerChrome";

const REGIME_LABELS: Record<OrbitRegime, keyof Copy> = {
  LEO: "regimeLeo",
  MEO: "regimeMeo",
  GEO: "regimeGeo",
  HEO: "regimeHeo"
};

export type SelectedPanelProps = {
  t: Copy;
  collapsed?: boolean;
  onToggle?: (panelId: CollapsiblePanelId) => void;
  selectedObject: PropagatedObject | null;
  keplerian?: KeplerianSummary | null;
  sceneTime: Date;
  watchlist: string[];
  propagatedCount: number;
  onToggleWatchlist: (id: string) => void;
  onExportOmm: () => void;
  onFocusSelected: (id: string) => void;
  /** Next sunlight <-> shadow crossing within 24 h of `sceneTime`. */
  nextIllumination?: IlluminationTransition | null;
  /** Topocentric azimuth/elevation/range from the observer at `sceneTime`. */
  lookAngles?: ObserverLookAngles | null;
  /** Same geometry plus range rate and optical visibility for radio/visual use. */
  observerLook?: ObserverObjectLook | null;
  frequencyMhz?: string;
  onFrequencyChange?: (value: string) => void;
  /** Filter the globe to every loaded object from the same launch. */
  onFindLaunch?: (designator: string) => void;
  locale?: Locale;
  /** SATCAT catalogue metadata for the selected object, when available. */
  satcat?: SatcatEntry | null;
  /** Active amateur-radio transmitters for the selected object. */
  transmitters?: RadioTransmitter[];
  /** Estimated apparent magnitude (curated notable objects only). */
  magnitude?: MagnitudeEstimate | null;
};

export function SelectedPanel({
  t,
  collapsed = false,
  onToggle,
  selectedObject,
  keplerian = null,
  sceneTime,
  watchlist,
  propagatedCount,
  onToggleWatchlist,
  onExportOmm,
  onFocusSelected,
  nextIllumination = null,
  lookAngles = null,
  observerLook = null,
  frequencyMhz = "",
  onFrequencyChange,
  onFindLaunch,
  locale = "zh",
  satcat = null,
  transmitters = [],
  magnitude = null
}: SelectedPanelProps) {
  // TLEs older than a week start to drift noticeably under SGP4; flag the age
  // in amber and explain on hover instead of printing a bare hour count.
  const ageHours = selectedObject ? dataAgeHours(selectedObject.epoch, sceneTime) : null;
  const staleAge = ageHours !== null && Math.abs(ageHours) > 7 * 24;
  const launchDesignator = selectedObject?.objectId?.match(/^(\d{4}-\d{3})/)?.[1] ?? null;
  const frequencyHz = Number(frequencyMhz.replace(",", ".")) * 1e6;
  const hasFrequency = Number.isFinite(frequencyHz) && frequencyHz > 0;
  const owner = formatOwner(satcat?.owner, locale);
  const launchSite = formatLaunchSite(satcat?.site, locale);
  const rcs = formatRcs(satcat?.rcs, locale);
  const opsStatus = formatOpsStatus(satcat?.status, locale);
  return (
    <PanelSection
      panelId="selected"
      className="selected-panel"
      collapsed={collapsed}
      onToggle={onToggle}
      t={t}
      label={selectedObject ? t.selected : t.noSelection}
      title={
        <>
          <Satellite size={16} />
          <span>{selectedObject ? t.selected : t.noSelection}</span>
        </>
      }
    >
      {!collapsed && selectedObject ? (
        <>
          <div className="selected-head">
            <h2>{selectedObject.name}</h2>
            <div className="selected-head-actions">
              {launchDesignator && onFindLaunch ? (
                <button
                  type="button"
                  className="icon-button compact"
                  onClick={() => onFindLaunch(launchDesignator)}
                  title={`${t.sameLaunch} · ${launchDesignator}`}
                  aria-label={`${t.sameLaunch} ${launchDesignator}`}
                >
                  <Rocket size={16} />
                </button>
              ) : null}
              <button
                type="button"
                className="icon-button compact"
                onClick={() => onFocusSelected(selectedObject.id)}
                title={t.focusOnGlobe}
                aria-label={t.focusOnGlobe}
              >
                <Crosshair size={16} />
              </button>
              <button
                type="button"
                className="icon-button compact"
                onClick={onExportOmm}
                title={t.exportOmm}
                aria-label={t.exportOmm}
              >
                <Download size={16} />
              </button>
              <button
                type="button"
                className="icon-button compact"
                onClick={() => onToggleWatchlist(selectedObject.id)}
                aria-pressed={watchlist.includes(selectedObject.id)}
                title={
                  watchlist.includes(selectedObject.id)
                    ? t.removeFromWatchlist
                    : t.addToWatchlist
                }
              >
                {watchlist.includes(selectedObject.id) ? (
                  <Star size={16} fill="#fbbf24" stroke="#fbbf24" />
                ) : (
                  <StarOff size={16} />
                )}
              </button>
            </div>
          </div>
          <div className="selected-badges">
            <span className={clsx("status-pill", selectedObject.inShadow ? "eclipsed" : "sunlit")}>
              {selectedObject.inShadow ? t.eclipsed : t.sunlit}
            </span>
            {keplerian ? (
              <span className="status-pill regime">
                {t[REGIME_LABELS[keplerian.regime]]}
              </span>
            ) : null}
          </div>
          <div className="detail-grid">
            <span>{t.norad}</span>
            <strong>{selectedObject.noradId}</strong>
            <span>{t.internationalId}</span>
            <strong>{selectedObject.objectId ?? "-"}</strong>
            <span>{t.classification}</span>
            <strong>{t[selectedObject.objectType]}</strong>
            <span>{t.epoch}</span>
            <strong>
              {formatDateTimeMinute(parseOmmEpoch(selectedObject.epoch) ?? Number.NaN)}
            </strong>
            <span>{t.latitude}</span>
            <strong>{selectedObject.latitude.toFixed(3)} deg</strong>
            <span>{t.longitude}</span>
            <strong>{selectedObject.longitude.toFixed(3)} deg</strong>
            <span>{t.altitudeKm}</span>
            <strong>{formatNumber(selectedObject.altitudeKm, 1)} km</strong>
            <span>{t.velocity}</span>
            <strong>{selectedObject.speedKmS.toFixed(3)} km/s</strong>
            {magnitude ? (
              <>
                <span>{t.estimatedMag}</span>
                <strong title={t.magnitudeEstimateHint}>
                  ≈ {formatMagnitude(magnitude.magnitude)}
                </strong>
              </>
            ) : null}
            <span>{t.dataAge}</span>
            <strong
              className={staleAge ? "stale-value" : undefined}
              title={staleAge ? t.epochExtrapolationWarning : undefined}
            >
              {ageHours === null ? "—" : (
                <>{ageHours < 0 ? t.beforeEpoch : t.afterEpoch} {formatDataAge(ageHours, t)}</>
              )}
            </strong>
            <span>{t.trackFrame}</span>
            <strong>{t.inertialTrack}</strong>
            <span>{t.nextShadowChange}</span>
            <strong title={nextIllumination ? formatDateTimeShort(nextIllumination.at) : undefined}>
              {nextIllumination
                ? `${nextIllumination.enteringShadow ? t.enterShadow : t.leaveShadow} · ${formatDateTimeShort(nextIllumination.at)}`
                : t.noShadowChange}
            </strong>
          </div>
          {satcat ? (
            <section className="elements-section satellite-record">
              <h3 className="elements-title">{t.catalogRecord}</h3>
              <div className="detail-grid">
                {owner ? (
                  <>
                    <span>{t.owner}</span>
                    <strong>{owner}</strong>
                  </>
                ) : null}
                {satcat.launch ? (
                  <>
                    <span>{t.launchDate}</span>
                    <strong>
                      {launchSite ? `${satcat.launch} · ${launchSite}` : satcat.launch}
                    </strong>
                  </>
                ) : null}
                {rcs ? (
                  <>
                    <span>{t.rcs}</span>
                    <strong>{rcs}</strong>
                  </>
                ) : null}
                {opsStatus ? (
                  <>
                    <span>{t.opsStatus}</span>
                    <strong>{opsStatus}</strong>
                  </>
                ) : null}
                {satcat.decay ? (
                  <>
                    <span>{t.decayDate}</span>
                    <strong>{satcat.decay}</strong>
                  </>
                ) : null}
              </div>
            </section>
          ) : null}
          {keplerian ? (
            <section className="elements-section">
              <h3 className="elements-title">{t.orbitalElements}</h3>
              <div className="detail-grid">
                <span>{t.regime}</span>
                <strong>{t[REGIME_LABELS[keplerian.regime]]}</strong>
                <span>{t.orbitPeriod}</span>
                <strong>{keplerian.periodMinutes.toFixed(1)} min</strong>
                <span>{t.semiMajor}</span>
                <strong>{formatNumber(EARTH_RADIUS_KM + (keplerian.perigeeKm + keplerian.apogeeKm) / 2, 1)} km</strong>
                <span>{t.meanMotion}</span>
                <strong>{keplerian.meanMotion.toFixed(5)} rev/d</strong>
                <span>{t.perigee}</span>
                <strong>{formatNumber(keplerian.perigeeKm, 0)} km</strong>
                <span>{t.apogee}</span>
                <strong>{formatNumber(keplerian.apogeeKm, 0)} km</strong>
                <span>{t.inclination}</span>
                <strong>{keplerian.inclinationDeg.toFixed(2)}°</strong>
                <span>{t.eccentricity}</span>
                <strong>{keplerian.eccentricity.toFixed(5)}</strong>
                <span>{t.raan}</span>
                <strong>{keplerian.raanDeg.toFixed(2)}°</strong>
                <span>{t.argOfPericenter}</span>
                <strong>{keplerian.argOfPericenterDeg.toFixed(2)}°</strong>
                <span>{t.meanAnomaly}</span>
                <strong>{keplerian.meanAnomalyDeg.toFixed(2)}°</strong>
              </div>
            </section>
          ) : null}
          {lookAngles ? (
            <section className="elements-section observer-view">
              <h3 className="elements-title">{t.observerView}</h3>
              <div className="detail-grid">
                <span>{t.azimuth}</span>
                <strong>{lookAngles.azimuthDeg.toFixed(1)}°</strong>
                <span>{t.elevation}</span>
                <strong className={lookAngles.elevationDeg > 0 ? "above-horizon" : undefined}>
                  {lookAngles.elevationDeg.toFixed(1)}°
                </strong>
                <span>{t.rangeKm}</span>
                <strong>{formatNumber(lookAngles.rangeKm, 0)} km</strong>
                <span>{t.horizonStatus}</span>
                <strong>{lookAngles.elevationDeg > 0 ? t.aboveHorizon : t.belowHorizon}</strong>
                {observerLook ? (
                  <>
                    <span>{t.rangeRate}</span>
                    <strong>
                      {observerLook.rangeRateKmS >= 0 ? "+" : "−"}
                      {Math.abs(observerLook.rangeRateKmS).toFixed(2)} km/s
                    </strong>
                    <span>{t.sunElevationLabel}</span>
                    <strong>{observerLook.sunElevationDeg.toFixed(1)}°</strong>
                    {observerLook.visibleNow ? (
                      <>
                        <span>{t.visibleNow}</span>
                        <strong className="above-horizon">{t.visiblePass}</strong>
                      </>
                    ) : null}
                  </>
                ) : null}
              </div>
              <label className="radio-row">
                <span>{t.radioFrequency}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.001}
                  placeholder="145.800"
                  value={frequencyMhz}
                  onChange={(event) => onFrequencyChange?.(event.target.value)}
                  aria-label={t.radioFrequency}
                />
                <small>MHz</small>
              </label>
              {hasFrequency && observerLook ? (
                <div className="detail-grid radio-doppler">
                  <span>{t.dopplerShift}</span>
                  <strong>
                    {formatDopplerShift(dopplerShiftHz(frequencyHz, observerLook.rangeRateKmS))}
                  </strong>
                  <span>{t.shiftedFrequency}</span>
                  <strong>
                    {(dopplerShiftedHz(frequencyHz, observerLook.rangeRateKmS) / 1e6).toFixed(4)} MHz
                  </strong>
                </div>
              ) : (
                <p className="hint-text">{t.radioHint}</p>
              )}
              {transmitters.length > 0 ? (
                <label className="window-row">
                  <span>{t.radioTransmitters}</span>
                  <select
                    value=""
                    aria-label={t.radioTransmitters}
                    onChange={(event) => {
                      const hz = Number(event.target.value);
                      if (Number.isFinite(hz) && hz > 0) {
                        onFrequencyChange?.((hz / 1e6).toFixed(3));
                      }
                    }}
                  >
                    <option value="">{t.chooseTransmitter}</option>
                    {transmitters.map((tx, index) => {
                      const hz = tx.downlinkHz ?? tx.uplinkHz;
                      if (!hz) return null;
                      const direction = tx.downlinkHz ? "↓" : "↑";
                      return (
                        <option key={`${index}-${hz}`} value={hz}>
                          {`${tx.mode ?? "?"} ${formatMHz(hz)} ${direction}${tx.description ? ` · ${tx.description}` : ""}`}
                        </option>
                      );
                    })}
                  </select>
                </label>
              ) : null}
            </section>
          ) : null}
        </>
      ) : !collapsed ? (
        <p className="empty-state">{propagatedCount ? t.noSelection : t.noMatches}</p>
      ) : null}
    </PanelSection>
  );
}
