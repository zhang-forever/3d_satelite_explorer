// Plain service worker; registered only in production by PwaRegister.
// All URLs are resolved against self.registration.scope so the same file works
// at "/" and under a basePath such as "/3d_satelite_explorer/".
const VERSION = "v1";
// Replaced with the full _next/static file list by build-static.mjs.
const BUILD_ASSETS = /*__BUILD_ASSETS__*/[];
const SHELL_CACHE = `orbital-field-shell-${VERSION}`;
const ASSET_CACHE = `orbital-field-assets-${VERSION}`;
const DATA_CACHE = `orbital-field-data-${VERSION}`;
const CACHE_PREFIX = "orbital-field-";
const CACHES = [SHELL_CACHE, ASSET_CACHE, DATA_CACHE];

const scope = self.registration.scope;
const scopePath = new URL(scope).pathname;
const shellUrl = new URL("./", scope).href;
const PRECACHE = ["./", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png"]
  .map((path) => new URL(path, scope).href);

async function precacheShell() {
  const response = await fetch(shellUrl, { cache: "reload" });
  if (!response.ok) throw new Error(`Shell request failed: ${response.status}`);
  const html = await response.text();
  const assets = new Set(BUILD_ASSETS.map((asset) => new URL(asset, scope).href));
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const url = new URL(match[1].replace(/&amp;/g, "&"), scope);
    if (url.origin !== self.location.origin || !url.pathname.startsWith(`${scopePath}_next/static/`)) continue;
    assets.add(url.href);
  }
  const shell = await caches.open(SHELL_CACHE);
  const assetCache = await caches.open(ASSET_CACHE);
  await Promise.all([shell.addAll(PRECACHE), assetCache.addAll([...assets])]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && !CACHES.includes(key))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Only clean 200 same-origin responses are stored. Data endpoints may send
// Cache-Control: no-store when their payload is stale, but a 200 payload is
// still the last-known catalog and is what makes /api/gp usable offline.
function remember(event, cacheName, request, response) {
  if (response.status !== 200 || response.type !== "basic") return;
  const copy = response.clone();
  event.waitUntil(caches.open(cacheName).then((cache) => cache.put(request, copy)));
}

async function cacheFirst(event, request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) remember(event, ASSET_CACHE, request, response);
  return response;
}

async function networkFirst(event, request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) remember(event, cacheName, request, response);
    return response;
  } catch (error) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

async function navigate(event, request) {
  try {
    const response = await fetch(request);
    if (response.ok && new URL(request.url).pathname === scopePath) {
      remember(event, SHELL_CACHE, shellUrl, response);
    }
    return response;
  } catch (error) {
    // Offline reloads get the cached app shell; never used for RSC/data fetches.
    const cached = await caches.match(shellUrl);
    if (!cached) throw error;
    if (!cached.redirected) return cached;
    // A cached redirect cannot answer a navigation with redirect mode "manual".
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers: cached.headers });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return;
  const path = url.pathname.slice(scopePath.length);

  // Health probes must always reach the server and are never cached.
  if (path === "api/health") return;

  if (
    path.startsWith("_next/static/") ||
    path.startsWith("textures/") ||
    path.startsWith("icons/") ||
    path.startsWith("models/") ||
    path.startsWith("draco/")
  ) {
    event.respondWith(cacheFirst(event, request));
    return;
  }

  if (path === "api/catalogs" || path === "api/gp" || path.startsWith("data/")) {
    event.respondWith(networkFirst(event, request, DATA_CACHE));
    return;
  }

  // Next.js RSC/prefetch requests carry ?_rsc= or an RSC header. Keep them
  // network-first and separate from the shell cache so an offline RSC miss can
  // never receive cached HTML.
  if (
    url.searchParams.has("_rsc") ||
    request.headers.has("RSC") ||
    request.headers.has("Next-Router-Prefetch")
  ) {
    event.respondWith(networkFirst(event, request, DATA_CACHE));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(navigate(event, request));
    return;
  }

  event.respondWith(networkFirst(event, request, SHELL_CACHE));
});
