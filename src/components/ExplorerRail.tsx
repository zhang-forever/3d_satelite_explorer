"use client";

import { useEffect, useRef, useState, type ComponentType, type SyntheticEvent } from "react";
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
export function ExplorerRail({
  t,
  active,
  watchlistCount,
  sourceAlert,
  onSelect
}: ExplorerRailProps) {
  const [tooltip, setTooltip] = useState<RailTooltip | null>(null);
  // Hover hints wait a beat so a quick click never flashes a tooltip; keyboard
  // focus shows it immediately.
  const hoverTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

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

  const showTooltip = (event: SyntheticEvent<HTMLButtonElement>, item: RailItem) => {
    setTooltip(tooltipFor(event.currentTarget.getBoundingClientRect(), item));
  };

  const scheduleTooltip = (event: SyntheticEvent<HTMLButtonElement>, item: RailItem) => {
    // Capture the rect now: currentTarget is cleared once the handler returns.
    const tooltipData = tooltipFor(event.currentTarget.getBoundingClientRect(), item);
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setTooltip(tooltipData), 220);
  };

  const hideTooltip = () => {
    window.clearTimeout(hoverTimer.current);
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
        aria-pressed={active === item.id}
        onMouseEnter={(event) => scheduleTooltip(event, item)}
        onMouseLeave={hideTooltip}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) showTooltip(event, item);
        }}
        onBlur={hideTooltip}
        onClick={() => {
          hideTooltip();
          onSelect(item.id);
        }}
      >
        <Icon size={19} />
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
            >
              <strong>{tooltip.label}</strong>
              <small>{tooltip.hint}</small>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
