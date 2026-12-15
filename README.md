# Compras en Flores

App web simple (PWA) para recorrer locales de proveedores en Flores (Buenos Aires) con mapa, GPS y ruta caminando.
Es temporal: se usa cuando Juanma viaja a comprar. No tiene servidor, ni contraseñas, ni claves.

**App:** https://ilcapitanosantafe-juanma.github.io/compras-flores/

## Cómo usarla en el celu (Android / Chrome)

1. Abrí el link de arriba en **Chrome**.
2. Tocá **Iniciar GPS** y, cuando pregunte, **Permitir** la ubicación.
3. Menú de Chrome (los tres puntitos) → **Agregar a pantalla de inicio** → queda como una app.
4. En cada local tocá **Compré** (rubro, monto, cantidad) o **No encontré**. La ruta se recalcula sola.

Qué hace: mapa OpenStreetMap, punto azul con tu ubicación, próxima parada con metros, minutos y flecha, ruta por las calles,
aviso (vibra) al llegar a ~30 m, compras por rubro, lista de rubros a conseguir, "Volver al auto" y resumen de gastos.
Todo lo que marcás queda guardado en el celular (localStorage), no se sube a ningún lado.

## Cómo agregar locales (20–50)

Todos los datos están en un solo archivo: **`stores.json`**. Cada local es un objeto en `locales`:

```json
{
  "id": "mi-local",
  "nombre": "Mi Local",
  "direccion": "Av. Avellaneda 3500, local 12, Flores",
  "lat": -34.6290,
  "lng": -58.4750,
  "vende": ["Remeras", "Jeans"],
  "nota": "Preguntar por Maria",
  "web": "",
  "horario": "Lun a Sab 9 a 17",
  "origen": "Proveedores"
}
```

- `id`: único, sin espacios ni acentos.
- `vende`: nombres que estén en `rubros` (Bermudas, Remeras, Chombas, Jeans, Buzos, Camperas, Otros). Se pueden agregar rubros nuevos en `rubros`.
- `lat` / `lng`: coordenadas. Se pueden sacar con el ayudante:

```
node tools/agregar.mjs "Mi Local" "Av. Avellaneda 3500, Flores" Remeras,Jeans
```

  (busca la dirección en Nominatim/OpenStreetMap, 1 pedido por segundo, y agrega el local a `stores.json`. Revisá que las coordenadas caigan en el lugar correcto.)
- Para cambiar el punto de partida (el estacionamiento) editá `salida`.

Después: `git add -A && git commit -m "Agrego locales" && git push`. En 1–2 minutos GitHub Pages publica los cambios
(si el celu muestra la versión vieja, cerrá y abrí la app o subí el número de `VERSION` en `sw.js`).

## Calles para la ruta

La ruta camina por las calles usando `walk.json` (calles de OpenStreetMap de la zona de Flores, aprox. -34.643..-34.617 / -58.496..-58.458).
Si un local queda fuera de esa zona, la app lo marca con una línea recta en vez de seguir las calles. Para ampliar la zona hay que regenerar `walk.json`
con Overpass (consulta de `highway` caminable) y simplificar las líneas; pedírselo a Timón.

## Datos y licencias

- Mapa y calles: © colaboradores de OpenStreetMap (ODbL). Los mosaicos vienen de tile.openstreetmap.org (uso liviano; el service worker los guarda en caché).
- Mapa interactivo: Leaflet 1.9.4 (BSD-2), incluido en `vendor/`.
- Hecho público: el repositorio es público y solo tiene direcciones comerciales públicas. **No guardar claves ni datos de pago acá.**

## Remitos (fotos)

En **Gastos** (y en la hoja **Compré**) se puede sacar una foto del remito o subirla de la galería. La foto se achica en el celu (máximo 1600 px, JPEG) y queda guardada **solo en ese celular** (IndexedDB); no se sube a ningún servidor.
**Descargar remitos** las junta en un ZIP (o abre el menú de compartir de Android si el celu lo permite) para mandarlas después al negocio. Si se borran los datos del navegador o se usa otro celu, los remitos no aparecen.

## Modo prueba (lejos de Flores)

Si estás lejos de Flores, el mapa muestra la ruta que sale del estacionamiento y aparece el botón **Simular recorrido (prueba)**. El punto azul camina solo desde el estacionamiento (velocidad normal o x5). Arriba se ve **MODO PRUEBA**. Lo que marques en la prueba no se guarda; al tocar **Salir de la prueba** vuelven tus datos reales.

## Buscar proveedor por foto (pestaña Buscar)
Sacás una foto de la prenda y elegís:
- **Búsqueda rápida** (2–3 min, paga por uso): la foto va al servidor del buscador y los resultados aparecen en la app. Pide un código de acceso la primera vez (queda guardado en el celu).
- **Mandar a Timón** (5–15 min, gratis): abre el menú de compartir con la foto para mandarla al chat de Timón; si el celu no puede, la descarga.
Los proveedores que sumás al recorrido quedan solo en este celu (no cambian `stores.json`).
