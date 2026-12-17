// Service worker: la app abre sin conexión y se actualiza sola cuando hay internet.
const VERSION = "v54";
const APP = "compras-flores-app-" + VERSION;
const TILES = "compras-flores-tiles";
const assets = [
  "./", "index.html", "app.js", "offline.js", "style.css", "manifest.webmanifest",
  "stores.json", "meli-stores.json", "walk.json", "mapa/lista.json",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png",
  "vendor/leaflet.js", "vendor/leaflet.css",
  ...["layers", "layers-2x", "marker-icon", "marker-icon-2x", "marker-shadow"]
    .map(name => "vendor/images/" + name + ".png")
];
self.addEventListener("install", e => e.waitUntil((async () => {
  const cache = await caches.open(APP);
  await cache.addAll(assets.map(file => new Request(file, { cache: "reload" })));
  await self.skipWaiting();
})()));

let descarga;
function completar() {
  if (!descarga) descarga = descargar().finally(() => { descarga = null; });
  return descarga;
}
async function descargar() {
  const app = await caches.open(APP);
  const lista = await (await app.match("mapa/lista.json")).json();
  const cache = await caches.open(TILES);
  const guardados = new Set((await cache.keys()).map(r => r.url));
  for (const file of lista) {
    if (!navigator.onLine) return;
    if (guardados.has(new URL(file, self.location).href)) continue;
    await new Promise(resolve => setTimeout(resolve, 35));
    try {
      const r = await fetch(file, { signal: AbortSignal.timeout(10000) });
      if (!r.ok || !r.headers.get("Content-Type")?.startsWith("image/png")) return;
      await cache.put(file, r);
    } catch { return; }
  }
}
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith("compras-flores-app-") && key !== APP) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener("message", e => {
  if (e.data === "mapa") e.waitUntil(completar());
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname === "tile.openstreetmap.org") {
    // Solo la vista interactiva usa el servidor público. La precarga es propia.
    e.respondWith((async () => {
      const cache = await caches.open(TILES);
      const local = await cache.match("mapa" + url.pathname);
      if (navigator.onLine) {
        try {
          const r = await fetch(req, { signal: AbortSignal.timeout(1800) });
          if (r.ok || r.type === "opaque") return r;
        } catch {}
      }
      return local || await caches.match(req) || Response.error();
    })());
  } else if (url.origin === location.origin && url.href.startsWith(self.registration.scope)) {
    e.respondWith((async () => {
      const cache = await caches.open(APP);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      return fetch(req);
    })());
  }
});
