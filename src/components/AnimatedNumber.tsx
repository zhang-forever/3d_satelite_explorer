"use client";

import { useEffect, useRef, useState, type HTMLAttributes } from "react";

import { formatNumber, prefersReducedMotion } from "@/lib/explorer-utils";

const ANIMATION_MS = 500;

type AnimatedNumberProps = Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  value: number;
  format?: (value: number) => string;
};

/**
 * Renders a number and eases it to new values with rAF. Starts at the final
 * value so SSR and first paint never show a stale or zeroed number; only
 * post-mount changes animate. Falls back to instant updates for reduced motion.
 */
export function AnimatedNumber({
  value,
  format = formatNumber,
  className,
  ...rest
}: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);
  const displayRef = useRef(value);

  useEffect(() => {
    const from = displayRef.current;
    if (from === value) return;

    const finish = () => {
      displayRef.current = value;
      setDisplay(value);
    };

    if (
      typeof window.matchMedia !== "function" ||
      prefersReducedMotion() ||
      typeof window.requestAnimationFrame !== "function"
    ) {
      finish();
      return;
    }

    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / ANIMATION_MS);
      const eased = 1 - (1 - progress) ** 3;
      if (progress >= 1) {
        finish();
        return;
      }
      const next = from + (value - from) * eased;
      displayRef.current = next;
      setDisplay(next);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [value]);

  return (
    <span
      className={className ? `animated-number ${className}` : "animated-number"}
      {...rest}
    >
      {format(display)}
    </span>
  );
}
