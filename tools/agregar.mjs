// Uso: node tools/agregar.mjs "Nombre" "Dirección completa, Flores" Rubro1,Rubro2
// Busca la dirección en Nominatim (OpenStreetMap) y agrega el local a stores.json.
import { readFileSync, writeFileSync } from "node:fs";
const [nombre, direccion, vende = ""] = process.argv.slice(2);
if (!nombre || !direccion) { console.error('Uso: node tools/agregar.mjs "Nombre" "Dirección" Rubro1,Rubro2'); process.exit(1); }
const q = encodeURIComponent(direccion + ", Buenos Aires, Argentina");
const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + q, { headers: { "User-Agent": "compras-flores/1.0 (ilcapitano)" } });
const j = await r.json();
if (!j.length) { console.error("No encontré esa dirección. Probá sin el local/piso."); process.exit(2); }
const f = new URL("../stores.json", import.meta.url);
const data = JSON.parse(readFileSync(f, "utf8"));
const id = nombre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
if (data.locales.some((l) => l.id === id)) { console.error("Ya existe el id " + id); process.exit(3); }
data.locales.push({ id, nombre, direccion, lat: +(+j[0].lat).toFixed(6), lng: +(+j[0].lon).toFixed(6), vende: vende ? vende.split(",").map((s) => s.trim()) : [], nota: "", web: "", horario: "", origen: "agregado a mano" });
writeFileSync(f, JSON.stringify(data, null, 2) + "\n");
console.log("Agregado:", nombre, j[0].lat, j[0].lon, "→ " + j[0].display_name);
