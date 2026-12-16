// Service worker: la app abre sin conexión y se actualiza sola cuando hay internet.
const VERSION = "v51";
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
  // Mismo sitio: primero la red (para tomar locales nuevos). Si la señal está floja y tarda
  // más de 3 segundos, se usa lo guardado y la respuesta de la red actualiza para la próxima.
  e.respondWith((async () => {
    const cache = await caches.open(APP);
    const red = fetch(req, { cache: "no-cache" }).then((res) => {
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    });
    e.waitUntil(red.catch(() => {}));
    const guardado = async () => {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === "navigate") { const idx = await cache.match("./index.html") || await cache.match("./"); if (idx) return idx; }
      return null;
    };
    const lento = new Promise((ok) => setTimeout(() => ok("lento"), 3000));
    try {
      const r = await Promise.race([red, lento]);
      if (r !== "lento") return r;
      const hit = await guardado();
      if (hit) return hit;
      return await red;
    } catch (err) {
      const hit = await guardado();
      if (hit) return hit;
      return new Response("Sin conexión", { status: 503 });
    }
  })());
});
