/**
 * External, non-React home for the high-frequency propagation data.
 *
 * The worker delivers one snapshot per second. Writing it into React state
 * re-rendered the whole shell (and any 16k-object loop in the render path);
 * this store instead owns the typed arrays, the visibility mask and the slot →
 * record mapping. `GlobeScene` reads the arrays straight into GPU buffers from
 * a subscription, and React only subscribes to the few numbers a panel shows.
 */
import { PROPAGATION_SHADOW, PROPAGATION_VALID, type PropagatedObject } from "@/lib/orbit";
import { ALL_ORBIT_REGIMES, DEFAULT_INCLINATION_MAX, DEFAULT_INCLINATION_MIN, RENDER_LIMIT } from "@/lib/explorer-types";

import type {
  PropagationSnapshot,
  RecordMeta,
  SceneCounts,
  SceneFilters
} from "@/lib/explorer-types";
import type { OrbitRegime } from "@/lib/orbit";

/** Worker slot pair plus the flags that say whether endpoint A is real. */
type Slot = {
  scene: Float32Array;
  vel: Float32Array;
  flags: Uint8Array;
  light: Uint8Array;
};

/** Regime membership as a bitmask so the visibility pass stays branch-light. */
const REGIME_BITS: Record<OrbitRegime, number> = { LEO: 1, MEO: 2, GEO: 4, HEO: 8 };

function regimeMask(regimes: readonly OrbitRegime[]) {
  let mask = 0;
  for (const regime of regimes) mask |= REGIME_BITS[regime];
  return mask;
}

function sameRegimes(left: readonly OrbitRegime[], right: readonly OrbitRegime[]) {
  return left.length === right.length && left.every((regime, index) => regime === right[index]);
}

/**
 * Rank used to order search hits: exact identifiers first, then name prefixes,
 * word starts, substrings and finally identifier substrings. Lower is better.
 */
const SEARCH_RANK_COUNT = 7;

function wordStartIndex(text: string, needle: string): number {
  let from = 0;
  while (from <= text.length - needle.length) {
    const index = text.indexOf(needle, from);
    if (index < 0) return -1;
    if (index === 0 || !/[a-z0-9]/.test(text[index - 1])) return index;
    from = index + 1;
  }
  return -1;
}

function searchRank(
  needle: string,
  noradId: string,
  nameKey: string,
  objectIdKey: string
): number {
  if (noradId === needle) return 0;
  if (nameKey === needle) return 1;
  if (nameKey.startsWith(needle)) return 2;
  if (objectIdKey && objectIdKey.startsWith(needle)) return 3;
  if (wordStartIndex(nameKey, needle) >= 0) return 4;
  if (nameKey.includes(needle)) return 5;
  if (noradId.includes(needle) || (objectIdKey && objectIdKey.includes(needle))) return 6;
  return -1;
}

const DEFAULT_SCENE_FILTERS: SceneFilters = {
  query: "",
  classFilter: "all",
  showDebris: true,
  altitudeMin: 0,
  altitudeMax: 42000,
  regimes: ALL_ORBIT_REGIMES,
  ssoOnly: false,
  inclinationMin: DEFAULT_INCLINATION_MIN,
  inclinationMax: DEFAULT_INCLINATION_MAX,
  launchYearMin: null,
  launchYearMax: null,
  debrisGroupIds: new Set<string>(),
  renderLimit: RENDER_LIMIT
};

function emptySlot(length: number): Slot {
  return {
    scene: new Float32Array(length * 3),
    vel: new Float32Array(length * 3),
    flags: new Uint8Array(length),
    light: new Uint8Array(length).fill(255)
  };
}

/** Binary fallback for fixtures that predate the conical-shadow `light` array. */
function lightFromFlags(flags: Uint8Array, length: number) {
  const light = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    light[i] = (flags[i] & PROPAGATION_SHADOW) !== 0 ? 0 : 255;
  }
  return light;
}

function createView(meta: RecordMeta): PropagatedObject {
  return {
    id: meta.id,
    name: meta.name,
    objectId: meta.objectId,
    noradId: meta.noradId,
    epoch: meta.epoch,
    latitude: 0,
    longitude: 0,
    altitudeKm: 0,
    speedKmS: 0,
    positionKm: { x: 0, y: 0, z: 0 },
    scene: { x: 0, y: 0, z: 0 },
    sceneVel: { x: 0, y: 0, z: 0 },
    prevScene: { x: 0, y: 0, z: 0 },
    prevSceneVel: { x: 0, y: 0, z: 0 },
    error: null,
    objectType: meta.objectType,
    groupId: meta.groupId,
    inShadow: false,
    light: 1
  };
}

export class SceneStore {
  private listeners = new Set<() => void>();
  private version = 0;
  private snapshotPerfMs = 0;
  private counts: SceneCounts = { indexedCount: 0, visibleCount: 0 };

  private recordMeta: RecordMeta[] = [];
  /** Precomputed lowercase search fields per record index. */
  private nameKeys: string[] = [];
  private objectIdKeys: string[] = [];
  private idToRecordIndex = new Map<string, number>();
  /** Lazily materialised plain objects; one per record, mutated in place. */
  private views: PropagatedObject[] = [];

  private filters: SceneFilters = DEFAULT_SCENE_FILTERS;

  /** Main-thread copies of the worker's two lookahead snapshots (A and B). */
  private slots: [Slot, Slot] = [emptySlot(0), emptySlot(0)];
  private aIndex = 0;
  private bIndex = 0;
  private hasData = false;
  private length = 0;
  private tA = 0;
  private tB = 0;

  private geo = new Float32Array(0);
  private ecf = new Float32Array(0);
  private speed = new Float32Array(0);

  /** Compact visibility state; recomputed outside React. */
  private mask: Uint8Array = new Uint8Array(0);
  /** Data-independent filters (everything except search and altitude). */
  private filterMask: Uint8Array = new Uint8Array(0);
  private slotsByVisibility: Int32Array = new Int32Array(0);
  private visibleCount = 0;
  /** Reused array handed to the renderer; its entries are the pooled views. */
  private visibleViews: PropagatedObject[] = [];
  /** Version at which `visibleViews` / `visibleMetaRows` were last synced. */
  private viewsSyncedVersion = -1;
  private visibleMetaRows: RecordMeta[] = [];

  // -- useSyncExternalStore contract ---------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = () => this.version;

  /** A stable object that only changes when the counts do. */
  getCounts = (): SceneCounts => this.counts;

  getSnapshotPerfMs() {
    return this.snapshotPerfMs;
  }

  get totalCount() {
    return this.length;
  }

  /** `1` at the record index of every visible object, `0` otherwise. */
  get visibleMask(): Uint8Array {
    return this.mask;
  }

  /** Visible slot → record index (the instance order the GPU packed). */
  get slotToRecordIndex(): Int32Array {
    return this.slotsByVisibility;
  }

  get visible() {
    return this.visibleCount;
  }

  /** Motion segment instants stamped with the latest GPU write. */
  getMotion(): { a: number; b: number } {
    return { a: this.tA, b: this.tB };
  }

  private notify() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  private updateCounts() {
    const indexedCount = this.length;
    if (
      this.counts.indexedCount !== indexedCount ||
      this.counts.visibleCount !== this.visibleCount
    ) {
      this.counts = { indexedCount, visibleCount: this.visibleCount };
    }
  }

  // -- catalog records ------------------------------------------------------

  /**
   * Point the store at a new record set. Record order is the worker's index
   * order, so every typed array and view is aligned by construction.
   *
   * Telemetry for records that survive a reload (e.g. unloading one catalog
   * while another shares a NORAD id) is transplanted by id, so the globe keeps
   * showing them until the worker replies for the new version.
   */
  setCatalogRecords(recordMeta: RecordMeta[]) {
    const oldMeta = this.recordMeta;
    const oldIndex = this.idToRecordIndex;
    const oldLength = this.length;
    const oldHasData = this.hasData;
    const oldSlot = this.slots[this.bIndex];
    const oldGeo = this.geo;
    const oldEcf = this.ecf;
    const oldSpeed = this.speed;

    // A background refresh usually re-delivers the same records in the same
    // order. Rebuilding 16k views and fresh arrays for that is pure GC churn
    // (and a visible long task), so keep the data and only re-stamp the metadata.
    const sameShape =
      recordMeta.length === oldLength &&
      recordMeta.every((meta, index) => oldMeta[index]?.id === meta.id);
    if (sameShape) {
      this.recordMeta = recordMeta;
      for (let i = 0; i < recordMeta.length; i += 1) {
        const meta = recordMeta[i];
        this.nameKeys[i] = meta.name.toLowerCase();
        this.objectIdKeys[i] = (meta.objectId ?? "").toLowerCase();
        const view = this.views[i];
        view.name = meta.name;
        view.objectId = meta.objectId;
        view.noradId = meta.noradId;
        view.epoch = meta.epoch;
        view.objectType = meta.objectType;
        view.groupId = meta.groupId;
      }
      this.recomputeVisibility(this.filters.query.trim().toLowerCase());
      this.notify();
      return;
    }

    this.recordMeta = recordMeta;
    this.nameKeys = new Array(recordMeta.length);
    this.objectIdKeys = new Array(recordMeta.length);
    this.idToRecordIndex = new Map();
    this.views = new Array(recordMeta.length);
    this.length = recordMeta.length;
    // Fresh arrays make the by-id transplant below safe even when records were
    // reordered; a catalog reload is rare enough that the allocation is cheap.
    this.slots = [emptySlot(this.length), emptySlot(this.length)];
    this.geo = new Float32Array(this.length * 3);
    this.ecf = new Float32Array(this.length * 3);
    this.speed = new Float32Array(this.length);
    this.mask = new Uint8Array(this.length);
    this.filterMask = new Uint8Array(this.length);
    this.slotsByVisibility = new Int32Array(this.length);
    this.visibleViews = [];

    const slot = this.slots[0];
    let carried = 0;
    for (let i = 0; i < recordMeta.length; i += 1) {
      const meta = recordMeta[i];
      this.nameKeys[i] = meta.name.toLowerCase();
      this.objectIdKeys[i] = (meta.objectId ?? "").toLowerCase();
      this.idToRecordIndex.set(meta.id, i);
      this.views[i] = createView(meta);

      const from = oldIndex.get(meta.id);
      if (
        oldHasData &&
        from !== undefined &&
        from < oldLength &&
        (oldSlot.flags[from] & PROPAGATION_VALID) !== 0
      ) {
        const a3 = from * 3;
        const b3 = i * 3;
        slot.scene[b3] = this.slots[1].scene[b3] = oldSlot.scene[a3];
        slot.scene[b3 + 1] = this.slots[1].scene[b3 + 1] = oldSlot.scene[a3 + 1];
        slot.scene[b3 + 2] = this.slots[1].scene[b3 + 2] = oldSlot.scene[a3 + 2];
        slot.vel[b3] = this.slots[1].vel[b3] = oldSlot.vel[a3];
        slot.vel[b3 + 1] = this.slots[1].vel[b3 + 1] = oldSlot.vel[a3 + 1];
        slot.vel[b3 + 2] = this.slots[1].vel[b3 + 2] = oldSlot.vel[a3 + 2];
        slot.flags[i] = this.slots[1].flags[i] = oldSlot.flags[from];
        slot.light[i] = this.slots[1].light[i] = oldSlot.light[from];
        this.geo[b3] = oldGeo[a3];
        this.geo[b3 + 1] = oldGeo[a3 + 1];
        this.geo[b3 + 2] = oldGeo[a3 + 2];
        this.ecf[b3] = oldEcf[a3];
        this.ecf[b3 + 1] = oldEcf[a3 + 1];
        this.ecf[b3 + 2] = oldEcf[a3 + 2];
        this.speed[i] = oldSpeed[from];
        carried += 1;
      }
    }

    this.aIndex = 0;
    this.bIndex = 0;
    this.tA = 0;
    this.tB = 0;
    this.hasData = carried > 0;
    this.recomputeVisibility(this.filters.query.trim().toLowerCase());
    this.notify();
  }

  // -- worker snapshots -----------------------------------------------------

  /**
   * Copy a transferred reply into the reusable main-thread slots. A `.set()`
   * into pooled arrays is a zero-allocation memcpy, which frees the worker's
   * buffers for immediate recycling.
   */
  applyWorkerSnapshot(snapshot: PropagationSnapshot, reset = false) {
    if (this.length !== snapshot.flags.length) {
      // A reply for a record set we no longer have; the worker hook also drops
      // these by version, so this is only a safety net.
      return;
    }
    const target = this.bIndex === 0 ? 1 : 0;
    const slot = this.slots[target];
    slot.scene.set(snapshot.scene);
    if (snapshot.sceneVel) slot.vel.set(snapshot.sceneVel);
    else slot.vel.fill(0);
    slot.flags.set(snapshot.flags);
    if (snapshot.light) slot.light.set(snapshot.light);
    else slot.light.set(lightFromFlags(snapshot.flags, this.length));
    this.geo.set(snapshot.geo);
    this.ecf.set(snapshot.ecf);
    this.speed.set(snapshot.speed);

    this.tA = reset || !this.hasData ? snapshot.atMs : this.tB;
    this.tB = snapshot.atMs;
    this.aIndex = reset || !this.hasData ? target : this.bIndex;
    this.bIndex = target;
    this.hasData = true;
    this.snapshotPerfMs = performance.now();

    this.recomputeVisibility(this.filters.query.trim().toLowerCase());
    this.notify();
  }

  // -- filters & visibility -------------------------------------------------

  setFilters(next: Partial<SceneFilters>) {
    const merged = { ...this.filters, ...next };
    const changed =
      merged.query !== this.filters.query ||
      merged.classFilter !== this.filters.classFilter ||
      merged.showDebris !== this.filters.showDebris ||
      merged.altitudeMin !== this.filters.altitudeMin ||
      merged.altitudeMax !== this.filters.altitudeMax ||
      !sameRegimes(merged.regimes, this.filters.regimes) ||
      merged.ssoOnly !== this.filters.ssoOnly ||
      merged.inclinationMin !== this.filters.inclinationMin ||
      merged.inclinationMax !== this.filters.inclinationMax ||
      merged.launchYearMin !== this.filters.launchYearMin ||
      merged.launchYearMax !== this.filters.launchYearMax ||
      merged.debrisGroupIds !== this.filters.debrisGroupIds ||
      merged.renderLimit !== this.filters.renderLimit;
    this.filters = merged;
    if (!changed) return;
    this.recomputeVisibility(merged.query.trim().toLowerCase());
    this.notify();
  }

  /**
   * One compact pass over the typed arrays — never over plain objects, never
   * from a React render. Runs on filter changes and on every new reply (the
   * altitude gate reads the lookahead height, which is accurate enough).
   */
  private recomputeVisibility(needle: string) {
    const {
      classFilter, showDebris, altitudeMin, altitudeMax, debrisGroupIds, renderLimit,
      ssoOnly, inclinationMin, inclinationMax, launchYearMin, launchYearMax
    } = this.filters;
    const regimes = regimeMask(this.filters.regimes);
    const yearBounded = launchYearMin !== null || launchYearMax !== null;
    const mask = this.mask;
    const filterMask = this.filterMask;
    const slots = this.slotsByVisibility;
    const slotB = this.slots[this.bIndex];
    const hasData = this.hasData;
    const meta = this.recordMeta;
    const nameKeys = this.nameKeys;
    const objectIdKeys = this.objectIdKeys;
    const geo = this.geo;
    let count = 0;

    for (let i = 0; i < this.length; i += 1) {
      const info = meta[i];
      let kept = true;
      if (!showDebris) {
        if (info.objectType === "debris" || debrisGroupIds.has(info.groupId)) kept = false;
      }
      if (kept && classFilter !== "all" && info.objectType !== classFilter) kept = false;
      if (kept && (regimes & REGIME_BITS[info.regime]) === 0) kept = false;
      if (kept && ssoOnly && !info.isSso) kept = false;
      if (kept && (info.inclinationDeg < inclinationMin || info.inclinationDeg > inclinationMax)) {
        kept = false;
      }
      if (kept && yearBounded) {
        if (info.launchYear === null) kept = false;
        else if (launchYearMin !== null && info.launchYear < launchYearMin) kept = false;
        else if (launchYearMax !== null && info.launchYear > launchYearMax) kept = false;
      }
      filterMask[i] = kept ? 1 : 0;
      if (!kept) {
        mask[i] = 0;
        continue;
      }

      let visible = hasData && (slotB.flags[i] & PROPAGATION_VALID) !== 0;
      if (
        visible &&
        needle &&
        !nameKeys[i].includes(needle) &&
        !meta[i].noradId.includes(needle) &&
        !objectIdKeys[i].includes(needle)
      ) {
        visible = false;
      }
      if (visible) {
        const altitude = geo[i * 3 + 2];
        if (altitude < altitudeMin || altitude > altitudeMax) visible = false;
      }
      // Keep walking after the render limit so `mask`/`filterMask` stay exact
      // for every record; only the draw slots stop growing.
      const drawn = visible && count < renderLimit;
      mask[i] = drawn ? 1 : 0;
      if (drawn) {
        slots[count] = i;
        count += 1;
      }
    }

    this.visibleCount = count;
    this.visibleViews.length = count;
    this.updateCounts();
  }

  // -- selectors ------------------------------------------------------------

  /** Fill one pooled view from the current B snapshot (and A for prev). */
  private syncView(index: number): PropagatedObject {
    const view = this.views[index];
    const meta = this.recordMeta[index];
    const b = this.slots[this.bIndex];
    const a = this.slots[this.aIndex];
    const i3 = index * 3;
    view.name = meta.name;
    view.objectId = meta.objectId;
    view.noradId = meta.noradId;
    view.epoch = meta.epoch;
    view.objectType = meta.objectType;
    view.groupId = meta.groupId;
    view.latitude = this.geo[i3];
    view.longitude = this.geo[i3 + 1];
    view.altitudeKm = this.geo[i3 + 2];
    view.speedKmS = this.speed[index];
    view.positionKm.x = this.ecf[i3];
    view.positionKm.y = this.ecf[i3 + 1];
    view.positionKm.z = this.ecf[i3 + 2];
    view.scene.x = b.scene[i3];
    view.scene.y = b.scene[i3 + 1];
    view.scene.z = b.scene[i3 + 2];
    (view.sceneVel ??= { x: 0, y: 0, z: 0 }).x = b.vel[i3];
    view.sceneVel!.y = b.vel[i3 + 1];
    view.sceneVel!.z = b.vel[i3 + 2];
    const prev = (view.prevScene ??= { x: 0, y: 0, z: 0 });
    const prevVel = (view.prevSceneVel ??= { x: 0, y: 0, z: 0 });
    if ((a.flags[index] & PROPAGATION_VALID) !== 0) {
      prev.x = a.scene[i3];
      prev.y = a.scene[i3 + 1];
      prev.z = a.scene[i3 + 2];
      prevVel.x = a.vel[i3];
      prevVel.y = a.vel[i3 + 1];
      prevVel.z = a.vel[i3 + 2];
    } else {
      prev.x = view.scene.x;
      prev.y = view.scene.y;
      prev.z = view.scene.z;
      prevVel.x = view.sceneVel!.x;
      prevVel.y = view.sceneVel!.y;
      prevVel.z = view.sceneVel!.z;
    }
    view.inShadow = (b.flags[index] & PROPAGATION_SHADOW) !== 0;
    view.light = b.light[index] / 255;
    return view;
  }

  /**
   * Pooled views for the visible slots, in render order. The array and every
   * object in it are reused and mutated in place: the renderer must consume it
   * synchronously (it does — from its own store subscription).
   */
  getVisibleObjects(): PropagatedObject[] {
    const out = this.visibleViews;
    if (this.viewsSyncedVersion === this.version) return out;
    const slots = this.slotsByVisibility;
    for (let slot = 0; slot < this.visibleCount; slot += 1) {
      out[slot] = this.syncView(slots[slot]);
    }
    this.visibleMetaRows = new Array(this.visibleCount);
    for (let slot = 0; slot < this.visibleCount; slot += 1) {
      this.visibleMetaRows[slot] = this.recordMeta[slots[slot]];
    }
    this.viewsSyncedVersion = this.version;
    return out;
  }

  /** Visible slot → record index, for callers that pack from the arrays. */
  getSlotRecordIndex(slot: number): number {
    return this.slotsByVisibility[slot];
  }

  getVisibleMeta(): RecordMeta[] {
    if (this.viewsSyncedVersion !== this.version) this.getVisibleObjects();
    return this.visibleMetaRows;
  }

  hasRecord(id: string) {
    return this.idToRecordIndex.has(id);
  }

  isVisible(id: string) {
    const index = this.idToRecordIndex.get(id);
    return index !== undefined && this.mask[index] === 1;
  }

  /**
   * Whether the record passes the data-independent filters (everything except
   * the search term and altitude). Selection falls back when a filter hides
   * the selected object, but a search hit is deliberately allowed to stay
   * selected while hidden.
   */
  isVisibleByFilters(id: string) {
    const index = this.idToRecordIndex.get(id);
    return index !== undefined && this.filterMask[index] === 1;
  }

  getFirstVisibleId(): string | null {
    if (this.visibleCount === 0) return null;
    return this.recordMeta[this.slotsByVisibility[0]].id;
  }

  /** One object by id, or null while it has no valid propagated state. */
  getObject(id: string): PropagatedObject | null {
    const index = this.idToRecordIndex.get(id);
    if (index === undefined || !this.hasData) return null;
    if ((this.slots[this.bIndex].flags[index] & PROPAGATION_VALID) === 0) return null;
    return this.syncView(index);
  }

  /**
   * Ranked search rows, built only when the query is non-empty. Matches are
   * bucketed by rank (exact NORAD/name, name prefix, word start, substring,
   * identifier substring) so typing "iss" puts ISS (ZARYA) first instead of
   * whichever record happens to sit earliest in the catalog. Record order
   * breaks ties, keeping results stable between propagation ticks.
   */
  getSearchResults(limit = 40, query = this.filters.query): PropagatedObject[] {
    const needle = query.trim().toLowerCase();
    if (!needle || limit <= 0) return [];
    const buckets: number[][] = Array.from({ length: SEARCH_RANK_COUNT }, () => []);
    const flags = this.slots[this.bIndex].flags;
    const meta = this.recordMeta;
    for (let i = 0; i < this.length; i += 1) {
      if ((flags[i] & PROPAGATION_VALID) === 0) continue;
      const rank = searchRank(needle, meta[i].noradId, this.nameKeys[i], this.objectIdKeys[i]);
      // Ties keep catalog order. Later hits in a full rank cannot reach the page.
      if (rank >= 0 && buckets[rank].length < limit) buckets[rank].push(i);
    }
    const rows: PropagatedObject[] = [];
    for (const bucket of buckets) {
      for (const index of bucket) {
        rows.push(this.syncView(index));
        if (rows.length >= limit) return rows;
      }
    }
    return rows;
  }

  /** O(watchlist) lookup — never a scan over all records. */
  getWatchlistObjects(watchlistIds: string[]): (PropagatedObject | null)[] {
    const flags = this.slots[this.bIndex].flags;
    return watchlistIds.map((id) => {
      const index = this.idToRecordIndex.get(id);
      if (index === undefined) return null;
      if (!this.hasData || (flags[index] & PROPAGATION_VALID) === 0) return null;
      return this.syncView(index);
    });
  }
}
