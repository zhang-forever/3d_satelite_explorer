import type { CatalogDefinition } from "@/lib/catalogs";
import type { ColorMode, ObjectClass, OmmRecord, OrbitRegime } from "@/lib/orbit";

export type { ColorMode };

/** Catalog metadata as returned by `/api/catalogs`, merged with the static list. */
export type CatalogSummary = CatalogDefinition & {
  cachedCount: number;
  fetchedAt: string | null;
  checkedAt?: string | null;
  sourceUpdatedAt: string | null;
  stale: boolean;
  error: string | null;
};

/** A catalog whose records have been fetched and are part of the scene. */
export type LoadedGroup = {
  catalog: CatalogDefinition;
  records: OmmRecord[];
  fetchedAt: string | null;
  checkedAt?: string | null;
  sourceUpdatedAt: string | null;
  stale: boolean;
  cacheState: string;
  error: string | null;
  /** `bundled` means the server served the snapshot shipped with the app. */
  source?: "live" | "bundled";
};

/** Everything the renderer needs about an object but that never changes. */
export type RecordMeta = {
  id: string;
  name: string;
  objectId: string | null;
  noradId: string;
  epoch: string;
  objectType: ObjectClass;
  groupId: string;
  /** Static filter dimensions, computed once per record set. */
  regime: OrbitRegime;
  inclinationDeg: number;
  isSso: boolean;
  launchYear: number | null;
  /** Midpoint of the perigee/apogee band, km; feeds the catalog histogram. */
  meanAltitudeKm?: number | null;
};

/** A catalog record row tagged with where it was loaded from. */
export type IndexedRecord = {
  groupId: string;
  record: OmmRecord;
  catalog: CatalogDefinition;
};

/** Typed-array reply from the propagation worker. */
export type PropagationSnapshot = {
  requestId: number;
  version: number;
  atMs: number;
  scene: Float32Array;
  ecf: Float32Array;
  /** Earth-fixed scene-basis velocity, three floats per object. */
  sceneVel?: Float32Array;
  geo: Float32Array;
  speed: Float32Array;
  flags: Uint8Array;
  /** Conical shadow light fraction, `0` umbra … `255` full sunlight. */
  light?: Uint8Array;
  /** Echo of the request's discontinuity flag (WP1). */
  reset?: boolean;
};

/** Simulated clock anchor written by the playback clock every tick. */
export type ClockAnchor = { sceneMs: number; perfMs: number };

/** Filter values the scene store needs to build its visibility mask. */
export type ClassFilter = "all" | ObjectClass;

export type SceneFilters = {
  query: string;
  classFilter: ClassFilter;
  showDebris: boolean;
  altitudeMin: number;
  altitudeMax: number;
  /** Orbit regimes to keep visible; an empty list hides everything. */
  regimes: OrbitRegime[];
  ssoOnly: boolean;
  inclinationMin: number;
  inclinationMax: number;
  /** `null` disables that bound; unknown launch years fail once one is set. */
  launchYearMin: number | null;
  launchYearMax: number | null;
  /** Catalog ids whose objects are treated as debris (hidden by `showDebris`). */
  debrisGroupIds: ReadonlySet<string>;
  renderLimit: number;
};

export type SceneCounts = { indexedCount: number; visibleCount: number };

/** Worker buffers handed back to the propagation worker after a snapshot. */
export type RecycleBuffers = {
  scene: Float32Array;
  sceneVel?: Float32Array;
  ecf: Float32Array;
  geo: Float32Array;
  speed: Float32Array;
  flags: Uint8Array;
  light?: Uint8Array;
};

/**
 * Everything the globe needs to place objects between two worker snapshots:
 * the two reply instants and the render clock that walks from A towards B.
 *
 * This is a ref, not React state: the worker hook swaps the endpoints in the
 * same synchronous block that mutates the pooled objects, so a pick or a debug
 * read can never combine one reply's positions with another reply's instants.
 */
export type MotionFrame = {
  current: {
    /** Instant of the previous reply (endpoint A). */
    a: number;
    /** Instant of the latest reply (endpoint B). */
    b: number;
    clock: { current: ClockAnchor };
  };
};

export type CollapsiblePanelId =
  | "catalogs"
  | "filters"
  | "analysis"
  | "selected"
  | "status"
  | "watchlist";

export type AnalysisTab = "rendezvous" | "passes" | "sky" | "tonight";

/** One page of the left rail. Exactly one drawer is open at a time. */
export type DrawerId =
  | "catalogs"
  | "search"
  | "filters"
  | "analysis"
  | "watchlist"
  | "status"
  | "tools";

// ---------------------------------------------------------------------------
// Constants shared by the explorer UI and its hooks.
// ---------------------------------------------------------------------------

export const RENDER_LIMIT = 30000;
/** Negative entries play in reverse. Keep `DEFAULT_SPEED_INDEX` on `1`. */
export const SPEEDS = [-600, -60, -10, -1, 0, 1, 10, 60, 600];
export const DEFAULT_SPEED_INDEX = 5;

export const ALL_ORBIT_REGIMES: OrbitRegime[] = ["LEO", "MEO", "GEO", "HEO"];
export const DEFAULT_INCLINATION_MIN: number = 0;
export const DEFAULT_INCLINATION_MAX: number = 180;

/** The timeline slider covers +/-24 h around its anchor before re-centering. */
export const TIMELINE_RANGE_HOURS = 24;
/** Extrapolating further than this from the loaded median epoch warns. */
export const EPOCH_WARNING_MS = 14 * 86_400_000;
export const CATALOG_SHORTCUT_KEYS = [
  "1", "2", "3", "4", "5", "6", "7", "8", "9", "0",
  "q", "w", "e", "r", "t", "y", "u", "i"
];

// localStorage keys for the persisted UI preferences.
export const WATCHLIST_KEY = "orbital-field:watchlist";
export const LOCALE_KEY = "orbital-field:locale";
export const DRAWER_KEY = "orbital-field:drawer";
export const RIGHT_RAIL_KEY = "orbital-field:right-rail";
export const AUTO_ROTATE_KEY = "orbital-field:auto-rotate";
export const CLASS_FILTER_KEY = "orbital-field:class-filter";
export const SHOW_DEBRIS_KEY = "orbital-field:show-debris";
export const COLOR_MODE_KEY = "orbital-field:color-mode";
export const VISIBLE_PASSES_ONLY_KEY = "orbital-field:visible-passes-only";
export const REGIMES_FILTER_KEY = "orbital-field:regimes";
export const SSO_FILTER_KEY = "orbital-field:sso-only";
export const INC_MIN_KEY = "orbital-field:inclination-min";
export const INC_MAX_KEY = "orbital-field:inclination-max";
export const YEAR_MIN_KEY = "orbital-field:launch-year-min";
export const YEAR_MAX_KEY = "orbital-field:launch-year-max";
export const OBSERVER_LAT_KEY = "orbital-field:observer-lat";
export const OBSERVER_LON_KEY = "orbital-field:observer-lon";
export const MIN_ELEVATION_KEY = "orbital-field:min-elevation";
export const PASS_WINDOW_KEY = "orbital-field:pass-window";
export const RADIO_FREQ_KEY = "orbital-field:radio-freq";
export const PASS_ALERTS_KEY = "orbital-field:pass-alerts";
export const NIGHT_MODE_KEY = "orbital-field:night-mode";

/** Watchlist pass-reminder rule; stored as one object under PASS_ALERTS_KEY. */
export type PassAlertRule = { enabled: boolean; leadMinutes: number };
/** Stable reference required as the `usePersistentState` default. */
export const DEFAULT_PASS_ALERT_RULE: PassAlertRule = { enabled: false, leadMinutes: 10 };

// Derived-work cadence. The scene clock ticks at 1 Hz, but neither the full
// 48 h pass list nor a freshly sampled orbit needs recomputing that often —
// they only care about the minute / few seconds respectively.
export const TRACK_TICK_MS = 5_000;
export const PASSES_TICK_MS = 60_000;
// The server lets an upstream CelesTrak fetch run for 60 s; leave margin so
// its timeout/error reaches the client before this request is aborted.
export const DATA_REQUEST_TIMEOUT_MS = 75_000;

/** Stable reference required as the `usePersistentState` default. */
export const EMPTY_WATCHLIST: string[] = [];

export const LEGEND_CLASSES: ObjectClass[] = ["payload", "debris", "rocket", "unknown"];
