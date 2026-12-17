(async function () {
"use strict";
var KEY = "compras-flores-app-v1";
var DATA = null, WALK = null, G = null;
var map, tileLayer, pinLayer, routeLine, meMarker, meAcc, parkMarker;
var almacen = localStorage, S = emptyState();
var esMeli;
var ui = {
  tab: "ahora", local: null, edited: {}, focusId: null, gpsOn: false, gps: null, gpsErr: "", heading: null, follow: true,
  backToCar: false, arrived: null, notified: null, watchId: null, wake: null, lastRouteKey: "", msg: ""
};
var cache = { route: [], legs: [], navLegs: [], start: null, startSrc: "parking" };

// ---------- almacenamiento ----------
function emptyState() { return { purchases: [], gastosLocal: {}, status: {}, catState: {}, catsAdded: [], catsGastos: [], catsRemoved: [], manualPos: null, cargasGasto: [] }; }
function load() {
  try { var raw = almacen.getItem(KEY); if (raw) { var o = JSON.parse(raw); var e = emptyState(); for (var k in e) if (o[k] === undefined) o[k] = e[k]; return o; } } catch (err) {}
  return emptyState();
}
var storageOk = true;
function save() { if (typeof SIM !== "undefined" && SIM.on) return; try { almacen.setItem(KEY, JSON.stringify(S)); } catch (err) { storageOk = false; } }

// ---------- utilidades ----------
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function money(n) { return "$" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "."); }
function newId() { return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function metersLabel(m) { if (m < 1000) return Math.max(5, Math.round(m / 5) * 5) + " m"; return (m / 1000).toFixed(1).replace(".", ",") + " km"; }
function minutes(m) { return Math.max(1, Math.round(m / 80)); }
var PALETTE = ["#2f7fe0", "#e08a1e", "#16a085", "#c0398a", "#7a5cd6", "#c9a400", "#d1493f"];

// ---------- geometría (metros alrededor del estacionamiento) ----------
var LAT0 = -34.6288, LNG0 = -58.4748, KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KY = 110574;
function toXY(p) { return [(p.lng - LNG0) * KX, -(p.lat - LAT0) * KY]; }
function fromXY(q) { return { lat: LAT0 - q[1] / KY, lng: LNG0 + q[0] / KX }; }
function euclid(a, b) { var A = toXY(a), B = toXY(b); return Math.hypot(A[0] - B[0], A[1] - B[1]); }
function manh(a, b) { var A = toXY(a), B = toXY(b); return Math.abs(A[0] - B[0]) + Math.abs(A[1] - B[1]); }
function bearing(a, b) { var A = toXY(a), B = toXY(b); return (Math.atan2(B[0] - A[0], -(B[1] - A[1])) * 180 / Math.PI + 360) % 360; }
function compassName(b) { return ["norte", "noreste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste"][Math.round(b / 45) % 8]; }

// ---------- ruta optimizada (vecino más cercano + 2-opt) ----------
function pathLen(s, arr) { var t = 0, prev = s; for (var i = 0; i < arr.length; i++) { if (prev) t += manh(prev, arr[i]); prev = arr[i]; } return t; }
function nearest(s, pts, first) {
  var left = pts.slice(), out = [], cur = s;
  if (first) { out.push(first); left.splice(left.indexOf(first), 1); cur = first; }
  while (left.length) {
    var bi = 0, bd = Infinity;
    for (var i = 0; i < left.length; i++) { var d = cur ? manh(cur, left[i]) : 0; if (d < bd) { bd = d; bi = i; } }
    var nx = left.splice(bi, 1)[0]; out.push(nx); cur = nx;
  }
  return out;
}
function twoOpt(s, arr) {
  var best = arr.slice(), bl = pathLen(s, best), improved = true, guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (var i = 0; i < best.length - 1; i++) for (var j = i + 1; j < best.length; j++) {
      var c = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
      var l = pathLen(s, c);
      if (l + 1e-6 < bl) { best = c; bl = l; improved = true; }
    }
  }
  return best;
}
function planRoute(start, pts) {
  if (pts.length < 2) return pts.slice();
  if (start) return twoOpt(start, nearest(start, pts));
  var best = [], bl = Infinity;
  pts.forEach(function (f) { var r = twoOpt(null, nearest(null, pts, f)), l = pathLen(null, r); if (l < bl) { bl = l; best = r; } });
  return best;
}

// ---------- camino por las calles (grafo de OpenStreetMap) ----------
function buildGraph() {
  var nodes = [], idx = {}, edges = [];
  function idOf(lat, lng) {
    var k = lat + "," + lng;
    if (idx[k] !== undefined) return idx[k];
    var q = toXY({ lat: lat, lng: lng });
    nodes.push({ x: q[0], y: q[1], adj: [] }); idx[k] = nodes.length - 1; return idx[k];
  }
  (WALK.ways || []).forEach(function (w) {
    for (var j = 0; j + 1 < w.length; j++) {
      var a = idOf(w[j][0], w[j][1]), b = idOf(w[j + 1][0], w[j + 1][1]);
      if (a === b) continue;
      var d = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y);
      nodes[a].adj.push({ to: b, w: d }); nodes[b].adj.push({ to: a, w: d }); edges.push([a, b]);
    }
  });
  G = { nodes: nodes, edges: edges };
}
function snap(p) {
  var q = toXY(p), best = { e: -1, x: q[0], y: q[1], d: Infinity };
  for (var i = 0; i < G.edges.length; i++) {
    var A = G.nodes[G.edges[i][0]], B = G.nodes[G.edges[i][1]];
    var dx = B.x - A.x, dy = B.y - A.y, L = dx * dx + dy * dy;
    var t = L ? ((q[0] - A.x) * dx + (q[1] - A.y) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
    var x = A.x + t * dx, y = A.y + t * dy, dd = Math.hypot(q[0] - x, q[1] - y);
    if (dd < best.d) best = { e: i, x: x, y: y, d: dd };
  }
  return best;
}
function Heap() { this.a = []; }
Heap.prototype.push = function (k, v) { var a = this.a; a.push([k, v]); var i = a.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; var t = a[p]; a[p] = a[i]; a[i] = t; i = p; } };
Heap.prototype.pop = function () { var a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; var t = a[m]; a[m] = a[i]; a[i] = t; i = m; } } return top; };
Heap.prototype.size = function () { return this.a.length; };
// Devuelve { pts: [[x,y]...], len, ok }. Si no hay camino por calles, línea recta.
function walkPath(from, to) {
  var straight = { pts: [toXY(from), toXY(to)], len: euclid(from, to) * 1.25, ok: false };
  if (!G || !G.edges.length) return straight;
  var sf = snap(from), st = snap(to);
  if (sf.e < 0 || st.e < 0 || sf.d > 150 || st.d > 150) return straight;
  var N = G.nodes.length, S_ = N, T_ = N + 1;
  var ef = G.edges[sf.e], et = G.edges[st.e];
  var sameEdge = sf.e === st.e || (ef[0] === et[1] && ef[1] === et[0]);
  var exS = ef.map(function (v) { return { to: v, w: Math.hypot(G.nodes[v].x - sf.x, G.nodes[v].y - sf.y) }; });
  var exT = {}; et.forEach(function (v) { exT[v] = Math.hypot(G.nodes[v].x - st.x, G.nodes[v].y - st.y); });
  var dist = new Float64Array(N + 2).fill(Infinity), prev = new Int32Array(N + 2).fill(-1);
  var h = new Heap(); dist[S_] = 0; h.push(0, S_);
  while (h.size()) {
    var top = h.pop(), d = top[0], u = top[1];
    if (d > dist[u]) continue;
    if (u === T_) break;
    var nb = u === S_ ? exS.slice() : G.nodes[u].adj.slice();
    if (u === S_ && sameEdge) nb.push({ to: T_, w: Math.hypot(sf.x - st.x, sf.y - st.y) });
    if (u !== S_ && exT[u] !== undefined) nb.push({ to: T_, w: exT[u] });
    for (var i = 0; i < nb.length; i++) { var nd = d + nb[i].w; if (nd < dist[nb[i].to]) { dist[nb[i].to] = nd; prev[nb[i].to] = u; h.push(nd, nb[i].to); } }
  }
  if (!isFinite(dist[T_])) return straight;
  var chain = [], cur = T_;
  while (cur >= 0) { chain.push(cur); cur = prev[cur]; }
  chain.reverse();
  var pts = [toXY(from), [sf.x, sf.y]];
  chain.forEach(function (c) { if (c === S_) return; if (c === T_) pts.push([st.x, st.y]); else pts.push([G.nodes[c].x, G.nodes[c].y]); });
  pts.push(toXY(to));
  return { pts: pts, len: dist[T_] + sf.d + st.d, ok: true };
}

// ---------- datos derivados ----------
function stores() { return DATA.locales; }
function storeById(id) { for (var i = 0; i < DATA.locales.length; i++) if (DATA.locales[i].id === id) return DATA.locales[i]; return null; }
function rubros() { var r = DATA.rubros.concat(S.catsAdded).filter(function (c) { return S.catsRemoved.indexOf(c) < 0; }); return r; }
function allRubros() { var r = rubros(); S.purchases.forEach(function (p) { if (r.indexOf(p.cat) < 0) r.push(p.cat); }); return r; }
// Nombre visible de una categoría: la clave interna no cambia, solo la etiqueta que se muestra.
var NKEY = "compras-flores-nombres-v1";
function loadNombres() { try { var o = JSON.parse(almacen.getItem(NKEY) || "{}"); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } }
function saveNombres(m) { try { almacen.setItem(NKEY, JSON.stringify(m)); } catch (e) {} }
function nombreCat(c) { var m = loadNombres(), n = m[c]; return typeof n === "string" && n.trim() ? n : c; }
function nombresCats(list) { return (list || []).map(nombreCat); }
function claveNombre(t) { return String(t || "").trim().replace(/\s+/g, " ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
function catsConNombre() {
  var out = [];
  allRubros().concat(S.catsRemoved, S.catsGastos || []).concat(priorityCats()).concat(["Otros"]).forEach(function (c) { if (c && out.indexOf(c) < 0) out.push(c); });
  return out;
}
function nombreRepetido(nombre, salvo) {
  var k = claveNombre(nombre);
  return catsConNombre().some(function (c) { return c !== salvo && (claveNombre(nombreCat(c)) === k || claveNombre(c) === k); });
}
function stOf(id) { return S.status[id] ? S.status[id].s : "pending"; }
function gastoHecho(id) {
  var a = localAmounts(id);
  return a.total > 0;
}
function gastoCuando(id) {
  var t = ui.edited[id] || 0;
  S.purchases.forEach(function (p) { if (p.storeId === id) t = Math.max(t, p.t || 0); });
  var rec = S.gastosLocal[id];
  if (rec && rec.t) t = Math.max(t, rec.t);
  return t;
}
function sigueEnRuta(id) {
  var s = stOf(id);
  if (!(s === "pending" || s === "volver")) return false;
  if (gastoHecho(id)) {
    if (s === "volver" && S.status[id] && (S.status[id].t || 0) >= gastoCuando(id)) return true;
    return false;
  }
  return true;
}
function missing() { return rubros().filter(function (c) { return !(S.catState[c] && S.catState[c].done); }); }
function etiquetaVende(s) {
  var v = s.vende || [];
  if (listaMeli() && (!v.length || (v.length === 1 && v[0] === "Otros"))) return "";
  return v.length ? " · " + esc(nombresCats(v).join(", ")) : "";
}
function vendeParaRuta(s) {
  var v = s.vende || [];
  if (listaMeli() && (!v.length || (v.length === 1 && v[0] === "Otros"))) return rubros().slice();
  return v;
}
var VENDEKEY = "compras-flores-meli-vende-v1";
function loadVendeMap() { try { var o = JSON.parse(almacen.getItem(VENDEKEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } }
function saveVendeMap(m) { try { almacen.setItem(VENDEKEY, JSON.stringify(m)); } catch (e) {} }
function applyVendeMap() {
  if (!listaMeli() || !DATA || !DATA.locales) return;
  var m = loadVendeMap();
  DATA.locales.forEach(function (s) { if (Array.isArray(m[s.id])) s.vende = m[s.id].slice(); });
}
function marcadoVende(s) {
  var v = s.vende || [];
  return !( !v.length || (v.length === 1 && v[0] === "Otros") );
}
function vendeEditorHtml(s) {
  if (!listaMeli()) return "";
  var cats = rubros();
  var actuales = marcadoVende(s) ? (s.vende || []) : [];
  var h = "<p><b>¿Qué vende este proveedor?</b></p><p class='muted'>Marcá lo que vende. Así la prioridad puede ordenar la lista.</p><div class='bcats'>";
  cats.forEach(function (c) {
    var on = actuales.indexOf(c) >= 0;
    h += "<button type='button' class='small" + (on ? " selon" : "") + "' data-act='meliVende' data-id='" + esc(s.id) + "' data-c='" + esc(c) + "'>" + (on ? "✓ " : "") + esc(nombreCat(c)) + "</button>";
  });
  return h + "</div>";
}
function toggleMeliVende(id, cat) {
  var s = storeById(id); if (!s || !listaMeli()) return;
  var actuales = marcadoVende(s) ? (s.vende || []).slice() : [];
  var i = actuales.indexOf(cat);
  if (i >= 0) actuales.splice(i, 1); else actuales.push(cat);
  var m = loadVendeMap();
  if (!actuales.length) { delete m[s.id]; s.vende = ["Otros"]; }
  else { m[s.id] = actuales; s.vende = actuales.slice(); }
  saveVendeMap(m);
  if (s.extra) {
    var ex = loadExtra();
    ex.forEach(function (e) { if (e.id === s.id) e.vende = s.vende.slice(); });
    saveExtra(ex);
  }
  recompute(true); drawMap(false); render();
  openStoreDetail(id);
}
function lookingFor(s) { var m = missing(); return vendeParaRuta(s).filter(function (c) { return m.indexOf(c) >= 0; }); }
function spentBy(c) { return S.purchases.filter(function (p) { return p.cat === c; }).reduce(function (a, p) { return a + p.amount; }, 0); }
function unitsBy(c) { return S.purchases.filter(function (p) { return p.cat === c; }).reduce(function (a, p) { return a + p.qty; }, 0); }
var OTROS_GASTO = "otros-gastos";
function localName(id) {
  if (id === OTROS_GASTO) return "Otros";
  var s = storeById(id) || S.gastosLocal[id];
  return s ? s.nombre : (id || "Sin local");
}
function rememberLocal(id) {
  if (!S.gastosLocal[id]) S.gastosLocal[id] = { total: null, nombre: localName(id) };
  return S.gastosLocal[id];
}
function localAmounts(id) {
  var rec = S.gastosLocal[id], receipt = rec ? rec.total : null, sum = 0, cats = Object.create(null);
  S.purchases.forEach(function (p) {
    if (p.storeId !== id) return;
    sum += p.amount;
    cats[p.cat] = (cats[p.cat] || 0) + p.amount;
  });
  return { receipt: receipt, sum: sum, cats: cats, total: Math.max(receipt || 0, sum) };
}
function expenseIds(withPhotos) {
  var times = Object.create(null);
  function add(id, t) { times[id] = Math.max(times[id] || 0, t || 0, ui.edited[id] || 0); }
  S.purchases.forEach(function (p) { add(p.storeId, p.t); });
  Object.keys(S.gastosLocal).forEach(function (id) { if (S.gastosLocal[id].total) add(id); });
  if (withPhotos) R.list.forEach(function (r) { add(r.storeId || "", r.t); });
  return Object.keys(times).sort(function (a, b) { return times[b] - times[a]; });
}
function totalSpent() {
  return expenseIds(false).reduce(function (sum, id) { return sum + localAmounts(id).total; }, 0);
}
function uncategorized(total) { return total - S.purchases.reduce(function (a, p) { return a + p.amount; }, 0); }
function unitsLabel(n) { return n > 0 ? " · " + n + " u." : ""; }
function updateTop() { $("totalTop").textContent = money(totalSpent()) + unitsLabel(totalUnits()); }
function totalUnits() { return S.purchases.reduce(function (a, p) { return a + p.qty; }, 0); }
function parking() { return DATA.salida; }
function nearZone(p) { return euclid(p, parking()) < 3000; }

// Punto de partida: GPS (si está en Flores) > último local marcado / elegido a mano > estacionamiento.
function currentStart() {
  var cand = [];
  if (ui.gps && nearZone(ui.gps)) return { lat: ui.gps.lat, lng: ui.gps.lng, src: "gps" };
  var last = null;
  Object.keys(S.status).forEach(function (id) { var st = S.status[id]; if (st.s !== "pending" && (!last || st.t > last.t) && storeById(id)) last = { id: id, t: st.t }; });
  var best = null;
  if (last) { var ls = storeById(last.id); if (tienePunto(ls)) best = { lat: ls.lat, lng: ls.lng, t: last.t, src: "local", id: ls.id }; }
  if (S.manualPos && (!best || S.manualPos.t >= best.t)) best = { lat: S.manualPos.lat, lng: S.manualPos.lng, t: S.manualPos.t, src: "local", id: S.manualPos.id };
  void cand;
  if (best) return best;
  return { lat: parking().lat, lng: parking().lng, src: "parking" };
}

var PKEY = "compras-flores-prioridad-v1";
function loadPriority() { try { return JSON.parse(almacen.getItem(PKEY) || "[]"); } catch (e) { return []; } }
function savePriority(l) { try { almacen.setItem(PKEY, JSON.stringify(l)); } catch (e) {} }
function priorityCats() {
  // Las compras históricas siguen en Gastos aunque se quite su categoría.
  var all = allRubros().filter(function (c) { return S.catsRemoved.indexOf(c) < 0; });
  if (listaMeli()) all = all.filter(function (c) { return c !== "Otros" || rubros().indexOf("Otros") >= 0; });
  var saved = loadPriority().filter(function (c) { return all.indexOf(c) >= 0; });
  all.forEach(function (c) { if (saved.indexOf(c) < 0) saved.push(c); });
  return saved;
}
function catRank(c) {
  var i = priorityCats().indexOf(c);
  return i < 0 ? 999 : i;
}
function storeRank(s) {
  var best = 999;
  if (listaMeli() && !marcadoVende(s)) return 999;
  vendeParaRuta(s).forEach(function (c) { var r = catRank(c); if (r < best) best = r; });
  return best;
}
function planByPriority(start, elig) {
  var groups = {};
  elig.forEach(function (s) {
    var r = storeRank(s);
    (groups[r] || (groups[r] = [])).push(s);
  });
  var ranks = Object.keys(groups).map(Number).sort(function (a, b) { return a - b; });
  var route = [], prev = start;
  ranks.forEach(function (r) {
    var part = planRoute(prev, groups[r]);
    route = route.concat(part);
    if (part.length) prev = part[part.length - 1];
  });
  return route;
}
function orderedStores() {
  var eleg = ordenElegido();
  if (eleg) return ordenarSegunElegido(stores(), eleg);
  var start = cache.start || currentStart();
  var route = cache.route || [];
  var rest = stores().filter(function (s) { return route.indexOf(s) < 0; });
  rest.sort(function (a, b) {
    var d = storeRank(a) - storeRank(b);
    if (d) return d;
    if (!tienePunto(a) && !tienePunto(b)) return 0;
    if (!tienePunto(a)) return 1;
    if (!tienePunto(b)) return -1;
    return euclid(start, a) - euclid(start, b);
  });
  return route.concat(rest);
}
function prioHtml() {
  var cats = priorityCats();
  var h = "<div class='card prio'><h2>Prioridad de lo que buscás</h2><p class='muted'>Arrastrá los cartelitos. El 1 va primero en la lista y en el mapa.</p><p class='muted'>Tocá un cartelito para cambiarle el nombre.</p><div class='prioRow' id='prioRow'>";
  cats.forEach(function (c, i) {
    h += "<button type='button' class='prioChip' data-cat='" + esc(c) + "' aria-label='" + esc(nombreCat(c)) + ", cambiar nombre'><span class='num'>" + (i + 1) + "</span>" + esc(nombreCat(c)) + "<span class='lapiz' aria-hidden='true'>✎</span></button>";
  });
  h += "</div><button type='button' class='small prioAdd' data-act='prioAdd'>+ Agregar categoría</button></div>";
  return h;
}

// ---------- ordenar por: categoría (como siempre), mis locales o calles ----------
var OKEY = "compras-flores-orden-v1";
var OLKEY = "compras-flores-orden-locales-v1";
var OCKey = "compras-flores-orden-calles-v1";
var ORKEY = "compras-flores-orden-calles-sentido-v1";
function leerJsonLS(k, def) { try { var o = JSON.parse(almacen.getItem(k) || "null"); return o == null ? def : o; } catch (e) { return def; } }
function guardarJsonLS(k, v) { try { almacen.setItem(k, JSON.stringify(v)); } catch (e) {} }
function ordenModo() { var m = leerJsonLS(OKEY, "categoria"); return m === "locales" || m === "calles" ? m : "categoria"; }
function guardarOrdenModo(m) { guardarJsonLS(OKEY, m); }
function ordenGuardadoLocales() { var o = leerJsonLS(OLKEY, []); return Array.isArray(o) ? o : []; }

// Orden de «Mis locales»: lo que ella ordenó, después los locales nuevos al final.
// Gudaima va al final «para la vuelta» solo si ella nunca lo movió.
function ordenMisLocales() {
  var guardado = ordenGuardadoLocales();
  var ids = stores().map(function (s) { return s.id; });
  var out = guardado.filter(function (id, i) { return ids.indexOf(id) >= 0 && guardado.indexOf(id) === i; });
  ids.forEach(function (id) { if (out.indexOf(id) < 0) out.push(id); });
  var gud = out.filter(function (id) { var s = storeById(id); return s && esGudaima(s) && guardado.indexOf(id) < 0; });
  if (gud.length) out = out.filter(function (id) { return gud.indexOf(id) < 0; }).concat(gud);
  return out;
}
function guardarOrdenMisLocales(ids) { guardarJsonLS(OLKEY, ids); }

// Calle y número de una dirección: "Av. Avellaneda 3391", "Helguera 656, local 1", "Concordia 441, local A".
function calleYAltura(dir) {
  var t = String(dir || "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  var re = /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]+(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]+){0,4})\s+(\d{1,5})\b/g, m;
  while ((m = re.exec(t))) {
    var calle = m[1].trim();
    var partes = calle.split(/\s+/);
    while (partes.length && /^(local|piso|locales|dto|depto)$/i.test(partes[partes.length - 1].replace(/\./g, ""))) partes.pop();
    // Si antes hay una coma o guion, nos quedamos con lo que sigue.
    calle = partes.join(" ");
    var corte = calle.split(/[,;\-–]/).pop().trim();
    if (corte) calle = corte;
    var clave = claveNombre(calle).replace(/\./g, "").replace(/^(av|avenida|avda)\s+/, "").replace(/\s+/g, " ").trim();
    if (!clave || /^(local|piso)$/.test(clave)) continue;
    var nombre = calle.replace(/^(av\.?|avenida|avda\.?)\s+/i, "Av. ");
    nombre = nombre.charAt(0).toUpperCase() + nombre.slice(1);
    return { clave: clave, nombre: nombre, n: parseInt(m[2], 10) };
  }
  return null;
}
var SIN_CALLE = "__sin_calle__";
function callesDetectadas() {
  var vistas = [], nombres = {};
  stores().forEach(function (s) {
    var c = calleYAltura(s.direccion);
    var k = c ? c.clave : SIN_CALLE;
    if (vistas.indexOf(k) < 0) { vistas.push(k); nombres[k] = c ? c.nombre : "Sin calle"; }
  });
  var guardado = leerJsonLS(OCKey, []);
  if (!Array.isArray(guardado)) guardado = [];
  var out = guardado.filter(function (k, i) { return vistas.indexOf(k) >= 0 && guardado.indexOf(k) === i; });
  vistas.forEach(function (k) { if (out.indexOf(k) < 0) out.push(k); });
  // «Sin calle» siempre al final si no lo movió a mano.
  if (out.indexOf(SIN_CALLE) >= 0 && guardado.indexOf(SIN_CALLE) < 0) { out = out.filter(function (k) { return k !== SIN_CALLE; }); out.push(SIN_CALLE); }
  return { orden: out, nombres: nombres };
}
function sentidoCalles() { var o = leerJsonLS(ORKEY, {}); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; }
function ordenPorCalles() {
  var info = callesDetectadas(), sent = sentidoCalles(), idx = {};
  stores().forEach(function (s, i) { idx[s.id] = i; });
  return stores().slice().sort(function (a, b) {
    var ca = calleYAltura(a.direccion), cb = calleYAltura(b.direccion);
    var ka = ca ? ca.clave : SIN_CALLE, kb = cb ? cb.clave : SIN_CALLE;
    var d = info.orden.indexOf(ka) - info.orden.indexOf(kb);
    if (d) return d;
    if (ka === SIN_CALLE) return idx[a.id] - idx[b.id];
    var n = ca.n - cb.n;
    if (sent[ka]) n = -n;
    return n || (idx[a.id] - idx[b.id]);
  }).map(function (s) { return s.id; });
}
function ordenElegido() {
  var m = ordenModo();
  if (m === "locales") return ordenMisLocales();
  if (m === "calles") return ordenPorCalles();
  return null;
}
function firmaOrden() {
  var o = ordenElegido();
  return ordenModo() + (o ? ":" + o.join(",") : "");
}
function gudaimaOrdenadaAMano() { var g = ordenGuardadoLocales(); return g.some(function (id) { var s = storeById(id); return s && esGudaima(s); }); }
function ordenarSegunElegido(list, ids) {
  return list.slice().sort(function (a, b) { return ids.indexOf(a.id) - ids.indexOf(b.id); });
}

function ordenSelHtml() {
  var m = ordenModo();
  var ops = [["categoria", "Categoría"], ["locales", "Mis locales"], ["calles", "Calles"]];
  var h = "<div class='card ordenCard'><h2>Ordenar por</h2><div class='ordenSel' role='group' aria-label='Ordenar por'>";
  ops.forEach(function (o) {
    h += "<button type='button' class='ordenOp" + (m === o[0] ? " on" : "") + "' data-act='ordenModo' data-id='" + o[0] + "' aria-pressed='" + (m === o[0]) + "'>" + o[1] + "</button>";
  });
  return h + "</div></div>";
}
function flechasHtml(tipo, clave, i, total) {
  return "<span class='ordFlechas'><button type='button' class='ordFl' data-act='ordSubir' data-tipo='" + tipo + "' data-id='" + esc(clave) + "' aria-label='Subir'" + (i === 0 ? " disabled" : "") + ">↑</button>" +
    "<button type='button' class='ordFl' data-act='ordBajar' data-tipo='" + tipo + "' data-id='" + esc(clave) + "' aria-label='Bajar'" + (i === total - 1 ? " disabled" : "") + ">↓</button></span>";
}
function misLocalesHtml() {
  var ids = ordenMisLocales();
  var h = "<div class='card ordenLista'><h2>Mis locales</h2><p class='muted'>Arrastrá desde ☰ o usá ↑ ↓. El 1 va primero en la lista y en el mapa.</p><div class='ordList' id='ordLocales' data-tipo='locales'>";
  ids.forEach(function (id, i) {
    var s = storeById(id); if (!s) return;
    var vst = stOf(id);
    h += "<div class='ordItem' data-id='" + esc(id) + "'><span class='ordGrip' aria-hidden='true'>☰</span><span class='num'>" + (i + 1) + "</span>" +
      "<span class='ordTxt'><b>" + esc(s.nombre) + (vst === "visited" ? " <span class='tag'>visitado</span>" : "") + "</b><span class='muted'>" + esc(s.direccion) + "</span></span>" +
      flechasHtml("locales", id, i, ids.length) + "</div>";
  });
  return h + "</div></div>";
}
// Calles desplegadas: solo en memoria, se pierde al cerrar la app.
var callesAbiertas = {};
function localesDeCalleHtml(k) {
  var orden = ordenPorCalles();
  var h = "<div class='calleLocales'>";
  orden.forEach(function (id) {
    var s = storeById(id); if (!s) return;
    var c = calleYAltura(s.direccion);
    if ((c ? c.clave : SIN_CALLE) !== k) return;
    var vst = stOf(id);
    var estado = vst === "visited" ? "Ya lo visité" : vst === "volver" ? "Tengo que volver" : "";
    h += "<button type='button' class='calleLocal' data-act='focus' data-id='" + esc(id) + "'><span class='num'>" + (orden.indexOf(id) + 1) + "</span><span class='calleLocalTxt'><b>" + esc(s.nombre) + (estado ? " <span class='tag'>" + estado + "</span>" : "") + "</b><span class='muted'>" + esc(s.direccion || "sin dirección") + "</span></span></button>";
  });
  return h + "</div>";
}
function callesHtml() {
  var info = callesDetectadas(), sent = sentidoCalles();
  var cuenta = {};
  stores().forEach(function (s) { var c = calleYAltura(s.direccion); var k = c ? c.clave : SIN_CALLE; cuenta[k] = (cuenta[k] || 0) + 1; });
  var h = "<div class='card ordenLista'><h2>Calles</h2><p class='muted'>Tocá una calle para ver sus locales. Arrastrá desde ☰ o usá ↑ ↓ para ordenar las calles. En cada calle, los locales van por altura.</p><div class='ordList' id='ordCalles' data-tipo='calles'>";
  info.orden.forEach(function (k, i) {
    var n = cuenta[k] || 0, abierta = !!callesAbiertas[k];
    h += "<div class='ordItem ordCalleItem" + (abierta ? " abierta" : "") + "' data-id='" + esc(k) + "'><div class='ordFila'><span class='ordGrip' aria-hidden='true'>☰</span><span class='num'>" + (i + 1) + "</span>" +
      "<span class='ordTxt calleTocar' data-act='calleToggle' data-id='" + esc(k) + "' role='button' aria-expanded='" + abierta + "'><b><span class='calleFlecha' aria-hidden='true'>" + (abierta ? "▾" : "▸") + "</span> " + esc(info.nombres[k] || k) + "</b><span class='muted'>" + n + (n === 1 ? " local" : " locales") + "</span>";
    if (k !== SIN_CALLE) h += "<button type='button' class='ordSent' data-act='ordSentido' data-id='" + esc(k) + "' aria-label='Cambiar sentido'>" + (sent[k] ? "↓ mayor a menor" : "↑ menor a mayor") + "</button>";
    h += "</span>";
    h += flechasHtml("calles", k, i, info.orden.length) + "</div>";
    if (abierta) h += localesDeCalleHtml(k);
    h += "</div>";
  });
  return h + "</div></div>";
}
function ordenCardHtml() {
  var m = ordenModo();
  return ordenSelHtml() + (m === "locales" ? misLocalesHtml() : m === "calles" ? callesHtml() : prioHtml());
}
function listaOrdenActual(tipo) { return tipo === "calles" ? callesDetectadas().orden.slice() : ordenMisLocales().slice(); }
function guardarListaOrden(tipo, ids) { if (tipo === "calles") guardarJsonLS(OCKey, ids); else guardarOrdenMisLocales(ids); ordenCambio(); }
function ordenCambio() { recompute(true); drawMap(false); render(); paintDestBar(); }
function moverEnOrden(tipo, clave, paso) {
  var ids = listaOrdenActual(tipo), i = ids.indexOf(clave), j = i + paso;
  if (i < 0 || j < 0 || j >= ids.length) return;
  ids.splice(i, 1); ids.splice(j, 0, clave);
  guardarListaOrden(tipo, ids);
}
function cambiarSentidoCalle(k) { var s = sentidoCalles(); if (s[k]) delete s[k]; else s[k] = true; guardarJsonLS(ORKEY, s); ordenCambio(); }

// ---------- agregar una categoría desde la prioridad ----------
var nuevaCat = null;
// Misma lógica que "Agregar rubro" de la lista de compras: queda en S.catsAdded.
function sumarCategoria(nombre) {
  var c = String(nombre || "").trim().replace(/\s+/g, " ");
  if (!c) return "Escribí el nombre de la categoría.";
  var clave = claveNombre(c);
  var anterior = S.catsRemoved.find(function (x) {
    return claveNombre(nombreCat(x)) === clave || claveNombre(x) === clave;
  });
  if (anterior) c = anterior;
  else if (allRubros().indexOf(c) >= 0 || nombreRepetido(c)) return "Ya hay una categoría con ese nombre.";
  if (DATA.rubros.indexOf(c) < 0 && S.catsAdded.indexOf(c) < 0) S.catsAdded.push(c);
  S.catsRemoved = S.catsRemoved.filter(function (x) { return x !== c; });
  save();
  return "";
}
function abrirNuevaCat() {
  nuevaCat = { texto: "", msg: "" };
  if (!(history.state && history.state.nuevaCat)) history.pushState({ nuevaCat: true }, "");
  pintarNuevaCat(true);
}
function pintarNuevaCat(enfocar) {
  if (!nuevaCat) return;
  var sheet = $("sheet");
  var h = "<div class='box' role='dialog' aria-modal='true' aria-label='Agregar categoría'><h2 style='margin:0 0 8px'>Agregar categoría</h2>";
  h += "<form id='nuevaCatForm'><label class='f' for='nuevaCatNombre'>Nombre de la categoría</label>";
  h += "<input id='nuevaCatNombre' type='text' maxlength='40' autocomplete='off' enterkeyhint='done' placeholder='Ej.: Camisas' value='" + esc(nuevaCat.texto) + "'>";
  h += "<div id='nuevaCatError' role='alert' style='color:#a32020;margin-top:6px'>" + esc(nuevaCat.msg || "") + "</div>";
  h += "<button class='big' type='submit'>Agregar</button></form>";
  h += "<button class='big quiet' type='button' data-act='nuevaCatNo'>Cancelar</button></div>";
  sheet.innerHTML = h;
  sheet.hidden = false;
  $("nuevaCatForm").onsubmit = function (e) { e.preventDefault(); guardarNuevaCat(); };
  if (enfocar) $("nuevaCatNombre").focus();
}
function guardarNuevaCat() {
  if (!nuevaCat) return;
  var input = $("nuevaCatNombre");
  var valor = (input && input.value) || "";
  var err = (!valor.trim()) ? "Escribí el nombre de la categoría." : sumarCategoria(valor);
  if (err) { nuevaCat.texto = valor; nuevaCat.msg = err; pintarNuevaCat(true); return; }
  nuevaCat = null;
  $("sheet").hidden = true;
  if (history.state && history.state.nuevaCat) history.back();
  refresh(); drawMap(false); render();
}
function cerrarNuevaCat() {
  if (!nuevaCat) return false;
  nuevaCat = null;
  $("sheet").hidden = true;
  return true;
}
function cancelarNuevaCat() {
  if (!nuevaCat) return;
  if (history.state && history.state.nuevaCat) history.back(); else cerrarNuevaCat();
}

// ---------- cambiar el nombre de una categoría ----------
var renombrar = null;
function abrirRenombrar(c) {
  if (!c) return;
  renombrar = { cat: c, texto: nombreCat(c), msg: "" };
  if (!(history.state && history.state.renombrar)) history.pushState({ renombrar: true }, "");
  pintarRenombrar(true);
}
function pintarRenombrar(enfocar) {
  if (!renombrar) return;
  var sheet = $("sheet");
  var h = "<div class='box' role='dialog' aria-modal='true' aria-label='Cambiar nombre'><h2 style='margin:0 0 8px'>Cambiar nombre</h2>";
  h += "<form id='renForm'><label class='f' for='renNombre'>Nombre de la categoría</label>";
  h += "<input id='renNombre' type='text' maxlength='40' autocomplete='off' enterkeyhint='done' value='" + esc(renombrar.texto) + "'>";
  h += "<div id='renError' role='alert' style='color:#a32020;margin-top:6px'>" + esc(renombrar.msg || "") + "</div>";
  h += "<button class='big' type='submit'>Guardar</button></form>";
  h += "<button class='big danger' type='button' data-act='renEliminar'>Eliminar categoría</button>";
  h += "<button class='big quiet' type='button' data-act='renNo'>Cancelar</button></div>";
  sheet.innerHTML = h;
  sheet.hidden = false;
  $("renForm").onsubmit = function (e) { e.preventDefault(); guardarRenombrar(); };
  if (enfocar) {
    var input = $("renNombre");
    input.focus();
    try { input.select(); } catch (err) {}
  }
}
function eliminarCategoria() {
  if (!renombrar) return;
  var c = renombrar.cat;
  if (!confirm('¿Eliminar "' + nombreCat(c) + '"? Los gastos ya cargados no se borran.')) return;
  cerrarRenombrar();
  if (history.state && history.state.renombrar) history.back();
  delCat(c);
}
function guardarRenombrar() {
  if (!renombrar) return;
  var input = $("renNombre");
  var name = ((input && input.value) || "").trim().replace(/\s+/g, " ");
  renombrar.texto = (input && input.value) || "";
  if (!name) { renombrar.msg = "Escribí el nombre de la categoría."; pintarRenombrar(true); return; }
  if (nombreRepetido(name, renombrar.cat)) { renombrar.msg = "Ya hay una categoría con ese nombre."; pintarRenombrar(true); return; }
  var m = loadNombres();
  if (name === renombrar.cat) delete m[renombrar.cat]; else m[renombrar.cat] = name;
  saveNombres(m);
  renombrar = null;
  $("sheet").hidden = true;
  if (history.state && history.state.renombrar) history.back();
  refresh(); drawMap(false); render();
}
function cerrarRenombrar() {
  if (!renombrar) return false;
  renombrar = null;
  $("sheet").hidden = true;
  return true;
}
function cancelarRenombrar() {
  if (!renombrar) return;
  if (history.state && history.state.renombrar) history.back(); else cerrarRenombrar();
}

var DESTKEY = "compras-flores-destinos-v1";
var DESTACT = "compras-flores-destino-activo-v1";
function loadDestinos() {
  var list = [];
  try { list = JSON.parse(almacen.getItem(DESTKEY) || "[]"); } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  var park = parking();
  if (!list.some(function (d) { return d.id === "parking"; })) {
    list.unshift({ id: "parking", nombre: "Estacionamiento", direccion: park.direccion || "", lat: park.lat, lng: park.lng });
  }
  return list;
}
function saveDestinos(list) { try { almacen.setItem(DESTKEY, JSON.stringify(list)); } catch (e) {} }
function loadDestinoActivo() {
  try { return JSON.parse(almacen.getItem(DESTACT) || "null"); } catch (e) { return null; }
}
function saveDestinoActivo(v) {
  try { if (v) almacen.setItem(DESTACT, JSON.stringify(v)); else almacen.removeItem(DESTACT); } catch (e) {}
}
function destinoActivo() {
  var a = loadDestinoActivo();
  if (!a || !a.id) return null;
  var d = loadDestinos().filter(function (x) { return x.id === a.id; })[0];
  if (!d) return null;
  var lat = d.lat, lng = d.lng;
  var locales = (typeof stores === "function") ? stores() : [];
  for (var i = 0; i < locales.length; i++) {
    if (tienePunto(locales[i]) && destinoEsDelLocal(d, locales[i])) { lat = locales[i].lat; lng = locales[i].lng; break; }
  }
  return { id: d.id, nombre: d.nombre, lat: lat, lng: lng, modo: a.modo === "solo" ? "solo" : a.modo === "marcado" ? "marcado" : "comprando" };
}
function soloDestino() {
  var d = destinoActivo();
  return !!(d && d.modo === "solo") || ui.backToCar;
}
function destinoPunto() {
  var d = destinoActivo();
  if (d && d.modo === "solo") return d;
  if (ui.backToCar) return parking();
  return null;
}
function pathLenHasta(s, arr, end) {
  var t = pathLen(s, arr);
  if (!end) return t;
  var last = arr.length ? arr[arr.length - 1] : s;
  if (last) t += manh(last, end);
  return t;
}
function planHacia(start, pts, end) {
  if (!end) return planRoute(start, pts);
  if (!pts.length) return [];
  var best = nearest(start, pts), bl = pathLenHasta(start, best, end), improved = true, guard = 0;
  while (improved && guard++ < 40) {
    improved = false;
    for (var i = 0; i < best.length - 1; i++) for (var j = i + 1; j < best.length; j++) {
      var c = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
      var l = pathLenHasta(start, c, end);
      if (l + 1e-6 < bl) { best = c; bl = l; improved = true; }
    }
  }
  return best;
}
function planByPriorityHasta(start, elig, end) {
  var groups = {};
  elig.forEach(function (s) {
    var r = storeRank(s);
    (groups[r] || (groups[r] = [])).push(s);
  });
  var ranks = Object.keys(groups).map(Number).sort(function (a, b) { return a - b; });
  var route = [], prev = start;
  ranks.forEach(function (r, idx) {
    var part = planHacia(prev, groups[r], end);
    route = route.concat(part);
    if (part.length) prev = part[part.length - 1];
  });
  return route;
}
function paintDestBar() {
  var bar = $("destBar");
  if (!bar) return;
  bar.hidden = ui.tab !== "ahora";
  var input = $("destSearch");
  var act = destinoActivo();
  if (input && document.activeElement !== input) {
    input.value = "";
    input.placeholder = act ? ("Destino: " + act.nombre + (act.modo === "solo" ? " · solo ir" : act.modo === "marcado" ? " · marcado" : " · comprando")) : "Elegir destino";
  }
}
function destinosFiltrados(q) {
  q = (q || "").trim().toLowerCase();
  var out = [];
  loadDestinos().forEach(function (d) {
    if (!q || (d.nombre || "").toLowerCase().indexOf(q) >= 0 || (d.direccion || "").toLowerCase().indexOf(q) >= 0) out.push({ kind: "dest", id: d.id, nombre: d.nombre, detalle: d.direccion || "Destino guardado" });
  });
  stores().forEach(function (s) {
    if (!q) return;
    if ((s.nombre || "").toLowerCase().indexOf(q) >= 0 || (s.direccion || "").toLowerCase().indexOf(q) >= 0) out.push({ kind: "store", id: s.id, nombre: s.nombre, detalle: s.direccion || "Local" });
  });
  return out;
}
function renderDestResults() {
  var box = $("destResults");
  if (!box) return;
  var q = $("destSearch") ? $("destSearch").value : "";
  var list = destinosFiltrados(q);
  var h = "";
  list.forEach(function (d) {
    h += "<button type='button' class='destItem' data-act='destPick' data-kind='" + d.kind + "' data-id='" + esc(d.id) + "'>" + esc(d.nombre) + "<small>" + esc(d.detalle) + "</small></button>";
  });
  // Direcciones de calle encontradas (Nominatim), limitadas a CABA y alrededores cercanos.
  var qt = q.trim();
  if (qt.length >= 3 && dirBusca.q === qt) {
    if (dirBusca.estado === "buscando") h += "<div class='destItem destHint'>Buscando direcciones…</div>";
    dirBusca.items.forEach(function (d, i) {
      h += "<button type='button' class='destItem destDir' data-act='destPick' data-kind='dir' data-id='" + i + "'>" + esc(d.nombre) + "<small>" + esc(d.detalle) + "</small></button>";
    });
    if (dirBusca.estado === "nada" && !list.length) h += "<div class='destItem destHint'>No encontré esa dirección en Ciudad de Buenos Aires ni alrededores</div>";
    if (dirBusca.estado === "error") h += "<div class='destItem destHint'>No pude buscar la dirección (sin conexión)</div>";
  }
  h += "<button type='button' class='destItem' data-act='destSaveHere'>Guardar mi ubicación como destino<small>Queda fijo para elegirlo después</small></button>";
  if (destinoActivo()) h += "<button type='button' class='destItem' data-act='destClear'>Sacar el destino fijo</button>";
  // Si no cambió nada, no se reescribe la lista (evita perder un toque).
  if (box.getAttribute("data-html") !== h) { box.innerHTML = h; box.setAttribute("data-html", h); }
  box.hidden = false;
}
// Búsqueda de direcciones: espera a que deje de escribir y hace una sola consulta por texto.
var dirBusca = { q: "", items: [], estado: "", timer: null, seq: 0, cache: {} };
var DIR_BOX = { o: -58.64, n: -34.48, e: -58.28, s: -34.76 };
function dirNombre(x) {
  var a = x.address || {};
  var calle = a.road || a.pedestrian || a.footway || "";
  var num = a.house_number ? String(a.house_number).split(";")[0] : "";
  if (calle && num) return calle + " " + num;
  if (x.name && num) return x.name + " " + num;
  if (calle) return calle;
  if (x.name) return x.name;
  return String(x.display_name || "").split(",").slice(0, 2).join(",").trim();
}
function dirDetalle(x) {
  var a = x.address || {};
  var zona = a.suburb || a.neighbourhood || a.quarter || "";
  var lugar = a.state === "Ciudad Autónoma de Buenos Aires" ? "Ciudad de Buenos Aires" : (a.city || a.town || a.state_district || a.county || "");
  lugar = lugar.replace(/^Partido de /, "");
  var partes = [];
  if (zona && zona !== lugar) partes.push(zona);
  if (lugar) partes.push(lugar);
  return partes.join(", ") || "Dirección";
}
function programarBusquedaDireccion() {
  var q = $("destSearch") ? $("destSearch").value.trim() : "";
  if (dirBusca.timer) { clearTimeout(dirBusca.timer); dirBusca.timer = null; }
  if (q.length < 3) { dirBusca.q = ""; dirBusca.items = []; dirBusca.estado = ""; dirBusca.seq++; return; }
  if (dirBusca.q === q && dirBusca.estado !== "") return;
  dirBusca.q = q; dirBusca.items = []; dirBusca.estado = "espera";
  dirBusca.timer = setTimeout(function () { dirBusca.timer = null; buscarDireccion(q); }, 700);
}
function buscarDireccion(q) {
  var seq = ++dirBusca.seq;
  if (dirBusca.cache[q]) { dirBusca.q = q; dirBusca.items = dirBusca.cache[q]; dirBusca.estado = dirBusca.items.length ? "ok" : "nada"; renderDestResults(); return; }
  dirBusca.estado = "buscando"; renderDestResults();
  var url = "https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&countrycodes=ar&bounded=1&viewbox=" +
    DIR_BOX.o + "," + DIR_BOX.n + "," + DIR_BOX.e + "," + DIR_BOX.s + "&q=" + encodeURIComponent(q);
  fetch(url, { signal: AbortSignal.timeout(8000), headers: { "Accept-Language": "es" } }).then(function (r) { return r.json(); }).then(function (arr) {
    var vistos = {}, items = [];
    (Array.isArray(arr) ? arr : []).forEach(function (x) {
      var lat = Number(x.lat), lng = Number(x.lon);
      if (!isFinite(lat) || !isFinite(lng)) return;
      if (lat > DIR_BOX.n || lat < DIR_BOX.s || lng < DIR_BOX.o || lng > DIR_BOX.e) return;
      var nombre = dirNombre(x), detalle = dirDetalle(x), k = (nombre + "|" + detalle).toLowerCase();
      if (vistos[k]) return;
      vistos[k] = true;
      items.push({ nombre: nombre, detalle: detalle, lat: lat, lng: lng });
    });
    dirBusca.cache[q] = items;
    if (seq !== dirBusca.seq) return;
    var actual = $("destSearch") ? $("destSearch").value.trim() : "";
    if (actual !== q) return;
    dirBusca.q = q; dirBusca.items = items; dirBusca.estado = items.length ? "ok" : "nada";
    if ($("destResults") && !$("destResults").hidden) renderDestResults();
  }).catch(function () {
    if (seq !== dirBusca.seq) return;
    dirBusca.estado = "error"; dirBusca.items = [];
    if ($("destResults") && !$("destResults").hidden) renderDestResults();
  });
}
function openDestinoModo(kind, id) {
  var nombre = "", lat, lng, saveId = id;
  if (kind === "store") {
    var st = storeById(id);
    if (!st) return;
    nombre = st.nombre; lat = st.lat; lng = st.lng; saveId = "store-" + st.id;
  } else if (kind === "dir") {
    var dr = dirBusca.items[Number(id)];
    if (!dr) return;
    nombre = dr.nombre; lat = dr.lat; lng = dr.lng; saveId = "dir-" + lat.toFixed(6) + "-" + lng.toFixed(6);
  } else {
    var d = loadDestinos().filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    nombre = d.nombre; lat = d.lat; lng = d.lng;
    var sid = String(id || "");
    var stGuardado = storeById(sid.indexOf("store-") === 0 ? sid.slice(6) : sid);
    if (stGuardado && tienePunto(stGuardado)) {
      nombre = stGuardado.nombre; lat = stGuardado.lat; lng = stGuardado.lng;
    }
  }
  ui.destPick = { id: saveId, nombre: nombre, lat: lat, lng: lng, kind: kind };
  var sheet = $("sheet");
  sheet.innerHTML = "<div class='box' role='dialog' aria-modal='true' aria-label='Elegir destino'><h2 style='margin:0 0 8px'>" + esc(nombre) + "</h2>" +
    "<button class='big' data-act='destMode' data-modo='solo'>Ir solamente a destino</button>" +
    "<button class='big quiet' data-act='destMode' data-modo='comprando'>Ir a destino comprando</button>" +
    (kind === "store" ? "<button class='big quiet' data-act='destKeep'>Dejar fijo este destino</button>" : "") +
    (kind === "dir" ? "<button class='big quiet' data-act='destSaveDir'>Guardar como destino con nombre</button>" : "") +
    "<button class='big quiet' data-act='visitNo'>Cancelar</button></div>";
  sheet.hidden = false;
  if ($("destResults")) $("destResults").hidden = true;
}
function activarDestino(modo) {
  var p = ui.destPick;
  if (!p) return;
  var list = loadDestinos();
  var ya = list.filter(function (d) { return d.id === p.id; })[0];
  if (!ya) {
    list.push({ id: p.id, nombre: p.nombre, lat: p.lat, lng: p.lng, direccion: "" });
    saveDestinos(list);
  } else if (ya.lat !== p.lat || ya.lng !== p.lng || ya.nombre !== p.nombre) {
    ya.lat = p.lat; ya.lng = p.lng; ya.nombre = p.nombre;
    saveDestinos(list);
  }
  saveDestinoActivo({ id: p.id, modo: modo });
  ui.backToCar = false;
  $("sheet").hidden = true;
  recompute(true); drawMap(false); render(); paintDestBar();
}


var PROXKEY = "compras-flores-proxima-v1";
function proximaId() {
  try { return almacen.getItem(PROXKEY) || ""; } catch (e) { return ""; }
}
function saveProxima(id) {
  try { if (id) almacen.setItem(PROXKEY, id); else almacen.removeItem(PROXKEY); } catch (e) {}
}
function elegirProxima(id) {
  var s = storeById(id);
  if (!s) return;
  if (stOf(id) === "visited" || stOf(id) === "bought" || stOf(id) === "notfound") setStatus(id, "pending");
  var act = loadDestinoActivo();
  if (act && act.modo === "solo") saveDestinoActivo(null);
  ui.backToCar = false;
  saveProxima(id);
  recompute(true); drawMap(false); render(); paintDestBar();
}

function esGudaima(s) {
  return /gudaima/i.test((s && s.nombre) || "");
}
// Gudaima queda al final: se retira el pedido cuando se vuelve.
function dejarGudaimaParaLaVuelta(route, proxStore) {
  if (!route || route.length < 2) return route;
  var keep = [], tail = [];
  route.forEach(function (s) {
    if (esGudaima(s) && !(proxStore && s.id === proxStore.id)) tail.push(s);
    else keep.push(s);
  });
  return keep.concat(tail);
}
function recompute(force) {
  var start = currentStart();
  var dest = destinoActivo();
  var elig = stores().filter(function (s) { return tienePunto(s) && sigueEnRuta(s.id) && lookingFor(s).length > 0; });
  var prox = proximaId();
  var proxStore = prox ? stores().filter(function (s) { return s.id === prox; })[0] : null;
  if (proxStore && stOf(prox) === "visited") { saveProxima(null); proxStore = null; prox = ""; }
  if (proxStore && tienePunto(proxStore) && elig.indexOf(proxStore) < 0 && stOf(prox) !== "visited") elig = elig.concat([proxStore]);
  if (dest && dest.modo === "solo") elig = [];
  var key = [start.src, start.id || "", elig.map(function (s) { return s.id + ":" + storeRank(s); }).join(","), priorityCats().join(","), ui.backToCar ? "car" : "", dest ? dest.id + ":" + dest.modo : "", prox || "", DATA.locales.length, firmaOrden()].join("|");
  cache.start = start;
  // El orden sigue la ubicación actual: si el GPS se movió unos 25 m, se vuelve a armar.
  var moved = false;
  if (start.src === "gps") {
    if (!ui.lastRouteGps || euclid(ui.lastRouteGps, start) >= 25) moved = true;
  } else {
    ui.lastRouteGps = null;
  }
  var same = !force && !moved && key === ui.lastRouteKey && (cache.route.length || (dest && dest.modo === "solo"));
  if (!same) {
    ui.lastRouteKey = key;
    var rest = proxStore ? elig.filter(function (s) { return s.id !== proxStore.id; }) : elig;
    var elegOrd = ordenElegido();
    var planned;
    if (ordenModo() !== "categoria") {
      // En «Mis locales» y «Calles» un local sin dirección en el mapa igual sigue el orden elegido.
      stores().forEach(function (x) { if (!tienePunto(x) && sigueEnRuta(x.id) && lookingFor(x).length > 0 && rest.indexOf(x) < 0) rest = rest.concat([x]); });
    }
    if (elegOrd) {
      // Mis locales / Calles: el orden lo elige ella; el GPS no lo reordena.
      planned = ordenarSegunElegido(rest, elegOrd);
    } else planned = dest && dest.modo === "comprando" ? planByPriorityHasta(proxStore || start, rest, dest) : planByPriority(proxStore || start, rest);
    cache.route = proxStore && !(dest && dest.modo === "solo") ? [proxStore].concat(planned) : planned;
    if (start.src === "gps") ui.lastRouteGps = { lat: start.lat, lng: start.lng };
    // Gudaima: en «Mis locales» el orden ya la pone al final salvo que ella la haya movido.
    if (ordenModo() === "categoria" || (ordenModo() === "locales" && !gudaimaOrdenadaAMano())) cache.route = dejarGudaimaParaLaVuelta(cache.route, proxStore);
  } else {
    var ids = {};
    elig.forEach(function (s) { ids[s.id] = s; });
    if (ordenModo() !== "categoria") stores().forEach(function (x) { if (!tienePunto(x) && sigueEnRuta(x.id) && lookingFor(x).length > 0) ids[x.id] = x; });
    cache.route = cache.route.filter(function (s) { return ids[s.id]; }).map(function (s) { return ids[s.id]; });
    if (proxStore && cache.route[0] !== proxStore && ids[proxStore.id]) {
      cache.route = [proxStore].concat(cache.route.filter(function (s) { return s.id !== proxStore.id; }));
    }
  }
  cache.navLegs = [];
  var prev = start;
  cache.route.forEach(function (s) { cache.navLegs.push(walkPath(prev, s)); prev = s; });
  cache.destLeg = null;
  if (dest && dest.modo === "comprando") cache.destLeg = walkPath(prev, dest);
  cache.legs = cache.navLegs.map(function (l) { return l.len; });
  return true;
}
function nextStop() { return cache.route[0] || null; }
function focusStore() { return (ui.focusId && storeById(ui.focusId)) || nextStop(); }

// ---------- mapa ----------
function applyMapLayout() {
  document.body.classList.toggle("soloMapa", ui.tab === "ahora");
}
function initMap() {
  map = L.map("map", { zoomControl: false, attributionControl: true });
  L.control.zoom({ position: "topright" }).addTo(map);
  tileLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { minZoom: 13, maxNativeZoom: 18, maxZoom: 19, attribution: "&copy; colaboradores de <a href='https://www.openstreetmap.org/copyright'>OpenStreetMap</a>" }).addTo(map);
  pinLayer = L.layerGroup().addTo(map);
  var p = parking();
  map.setView([p.lat, p.lng], 16);
  map.attributionControl.setPrefix(false);
  map.on("dragstart", function () { if (ui.gpsOn && ui.follow) { ui.follow = false; $("centerBtn").hidden = false; } });
  map.on("click", function (e) {
    if (!ui.ubicarTocando) return;
    var s = storeById(ui.ubicarTocando);
    guardarPuntoLocal(ui.ubicarTocando, e.latlng.lat, e.latlng.lng, "");
    B.msg = "Listo, marqué " + (s ? s.nombre : "el local") + " en el mapa.";
  });
}
function pinColor(s) { var l = lookingFor(s)[0]; var i = l ? rubros().indexOf(l) : 0; return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]; }
function drawMap(fit) {
  pinLayer.clearLayers();
  var f = focusStore();
  var pk = parking();
  L.marker([pk.lat, pk.lng], { icon: L.divIcon({ className: "", html: "<div class='parkp'>P</div>", iconSize: [32, 32], iconAnchor: [16, 16] }), zIndexOffset: 500 }).addTo(pinLayer).bindPopup("<b>" + esc(pk.nombre) + "</b><br>" + esc(pk.direccion));
  var destPin = destinoActivo();
  if (destPin && destPin.id !== "parking") {
    L.marker([destPin.lat, destPin.lng], { icon: L.divIcon({ className: "", html: "<div class='parkp'>D</div>", iconSize: [32, 32], iconAnchor: [16, 16] }), zIndexOffset: 520 }).addTo(pinLayer).bindPopup("<b>" + esc(destPin.nombre) + "</b>");
  }
  var n = 0;
  var order = cache.route.concat(stores().filter(function (s) { return cache.route.indexOf(s) < 0; }));
  order.forEach(function (s) {
    if (!tienePunto(s)) return;
    var inRoute = cache.route.indexOf(s) >= 0;
    n++;
    var sel = f && f.id === s.id;
    var cls = "pin" + (inRoute ? "" : " done") + (sel ? " sel" : "");
    var sz = sel ? 38 : 30;
    var m = L.marker([s.lat, s.lng], { icon: L.divIcon({ className: "", html: "<div class='" + cls + "' style='background:" + (inRoute ? pinColor(s) : "#8a8a8a") + "'>" + n + "</div>", iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] }), zIndexOffset: sel ? 900 : inRoute ? 300 : 0 });
    m.on("click", function () { ui.focusId = s.id; ui.msg = ""; refresh(); });
    m.addTo(pinLayer);
  });
  if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
  var pts = null;
  var solo = destinoPunto();
  if (solo && cache.start) { pts = walkPath(cache.start, solo).pts; }
  else if (cache.navLegs.length) { pts = cache.navLegs[0].pts; }
  else if (cache.destLeg) { pts = cache.destLeg.pts; }
  if (pts && pts.length > 1) {
    map.getPane("overlayPane").style.zIndex = 650;
    routeLine = L.polyline(pts.map(function (q) { var p = fromXY(q); return [p.lat, p.lng]; }), { color: ui.backToCar ? "#1f4fa3" : "#1a73e8", weight: 6, opacity: 0.95, dashArray: "10 8" }).addTo(map);
  }
  var destNow = destinoActivo();
  var nextId = (solo ? "dest:" + solo.lat : (cache.route[0] ? cache.route[0].id : (destNow ? "dest:" + destNow.id : ""))) + "|" + (cache.start ? cache.start.src : "") + "|" + (destNow ? destNow.modo : "");
  if (fit || nextId !== ui.fitNext) {
    ui.fitNext = nextId;
    var frame = [];
    if (pts && pts.length) frame = pts.map(function (q) { var p = fromXY(q); return [p.lat, p.lng]; });
    if (cache.start) frame.push([cache.start.lat, cache.start.lng]);
    if (!solo && cache.route[0]) frame.push([cache.route[0].lat, cache.route[0].lng]);
    if (solo) frame.push([solo.lat, solo.lng]);
    else if (!cache.route[0] && destNow) frame.push([destNow.lat, destNow.lng]);
    if (destNow && destNow.modo === "marcado") frame.push([destNow.lat, destNow.lng]);
    if (frame.length >= 2) map.fitBounds(frame, { padding: [48, 48], maxZoom: 18, animate: false });
    else if (frame.length === 1) map.setView(frame[0], 18);
  }
}
function paintGpsNote() {
  var note = $("gpsNote");
  if (!note) return;
  var txt = "";
  if (ui.gpsErr) txt = ui.gpsErr;
  else if (ui.gpsOn && !ui.gps) txt = "Buscando tu ubicación… Si el celular pregunta, tocá Permitir.";
  else if (ui.gps && !nearZone(ui.gps)) txt = "Tu ubicación está lejos de Flores. El punto se mueve en el mapa cuando estés en la zona.";
  note.hidden = !txt;
  note.textContent = txt;
}
function updateMeMarker() {
  paintGpsNote();
  if (!ui.gps) {
    if (meMarker) { map.removeLayer(meMarker); meMarker = null; }
    if (meAcc) { map.removeLayer(meAcc); meAcc = null; }
    return;
  }
  var ll = [ui.gps.lat, ui.gps.lng];
  if (!meMarker) meMarker = L.marker(ll, { icon: L.divIcon({ className: "", html: "<div class='me'></div>", iconSize: [20, 20], iconAnchor: [10, 10] }), zIndexOffset: 1000, interactive: false }).addTo(map);
  else meMarker.setLatLng(ll);
  var r = Math.min(ui.gps.acc || 0, 200);
  if (!meAcc) meAcc = L.circle(ll, { radius: r, color: "#1a73e8", weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
  else { meAcc.setLatLng(ll); meAcc.setRadius(r); }
  if (ui.follow && ui.gpsOn && (SIM.on || nearZone(ui.gps))) {
    var soloF = destinoPunto();
    var leg = soloF ? null : cache.navLegs[0];
    var frame = [[ui.gps.lat, ui.gps.lng]];
    if (soloF) frame.push([soloF.lat, soloF.lng]);
    else if (cache.route[0]) frame.push([cache.route[0].lat, cache.route[0].lng]);
    else if (destinoActivo()) frame.push([destinoActivo().lat, destinoActivo().lng]);
    if (leg && leg.pts) leg.pts.forEach(function (q) { var p = fromXY(q); frame.push([p.lat, p.lng]); });
    if (frame.length >= 2) map.fitBounds(frame, { padding: [56, 56], maxZoom: 18, animate: false });
    else map.setView(ll, map.getZoom(), { animate: false });
  }
}
function flyTo(s) { if (!tienePunto(s)) return; map.setView([s.lat, s.lng], Math.max(map.getZoom(), 17), { animate: true }); }

// ---------- GPS ----------
function startGps() {
  ui.gpsErr = "";
  if (!navigator.geolocation) { ui.gpsErr = "Este navegador no tiene ubicación. Abrilo en Chrome, o elegí abajo en qué local estás."; refresh(); return; }
  try {
    var DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === "function") DOE.requestPermission().catch(function () {});
  } catch (e) {}
  ui.gpsOn = true; ui.follow = true; $("centerBtn").hidden = true;
  if (ui.watchId !== null) navigator.geolocation.clearWatch(ui.watchId);
  ui.watchId = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 2000, timeout: 60000 });
  try { if (navigator.wakeLock) navigator.wakeLock.request("screen").then(function (w) { ui.wake = w; }).catch(function () {}); } catch (e) {}
  window.addEventListener("deviceorientationabsolute", onOri, true);
  window.addEventListener("deviceorientation", onOri, true);
  refresh();
}
function stopGps() {
  if (ui.watchId !== null) navigator.geolocation.clearWatch(ui.watchId);
  ui.watchId = null; ui.gpsOn = false; ui.gps = null; ui.heading = null; ui.arrived = null; ui.notified = null; ui.gpsErr = "";
  try { if (ui.wake) ui.wake.release(); } catch (e) {}
  ui.wake = null;
  window.removeEventListener("deviceorientationabsolute", onOri, true);
  window.removeEventListener("deviceorientation", onOri, true);
  $("centerBtn").hidden = true;
  updateMeMarker(); recompute(true); drawMap(false); render();
}
function onPos(pos) {
  ui.gps = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || 0, t: Date.now() };
  ui.gpsErr = "";
  refresh(true);
}
function onPosErr(err) {
  if (err.code === 1) ui.gpsErr = "Falta el permiso de ubicación. Permití la ubicación para este sitio y recargá la página.";
  else if (err.code === 3) ui.gpsErr = "";
  else ui.gpsErr = "No se pudo leer la ubicación. Probá de nuevo o elegí abajo en qué local estás.";
  render(false, true);
}
function onOri(ev) {
  var h = null;
  if (typeof ev.webkitCompassHeading === "number" && isFinite(ev.webkitCompassHeading)) h = ev.webkitCompassHeading;
  else if (ev.absolute && typeof ev.alpha === "number") h = (360 - ev.alpha) % 360;
  if (h === null) return;
  if (ui.heading === null || Math.abs(((h - ui.heading + 540) % 360) - 180) >= 4) { ui.heading = h; var a = $("arrowG"); if (a) a.setAttribute("transform", "rotate(" + arrowRot().toFixed(0) + " 46 46)"); }
}
function aimPoint(from, target) {
  var path = walkPath(from, target);
  if (path.ok) for (var i = 0; i < path.pts.length; i++) { var p = fromXY(path.pts[i]); if (euclid(from, p) > 12) return p; }
  return target;
}
function arrowRot() {
  var f = focusStore();
  if (!f || !ui.gps) return 0;
  var b = bearing(ui.gps, aimPoint(ui.gps, f));
  return ui.heading !== null ? (b - ui.heading + 360) % 360 : b;
}
function checkArrival() {
  if (!ui.gps) { ui.arrived = null; return; }
  var best = null, bd = 31;
  cache.route.forEach(function (s) { var d = euclid(ui.gps, s); if (d < bd) { bd = d; best = s; } });
  if (best) {
    ui.arrived = best.id;
    if (ui.notified !== best.id) {
      ui.notified = best.id; ui.focusId = best.id;
      // La llegada puede coincidir con una edición o un gesto en otra pestaña.
      var ocupado = document.querySelector("input:focus, textarea:focus, select:focus, .swipe.open") ||
        selUso || ui.prioDrag || ui.deslizando || !$("sheet").hidden ||
        ($("timonTexto") && ($("timonTexto").value || ui.timonImg));
      if (!ocupado) { ui.tab = "ahora"; showTab(); }
      try { if (navigator.vibrate) navigator.vibrate([250, 120, 250]); } catch (e) {}
    }
  } else if (ui.arrived) {
    var a = storeById(ui.arrived);
    if (!a || euclid(ui.gps, a) > 50) ui.arrived = null;
  }
}


// ---------- remitos (fotos): se guardan en IndexedDB, en este celu y se respaldan cuando hay señal ----------
var R = { list: [], urls: {}, buy: [], target: null, view: null, mark: null, busy: false };
function idbDo(mode, fn) { return almacen.fotos ? almacen.fotos(mode, fn) : Promise.reject(Error()); }
function remLoad() { if (SIM.on) return Promise.resolve(); return idbDo("readonly", function (st) { return st.getAll(); }).then(function (all) { R.list = (all || []).sort(function (a, b) { return a.t - b.t; }); }, function () { R.list = []; }); }
function remPut(rec) { if (SIM.on) { R.list.push(rec); R.list.sort(function (a, b) { return a.t - b.t; }); return Promise.resolve(); } return idbDo("readwrite", function (st, enviar) { st.put(rec); enviar("foto", rec); }); }
function remDelete(id) { if (SIM.on) { R.list = R.list.filter(function (r) { return r.id !== id; }); if (R.urls[id]) { URL.revokeObjectURL(R.urls[id]); delete R.urls[id]; } return Promise.resolve(); } return idbDo("readwrite", function (st, enviar) { st.delete(id); enviar("borrarFoto", id); }).then(function () { if (R.urls[id]) { URL.revokeObjectURL(R.urls[id]); delete R.urls[id]; } }); }
function remClear() { if (SIM.on) { R.list = []; return Promise.resolve(); } return idbDo("readwrite", function (st, enviar) { st.clear(); enviar("vaciarFotos", null); }); }
function remUrl(r) { if (!R.urls[r.id]) R.urls[r.id] = URL.createObjectURL(r.blob); return R.urls[r.id]; }
function remFor(purchaseId) { return R.list.filter(function (r) { return r.purchaseId === purchaseId; }); }

function loadImg(file) {
  if (window.createImageBitmap) return createImageBitmap(file, { imageOrientation: "from-image" }).catch(function () { return createImageBitmap(file); }).catch(function () { return loadImgEl(file); });
  return loadImgEl(file);
}
function loadImgEl(file) {
  return new Promise(function (res, rej) { var u = URL.createObjectURL(file), im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { URL.revokeObjectURL(u); rej(new Error("imagen")); }; im.src = u; });
}
function toBlob(c, q) { return new Promise(function (res) { c.toBlob(function (b) { res(b); }, "image/jpeg", q); }); }
// Achica la foto a 1600 px de lado mayor y la pasa a JPEG (~0.75).
function compress(file) {
  return loadImg(file).then(function (img) {
    var w = img.width, h = img.height, k = Math.min(1, 1600 / Math.max(w, h));
    var c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    var tw = 220, tk = Math.min(1, tw / c.width), tc = document.createElement("canvas");
    tc.width = Math.max(1, Math.round(c.width * tk)); tc.height = Math.max(1, Math.round(c.height * tk)); tc.getContext("2d").drawImage(c, 0, 0, tc.width, tc.height);
    if (img.close) img.close();
    return Promise.all([toBlob(c, 0.75), toBlob(tc, 0.7)]).then(function (b) { return { blob: b[0], thumb: b[1], w: c.width, h: c.height }; });
  });
}
function pickFile(target, camera) {
  if (target.kind === "loose" && !target.storeId) { ui.msg = "Elegí primero de qué local es la foto."; render(); return; }
  R.target = target;
  var inp = $(camera ? "fileCam" : "fileGal");
  inp.value = ""; inp.click();
}
function onFiles(inp) {
  var files = Array.prototype.slice.call(inp.files || []), target = R.target;
  inp.value = "";
  if (!files.length || !target) return;
  if (target.kind === "loose" && !target.storeId) { ui.msg = "Elegí primero de qué local es la foto."; render(); return; }
  if (target.kind === "search") { compress(files[0]).then(function (c) { if (!c.blob) throw new Error("sin blob"); onSearchPhoto(c); }).catch(function () { B.msg = "No pude leer la foto. Probá de nuevo."; render(); }); return; }
  R.busy = true;
  var chain = Promise.resolve(), ids = [], failed = 0, local = ui.local;
  var ask = target.kind === "local" || target.kind === "loose", state = S, sim = SIM.on;
  files.forEach(function (f) {
    chain = chain.then(function () { return compress(f); }).then(function (c) {
      if (!c.blob) throw new Error("sin blob");
      if (target.kind === "buy") { R.buy.push(c); return; }
      if (ask && (S !== state || SIM.on !== sim)) return;
      var id = "r" + newId();
      return remPut({ id: id, purchaseId: target.kind === "purchase" ? target.purchaseId : null, storeId: target.storeId || null, blob: c.blob, thumb: c.thumb, w: c.w, h: c.h, t: Date.now() }).then(function () { ids.push(id); });
    }).catch(function () { failed++; });
  });
  chain.then(function () { return remLoad(); }).then(function () {
    R.busy = false;
    if (target.kind === "buy") { renderBuyRems(); return; }
    if (ask && (S !== state || SIM.on !== sim)) return;
    ui.msg = "";
    var added = ids.length;
    if (added) {
      rememberLocal(target.storeId); save();
      ui.msg = (added === 1 ? "Foto guardada en " : added + " fotos guardadas en ") + localName(target.storeId) + ".";
    }
    if (failed) ui.msg += (added ? " " : "") + "No pude guardar " + (failed === 1 ? "una foto" : failed + " fotos") + ". Probá de nuevo.";
    render(true);
    if (added && ask && ui.tab === "gastos" && ui.local === local && $("sheet").hidden) openMark(ids, 0);
  });
}
function remThumbHtml(r, url) {
  return "<button class='thumb' data-act='remView' data-id='" + esc(r.id || r.tmp) + "'><img src='" + url + "' alt='Foto'></button>";
}
function localThumbs(id) {
  var l = R.list.filter(function (r) { return (r.storeId || "") === id; });
  if (!l.length) return "";
  return "<div class='thumbs'>" + l.map(function (r) {
    return "<div class='thumbwrap'>" + remThumbHtml(r, remUrl({ id: r.id, blob: r.thumb || r.blob })) +
      "<button class='small remLabel' data-act='remMark' data-id='" + esc(r.id) + "'>" + esc(r.que || "¿Qué es?") + "</button></div>";
  }).join("") + "</div>";
}
function saveMark(ids, que) {
  if (SIM.on) {
    R.list = R.list.map(function (r) {
      if (ids.indexOf(r.id) < 0) return r;
      var copy = {};
      Object.keys(r).forEach(function (k) { copy[k] = r[k]; });
      copy.que = que;
      return copy;
    });
    return Promise.resolve();
  }
  return idbDo("readwrite", function (st, enviar) {
    ids.forEach(function (id) {
      var req = st.get(id);
      req.onsuccess = function () {
        var r = req.result;
        if (!r) { st.transaction.abort(); return; }
        r.que = que;
        st.put(r); enviar("foto", r);
      };
    });
  });
}
function gastoKey(c) {
  return (c || "").trim().replace(/\s+/g, " ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
function gastoCats() {
  var seen = Object.create(null);
  seen.remito = true;
  return allRubros().concat(S.catsGastos).concat(["Otros"]).filter(function (c) {
    var key = gastoKey(c);
    if (!key || seen[key]) return false;
    seen[key] = true;
    return true;
  });
}
function markCatButton() {
  return "<button class='small' data-act='remNew'>Agregar categoría</button>";
}
function editMarkCat() {
  $("remAdd").innerHTML = "<form id='remForm'><label class='f' for='remName'>Nombre de la categoría</label>" +
    "<input type='text' id='remName' placeholder='Ej.: Remera especial' maxlength='40'>" +
    "<div id='remError' role='alert'></div><div class='pair'><button class='small' type='submit'>Agregar</button>" +
    "<button class='small' type='button' data-act='remBack'>Volver</button></div></form>";
  $("remForm").onsubmit = function (e) { e.preventDefault(); addMarkCat(); };
  var input = $("remName");
  input.focus();
  input.scrollIntoView({ block: "center" });
  setTimeout(function () { if (document.activeElement === input) input.scrollIntoView({ block: "center" }); }, 300);
}
function addMarkCat() {
  if (!R.mark || R.mark.saving) return;
  var name = $("remName").value.trim().replace(/\s+/g, " "), key = gastoKey(name);
  if (!key) { $("remError").textContent = "Escribí el nombre de la categoría."; $("remName").focus(); return; }
  var cat = gastoCats().concat("Remito").filter(function (c) { return gastoKey(c) === key; })[0];
  if (!cat) {
    var old = R.list.filter(function (r) { return gastoKey(r.que) === key; })[0];
    cat = old ? old.que : name;
    S.catsGastos.push(cat);
    save();
  }
  chooseMark(cat);
}
function openMark(ids, i) {
  var r = R.list.filter(function (x) { return x.id === ids[i]; })[0];
  if (!r) { closeMark(); return; }
  if (!R.mark && ui.local === null) history.pushState({ mark: true }, "");
  R.mark = { ids: ids, i: i };
  var sheet = $("sheet"), current = gastoKey(r.que), opts = gastoCats().concat("Remito");
  if (current && !opts.some(function (c) { return gastoKey(c) === current; })) opts.push(r.que);
  sheet.innerHTML = "<div class='box remBox' role='dialog' aria-modal='true' aria-label='¿Qué es esta foto?'>" +
    "<div class='remHead'><img class='thumb' src='" + remUrl({ id: r.id, blob: r.thumb || r.blob }) + "' alt='Foto'>" +
    "<div>" + (ids.length > 1 ? "Foto " + (i + 1) + " de " + ids.length : "") + "<h2>¿Qué es esta foto?</h2>" + esc(localName(r.storeId)) + "</div></div>" +
    (i + 1 < ids.length ? "<label class='chk'><input type='checkbox' id='remAll'> Usar lo mismo para las que faltan</label>" : "") +
    "<div class='remGrid'>" + opts.map(function (c) {
      return "<button class='small' data-act='remSet' data-c='" + esc(c) + "' aria-pressed='" + (gastoKey(c) === current) + "'>" + esc(nombreCat(c)) + "</button>";
    }).join("") + "<div id='remAdd'>" + markCatButton() + "</div></div>" +
    "<button class='big quiet' data-act='remCancel'>" + (r.que ? "Cancelar" : "Dejar sin marcar") + "</button></div>";
  sheet.hidden = false;
}
function closeMark() {
  if (!R.mark) return;
  R.mark = null;
  $("sheet").hidden = true;
  $("sheet").innerHTML = "";
  if (history.state && history.state.mark) history.back();
}
function chooseMark(que) {
  var m = R.mark;
  if (!m || m.saving) return;
  m.saving = true;
  var end = $("remAll") && $("remAll").checked ? m.ids.length : m.i + 1;
  saveMark(m.ids.slice(m.i, end), que).then(remLoad).then(function () {
    render(true);
    if (R.mark !== m) return;
    if (end < m.ids.length) openMark(m.ids, end);
    else closeMark();
  }, function () {
    m.saving = false;
    if (R.mark === m) render(true);
    alert("No pude guardar la marca. Probá de nuevo.");
  });
}
function remBtns(kind, id) {
  var cls = kind === "loose" ? "big quiet" : "small";
  var a = " data-kind='" + kind + "'" + (id ? " data-id='" + esc(id) + "'" : "");
  return "<div class='pair'><button class='" + cls + "' data-act='remCam'" + a + ">Sacar foto</button><button class='" + cls + "' data-act='remGal'" + a + ">Subir de la galería</button></div>";
}
function targetFromEl(el) {
  var kind = el.getAttribute("data-kind"), id = el.getAttribute("data-id");
  if (kind === "local") return { kind: kind, storeId: id };
  if (kind === "buy") return { kind: "buy" };
  if (kind === "search") return { kind: "search" };
  if (kind === "purchase") { var p = S.purchases.filter(function (x) { return x.id === id; })[0]; return { kind: "purchase", purchaseId: id, storeId: p ? p.storeId : null }; }
  var sel = $("looseStore"); return { kind: "loose", storeId: sel ? sel.value : "" };
}
function renderBuyRems() {
  var box = $("bRems"); if (!box) return;
  box.innerHTML = R.buy.length ? "<div class='thumbs'>" + R.buy.map(function (c, i) { c.tmpUrl = c.tmpUrl || URL.createObjectURL(c.thumb || c.blob); return "<span class='thumbwrap'><span class='thumb'><img src='" + c.tmpUrl + "' alt='Foto'></span><button class='small' data-act='buyRemDel' data-i='" + i + "'>Quitar</button></span>"; }).join("") + "</div>" : "<p class='muted'>Sin foto todavía.</p>";
}
function openViewer(id) {
  var r = R.list.filter(function (x) { return x.id === id; })[0]; if (!r) return;
  R.view = id;
  var v = $("viewer");
  R.full = URL.createObjectURL(r.blob);
  v.innerHTML = "<div class='vtop'><span>" + esc(localName(r.storeId)) + "</span><button class='small' data-act='remClose'>Cerrar</button></div>" +
    "<div class='vimg'><img src='" + R.full + "' alt='Foto'></div>" +
    "<div class='vbot'><button class='big quiet' data-act='remMark' data-id='" + esc(r.id) + "'>" +
    (r.que ? esc(r.que) + " · Cambiar marca" : "Marcar foto") + "</button><button class='big danger' data-act='remDel' data-id='" + esc(r.id) + "'>Borrar esta foto</button></div>";
  v.hidden = false;
}
function closeViewer() { $("viewer").hidden = true; URL.revokeObjectURL(R.full); R.view = null; }

// ZIP sin compresión (las fotos ya son JPEG), hecho en el celu.
var CRC_T = null;
function crc32(u8) {
  if (!CRC_T) { CRC_T = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; } }
  var crc = 0xffffffff; for (var i = 0; i < u8.length; i++) crc = CRC_T[(crc ^ u8[i]) & 0xff] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0;
}
function makeZip(files) {
  var enc = new TextEncoder(), parts = [], central = [], off = 0;
  var d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  files.forEach(function (f) {
    var name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    var lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, f.data);
    var ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + size;
  });
  var cdSize = central.reduce(function (a, p) { return a + p.length; }, 0);
  var end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: "application/zip" });
}
function blobBytes(b) { return b.arrayBuffer ? b.arrayBuffer().then(function (a) { return new Uint8Array(a); }) : new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { res(new Uint8Array(fr.result)); }; fr.readAsArrayBuffer(b); }); }
function safeName(s) { return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "local"; }
function remFileName(r, i) {
  var p = r.purchaseId ? S.purchases.filter(function (x) { return x.id === r.purchaseId; })[0] : null;
  var d = new Date(r.t), pad = function (n) { return (n < 10 ? "0" : "") + n; };
  return "foto-" + pad(i + 1) + "-" + safeName(localName(r.storeId)) + (p ? "-" + safeName(p.cat) : "") + (r.que ? "-" + safeName(r.que) : "") + "-" + pad(d.getDate()) + pad(d.getMonth() + 1) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".jpg";
}
function downloadBlob(blob, name) {
  var u = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(u); }, 30000);
}
function exportRemitos() {
  if (!R.list.length) { ui.msg = "Todavía no hay fotos guardadas."; render(); return; }
  var files = [];
  Promise.all(R.list.map(function (r) { return blobBytes(r.blob); })).then(function (arrs) {
    arrs.forEach(function (a, i) { files.push({ name: remFileName(R.list[i], i), data: a, blob: R.list[i].blob }); });
    var shareFiles = files.map(function (f) { return new File([f.blob], f.name, { type: "image/jpeg" }); });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: shareFiles })) {
      return navigator.share({ files: shareFiles, title: "Fotos de Flores" }).then(function () { ui.msg = "Fotos compartidas."; render(); }, function (e) { if (e && e.name === "AbortError") return; zipDownload(files); });
    }
    zipDownload(files);
  }).catch(function () { ui.msg = "No pude preparar las fotos."; render(); });
}
function zipDownload(files) {
  var d = new Date(), pad = function (n) { return (n < 10 ? "0" : "") + n; };
  downloadBlob(makeZip(files), "fotos-flores-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + ".zip");
  ui.msg = "Descargué " + files.length + (files.length === 1 ? " foto" : " fotos") + " en un archivo ZIP (carpeta Descargas).";
  render();
}


// ---------- modo prueba: recorrido simulado desde el estacionamiento ----------
var SIM = { on: false, speed: 5, timer: null, last: 0, backup: null, backupR: null, path: null, target: null, walk: 0, waitUntil: 0 };
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function startSim() {
  if (SIM.on) return;
  SIM.backup = clone(S); SIM.backupR = R.list.slice();
  SIM.on = true;
  if (ui.watchId !== null) { navigator.geolocation.clearWatch(ui.watchId); ui.watchId = null; }
  ui.gpsOn = true; ui.follow = true; ui.gpsErr = ""; ui.focusId = null; ui.arrived = null; ui.notified = null; ui.backToCar = false; ui.msg = ""; ui.tab = "ahora";
  $("centerBtn").hidden = true;
  var pk = parking();
  ui.gps = { lat: pk.lat, lng: pk.lng, acc: 5, t: Date.now(), sim: true };
  SIM.path = null; SIM.target = null; SIM.walk = 0; SIM.waitUntil = 0;
  $("simBar").hidden = false; document.body.classList.add("sim");
  showTab(); recompute(true); drawMap(false); updateMeMarker(); render();
  SIM.last = Date.now();
  if (SIM.timer) clearInterval(SIM.timer);
  SIM.timer = setInterval(simTick, 500);
  try { if (navigator.wakeLock) navigator.wakeLock.request("screen").then(function (w) { ui.wake = w; }).catch(function () {}); } catch (e) {}
}
function exitSim() {
  if (!SIM.on) return;
  closeMark();
  if (SIM.timer) clearInterval(SIM.timer);
  SIM.timer = null; SIM.on = false;
  S = SIM.backup || S; SIM.backup = null;
  R.list = SIM.backupR || []; SIM.backupR = null;
  $("simBar").hidden = true; document.body.classList.remove("sim");
  ui.gpsOn = false; ui.gps = null; ui.arrived = null; ui.notified = null; ui.focusId = null; ui.backToCar = false;
  ui.msg = "Saliste de la prueba. Tus datos reales están como antes.";
  try { if (ui.wake) ui.wake.release(); } catch (e) {}
  ui.wake = null;
  updateMeMarker(); recompute(true); drawMap(false);
  farFitKey = ""; if (!SIM.on) fitFar();
  showTab();
  startGps(); // vuelve a leer el GPS real
}
function simTarget() {
  if (ui.backToCar) return { id: "__auto", lat: parking().lat, lng: parking().lng };
  return nextStop();
}
function simBuildPath(t) {
  var wp = walkPath(ui.gps, t);
  var pts = wp.pts.map(fromXY);
  if (pts.length < 2) pts = [{ lat: ui.gps.lat, lng: ui.gps.lng }, { lat: t.lat, lng: t.lng }];
  var cum = [0];
  for (var i = 1; i < pts.length; i++) cum.push(cum[i - 1] + euclid(pts[i - 1], pts[i]));
  SIM.path = { pts: pts, cum: cum, len: cum[cum.length - 1] }; SIM.walk = 0; SIM.target = t.id;
}
function simPointAt(d) {
  var P = SIM.path;
  for (var i = 1; i < P.pts.length; i++) {
    if (P.cum[i] >= d) {
      var seg = P.cum[i] - P.cum[i - 1], f = seg > 0 ? (d - P.cum[i - 1]) / seg : 0;
      return { lat: P.pts[i - 1].lat + (P.pts[i].lat - P.pts[i - 1].lat) * f, lng: P.pts[i - 1].lng + (P.pts[i].lng - P.pts[i - 1].lng) * f };
    }
  }
  return P.pts[P.pts.length - 1];
}
function simTick() {
  if (!SIM.on) return;
  var now = Date.now(), dt = Math.min(2, (now - SIM.last) / 1000); SIM.last = now;
  var t = simTarget();
  if (!t || !ui.gps) return;
  if (now < SIM.waitUntil) return;
  // llegó: espera a que marque Compré / No encontré
  if (!ui.backToCar && ui.arrived === t.id) return;
  if (!SIM.path || SIM.target !== t.id) simBuildPath(t);
  SIM.walk += 1.3 * SIM.speed * dt;
  var p = simPointAt(SIM.walk);
  // al final del camino queda parado en el local
  if (SIM.walk >= SIM.path.len) p = { lat: t.lat, lng: t.lng };
  ui.gps = { lat: p.lat, lng: p.lng, acc: 5, t: now, sim: true };
  refresh(true);
}
function setSimSpeed(x) { SIM.speed = x; render(); }

// Lejos de Flores: mostrar la ruta desde el estacionamiento y encuadrarla.
var farFitKey = "";
function fitFar() {
  if (!map || SIM.on || !ui.gps || nearZone(ui.gps)) { if (!ui.gps || (ui.gps && nearZone(ui.gps))) farFitKey = ""; return; }
  var key = cache.route.map(function (s) { return s.id; }).join(",") + "|" + (ui.backToCar ? "car" : "");
  if (key === farFitKey) return;
  farFitKey = key;
  var pk = parking();
  var pts = [];
  if (cache.start) pts.push([cache.start.lat, cache.start.lng]);
  if (ui.backToCar) pts.push([pk.lat, pk.lng]);
  else if (cache.route[0]) pts.push([cache.route[0].lat, cache.route[0].lng]);
  if (pts.length >= 2) map.fitBounds(pts, { padding: [48, 48], maxZoom: 18, animate: false });
}

// ---------- acciones ----------
function setStatus(id, s) { S.status[id] = { s: s, t: Date.now() }; save(); ui.focusId = null; ui.arrived = null; ui.notified = null; }
function doNotFound() { var f = focusStore(); if (!f) return; setStatus(f.id, "notfound"); ui.msg = "Anotado: no encontraste en " + f.nombre + ". Ruta recalculada."; refresh(); }
function openBuy() {
  var f = focusStore(); if (!f) return;
  var l = lookingFor(f), cats = allRubros();
  var first = l[0] || (f.vende || [])[0] || cats[0];
  var sheet = $("sheet");
  sheet.innerHTML = "<div class='box'><h2 style='margin:0 0 6px'>Compré en " + esc(f.nombre) + "</h2>" +
    "<label class='f'>¿Qué compraste?</label><select id='bCat'>" + cats.map(function (c) { return "<option value='" + esc(c) + "'" + (c === first ? " selected" : "") + ">" + esc(nombreCat(c)) + "</option>"; }).join("") + "</select>" +
    "<label class='f'>Monto gastado ($)</label><input id='bAmt' type='number' inputmode='decimal' placeholder='80000'>" +
    "<label class='f'>Cantidad de prendas</label><input id='bQty' type='number' inputmode='numeric' value='1'>" +
    "<label class='f'>Nota (opcional)</label><input id='bNote' type='text'>" +
    "<label class='chk'><input id='bDone' type='checkbox' checked> Ya conseguí todo de este rubro</label>" +
    "<label class='f'>Foto (opcional)</label>" + remBtns("buy") + "<div id='bRems'></div>" +
    "<div id='bErr' class='muted' style='color:#a32020'></div>" +
    "<button class='big good' data-act='buySave'>Guardar compra</button><button class='big quiet' data-act='buyCancel'>Cancelar</button></div>";
  sheet.hidden = false;
  R.buy.forEach(function (c) { if (c.tmpUrl) URL.revokeObjectURL(c.tmpUrl); }); R.buy = [];
  renderBuyRems();
}
function saveBuy() {
  var f = focusStore(); if (!f) return;
  var cat = $("bCat").value, amt = Number(String($("bAmt").value).replace(",", ".")), qty = Number(String($("bQty").value).replace(",", "."));
  if (!cat || !isFinite(amt) || amt <= 0) { $("bErr").textContent = "Poné cuánto gastaste."; return; }
  var t = Date.now(), pid = newId();
  rememberLocal(f.id);
  S.purchases.push({ id: pid, storeId: f.id, cat: cat, amount: amt, qty: isFinite(qty) && qty > 0 ? qty : 1, note: $("bNote").value, t: t });
  S.status[f.id] = { s: "bought", t: t };
  var done = $("bDone").checked;
  if (done) S.catState[cat] = { done: true, t: t };
  save(); $("sheet").hidden = true;
  var pend = R.buy; R.buy = [];
  if (pend.length) {
    Promise.all(pend.map(function (c) { if (c.tmpUrl) URL.revokeObjectURL(c.tmpUrl); return remPut({ id: "r" + newId(), purchaseId: pid, storeId: f.id, blob: c.blob, thumb: c.thumb, w: c.w, h: c.h, t: Date.now() }); }))
      .then(remLoad, remLoad).then(function () { render(); });
  }
  ui.focusId = null; ui.arrived = null; ui.notified = null;
  ui.msg = "Guardado: " + money(amt) + " en " + nombreCat(cat) + " (" + f.nombre + ")." + (done ? " " + nombreCat(cat) + " conseguido, ruta recalculada." : "");
  refresh();
}
function backPending(id) { S.status[id] = { s: "pending", t: Date.now() }; save(); ui.msg = ""; refresh(); }
function toggleCat(c, done) { S.catState[c] = { done: done, t: Date.now() }; save(); refresh(); }
function addCat() { var el = $("newCat"); if (sumarCategoria(el.value || "")) return; el.value = ""; refresh(); }
function delCat(c) { S.catsAdded = S.catsAdded.filter(function (x) { return x !== c; }); if (S.catsRemoved.indexOf(c) < 0) S.catsRemoved.push(c); save(); refresh(); }
function delPurchase(id) {
  var rs = remFor(id);
  if (rs.length && !confirm("Esta compra tiene " + rs.length + (rs.length === 1 ? " foto" : " fotos") + ". ¿Borrar la compra y sus fotos?")) return;
  S.purchases = S.purchases.filter(function (p) { return p.id !== id; }); save();
  Promise.all(rs.map(function (r) { return remDelete(r.id); })).then(remLoad, remLoad).then(function () { refresh(); });
}
function setManual(id) { var s = storeById(id); if (!s) return; S.manualPos = { lat: s.lat, lng: s.lng, t: Date.now(), id: s.id }; save(); refresh(); }
function summaryText() {
  var total = totalSpent(), rest = uncategorized(total);
  var lines = ["Compras en Flores - " + new Date().toLocaleDateString("es-AR"), "Total: " + money(total) + unitsLabel(totalUnits())];
  allRubros().forEach(function (c) { if (spentBy(c)) lines.push("- " + nombreCat(c) + ": " + money(spentBy(c)) + unitsLabel(unitsBy(c))); });
  if (rest > 0) lines.push("- Sin categoría: " + money(rest));
  lines.push("", "Detalle por local:");
  expenseIds(false).forEach(function (id) {
    var a = localAmounts(id);
    lines.push(localName(id) + ": " + money(a.total));
    Object.keys(a.cats).forEach(function (c) { lines.push("- " + nombreCat(c) + ": " + money(a.cats[c])); });
    if (a.total > a.sum) lines.push("- Sin categoría: " + money(a.total - a.sum));
  });
  return lines.join("\n");
}
function copySummary() {
  var txt = summaryText();
  function fallback() { var ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); ui.msg = "Resumen copiado."; } catch (e) { ui.msg = "No pude copiar."; } document.body.removeChild(ta); render(); }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { ui.msg = "Resumen copiado."; render(); }, fallback); else fallback();
}
function gmapsUrl(list) {
  if (!list.length) return "https://www.google.com/maps";
  var d = list[list.length - 1], wp = list.slice(0, -1).map(function (s) { return s.lat + "," + s.lng; }).join("%7C");
  return "https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=" + d.lat + "," + d.lng + (wp ? "&waypoints=" + wp : "");
}

// ---------- buscador de proveedores por foto ----------
// La foto va a un servidor propio (Búsqueda rápida) o se comparte para mandarla a Timón.
// El código y las búsquedas quedan en el celular.
var BUSCADOR_URL = "https://buscador-production-fdca062b.up.railway.app";
var BKEY = "compras-flores-buscador-v1", XKEY = "compras-flores-extra-v1";
var B = { photo: null, nota: "", codigo: "", codigoTmp: "", jobs: [], timer: null, rubros: [], askCode: false, badge: false, msg: "" };
function cargarBuscador() { try { var o = JSON.parse(almacen.getItem(BKEY) || "{}"); B.codigo = o.codigo || ""; B.jobs = o.jobs || []; } catch (e) {} }
function bSave() { try { almacen.setItem(BKEY, JSON.stringify({ codigo: B.codigo, jobs: B.jobs.slice(0, 10) })); } catch (e) {} }
function serverUrl() { try { return localStorage.getItem("compras-flores-buscador-url") || BUSCADOR_URL; } catch (e) { return BUSCADOR_URL; } }
function loadExtra() { try { return JSON.parse(almacen.getItem(XKEY) || "[]"); } catch (e) { return []; } }
function saveExtra(l) { try { almacen.setItem(XKEY, JSON.stringify(l)); } catch (e) {} }
function mergeExtra() { loadExtra().forEach(function (s) { if (!storeById(s.id)) DATA.locales.push(s); }); }
var LISTAKEY = "compras-flores-lista-v1";
function listaMeli() {
  if (esMeli !== undefined) return esMeli;
  const opcion = new URLSearchParams(location.search).get("meli");
  if (opcion === "1") localStorage.setItem(LISTAKEY, "meli");
  if (opcion === "0") localStorage.removeItem(LISTAKEY);
  esMeli = localStorage.getItem(LISTAKEY) === "meli";
  return esMeli;
}
function storagePrefixMeli() {
  if (!listaMeli()) return;
  KEY = "compras-flores-meli-app-v1";
  PKEY = "compras-flores-meli-prioridad-v1";
  DESTKEY = "compras-flores-meli-destinos-v1";
  DESTACT = "compras-flores-meli-destino-activo-v1";
  PROXKEY = "compras-flores-meli-proxima-v1";
  BKEY = "compras-flores-meli-buscador-v1";
  XKEY = "compras-flores-meli-extra-v1";
  NKEY = "compras-flores-meli-nombres-v1";
  HKEY = "compras-flores-meli-ocultos-v1";
  TELKEY = "compras-flores-meli-tel-v1";
  TIMONKEY = "compras-flores-meli-timon-v1";
  TIMONHILO = "compras-flores-meli-timon-hilo-v1";
  OKEY = "compras-flores-meli-orden-v1";
  OLKEY = "compras-flores-meli-orden-locales-v1";
  OCKey = "compras-flores-meli-orden-calles-v1";
  ORKEY = "compras-flores-meli-orden-calles-sentido-v1";
  S = load();
}
var HKEY = "compras-flores-ocultos-v1";
function loadHidden() { try { return JSON.parse(almacen.getItem(HKEY) || "[]"); } catch (e) { return []; } }
function saveHidden(l) { try { almacen.setItem(HKEY, JSON.stringify(l)); } catch (e) {} }
function dropHidden() {
  var hidden = loadHidden();
  if (hidden.length) DATA.locales = DATA.locales.filter(function (s) { return hidden.indexOf(s.id) < 0; });
}
function blobToDataUrl(b) { return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { rej(fr.error); }; fr.readAsDataURL(b); }); }
function photoName() { var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; }; return "prenda-flores-" + p(d.getDate()) + p(d.getMonth() + 1) + "-" + p(d.getHours()) + p(d.getMinutes()) + ".jpg"; }
function bPhotoFile() { return B.photo ? new File([B.photo.blob], B.photo.name, { type: "image/jpeg" }) : null; }
function onSearchPhoto(c) {
  if (B.photo && B.photo.url) URL.revokeObjectURL(B.photo.url);
  B.photo = { blob: c.blob, thumb: c.thumb, url: URL.createObjectURL(c.blob), name: photoName() };
  B.msg = ""; render();
}
function bDiscard() { if (B.photo && B.photo.url) URL.revokeObjectURL(B.photo.url); B.photo = null; B.msg = ""; render(); }
function bNotify(text) { B.msg = text; if (ui.tab !== "buscar") B.badge = true; try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {} paintBadge(); render(); }
function paintBadge() { var t = document.querySelector("#tabs [data-tab=buscar]"); if (t) t.classList.toggle("badge", !!B.badge); }
// Mandar a Timón: menú de compartir del celu con la foto; si no se puede, la descarga.
function sendToTimon() {
  var f = bPhotoFile(); if (!f) return;
  var text = "Para Timón: buscame proveedores de esta prenda" + (B.nota ? " (" + B.nota + ")" : "") + ".";
  window.__lastShare = { name: f.name, type: f.type, size: f.size, text: text };
  if (navigator.share && navigator.canShare && navigator.canShare({ files: [f] })) {
    navigator.share({ files: [f], title: "Prenda para Timón", text: text }).then(function () { B.msg = "Listo. Cuando Timón conteste, te llega por el chat."; render(); }, function (e) { if (e && e.name === "AbortError") return; downloadPhoto(f); });
    return;
  }
  downloadPhoto(f);
}
function downloadPhoto(f) { downloadBlob(f, f.name); B.msg = "Descargué la foto (carpeta Descargas). Mandásela al chat de Timón."; render(); }
function bReadInputs() { var n = $("bNota"), c = $("bCodigo"), k = $("bNuevaCat"); if (n) B.nota = n.value; if (c) B.codigoTmp = c.value; if (k && B.pick) B.pick.texto = k.value; }
function saveCode() { var v = String(B.codigoTmp || "").trim(); if (!v) return; B.codigo = v; B.askCode = false; B.codigoTmp = ""; bSave(); quickSearch(); }
function quickSearch() {
  if (!B.photo) return;
  if (!B.codigo) { B.askCode = true; render(); return; }
  B.msg = "Mandando la foto…"; render();
  var photo = B.photo, nota = B.nota;
  blobToDataUrl(photo.blob).then(function (img) {
    return fetch(serverUrl() + "/buscar", { signal: AbortSignal.timeout(20000), method: "POST", headers: { "Content-Type": "application/json", "X-Codigo": B.codigo }, body: JSON.stringify({ imagen: img, nota: nota, perfil: listaMeli() ? 'meli' : 'juanma' }) });
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) { return { st: r.status, j: j }; });
  }).then(function (x) {
    if (x.st === 401) { B.codigo = ""; bSave(); B.askCode = true; B.msg = "El código de acceso no es correcto. Cargalo de nuevo."; render(); return; }
    if (x.st === 429) { B.msg = x.j.error === "ocupado" ? "El buscador está ocupado. Probá en un ratito o mandásela a Timón." : "Llegaste al límite de búsquedas por hora. Mandásela a Timón."; render(); return; }
    if (x.st === 503) { B.msg = "La búsqueda rápida todavía no está activada (falta la clave de IA). Mientras, mandásela a Timón."; render(); return; }
    if (x.st !== 202 || !x.j.id) { B.msg = "No pude empezar la búsqueda. Probá de nuevo o mandásela a Timón."; render(); return; }
    return blobToDataUrl(photo.thumb || photo.blob).then(function (th) {
      B.jobs.unshift({ id: x.j.id, t: Date.now(), estado: "buscando", nota: nota, thumb: th, resultados: [], prenda: "" });
      bSave(); bDiscard(); B.nota = ""; B.msg = "Buscando… te aviso cuando termine (2–3 min). Podés seguir usando el mapa."; render(); bPoll();
    });
  }).catch(function () { B.msg = "Sin conexión con el buscador. Probá de nuevo o mandásela a Timón."; render(); });
}
function bPending() { return B.jobs.filter(function (j) { return j.estado === "buscando"; }); }
function bPoll() {
  if (B.timer) return;
  B.timer = setInterval(function () {
    var pend = bPending();
    if (!pend.length) { clearInterval(B.timer); B.timer = null; return; }
    pend.forEach(function (job) {
      if (job.polling) return; job.polling = true;
      fetch(serverUrl() + "/buscar/" + encodeURIComponent(job.id), { signal: AbortSignal.timeout(15000), headers: { "X-Codigo": B.codigo } }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { st: r.status, j: j }; });
      }).then(function (x) {
        job.polling = false;
        if (x.st === 404) { job.estado = "error"; job.error = "La búsqueda se perdió en el servidor. Probá de nuevo."; }
        else if (x.st === 200 && x.j.estado && x.j.estado !== "buscando") {
          job.estado = x.j.estado; job.prenda = x.j.prenda || ""; job.aviso = x.j.aviso || ""; job.error = x.j.error || "";
          job.resultados = (x.j.resultados || []).slice(0, 8);
        } else if (Date.now() - job.t > 20 * 60000) { job.estado = "error"; job.error = "La búsqueda tardó demasiado. Probá de nuevo o mandásela a Timón."; }
        else return;
        bSave();
        bNotify(job.estado === "listo" ? "¡Terminó la búsqueda! " + job.resultados.length + (job.resultados.length === 1 ? " proveedor encontrado." : " proveedores encontrados.") : "La búsqueda falló: " + (job.error || "error"));
      }, function () { job.polling = false; });
    });
  }, 8000);
}
function bCats() {
  var cats = allRubros().filter(function (c) { return B.rubros.indexOf(c) >= 0; });
  return cats.length ? cats : [missing()[0] || rubros()[0] || "Otros"];
}
function bCatText(cats) {
  cats = nombresCats(cats);
  return cats.length === 1 ? cats[0] : cats.slice(0, -1).join(", ") + " y " + cats[cats.length - 1];
}

function normCat(t) {
  return String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
function catsFromText(text) {
  var t = normCat(text), found = [];
  function hit(cat, re) { if (re.test(t) && found.indexOf(cat) < 0) found.push(cat); }
  hit("Remeras", /remera|musculosa/);
  hit("Bermudas", /bermuda/);
  hit("Chombas", /chomba|\bpolo/);
  hit("Jeans", /jean/);
  hit("Buzos", /buzo|hoodie|canguro/);
  hit("Camperas", /campera/);
  hit("Camisas", /camisa/);
  hit("Pantalones", /pantalon/);
  allRubros().forEach(function (c) {
    var n = normCat(c);
    if (n && t.indexOf(n) >= 0 && found.indexOf(c) < 0) found.push(c);
  });
  return found;
}
function rememberCats(cats) {
  cats.forEach(function (c) {
    if (allRubros().indexOf(c) >= 0) return;
    if (S.catsAdded.indexOf(c) < 0) S.catsAdded.push(c);
    S.catsRemoved = S.catsRemoved.filter(function (x) { return x !== c; });
  });
  save();
}
function catsPreview(r) {
  var detected = catsFromText([r.vende, r.parecido, r.nombre].filter(Boolean).join(" "));
  return detected.length ? detected : bCats();
}
function catsForResult(r) {
  var cats = catsPreview(r);
  rememberCats(cats);
  return cats;
}
function linkKind(url) {
  if (/avellanedaauntoque\.com/i.test(url)) return "avellaneda";
  if (/instagram\.com/i.test(url)) return "instagram";
  if (/wa\.me|whatsapp/i.test(url)) return "whatsapp";
  return "web";
}
function linkLabel(kind) {
  if (kind === "avellaneda") return "Ver Avellaneda a un Toque";
  return kind === "instagram" ? "Ver Instagram" : kind === "whatsapp" ? "Ver catálogo de WhatsApp" : "Ver página";
}
function resultLinks(r) {
  var out = [], seen = {};
  function add(url) {
    if (!/^https?:\/\//i.test(url || "") || seen[url]) return;
    seen[url] = true;
    out.push({ url: url, kind: linkKind(url) });
  }
  add(r.instagram); add(r.whatsapp); add(r.catalogo); add(r.avellaneda); add(r.web); add(r.link);
  [r.vende, r.parecido, r.nota].forEach(function (txt) {
    String(txt || "").replace(/https?:\/\/[^\s"'<>]+/gi, function (u) { add(u.replace(/[),.;]+$/, "")); return u; });
  });
  return out;
}
function linksHtml(links) {
  if (!links || !links.length) return "";
  return links.map(function (l) {
    return "<p><a class='lnk' href='" + esc(l.url) + "' target='_blank' rel='noopener'>" + esc(linkLabel(l.kind)) + "</a></p>";
  }).join("");
}
function tienePunto(s) {
  return !!(s && s.lat !== null && s.lng !== null && isFinite(s.lat) && isFinite(s.lng));
}
function buscarPunto(q) {
  return fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ar&q=" + encodeURIComponent(q + ", Ciudad Autónoma de Buenos Aires"), { signal: AbortSignal.timeout(8000), headers: { "Accept-Language": "es" } })
    .then(function (x) { if (!x.ok) throw Error(); return x.json(); })
    .then(function (a) {
      var p = a && a[0] ? { lat: Number(a[0].lat), lng: Number(a[0].lon) } : null;
      if (!p || !isFinite(p.lat) || !isFinite(p.lng) || euclid(p, parking()) > 6000) return null;
      return p;
    });
}
function calleYNumero(dir) {
  var t = String(dir || "");
  var re = /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]+(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ.]+){0,4})\s+(\d{2,5})\b/g;
  var m;
  while ((m = re.exec(t))) {
    var street = m[1].trim();
    var lastWord = street.split(/\s+/).pop().toLowerCase().replace(/\./g, "");
    if (/^(local|piso|locales)$/.test(lastWord)) continue;
    return street + " " + m[2];
  }
  return "";
}
function mismoTexto(a, b) {
  return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase() && String(a || "").trim() !== "";
}
function destinoEsDelLocal(d, st) {
  if (!d || !st || d.id === "parking") return false;
  if (d.id === st.id || d.id === "store-" + st.id) return true;
  if (mismoTexto(d.nombre, st.nombre)) return true;
  var calleSt = calleYNumero(st.direccion);
  var calleD = calleYNumero(d.direccion);
  return !!(calleSt && calleD && mismoTexto(calleSt, calleD));
}
function sincronizarDestinoConLocal(st) {
  if (!st || !tienePunto(st)) return;
  var list = loadDestinos();
  var cambio = false;
  list.forEach(function (d) {
    if (!destinoEsDelLocal(d, st)) return;
    if (d.lat !== st.lat || d.lng !== st.lng) {
      d.lat = st.lat; d.lng = st.lng; cambio = true;
    }
  });
  if (cambio) saveDestinos(list);
}
// Cada respuesta se aplica sobre la lista actual, nunca sobre una copia vieja.
var ubicando = false, timerUbicar;
async function completarDirecciones() {
  if (ubicando || !navigator.onLine || !DATA || SIM.on) return;
  clearTimeout(timerUbicar);
  ubicando = true;
  try {
    for (const original of loadExtra()) {
      if (!original.pendiente && (original.manual || original.verificado || !calleYNumero(original.direccion))) continue;
      if (SIM.on || !navigator.onLine) break;
      let punto, calle;
      try {
        if (original.pendiente === "calle") {
          const r = await fetch("https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=" + original.lat + "&lon=" + original.lng,
            { signal: AbortSignal.timeout(8000), headers: { "Accept-Language": "es" } });
          if (!r.ok) break;
          calle = dirNombre(await r.json());
        } else {
          punto = await buscarPunto(calleYNumero(original.direccion) || original.direccion);
        }
      } catch { break; }
      if (SIM.on) break;
      const lista = loadExtra(), s = lista.find(x => x.id === original.id);
      if (s && s.direccion === original.direccion && s.lat === original.lat && s.lng === original.lng) {
        if (calle) s.direccion = calle;
        if (punto && (!tienePunto(s) || euclid(s,punto)>80)) Object.assign(s,punto);
        delete s.pendiente;
        s.verificado = true;
        saveExtra(lista);
        const vivo = storeById(s.id);
        if (vivo) {
          Object.assign(vivo, { lat:s.lat, lng:s.lng, direccion:s.direccion });
          sincronizarDestinoConLocal(vivo);
          recompute(true); drawMap(false); render(false,true); paintDestBar();
        }
      }
      await new Promise(ok => setTimeout(ok, 1100));
    }
  } finally {
    ubicando = false;
    if (loadExtra().some(s => s.pendiente || (!s.manual && !s.verificado && calleYNumero(s.direccion))))
      timerUbicar = setTimeout(completarDirecciones, 15000);
  }
}
function addResultToRoute(jobId, i) {
  var job = B.jobs.filter(function (j) { return j.id === jobId; })[0]; if (!job) return;
  var r = job.resultados[i]; if (!r) return;
  var yaDup = localYaEnLista(r);
  if (yaDup) {
    var catsYa = (B.pick && B.pick.cats && B.pick.cats.length) ? B.pick.cats.slice() : (yaDup.vende || []).slice();
    B.pick = null;
    guardarCatsLocal(yaDup, catsYa);
    r.agregado = yaDup.id; bSave();
    B.msg = "Ya está en la lista. Actualicé las categorías de " + yaDup.nombre + ".";
    refresh(); drawMap(false);
    return;
  }
  var cats = (B.pick && B.pick.cats && B.pick.cats.length) ? B.pick.cats.slice() : catsForResult(r);
  rememberCats(cats);
  B.pick = null;
  function put(lat, lng, sinMapa) {
    var id = "x-" + safeName(r.nombre).toLowerCase() + "-" + Date.now().toString(36);
    var s = { id: id, nombre: r.nombre, direccion: r.direccion || "", lat: lat, lng: lng, vende: cats, nota: [r.vende, r.precio ? "Precio: " + r.precio : "", r.minimo ? "Mínimo: " + r.minimo : ""].filter(Boolean).join(" · "), web: r.link || "", links: resultLinks(r), extra: true };
    if (s.direccion) s.pendiente = "punto";
    var l = loadExtra(); l.push(s); saveExtra(l); DATA.locales.push(s);
    r.agregado = id; bSave();
    B.msg = sinMapa ? ("Sumé " + r.nombre + " a la lista. No lo pude ubicar en el mapa.") : ("Sumé " + r.nombre + " al recorrido (" + bCatText(cats) + ").");
    refresh(); drawMap(false);
  }
  if (tienePunto(r)) { put(Number(r.lat), Number(r.lng)); completarDirecciones(); return; }
  // Sin punto: le pide al buscador que busque la dirección (Instagram, Avellaneda a un Toque, web) y la ubique en Flores.
  B.msg = "Sumando " + r.nombre + "… busco su dirección."; render();
  pedirUbicacion({ nombre: r.nombre, direccion: r.direccion || "", instagram: r.instagram || "", avellaneda: r.avellaneda || "", web: r.web || "", link: r.link || "" }).then(function (u) {
    if (u && Number.isFinite(u.lat) && Number.isFinite(u.lng)) {
      if (!r.direccion && u.direccion) r.direccion = u.direccion;
      r.lat = u.lat; r.lng = u.lng;
      put(u.lat, u.lng);
    } else if (r.direccion && calleYNumero(r.direccion) && navigator.onLine) {
      return buscarPunto(calleYNumero(r.direccion)).catch(function () { return null; }).then(function (p) {
        if (p) { r.lat = p.lat; r.lng = p.lng; put(p.lat, p.lng); }
        else sinUbicar(put, r);
      });
    } else sinUbicar(put, r);
  });
}
function pedirUbicacion(datos) {
  if (!navigator.onLine || !B.codigo) return Promise.resolve(null);
  return fetch(serverUrl() + "/ubicar", { signal: AbortSignal.timeout(25000), method: "POST", headers: { "Content-Type": "application/json", "X-Codigo": B.codigo }, body: JSON.stringify(datos) })
    .then(function (x) { return x.ok ? x.json() : null; }).catch(function () { return null; });
}
function sinUbicar(put, r) {
  put(null, null, true);
  B.sinUbicar = r.agregado;
  B.msg = "Sumé " + r.nombre + " a la lista, pero no encontré su dirección. Podés ubicarlo tocando el mapa o escribiendo la calle.";
  refresh(); drawMap(false);
}
function guardarPuntoLocal(id, lat, lng, direccion) {
  var l = loadExtra(), s = l.filter(function (x) { return x.id === id; })[0];
  if (s) { s.lat = lat; s.lng = lng; if (direccion && !s.direccion) s.direccion = direccion; delete s.pendiente; s.manual = true; saveExtra(l); }
  var vivo = storeById(id);
  if (vivo) { vivo.lat = lat; vivo.lng = lng; if (direccion && !vivo.direccion) vivo.direccion = direccion; delete vivo.pendiente; vivo.manual = true; sincronizarDestinoConLocal(vivo); }
  B.sinUbicar = null; ui.ubicarTocando = null; pintarAvisoUbicar();
  refresh(); drawMap(false);
}
function pintarAvisoUbicar() {
  var a = $("avisoUbicar");
  if (!ui.ubicarTocando) { if (a) a.hidden = true; return; }
  if (!a) {
    a = document.createElement("div"); a.id = "avisoUbicar";
    a.style.cssText = "position:absolute;left:10px;right:10px;top:10px;z-index:1200;background:#fff;border-radius:12px;padding:10px 12px;box-shadow:0 2px 10px rgba(0,0,0,.25);font-weight:600";
    $("map").parentNode.appendChild(a);
  }
  var s = storeById(ui.ubicarTocando);
  a.innerHTML = "Tocá el mapa donde está " + esc(s ? s.nombre : "el local") + " <button type='button' class='small' data-act='ubicarCancelar'>Cancelar</button>";
  a.hidden = false;
}
function deleteStore(id) {
  var s = storeById(id);
  if (!s) return;
  if (!confirm("¿Estás seguro de eliminarlo?")) return;
  if (expenseIds(true).indexOf(id) >= 0) { rememberLocal(id); save(); }
  if (s.extra) {
    saveExtra(loadExtra().filter(function (x) { return x.id !== id; }));
    B.jobs.forEach(function (j) { (j.resultados || []).forEach(function (r) { if (r.agregado === id) r.agregado = null; }); }); bSave();
  } else {
    var hidden = loadHidden();
    if (hidden.indexOf(id) < 0) hidden.push(id);
    saveHidden(hidden);
  }
  DATA.locales = DATA.locales.filter(function (x) { return x.id !== id; });
  if (ui.focusId === id) ui.focusId = null;
  refresh(); drawMap(false);
}
function restoreStores() {
  saveHidden([]);
  location.reload();
}
function removeExtra(id) {
  if (!confirm("¿Sacar este local que sumaste del buscador?")) return;
  if (expenseIds(true).indexOf(id) >= 0) { rememberLocal(id); save(); }
  saveExtra(loadExtra().filter(function (s) { return s.id !== id; }));
  DATA.locales = DATA.locales.filter(function (s) { return s.id !== id; });
  B.jobs.forEach(function (j) { (j.resultados || []).forEach(function (r) { if (r.agregado === id) r.agregado = null; }); }); bSave();
  if (ui.focusId === id) ui.focusId = null;
  refresh();
}

function normProveedor(n) {
  return String(n || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function localYaEnLista(r) {
  if (!r) return null;
  if (r.agregado) {
    var byId = storeById(r.agregado);
    if (byId) return byId;
  }
  var nn = normProveedor(r.nombre);
  if (!nn || !DATA || !DATA.locales) return null;
  var hits = stores().filter(function (s) { return normProveedor(s.nombre) === nn; });
  if (!hits.length) return null;
  if (hits.length > 1 && r.direccion) {
    var d = normProveedor(r.direccion);
    var byDir = hits.filter(function (s) { return normProveedor(s.direccion) === d; });
    if (byDir.length) return byDir[0];
  }
  return hits[0];
}
function guardarCatsLocal(s, cats) {
  s.vende = cats.slice();
  if (s.extra) {
    var ex = loadExtra();
    ex.forEach(function (e) { if (e.id === s.id) e.vende = cats.slice(); });
    saveExtra(ex);
  }
  if (listaMeli()) {
    var m = loadVendeMap();
    m[s.id] = cats.slice();
    saveVendeMap(m);
  }
  rememberCats(cats);
}
function pickHtml(job, r, i) {
  var ya = localYaEnLista(r);
  var open = B.pick && B.pick.job === job.id && B.pick.i === i;
  if (!open) {
    if (ya) {
      var actuales = (ya.vende || []).filter(function (c) { return c; });
      return "<p class='muted'>Ya está en la lista.</p>" +
        (actuales.length ? "<div class='bsub'>Ahora está como: " + esc(bCatText(actuales)) + "</div>" : "") +
        "<button class='big quiet' data-act='bAdd' data-id='" + esc(job.id) + "' data-i='" + i + "'>Agregar categorías</button>";
    }
    return "<button class='big quiet' data-act='bAdd' data-id='" + esc(job.id) + "' data-i='" + i + "'>Sumar al recorrido</button>" +
      "<div class='bsub'>Va como: " + esc(bCatText(catsPreview(r))) + "</div>";
  }
  var cats = allRubros();
  var h = "<p><b>¿Qué vende este proveedor?</b></p><div class='bcats'>";
  cats.forEach(function (c) {
    var on = B.pick.cats.indexOf(c) >= 0;
    h += "<button type='button' class='small" + (on ? " selon" : "") + "' data-act='bPick' data-c='" + esc(c) + "'>" + (on ? "✓ " : "") + esc(nombreCat(c)) + "</button>";
  });
  h += "</div>";
  if (B.pick.nueva) {
    h += "<label class='f' for='bNuevaCat'>Nombre de la categoría</label><input id='bNuevaCat' type='text' value='" + esc(B.pick.texto || "") + "'><button class='small' data-act='bPickSave'>Agregar</button>";
  } else {
    h += "<button class='small' data-act='bPickNew'>Agregar categoría</button>";
  }
  var yaPick = localYaEnLista(r);
  h += "<button class='big' data-act='bPickOk' data-id='" + esc(job.id) + "' data-i='" + i + "'>" + (yaPick ? "Guardar categorías" : "Sumar con estas categorías") + "</button>" +
    "<button class='big quiet' data-act='bPickNo'>Cancelar</button>";
  return h;
}
function resultHtml(job, r, i) {
  var link = /^https?:\/\//i.test(r.link || "") ? r.link : "";
  var where = r.en_flores ? "En Flores" + (r.direccion ? ": " + r.direccion : "") : (r.direccion || "");
  var canMap = true; // Siempre se puede sumar: si falta la ubicación, se busca al sumar o se marca a mano.
  return "<div class='res'><div class='rn'><span class='num'>" + (i + 1) + "</span>" + esc(r.nombre) + "</div>" +
    (r.vende ? "<p>" + esc(r.vende) + "</p>" : "") + (r.parecido ? "<p class='muted'>Parecido: " + esc(r.parecido) + "</p>" : "") +
    (r.precio ? "<p><b>Precio:</b> " + esc(r.precio) + "</p>" : "") + (r.minimo ? "<p><b>Mínimo:</b> " + esc(r.minimo) + "</p>" : "") +
    (where ? "<p>" + esc(where) + "</p>" : "") +
    linksHtml(resultLinks(r)) +
    ((r.agregado || localYaEnLista(r) || canMap) ? pickHtml(job, r, i) : "") + "</div>";
}
function renderBuscar() {
  var h = "<div class='card'><h2>Buscar proveedor por foto</h2><p class='muted'>Sacale una foto a la prenda (o a una foto de Instagram) y te busco mayoristas parecidos.</p>";
  if (!B.photo) {
    h += "<div class='pair'><button class='big' data-act='remCam' data-kind='search'>Sacar foto</button><button class='big quiet' data-act='remGal' data-kind='search'>Subir de la galería</button></div>";
  } else {
    h += "<div class='bfoto'><div class='bimg'><img src='" + B.photo.url + "' alt='Prenda a buscar'><button class='small' data-act='bDiscard'>Otra foto</button></div>" +
      "<div class='bopts'><div><button class='big' data-act='bQuick'>Búsqueda rápida</button><div class='bsub'>2–3 min · paga por uso</div></div>" +
      "<div><button class='big quiet' data-act='bTimon'>Mandar a Timón</button><div class='bsub'>5–15 min · gratis</div></div></div></div>" +
      "<label class='f'>Qué buscás (opcional)</label><input id='bNota' type='text' placeholder='Ej: bermuda sastrera, curva 38 a 48' value='" + esc(B.nota) + "'>";
    if (B.askCode) h += "<div class='card warn'><p>Poné el código de acceso del buscador (se carga una sola vez y queda en este celu).</p><input id='bCodigo' type='password' autocomplete='off' value='" + esc(B.codigoTmp || "") + "'><button class='big' data-act='bCode'>Guardar y buscar</button></div>";
  }
  if (B.msg) h += "<div class='card ok'><p>" + esc(B.msg) + "</p></div>";
  if (B.sinUbicar && storeById(B.sinUbicar) && !tienePunto(storeById(B.sinUbicar))) {
    h += "<div class='card'><button class='big' data-act='ubicarMapa' data-id='" + esc(B.sinUbicar) + "'>Marcarlo tocando el mapa</button>" +
      "<label class='f' for='ubicarCalle'>O escribí la calle y el número</label><input id='ubicarCalle' type='text' placeholder='Ej: Bacacay 2960'>" +
      "<button class='big quiet' data-act='ubicarCalle' data-id='" + esc(B.sinUbicar) + "'>Ubicar por la calle</button>" +
      (B.ubicarMsg ? "<p class='muted'>" + esc(B.ubicarMsg) + "</p>" : "") + "</div>";
  }
  h += "</div>";
  if (false && B.jobs.length) {
    var marked = false;
    h += "<label class='f'>Si sumás uno al recorrido, va como (podés marcar varias)</label>" +
      "<div class='bcats' role='group' aria-label='Categorías para sumar al recorrido'>" + allRubros().map(function (c) {
        var on = B.rubros.indexOf(c) >= 0;
        if (on) marked = true;
        return "<button class='small" + (on ? " selon" : "") + "' data-act='bCat' data-c='" + esc(c) + "' aria-pressed='" + on + "'>" + (on ? "✓ " : "") + esc(nombreCat(c)) + "</button>";
      }).join("") + "</div>";
    if (!marked) h += "<p class='muted'>Si no marcás ninguna, va como " + esc(nombreCat(bCats()[0])) + ".</p>";
  }
  B.jobs.forEach(function (job) {
    h += "<div class='card'><div class='bhead'>" + (job.thumb ? "<img src='" + job.thumb + "' alt=''>" : "") + "<div><b>" + esc(job.prenda || job.nota || "Búsqueda") + "</b><div class='muted'>" + new Date(job.t).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" }) + " · " +
      (job.estado === "buscando" ? "Buscando…" : job.estado === "listo" ? job.resultados.length + " resultados" : "No se pudo") + "</div></div></div>";
    if (job.estado === "buscando") h += "<p class='muted'>Buscando… te aviso cuando termine. Podés seguir con el mapa.</p>";
    else if (job.estado === "error") h += "<p class='muted'>" + esc(job.error || "Falló la búsqueda.") + "</p>";
    else {
      if (job.aviso) h += "<p class='muted'>" + esc(job.aviso) + "</p>";
      if (!job.resultados.length) h += "<p>No encontré proveedores parecidos. Probá mandársela a Timón.</p>";
      job.resultados.forEach(function (r, i) { h += resultHtml(job, r, i); });
    }
    h += "<button class='small' data-act='bDelJob' data-id='" + esc(job.id) + "'>Borrar esta búsqueda</button></div>";
  });
  return h;
}

// ---------- pantalla ----------
function statusTag(id) { var s = stOf(id); return s === "bought" ? "<span class='tag bought'>Compré</span>" : s === "notfound" ? "<span class='tag notfound'>No encontré</span>" : ""; }
function visitaLabel(id) {
  var s = stOf(id);
  if (s === "visited") return "Ya lo visité";
  if (s === "volver") return "Tengo que volver";
  return "No lo visité";
}

function storeLinks(s) {
  if (s.links && s.links.length) return s.links;
  return resultLinks({ web: s.web, link: s.link, instagram: s.instagram, whatsapp: s.whatsapp, catalogo: s.catalogo, avellaneda: s.avellaneda, nota: s.nota, vende: Array.isArray(s.vende) ? s.vende.join(" ") : s.vende });
}
// Ficha en la lista de Juanma: categorías por las que sumó el proveedor, y permite sumar o sacar.
var fichaCatsAviso = "";
function fichaCatsHtml(s) {
  var actuales = (s.vende || []).filter(function (c) { return c; });
  var cats = allRubros().slice();
  actuales.forEach(function (c) { if (cats.indexOf(c) < 0) cats.push(c); });
  var h = "<p><b>Lo sumaste por:</b> " + (actuales.length ? esc(nombresCats(actuales).join(", ")) : "<span class='muted'>sin categorías</span>") + "</p>" +
    "<p class='muted'>Tocá una categoría para sumarla o sacarla.</p><div class='bcats'>";
  cats.forEach(function (c) {
    var on = actuales.indexOf(c) >= 0;
    h += "<button type='button' class='small" + (on ? " selon" : "") + "' data-act='fichaCat' data-id='" + esc(s.id) + "' data-c='" + esc(c) + "'>" + (on ? "✓ " : "") + esc(nombreCat(c)) + "</button>";
  });
  h += "</div>";
  if (fichaCatsAviso) h += "<p class='muted'>" + esc(fichaCatsAviso) + "</p>";
  return h;
}
function toggleFichaCat(id, cat) {
  var s = storeById(id); if (!s || listaMeli() || !cat) return;
  var actuales = (s.vende || []).filter(function (c) { return c; });
  var i = actuales.indexOf(cat);
  if (i >= 0) {
    if (actuales.length === 1) { fichaCatsAviso = "Dejá al menos una categoría."; openStoreDetail(id); return; }
    actuales.splice(i, 1);
  } else actuales.push(cat);
  fichaCatsAviso = "";
  guardarCatsLocal(s, actuales);
  refresh(); drawMap(false);
  openStoreDetail(id);
}
var fichaAbierta = false;
function openStoreDetail(id) {
  var s = storeById(id); if (!s) return;
  if (!fichaAbierta) {
    fichaAbierta = true;
    if (!(history.state && history.state.ficha)) history.pushState({ ficha: true }, "");
  }
  var links = storeLinks(s);
  var sheet = $("sheet");
  sheet.innerHTML = "<div class='box' role='dialog' aria-modal='true' aria-label='" + esc(s.nombre) + "'><h2 style='margin:0 0 8px'>" + esc(s.nombre) + "</h2>" +
    (s.direccion ? "<p>" + esc(s.direccion) + "</p>" : "") +
    (listaMeli()
      ? ((s.vende || []).length && marcadoVende(s) ? "<p>Vende: " + esc(nombresCats(s.vende || []).join(", ")) + "</p>" : "")
      : fichaCatsHtml(s)) +
    vendeEditorHtml(s) +
    (s.nota ? "<p class='muted'>" + esc(s.nota) + "</p>" : "") +
    (links.length ? linksHtml(links) : "<p class='muted'>Este local no tiene links guardados.</p>") +
    phoneBoxHtml(id) +
    "<button class='big quiet' data-act='storeMap' data-id='" + esc(id) + "'>Ver en el mapa</button>" +
    "<button class='big quiet' data-act='visitNo'>Cerrar</button></div>";
  sheet.hidden = false;
}
function openVisita(id) {
  var s = storeById(id); if (!s) return;
  var sheet = $("sheet");
  sheet.innerHTML = "<div class='box' role='dialog' aria-modal='true' aria-label='Visita de " + esc(s.nombre) + "'><h2 style='margin:0 0 10px'>" + esc(s.nombre) + "</h2>" +
    "<button class='big' data-act='visitSet' data-id='" + esc(id) + "' data-s='visited'>Ya lo visité</button>" +
    "<button class='big quiet' data-act='visitSet' data-id='" + esc(id) + "' data-s='pending'>No lo visité</button>" +
    "<button class='big quiet' data-act='visitNext' data-id='" + esc(id) + "'>Elegir como próxima ubicación</button>" +
    "<button class='big quiet' data-act='visitNo'>Cancelar</button></div>";
  sheet.hidden = false;
}
function legendHtml() {
  var cats = []; cache.route.forEach(function (s) { var c = lookingFor(s)[0]; if (c && cats.indexOf(c) < 0) cats.push(c); });
  var h = cats.map(function (c) { return "<span><i style='background:" + PALETTE[Math.max(0, rubros().indexOf(c)) % PALETTE.length] + "'></i>" + esc(nombreCat(c)) + "</span>"; }).join("");
  return "<div class='legend'>" + h + "<span><i style='background:#8a8a8a'></i>Ya fui / no hace falta</span><span><i style='background:#1f4fa3;border-radius:3px'></i>P Estacionamiento</span></div>";
}
function renderAhora() {
  var f = focusStore(), r = cache.route, h = "";
  var gpsBtn = SIM.on ? "" : ui.gpsOn ? "<button class='big quiet' data-act='gpsOff'>Detener GPS</button>" : "<button class='big' data-act='gpsOn'>Iniciar GPS</button>";
  h += gpsBtn;
  if (ui.gpsErr) h += "<div class='card err'><p>" + esc(ui.gpsErr) + "</p></div>";
  if (ui.gpsOn && !ui.gps && !ui.gpsErr) h += "<div class='card'><p>Buscando tu ubicación… Si Chrome pregunta, tocá Permitir.</p></div>";
  if (!SIM.on && ui.gps && !nearZone(ui.gps)) h += "<div class='card warn'><p>Estás lejos de Flores (" + metersLabel(euclid(ui.gps, parking())) + "). En el mapa ves la ruta que sale del estacionamiento. Para probar el recorrido desde acá, tocá el botón de abajo.</p><button class='big' data-act='simOn'>Simular recorrido (prueba)</button></div>";
  if (SIM.on) h += "<div class='card simcard'><p><b>Prueba:</b> el punto azul camina solo por las calles desde el estacionamiento. Cuando llegue, marcá Compré o No encontré y sigue. Lo que marques acá no se guarda.</p><div class='pair'><button class='small" + (SIM.speed === 1 ? " selon" : "") + "' data-act='simX1'>Velocidad normal</button><button class='small" + (SIM.speed === 5 ? " selon" : "") + "' data-act='simX5'>Velocidad x5</button></div><button class='big quiet' data-act='simOff'>Salir de la prueba</button></div>";
  if (ui.msg) h += "<div class='card ok'><p>" + esc(ui.msg) + "</p></div>";
  if (ui.backToCar && cache.start) {
    var cp = walkPath(cache.start, parking());
    h += "<div class='card'><h2>Volver al auto</h2><p>" + esc(parking().nombre) + ", " + esc(parking().direccion) + "</p><p><b>" + metersLabel(cp.len) + "</b> · unos " + minutes(cp.len) + " min caminando " + (cp.ok ? "(por las calles)" : "(en línea recta)") + "</p></div>" +
      "<button class='big quiet' data-act='car'>Seguir con las compras</button>";
  } else {
    if (ui.arrived && f && ui.arrived === f.id) {
      h += "<div class='card ok'><h2>Llegaste a " + esc(f.nombre) + "</h2><p>Marcá si compraste o no encontraste y sigo con el próximo local.</p></div>";
    } else if (f && ui.gps && nearZone(ui.gps)) {
      var p = walkPath(ui.gps, f), rot = arrowRot(), b = bearing(ui.gps, aimPoint(ui.gps, f));
      h += "<div class='card'><div class='nav'><svg class='arrow' viewBox='0 0 92 92'><circle cx='46' cy='46' r='43' fill='#f1efe9' stroke='#cfcbc2'/>" +
        (ui.heading === null ? "<text x='46' y='15' font-size='12' font-weight='700' text-anchor='middle' fill='#555'>N</text>" : "") +
        "<g id='arrowG' transform='rotate(" + rot.toFixed(0) + " 46 46)'><path d='M46 12 L66 60 L46 50 L26 60 Z' fill='#1a73e8' stroke='#1a73e8' stroke-linejoin='round'/></g></svg>" +
        "<div><div class='t'>" + esc(f.nombre) + "</div><div class='t'>" + metersLabel(p.len) + " · " + minutes(p.len) + " min</div>" +
        "<div class='muted'>" + (ui.heading !== null ? "La flecha marca hacia dónde ir." : "Andá hacia el " + compassName(b) + " (la flecha es respecto del norte, N arriba).") + " " + (p.ok ? "Camino por las calles." : "Línea recta.") + "</div>" +
        "<div class='muted'>Precisión del GPS: ~" + Math.round(ui.gps.acc) + " m</div></div></div></div>";
    }
    if (f) {
      var lf = lookingFor(f);
      var isNext = r[0] && r[0].id === f.id;
      h += "<div class='card'><h2>" + esc(f.nombre) + (isNext ? " · próxima parada" : "") + "</h2><p>" + esc(f.direccion) + "</p>" +
        (lf.length ? "<p>Buscás acá: <b>" + esc(nombresCats(lf).join(", ")) + "</b></p>" : "<p>Vende: " + esc(nombresCats(f.vende || []).join(", ")) + "</p>") +
        (f.nota ? "<p class='muted'>" + esc(f.nota) + "</p>" : "") + (f.horario ? "<p class='muted'>Horario: " + esc(f.horario) + "</p>" : "") +
        (f.web ? "<p><a class='lnk' href='" + esc(f.web) + "' target='_blank' rel='noopener'>Ver su publicación</a></p>" : "") +
        (stOf(f.id) !== "pending" ? "<p>Estado: " + statusTag(f.id) + "</p>" : "") + "</div>";
      if (stOf(f.id) === "pending") h += "<button class='big good' data-act='buy'>Compré</button><button class='big quiet' data-act='nf'>No encontré</button>";
      else h += "<button class='big quiet' data-act='pend' data-id='" + esc(f.id) + "'>Volver a pendiente</button>";
      if (!isNext && r[0]) h += "<button class='small' data-act='route'>Volver a la ruta (próximo: " + esc(r[0].nombre) + ")</button>";
    } else if (missing().length === 0) h += "<div class='card ok'><p>Ya conseguiste todo lo de la lista. ¡Buen viaje de vuelta!</p></div>";
    else h += "<div class='card'><p>Ningún local cargado vende lo que falta.</p></div>";
    h += "<button class='big quiet' data-act='car'>Volver al auto</button>";
  }
  if (r.length) {
    h += "<div class='card'><h2>Ruta</h2><p class='muted'>" + metersLabel(cache.legs.reduce(function (a, b) { return a + b; }, 0)) + " · unos " + minutes(cache.legs.reduce(function (a, b) { return a + b; }, 0)) + " min caminando. Sale de: " + (cache.start.src === "gps" ? "tu ubicación" : cache.start.src === "parking" ? esc(parking().nombre) : esc((storeById(cache.start.id) || {}).nombre || "el último local")) + ".</p>";
    r.forEach(function (s, i) { h += "<div class='row' data-act='focus' data-id='" + esc(s.id) + "'><div class='l'><b><span class='num'>" + (i + 1) + "</span>" + esc(s.nombre) + "</b><span class='muted'>" + esc(nombresCats(lookingFor(s)).join(", ")) + "</span></div><span class='muted'>" + metersLabel(cache.legs[i]) + "</span></div>"; });
    h += "</div>";
  }
  h += legendHtml();
  h += "<details><summary>Si el GPS no anda</summary><label class='f'>Elegí en qué local estás</label><select id='manualSel'><option value=''>—</option>" + stores().map(function (s) { return "<option value='" + esc(s.id) + "'>" + esc(s.nombre) + "</option>"; }).join("") + "</select>" +
    (r.length ? "<a class='big quiet' style='text-decoration:none;text-align:center' target='_blank' rel='noopener' href='" + esc(gmapsUrl(r.slice(0, 5))) + "'>Abrir ruta en Google Maps (caminando)</a>" : "") + "</details>";
  if (!storageOk) h += "<div class='card warn'><p>Este navegador no está guardando lo que cargues.</p></div>";
  return h;
}
function renderLista() {
  var h = "<div class='card'><h2>Lista de compras</h2><p class='muted'>Tildá lo que ya conseguiste: la ruta se recalcula sola.</p>";
  allRubros().forEach(function (c) {
    var done = !!(S.catState[c] && S.catState[c].done);
    h += "<div class='row'><label class='chk l'><input type='checkbox' data-act='cat' data-c='" + esc(c) + "'" + (done ? " checked" : "") + "> <span><b>" + esc(nombreCat(c)) + "</b><span class='muted'>" + (spentBy(c) ? money(spentBy(c)) + unitsLabel(unitsBy(c)) : "sin compras") + "</span></span></label>" +
      (rubros().indexOf(c) >= 0 ? "<button class='small' data-act='delcat' data-c='" + esc(c) + "'>Quitar</button>" : "") + "</div>";
  });
  h += "</div><label class='f'>Agregar rubro</label><input id='newCat' type='text' placeholder='Camisas'><button class='big quiet' data-act='addcat'>Agregar</button>";
  return h;
}

function horaCorta(t) {
  if (!t) return "";
  var d = new Date(t), hoy = new Date();
  var hm = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toDateString() === hoy.toDateString() ? hm : d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" }) + " " + hm;
}
// Líneas de «Cargar otro gasto» que todavía cuadran con el total del local.
// Se sigue la cadena hacia atrás desde el total actual: cada carga vale solo si el local
// terminó con el monto que dejó esa carga y empezó con el monto que dejó la anterior.
// Si después se editó el total del remito, la cadena se corta y no se muestran cargas que ya no cuadran.
function cargasVigentes(id, totalActual) {
  var lista = (Array.isArray(S.cargasGasto) ? S.cargasGasto : []).filter(function (c) { return c && c.storeId === id && c.amount > 0; });
  lista.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
  var out = [], esperado = totalActual;
  for (var i = lista.length - 1; i >= 0; i--) {
    var c = lista[i];
    if (c.despues !== esperado || c.antes !== c.despues - c.amount) break;
    out.unshift(c);
    esperado = c.antes;
  }
  return out;
}
function renderDetalleTotal() {
  var total = totalSpent(), ids = expenseIds(false).filter(function (id) { return localAmounts(id).total > 0; });
  var h = "<button class='small' data-act='detalleBack'>‹ Volver a Gastos</button>" +
    "<div class='card'><h2>Detalle de gastos</h2><div class='muted'>Total gastado</div><div class='gTotal'>" + money(total) + "</div>" +
    (ids.length ? "<p class='muted'>" + (ids.length === 1 ? "1 local con gasto" : ids.length + " locales con gasto") + ". El último anotado va arriba. Tocá un local para abrirlo.</p>" : "<p class='muted'>Todavía no hay gastos anotados.</p>") + "</div>";
  var suma = 0;
  if (ids.length) {
    h += "<div class='card'>";
    ids.forEach(function (id) {
      var a = localAmounts(id);
      suma += a.total;
      var subs = "";
      var items = S.purchases.filter(function (p) { return p.storeId === id && p.amount > 0; }).sort(function (x, y) { return (y.t || 0) - (x.t || 0); });
      items.forEach(function (p) {
        subs += "<div class='gCat detSub'><span>" + esc(p.cat ? nombreCat(p.cat) : "Sin categoría") + (p.t ? " <span class='muted detHora'>" + esc(horaCorta(p.t)) + "</span>" : "") + "</span><b>" + money(p.amount) + "</b></div>";
      });
      var resto = a.total - a.sum;
      if (resto > 0) {
        var cargas = cargasVigentes(id, a.receipt || 0), sumaC = cargas.reduce(function (x, c) { return x + c.amount; }, 0);
        // Las cargas solo se muestran una por una si entran en lo que no está repartido por categoría.
        if (cargas.length && sumaC <= resto) {
          var antes = resto - sumaC;
          if (antes > 0) subs += "<div class='gCat detSub muted'><span>" + (cargas.length || items.length ? "Anotado antes" : "Sin categoría") + "</span><b>" + money(antes) + "</b></div>";
          cargas.slice().reverse().forEach(function (c) {
            subs += "<div class='gCat detSub'><span>Carga con «Cargar otro gasto»" + (c.t ? " <span class='muted detHora'>" + esc(horaCorta(c.t)) + "</span>" : "") + "</span><b>" + money(c.amount) + "</b></div>";
          });
        } else if (items.length) {
          // Si todo el local está sin categoría, la fila del local ya muestra ese monto: no se repite.
          subs += "<div class='gCat detSub muted'><span>Sin categoría</span><b>" + money(resto) + "</b></div>";
        }
      }
      h += "<div class='detBlock'><button class='row gLocal detLocal' data-act='localDesdeDetalle' data-id='" + esc(id) + "'><b>" + esc(localName(id)) + "</b><span class='detMonto'>" + money(a.total) + "</span><span>›</span></button>" + subs + "</div>";
    });
    h += "<div class='gCat detSuma'><span><b>Suma de los locales</b></span><b>" + money(suma) + "</b></div></div>";
  }
  return h;
}
function renderNuevoGasto(msg) {
  var g = ui.gastoNuevo || { storeId: "", amount: 0, aviso: "" };
  var opts = "<option value=''>Elegí el local</option>" + stores().map(function (s) {
    return "<option value='" + esc(s.id) + "'" + (g.storeId === s.id ? " selected" : "") + ">" + esc(s.nombre) + "</option>";
  }).join("") + "<option value='" + OTROS_GASTO + "'" + (g.storeId === OTROS_GASTO ? " selected" : "") + ">Otros</option>";
  return "<button class='small' data-act='gastoNuevoCancelar'>‹ Volver a Gastos</button>" + (msg || "") +
    "<div class='card'><h2>Cargar otro gasto</h2>" +
    "<label class='f' for='gastoNuevoLocal'>Local</label><select id='gastoNuevoLocal'>" + opts + "</select>" +
    "<label class='f' for='gastoNuevoMonto'>Monto ($)</label>" + amountInput("id='gastoNuevoMonto'", g.amount) +
    "<button class='big good' data-act='gastoNuevoOk'>Confirmar gasto</button>" +
    (g.aviso ? "<p class='muted' id='gastoNuevoAviso'>" + esc(g.aviso) + "</p>" : "") +
    "</div>";
}
function leerNuevoGasto() {
  if (!ui.gastoNuevo) return;
  var sel = $("gastoNuevoLocal"), mon = $("gastoNuevoMonto");
  if (sel) ui.gastoNuevo.storeId = sel.value;
  if (mon) {
    var digits = String(mon.value || "").split(",")[0].replace(/\D/g, "");
    ui.gastoNuevo.amount = Number(digits) || 0;
    if (document.activeElement === mon && digits) {
      var formatted = money(ui.gastoNuevo.amount).slice(1);
      if (mon.value !== formatted) mon.value = formatted;
    }
  }
}
function sumarGastoAlLocal(id, amount) {
  var actual = localAmounts(id).total;
  var rec = rememberLocal(id);
  rec.total = actual + amount;
  var t = Date.now();
  rec.t = t;
  ui.edited[id] = t;
  // Cada carga de «Cargar otro gasto» queda como línea aparte, con el total que tenía el local antes.
  if (!Array.isArray(S.cargasGasto)) S.cargasGasto = [];
  S.cargasGasto.push({ storeId: id, amount: amount, t: t, antes: actual, despues: rec.total });
  save();
}
function confirmarNuevoGasto() {
  leerNuevoGasto();
  if (!ui.gastoNuevo) return;
  if (!ui.gastoNuevo.storeId) { ui.gastoNuevo.aviso = "Elegí el local."; render(true); return; }
  if (!(ui.gastoNuevo.amount > 0)) { ui.gastoNuevo.aviso = "Poné el monto."; render(true); return; }
  sumarGastoAlLocal(ui.gastoNuevo.storeId, ui.gastoNuevo.amount);
  ui.gastoNuevo = null;
  showLocal(null);
  ui.msg = "Gasto cargado.";
  render(true);
}
function renderGastos() {
  var msg = ui.msg ? "<div class='card ok'><p>" + esc(ui.msg) + "</p></div>" : "";
  if (ui.gastoNuevo) return renderNuevoGasto(msg);
  if (ui.local !== null) return renderLocal(ui.local, msg);
  if (ui.detalleTotal) return renderDetalleTotal();
  var total = totalSpent(), rest = uncategorized(total), cats = allRubros().filter(function (c) { return spentBy(c) > 0; });
  var max = Math.max.apply(null, cats.map(spentBy).concat([rest, 1]));
  var h = "<div class='card totalCard' data-act='detalleTotal' role='button' tabindex='0' aria-label='Ver detalle de todos los gastos'><div class='totalHead'><h2>Total gastado</h2><span class='verDet'>Ver detalle ›</span></div><div class='gTotal'>" + money(total) + "</div>";
  function bar(c, amount, qty) {
    return "<div style='margin-top:10px'><b>" + esc(nombreCat(c)) + "</b> · " + money(amount) + unitsLabel(qty) +
      "<div class='bar' style='width:" + Math.max(3, Math.round(100 * amount / max)) + "%'></div></div>";
  }
  cats.forEach(function (c) { h += bar(c, spentBy(c), unitsBy(c)); });
  if (rest > 0) h += bar("Sin categoría", rest);
  if (!total) h += "<p class='muted'>Elegí un local y anotá el gasto a mano, o cargá una foto si querés.</p>";
  h += "</div>" + msg + "<button class='big' data-act='otroGastoNuevo'>Cargar otro gasto</button>" + "<div class='card'><h2>Cargar fotos</h2><label class='f' for='looseStore'>Local</label>" +
    "<select id='looseStore'><option value=''>Elegí el local</option>" + stores().map(function (s) { return "<option value='" + esc(s.id) + "'>" + esc(s.nombre) + "</option>"; }).join("") + "<option value='" + OTROS_GASTO + "'>Otros</option></select>" +
    "<button type='button' class='big quiet' data-act='gastoMano'>Anotar el gasto a mano</button>" +
    "<button type='button' class='big quiet' data-act='otrosGasto'>Anotar un gasto en Otros</button>" +
    remBtns("loose") + "<p class='muted'>Las fotos de modelos o del remito quedan en este celu y se respaldan cuando hay señal.</p></div>";
  var ids = expenseIds(true);
  h += "<div class='card'><h2>Locales</h2>" + (ids.length ? "" : "<p class='muted'>Acá van a quedar los locales donde anotes un gasto.</p>");
  ids.forEach(function (id) {
    h += "<div class='gBlock'><button class='row gLocal' data-act='local' data-id='" + esc(id) + "'><b>" + esc(localName(id)) + "</b><span>›</span></button>" +
      (id === OTROS_GASTO ? "" : "<div class='pair gActs'>" + waBtnHtml(id) + retiroBtnHtml(id, "lista") + "</div>") + "</div>";
  });
  h += "</div>";
  if (total) h += "<button class='big' data-act='copy'>Copiar resumen</button>";
  return h;
}
function receiptCheck(a) {
  if (a.receipt > a.sum) return "Falta repartir " + money(a.receipt - a.sum) + " por categoría";
  if (!a.receipt) return "";
  if (a.sum > a.receipt) return "Las categorías suman " + money(a.sum - a.receipt) + " más que el remito";
  return "Las categorías coinciden con el remito";
}
function amountInput(attrs, n) {
  return "<input type='text' inputmode='numeric' " + attrs + " value='" + (n ? money(n).slice(1) : "") + "' placeholder='0'>";
}
function localCatsHtml(a) {
  var h = Object.keys(a.cats).map(function (c) { return "<div class='gCat'><span>" + esc(nombreCat(c)) + "</span><b>" + money(a.cats[c]) + "</b></div>"; }).join("");
  if (a.total > a.sum) h += "<div class='gCat muted'><span>Sin categoría</span><b>" + money(a.total - a.sum) + "</b></div>";
  return h || "<p class='muted'>Anotá abajo el total del remito y lo gastado por categoría.</p>";
}
var TELKEY = "compras-flores-tel-v1";
var WA_MSG = "Hola, ¿mi pedido ya fue retirado?";
function loadTels() { try { return JSON.parse(almacen.getItem(TELKEY) || "{}") || {}; } catch (e) { return {}; } }
function saveTels(o) { try { almacen.setItem(TELKEY, JSON.stringify(o)); } catch (e) {} }
function digitsPhone(v) { return String(v || "").replace(/\D/g, ""); }
function waNumber(v) {
  var d = digitsPhone(v);
  if (!d) return "";
  if (d.indexOf("00") === 0) d = d.slice(2);
  if (d.indexOf("549") === 0 && d.length >= 12) return d;
  if (d.indexOf("54") === 0 && d.length >= 11) return "549" + d.slice(2).replace(/^9/, "");
  if (d.indexOf("0") === 0) d = d.replace(/^0+/, "");
  if (d.indexOf("15") === 0 && d.length === 12) d = d.slice(2);
  if (d.length === 10) return "549" + d;
  if (d.length === 11 && d.charAt(0) === "9") return "54" + d;
  if (d.length >= 10 && d.length <= 15) return d;
  return "";
}
function phoneFromUrl(url) {
  url = String(url || "");
  if (/wa\.me\/c\//i.test(url)) return "";
  var m = url.match(/(?:wa\.me\/|phone=)(\+?\d{8,15})/i);
  return m ? waNumber(m[1]) : "";
}
function phoneFromHtml(html) {
  html = String(html || "");
  var m = html.match(/medioDeContactoList\\?":\s*(\[.*?\])/);
  if (!m) m = html.match(/medioDeContactoList":(\[.*?\])/);
  var list = [];
  if (m) {
    try { list = JSON.parse(m[1].replace(/\\"/g, '"')); } catch (e) { list = []; }
  }
  var wa = [], phone = [];
  list.forEach(function (c) {
    if (!c || !c.valor) return;
    var n = waNumber(String(c.prefijo || "") + String(c.valor));
    if (!n) n = waNumber(c.valor);
    if (!n) return;
    if (c.tipo === 1) wa.push({ n: n, d: String(c.descripcion || "") });
    else if (c.tipo === 2) phone.push(n);
  });
  var hombre = wa.filter(function (x) { return /hombre/i.test(x.d); })[0];
  if (hombre) return hombre.n;
  if (wa.length) return wa[0].n;
  if (phone.length) return phone[0];
  var link = phoneFromUrl((html.match(/https?:\/\/(?:wa\.me|api\.whatsapp\.com)\/[^"'\\\s<]+/i) || [])[0]);
  return link || "";
}
function storeSources(s) {
  var urls = [], seen = {};
  function add(u) {
    if (!/^https?:\/\//i.test(u || "") || seen[u]) return;
    seen[u] = true;
    urls.push(u);
  }
  if (!s) return urls;
  add(s.avellaneda); add(s.web); add(s.link);
  storeLinks(s).forEach(function (l) { add(l.url); });
  urls.sort(function (a, b) {
    var aa = /avellanedaauntoque\.com/i.test(a) ? 0 : 1;
    var bb = /avellanedaauntoque\.com/i.test(b) ? 0 : 1;
    return aa - bb;
  });
  return urls;
}
function knownPhone(id) {
  var saved = loadTels()[id];
  if (saved && saved.manual && saved.n) return saved.n;
  var s = storeById(id);
  if (s && s.telefono) { var own = waNumber(s.telefono); if (own) return own; }
  if (saved && saved.n) return saved.n;
  if (s) {
    var links = storeLinks(s);
    for (var i = 0; i < links.length; i++) {
      var n = phoneFromUrl(links[i].url);
      if (n) return n;
    }
    var fromFields = phoneFromUrl(s.whatsapp) || phoneFromUrl(s.catalogo);
    if (fromFields) return fromFields;
  }
  return "";
}
function rememberPhone(id, n, manual) {
  var all = loadTels();
  all[id] = { n: n || "", manual: !!manual, tried: true };
  saveTels(all);
}
function lookupPhone(id) {
  if (knownPhone(id)) return Promise.resolve(knownPhone(id));
  var saved = loadTels()[id];
  if (saved && saved.tried && !saved.n) return Promise.resolve("");
  var s = storeById(id);
  var urls = storeSources(s).filter(function (u) { return !/instagram\.com|wa\.me\/c\//i.test(u); });
  var sawPage = false;
  function next(i) {
    if (i >= urls.length) { if (sawPage) rememberPhone(id, "", false); return Promise.resolve(""); }
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
    return fetch(urls[i], { mode: "cors", signal: ctrl ? ctrl.signal : undefined }).then(function (r) { clearTimeout(timer); return r.ok ? r.text() : ""; }, function (err) { clearTimeout(timer); throw err; }).then(function (html) {
      if (html) sawPage = true;
      var n = phoneFromHtml(html);
      if (n) { rememberPhone(id, n, false); return n; }
      return next(i + 1);
    }, function () { return next(i + 1); });
  }
  return next(0);
}
function waHref(id) {
  var n = knownPhone(id);
  if (!n) return "";
  return "https://wa.me/" + n + "?text=" + encodeURIComponent(WA_MSG);
}
function waBtnHtml(id) {
  var href = waHref(id);
  if (href) return "<a class='waBtn' href='" + esc(href) + "' target='_blank' rel='noopener'>WhatsApp</a>";
  return "<button type='button' class='waBtn' data-act='waOpen' data-id='" + esc(id) + "'>WhatsApp</button>";
}
function retiroBtnHtml(id, where) {
  var rec = S.gastosLocal[id];
  var ok = !!(rec && rec.retirado);
  return "<button type='button' class='retiro " + (ok ? "si" : "no") + (where === "dentro" ? " big" : "") + "' data-act='retiro' data-id='" + esc(id) + "'>" + (ok ? "Retirado" : "No retirado") + "</button>";
}
function phoneBoxHtml(id) {
  var n = knownPhone(id);
  var shown = n ? n.replace(/^549/, "") : "";
  return "<label class='f'>Teléfono / WhatsApp<input id='telLocal' data-id='" + esc(id) + "' type='tel' inputmode='tel' placeholder='11 1234 5678' value='" + esc(shown) + "'></label>" +
    "<button type='button' class='big quiet' data-act='telSave' data-id='" + esc(id) + "'>Guardar número</button>" +
    "<p class='muted' id='telMsg'>" + (n ? "Con este número se abre el WhatsApp." : "Si la página del proveedor no trae el número, cargalo acá.") + "</p>";
}
function openRetiroConfirm(id) {
  var rec = S.gastosLocal[id];
  var ok = !!(rec && rec.retirado);
  var next = ok ? "No retirado" : "Retirado";
  var sheet = $("sheet");
  sheet.innerHTML = "<div class='box' role='dialog' aria-modal='true' aria-label='Confirmar retiro'><h2 style='margin:0 0 8px'>" + esc(localName(id)) + "</h2>" +
    "<p>¿Cambiar a " + next + "?</p>" +
    "<button class='big' data-act='retiroOk' data-id='" + esc(id) + "'>Confirmar</button>" +
    "<button class='big quiet' data-act='visitNo'>Cancelar</button></div>";
  sheet.hidden = false;
}
function openPhoneAsk(id) {
  var sheet = $("sheet");
  sheet.innerHTML = "<div class='box' role='dialog' aria-modal='true' aria-label='Cargar teléfono'><h2 style='margin:0 0 8px'>" + esc(localName(id)) + "</h2>" +
    "<p>No encontré el WhatsApp de este proveedor.</p>" + phoneBoxHtml(id) +
    "<button class='big quiet' data-act='visitNo'>Cerrar</button></div>";
  sheet.hidden = false;
}
var phoneRefreshBusy = false;
function refreshPhones() {
  if (phoneRefreshBusy) return;
  var ids = expenseIds(true);
  var pending = ids.filter(function (id) { return !knownPhone(id) && !(loadTels()[id] && loadTels()[id].tried); });
  if (!pending.length) return;
  phoneRefreshBusy = true;
  Promise.all(pending.map(lookupPhone)).then(function (found) {
    phoneRefreshBusy = false;
    if (found.some(Boolean) && ui.tab === "gastos" && ui.local === null) render(true);
  }, function () { phoneRefreshBusy = false; });
}
function renderLocal(id, msg) {
  var a = localAmounts(id);
  var h = "<button class='small' data-act='gBack'>" + (ui.desdeDetalle && ui.detalleTotal ? "‹ Volver al detalle" : "‹ Volver a Gastos") + "</button><div class='card'><h2>" + esc(localName(id)) + "</h2>" +
    (id ? "<div class='gTotal' id='localTotal'>" + money(a.total) + "</div><div id='localCats'>" + localCatsHtml(a) + "</div>" : "") + "</div>" + msg +
    "<div class='card'><h2>Fotos</h2>" + localThumbs(id);
  if (!id) return h + "</div>";
  h += remBtns("local", id) + "</div><div class='card'><h2>Montos</h2>" +
    "<label class='f'>Total del remito ($)" + amountInput("id='receipt'", a.receipt) + "</label>" +
    "<p class='muted' id='receiptCheck'>" + receiptCheck(a) + "</p>" +
    "<div id='itemList'>" + itemsHtml(id) + "</div>" +
    "<button class='big quiet' data-act='itemAdd'>＋ Agregar ítem</button>" +
    (id === OTROS_GASTO ? "" : retiroBtnHtml(id, "dentro") + phoneBoxHtml(id)) +
    "<p id='gError' role='alert'></p></div>";
  return h;
}
function localItems(id) {
  if (!ui.items) ui.items = {};
  if (!ui.items[id]) {
    ui.items[id] = S.purchases.filter(function (p) { return p.storeId === id; }).map(function (p) {
      return { key: p.id, pid: p.id, cat: p.cat || "", amount: p.amount || 0 };
    });
    if (!ui.items[id].length) ui.items[id].push({ key: newId(), pid: null, cat: "", amount: 0 });
  }
  return ui.items[id];
}
function itemsHtml(id) {
  var cats = gastoCats();
  return localItems(id).map(function (it, i) {
    var opts = "<option value=''>Elegí la categoría</option>" + cats.map(function (c) {
      return "<option value='" + esc(c) + "'" + (gastoKey(c) === gastoKey(it.cat) ? " selected" : "") + ">" + esc(nombreCat(c)) + "</option>";
    }).join("");
    if (it.cat && !cats.some(function (c) { return gastoKey(c) === gastoKey(it.cat); })) {
      opts += "<option value='" + esc(it.cat) + "' selected>" + esc(nombreCat(it.cat)) + "</option>";
    }
    return "<div class='gItem'><label class='f'>Ítem " + (i + 1) + "<select data-item-cat='" + esc(it.key) + "'>" + opts + "</select></label>" +
      "<label class='f'>Monto ($)" + amountInput("data-item='" + esc(it.key) + "'", it.amount) + "</label>" +
      "<button class='small' data-act='itemDel' data-key='" + esc(it.key) + "'>Quitar</button></div>";
  }).join("");
}
function findItem(key) {
  var list = localItems(ui.local);
  for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
  return null;
}
function syncItem(it) {
  var id = ui.local, t = Date.now();
  ui.edited[id] = t;
  rememberLocal(id);
  if (it.cat && it.amount > 0) {
    var p = it.pid ? S.purchases.filter(function (x) { return x.id === it.pid; })[0] : null;
    if (p) { p.cat = it.cat; p.amount = it.amount; p.t = t; }
    else {
      p = { id: it.key, storeId: id, cat: it.cat, amount: it.amount, qty: 0, note: "", t: t };
      S.purchases.push(p);
      it.pid = p.id;
    }
  } else if (it.pid) {
    S.purchases = S.purchases.filter(function (x) { return x.id !== it.pid; });
    it.pid = null;
  }
  save();
}
function refreshLocalTotals() {
  var a = localAmounts(ui.local);
  if ($("localTotal")) $("localTotal").textContent = money(a.total);
  if ($("localCats")) $("localCats").innerHTML = localCatsHtml(a);
  if ($("receiptCheck")) $("receiptCheck").textContent = receiptCheck(a);
  updateTop();
}
function editItemAmount(el) {
  var raw = el.value.split(",")[0], digits = raw.replace(/\D/g, "");
  if (/^\s*-/.test(raw) || !isFinite(Number(digits))) digits = "";
  var right = raw.slice(el.selectionStart).replace(/\D/g, "").length;
  var n = Number(digits), formatted = digits ? money(n).slice(1) : "";
  if (formatted !== el.value) {
    var pos = formatted.length;
    while (right && pos) { pos--; if (formatted[pos] !== ".") right--; }
    el.value = formatted; el.setSelectionRange(pos, pos);
  }
  var it = findItem(el.getAttribute("data-item"));
  if (!it) return;
  it.amount = n;
  syncItem(it);
  refreshLocalTotals();
}
function setAmount(id, cat, amount) {
  var rec = rememberLocal(id), first, t = Date.now();
  ui.edited[id] = t;
  if (cat === null) { rec.total = amount || null; rec.t = t; }
  else {
    S.purchases = S.purchases.filter(function (p) {
      if (p.storeId !== id || p.cat !== cat) return true;
      if (!amount) return false;
      if (first) { first.qty += p.qty; return false; }
      first = p; p.amount = amount; p.t = t; return true;
    });
    if (amount && !first) S.purchases.push({ id: newId(), storeId: id, cat: cat, amount: amount, qty: 0, note: "", t: t });
  }
  save();
}
function addExpenseCat() {
  var name = $("otherCat").value.trim(), amount = Number($("otherAmount").value.replace(/\./g, ""));
  if (!name || !(amount > 0)) { $("gError").textContent = "Escribí el nombre y un monto mayor a cero."; return; }
  var key = gastoKey(name);
  if (key === "remito") { $("gError").textContent = "Usá el campo Total del remito."; return; }
  var cat = gastoCats().filter(function (c) { return gastoKey(c) === key; })[0];
  setAmount(ui.local, cat || name, amount);
  ui.msg = ""; render(true);
}
function editAmount(el) {
  var raw = el.value.split(",")[0], digits = raw.replace(/\D/g, "");
  if (/^\s*-/.test(raw) || !isFinite(Number(digits))) digits = "";
  var right = raw.slice(el.selectionStart).replace(/\D/g, "").length;
  var n = Number(digits), formatted = digits ? money(n).slice(1) : "";
  if (formatted !== el.value) {
    var pos = formatted.length;
    while (right && pos) { pos--; if (formatted[pos] !== ".") right--; }
    el.value = formatted; el.setSelectionRange(pos, pos);
  }
  if (el.id === "otherAmount") return;
  setAmount(ui.local, el.getAttribute("data-cat"), n);
  var a = localAmounts(ui.local);
  $("localTotal").textContent = money(a.total);
  $("localCats").innerHTML = localCatsHtml(a);
  $("receiptCheck").textContent = receiptCheck(a);
  updateTop();
}
function pushLocal() {
  if (!(history.state && history.state.local)) history.pushState({ local: true }, "");
}
function showLocal(id) {
  ui.local = id; ui.msg = "";
  if (id === null) { ui.detalleTotal = false; ui.desdeDetalle = false; }
  else if (!ui.desdeDetalle) ui.detalleTotal = false;
  if (id !== null) pushLocal();
  render(true); $("panel").scrollTop = 0;
}

(function () {
  var drag = null;
  function chipFrom(t) { return t && t.closest ? t.closest(".prioChip") : null; }
  function chipsOf(row) { return Array.prototype.filter.call(row.children, function (n) { return n.classList && n.classList.contains("prioChip"); }); }
  function snapshot(row) {
    var map = [];
    chipsOf(row).forEach(function (c) { map.push({ el: c, r: c.getBoundingClientRect() }); });
    if (drag && drag.ph) map.push({ el: drag.ph, r: drag.ph.getBoundingClientRect() });
    return map;
  }
  function animateFrom(before) {
    before.forEach(function (item) {
      if (drag && item.el === drag.chip) return;
      var now = item.el.getBoundingClientRect();
      var dx = item.r.left - now.left, dy = item.r.top - now.top;
      if (!dx && !dy) return;
      item.el.style.transition = "none";
      item.el.style.transform = "translate(" + dx + "px," + dy + "px)";
      item.el.getBoundingClientRect();
      item.el.style.transition = "transform .18s ease";
      item.el.style.transform = "";
    });
  }
  function lift() {
    if (!drag || drag.lifted) return;
    var chip = drag.chip, row = chip.parentNode;
    var r = chip.getBoundingClientRect();
    var ph = document.createElement("span");
    ph.className = "prioGhost";
    ph.style.width = r.width + "px";
    ph.style.height = r.height + "px";
    row.insertBefore(ph, chip);
    drag.ph = ph;
    drag.lifted = true;
    drag.moved = true;
    drag.offX = drag.x - r.left;
    drag.offY = drag.y - r.top;
    chip.classList.add("dragging");
    chip.style.position = "fixed";
    chip.style.left = r.left + "px";
    chip.style.top = r.top + "px";
    chip.style.width = r.width + "px";
    chip.style.height = r.height + "px";
    chip.style.zIndex = "40";
    chip.style.margin = "0";
    chip.style.pointerEvents = "none";
    if (navigator.vibrate) try { navigator.vibrate(12); } catch (e) {}
  }
  function place(x, y) {
    var chip = drag.chip;
    chip.style.left = (x - drag.offX) + "px";
    chip.style.top = (y - drag.offY - 26) + "px";
    var row = $("prioRow"); if (!row || !drag.ph) return;
    var before = snapshot(row);
    var items = chipsOf(row).filter(function (c) { return c !== chip; });
    var target = null, putBefore = true;
    for (var i = 0; i < items.length; i++) {
      var rc = items[i].getBoundingClientRect();
      var cx = rc.left + rc.width / 2, cy = rc.top + rc.height / 2;
      if (y < rc.top - 4) { target = items[i]; putBefore = true; break; }
      if (y > rc.bottom + 4) continue;
      if (x < cx) { target = items[i]; putBefore = true; break; }
      target = items[i]; putBefore = false;
    }
    if (!target) row.appendChild(drag.ph);
    else row.insertBefore(drag.ph, putBefore ? target : target.nextSibling);
    animateFrom(before);
  }
  document.addEventListener("pointerdown", function (e) {
    var chip = chipFrom(e.target);
    if (!chip || !chip.closest("#prioRow")) return;
    drag = { chip: chip, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, lifted: false, ph: null, timer: null };
    ui.prioDrag = true;
    chip.setPointerCapture && chip.setPointerCapture(e.pointerId);
    drag.timer = setTimeout(lift, 180);
  });
  document.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dist = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
    if (!drag.lifted) {
      if (dist < 10) return;
      clearTimeout(drag.timer);
      lift();
    }
    e.preventDefault();
    place(e.clientX, e.clientY);
  }, { passive: false });
  function finish(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    clearTimeout(drag.timer);
    var chip = drag.chip, lifted = drag.lifted, ph = drag.ph, toque = !lifted && !!e && e.type === "pointerup";
    if (lifted && ph && ph.parentNode) ph.parentNode.insertBefore(chip, ph);
    if (ph && ph.parentNode) ph.parentNode.removeChild(ph);
    chip.classList.remove("dragging");
    chip.style.position = "";
    chip.style.left = "";
    chip.style.top = "";
    chip.style.width = "";
    chip.style.height = "";
    chip.style.zIndex = "";
    chip.style.margin = "";
    chip.style.pointerEvents = "";
    chip.style.transform = "";
    drag = null;
    ui.prioDrag = false;
    if (!lifted) { render(); if (toque) abrirRenombrar(chip.getAttribute("data-cat")); return; }
    var row = $("prioRow"); if (!row) return;
    var order = chipsOf(row).map(function (b) { return b.getAttribute("data-cat"); });
    savePriority(order);
    recompute(true);
    drawMap(false);
    render();
  }
  document.addEventListener("pointerup", finish);
  document.addEventListener("pointercancel", finish);
  document.addEventListener("touchend", function () { if (drag) finish(null); }, { passive: true });
})();

// Arrastrar filas de «Mis locales» o de «Calles» desde ☰ (anda con el dedo en Android).
(function () {
  var d = null, scrollTimer = null;
  function itemsOf(list) { return Array.prototype.filter.call(list.children, function (n) { return n.classList && n.classList.contains("ordItem"); }); }
  function lift() {
    if (!d || d.lifted) return;
    d.lifted = true;
    var r = d.item.getBoundingClientRect();
    d.offY = d.y - r.top;
    d.item.classList.add("dragging");
    if (navigator.vibrate) try { navigator.vibrate(12); } catch (e) {}
    ui.prioDrag = true;
  }
  function place(y) {
    var list = d.item.parentNode; if (!list) return;
    var items = itemsOf(list).filter(function (n) { return n !== d.item; });
    var target = null;
    for (var i = 0; i < items.length; i++) {
      var r = items[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) { target = items[i]; break; }
    }
    if (target) { if (d.item.nextSibling !== target) list.insertBefore(d.item, target); }
    else if (list.lastChild !== d.item) list.appendChild(d.item);
    itemsOf(list).forEach(function (n, i) { var num = n.querySelector(".num"); if (num) num.textContent = String(i + 1); });
  }
  function autoScroll(y) {
    var p = $("panel"); if (!p) return;
    var r = p.getBoundingClientRect(), dy = 0;
    if (y < r.top + 50) dy = -10; else if (y > r.bottom - 50) dy = 10;
    if (!dy) { clearInterval(scrollTimer); scrollTimer = null; return; }
    if (scrollTimer) return;
    scrollTimer = setInterval(function () { if (!d || !d.lifted) { clearInterval(scrollTimer); scrollTimer = null; return; } p.scrollTop += dy; place(d.lastY); }, 40);
  }
  document.addEventListener("pointerdown", function (e) {
    var grip = e.target && e.target.closest ? e.target.closest(".ordGrip") : null;
    if (!grip) return;
    var item = grip.closest(".ordItem"), list = grip.closest(".ordList");
    if (!item || !list) return;
    d = { item: item, list: list, id: e.pointerId, y: e.clientY, lastY: e.clientY, lifted: false, timer: null };
    try { grip.setPointerCapture(e.pointerId); } catch (err) {}
    d.timer = setTimeout(lift, 120);
  });
  document.addEventListener("pointermove", function (e) {
    if (!d || e.pointerId !== d.id) return;
    if (!d.lifted) {
      if (Math.abs(e.clientY - d.y) < 8) return;
      clearTimeout(d.timer); lift();
    }
    e.preventDefault();
    d.lastY = e.clientY;
    place(e.clientY);
    autoScroll(e.clientY);
  }, { passive: false });
  function fin(e) {
    if (!d || (e && e.pointerId != null && e.pointerId !== d.id)) return;
    clearTimeout(d.timer);
    if (scrollTimer) { clearInterval(scrollTimer); scrollTimer = null; }
    var cur = d; d = null;
    cur.item.classList.remove("dragging");
    ui.prioDrag = false;
    if (!cur.lifted) return;
    var tipo = cur.list.getAttribute("data-tipo");
    var ids = itemsOf(cur.list).map(function (n) { return n.getAttribute("data-id"); });
    guardarListaOrden(tipo, ids);
  }
  document.addEventListener("pointerup", fin);
  document.addEventListener("pointercancel", fin);
})();

window.addEventListener("popstate", function () {
  if (fichaAbierta) {
    fichaAbierta = false;
    fichaCatsAviso = "";
    $("sheet").hidden = true;
    return;
  }
  if (cerrarRenombrar()) { if (ui.local !== null) pushLocal(); return; }
  if (cerrarNuevaCat()) { if (ui.local !== null) pushLocal(); return; }
  if (R.mark) { closeMark(); if (ui.local !== null) pushLocal(); return; }
  if (ui.local === null) { if (ui.detalleTotal) { ui.detalleTotal = false; render(true); $("panel").scrollTop = 0; } return; }
  if (R.view) { closeViewer(); pushLocal(); return; }
  if (ui.desdeDetalle && ui.detalleTotal) { ui.local = null; ui.desdeDetalle = false; render(true); $("panel").scrollTop = 0; return; }
  showLocal(null);
});

var nuevoLocal = null;
function leerNuevoLocal() {
  if (!nuevoLocal) return;
  var n = $("nuevoNombre"), d = $("nuevoDir");
  if (n) nuevoLocal.nombre = n.value;
  if (d) nuevoLocal.direccion = d.value;
}
function pintarNuevoLocal() {
  if (!nuevoLocal) return;
  var cats = rubros();
  var h = "<div class='box' role='dialog' aria-modal='true' aria-label='Agregar un local que vi'><h2 style='margin:0 0 8px'>Agregar un local que vi</h2>";
  h += "<label class='f' for='nuevoNombre'>Nombre del local</label><input id='nuevoNombre' type='text' placeholder='Nombre' value='" + esc(nuevoLocal.nombre || "") + "'>";
  h += "<button type='button' class='big" + (nuevoLocal.aqui ? "" : " quiet") + "' data-act='nuevoAqui'>" + (nuevoLocal.aqui ? "✓ " : "") + "Usar mi ubicación actual</button>";
  h += "<label class='f' for='nuevoDir'>O escribí la dirección</label><input id='nuevoDir' type='text' placeholder='Calle y número' value='" + esc(nuevoLocal.direccion || "") + "'>";
  h += "<p><b>¿Qué vende?</b></p><p class='muted'>Podés marcarlo ahora o después, tocando el local.</p><div class='bcats'>";
  cats.forEach(function (c) {
    var on = nuevoLocal.cats.indexOf(c) >= 0;
    h += "<button type='button' class='small" + (on ? " selon" : "") + "' data-act='nuevoCat' data-c='" + esc(c) + "'>" + (on ? "✓ " : "") + esc(nombreCat(c)) + "</button>";
  });
  h += "</div>";
  if (nuevoLocal.msg) h += "<p class='muted'>" + esc(nuevoLocal.msg) + "</p>";
  h += "<button class='big' data-act='nuevoGuardar'>Guardar local</button>";
  h += "<button class='big quiet' data-act='nuevoCancelar'>Cancelar</button></div>";
  var sheet = $("sheet");
  sheet.innerHTML = h;
  sheet.hidden = false;
}
function abrirNuevoLocal() {
  nuevoLocal = { nombre: "", direccion: "", aqui: true, cats: [], msg: "" };
  pintarNuevoLocal();
}
function guardarNuevoLocal(lat, lng, direccion) {
  var nombre = (nuevoLocal.nombre || "").trim();
  var cats = nuevoLocal.cats.slice();
  var vende = cats.length ? cats : (listaMeli() ? ["Otros"] : rubros().slice());
  var id = "m-" + safeName(nombre).toLowerCase() + "-" + Date.now().toString(36);
  var s = { id: id, nombre: nombre, direccion: direccion || "", lat: lat, lng: lng, vende: vende, nota: "", web: "", links: [], extra: true, manual: true };
  s.pendiente = nuevoLocal.aqui ? "calle" : "punto";
  var l = loadExtra(); l.push(s); saveExtra(l); DATA.locales.push(s);
  if (listaMeli() && cats.length) {
    var m = loadVendeMap(); m[id] = cats.slice(); saveVendeMap(m);
  }
  nuevoLocal = null;
  $("sheet").hidden = true;
  ui.tab = "locales";
  refresh(); drawMap(false); showTab(); completarDirecciones();
}
function terminarNuevoLocal() {
  if (!nuevoLocal) return;
  leerNuevoLocal();
  var nombre = (nuevoLocal.nombre || "").trim();
  if (!nombre) { nuevoLocal.msg = "Poné el nombre del local."; pintarNuevoLocal(); return; }
  var dir = (nuevoLocal.direccion || "").trim();
  if (!nuevoLocal.aqui && !dir) { nuevoLocal.msg = "Usá tu ubicación o escribí la dirección."; pintarNuevoLocal(); return; }
  if (nuevoLocal.aqui) {
    const formulario = nuevoLocal;
    function conPos(lat, lng) {
      if (nuevoLocal === formulario) guardarNuevoLocal(lat, lng, "Donde lo vi");
    }
    if (ui.gps && isFinite(ui.gps.lat) && isFinite(ui.gps.lng)) { conPos(ui.gps.lat, ui.gps.lng); return; }
    if (!navigator.geolocation) { nuevoLocal.msg = "No tengo tu ubicación. Escribí la dirección."; nuevoLocal.aqui = false; pintarNuevoLocal(); return; }
    nuevoLocal.msg = "Buscando tu ubicación…"; pintarNuevoLocal();
    navigator.geolocation.getCurrentPosition(function (pos) {
      conPos(pos.coords.latitude, pos.coords.longitude);
    }, function () {
      if (nuevoLocal !== formulario) return;
      nuevoLocal.msg = "No pude leer tu ubicación. Escribí la dirección.";
      nuevoLocal.aqui = false; pintarNuevoLocal();
    }, { enableHighAccuracy: true, timeout: 60000, maximumAge: 5000 });
    return;
  }
  guardarNuevoLocal(null, null, dir);
}

function renderLocales() {
  var h = ordenCardHtml() + "<button class='big' data-act='nuevoLocal'>Agregar un local que vi</button><div class='card'><h2>Todos los locales (" + stores().length + ")</h2>";
  orderedStores().forEach(function (s) {
    var i = cache.route.indexOf(s);
    var vst = stOf(s.id);
    var visitBtn = "<button type='button' class='small visit" + (vst === "visited" ? " on" : vst === "volver" ? " volver" : "") + "' data-act='visited' data-id='" + esc(s.id) + "'>" + esc(visitaLabel(s.id)) + "</button>";
    h += "<div class='swipe'><button type='button' class='swipeDel' data-act='delStore' data-id='" + esc(s.id) + "'>Eliminar</button><div class='row swipeFront' data-act='focus' data-id='" + esc(s.id) + "'><div class='l'><b>" + (i >= 0 ? "<span class='num'>" + (i + 1) + "</span>" : "") + esc(s.nombre) + " " + statusTag(s.id) + "</b><span class='muted'>" + esc(s.direccion) + etiquetaVende(s) + (i < 0 && sigueEnRuta(s.id) ? " · no hace falta" : "") + (s.manual ? " · agregado a mano" : s.extra ? " · sumado del buscador" : "") + (esGudaima(s) && ordenModo() !== "calles" && !(ordenModo() === "locales" && gudaimaOrdenadaAMano()) ? " · para la vuelta" : "") + "</span>" + (s.extra ? linksHtml(s.links && s.links.length ? s.links : (s.web ? resultLinks({ link: s.web }) : [])) : "") + "</div>" + visitBtn + "</div></div>";
  });
  h += "</div>";
  if (loadHidden().length) h += "<button class='big quiet' data-act='restoreStores'>Volver a mostrar los locales eliminados</button>";
  h += "<button class='big danger' data-act='reset'>Borrar todo lo que cargué</button>";
  return h;
}

var TIMONKEY = "compras-flores-timon-v1";
var TIMONHILO = "compras-flores-timon-hilo-v1";
function loadTimonMsgs() {
  try { var v = JSON.parse(almacen.getItem(TIMONKEY) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function saveTimonMsgs(msgs) {
  try { almacen.setItem(TIMONKEY, JSON.stringify(msgs)); } catch (e) {}
}
function timonHilo() {
  var id = "";
  try { id = almacen.getItem(TIMONHILO) || ""; } catch (e) {}
  if (!/^[a-z0-9-]{8,80}$/i.test(id)) {
    id = "h" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try { almacen.setItem(TIMONHILO, id); } catch (e) {}
  }
  return id;
}
function renderTimon() {
  var msgs = loadTimonMsgs();
  var h = "<div class='card'><h2>Hablar con Timón</h2><p class='muted'>Escribí o mandá una captura si querés un cambio o si pasó algo. La respuesta aparece acá.</p></div><div class='chatBox' id='timonChat'>";
  if (!msgs.length) h += "<p class='muted'>Todavía no hay mensajes.</p>";
  msgs.forEach(function (m) {
    h += "<div class='burbuja " + (m.de === "timon" ? "timon" : "yo") + "'>";
    if (m.imagen) h += "<img class='chatImg' src='" + m.imagen + "' alt='Captura'>";
    if (m.texto) h += esc(m.texto);
    h += "<small>" + (m.de === "timon" ? "Timón" : "Vos") + "</small></div>";
  });
  h += "</div>";
  if (ui.timonImg) h += "<div class='chatPreview'><img class='chatImg' src='" + ui.timonImg + "' alt='Captura elegida'><button type='button' class='small' data-act='timonDropImg'>Sacar captura</button></div>";
  h += "<div class='chatComposer'>";
  h += "<button type='button' class='chatPick' data-act='timonPick' aria-label='Mandar captura'>Captura</button>";
  h += "<textarea id='timonTexto' placeholder='Escribile a Timón' rows='1'></textarea>";
  h += "<button type='button' class='chatSend' data-act='timonSend' aria-label='Enviar a Timón'>Enviar</button>";
  h += "</div>";
  if (!B.codigo) h += "<div class='card warn'><p>Para que me llegue, poné el código de acceso. Es el mismo del buscador y queda en este celu.</p><input id='timonCodigo' type='password' autocomplete='off'><button class='big quiet' data-act='timonCode'>Guardar código</button></div>";
  if (ui.timonMsg) h += "<p class='muted'>" + esc(ui.timonMsg) + "</p>";
  return h;
}
function timonFirma(msgs) {
  return (msgs || []).map(function (m) { return (m.id || "") + ":" + (m.de || "") + ":" + (m.texto || "") + ":" + (m.imagen ? "1" : "0"); }).join("|");
}
function timonPintarChat(msgs) {
  var box = $("timonChat");
  if (!box) return false;
  var h = "";
  if (!msgs.length) h = "<p class='muted'>Todavía no hay mensajes.</p>";
  msgs.forEach(function (m) {
    h += "<div class='burbuja " + (m.de === "timon" ? "timon" : "yo") + "'>";
    if (m.imagen) h += "<img class='chatImg' src='" + m.imagen + "' alt='Captura'>";
    if (m.texto) h += esc(m.texto);
    h += "<small>" + (m.de === "timon" ? "Timón" : "Vos") + "</small></div>";
  });
  box.innerHTML = h;
  return true;
}
function timonTraer() {
  if (!B.codigo || ui.tab !== "timon") return;
  fetch(serverUrl() + "/mensajes?hilo=" + encodeURIComponent(timonHilo()), { signal: AbortSignal.timeout(15000), headers: { "X-Codigo": B.codigo } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j || !Array.isArray(j.mensajes)) return;
      var antes = timonFirma(loadTimonMsgs());
      var ahora = timonFirma(j.mensajes);
      saveTimonMsgs(j.mensajes);
      if (ui.tab !== "timon" || antes === ahora) return;
      // Solo se actualizan los mensajes, no el renglón: así el teclado no se cierra ni se vuelve a abrir.
      if (!timonPintarChat(j.mensajes)) render();
      var panel = $("panel");
      if (panel) panel.scrollTop = panel.scrollHeight;
    }).catch(function () {});
}
if (!ui.timonPoll) ui.timonPoll = setInterval(function () {
  if (ui.tab === "timon" && document.visibilityState !== "hidden") timonTraer();
}, 3000);
function timonEnviar() {
  var txt = $("timonTexto") ? $("timonTexto").value.trim() : "";
  var img = ui.timonImg || "";
  if (!txt && !img) { ui.timonMsg = "Escribí un mensaje o elegí una captura."; render(); return; }
  if (!B.codigo) { ui.timonMsg = "Falta el código de acceso para que me llegue."; render(); return; }
  ui.timonMsg = "Enviando…";
  render();
  fetch(serverUrl() + "/mensajes", {
    signal: AbortSignal.timeout(15000),
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Codigo": B.codigo },
    body: JSON.stringify({ hilo: timonHilo(), texto: txt, imagen: img || undefined })
  }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
    .then(function (x) {
      if (!x.ok) { ui.timonMsg = x.j && x.j.error === "codigo" ? "El código de acceso no es correcto." : "No se pudo enviar. Probá de nuevo."; render(); return; }
      ui.timonImg = "";
      if ($("timonTexto")) $("timonTexto").value = "";
      ui.timonMsg = "Enviado. La respuesta aparece acá.";
      timonTraer();
      render();
    }).catch(function () { ui.timonMsg = "Sin conexión. Probá de nuevo."; render(); });
}
// Desplegable (<select>) que el usuario está usando: desde que lo toca o lo enfoca hasta que sale.
var selUso = null;
function selectEnUso(cont) {
  var a = document.activeElement;
  if (a && a.tagName === "SELECT" && cont.contains(a)) return true;
  if (selUso && selUso.isConnected && cont.contains(selUso)) return true;
  return false;
}
function selUsoSoltar() {
  selUso = null;
  if (ui.gastosPendiente) { ui.gastosPendiente = false; setTimeout(function () { render(); }, 0); }
}
document.addEventListener("pointerdown", function (e) {
  var t = e.target;
  var sel = t && t.closest ? t.closest("select") : null;
  if (sel) { selUso = sel; return; }
  if (selUso && selUso !== document.activeElement) selUsoSoltar();
}, true);
document.addEventListener("focusin", function (e) { if (e.target && e.target.tagName === "SELECT") selUso = e.target; });
document.addEventListener("focusout", function (e) {
  if (!e.target || e.target.tagName !== "SELECT") return;
  if (selUso === e.target) selUso = null;
  if (ui.gastosPendiente) { ui.gastosPendiente = false; setTimeout(function () { render(); }, 0); }
});
function render(forceGastos, fromGps) {
  paintGpsNote();
  updateTop();
  var scroll = $("panel").scrollTop;
  // A pedido, conservamos renderAhora y sus controles sin mostrarlos.
  $("tab-ahora").innerHTML = "";
  var looseSel = $("looseStore") ? $("looseStore").value : "";
  var gastos = $("tab-gastos"), active = document.activeElement;
  // Si hay un desplegable de Gastos en uso, no se redibuja: el GPS redibuja seguido y cerraba la lista.
  var escribiendoGasto = ui.gastoNuevo && active && gastos.contains(active) && (active.id === "gastoNuevoMonto" || active.id === "gastoNuevoLocal");
  if (selectEnUso(gastos) || escribiendoGasto) {
    ui.gastosPendiente = true;
  } else if (forceGastos || ui.tab !== "gastos" || ui.local === null || !active || active.tagName !== "INPUT" || !gastos.contains(active)) {
    ui.gastosPendiente = false;
    gastos.innerHTML = ui.tab === "gastos" ? renderGastos() : "";
  }
  if (looseSel && $("looseStore")) $("looseStore").value = looseSel;
  if (!ui.prioDrag && !(fromGps && (ui.deslizando || document.querySelector(".swipe.open")))) $("tab-locales").innerHTML = ui.tab === "locales" ? renderLocales() : "";
  // Mientras escribe en el buscador no se redibuja (no cerrar el teclado); se actualiza al salir del campo.
  var act = document.activeElement, typing = ui.tab === "buscar" && act && /^(bNota|bCodigo|bNuevaCat)$/.test(act.id || "");
  if (ui.tab === "buscar") bReadInputs();
  if (!typing) $("tab-buscar").innerHTML = ui.tab === "buscar" ? renderBuscar() : "";
  var typingT = ui.tab === "timon" && document.activeElement && document.activeElement.id === "timonTexto";
  var timonKeep = $("timonTexto") ? $("timonTexto").value : "";
  var timonSameImg = (ui.timonShownImg || "") === (ui.timonImg || "");
  if ($("tab-timon")) {
    // Si está escribiendo, no redibujar: el GPS redibuja seguido y volvía a abrir el teclado.
    if (!(typingT && timonSameImg && $("timonTexto"))) {
      $("tab-timon").innerHTML = ui.tab === "timon" ? renderTimon() : "";
      if ($("timonTexto") && timonKeep && !$("timonTexto").value) $("timonTexto").value = timonKeep;
      if (typingT && $("timonTexto")) $("timonTexto").focus();
      ui.timonShownImg = ui.timonImg || "";
    }
  }
  $("panel").scrollTop = scroll;
  var ms = $("manualSel"); if (ms) ms.addEventListener("change", function () { if (ms.value) setManual(ms.value); });
  if (ui.tab === "gastos" && ui.local === null) refreshPhones();
}
function showTab() {
  selUso = null; ui.gastosPendiente = false;
  closeMark();
  var enteringMap = ui.tab === "ahora" && !document.body.classList.contains("soloMapa");
  applyMapLayout();
  if (enteringMap && map) map.invalidateSize({pan:true, animate:false});
  if (ui.tab === "buscar") { B.badge = false; paintBadge(); }
  ["ahora", "gastos", "locales", "buscar", "timon"].forEach(function (t) { $("tab-" + t).hidden = t !== ui.tab; });
  Array.prototype.forEach.call(document.querySelectorAll("#tabs button"), function (b) { b.classList.toggle("on", b.getAttribute("data-tab") === ui.tab); });
  render(true);
  paintDestBar();
  if (ui.tab === "timon") timonTraer();
}
var lastDraw = 0;
function refresh(fromGps) {
  var changed = recompute(false);
  if (fromGps) { checkArrival(); updateMeMarker(); }
  if (changed || !fromGps) drawMap(false); else drawMap(false);
  render(false, fromGps);
  fitFar();
  void lastDraw;
}


(function () {
  var sw = null;
  var REVEAL = 108;
  function closeAll(except) {
    document.querySelectorAll(".swipe.open").forEach(function (el) {
      if (el === except) return;
      el.classList.remove("open");
      var f = el.querySelector(".swipeFront");
      if (f) f.style.transform = "";
    });
  }
  document.addEventListener("pointerdown", function (e) {
    var front = e.target.closest && e.target.closest(".swipeFront");
    if (!front || !front.closest("#tab-locales")) {
      if (!(e.target.closest && e.target.closest(".swipeDel"))) closeAll(null);
      return;
    }
    var box = front.closest(".swipe");
    ui.deslizando = true;
    sw = { box: box, front: front, id: e.pointerId, x: e.clientX, y: e.clientY, dx: box.classList.contains("open") ? -REVEAL : 0, moved: false, open: box.classList.contains("open"), horiz: false };
  });
  document.addEventListener("pointermove", function (e) {
    if (!sw || e.pointerId !== sw.id) return;
    var dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.horiz) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { ui.deslizando = false; sw = null; return; }
      sw.horiz = true;
      sw.moved = true;
      closeAll(sw.box);
    }
    e.preventDefault();
    var base = sw.open ? -REVEAL : 0;
    var x = Math.max(-REVEAL - 16, Math.min(0, base + dx));
    sw.dx = x;
    sw.front.style.transition = "none";
    sw.front.style.transform = "translateX(" + x + "px)";
  }, { passive: false });
  function endSwipe(e) {
    if (!sw || (e && e.pointerId != null && e.pointerId !== sw.id)) return;
    ui.deslizando = false;
    var cur = sw;
    sw = null;
    cur.front.style.transition = "";
    if (!cur.horiz) return;
    var open = cur.dx < -46;
    cur.box.classList.toggle("open", open);
    cur.front.style.transform = open ? "translateX(-" + REVEAL + "px)" : "";
    ui.swipeBlock = true;
    setTimeout(function () { ui.swipeBlock = false; }, 400);
  }
  document.addEventListener("pointerup", endSwipe);
  document.addEventListener("pointercancel", endSwipe);
})();

// ---------- eventos ----------
document.addEventListener("click", function (e) {
  if (e.target && e.target.closest && e.target.closest("a.lnk")) return;
  var el = e.target; while (el && el !== document && !(el.getAttribute && el.getAttribute("data-act") || el.getAttribute && el.getAttribute("data-tab"))) el = el.parentNode;
  if (!el || el === document) return;
  var tab = el.getAttribute("data-tab");
  if (tab && ui.local !== null) { ui.local = null; ui.msg = ""; $("panel").scrollTop = 0; }
  if (tab) { ui.detalleTotal = false; ui.desdeDetalle = false; }
  if (tab) { ui.tab = tab; ui.msg = tab === "gastos" ? ui.msg : ""; showTab(); return; }
  var act = el.getAttribute("data-act"), id = el.getAttribute("data-id");
  if (el.tagName === "INPUT" && act !== "cat") return;
  switch (act) {
    case "gpsOn": startGps(); break;
    case "simOn": startSim(); break;
    case "simOff": exitSim(); break;
    case "simX1": setSimSpeed(1); break;
    case "simX5": setSimSpeed(5); break;
    case "gpsOff": stopGps(); break;
    case "buy": openBuy(); break;
    case "buySave": saveBuy(); break;
    case "buyCancel": $("sheet").hidden = true; break;
    case "nf": doNotFound(); break;
    case "pend": backPending(id); break;
    case "route": ui.focusId = null; refresh(); break;
    case "car": ui.backToCar = !ui.backToCar; recompute(true); drawMap(false); render(); break;
    case "destPick": openDestinoModo(el.getAttribute("data-kind"), id); break;
    case "destMode": activarDestino(el.getAttribute("data-modo")); break;
    case "destKeep": {
      var pkp = ui.destPick;
      if (pkp) {
        var lst = loadDestinos();
        if (!lst.some(function (d) { return d.id === pkp.id; })) lst.push({ id: pkp.id, nombre: pkp.nombre, lat: pkp.lat, lng: pkp.lng, direccion: "" });
        saveDestinos(lst);
      }
      break;
    }
    case "destSaveHere": {
      if (!ui.gps) { ui.msg = "Para guardar el destino necesito tu ubicación."; render(); break; }
      ui.destName = "";
      $("sheet").innerHTML = "<div class='box' role='dialog' aria-modal='true' aria-label='Guardar destino'><h2 style='margin:0 0 8px'>Guardar destino</h2><label class='f'>Nombre<input id='destName' type='text' placeholder='Viajante'></label><button class='big' data-act='destSaveOk'>Guardar y dejar fijo</button><button class='big quiet' data-act='visitNo'>Cancelar</button></div>";
      $("sheet").hidden = false;
      if ($("destResults")) $("destResults").hidden = true;
      break;
    }
    case "destSaveDir": {
      var pkd = ui.destPick;
      if (!pkd || pkd.kind !== "dir") break;
      $("sheet").innerHTML = "<div class='box' role='dialog' aria-modal='true' aria-label='Guardar destino'><h2 style='margin:0 0 8px'>Guardar destino</h2><p style='margin:0 0 6px'>" + esc(pkd.nombre) + "</p><label class='f'>Nombre<input id='destName' type='text' placeholder='Viajante'></label><button class='big' data-act='destSaveDirOk'>Guardar y dejar marcado</button><button class='big quiet' data-act='visitNo'>Cancelar</button></div>";
      $("sheet").hidden = false;
      break;
    }
    case "destSaveDirOk": {
      var pkd2 = ui.destPick;
      if (!pkd2 || pkd2.kind !== "dir") break;
      var nomd = $("destName") ? $("destName").value.trim() : "";
      if (!nomd) nomd = "Viajante";
      var nidd = "d" + Date.now();
      var lstd = loadDestinos();
      lstd.push({ id: nidd, nombre: nomd, lat: pkd2.lat, lng: pkd2.lng, direccion: pkd2.nombre });
      saveDestinos(lstd);
      // Queda marcado en el mapa; no cambia el recorrido hasta elegir cómo ir.
      saveDestinoActivo({ id: nidd, modo: "marcado" });
      $("sheet").hidden = true;
      if ($("destSearch")) { $("destSearch").value = ""; $("destSearch").blur(); }
      if ($("destResults")) $("destResults").hidden = true;
      ui.msg = "Guardé " + nomd + " en " + pkd2.nombre + ".";
      recompute(true); drawMap(false); render(); paintDestBar();
      break;
    }
    case "destSaveOk": {
      var nom = $("destName") ? $("destName").value.trim() : "";
      if (!nom) nom = "Viajante";
      if (!ui.gps) break;
      var nid = "d" + Date.now();
      var lst2 = loadDestinos();
      lst2.push({ id: nid, nombre: nom, lat: ui.gps.lat, lng: ui.gps.lng, direccion: "" });
      saveDestinos(lst2);
      $("sheet").hidden = true;
      openDestinoModo("dest", nid);
      break;
    }
    case "destClear": saveDestinoActivo(null); if ($("destResults")) $("destResults").hidden = true; recompute(true); drawMap(false); render(); paintDestBar(); break;
    case "focus": if (ui.swipeBlock) break; if (e.target.closest && e.target.closest(".swipe.open")) { var opened = e.target.closest(".swipe"); opened.classList.remove("open"); var frontOpen = opened.querySelector(".swipeFront"); if (frontOpen) frontOpen.style.transform = ""; break; } openStoreDetail(id); break;
    case "addcat": addCat(); break;
    case "delcat": delCat(el.getAttribute("data-c")); break;
    case "cat": toggleCat(el.getAttribute("data-c"), el.checked); break;
    case "delbuy": delPurchase(id); break;
    case "local": ui.desdeDetalle = false; showLocal(id); break;
    case "gBack":
      if (ui.desdeDetalle && ui.detalleTotal && history.state && history.state.local) { history.back(); break; }
      if (ui.desdeDetalle && ui.detalleTotal) { ui.local = null; ui.desdeDetalle = false; render(true); $("panel").scrollTop = 0; break; }
      showLocal(null); break;
    case "detalleTotal":
      ui.detalleTotal = true; ui.desdeDetalle = false; ui.msg = "";
      if (!(history.state && history.state.detalleTotal)) history.pushState({ detalleTotal: true }, "");
      render(true); $("panel").scrollTop = 0; break;
    case "detalleBack":
      if (history.state && history.state.detalleTotal) { history.back(); break; }
      ui.detalleTotal = false; render(true); $("panel").scrollTop = 0; break;
    case "localDesdeDetalle":
      ui.desdeDetalle = true; showLocal(id); break;
    case "itemAdd": localItems(ui.local).push({ key: newId(), pid: null, cat: "", amount: 0 }); render(true); break;
    case "itemDel": {
      var key = el.getAttribute("data-key"), list = localItems(ui.local), gone = null;
      ui.items[ui.local] = list.filter(function (it) { if (it.key === key) { gone = it; return false; } return true; });
      if (gone && gone.pid) S.purchases = S.purchases.filter(function (p) { return p.id !== gone.pid; });
      if (!ui.items[ui.local].length) ui.items[ui.local].push({ key: newId(), pid: null, cat: "", amount: 0 });
      save(); render(true); break;
    }
    case "copy": copySummary(); break;
    case "remCam": pickFile(targetFromEl(el), true); break;
    case "remGal": pickFile(targetFromEl(el), false); break;
    case "buyRemDel": { var bi = Number(el.getAttribute("data-i")); var bc = R.buy.splice(bi, 1)[0]; if (bc && bc.tmpUrl) URL.revokeObjectURL(bc.tmpUrl); renderBuyRems(); break; }
    case "remMark": if (R.view) closeViewer(); openMark([id], 0); break;
    case "remNew": editMarkCat(); break;
    case "remBack": $("remAdd").innerHTML = markCatButton(); break;
    case "remSet": chooseMark(el.getAttribute("data-c")); break;
    case "remCancel": closeMark(); break;
    case "remView": openViewer(id); break;
    case "remClose": closeViewer(); break;
    case "remDel": if (confirm("¿Borrar esta foto?")) remDelete(id).then(remLoad).then(function () { closeViewer(); ui.msg = ""; render(true); }); break;
    case "remExport": exportRemitos(); break;
    case "bQuick": bReadInputs(); quickSearch(); break;
    case "bTimon": bReadInputs(); sendToTimon(); break;
    case "bCode": bReadInputs(); saveCode(); break;
    case "bDiscard": bDiscard(); break;
    case "bCat":
      var cat = el.getAttribute("data-c"), idx = B.rubros.indexOf(cat);
      if (idx < 0) B.rubros.push(cat); else B.rubros.splice(idx, 1);
      render(); break;
    case "ubicarMapa":
      ui.ubicarTocando = id; B.ubicarMsg = "";
      ui.tab = "ahora"; showTab();
      if (map) map.invalidateSize({ pan: true, animate: false });
      pintarAvisoUbicar();
      break;
    case "ubicarCancelar": ui.ubicarTocando = null; pintarAvisoUbicar(); break;
    case "ubicarCalle":
      (function () {
        var inp = $("ubicarCalle"), calle = inp ? inp.value.trim() : "";
        if (!calle) { B.ubicarMsg = "Escribí la calle y el número."; render(); return; }
        var sid = id;
        B.ubicarMsg = "Buscando " + calle + "…"; render();
        pedirUbicacion({ calle: calle }).then(function (u) {
          if (u && Number.isFinite(u.lat) && Number.isFinite(u.lng)) return u;
          return buscarPunto(calle).catch(function () { return null; });
        }).then(function (p) {
          if (p && Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
            var s = storeById(sid);
            guardarPuntoLocal(sid, p.lat, p.lng, calle);
            B.ubicarMsg = ""; B.msg = "Listo, ubiqué " + (s ? s.nombre : "el local") + " en " + calle + ".";
            render();
          } else { B.ubicarMsg = "No encontré esa calle en Flores. Probá con otra o marcalo tocando el mapa."; render(); }
        });
      })();
      break;
    case "bAdd":
      bReadInputs();
      (function () {
        var job = B.jobs.filter(function (j) { return j.id === id; })[0];
        var i = Number(el.getAttribute("data-i"));
        var r = job && job.resultados[i];
        if (!r) return;
        var yaAdd = localYaEnLista(r);
        var catsIni = yaAdd ? (yaAdd.vende || []).slice() : catsPreview(r).slice();
        B.pick = { job: id, i: i, cats: catsIni, nueva: false, texto: "" };
        render();
      })();
      break;
    case "bPick":
      if (!B.pick) break;
      (function () {
        var c = el.getAttribute("data-c"), ix = B.pick.cats.indexOf(c);
        if (ix < 0) B.pick.cats.push(c); else B.pick.cats.splice(ix, 1);
        render();
      })();
      break;
    case "bPickNew": if (B.pick) { B.pick.nueva = true; render(); } break;
    case "bPickSave":
      if (!B.pick) break;
      (function () {
        var inp = $("bNuevaCat");
        var c = ((inp && inp.value) || "").trim();
        if (!c) return;
        if (allRubros().indexOf(c) < 0 && nombreRepetido(c)) { B.pick.texto = c; render(); return; }
        rememberCats([c]);
        if (B.pick.cats.indexOf(c) < 0) B.pick.cats.push(c);
        B.pick.nueva = false; B.pick.texto = "";
        render();
      })();
      break;
    case "bPickOk":
      if (!B.pick || !B.pick.cats.length) { B.msg = "Elegí al menos una categoría."; render(); break; }
      (function () {
        var job = B.jobs.filter(function (j) { return j.id === id; })[0];
        var r = job && job.resultados[Number(el.getAttribute("data-i"))];
        var ya = localYaEnLista(r);
        if (ya) {
          var cats = B.pick.cats.slice();
          B.pick = null;
          guardarCatsLocal(ya, cats);
          if (r) r.agregado = ya.id;
          bSave();
          B.msg = "Actualicé las categorías de " + ya.nombre + ": " + bCatText(cats) + ".";
          refresh(); drawMap(false);
          return;
        }
        addResultToRoute(id, Number(el.getAttribute("data-i")));
      })();
      break;
    case "bPickNo": B.pick = null; render(); break;
    case "bDelJob": B.jobs = B.jobs.filter(function (j) { return j.id !== id; }); bSave(); render(); break;
    case "xDel": e.stopPropagation(); removeExtra(id); break;
    case "nuevoLocal": abrirNuevoLocal(); break;
    case "nuevoAqui": leerNuevoLocal(); if (nuevoLocal) { nuevoLocal.aqui = true; nuevoLocal.msg = ""; pintarNuevoLocal(); } break;
    case "nuevoCat":
      leerNuevoLocal();
      if (nuevoLocal) {
        var nc = el.getAttribute("data-c"), ni = nuevoLocal.cats.indexOf(nc);
        if (ni >= 0) nuevoLocal.cats.splice(ni, 1); else nuevoLocal.cats.push(nc);
        pintarNuevoLocal();
      }
      break;
    case "nuevoGuardar": terminarNuevoLocal(); break;
    case "nuevoCancelar": nuevoLocal = null; $("sheet").hidden = true; break;
    case "renEliminar": eliminarCategoria(); break;
    case "renNo": cancelarRenombrar(); break;
    case "prioAdd": abrirNuevaCat(); break;
    case "ordenModo": guardarOrdenModo(id); ordenCambio(); $("panel").scrollTop = 0; break;
    case "ordSubir": moverEnOrden(el.getAttribute("data-tipo"), id, -1); break;
    case "ordBajar": moverEnOrden(el.getAttribute("data-tipo"), id, 1); break;
    case "ordSentido": cambiarSentidoCalle(id); break;
    case "calleToggle": if (callesAbiertas[id]) delete callesAbiertas[id]; else callesAbiertas[id] = true; render(); break;
    case "nuevaCatNo": cancelarNuevaCat(); break;
    case "delStore": e.stopPropagation(); deleteStore(id); break;
    case "visited": e.stopPropagation(); openVisita(id); break;
    case "visitSet": {
      var next = el.getAttribute("data-s");
      $("sheet").hidden = true;
      if (next === "pending") setStatus(id, "pending");
      else setStatus(id, "visited");
      if (next !== "pending" && proximaId() === id) saveProxima(null);
      refresh(); drawMap(false);
      break;
    }
    case "visitNext": {
      $("sheet").hidden = true;
      elegirProxima(id);
      break;
    }
    case "timonSend": timonEnviar(); break;
    case "timonPick": { var inp = $("timonFile"); if (inp) { inp.value = ""; inp.click(); } break; }
    case "timonDropImg": ui.timonImg = ""; render(); break;
    case "timonCode": {
      var cod = $("timonCodigo") ? $("timonCodigo").value.trim() : "";
      if (!cod) break;
      B.codigo = cod; bSave(); ui.timonMsg = ""; render(); timonTraer();
      break;
    }
    case "meliVende": toggleMeliVende(id, el.getAttribute("data-c")); break;
    case "fichaCat": toggleFichaCat(id, el.getAttribute("data-c")); break;
    case "gastoMano": {
      var selMano = $("looseStore");
      var idMano = selMano ? selMano.value : "";
      if (!idMano) { ui.msg = "Elegí primero el local."; render(true); break; }
      rememberLocal(idMano); save(); showLocal(idMano); break;
    }
    case "otrosGasto": rememberLocal(OTROS_GASTO); save(); showLocal(OTROS_GASTO); break;
    case "otroGastoNuevo": ui.gastoNuevo = { storeId: "", amount: 0, aviso: "" }; ui.msg = ""; render(true); $("panel").scrollTop = 0; break;
    case "gastoNuevoCancelar": ui.gastoNuevo = null; render(true); break;
    case "gastoNuevoOk": confirmarNuevoGasto(); break;
    case "visitNo":
      fichaCatsAviso = "";
      $("sheet").hidden = true;
      if (fichaAbierta && history.state && history.state.ficha) history.back();
      else fichaAbierta = false;
      break;
    case "retiro": openRetiroConfirm(id || ui.local); break;
    case "retiroOk": {
      var rid = id || ui.local;
      var rec = rememberLocal(rid);
      rec.retirado = !rec.retirado;
      save();
      $("sheet").hidden = true;
      render(true);
      break;
    }
    case "telSave": {
      var box = $("telLocal");
      var n = waNumber(box ? box.value : "");
      if (!n) { if ($("telMsg")) $("telMsg").textContent = "Poné un número válido."; break; }
      rememberPhone(id, n, true);
      $("sheet").hidden = true;
      render(true);
      break;
    }
    case "waOpen": {
      lookupPhone(id).then(function (n) {
        if (n) {
          window.open("https://wa.me/" + n + "?text=" + encodeURIComponent(WA_MSG), "_blank");
          render(true);
        } else openPhoneAsk(id);
      });
      break;
    }
    case "storeMap": $("sheet").hidden = true; ui.focusId = id; ui.tab = "ahora"; ui.msg = ""; var sm = storeById(id); showTab(); drawMap(false); if (sm) flyTo(sm); window.scrollTo(0, 0); $("panel").scrollTop = 0; break;
    case "restoreStores": restoreStores(); break;
    case "reset": if (confirm("¿Borrar todas las compras, fotos y estados de este celu?")) { closeMark(); S = emptyState(); save(); ui.local = null; ui.items = {}; ui.edited = {}; ui.focusId = null; ui.msg = ""; remClear().then(remLoad, remLoad).then(function () { refresh(); }); } break;
  }
});
document.addEventListener("input", function (e) {
  var el = e.target;
  if (ui.gastoNuevo && el && (el.id === "gastoNuevoMonto" || el.id === "gastoNuevoLocal")) leerNuevoGasto();
  if (ui.local && el.id === "receipt") editAmount(el);
  if (ui.local && el.hasAttribute && el.hasAttribute("data-item")) editItemAmount(el);
});
document.addEventListener("input", function (e) { var t = e.target; if (t && t.id === "bNota") B.nota = t.value; else if (t && t.id === "bCodigo") B.codigoTmp = t.value; });
document.addEventListener("focusout", function (e) { var t = e.target; if (t && /^b(Nota|Codigo)$/.test(t.id || "")) setTimeout(function () { var a = document.activeElement; if (!(a && /^b(Nota|Codigo)$/.test(a.id || ""))) render(); }, 700); });
document.addEventListener("input", function (e) {
  if (!nuevoLocal || !e.target) return;
  if (e.target.id === "nuevoDir" && e.target.value.trim()) nuevoLocal.aqui = false;
  if (e.target.id === "nuevoNombre") nuevoLocal.nombre = e.target.value;
  if (e.target.id === "nuevoDir") nuevoLocal.direccion = e.target.value;
});

document.addEventListener("change", function (e) {
  var el = e.target;
  if (ui.gastoNuevo && el && el.id === "gastoNuevoLocal") leerNuevoGasto();
  if (!ui.local || !el || !el.hasAttribute || !el.hasAttribute("data-item-cat")) return;
  var it = findItem(el.getAttribute("data-item-cat"));
  if (!it) return;
  it.cat = el.value;
  syncItem(it);
  refreshLocalTotals();
});
$("fileCam").addEventListener("change", function () { onFiles(this); });
$("fileGal").addEventListener("change", function () { onFiles(this); });
document.addEventListener("change", function (e) {
  var el = e.target;
  if (!el || el.id !== "timonFile" || !el.files || !el.files[0]) return;
  compress(el.files[0]).then(function (out) {
    var reader = new FileReader();
    reader.onload = function () { ui.timonImg = String(reader.result || ""); ui.timonMsg = ""; render(); };
    reader.readAsDataURL(out.blob);
  }).catch(function () { ui.timonMsg = "No pude leer esa captura."; render(); });
});

$("centerBtn").addEventListener("click", function () { ui.follow = true; $("centerBtn").hidden = true; updateMeMarker(); });
document.addEventListener("focusin", function (e) { if (e.target && e.target.id === "destSearch") renderDestResults(); });
document.addEventListener("input", function (e) { if (e.target && e.target.id === "destSearch") renderDestResults(); });
document.addEventListener("input", function (e) { if (e.target && e.target.id === "destSearch") programarBusquedaDireccion(); });


// Si la señal se corta al abrir, reintenta y, si sigue sin poder, usa la última lista que bajó bien.
function cargarJsonConReintento(url, clave) {
  function intento(n) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function (j) {
      try { almacen.setItem(clave, JSON.stringify(j)); } catch (e) {}
      return j;
    }).catch(function (err) {
      if (n < 3) return new Promise(function (ok) { setTimeout(ok, 1500 * (n + 1)); }).then(function () { return intento(n + 1); });
      try { var g = almacen.getItem(clave); if (g) return JSON.parse(g); } catch (e) {}
      throw err;
    });
  }
  return intento(0);
}
// ---------- arranque ----------
function boot() {
  storagePrefixMeli();
  S = load();
  cargarBuscador();
  applyMapLayout();
  Promise.all([
    cargarJsonConReintento("stores.json", "compras-flores-stores-ultimo-v1"),
    fetch("walk.json", { cache: "no-cache" }).then(function (r) { return r.json(); }).catch(function () { return { ways: [] }; }),
    listaMeli() ? cargarJsonConReintento("meli-stores.json", "compras-flores-meli-stores-ultimo-v1") : Promise.resolve(null)
  ]).then(function (res) {
    DATA = res[0]; WALK = res[1];
    if (listaMeli() && res[2] && Array.isArray(res[2].locales)) {
      DATA.locales = res[2].locales;
      DATA.rubros = ["Vestidos", "Tops", "Shorts y minis", "Faldas", "Conjuntos", "Shorts de jeans", "Minis de jeans", "Remeras", "Musculosas", "Skort", "Accesorios"];
    }
    mergeExtra(); applyVendeMap(); dropHidden(); buildGraph();
    initMap(); recompute(true); drawMap(true); showTab();
    window.addEventListener("online", completarDirecciones);
    completarDirecciones();
    var btnTimon = document.querySelector('#tabs button[data-tab="timon"]');
    if (btnTimon) btnTimon.hidden = true;
    if (ui.tab === "timon") ui.tab = "locales";
    startGps();
    remLoad().then(function () { render(); });
    window.__app = { R: R, ui: ui, S: function () { return S; }, cache: cache, B: B };
    paintBadge(); if (bPending().length) bPoll();
  }).catch(function (err) {
    document.body.classList.remove("soloMapa");
    $("tab-ahora").innerHTML = "<div class='card err'><p>No pude cargar la lista de locales. Revisá la conexión y recargá.</p><button data-act='recargarApp'>Reintentar</button></div>";
    var rb = document.querySelector("[data-act='recargarApp']"); if (rb) rb.onclick = function () { location.reload(); };
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
    navigator.serviceWorker.ready.then(reg => {
      function mapa() { if (navigator.onLine && reg.active) reg.active.postMessage("mapa"); }
      window.addEventListener("online", mapa);
      navigator.serviceWorker.addEventListener("controllerchange", mapa);
      setInterval(mapa, 60000);
      mapa();
    });
  }
}
try {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  almacen = await abrirPerfil(listaMeli() ? "compras-flores-meli-" : "compras-flores-", local ? serverUrl() : BUSCADOR_URL);
} catch {
  $("pendientes").hidden = false;
  $("pendientes").textContent = "No se pudo abrir el respaldo local. Revisá el espacio y recargá.";
}
boot();
})();

function fitVisibleHeight() {
  if (!window.visualViewport) return;
  var h = Math.round(window.visualViewport.height);
  if (h > 0) document.body.style.height = h + "px";
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", fitVisibleHeight);
  window.visualViewport.addEventListener("scroll", fitVisibleHeight);
  fitVisibleHeight();
}
