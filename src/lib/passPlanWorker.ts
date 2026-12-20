/// <reference lib="webworker" />

/**
 * Watchlist pass planner worker. Only the watched records cross the thread
 * boundary (usually a handful), so the request is tiny and the SGP4 sweep never
 * blocks the render loop.
 */
import { predictPassesForObjects, type PassPlanEntry, type PassPlanItem, type PassPlanOptions } from "@/lib/passPlan";
import type { ObserverLocation } from "@/lib/passes";

type InboundMessage = {
  type: "predict";
  requestId: number;
  entries: PassPlanEntry[];
  observer: ObserverLocation;
  startMs: number;
  options?: PassPlanOptions;
};

type OutboundMessage =
  | { type: "plans"; requestId: number; items: PassPlanItem[] }
  | { type: "workerError"; requestId: number; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.addEventListener("message", (event: MessageEvent<InboundMessage>) => {
  const msg = event.data;
  if (!msg || msg.type !== "predict") return;
  try {
    const items = predictPassesForObjects(
      msg.entries,
      msg.observer,
      new Date(msg.startMs),
      msg.options
    );
    const reply: OutboundMessage = { type: "plans", requestId: msg.requestId, items };
    ctx.postMessage(reply);
  } catch (error) {
    const reply: OutboundMessage = {
      type: "workerError",
      requestId: msg.requestId,
      message: error instanceof Error ? error.message : "Pass prediction failed"
    };
    ctx.postMessage(reply);
  }
});

export {};
