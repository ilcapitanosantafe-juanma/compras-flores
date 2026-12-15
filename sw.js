// Service worker: la app abre sin conexión y se actualiza sola cuando hay internet.
const VERSION = "v14";
const APP = "compras-flores-app-" + VERSION;
const TILES = "compras-flores-tiles-" + VERSION;
const MAX_TILES = 600;
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== APP && k !== TILES) await caches.delete(k);
    await self.clients.claim();
  })());
});
async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) for (const k of keys.slice(0, keys.length - MAX_TILES)) await cache.delete(k);
}
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith("tile.openstreetmap.org")) {
    e.respondWith((async () => {
      const cache = await caches.open(TILES);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && (res.ok || res.type === "opaque")) { cache.put(req, res.clone()); trim(cache); }
        return res;
      } catch (err) { return new Response("", { status: 504 }); }
    })());
    return;
  }
  if (url.origin !== location.origin) return;
  // Mismo sitio: primero la red (para tomar locales nuevos), si no hay internet lo guardado.
  e.respondWith((async () => {
    const cache = await caches.open(APP);
    try {
      const res = await fetch(req, { cache: "no-cache" });
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === "navigate") { const idx = await cache.match("./index.html") || await cache.match("./"); if (idx) return idx; }
      return new Response("Sin conexión", { status: 503 });
    }
  })());
});
