"use client";

/**
 * In-page pass reminders. Wall-clock timers compare the real time against the
 * upcoming watchlist passes and surface one alert per pass a few minutes before
 * its visible window starts. The browser tab must stay open; `.ics` export is
 * the reminder that works with the app closed.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { PassPlanItem } from "@/lib/passPlan";
import type { PassWindow } from "@/lib/passes";

export type PassAlert = {
  key: string;
  id: string;
  name: string;
  pass: PassWindow;
};

export function passAlertStartMs(pass: PassWindow): number {
  return Date.parse(pass.visibleStartAt ?? pass.startAt);
}

export function passAlertEndMs(pass: PassWindow): number {
  return Date.parse(pass.visibleEndAt ?? pass.endAt);
}

/**
 * Passes that enter the lead window at `nowMs` and have not fired yet.
 * Pure so the timing rule can be unit-tested without timers.
 */
export function findDuePassAlerts(
  items: readonly PassPlanItem[],
  nowMs: number,
  leadMinutes: number,
  fired: ReadonlySet<string>
): PassAlert[] {
  const leadMs = Math.max(0, leadMinutes) * 60_000;
  const due: PassAlert[] = [];
  for (const item of items) {
    const startMs = passAlertStartMs(item.pass);
    if (!Number.isFinite(startMs)) continue;
    const key = `${item.id}|${item.pass.startAt}|${leadMinutes}`;
    if (fired.has(key)) continue;
    // Only warn before the pass starts; an alert mid-pass is noise.
    if (nowMs >= startMs - leadMs && nowMs < startMs) {
      due.push({ key, id: item.id, name: item.name, pass: item.pass });
    }
  }
  return due;
}

type UsePassAlertsOptions = {
  enabled: boolean;
  leadMinutes: number;
  items: PassPlanItem[];
  /** Side effect for each newly due alert (for example a Notification). */
  onNotify?: (alert: PassAlert) => void;
  /** Injectable clock for tests. */
  now?: () => number;
  checkIntervalMs?: number;
};

export function usePassAlerts({
  enabled,
  leadMinutes,
  items,
  onNotify,
  now = Date.now,
  checkIntervalMs = 15_000
}: UsePassAlertsOptions) {
  const [activeAlert, setActiveAlert] = useState<PassAlert | null>(null);
  const firedRef = useRef<Set<string>>(new Set());
  const itemsRef = useRef(items);
  const notifyRef = useRef(onNotify);
  const nowRef = useRef(now);

  // Mirror the latest props after commit; the timer reads them through refs so
  // it does not restart on every parent render.
  useEffect(() => {
    itemsRef.current = items;
    notifyRef.current = onNotify;
    nowRef.current = now;
  });

  useEffect(() => {
    if (!enabled) {
      setActiveAlert(null);
      return;
    }
    const check = () => {
      const currentNow = nowRef.current();
      const due = findDuePassAlerts(itemsRef.current, currentNow, leadMinutes, firedRef.current);
      if (due.length > 0) {
        for (const alert of due) {
          firedRef.current.add(alert.key);
          notifyRef.current?.(alert);
        }
        setActiveAlert(due[due.length - 1]);
        return;
      }
      // Drop a stale banner once its pass has ended.
      setActiveAlert((current) =>
        current && currentNow > passAlertEndMs(current.pass) ? null : current
      );
    };
    check();
    const timer = window.setInterval(check, checkIntervalMs);
    return () => window.clearInterval(timer);
  }, [checkIntervalMs, enabled, leadMinutes]);

  const dismissAlert = useCallback(() => setActiveAlert(null), []);

  return { activeAlert, dismissAlert };
}
