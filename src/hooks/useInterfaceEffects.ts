"use client";

import { useEffect } from "react";

const SPOTLIGHT_SELECTOR =
  ".panel, .elements-section, .catalog-item, .tool-row, .search-result, .pass-row, .topbar, .timeline";
const TILT_SELECTOR = ".catalog-item, .search-result, .tool-row, .pass-row";
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";
const TILT_LIMIT_DEG = 5;
const RIPPLE_FALLBACK_MS = 700;

function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

function spawnRipple(
  button: HTMLButtonElement,
  event: PointerEvent,
  ripples: Map<HTMLButtonElement, () => void>
): void {
  ripples.get(button)?.();
  const inlinePosition = button.style.position;
  const setPosition = window.getComputedStyle(button).position === "static";
  const rect = button.getBoundingClientRect();
  if (setPosition) button.style.position = "relative";
  const size = Math.max(rect.width, rect.height) * 2;
  const ripple = document.createElement("span");
  ripple.className = "ui-ripple";
  ripple.style.width = `${size}px`;
  ripple.style.height = `${size}px`;
  ripple.style.left = `${event.clientX - rect.left}px`;
  ripple.style.top = `${event.clientY - rect.top}px`;
  button.appendChild(ripple);
  const remove = () => {
    window.clearTimeout(timer);
    ripple.removeEventListener("animationend", remove);
    ripple.remove();
    ripples.delete(button);
    if (setPosition && button.style.position === "relative") button.style.position = inlinePosition;
  };
  ripples.set(button, remove);
  ripple.addEventListener("animationend", remove, { once: true });
  const timer = window.setTimeout(remove, RIPPLE_FALLBACK_MS);
}

/**
 * Delegated micro-interactions for the whole app: click ripple on buttons,
 * pointer spotlight via `--mx`/`--my`, and 3D tilt via `--tilt-y`/`--tilt-x`.
 * One pointermove listener throttled to rAF; skipped on touch and reduced
 * motion. CSS lives in `src/app/styles/motion.css`.
 */
export function useInterfaceEffects(): void {
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const fine = window.matchMedia(FINE_POINTER_QUERY);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const ripples = new Map<HTMLButtonElement, () => void>();

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.button !== 0 || !(event.target instanceof Element)) return;
      const button = event.target.closest("button");
      if (button && !button.matches(":disabled, [data-no-ripple]")) spawnRipple(button, event, ripples);
    };

    let frame = 0;
    let pending: PointerEvent | null = null;
    let spotEl: HTMLElement | null = null;
    let tiltEl: HTMLElement | null = null;

    const clearSpot = () => {
      spotEl?.style.removeProperty("--mx");
      spotEl?.style.removeProperty("--my");
      spotEl = null;
    };
    const clearTilt = () => {
      tiltEl?.style.removeProperty("--tilt-x");
      tiltEl?.style.removeProperty("--tilt-y");
      tiltEl = null;
    };
    const clearAll = () => {
      clearSpot();
      clearTilt();
    };

    const apply = () => {
      frame = 0;
      const event = pending;
      pending = null;
      if (!event) return;

      const target = event.target instanceof Element ? event.target : null;
      const spot = target?.closest<HTMLElement>(SPOTLIGHT_SELECTOR) ?? null;
      const rect = spot?.getBoundingClientRect();
      if (spot !== spotEl) {
        clearSpot();
        clearTilt();
        spotEl = spot;
      }
      if (spot && rect && rect.width > 0 && rect.height > 0) {
        const x = (event.clientX - rect.left) / rect.width;
        const y = (event.clientY - rect.top) / rect.height;
        spot.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
        spot.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);

        const tilt = spot.matches(TILT_SELECTOR) ? spot : null;
        if (tilt !== tiltEl) {
          clearTilt();
          tiltEl = tilt;
        }
        if (tilt) {
          const tiltX = clamp(-(y - 0.5) * 2 * TILT_LIMIT_DEG, TILT_LIMIT_DEG);
          const tiltY = clamp((x - 0.5) * 2 * TILT_LIMIT_DEG, TILT_LIMIT_DEG);
          tilt.style.setProperty("--tilt-x", `${tiltX.toFixed(2)}deg`);
          tilt.style.setProperty("--tilt-y", `${tiltY.toFixed(2)}deg`);
        }
      } else {
        clearTilt();
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      if (event.target instanceof HTMLCanvasElement) {
        if (frame || spotEl) onPointerLeave();
        return;
      }
      pending = event;
      if (!frame) frame = window.requestAnimationFrame(apply);
    };
    const onPointerLeave = () => {
      pending = null;
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      clearAll();
    };

    const stop = () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      onPointerLeave();
      for (const remove of ripples.values()) remove();
    };
    const sync = () => {
      if (!fine.matches || reduced.matches) return stop();
      document.addEventListener("pointerdown", onPointerDown, { passive: true });
      document.addEventListener("pointermove", onPointerMove, { passive: true });
      document.addEventListener("pointerleave", onPointerLeave);
    };
    sync();
    fine.addEventListener?.("change", sync);
    reduced.addEventListener?.("change", sync);
    return () => {
      fine.removeEventListener?.("change", sync);
      reduced.removeEventListener?.("change", sync);
      stop();
    };
  }, []);
}
