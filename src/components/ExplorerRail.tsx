"use client";

import { memo, useEffect, useRef, useState, type ComponentType, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import {
  Database,
  Layers,
  Radar,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
  Satellite
} from "lucide-react";

import type { DrawerId } from "@/lib/explorer-types";
import type { Copy } from "@/lib/i18n";

type RailItem = {
  id: DrawerId;
  label: string;
  hint: string;
  icon: ComponentType<{ size?: number }>;
  badge?: number;
  attention?: boolean;
};

type RailTooltip = {
  label: string;
  hint: string;
  top: number;
  left: number;
  placement: "right" | "top";
};

type ExplorerRailProps = {
  t: Copy;
  active: DrawerId | null;
  watchlistCount: number;
  sourceAlert: boolean;
  onSelect: (id: DrawerId) => void;
};

/**
 * Slim navigation rail. Each button opens exactly one drawer page; pressing
 * the active button again closes it. Hovering or keyboard-focusing a button
 * shows a short tooltip that names the page and explains what it does.
 *
 * The tooltip is portalled to the document body with fixed coordinates: the
 * drawer uses backdrop-filter, which otherwise paints over the rail and hides
 * a tooltip nested inside it.
 */
export const ExplorerRail = memo(function ExplorerRail({
  t,
  active,
  watchlistCount,
  sourceAlert,
  onSelect
}: ExplorerRailProps) {
  const [tooltip, setTooltip] = useState<RailTooltip | null>(null);
  // Hover hints wait a beat so a quick click never flashes a tooltip; keyboard
  // focus shows it immediately and survives a stray mouse-out.
  const hoverTimer = useRef<number | undefined>(undefined);
  const hoverTooltip = useRef<RailTooltip | null>(null);
  const focusTooltip = useRef<RailTooltip | null>(null);
  // Pointer-initiated focus must not flash a hint; only keyboard focus does.
  const pointerDown = useRef(false);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  useEffect(() => {
    if (!tooltip) return;
    const dismiss = () => {
      window.clearTimeout(hoverTimer.current);
      hoverTooltip.current = null;
      focusTooltip.current = null;
      setTooltip(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", dismiss);
    };
  }, [tooltip]);

  const items: RailItem[] = [
    { id: "catalogs", label: t.catalogs, hint: t.railCatalogsHint, icon: Layers },
    { id: "search", label: t.search, hint: t.railSearchHint, icon: Search },
    { id: "filters", label: t.filter, hint: t.railFilterHint, icon: SlidersHorizontal },
    { id: "analysis", label: t.analysis, hint: t.railAnalysisHint, icon: Radar },
    {
      id: "watchlist",
      label: t.watchlist,
      hint: t.railWatchlistHint,
      icon: Star,
      badge: watchlistCount
    },
    {
      id: "status",
      label: t.sourceStatus,
      hint: t.railStatusHint,
      icon: Database,
      attention: sourceAlert
    }
  ];

  const tooltipFor = (rect: DOMRect, item: RailItem): RailTooltip => {
    const placement = window.innerWidth <= 760 ? "top" : "right";
    if (placement === "top") {
      // Keep the tooltip inside the viewport on narrow screens.
      const half = 100;
      const center = rect.left + rect.width / 2;
      return {
        label: item.label,
        hint: item.hint,
        placement,
        top: rect.top - 10,
        left: Math.min(Math.max(center, half + 8), window.innerWidth - half - 8)
      };
    }
    return {
      label: item.label,
      hint: item.hint,
      placement,
      top: Math.min(Math.max(rect.top + rect.height / 2, 40), window.innerHeight - 40),
      left: rect.right + 12
    };
  };

  const syncTooltip = () => setTooltip(focusTooltip.current ?? hoverTooltip.current);

  const scheduleTooltip = (event: SyntheticEvent<HTMLButtonElement>, item: RailItem) => {
    // Capture the rect now: currentTarget is cleared once the handler returns.
    const tooltipData = tooltipFor(event.currentTarget.getBoundingClientRect(), item);
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      hoverTooltip.current = tooltipData;
      syncTooltip();
    }, 220);
  };

  const clearHoverTooltip = () => {
    window.clearTimeout(hoverTimer.current);
    hoverTooltip.current = null;
    syncTooltip();
  };

  const showFocusedTooltip = (event: SyntheticEvent<HTMLButtonElement>, item: RailItem) => {
    focusTooltip.current = tooltipFor(event.currentTarget.getBoundingClientRect(), item);
    syncTooltip();
  };

  const clearFocusedTooltip = () => {
    focusTooltip.current = null;
    syncTooltip();
  };

  const hideTooltip = () => {
    window.clearTimeout(hoverTimer.current);
    hoverTooltip.current = null;
    focusTooltip.current = null;
    setTooltip(null);
  };

  const renderItem = (item: RailItem) => {
    const Icon = item.icon;
    return (
      <button
        key={item.id}
        className="rail-button"
        type="button"
        aria-label={item.label}
        aria-describedby={`rail-hint-${item.id}`}
        aria-pressed={active === item.id}
        onMouseEnter={(event) => scheduleTooltip(event, item)}
        onMouseLeave={clearHoverTooltip}
        onPointerDown={() => { pointerDown.current = true; }}
        onFocus={(event) => {
          const viaPointer = pointerDown.current;
          pointerDown.current = false;
          if (!viaPointer) showFocusedTooltip(event, item);
        }}
        onBlur={() => {
          pointerDown.current = false;
          clearFocusedTooltip();
        }}
        onClick={() => {
          hideTooltip();
          onSelect(item.id);
        }}
      >
        <Icon size={19} />
        <span id={`rail-hint-${item.id}`} className="sr-only">{item.hint}</span>
        {item.badge ? <span className="rail-badge">{item.badge}</span> : null}
        {item.attention ? <span className="rail-dot" aria-hidden /> : null}
      </button>
    );
  };

  return (
    <>
      <nav className="nav-rail" aria-label={t.appName}>
        <div className="rail-brand" aria-hidden>
          <Satellite size={20} />
        </div>
        <div className="rail-group">{items.map(renderItem)}</div>
        <div className="rail-group rail-bottom">
          {renderItem({ id: "tools", label: t.tools, hint: t.railToolsHint, icon: Settings2 })}
        </div>
      </nav>
      {tooltip
        ? createPortal(
            <div
              className={`rail-tooltip is-${tooltip.placement}`}
              style={{ top: tooltip.top, left: tooltip.left }}
              role="tooltip"
              aria-hidden="true"
            >
              <strong>{tooltip.label}</strong>
              <small>{tooltip.hint}</small>
            </div>,
            document.body
          )
        : null}
    </>
  );
});
