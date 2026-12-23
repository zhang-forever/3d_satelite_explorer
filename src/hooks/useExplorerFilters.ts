"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { AVAILABLE_CATALOGS } from "@/lib/dataAccess";
import {
  ALL_ORBIT_REGIMES,
  CLASS_FILTER_KEY,
  DEFAULT_INCLINATION_MAX,
  DEFAULT_INCLINATION_MIN,
  INC_MAX_KEY,
  INC_MIN_KEY,
  REGIMES_FILTER_KEY,
  RENDER_LIMIT,
  SHOW_DEBRIS_KEY,
  SSO_FILTER_KEY,
  YEAR_MAX_KEY,
  YEAR_MIN_KEY
} from "@/lib/explorer-types";
import type { ClassFilter, RecordMeta } from "@/lib/explorer-types";
import type { OrbitRegime } from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";

import { usePersistentState } from "./usePersistentState";

function clampNumber(value: number, min: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

/** URL-supplied values that temporarily outrank the stored preferences. */
export type FilterOverrides = Partial<{
  classFilter: ClassFilter;
  showDebris: boolean;
  altitudeMin: number;
  altitudeMax: number;
  regimes: OrbitRegime[];
  ssoOnly: boolean;
  inclinationMin: number;
  inclinationMax: number;
  launchYearMin: number | null;
  launchYearMax: number | null;
}>;

/**
 * Search / class / debris / altitude / regime / inclination / launch-year
 * filters.
 *
 * The values live in React (they are user input), but the 16k-object pass that
 * applies them runs in `sceneStore` over typed arrays — never in a render.
 * Search stays independent of the other filters so a hidden object can still
 * be found and selected.
 *
 * URL parameters arrive through `applyUrlFilters`: they are kept as overrides
 * so a shared link never rewrites the stored preferences. Touching the matching
 * control drops that override (the explicit choice wins from then on).
 */
export function useExplorerFilters(
  store: SceneStore,
  recordMeta: readonly RecordMeta[] = []
) {
  const [query, setQuery] = useState("");
  const [renderLimit, setRenderLimit] = useState(RENDER_LIMIT);
  const [storedClassFilter, setStoredClassFilter] = usePersistentState<ClassFilter>(
    CLASS_FILTER_KEY, "all"
  );
  const [storedShowDebris, setStoredShowDebris] = usePersistentState(SHOW_DEBRIS_KEY, true);
  const [storedRegimes, setStoredRegimes] = usePersistentState<OrbitRegime[]>(
    REGIMES_FILTER_KEY, ALL_ORBIT_REGIMES
  );
  const [storedSsoOnly, setStoredSsoOnly] = usePersistentState(SSO_FILTER_KEY, false);
  const [storedInclinationMin, setStoredInclinationMin] = usePersistentState(
    INC_MIN_KEY, DEFAULT_INCLINATION_MIN
  );
  const [storedInclinationMax, setStoredInclinationMax] = usePersistentState(
    INC_MAX_KEY, DEFAULT_INCLINATION_MAX
  );
  const [storedYearMin, setStoredYearMin] = usePersistentState<number | null>(YEAR_MIN_KEY, null);
  const [storedYearMax, setStoredYearMax] = usePersistentState<number | null>(YEAR_MAX_KEY, null);
  const [altitudeMin, setAltitudeMin] = useState(0);
  const [altitudeMax, setAltitudeMax] = useState(42000);
  const [overrides, setOverrides] = useState<FilterOverrides>({});

  const classFilter = overrides.classFilter ?? storedClassFilter;
  const showDebris = overrides.showDebris ?? storedShowDebris;
  const regimes = overrides.regimes ?? storedRegimes;
  const ssoOnly = overrides.ssoOnly ?? storedSsoOnly;
  const inclinationMin = overrides.inclinationMin ?? storedInclinationMin;
  const inclinationMax = overrides.inclinationMax ?? storedInclinationMax;
  // `null` is a real override (an open-ended URL band), so only `undefined`
  // means "use the stored preference".
  const launchYearMin = overrides.launchYearMin !== undefined
    ? overrides.launchYearMin
    : storedYearMin;
  const launchYearMax = overrides.launchYearMax !== undefined
    ? overrides.launchYearMax
    : storedYearMax;
  const effectiveAltitudeMin = overrides.altitudeMin ?? altitudeMin;
  const effectiveAltitudeMax = overrides.altitudeMax ?? altitudeMax;

  const clearOverride = useCallback((key: keyof FilterOverrides) => {
    setOverrides((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const applyUrlFilters = useCallback((next: FilterOverrides) => {
    setOverrides((current) => ({ ...current, ...next }));
  }, []);

  const debrisGroupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const catalog of AVAILABLE_CATALOGS) {
      if (catalog.includesDebris) ids.add(catalog.id);
    }
    return ids;
  }, []);

  const availableLaunchYears = useMemo(() => {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const meta of recordMeta) {
      if (meta.launchYear === null) continue;
      if (meta.launchYear < min) min = meta.launchYear;
      if (meta.launchYear > max) max = meta.launchYear;
    }
    return Number.isFinite(min) ? { min, max } : null;
  }, [recordMeta]);

  useEffect(() => {
    store.setFilters({
      query,
      classFilter,
      showDebris,
      altitudeMin: effectiveAltitudeMin,
      altitudeMax: effectiveAltitudeMax,
      regimes,
      ssoOnly,
      inclinationMin,
      inclinationMax,
      launchYearMin,
      launchYearMax,
      debrisGroupIds,
      renderLimit
    });
  }, [
    store, query, renderLimit, classFilter, showDebris, effectiveAltitudeMin, effectiveAltitudeMax,
    regimes, ssoOnly, inclinationMin, inclinationMax, launchYearMin, launchYearMax, debrisGroupIds
  ]);

  const setClassFilter = (value: ClassFilter) => {
    clearOverride("classFilter");
    setStoredClassFilter(value);
  };
  const setShowDebris = (value: boolean) => {
    clearOverride("showDebris");
    setStoredShowDebris(value);
  };
  const toggleRegime = (regime: OrbitRegime) => {
    clearOverride("regimes");
    setStoredRegimes((current) =>
      current.includes(regime)
        ? current.filter((item) => item !== regime)
        : [...current, regime]);
  };
  const setSsoOnly = (value: boolean) => {
    clearOverride("ssoOnly");
    setStoredSsoOnly(value);
  };

  const updateAltitudeMin = (value: number) => {
    clearOverride("altitudeMin");
    const next = clampNumber(value, 0, 100_000);
    setAltitudeMin(next);
    setAltitudeMax((current) => Math.max(current, next));
  };
  const updateAltitudeMax = (value: number) => {
    clearOverride("altitudeMax");
    const next = clampNumber(value, 0, 100_000);
    setAltitudeMax(next);
    setAltitudeMin((current) => Math.min(current, next));
  };
  const updateInclinationMin = (value: number) => {
    clearOverride("inclinationMin");
    const next = clampNumber(value, 0, 180);
    setStoredInclinationMin(next);
    setStoredInclinationMax((current) => Math.max(current, next));
  };
  const updateInclinationMax = (value: number) => {
    clearOverride("inclinationMax");
    const next = clampNumber(value, 0, 180);
    setStoredInclinationMax(next);
    setStoredInclinationMin((current) => Math.min(current, next));
  };
  const updateLaunchYearMin = (value: number | null) => {
    clearOverride("launchYearMin");
    setStoredYearMin(value);
    if (value !== null) setStoredYearMax((current) => (current !== null && current < value ? value : current));
  };
  const updateLaunchYearMax = (value: number | null) => {
    clearOverride("launchYearMax");
    setStoredYearMax(value);
    if (value !== null) setStoredYearMin((current) => (current !== null && current > value ? value : current));
  };

  const resetFilters = useCallback(() => {
    setRenderLimit(RENDER_LIMIT);
    setQuery("");
    setOverrides({});
    setStoredClassFilter("all");
    setStoredShowDebris(true);
    setStoredRegimes(ALL_ORBIT_REGIMES);
    setStoredSsoOnly(false);
    setStoredInclinationMin(DEFAULT_INCLINATION_MIN);
    setStoredInclinationMax(DEFAULT_INCLINATION_MAX);
    setStoredYearMin(null);
    setStoredYearMax(null);
    setAltitudeMin(0);
    setAltitudeMax(42000);
  }, [
    setStoredClassFilter, setStoredShowDebris, setStoredRegimes, setStoredSsoOnly,
    setStoredInclinationMin, setStoredInclinationMax, setStoredYearMin, setStoredYearMax
  ]);

  return {
    renderLimit,
    setRenderLimit,
    query,
    setQuery,
    classFilter,
    setClassFilter,
    showDebris,
    setShowDebris,
    altitudeMin: effectiveAltitudeMin,
    altitudeMax: effectiveAltitudeMax,
    updateAltitudeMin,
    updateAltitudeMax,
    regimes,
    toggleRegime,
    ssoOnly,
    setSsoOnly,
    inclinationMin,
    inclinationMax,
    updateInclinationMin,
    updateInclinationMax,
    launchYearMin,
    launchYearMax,
    updateLaunchYearMin,
    updateLaunchYearMax,
    availableLaunchYears,
    resetFilters,
    applyUrlFilters,
    debrisGroupIds
  };
}

export type ExplorerFilters = ReturnType<typeof useExplorerFilters>;
