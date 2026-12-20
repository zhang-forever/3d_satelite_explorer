"use client";

/**
 * Shared observer controls: a preset place picker and (for the sky page) the
 * latitude/longitude, geolocation and minimum-elevation inputs.
 */
import { useId } from "react";

import type { Copy, Locale } from "@/lib/i18n";
import { matchObserverPlace, OBSERVER_PLACES } from "@/lib/places";

type PlaceSelectProps = {
  t: Copy;
  locale: Locale;
  observerLat: number;
  observerLon: number;
  onObserverLatChange: (value: number) => void;
  onObserverLonChange: (value: number) => void;
};

/** Offline city preset picker; typing custom coordinates shows "Custom". */
export function PlaceSelect({
  t,
  locale,
  observerLat,
  observerLon,
  onObserverLatChange,
  onObserverLonChange
}: PlaceSelectProps) {
  const id = useId();
  const activePlace = matchObserverPlace(observerLat, observerLon);
  return (
    <label className="place-row" htmlFor={id}>
      <small>{t.placePreset}</small>
      <select
        id={id}
        value={activePlace?.id ?? ""}
        onChange={(event) => {
          const place = OBSERVER_PLACES.find((item) => item.id === event.target.value);
          if (!place) return;
          onObserverLatChange(place.latitudeDeg);
          onObserverLonChange(place.longitudeDeg);
        }}
      >
        <option value="">{t.customLocation}</option>
        {OBSERVER_PLACES.map((place) => (
          <option key={place.id} value={place.id}>
            {place.name[locale]}
          </option>
        ))}
      </select>
    </label>
  );
}

type ObserverFieldsProps = PlaceSelectProps & {
  minElevationDeg?: number;
  onMinElevationDegChange?: (value: number) => void;
  locating: boolean;
  locationError: string | null;
  onRequestLocation: () => void;
};

export function ObserverFields({
  t,
  locale,
  observerLat,
  observerLon,
  onObserverLatChange,
  onObserverLonChange,
  minElevationDeg,
  onMinElevationDegChange,
  locating,
  locationError,
  onRequestLocation
}: ObserverFieldsProps) {
  return (
    <div className="observer-fields">
      <PlaceSelect
        t={t}
        locale={locale}
        observerLat={observerLat}
        observerLon={observerLon}
        onObserverLatChange={onObserverLatChange}
        onObserverLonChange={onObserverLonChange}
      />
      <div className="observer-row">
        <label>
          <small>{t.latitudeLabel}</small>
          <input
            type="number"
            step={0.0001}
            value={observerLat}
            onChange={(event) => onObserverLatChange(Number(event.target.value))}
          />
        </label>
        <label>
          <small>{t.longitudeLabel}</small>
          <input
            type="number"
            step={0.0001}
            value={observerLon}
            onChange={(event) => onObserverLonChange(Number(event.target.value))}
          />
        </label>
        <button
          type="button"
          className="text-button"
          onClick={onRequestLocation}
          disabled={locating}
          title={t.useMyLocation}
        >
          {locating ? t.locating : t.useMyLocation}
        </button>
      </div>
      {minElevationDeg !== undefined && onMinElevationDegChange ? (
        <label className="window-row">
          <span>{t.minElevation}</span>
          <select
            value={minElevationDeg}
            onChange={(event) => onMinElevationDegChange(Number(event.target.value))}
          >
            {[0, 5, 10, 20, 30].map((deg) => (
              <option key={deg} value={deg}>
                {deg} deg
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {locationError ? <p className="error-text">{locationError}</p> : null}
    </div>
  );
}
