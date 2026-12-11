import { CATALOGS, CUSTOM_CATALOG, type CatalogDefinition } from "@/lib/catalogs";

export const IS_SNAPSHOT_MODE = process.env.NEXT_PUBLIC_DATA_MODE === "snapshot";

/** Published freshness flags cannot age themselves while a static site is idle. */
export function snapshotIsStale(snapshot: {
  fetchedAt: string | null;
  checkedAt?: string | null;
  stale: boolean;
  error?: string | null;
}, nowMs: number) {
  const timestamp = Date.parse(snapshot.checkedAt ?? snapshot.fetchedAt ?? "");
  const age = nowMs - timestamp;
  return snapshot.stale || Boolean(snapshot.error) || !Number.isFinite(age) ||
    age < 0 || age >= 4 * 60 * 60 * 1000;
}

const configuredBasePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim().replace(/\/+$/, "");
const basePath = configuredBasePath && !configuredBasePath.startsWith("/")
  ? `/${configuredBasePath}` : configuredBasePath;

const snapshotGroupIds = new Set(
  (process.env.NEXT_PUBLIC_SNAPSHOT_GROUPS ?? "active,stations")
    .split(",").map((id) => id.trim()).filter(Boolean)
);

/**
 * Catalog picker order. `custom` is local-only and sits first so a user import
 * wins `dedupeByNorad` over the same NORAD id from a remote group, in live and
 * snapshot mode alike.
 */
export const AVAILABLE_CATALOGS: CatalogDefinition[] = [
  CUSTOM_CATALOG,
  ...(IS_SNAPSHOT_MODE ? CATALOGS.filter((catalog) => snapshotGroupIds.has(catalog.id)) : CATALOGS)
];

export function publicAssetUrl(path: string) {
  return `${basePath}/${path.replace(/^\/+/, "")}`;
}

export function catalogsDataUrl() {
  return publicAssetUrl(IS_SNAPSHOT_MODE ? "/data/catalogs.json" : "/api/catalogs");
}

export function groupDataUrl(groupId: string, forceRefresh = false) {
  if (groupId === CUSTOM_CATALOG.id) {
    throw new Error("The custom catalog is stored locally and has no data URL");
  }
  if (!AVAILABLE_CATALOGS.some((catalog) => catalog.id === groupId)) {
    throw new Error(`Catalog is unavailable in this release: ${groupId}`);
  }
  if (IS_SNAPSHOT_MODE) {
    return publicAssetUrl(`/data/gp/${encodeURIComponent(groupId)}.json`);
  }
  const refresh = forceRefresh ? "&refresh=1" : "";
  return publicAssetUrl(`/api/gp?group=${encodeURIComponent(groupId)}${refresh}`);
}
