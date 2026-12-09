"use client";

import clsx from "clsx";

import { AVAILABLE_CATALOGS } from "@/lib/dataAccess";
import { LEGEND_CLASSES } from "@/lib/explorer-constants";
import type { Copy, Locale } from "@/lib/i18n";
import { OBJECT_CLASS_COLORS, type ColorMode } from "@/lib/orbit";

type ExplorerLegendProps = {
  t: Copy;
  locale?: Locale;
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
  hasSecondaryTrack?: boolean;
};

const COLOR_MODE_OPTIONS: Array<{ mode: ColorMode; label: keyof Copy }> = [
  { mode: "group", label: "colorByGroup" },
  { mode: "class", label: "colorByClass" },
  { mode: "altitude", label: "colorByAltitude" },
  { mode: "shadow", label: "colorByShadow" }
];

/** Palette the globe uses for the altitude and illumination colour modes. */
const ALTITUDE_LEGEND = [
  { color: "#22d3ee", label: "regimeLeo" },
  { color: "#f59e0b", label: "regimeMeo" },
  { color: "#a855f7", label: "regimeGeo" },
  { color: "#fb7185", label: "regimeHeo" }
] as const satisfies ReadonlyArray<{ color: string; label: keyof Copy }>;

const ILLUMINATION_LEGEND = [
  { color: "#fbbf24", label: "sunlit" },
  { color: "#64748b", label: "eclipsed" }
] as const satisfies ReadonlyArray<{ color: string; label: keyof Copy }>;

export function ExplorerLegend({
  t,
  locale = "en",
  colorMode = "group",
  onColorModeChange,
  hasSecondaryTrack = false
}: ExplorerLegendProps) {
  return (
    <div className="legend" aria-label={t.legend}>
      <div className="legend-head">
        <span className="legend-title">{t.legend}</span>
        <div className="legend-modes" role="group" aria-label={t.colorMode}>
          {COLOR_MODE_OPTIONS.map(({ mode, label }) => (
            <button
              key={mode}
              type="button"
              className={clsx(colorMode === mode && "active")}
              aria-pressed={colorMode === mode}
              title={t[label]}
              onClick={() => onColorModeChange?.(mode)}
            >
              {t[label]}
            </button>
          ))}
        </div>
      </div>
      <ul>
        {colorMode === "class"
          ? LEGEND_CLASSES.map((objectClassKey) => (
              <li key={objectClassKey}>
                <span
                  className="legend-dot"
                  style={{ backgroundColor: OBJECT_CLASS_COLORS[objectClassKey] }}
                  aria-hidden
                />
                {t[objectClassKey]}
              </li>
            ))
          : null}
        {colorMode === "altitude"
          ? ALTITUDE_LEGEND.map(({ color, label }) => (
              <li key={label}>
                <span
                  className="legend-dot"
                  style={{ backgroundColor: color }}
                  aria-hidden
                />
                {t[label]}
              </li>
            ))
          : null}
        {colorMode === "shadow"
          ? ILLUMINATION_LEGEND.map(({ color, label }) => (
              <li key={label}>
                <span
                  className="legend-dot"
                  style={{ backgroundColor: color }}
                  aria-hidden
                />
                {t[label]}
              </li>
            ))
          : null}
        {colorMode === "group"
          ? AVAILABLE_CATALOGS.slice(0, 5).map((catalog) => (
              <li key={catalog.id}>
                <span
                  className="legend-dot"
                  style={{ backgroundColor: catalog.color }}
                  aria-hidden
                />
                {catalog.label[locale]}
              </li>
            ))
          : null}
        <li className="legend-separator" aria-hidden />
        <li>
          <span className="legend-line amber" aria-hidden />
          {t.orbitSunlit}
        </li>
        <li>
          <span className="legend-line eclipse" aria-hidden />
          {t.orbitEclipsed}
        </li>
        {hasSecondaryTrack ? (
          <li>
            <span className="legend-line secondary" aria-hidden />
            {t.secondaryOrbit}
          </li>
        ) : null}
        <li>
          <span className="legend-line pale" aria-hidden />
          {t.groundTrack}
        </li>
        <li>
          <span className="legend-dot observer" aria-hidden />
          {t.observerLocation}
        </li>
      </ul>
    </div>
  );
}
