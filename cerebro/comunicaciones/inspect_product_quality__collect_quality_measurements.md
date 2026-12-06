---
tipo: comunicacion
regla: rule-vision-007
fuente: inspect_product_quality
destino: collect_quality_measurements
evento: MEASUREMENT_BATCH
protocolo: REST
rama: comm/inspect_product_quality__collect_quality_measurements
programadores:
actualizado: 2026-12-05
tags: [comunicacion, MEASUREMENT_BATCH]
---
# inspect_product_quality → collect_quality_measurements

> Regla `rule-vision-007` · evento `MEASUREMENT_BATCH` · protocolo REST
> Rama de trabajo: `comm/inspect_product_quality__collect_quality_measurements`

## Las dos tools
- **Fuente:** [[../tools/inspect_product_quality]]
- **Destino:** [[../tools/collect_quality_measurements]]

## Contrato
- **Evento:** `MEASUREMENT_BATCH`
- **Protocolo / topic:** REST `POST /measurements`
- **Condición de disparo:** `always`
- **Descripción:** Lote de mediciones de la cámara Omron AutoVISION (puente FTP/TCP de planta) alimenta la captura de mediciones

## Origen de los datos
El servicio de `inspect_product_quality` (repo `tool-vision-followups`, Railway) recibe en
`POST /measurements` una lectura por pieza desde el puente de planta
`scripts/ftp_bridge_kit/ftp_bridge_autovision.js` (cámara Omron AutoVISION por TCP), las agrupa
en lotes y publica `MEASUREMENT_BATCH`. Detalle completo: `docs/PUENTE_FTP_VISION.md`.

Cada lectura que entra al lote trae (forma de entrada, confirmada en el código del puente):
```json
{
  "source": { "type": "autovision_tcp", "site_id": "…", "controller_id": "…" },
  "received_at": "ISO-8601",
  "fields": {
    "cycle_id": "…", "part_id": "…", "lot_id": "…",
    "characteristic_id": "…", "instrument_id": "…",
    "value": 12.437, "data_ready": true,
    "vision": {
      "status": "ok | failed", "result_code": "…", "result_code_value": 0,
      "job_id": "…", "job_version": 1,
      "calibration_id": "…", "calibration_version": 1,
      "image_reference": null
    }
  },
  "diagnostics": { "camera": { "status": "Good", "protocol": "autovision_tcp", "output_contract": "measurement_line | AV1" } }
}
```

## Forma del payload
```json
{
  "event": { "type": "MEASUREMENT_BATCH", "category": "quality" },
  "module": { "id": "inspect_product_quality" },
  "data": "[POR DEFINIR] — lo arma measurementBatchService.js del servicio de inspect_product_quality; pedir un evento real al equipo y pegarlo aquí"
}
```

Invariantes que ya se pueden afirmar:
- Las lecturas fallidas viajan con `value: null` y `vision.status: "failed"`: son evidencia, no se filtran.
- `part_id` + `characteristic_id` son los IDs del plan de inspección de `collect_quality_measurements`, no el `productCode` de la foto.
- `job_*` y `calibration_*` en modo `measurement_line` salen de la configuración del puente, no de la cámara.
- Sin idempotencia en el puente: una foto reenviada produce otra lectura.

## Bitácora de la comunicación
<!-- Cada cambio en el contrato entre estas dos tools se anota aquí.
     Así el programador del otro lado ve qué cambió sin leer el código.
     Formato:  - [YYYY-MM-DD] (quién) qué cambió en el payload/condición y por qué -->
- [2026-12-05] (auto) nota inicial generada desde communication-rules.json.
- [2026-12-05] (Carlos) Se declara el contrato: `MEASUREMENT_BATCH` en `produces` de `inspect_product_quality` y en `consumes` de `collect_quality_measurements` (tools.json y meta del handler nativo), más la regla `rule-vision-007`. Con eso `cqm` ya lo recibe por `/events/subscriptions/collect_quality_measurements` y `/events/chain` muestra la arista. En producción el bus **delega** (cqm es federada con subdominio); en local sin URL corre el stub nativo, que responde con su `MEASUREMENTS_CAPTURED` de simulación. La forma exacta de `data` queda `[POR DEFINIR]` hasta tener un evento real del servicio.

## Flujo de trabajo
1. `npm run rama:comm inspect_product_quality__collect_quality_measurements` (crea/cambia a la rama `comm/inspect_product_quality__collect_quality_measurements`).
2. Implementa el cambio en ambas tools si aplica y actualiza esta bitácora.
3. PR de la rama a `feature/filter` cuando el contrato quede estable.

