/**
 * Store -> GPU bridge: turns the store's visible records (or the React-owned
 * object list) into instance matrices, motion buffers and glow points.
 *
 * This is the only module that touches both `./instancing` and `./glow`, which
 * keeps those two free of each other: `instancing` imports glow for the colour
 * rules, glow imports nothing back.
 */
import type { ColorMode, PropagatedObject } from "@/lib/orbit";
import type { SceneStore } from "@/lib/sceneStore";

import {
  placeObjects,
  type InstancedGroups,
  type PlaceObjectsOptions
} from "./instancing";
import { syncPickSlots } from "./picking";
import type { SceneState } from "./runtime";

export type StorePackOptions = Omit<PlaceObjectsOptions, "objects"> & { store: SceneStore };

/**
 * Pack the store's visible records. `getVisibleObjects()` returns pooled
 * objects synced from the store's typed arrays (mutated in place, no per-tick
 * allocation); `placeObjects` performs the single GPU write pass. Each view
 * carries the continuous conical-shadow `light` fraction, so the pack dims
 * hull and glow smoothly instead of toggling at the terminator.
 */
export function packStoreObjects({ store, ...rest }: StorePackOptions): InstancedGroups {
  return placeObjects({ ...rest, objects: store.getVisibleObjects() });
}

/** Pack once now, then on every store notification. Returns the unsubscribe. */
export function subscribeStoreSnapshot(store: SceneStore, pack: () => void) {
  const unsubscribe = store.subscribe(pack);
  pack();
  return unsubscribe;
}

/** Repack every instance (and its glow) for one paint mode. */
export function repaintInstances(
  current: SceneState,
  options: {
    objects: PropagatedObject[];
    store?: SceneStore;
    colorMode: ColorMode;
    selectedId: string | null;
  }
) {
  const { objects, store, colorMode, selectedId } = options;
  current.groups = placeObjects({
    objects: store ? store.getVisibleObjects() : objects,
    groups: current.groups,
    idToIndex: current.idToIndex,
    glow: current.glow,
    motion: current.motion,
    colorMode,
    selectedId,
    followingId: current.follow?.id ?? null
  });
  syncPickSlots(current.picking, current.idToIndex);
}
