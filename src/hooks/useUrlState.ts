"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { SPEEDS } from "@/lib/explorer-types";
import type { ClassFilter, LoadedGroup } from "@/lib/explorer-types";
import type { ColorMode, OrbitRegime } from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";

import type { FilterOverrides } from "./useExplorerFilters";

/**
 * Shareable explorer state. Every field is optional: an absent or malformed
 * query parameter is silently ignored rather than rejecting the whole link.
 *
 * `t` is omitted while the scene is live so a shared link does not freeze the
 * recipient at the sender's wall clock.
 */
export type UrlExplorerState = {
  /** NORAD catalog number, digits only. */
  sat?: string;
  /** ISO 8601 instant; omitted when the sender was in live mode. */
  t?: string;
  /** Playback multiplier from `SPEEDS` — the value, not the dropdown index. */
  speed?: number;
  color?: ColorMode;
  /** Comma-separated catalog ids. */
  groups?: string[];
  classFilter?: ClassFilter;
  /** Altitude band in km: `min-max`. */
  alt?: [number, number];
  /** Observer `lat,lon` in degrees, clamped to the valid ranges. */
  obs?: [number, number];
  // Filter bands from the rail. Parsed and serialized so shared links keep
  // their filters across sessions.
  regime?: OrbitRegime[];
  sso?: boolean;
  /** Inclination band in degrees: `min-max`. */
  inc?: [number, number];
  /** Launch-year band: `min-max`, with either side open (`2020-`, `-2000`). */
  year?: [number | null, number | null];
};

export type UrlStateHandlers = {
  onSelectSat?: (noradId: string) => void;
  onSceneTime?: (date: Date) => void;
  onSpeed?: (speed: number) => void;
  onColorMode?: (mode: ColorMode) => void;
  onGroups?: (groups: string[]) => void;
  onClassFilter?: (filter: ClassFilter) => void;
  onAltitudeRange?: (minKm: number, maxKm: number) => void;
  onObserver?: (latitudeDeg: number, longitudeDeg: number) => void;
  onRegimes?: (regimes: OrbitRegime[]) => void;
  onSsoOnly?: (value: boolean) => void;
  onInclinationRange?: (minDeg: number, maxDeg: number) => void;
  onYearRange?: (minYear: number | null, maxYear: number | null) => void;
};

export const URL_SYNC_DEBOUNCE_MS = 500;

const COLOR_MODES: readonly ColorMode[] = ["group", "class", "altitude", "shadow"];
const CLASS_FILTERS: readonly ClassFilter[] = ["all", "payload", "debris", "rocket", "unknown"];
const REGIMES: readonly OrbitRegime[] = ["LEO", "MEO", "GEO", "HEO"];

const MAX_ALTITUDE_KM = 100_000;
const MAX_INCLINATION_DEG = 180;
const MIN_YEAR = 1957;
const MAX_YEAR = 2100;

function parseNumber(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Parse a `min-max` pair. `clamp` widens out-of-range values (observer
 * coordinates); otherwise anything outside `[min, max]` or reversed is invalid.
 */
function parsePair(
  value: string | null,
  min: number,
  max: number,
  clampToRange: boolean
): [number, number] | null {
  if (!value) return null;
  const match = /^(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$/.exec(value.trim());
  if (!match) return null;
  let low = Number(match[1]);
  let high = Number(match[2]);
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  if (clampToRange) {
    low = clamp(low, min, max);
    high = clamp(high, min, max);
  } else if (low < min || high > max) {
    return null;
  }
  return low <= high ? [low, high] : null;
}

function parseObserver(value: string | null): [number, number] | null {
  if (!value) return null;
  const [latText, lonText] = value.split(",");
  const latitude = parseNumber(latText ?? null);
  const longitude = parseNumber(lonText ?? null);
  if (latitude === null || longitude === null) return null;
  return [clamp(latitude, -90, 90), clamp(longitude, -180, 180)];
}

/**
 * Launch-year band. Either side may be open — `2020-` (min only), `-2000`
 * (max only) — alongside the usual `min-max`.
 */
function parseYearRange(value: string | null): [number | null, number | null] | null {
  if (!value) return null;
  const match = /^(\d{4})?-(\d{4})?$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const min = match[1] === undefined ? null : Number(match[1]);
  const max = match[2] === undefined ? null : Number(match[2]);
  if (min !== null && (min < MIN_YEAR || min > MAX_YEAR)) return null;
  if (max !== null && (max < MIN_YEAR || max > MAX_YEAR)) return null;
  if (min !== null && max !== null && min > max) return null;
  return [min, max];
}

function parseIsoInstant(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseList<T extends string>(
  value: string | null,
  allowed: readonly T[],
  normalize: (item: string) => string = (item) => item
): T[] | null {
  if (!value) return null;
  const items = value
    .split(",")
    .map((item) => normalize(item.trim()))
    .filter((item): item is T => (allowed as readonly string[]).includes(item));
  return items.length ? items : null;
}

/** Read a query string into shareable state. Never throws; bad values vanish. */
export function parseUrlState(search: string): Partial<UrlExplorerState> {
  const query = search.includes("?") ? search.slice(search.indexOf("?") + 1) : search.replace(/^\?/, "");
  const params = new URLSearchParams(query);
  const state: Partial<UrlExplorerState> = {};

  const sat = params.get("sat");
  if (sat && /^\d{1,9}$/.test(sat)) state.sat = sat;

  const t = parseIsoInstant(params.get("t"));
  if (t) state.t = t;

  const speed = parseNumber(params.get("speed"));
  if (speed !== null && SPEEDS.includes(speed)) state.speed = speed;

  const color = params.get("color");
  if (color && (COLOR_MODES as readonly string[]).includes(color)) state.color = color as ColorMode;

  const groups = params.get("groups");
  if (groups) {
    const ids = groups.split(",").map((id) => id.trim()).filter(Boolean);
    if (ids.length) state.groups = ids;
  }

  const classFilter = params.get("class");
  if (classFilter && (CLASS_FILTERS as readonly string[]).includes(classFilter)) {
    state.classFilter = classFilter as ClassFilter;
  }

  const alt = parsePair(params.get("alt"), 0, MAX_ALTITUDE_KM, false);
  if (alt) state.alt = alt;

  const obs = parseObserver(params.get("obs"));
  if (obs) state.obs = obs;

  const regime = parseList(params.get("regime"), REGIMES, (item) => item.toUpperCase());
  if (regime) state.regime = regime;

  const sso = params.get("sso");
  if (sso === "true" || sso === "1") state.sso = true;
  else if (sso === "false" || sso === "0") state.sso = false;

  const inc = parsePair(params.get("inc"), 0, MAX_INCLINATION_DEG, false);
  if (inc) state.inc = inc;

  const year = parseYearRange(params.get("year"));
  if (year) state.year = year;

  return state;
}

function pairText(pair: [number, number]): string {
  return `${pair[0]}-${pair[1]}`;
}

/** Build a clean query string (no leading `?`) from shareable state. */
export function serializeUrlState(
  state: Partial<UrlExplorerState>,
  options?: { isLive?: boolean }
): string {
  const params = new URLSearchParams();
  if (state.sat) params.set("sat", state.sat);
  if (!options?.isLive && state.t) params.set("t", state.t);
  if (state.speed !== undefined) params.set("speed", String(state.speed));
  if (state.color) params.set("color", state.color);
  if (state.groups?.length) params.set("groups", state.groups.join(","));
  if (state.classFilter) params.set("class", state.classFilter);
  if (state.alt) params.set("alt", pairText(state.alt));
  if (state.obs) params.set("obs", `${state.obs[0]},${state.obs[1]}`);
  if (state.regime?.length) params.set("regime", state.regime.join(","));
  if (state.sso !== undefined) params.set("sso", String(state.sso));
  if (state.inc) params.set("inc", pairText(state.inc));
  if (state.year) params.set("year", `${state.year[0] ?? ""}-${state.year[1] ?? ""}`);
  return params.toString();
}

type UseUrlStateOptions = {
  /** Current state, echoed back into the address bar after a short debounce. */
  state: Partial<UrlExplorerState>;
  isLive?: boolean;
  apply?: UrlStateHandlers;
  /**
   * Gate for the debounced write-back. Returns true once a deep-linked
   * selection has finished restoring; until then the URL must not be
   * overwritten with the still-empty startup state.
   */
  syncReady?: (initial: Partial<UrlExplorerState>) => boolean;
};

/**
 * Reads the URL once after mount (never during render, so hydration matches)
 * and hands the parsed values to `apply`. It never touches localStorage: the
 * caller keeps URL overrides in its own state so stored preferences survive.
 * Later state changes are written back with a debounced `replaceState`, so no
 * history entry is added.
 */
export function useUrlState({
  state,
  isLive = false,
  apply,
  syncReady
}: UseUrlStateOptions): {
  initial: Partial<UrlExplorerState>;
  hydrated: boolean;
} {
  const [initial, setInitial] = useState<Partial<UrlExplorerState>>({});
  const [hydrated, setHydrated] = useState(false);
  const applyRef = useRef(apply);

  useEffect(() => {
    applyRef.current = apply;
  });

  useEffect(() => {
    const parsed = parseUrlState(window.location.search);
    setInitial(parsed);
    setHydrated(true);
    const handlers = applyRef.current;
    if (!handlers) return;
    if (parsed.sat) handlers.onSelectSat?.(parsed.sat);
    if (parsed.t) handlers.onSceneTime?.(new Date(parsed.t));
    if (parsed.speed !== undefined) handlers.onSpeed?.(parsed.speed);
    if (parsed.color) handlers.onColorMode?.(parsed.color);
    if (parsed.groups) handlers.onGroups?.(parsed.groups);
    if (parsed.classFilter) handlers.onClassFilter?.(parsed.classFilter);
    if (parsed.alt) handlers.onAltitudeRange?.(parsed.alt[0], parsed.alt[1]);
    if (parsed.obs) handlers.onObserver?.(parsed.obs[0], parsed.obs[1]);
    if (parsed.regime) handlers.onRegimes?.(parsed.regime);
    if (parsed.sso !== undefined) handlers.onSsoOnly?.(parsed.sso);
    if (parsed.inc) handlers.onInclinationRange?.(parsed.inc[0], parsed.inc[1]);
    if (parsed.year) handlers.onYearRange?.(parsed.year[0], parsed.year[1]);
  }, []);

  const query = serializeUrlState(state, { isLive });
  const ready = !syncReady || syncReady(initial);

  useEffect(() => {
    if (!hydrated || !ready) return;
    const timer = window.setTimeout(() => {
      const next = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", next);
    }, URL_SYNC_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [hydrated, ready, query]);

  return { initial, hydrated };
}

// ---------------------------------------------------------------------------
// Explorer URL sync
// ---------------------------------------------------------------------------

/** Last-resort wait before a deep link that cannot resolve stops gating the URL. */
export const URL_SYNC_FALLBACK_MS = 10_000;

type ExplorerUrlSyncOptions = {
  store: SceneStore;
  sceneTime: Date;
  isLive: boolean;
  /** Playback multiplier (`SPEEDS` value, not the dropdown index). */
  speed: number;
  colorMode: ColorMode;
  selectedId: string | null;
  loadedGroups: Record<string, LoadedGroup>;
  loadingGroups: Record<string, boolean>;
  loadErrors: Record<string, string>;
  classFilter: ClassFilter;
  altitudeMin: number;
  altitudeMax: number;
  observerLat: number;
  observerLon: number;
  regimes: OrbitRegime[];
  ssoOnly: boolean;
  inclinationMin: number;
  inclinationMax: number;
  launchYearMin: number | null;
  launchYearMax: number | null;
  ensureGroupsLoaded: (groups: string[]) => void;
  onSceneTime: (date: Date) => void;
  onSpeedIndex: (index: number) => void;
  onColorMode: (mode: ColorMode) => void;
  onFilters: (overrides: FilterOverrides) => void;
  onObserver: (latitudeDeg: number, longitudeDeg: number) => void;
  onSatellite: (id: string) => void;
};

/**
 * Restore the shared state from the URL once after mount, then write the
 * current state back with a 500 ms debounced `replaceState`.
 *
 * URL values are applied as overrides only. Nothing here writes to
 * localStorage, so a shared link never rewrites the recipient's preferences.
 * A requested satellite is selected (and focused) as soon as the worker has
 * propagated it — not merely when its catalog finishes downloading.
 */
export function useExplorerUrlSync(options: ExplorerUrlSyncOptions) {
  const {
    store, sceneTime, isLive, speed, colorMode, selectedId, loadedGroups,
    loadingGroups, loadErrors,
    classFilter, altitudeMin, altitudeMax, observerLat, observerLon,
    regimes, ssoOnly, inclinationMin, inclinationMax, launchYearMin, launchYearMax,
    ensureGroupsLoaded, onSceneTime, onSpeedIndex, onColorMode, onFilters,
    onObserver, onSatellite
  } = options;
  const pendingSatRef = useRef<string | null>(null);

  useEffect(() => {
    const focusWhenReady = () => {
      const pending = pendingSatRef.current;
      if (!pending || !store.getObject(pending)) return;
      pendingSatRef.current = null;
      onSatellite(pending);
    };
    focusWhenReady();
    return store.subscribe(focusWhenReady);
  }, [store, onSatellite]);

  const apply: UrlStateHandlers = {
    onSelectSat: (id) => {
      pendingSatRef.current = id;
    },
    onSceneTime,
    onSpeed: (value) => {
      const index = SPEEDS.indexOf(value);
      if (index >= 0) onSpeedIndex(index);
    },
    onColorMode,
    onGroups: (groups) => {
      ensureGroupsLoaded(groups);
    },
    onClassFilter: (filter) => onFilters({ classFilter: filter }),
    onAltitudeRange: (minKm, maxKm) => onFilters({ altitudeMin: minKm, altitudeMax: maxKm }),
    onRegimes: (list) => onFilters({ regimes: list }),
    onSsoOnly: (value) => onFilters({ ssoOnly: value }),
    onInclinationRange: (minDeg, maxDeg) =>
      onFilters({ inclinationMin: minDeg, inclinationMax: maxDeg }),
    onYearRange: (minYear, maxYear) =>
      onFilters({ launchYearMin: minYear, launchYearMax: maxYear }),
    onObserver
  };

  const shareState = useMemo<Partial<UrlExplorerState>>(
    () => ({
      sat: selectedId ?? undefined,
      t: sceneTime.toISOString(),
      speed,
      color: colorMode,
      groups: Object.keys(loadedGroups),
      classFilter,
      alt: [altitudeMin, altitudeMax],
      obs: [observerLat, observerLon],
      regime: regimes,
      sso: ssoOnly,
      inc: [inclinationMin, inclinationMax],
      year:
        launchYearMin !== null || launchYearMax !== null
          ? [launchYearMin, launchYearMax]
          : undefined
    }),
    [
      selectedId, sceneTime, speed, colorMode, loadedGroups, classFilter, altitudeMin,
      altitudeMax, observerLat, observerLon, regimes, ssoOnly, inclinationMin,
      inclinationMax, launchYearMin, launchYearMax
    ]
  );

  // A deep link must survive a slow catalog load: hold the debounced write-back
  // until the initial groups settle and the requested satellite is selected.
  // Otherwise the first 500 ms tick strips ?sat=&groups= from the address bar
  // before they have been restored.
  const [syncUnlocked, setSyncUnlocked] = useState(false);
  useEffect(() => {
    if (syncUnlocked) return;
    const timer = window.setTimeout(() => setSyncUnlocked(true), URL_SYNC_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [syncUnlocked, loadingGroups]);

  const syncReady = useCallback(
    (initial: Partial<UrlExplorerState>) => {
      const groups = initial.groups ?? [];
      // A group that is still downloading owns the URL until it settles.
      if (groups.some((id) => loadingGroups[id])) return false;
      if (syncUnlocked) return true;
      const groupsSettled = groups.every(
        (id) => Boolean(loadedGroups[id]) || Boolean(loadErrors[id])
      );
      const satSettled = !initial.sat || selectedId === initial.sat;
      return groupsSettled && satSettled;
    },
    [loadingGroups, loadedGroups, loadErrors, selectedId, syncUnlocked]
  );

  useUrlState({ state: shareState, isLive, apply, syncReady });

  // The address bar only updates after the 500 ms debounce; the share button
  // must always hand out the current state, so serialize on demand.
  const getShareUrl = useCallback(() => {
    if (typeof window === "undefined") return "";
    const query = serializeUrlState(shareState, { isLive });
    return `${window.location.origin}${window.location.pathname}${query ? `?${query}` : ""}`;
  }, [shareState, isLive]);

  return { getShareUrl };
}
