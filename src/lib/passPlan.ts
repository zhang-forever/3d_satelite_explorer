/**
 * Batch pass prediction for the watchlist: run the single-object predictor over
 * several loaded records and merge the results into one chronological list.
 */
import type { OmmRecord } from "./orbit-types";
import {
  predictPasses,
  type ObserverLocation,
  type PassPredictionOptions,
  type PassWindow
} from "./passes";

export type PassPlanEntry = {
  id: string;
  name: string;
  record: OmmRecord;
};

export type PassPlanItem = {
  id: string;
  name: string;
  pass: PassWindow;
};

export type PassPlanOptions = PassPredictionOptions & {
  /** Passes kept per object before the cross-object sort; defaults to 6. */
  perObjectMax?: number;
  /** Drop optical-invisible passes before returning; defaults to false. */
  visibleOnly?: boolean;
};

export function predictPassesForObjects(
  entries: readonly PassPlanEntry[],
  observer: ObserverLocation,
  start: Date,
  options: PassPlanOptions = {}
): PassPlanItem[] {
  const { perObjectMax = 6, visibleOnly = false, ...passOptions } = options;
  const items: PassPlanItem[] = [];
  for (const entry of entries) {
    const passes = predictPasses(entry.record, observer, start, {
      ...passOptions,
      maxResults: perObjectMax
    });
    for (const pass of passes) {
      if (visibleOnly && !pass.visible) continue;
      items.push({ id: entry.id, name: entry.name, pass });
    }
  }
  items.sort(
    (left, right) => Date.parse(left.pass.startAt) - Date.parse(right.pass.startAt)
  );
  return items;
}
