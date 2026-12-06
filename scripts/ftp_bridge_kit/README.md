# Puente FTP → IsoTools

Todo lo que necesitas está en esta carpeta — cópiala completa a la máquina
donde va a correr (junto a la cámara/carpeta de FTP). No hace falta el
repo completo, ni `npm install`, ni nada más que Node.js.

## Paso 0: ¿cuál de los dos scripts necesitas?

| Si necesitas... | Usa | Plantilla |
|---|---|---|
| Solo mandar fotos | [`ftp_bridge.js`](ftp_bridge.js) | [`run_ftp_bridge.example.bat`](run_ftp_bridge.example.bat) |
| Fotos + mediciones de la cámara AutoVISION | [`ftp_bridge_autovision.js`](ftp_bridge_autovision.js) | [`run_ftp_bridge_autovision.example.bat`](run_ftp_bridge_autovision.example.bat) |

**No edites los archivos `.js`** — esos no se tocan. Toda la configuración
va en el `.bat`.

## Paso 1: instala Node.js (si no lo tienes)

Descarga e instala desde [nodejs.org](https://nodejs.org) (cualquier
versión 18 o más reciente). Si usas la plantilla `.bat` y no tienes Node,
ella misma intenta instalarlo sola la primera vez que la corres (usa
`winget`, el instalador de paquetes de Windows) — si eso falla, instálalo
tú manualmente desde el link de arriba.

## Paso 2: copia y edita tu `.bat`

1. Copia la plantilla que elegiste en el Paso 0 (botón derecho → Copiar,
   botón derecho → Pegar) y renombra la copia a algo como
   `mi_configuracion.bat`.
2. Botón derecho sobre tu copia → **Editar** (o ábrela con el Bloc de
   notas).
3. Reemplaza cada texto que diga `CAMBIAR-...` por el valor real. Las
   tablas de abajo dicen qué es cada uno.
4. Guarda el archivo.

**No necesitas cambiar ninguna ruta de carpetas del repo** — el `.bat` ya
se ubica solo (usa la carpeta donde tú lo pusiste). Lo único de ruta que
sí debes cambiar es la carpeta de FTP que se vigila, al final del archivo:

```bat
node ftp_bridge.js "CAMBIAR-RUTA-A-LA-CARPETA-DE-FTP"
```

## Paso 3: corre tu `.bat`

Doble clic sobre tu `.bat` ya editado. Debería imprimir algo como:

```
[ftp_bridge] vigilando C:\FTPRoot\camera
[ftp_bridge] mandando a https://...
```

Si quieres que corra solo cuando arranque la máquina (sin que alguien
tenga que abrirlo a mano), prográmalo en el **Programador de Tareas** de
Windows, apuntando a tu `.bat`.

Cada foto o medición mandada imprime una línea con el resultado HTTP. Si
algo falla, el mensaje de error dice exactamente qué.

---

## Variables — qué significa cada una

### Para mandar fotos (ambos scripts)

| Variable | Qué es | Ejemplo |
|---|---|---|
| `PRODUCT_CODE` | Código del producto que se inspecciona | `HEYCO-LIVE2` |
| `OPERATION_ID` | Identificador de la operación/estación de proceso | `OP-1` |
| `STATION_ID` | Identificador de la estación física (cámara/puesto) | `AOI-1` |
| `LINE_ID` | Identificador de la línea de producción | `LINE-1` |
| `FRAMES_URL` | A dónde mandar las fotos (normalmente no se cambia) | `https://inspect-product-quality-production.up.railway.app/frames` |

### Para también mandar mediciones (solo `ftp_bridge_autovision.js`)

Pon `AUTOVISION_ENABLED=true` y llena **todas** estas — si falta una, el
script truena al arrancar con un mensaje que dice exactamente cuál falta.
**Estos valores no son inventables** — pídeselos a quien configuró la
cámara/controlador en planta (el "job" de visión, la calibración activa,
etc.):

| Variable | Qué es |
|---|---|
| `AUTOVISION_HOST` | IP o nombre de red del controlador de la cámara |
| `AUTOVISION_PORT` | Puerto TCP del controlador (default `49211`) |
| `AUTOVISION_SITE_ID` | Identificador de la planta/sitio |
| `AUTOVISION_CONTROLLER_ID` | Identificador del controlador/cámara específico |
| `AUTOVISION_PART_ID` | ID de la pieza para que `collect_quality_measurements` amarre con su plan de inspección (si no se pone, usa el mismo valor que `PRODUCT_CODE` — pero suelen ser distintos, confírmalo) |
| `AUTOVISION_CHARACTERISTIC_ID` | Qué característica mide (ej. `HEIGHT-01`) — debe ser el ID real registrado en el plan, no el nombre bonito que se ve en pantalla |
| `AUTOVISION_INSTRUMENT_ID` | Identificador del instrumento de medición |
| `AUTOVISION_LOT_ID` | Identificador del lote (opcional, default genérico) |
| `AUTOVISION_JOB_ID` / `AUTOVISION_JOB_VERSION` | ID y versión del "job" de visión configurado en la cámara |
| `AUTOVISION_CALIBRATION_ID` / `AUTOVISION_CALIBRATION_VERSION` | ID y versión de la calibración activa |
| `AUTOVISION_SUCCESS_CODE` | Código que la cámara devuelve cuando todo salió bien (default `0`) |
| `AUTOVISION_RESULT_CODES` | JSON con el significado de cada código, ej. `{"0":"OK","1":"LOW"}` |
| `AUTOVISION_OUTPUT_MODE` | `measurement_line` (recomendado, más simple) o `AV1` (protocolo completo) |
| `AUTOVISION_MEASUREMENT_UNIT` | Unidad de medida (default `mm`) |

## Qué hace cada script, por si quieres entenderlo

- Ambos vigilan la carpeta que les indiques y mandan cada foto nueva a
  `inspect_product_quality` en Railway (evento `FRAME_CAPTURED` real).
- `ftp_bridge_autovision.js` además se conecta por TCP directo al
  controlador de la cámara AutoVISION, pide la medición de esa misma
  pieza, y la manda para que la plataforma la agrupe en lotes
  (`MEASUREMENT_BATCH`) para la tool de mediciones de calidad.

## Nota para quien mantiene el repo (no para quien solo usa esta carpeta)

`ftp_bridge_autovision.js` es una copia autocontenida a propósito — repite
la lógica del protocolo TCP que también vive en
`src/services/measurement/` **del repo de `inspect_product_quality`**
(`tool-vision-followups`, no este repo) para poder
descargarse sola, sin el repo completo. Si el contrato con
`collect_quality_measurements` cambia o el protocolo de la cámara cambia,
hay que actualizar **los dos lados**.

La documentación de plataforma (flujo, eventos, contrato y pendientes) está
en [`docs/PUENTE_FTP_VISION.md`](../../docs/PUENTE_FTP_VISION.md).
