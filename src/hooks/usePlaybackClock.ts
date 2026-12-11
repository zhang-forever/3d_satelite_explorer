"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

import { DEFAULT_SPEED_INDEX, EPOCH_WARNING_MS, SPEEDS, TIMELINE_RANGE_HOURS } from "@/lib/explorer-types";
import type { ClockAnchor, IndexedRecord } from "@/lib/explorer-types";
import { sceneTimeAt, tickIntervalMs } from "@/lib/motion";
import { parseOmmEpoch } from "@/lib/orbit";

/**
 * Owns the scene clock: the playback tick, the current speed, and the derived
 * "live" state. `sceneTimeRef` mirrors `sceneTime` for consumers that must
 * capture the current instant without re-subscribing to the tick.
 *
 * `clockAnchorRef` is the render-side clock: the globe advances the displayed
 * instant from it every frame (`sceneTimeAt`) instead of waiting for the next
 * 1 Hz state commit. Any discontinuity (seek, speed change, play/pause, Go
 * Live) bumps `resetNonce` and re-anchors, so the worker never interpolates
 * across the jump.
 *
 * `sliderAnchorMs` centers the +/-24 h timeline slider. Scrubbing is relative
 * to it, and committing an offset outside the range re-centers it onto the
 * current instant instead of silently clamping the slider.
 */
export function usePlaybackClock(medianEpochMs?: number | null) {
  const [sceneTime, setSceneTimeState] = useState(() => new Date());
  const [isPlaying, setIsPlayingState] = useState(true);
  const [speedIndex, setSpeedIndexState] = useState(DEFAULT_SPEED_INDEX);
  const [resetNonce, setResetNonce] = useState(0);
  const [sliderAnchorMs, setSliderAnchorMs] = useState(() => sceneTime.getTime());
  const sceneTimeRef = useRef(sceneTime);
  const clockAnchorRef = useRef<ClockAnchor>({
    sceneMs: sceneTime.getTime(),
    perfMs: performance.now()
  });
  const timeScale = isPlaying ? SPEEDS[speedIndex] : 0;
  const timeScaleRef = useRef(timeScale);

  useEffect(() => {
    sceneTimeRef.current = sceneTime;
  }, [sceneTime]);

  useEffect(() => {
    timeScaleRef.current = timeScale;
  }, [timeScale]);

  const rebase = useCallback((ms: number) => {
    clockAnchorRef.current = { sceneMs: ms, perfMs: performance.now() };
    setResetNonce((value) => value + 1);
  }, []);

  /**
   * Freeze the clock at the instant currently on screen. The state only
   * advances once per tick, but the render clock runs between ticks; without
   * this a pause at 600x would snap every object back by a full tick.
   */
  const settle = useCallback(() => {
    const anchor = clockAnchorRef.current;
    const ms = sceneTimeAt(
      anchor.sceneMs,
      anchor.perfMs,
      performance.now(),
      timeScaleRef.current
    );
    const next = new Date(ms);
    sceneTimeRef.current = next;
    setSceneTimeState(next);
    rebase(ms);
  }, [rebase]);

  const setSceneTime = useCallback(
    (next: Date) => {
      sceneTimeRef.current = next;
      setSceneTimeState(next);
      rebase(next.getTime());
    },
    [rebase]
  );

  const setIsPlaying = useCallback<Dispatch<SetStateAction<boolean>>>(
    (next) => {
      settle();
      setIsPlayingState(next);
    },
    [settle]
  );

  const setSpeedIndex = useCallback<Dispatch<SetStateAction<number>>>(
    (next) => {
      settle();
      setSpeedIndexState(next);
    },
    [settle]
  );

  /** Seek by a fixed amount and pause, as the timeline step buttons do. */
  const stepTime = useCallback(
    (deltaMs: number) => {
      settle();
      setIsPlayingState(false);
      const nextMs = sceneTimeRef.current.getTime() + deltaMs;
      const next = new Date(nextMs);
      sceneTimeRef.current = next;
      setSceneTimeState(next);
      rebase(nextMs);
      if (Math.abs(nextMs - sliderAnchorMs) >= TIMELINE_RANGE_HOURS * 3_600_000) {
        setSliderAnchorMs(nextMs);
      }
    },
    [rebase, settle, sliderAnchorMs]
  );

  /** Jump to an exact instant (the datetime-local input) and pause. */
  const setExactTime = useCallback(
    (date: Date) => {
      const next = new Date(date);
      sceneTimeRef.current = next;
      setSceneTimeState(next);
      setIsPlayingState(false);
      setSliderAnchorMs(next.getTime());
      rebase(next.getTime());
    },
    [rebase]
  );

  /**
   * Called when the scrub gesture ends. Offsets at or beyond the slider range
   * would otherwise stay pinned at the bound, so move the anchor instead.
   */
  const commitSlider = useCallback((offsetHours: number) => {
    if (Math.abs(offsetHours) >= TIMELINE_RANGE_HOURS) {
      setSliderAnchorMs(sceneTimeRef.current.getTime());
    }
  }, []);

  const recenterSlider = useCallback(() => {
    setSliderAnchorMs(sceneTimeRef.current.getTime());
  }, []);

  useEffect(() => {
    const scale = SPEEDS[speedIndex];
    if (!isPlaying || scale === 0) return;
    const interval = window.setInterval(() => {
      const now = performance.now();
      const anchor = clockAnchorRef.current;
      // A backgrounded tab or a laptop waking from sleep must not fast-forward
      // the scene days out of SGP4 validity: clamp the tick to a sane maximum.
      const elapsed = Math.min(Math.max(now - anchor.perfMs, 0), 2500);
      const nextMs = anchor.sceneMs + elapsed * scale;
      clockAnchorRef.current = { sceneMs: nextMs, perfMs: now };
      setSceneTimeState(new Date(nextMs));
      sceneTimeRef.current = new Date(nextMs);
    }, tickIntervalMs(scale));
    return () => window.clearInterval(interval);
  }, [isPlaying, speedIndex]);

  const goLive = () => {
    const next = new Date();
    sceneTimeRef.current = next;
    setSceneTimeState(next);
    setIsPlayingState(true);
    setSpeedIndexState(DEFAULT_SPEED_INDEX);
    setSliderAnchorMs(next.getTime());
    rebase(next.getTime());
  };

  const timeOffsetHours = Math.round((sceneTime.getTime() - Date.now()) / 3_600_000);
  // "Live" means tracking the wall clock, not merely being within the same hour.
  const isLive =
    isPlaying &&
    speedIndex === DEFAULT_SPEED_INDEX &&
    Math.abs(sceneTime.getTime() - Date.now()) < 30_000;
  const sliderOffsetHours = (sceneTime.getTime() - sliderAnchorMs) / 3_600_000;
  const epochWarning =
    medianEpochMs != null &&
    Number.isFinite(medianEpochMs) &&
    Math.abs(sceneTime.getTime() - medianEpochMs) > EPOCH_WARNING_MS;

  return {
    sceneTime,
    sceneTimeRef,
    clockAnchorRef,
    isPlaying,
    speedIndex,
    setIsPlaying,
    setSpeedIndex,
    setSceneTime,
    stepTime,
    setExactTime,
    commitSlider,
    recenterSlider,
    sliderAnchorMs,
    sliderOffsetHours,
    epochWarning,
    goLive,
    isLive,
    timeOffsetHours,
    timeScale,
    resetNonce
  };
}

/**
 * Median epoch (ms) of the loaded records. The timeline uses it to warn when
 * the scene has been extrapolated more than two weeks from the element sets.
 * Recomputed only when the record set changes, not on every clock tick.
 */
export function useMedianEpoch(records: readonly IndexedRecord[]): number | null {
  return useMemo(() => {
    const epochs: number[] = [];
    for (const row of records) {
      const parsed = parseOmmEpoch(row.record.EPOCH);
      if (parsed) epochs.push(parsed.getTime());
    }
    if (epochs.length === 0) return null;
    epochs.sort((left, right) => left - right);
    return epochs[Math.floor(epochs.length / 2)];
  }, [records]);
}
