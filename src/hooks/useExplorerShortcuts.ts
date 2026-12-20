"use client";

import { useEffect, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";

import {
  CATALOG_SHORTCUT_KEYS,
  SPEEDS
} from "@/lib/explorer-types";
import type { AnalysisTab, CatalogSummary, DrawerId } from "@/lib/explorer-types";
import type { Locale } from "@/lib/i18n";

type ExplorerShortcutsOptions = {
  displayCatalogs: CatalogSummary[];
  toggleGroup: (groupId: string) => void;
  setShowShortcuts: Dispatch<SetStateAction<boolean>>;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  setSpeedIndex: Dispatch<SetStateAction<number>>;
  setLocale: Dispatch<SetStateAction<Locale>>;
  setAutoRotate: Dispatch<SetStateAction<boolean>>;
  setActiveDrawer: Dispatch<SetStateAction<DrawerId | null>>;
  setAnalysisTab: Dispatch<SetStateAction<AnalysisTab>>;
  rescan: () => void;
};

/**
 * Global keyboard shortcuts.
 *
 * Registered once: the handler reads the current catalog list and toggle
 * callback through a ref, so the listener is not torn down on every render.
 */
export function useExplorerShortcuts({
  displayCatalogs,
  toggleGroup,
  setShowShortcuts,
  setIsPlaying,
  setSpeedIndex,
  setLocale,
  setAutoRotate,
  setActiveDrawer,
  setAnalysisTab,
  rescan
}: ExplorerShortcutsOptions) {
  const shortcutTargetsRef = useRef({ displayCatalogs, toggleGroup });
  useEffect(() => {
    shortcutTargetsRef.current = { displayCatalogs, toggleGroup };
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Don't intercept when typing in inputs
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      switch (e.key) {
        case "?":
          e.preventDefault();
          setShowShortcuts((v) => !v);
          break;
        case " ":
          e.preventDefault();
          setIsPlaying((v) => !v);
          break;
        case "+":
        case "=":
          e.preventDefault();
          setSpeedIndex((i) => Math.min(i + 1, SPEEDS.length - 1));
          break;
        case "-":
        case "_":
          e.preventDefault();
          setSpeedIndex((i) => Math.max(i - 1, 0));
          break;
        case "l":
        case "L":
          e.preventDefault();
          setLocale((loc) => (loc === "zh" ? "en" : "zh"));
          break;
        case "a":
        case "A":
          e.preventDefault();
          setAutoRotate((value) => !value);
          break;
        case "/":
          e.preventDefault();
          setActiveDrawer("search");
          // The drawer mounts asynchronously; focus once its input exists.
          window.requestAnimationFrame(() => {
            document.querySelector<HTMLInputElement>('.drawer-search input[type="search"]')?.focus();
          });
          break;
        case "s":
        case "S":
          e.preventDefault();
          // Rescanning is only meaningful on the Rendezvous page, so bring it up.
          setActiveDrawer("analysis");
          setAnalysisTab("rendezvous");
          rescan();
          break;
        default: {
          const { displayCatalogs: current, toggleGroup: toggle } = shortcutTargetsRef.current;
          // Number keys address the remote catalogs in `CATALOGS` order. The
          // local-only `custom` group sits first in the picker, so skip virtual
          // groups to keep "1" = active, "2" = stations, ... stable.
          const shortcuts = current.filter((catalog) => !catalog.virtual);
          const idx = CATALOG_SHORTCUT_KEYS.indexOf(e.key);
          if (idx >= 0 && idx < shortcuts.length) {
            e.preventDefault();
            toggle(shortcuts[idx].id);
          }
          break;
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    rescan,
    setActiveDrawer,
    setAnalysisTab,
    setAutoRotate,
    setIsPlaying,
    setLocale,
    setShowShortcuts,
    setSpeedIndex
  ]);
}
