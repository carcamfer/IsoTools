# Puente FTP → cámara de visión Omron AutoVISION → IsoTools

> Cómo llegan las fotos y las mediciones de la cámara de visión artificial
> **Omron (AutoVISION)** de la planta a `inspect_product_quality` y a
> `collect_quality_measurements`.
>
> Código: [`scripts/ftp_bridge_kit/`](../scripts/ftp_bridge_kit/) — carpeta
> autocontenida que se copia **completa** a la PC de planta (solo necesita
> Node.js ≥ 18, sin `npm install` ni el resto del repo). Guía de operación paso
> a paso para quien la instala: [`scripts/ftp_bridge_kit/README.md`](../scripts/ftp_bridge_kit/README.md).

Este puente **reemplaza** el enfoque anterior (conector central `vision_omron`
que sondeaba una API local de planta, rama `feat/conector-vision-omron`), que
se descartó y no se integró a `main`.

---

## 1. Flujo

```
                       PC de planta (Windows, Task Scheduler)
 Cámara Omron ──FTP──► carpeta vigilada ──► ftp_bridge(.js | _autovision.js)
      ▲                                         │                 │
      │ TCP :49211 (trigger + lectura)          │ POST /frames    │ POST /measurements
      └─────────────────────────────────────────┘ (imagen cruda)  │ (JSON de lectura)
                                                ▼                 ▼
                       inspect_product_quality  (Railway, repo tool-vision-followups)
                                                │                 │
                                     FRAME_CAPTURED        MEASUREMENT_BATCH
                                                │          (agrupa lecturas en lotes)
                                                ▼                 ▼
                                     Industrial Events (bus de la plataforma)
                                                │                 │
                                         DEFECT_FOUND ──►   collect_quality_measurements
                                     (análisis visual,      ──► MEASUREMENTS_CAPTURED
                                      no conformidades)         ──► SPC / Cpk
```

1. La cámara deja cada foto en una carpeta local por FTP (FileZilla) o por el
   guardado local de AutoVISION.
2. El script vigila esa carpeta (`fs.watch` + barrido inicial), espera a que el
   archivo deje de crecer (upload en curso) y lo manda a `/frames`.
3. Si se usa `ftp_bridge_autovision.js` con `AUTOVISION_ENABLED=true`, por cada
   foto abre una conexión TCP **nueva** al controlador de la cámara, dispara el
   trigger, lee una línea de medición y la manda a `/measurements`.
4. El servicio de `inspect_product_quality` publica los eventos en el bus. El
   script no conoce el bus, ni API keys de la plataforma, ni el agrupado en lotes.

### Dos scripts

| Script | Qué manda | Plantilla de configuración |
|---|---|---|
| `ftp_bridge.js` | Solo fotos → `FRAME_CAPTURED` | `run_ftp_bridge.example.bat` |
| `ftp_bridge_autovision.js` | Fotos + mediciones TCP → `FRAME_CAPTURED` + `MEASUREMENT_BATCH` | `run_ftp_bridge_autovision.example.bat` |

Los `.js` no se editan; toda la configuración va en el `.bat` (variables de
entorno). Tabla completa de variables en el README del kit.

---

## 2. Llamadas HTTP que hace el puente

Destino por defecto: `https://inspect-product-quality-production.up.railway.app`
(`FRAMES_URL`; `/measurements` se deriva reemplazando `/frames`).

### 2.1 `POST /frames` → `FRAME_CAPTURED`

- **Cuerpo:** bytes crudos de la imagen. `Content-Type` según extensión:
  `image/jpeg` (`.jpg/.jpeg` y por defecto), `image/png`, `image/bmp`, `image/tiff`.
- **Query string:**

| Parámetro | Variable | Default | Uso |
|---|---|---|---|
| `productCode` | `PRODUCT_CODE` | `HEYCO-TEST` | Decide qué template de visión se compara con la foto |
| `operationId` | `OPERATION_ID` | `OP-1` | Operación / estación de proceso |
| `stationId` | `STATION_ID` | `FTP-TEST` | Estación física (cámara / puesto) |
| `lineId` | `LINE_ID` | `LINE-1` | Línea de producción |
| `frameId` | — | `FRAME-<uuid>` | Generado por el script, uno por foto |

Ejemplo: `POST /frames?productCode=HEYCO-LIVE2&operationId=OP-1&stationId=AOI-1&lineId=LINE-1&frameId=FRAME-3f9c…`

Tras un envío exitoso la foto se mueve a `<carpeta>/_sent/`, de modo que un
reinicio no reenvía todo. Si el envío falla, la foto se queda en la carpeta y
**no** se pide medición para esa pieza.

### 2.2 `POST /measurements` → `MEASUREMENT_BATCH`

Una lectura por foto, `Content-Type: application/json`. La forma es la misma
que devuelve `AutoVisionTcpMeasurementConnector#readMeasurement()` del repo de
`inspect_product_quality`; su `measurementBatchService.js` la mapea al contrato
de `collect_quality_measurements` y la agrupa en lotes:

```json
{
  "source": { "type": "autovision_tcp", "site_id": "PLANTA-1", "controller_id": "AV-01" },
  "received_at": "2026-12-05T17:02:11.418Z",
  "fields": {
    "cycle_id": "local-6b1e…",
    "part_id": "PN-1234",
    "lot_id": "LOT-2026-12-05",
    "characteristic_id": "HEIGHT-01",
    "instrument_id": "CAM-AV-01",
    "value": 12.437,
    "data_ready": true,
    "vision": {
      "status": "ok",
      "result_code": "MEASUREMENT_OK",
      "result_code_value": 0,
      "job_id": "JOB-ALTURA",
      "job_version": 1,
      "calibration_id": "CAL-2026-11",
      "calibration_version": 1,
      "image_reference": null
    }
  },
  "diagnostics": {
    "camera": {
      "status": "Good",
      "protocol": "autovision_tcp",
      "output_contract": "measurement_line",
      "cycle_id_source": "local_uuid",
      "result_code_source": "adapter",
      "job_calibration_source": "profile",
      "raw_response": "12.437",
      "measurement_unit": "mm"
    }
  }
}
```

Reglas del mapeo (las aplica el script antes de mandar):

- `part_id` sale de `AUTOVISION_PART_ID` (si falta, de `PRODUCT_CODE`). Es el ID
  con el que `collect_quality_measurements` amarra la lectura a su plan de
  inspección; suele ser **distinto** de `PRODUCT_CODE`.
- `characteristic_id` debe ser el ID registrado en el plan, no el nombre que
  muestra la pantalla de la cámara.
- Lectura fallida → `vision.status: "failed"` y `value: null`. **Se manda igual**:
  una lectura fallida también es evidencia.
- `image_reference` va en `null`: hoy la lectura no se amarra al `frameId` de
  la foto (el `frameId` solo aparece en el log del script).
- El bloque `diagnostics.camera` extendido (`cycle_id_source`, `raw_response`,
  `measurement_unit`, …) solo se incluye en modo `measurement_line`.

---

## 3. Protocolo TCP con el controlador AutoVISION

Puerto por defecto `49211`, timeout `AUTOVISION_TIMEOUT_MS` (5000 ms). Una
conexión por lectura: conectar → mandar trigger → leer hasta el primer `\n` → cerrar.

| `AUTOVISION_OUTPUT_MODE` | Trigger | Respuesta | Mapeo |
|---|---|---|---|
| `measurement_line` (recomendado) | `T` (sin terminador) | Un número, p. ej. `12.437`; o `<error>` | `cycle_id` = `local-<uuid>`; `result_code` = `MEASUREMENT_OK` / `MEASUREMENT_INVALID` (0 / 1) |
| `AV1` | `TRIGGER\r\n` | `AV1\|cycle_id\|vision_ok\|result_code\|valor` | `cycle_id` de la cámara; `vision_ok=1` → `ok`; `result_code` se traduce con `AUTOVISION_RESULT_CODES` (o `AUTOVISION_CODE_<n>`) |

`AUTOVISION_TRIGGER_COMMAND` sobreescribe el trigger. Una respuesta que no se
puede interpretar es error del script (se loguea, no se manda nada).

`job_id`/`job_version` y `calibration_id`/`calibration_version` **no** los
reporta la cámara en `measurement_line`: salen del `.bat`
(`job_calibration_source: "profile"`). Si alguien cambia el job o recalibra en
planta, hay que actualizar el `.bat`; si no, las lecturas quedan atribuidas a
la calibración anterior.

---

## 4. Eventos y contrato en la plataforma

| Evento | Lo publica | Lo consume | Estado en el catálogo (`src/data/agents/tools.json`) |
|---|---|---|---|
| `FRAME_CAPTURED` | servicio de `inspect_product_quality` (endpoint `/frames`) | `inspect_product_quality` | Declarado como `produces` de `capture_video_stream` y `consumes` de `inspect_product_quality` (lo recibe por suscripción; `rule-vision-001` se retiró el 2026-07-27). El puente es hoy la fuente real del evento. Ojo: `detect_safety_violations` también consume `FRAME_CAPTURED` (`rule-vision-002`, solo si `zone === 'work_area'`). |
| `MEASUREMENT_BATCH` | servicio de `inspect_product_quality` (endpoint `/measurements`) | `collect_quality_measurements` | **No declarado todavía** (ver §6). |
| `DEFECT_FOUND` | `inspect_product_quality` | `analyze_visual_patterns`, `manage_nonconformances` | Sin cambios. |
| `MEASUREMENTS_CAPTURED` | `collect_quality_measurements` | `calculate_control_charts`, `calculate_cpk_ppk` | Sin cambios. |

---

## 5. Excepción a «las tools no se conectan al PLC»

[`docs/ERP_CENTRAL.md`](./ERP_CENTRAL.md) dice que ninguna tool toca un sistema
de planta y que los conectores viven en la plataforma central. Este puente es
una excepción consciente y acotada:

- Quien toca la cámara es el **script de planta**, no la tool. La tool solo
  recibe HTTP entrante, igual que con cualquier otro productor de eventos.
- Las fotos son binarios grandes que solo le sirven a la inspección visual;
  pasarlas por el bus central no aporta nada.
- El costo: la publicación de `MEASUREMENT_BATCH` depende de que el servicio de
  `inspect_product_quality` esté arriba. Si cae, las fotos se quedan en la
  carpeta (se reintentan al reiniciar el script) pero **las mediciones de esas
  piezas no se piden** y se pierden.

---

## 6. Pendientes conocidos

- **Contrato de `MEASUREMENT_BATCH`.** Ni `inspect_product_quality` lo declara
  en `produces` ni `collect_quality_measurements` en `consumes`. Como
  `/events/subscriptions/:toolId` filtra por `consumes`, `cqm` no lo recibe por
  poll del bus hasta que se declare (y no hay regla ni nota en
  `cerebro/comunicaciones/`). Hacerlo en su rama
  `comm/inspect_product_quality__collect_quality_measurements`.
- **Duplicados.** El puente no tiene idempotencia: una foto reenviada (p. ej.
  si el `rename` a `_sent` falla después de un `POST` exitoso) genera otro
  `frameId` y otra lectura TCP. La deduplicación, si se necesita, va del lado
  del servicio.
- **Trazabilidad foto ↔ medición.** `image_reference` viaja en `null`; pasarle
  el `frameId` permitiría amarrar defecto visual y medición de la misma pieza.
- **Copia duplicada del protocolo.** `ftp_bridge_autovision.js` repite a
  propósito la lógica de `src/services/measurement/` del repo de
  `inspect_product_quality`. Si cambia el protocolo o el contrato, se
  actualizan los dos lados.
