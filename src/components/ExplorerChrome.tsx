"use client";

/**
 * Shared explorer chrome: the collapsible panel frame, the search page, the
 * keyboard-shortcut overlay, the legend, and the tools page.
 */
import { memo, useEffect, useRef, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import clsx from "clsx";
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FileDown,
  HelpCircle,
  Languages,
  Maximize2,
  Minimize2,
  Moon,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Share2
} from "lucide-react";

import { useSearchResults } from "@/hooks/useSceneStore";
import { AVAILABLE_CATALOGS, IS_SNAPSHOT_MODE } from "@/lib/dataAccess";
import type { SceneStore } from "@/lib/sceneStore";
import type { CollapsiblePanelId } from "@/lib/explorer-types";
import { LEGEND_CLASSES } from "@/lib/explorer-types";
import { formatNumber } from "@/lib/explorer-utils";
import type { Copy, Locale } from "@/lib/i18n";
import { OBJECT_CLASS_COLORS, type ColorMode, type PropagatedObject } from "@/lib/orbit";

// ---------------------------------------------------------------------------
// Panel section
// ---------------------------------------------------------------------------

type PanelToggleButtonProps = {
  panelId: CollapsiblePanelId;
  label: string;
  collapsed: boolean;
  onToggle: (panelId: CollapsiblePanelId) => void;
  t: Copy;
};

export function PanelToggleButton({
  panelId,
  label,
  collapsed,
  onToggle,
  t
}: PanelToggleButtonProps) {
  const action = collapsed ? t.expandPanel : t.collapsePanel;

  return (
    <button
      className="icon-button compact"
      type="button"
      aria-expanded={!collapsed}
      aria-label={`${action} ${label}`}
      title={`${action} ${label}`}
      onClick={() => onToggle(panelId)}
    >
      {collapsed ? <ChevronDown size={17} /> : <ChevronUp size={17} />}
    </button>
  );
}

type PanelSectionProps = {
  panelId: CollapsiblePanelId;
  className: string;
  title: ReactNode;
  label: string;
  /** Omitted when the panel is not collapsible (drawer pages, inspector). */
  collapsed?: boolean;
  onToggle?: (panelId: CollapsiblePanelId) => void;
  t: Copy;
  actions?: ReactNode;
  children: ReactNode;
};

/**
 * Shared collapsible panel chrome. `actions` renders inside the title row's
 * action group; panels without actions keep the toggle at the row edge. A
 * panel with no `onToggle` is not collapsible, so it renders no toggle at all.
 */
export function PanelSection({
  panelId,
  className,
  title,
  label,
  collapsed = false,
  onToggle,
  t,
  actions,
  children
}: PanelSectionProps) {
  const toggle = onToggle ? (
    <PanelToggleButton
      panelId={panelId}
      label={label}
      collapsed={collapsed}
      onToggle={onToggle}
      t={t}
    />
  ) : null;

  return (
    <section className={clsx("panel", className, collapsed && "collapsed")}>
      <div className="panel-title collapsible-title">
        <span className="panel-title-main">{title}</span>
        {actions ? (
          <span className="panel-title-actions">
            {actions}
            {toggle}
          </span>
        ) : (
          toggle
        )}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Search page
// ---------------------------------------------------------------------------

type ExplorerSearchProps = {
  t: Copy;
  query: string;
  onQueryChange: (value: string) => void;
  results: PropagatedObject[];
  onSelect: (id: string) => void;
  /** Suggested targets present in the loaded records, shown before typing. */
  quickPicks?: Array<{ id: string; name: string }>;
};

const SEARCH_RESULT_LIMIT = 40;

// Keep snapshot updates local to the mounted drawer. The globe filter persists
// independently when the user switches panels.
export const SearchDrawer = memo(function SearchDrawer({
  store,
  ...props
}: Omit<ExplorerSearchProps, "results"> & { store: SceneStore }) {
  const results = useSearchResults(store, props.query);
  return <ExplorerSearch {...props} results={results} />;
});

/** Search page: filters the globe and lists the matching objects. */
export function ExplorerSearch({
  t,
  query,
  onQueryChange,
  results,
  onSelect,
  quickPicks = []
}: ExplorerSearchProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // A new query starts from its best-ranked hit; arrow keys move from there.
  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const active = results.length === 0 ? -1 : Math.min(activeIndex, results.length - 1);

  useEffect(() => {
    if (active < 0) return;
    const node = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    node?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const chooseActive = () => {
    if (active >= 0 && results[active]) onSelect(results[active].id);
  };

  return (
    <div className="drawer-search">
      <div className="search-box">
        <Search size={17} />
        <input
          type="search"
          ref={inputRef}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
              event.stopPropagation();
              return;
            }
            if (event.key === "ArrowDown" && results.length > 0) {
              event.preventDefault();
              setActiveIndex((index) => Math.min(Math.max(index, 0) + 1, results.length - 1));
            } else if (event.key === "ArrowUp" && results.length > 0) {
              event.preventDefault();
              setActiveIndex((index) => Math.max(Math.min(index, results.length - 1) - 1, 0));
            } else if (event.key === "Enter") {
              event.preventDefault();
              chooseActive();
            } else if (event.key === "Escape" && query) {
              event.preventDefault();
              event.stopPropagation();
              onQueryChange("");
            }
          }}
          placeholder={t.searchPlaceholder}
          aria-label={t.searchPlaceholder}
          aria-controls={query.trim() && results.length ? "explorer-search-results" : undefined}
          autoComplete="off"
          autoFocus
        />
        {query ? (
          <button
            className="search-clear"
            type="button"
            aria-label={t.clearSearch}
            title={t.clearSearch}
            onClick={() => {
              onQueryChange("");
              inputRef.current?.focus();
            }}
          >
            ✕
          </button>
        ) : null}
      </div>

      {query.trim() ? (
        results.length ? (
          <>
            <div className="search-results-head">
              <span>{t.searchResultsLabel}</span>
              <strong>{results.length}</strong>
            </div>
            <div
              id="explorer-search-results"
              ref={listRef}
              className="search-results"
              aria-label={t.searchResultsLabel}
            >
              {results.map((object, index) => (
                <button
                  key={object.id}
                  id={`explorer-search-result-${index}`}
                  className={clsx("search-result", index === active && "active")}
                  type="button"
                  aria-current={index === active ? "true" : undefined}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => onSelect(object.id)}
                >
                  <span className="search-result-name">
                    <span
                      className="search-result-dot"
                      aria-hidden
                      style={{
                        backgroundColor: OBJECT_CLASS_COLORS[object.objectType],
                        boxShadow: `0 0 8px ${OBJECT_CLASS_COLORS[object.objectType]}`
                      }}
                    />
                    <span className="search-result-label">{object.name}</span>
                  </span>
                  <span className="search-result-meta">
                    <small className="search-result-type">{t[object.objectType]}</small>
                    <small>{object.noradId}</small>
                    <small>{formatNumber(object.altitudeKm, 0)} km</small>
                  </span>
                </button>
              ))}
            </div>
            {results.length >= SEARCH_RESULT_LIMIT ? (
              <p className="search-limit-note">{t.searchLimitNote}</p>
            ) : null}
          </>
        ) : (
          <p className="empty-state">{t.noSearchResults}</p>
        )
      ) : (
        <div className="search-empty">
          <p className="empty-state">{t.searchHint}</p>
          {quickPicks.length ? (
            <>
              <span className="search-suggest-label">{t.quickPicks}</span>
              <div className="search-suggestions">
                {quickPicks.map((pick) => (
                  <button
                    key={pick.id}
                    className="search-suggestion"
                    type="button"
                    onClick={() => onSelect(pick.id)}
                  >
                    <span>{pick.name}</span>
                    <small>{pick.id}</small>
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts overlay
// ---------------------------------------------------------------------------

type ShortcutsOverlayProps = {
  t: Copy;
  onClose: () => void;
};

export function ShortcutsOverlay({ t, onClose }: ShortcutsOverlayProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    // Mount-only: keep focus in the dialog and let Escape close it. Depending
    // on `onClose` would re-focus on every parent render (the scene ticks at
    // 1 Hz), stealing focus from keyboard users.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    closeRef.current?.focus();
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="shortcuts-overlay" onClick={onClose}>
      <div
        className="shortcuts-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="shortcuts-header">
          <h2 id="shortcuts-title">{t.keyboardShortcuts}</h2>
          <button
            ref={closeRef}
            className="icon-button compact"
            type="button"
            onClick={onClose}
            title={t.close}
            aria-label={t.close}
          >
            ✕
          </button>
        </div>
        <div className="shortcuts-body">
          <div className="shortcut-row">
            <kbd>?</kbd>
            <span>{t.keyboardShortcuts}</span>
          </div>
          <div className="shortcut-row">
            <kbd>Space</kbd>
            <span>{t.spacePause}</span>
          </div>
          <div className="shortcut-row">
            <kbd>+</kbd> / <kbd>-</kbd>
            <span>{t.plusMinusSpeed}</span>
          </div>
          <div className="shortcut-row">
            <kbd>L</kbd>
            <span>{t.lLanguage}</span>
          </div>
          <div className="shortcut-row">
            <kbd>/</kbd>
            <span>{t.keyboardSearch}</span>
          </div>
          <div className="shortcut-row">
            <kbd>A</kbd>
            <span>{t.keyboardAutoRotate}</span>
          </div>
          <div className="shortcut-row">
            <kbd>S</kbd>
            <span>{t.keyboardRescan}</span>
          </div>
          <div className="shortcut-row">
            <kbd>1</kbd> – <kbd>0</kbd> / <kbd>Q</kbd> – <kbd>I</kbd>
            <span>{t.selectCatalog}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Legend
// ---------------------------------------------------------------------------

type LegendGroup = { id: string; label: string; color: string };

type ExplorerLegendProps = {
  t: Copy;
  locale?: Locale;
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
  hasSecondaryTrack?: boolean;
  /** Loaded catalogs, so group mode only shows colours actually on the globe. */
  groups?: LegendGroup[];
};

const COLOR_MODE_OPTIONS: Array<{ mode: ColorMode; label: keyof Copy }> = [
  { mode: "group", label: "colorByGroup" },
  { mode: "class", label: "colorByClass" },
  { mode: "altitude", label: "colorByAltitude" },
  { mode: "shadow", label: "colorByShadow" }
];

/** Palette the globe uses for the altitude and illumination colour modes. */
const ALTITUDE_LEGEND = [
  { color: "#22d3ee", label: "regimeLeo" },
  { color: "#f59e0b", label: "regimeMeo" },
  { color: "#a855f7", label: "regimeGeo" },
  { color: "#fb7185", label: "regimeHeo" }
] as const satisfies ReadonlyArray<{ color: string; label: keyof Copy }>;

const ILLUMINATION_LEGEND = [
  { color: "#fbbf24", label: "sunlit" },
  { color: "#64748b", label: "eclipsed" }
] as const satisfies ReadonlyArray<{ color: string; label: keyof Copy }>;

export const ExplorerLegend = memo(function ExplorerLegend({
  t,
  locale = "en",
  colorMode = "group",
  onColorModeChange,
  hasSecondaryTrack = false,
  groups
}: ExplorerLegendProps) {
  // Closed by default: the old always-open list covered the lower-left of the
  // globe. The toggle keeps every item in the DOM and one click away.
  const [collapsed, setCollapsed] = useState(true);
  // Without an explicit list (unit tests, fixtures) fall back to the opening
  // picker order so the component still renders standalone.
  const groupItems: LegendGroup[] =
    groups ??
    AVAILABLE_CATALOGS.slice(0, 5).map((catalog) => ({
      id: catalog.id,
      label: catalog.label[locale],
      color: catalog.color
    }));

  return (
    <div className={clsx("legend", collapsed && "legend-collapsed")} aria-label={t.legend}>
      <div className="legend-head">
        <button
          className="legend-toggle"
          type="button"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? t.expandPanel : t.collapsePanel} ${t.legend}`}
          title={`${collapsed ? t.expandPanel : t.collapsePanel} ${t.legend}`}
          onClick={() => setCollapsed((value) => !value)}
        >
          <span className="legend-title">{t.legend}</span>
          {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
        <div className="legend-modes" role="group" aria-label={t.colorMode}>
          {COLOR_MODE_OPTIONS.map(({ mode, label }) => (
            <button
              key={mode}
              type="button"
              className={clsx(colorMode === mode && "active")}
              aria-pressed={colorMode === mode}
              title={t[label]}
              onClick={() => onColorModeChange?.(mode)}
            >
              {t[label]}
            </button>
          ))}
        </div>
      </div>
      <ul>
        {colorMode === "class"
          ? LEGEND_CLASSES.map((objectClassKey) => (
              <li key={objectClassKey}>
                <span
                  className="legend-dot"
                  style={{ backgroundColor: OBJECT_CLASS_COLORS[objectClassKey] }}
                  aria-hidden
                />
                {t[objectClassKey]}
              </li>
            ))
          : null}
        {colorMode === "altitude"
          ? ALTITUDE_LEGEND.map(({ color, label }) => (
              <li key={label}>
                <span
                  className="legend-dot"
                  style={{ backgroundColor: color }}
                  aria-hidden
                />
                {t[label]}
              </li>
            ))
          : null}
        {colorMode === "shadow"
          ? ILLUMINATION_LEGEND.map(({ color, label }) => (
              <li key={label}>
                <span
                  className="legend-dot"
                  style={{ backgroundColor: color }}
                  aria-hidden
                />
                {t[label]}
              </li>
            ))
          : null}
        {colorMode === "group" && groupItems.length ? (
          <li className="legend-groups-item">
            <ul className="legend-group-grid">
              {groupItems.map((group) => (
                <li key={group.id}>
                  <span
                    className="legend-dot"
                    style={{ backgroundColor: group.color }}
                    aria-hidden
                  />
                  <span className="legend-label">{group.label}</span>
                </li>
              ))}
            </ul>
          </li>
        ) : null}
        <li className="legend-separator" aria-hidden />
        <li>
          <span className="legend-line amber" aria-hidden />
          {t.orbitSunlit}
        </li>
        <li>
          <span className="legend-line eclipse" aria-hidden />
          {t.orbitEclipsed}
        </li>
        {hasSecondaryTrack ? (
          <li>
            <span className="legend-line secondary" aria-hidden />
            {t.secondaryOrbit}
          </li>
        ) : null}
        <li>
          <span className="legend-line pale" aria-hidden />
          {t.groundTrack}
        </li>
        <li>
          <span className="legend-dot observer" aria-hidden />
          {t.observerLocation}
        </li>
      </ul>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Tools page
// ---------------------------------------------------------------------------

type ToolRowProps = {
  icon: ComponentType<{ size?: number }>;
  label: string;
  state?: string;
  onClick: () => void;
};

function ToolRow({ icon: Icon, label, state, onClick }: ToolRowProps) {
  return (
    <button className="tool-row" type="button" onClick={onClick}>
      <Icon size={16} />
      <span>{label}</span>
      {state ? <span className="tool-state">{state}</span> : null}
    </button>
  );
}

type ExplorerToolsProps = {
  t: Copy;
  locale: Locale;
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
  autoRotate: boolean;
  onRefresh: () => void;
  onScreenshot: () => void;
  onOpenShortcuts: () => void;
  onToggleAutoRotate: () => void;
  onToggleLocale: () => void;
  onResetLayout: () => void;
  /** Current shareable URL. Defaults to `window.location.href` on click. */
  getShareUrl?: () => string;
  /** Visible-object count shown on the CSV export action. */
  visibleCount?: number;
  onExportCsv?: () => void;
  nightMode?: boolean;
  onToggleNightMode?: () => void;
};

export function ExplorerTools({
  t,
  locale,
  colorMode = "group",
  onColorModeChange,
  autoRotate,
  onRefresh,
  onScreenshot,
  onOpenShortcuts,
  onToggleAutoRotate,
  onToggleLocale,
  onResetLayout,
  getShareUrl,
  visibleCount,
  onExportCsv,
  nightMode = false,
  onToggleNightMode
}: ExplorerToolsProps) {
  const [copied, setCopied] = useState(false);
  const [manualUrl, setManualUrl] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const manualInputRef = useRef<HTMLInputElement>(null);

  // Select the fallback text so the user can copy it with one keystroke.
  useEffect(() => {
    if (manualUrl) manualInputRef.current?.select();
  }, [manualUrl]);

  useEffect(() => {
    const sync = () => setFullscreen(Boolean(document.fullscreenElement));
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => undefined);
      } else {
        void document.documentElement.requestFullscreen?.().catch(() => undefined);
      }
    } catch {
      // Fullscreen can be blocked by permissions policy; leave the UI as-is.
    }
  };

  const copyShareLink = async () => {
    const url = getShareUrl ? getShareUrl() : window.location.href;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(url);
      setManualUrl(null);
      setCopied(true);
    } catch {
      setCopied(false);
      setManualUrl(url);
    }
  };

  return (
    <div className="tool-list">
      <div className="tool-color-modes">
        <span className="tool-color-label">{t.colorMode}</span>
        <div className="segmented" role="group" aria-label={t.colorMode}>
          {COLOR_MODE_OPTIONS.map(({ mode, label }) => (
            <button
              key={mode}
              type="button"
              className={clsx(colorMode === mode && "active")}
              aria-pressed={colorMode === mode}
              onClick={() => onColorModeChange?.(mode)}
            >
              {t[label]}
            </button>
          ))}
        </div>
      </div>
      <ToolRow
        icon={RefreshCw}
        label={IS_SNAPSHOT_MODE ? t.refreshSnapshot : t.refresh}
        onClick={onRefresh}
      />
      <ToolRow icon={Camera} label={t.screenshot} onClick={onScreenshot} />
      {onExportCsv ? (
        <ToolRow
          icon={FileDown}
          label={t.exportVisibleCsv}
          state={visibleCount !== undefined ? formatNumber(visibleCount) : undefined}
          onClick={onExportCsv}
        />
      ) : null}
      <ToolRow icon={HelpCircle} label={t.keyboardShortcuts} onClick={onOpenShortcuts} />
      <ToolRow
        icon={RotateCw}
        label={t.autoRotate}
        state={autoRotate ? "ON" : "OFF"}
        onClick={onToggleAutoRotate}
      />
      <ToolRow
        icon={Languages}
        label={t.language}
        state={locale === "zh" ? "中文" : "EN"}
        onClick={onToggleLocale}
      />
      <button className="tool-row" type="button" onClick={() => void copyShareLink()}>
        <Share2 size={16} />
        <span>{t.copyShareLink}</span>
        {copied ? <span className="tool-state" role="status">{t.linkCopied}</span> : null}
      </button>
      {manualUrl ? (
        <div className="share-manual">
          <span>{t.copyManually}</span>
          <input
            ref={manualInputRef}
            className="share-manual-input"
            type="text"
            readOnly
            value={manualUrl}
            aria-label={t.copyShareLink}
          />
        </div>
      ) : null}
      <ToolRow
        icon={fullscreen ? Minimize2 : Maximize2}
        label={fullscreen ? t.exitFullscreen : t.fullscreen}
        onClick={toggleFullscreen}
      />
      {onToggleNightMode ? (
        <ToolRow
          icon={Moon}
          label={t.nightMode}
          state={nightMode ? "ON" : "OFF"}
          onClick={onToggleNightMode}
        />
      ) : null}
      <ToolRow icon={RotateCcw} label={t.resetLayout} onClick={onResetLayout} />
    </div>
  );
}
