"use client";

/**
 * Lazily load the optional SATCAT + amateur-radio indexes once, after the
 * first paint, and look up the selected object. The two static files are a few
 * hundred KB gzipped; delaying the fetch keeps them off the first-load path,
 * and the loaders fail soft to empty maps if the asset is missing.
 */
import { useEffect, useState } from "react";

import {
  getSatcatEntry,
  getTransmitters,
  loadSatcatIndex,
  loadTransmittersIndex,
  type RadioTransmitter,
  type SatcatEntry
} from "@/lib/enrichment";

type EnrichmentIndexes = {
  satcat: Map<string, SatcatEntry>;
  transmitters: Map<string, RadioTransmitter[]>;
};

const LOAD_DELAY_MS = 700;

export function useEnrichment(noradId: string | null): {
  satcat: SatcatEntry | null;
  transmitters: RadioTransmitter[];
} {
  const [indexes, setIndexes] = useState<EnrichmentIndexes | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void Promise.all([loadSatcatIndex(), loadTransmittersIndex()]).then(
        ([satcat, transmitters]) => {
          if (!cancelled) setIndexes({ satcat, transmitters });
        }
      );
    }, LOAD_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (!noradId || !indexes) return { satcat: null, transmitters: [] };
  return {
    satcat: getSatcatEntry(indexes.satcat, noradId) ?? null,
    transmitters: getTransmitters(indexes.transmitters, noradId)
  };
}
