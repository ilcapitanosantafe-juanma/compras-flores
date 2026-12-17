// Una base por perfil. El dato y su envío se confirman en la misma transacción.
async function abrirPerfil(prefijo, servidor) {
  const aviso = document.getElementById("pendientes");
  const datos = new Map();
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open(prefijo + "remitos", 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("remitos")) db.createObjectStore("remitos", { keyPath: "id" });
      db.createObjectStore("datos");
      db.createObjectStore("meta");
      db.createObjectStore("cola", { autoIncrement: true });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  db.onversionchange = () => db.close();
  let dispositivo, errorLocal = false;
  function fallo() {
    errorLocal = true;
    aviso.hidden = false;
    aviso.textContent = "Falló el guardado local. Revisá el espacio del celular.";
  }
  function fin(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  }
  function encolar(tx, tipo, valor, clave) {
    tx.objectStore("cola").add({ id: crypto.randomUUID(), fecha: Date.now(), tipo, clave, valor });
  }
  function guardar(tx, k, v) {
    tx.objectStore("datos").put(v, k);
    datos.set(k, v);
    // Ni credenciales ni conversaciones ni copias de catálogos van al respaldo.
    if (/^(app|extra|nombres|vende|prioridad|destinos|destino-activo|proxima|ocultos|tel|orden|orden-locales|orden-calles|orden-calles-sentido)-v1$/.test(k.slice(prefijo.length)))
      encolar(tx, "dato", v, k);
  }
  function espejo(k, v) {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch { fallo(); }
  }
  const inicial = db.transaction(["datos", "meta", "cola", "remitos"], "readwrite");
  const meta = inicial.objectStore("meta");
  const llave = meta.get("dispositivo");
  llave.onsuccess = () => {
    dispositivo = llave.result;
    if (dispositivo) return;
    dispositivo = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
    meta.put(dispositivo, "dispositivo");
    const fotos = inicial.objectStore("remitos").openCursor();
    fotos.onsuccess = () => {
      const c = fotos.result;
      if (c) { encolar(inicial, "foto", c.value); c.continue(); }
    };
  };
  const cursor = inicial.objectStore("datos").openCursor();
  cursor.onsuccess = () => {
    const c = cursor.result;
    if (c) { datos.set(c.key, c.value); c.continue(); return; }
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(prefijo) || k.slice(prefijo.length).startsWith("meli-") ||
          k === "compras-flores-lista-v1" || k === "compras-flores-buscador-url") continue;
      if (!datos.has(k)) guardar(inicial, k, localStorage.getItem(k));
    }
  };
  await fin(inicial);
  datos.forEach((v,k) => espejo(k,v));

  let activo = false, demora = 1000, timer;
  function actualizar() {
    const cant = db.transaction("cola").objectStore("cola").count();
    cant.onsuccess = () => {
      if (errorLocal) return;
      const n = cant.result;
      aviso.hidden = !n;
      aviso.textContent = n ? n + (n === 1 ? " cambio sin subir" : " cambios sin subir") : "";
      if (n && !timer) enviar();
    };
  }
  function primero() {
    return new Promise((resolve,reject) => {
      const r = db.transaction("cola").objectStore("cola").openCursor();
      r.onsuccess = () => resolve(r.result && { orden: r.result.key, ...r.result.value });
      r.onerror = () => reject(r.error);
    });
  }
  async function enviar() {
    if (activo || !navigator.onLine) return;
    activo = true;
    try {
      while (navigator.onLine) {
        const cambio = await primero();
        if (!cambio) break;
        if (cambio.tipo === "foto") {
          for (const k of ["blob","thumb"]) {
            const foto = cambio.valor[k];
            if (foto) cambio.valor[k] = await new Promise((resolve,reject) => {
              const f = new FileReader();
              f.onload = () => resolve(f.result);
              f.onerror = reject;
              f.readAsDataURL(foto);
            });
          }
        }
        const r = await fetch(servidor + "/respaldo", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
          headers: { "Content-Type": "application/json", "X-Dispositivo": dispositivo },
          body: JSON.stringify(cambio)
        });
        if (!r.ok || (await r.json()).id !== cambio.id) throw Error();
        const tx = db.transaction("cola", "readwrite");
        tx.objectStore("cola").delete(cambio.orden);
        await fin(tx);
        demora = 1000;
        actualizar();
      }
    } catch {
      timer = setTimeout(reanudar, demora);
      demora = Math.min(120000, demora * 2);
    } finally { activo = false; }
  }
  function reanudar() { clearTimeout(timer); timer = null; actualizar(); }
  window.addEventListener("online", reanudar);
  window.addEventListener("pageshow", reanudar);
  actualizar();

  function escribir(k, v) {
    if (datos.get(k) === v) return;
    espejo(k,v);
    const tx = db.transaction(["datos","cola"], "readwrite");
    guardar(tx,k,v);
    fin(tx).then(actualizar, fallo);
  }
  return {
    getItem: k => datos.get(k) ?? null,
    setItem: escribir,
    removeItem: k => escribir(k,null),
    async fotos(mode, fn) {
      const tx = db.transaction(["remitos","cola"], mode);
      const out = fn(tx.objectStore("remitos"), (tipo, valor) => encolar(tx,tipo,valor));
      await fin(tx);
      if (mode === "readwrite") actualizar();
      return out && out.result;
    }
  };
}
