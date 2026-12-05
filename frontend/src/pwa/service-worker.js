/* Build replaces these tokens with an explicit public-shell asset list. */
const CACHE_NAME = __BIMS_CACHE_NAME__;
const PRECACHE = __BIMS_PRECACHE__;
const SHELL_PREFIX = "bims-shell-";
const allowedAssets = new Set(PRECACHE);
const routes = new Set([
  "",
  "residents",
  "households",
  "families",
  "housing",
  "gis",
  "health",
  "social-assistance",
  "forms",
  "reports",
  "audit",
  "settings",
  "planner",
  "field-planner",
  "field",
  "surveys",
]);

self.addEventListener("install", (event) => {
  // Installation fails as a unit if a required shell asset is missing. Never
  // skipWaiting: open forms keep their current worker and application version.
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(
          PRECACHE.map(
            (path) =>
              new Request(path, { cache: "reload", credentials: "omit" }),
          ),
        ),
      ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (name) => name.startsWith(SHELL_PREFIX) && name !== CACHE_NAME,
          )
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Authenticated/private responses, APIs, map tiles and arbitrary URLs are
  // network-only. No runtime caching, even for successful same-origin requests.
  if (request.mode === "navigate") {
    const section = url.pathname.split("/")[1];
    if (!routes.has(section) || /\.[^/]+$/.test(url.pathname)) return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        return (
          (await cache.match("/index.html")) ||
          (await cache.match("/offline.html")) ||
          new Response("BIMS shell unavailable. Reconnect and reopen BIMS.", {
            status: 503,
            headers: { "Content-Type": "text/plain" },
          })
        );
      })(),
    );
    return;
  }
  if (url.search || !allowedAssets.has(url.pathname)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(url.pathname)) || fetch(request);
    })(),
  );
});
