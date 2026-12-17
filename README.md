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
Antes del viaje abrí la app con buena señal y dejala abierta para descargar el mapa. Si se interrumpe, retoma al volver la señal con la app abierta.
Los datos quedan en IndexedDB y se mantienen las claves anteriores de localStorage como espejo. Cada perfil respalda locales, gastos, visitas y fotos con su propia cola. El cartel de pendientes cuenta cambios, no mosaicos. El código de Buscar y las conversaciones quedan fuera del respaldo. La app nunca restaura automáticamente. Borrar el almacenamiento del navegador también elimina el acceso al respaldo desde ese teléfono.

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

- Mapa y calles: © colaboradores de OpenStreetMap (ODbL). La vista con conexión usa tile.openstreetmap.org a demanda. La versión sin señal muestra la geometría de las calles sin nombres. Los PNG propios de zoom 13–18 se generan desde walk.json con Python 3 y Pillow (tools/mapa.py). Al actualizar esas calles usá rutas nuevas para los mosaicos modificados porque la caché persiste entre versiones.
- Mapa interactivo: Leaflet 1.9.4 (BSD-2), incluido en `vendor/`.
- Hecho público: el repositorio es público y solo tiene direcciones comerciales públicas. **No guardar claves ni datos de pago acá.**

## Gastos y fotos por local

En **Gastos**, elegí un local y sacá una foto de los modelos o del remito, o subila de la galería. Tocá el nombre del local para ver, agregar o borrar fotos y anotar los montos. Las fotos viejas sin local se pueden ver y borrar en **Sin local**.

La foto se guarda enseguida y después podés elegir una categoría, marcarla como **Remito** o dejarla sin marcar. Si subís varias, podés marcarlas de a una o usar la misma marca para las que faltan. Para cambiarla, tocá la marca o **¿Qué es?** debajo de la foto, o abrí la foto y usá el botón del visor.

En **¿Qué es esta foto?**, tocá **Agregar categoría**, escribí un nombre como «Remera especial» y tocá **Agregar**. La categoría queda disponible para las fotos y en **Montos** de todos los locales, sin sumar gastos ni cambiar la lista de compras o el recorrido.

El total de cada local es el mayor entre el total del remito y la suma de las categorías. Si falta repartir plata, aparece como **Sin categoría**. Los montos se guardan mientras escribís. Si borrás un monto, las fotos quedan. **Otra categoría** permite anotar un gasto sin cambiar el recorrido. **Copiar resumen** incluye el total, las categorías y el detalle por local.

Las fotos se achican en el celu (máximo 1600 px, JPEG) y se guardan en IndexedDB antes de subir. **Descargar fotos** las junta en un ZIP o abre el menú para compartir si el celu lo permite. Si borrás los datos del navegador o cambiás de celu, perdés el acceso a esas fotos.

## Modo prueba (lejos de Flores)

Si estás lejos de Flores, el mapa muestra la ruta que sale del estacionamiento y aparece el botón **Simular recorrido (prueba)**. El punto azul camina solo desde el estacionamiento (velocidad normal o x5). Arriba se ve **MODO PRUEBA**. Lo que marques en la prueba no se guarda; al tocar **Salir de la prueba** vuelven tus datos reales.

## Buscar proveedor por foto (pestaña Buscar)
Sacás una foto de la prenda y elegís:
- **Búsqueda rápida** (2–3 min, paga por uso): la foto va al servidor del buscador y los resultados aparecen en la app. Pide un código de acceso la primera vez (queda guardado en el celu).
- **Mandar a Timón** (5–15 min, gratis): abre el menú de compartir con la foto para mandarla al chat de Timón; si el celu no puede, la descarga.
Los proveedores que sumás al recorrido se guardan por perfil (no cambian `stores.json`).
