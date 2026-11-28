---
tipo: comunicacion
regla: rule-qual-001
fuente: collect_quality_measurements
destino: calculate_control_charts
evento: MEASUREMENTS_CAPTURED
protocolo: REST
rama: comm/collect_quality_measurements__calculate_control_charts
programadores:
actualizado: 2026-11-27
tags: [comunicacion, MEASUREMENTS_CAPTURED]
---
# collect_quality_measurements → calculate_control_charts

> Regla `rule-qual-001` · evento `MEASUREMENTS_CAPTURED` · protocolo REST
> Rama de trabajo: `comm/collect_quality_measurements__calculate_control_charts`

## Las dos tools
- **Fuente:** [[../tools/collect_quality_measurements]]
- **Destino:** [[../tools/calculate_control_charts]]

## Contrato
- **Evento:** `MEASUREMENTS_CAPTURED`
- **Protocolo / topic:** REST `POST /api/quality/spc/update`
- **Condición de disparo:** `always` (antes `defectsFound >= 0`; ver bitácora 2026-11-27)
- **Descripción:** Mediciones de calidad capturadas actualizan cartas de control SPC en tiempo real

## Forma del payload — contrato v1 oficial (snake_case)

> Oficializado el 2026-11-27. Fuente de verdad: `src/contracts/measurementsCapturedSchema.js`
> e `iesEnvelopeSchema.js` del repo `collect-quality-measurements`. Los dos ejemplos de abajo
> los generó `buildMeasurementsCapturedEvent.js` de ese repo, validados contra esos esquemas y
> contra el validador IES de esta plataforma (`src/services/validationService.js`), sin que se
> eliminara ningún campo.
> El camelCase de `tools.json` (`withinSpec`, `passFailResult`, `defectsFound`) es la
> descripción del catálogo, **no** el contrato: no lo uses para leer este evento.

### Ejemplo 1 — captura automática (`schema_version: "2.0.0"`, cámara Omron, dentro de especificación)
```json
{
  "event_id": "cf9e441d-5b0c-517e-be8d-19cef1fd9bf8",
  "timestamp": "2026-11-27T15:04:05Z",
  "platform_version": "2026.7",
  "module": { "id": "collect_quality_measurements", "version": "1.0.0" },
  "asset": { "asset_id": "PART-001" },
  "event": { "type": "MEASUREMENTS_CAPTURED", "category": "quality", "severity": "info" },
  "data": {
    "schema_version": "2.0.0",
    "sample_id": "126c1293-36bf-55c1-a6ef-8a08b61b975b",
    "product_type_id": "MACHINED_SHAFT",
    "product_type_name": "Machined shaft",
    "part_id": "PART-001",
    "lot_id": "LOT-20261127-01",
    "characteristic_id": "CHAR-DIAM-01",
    "inspection_plan_id": "PLAN-PART-001",
    "inspection_plan_version": 1,
    "specification": { "nominal": 10, "lsl": 9.95, "usl": 10.05, "unit": "mm" },
    "sampling": { "sample_size": 1, "strategy_id": "CONTINUOUS_100", "strategy_name": "100% inline inspection" },
    "entry_method": "plc",
    "site_id": "plant_01",
    "controller_id": "OMRON_001",
    "cycle_id": "1001",
    "confirmation_method": "data_ready",
    "measurement_method": "VISION_OPTICAL",
    "instrument_type_id": "VISION_CAMERA",
    "instrument_id": "OMRON_001",
    "confirmed_at": "2026-11-27T15:04:05Z",
    "observations": [
      {
        "observation_id": "7a1411d1-456b-50d9-abab-cfe69b1e056a",
        "sequence": 1,
        "piece_id": null,
        "value": 10.02,
        "observed_at": "2026-11-27T15:04:05Z",
        "within_spec": true
      }
    ],
    "result": { "within_spec": true, "nonconforming_observations": 0 }
  },
  "metadata": { "content_hash": "9f703579621a0a3767c5bdc466513197c4ac0bde41028f23eff521dffa6005d4" },
  "correlation_id": "SPEC-EVENT-42",
  "causation_id": "SPEC-EVENT-42"
}
```

### Ejemplo 2 — captura manual (`schema_version: "1.0.0"`, una observación fuera de especificación)
```json
{
  "event_id": "9f08a92f-e94b-5448-bdd9-7778e0911f06",
  "timestamp": "2026-07-27T18:22:00Z",
  "platform_version": "2026.7",
  "module": { "id": "collect_quality_measurements", "version": "1.0.0" },
  "asset": { "asset_id": "PART-001" },
  "event": { "type": "MEASUREMENTS_CAPTURED", "category": "quality", "severity": "warning" },
  "data": {
    "schema_version": "1.0.0",
    "sample_id": "550e8400-e29b-41d4-a716-446655440000",
    "product_type_id": "MACHINED_SHAFT",
    "product_type_name": "Machined shaft",
    "part_id": "PART-001",
    "lot_id": "LOT-20260727-01",
    "characteristic_id": "DIAMETER-01",
    "inspection_plan_id": "PLAN-PART-001",
    "inspection_plan_version": 1,
    "specification": { "nominal": 10, "lsl": 9.95, "usl": 10.05, "unit": "mm" },
    "sampling": { "sample_size": 2, "strategy_id": "PER_LOT", "strategy_name": "One sample per lot" },
    "operator_id": "OP-12",
    "entry_method": "manual_entry",
    "measurement_method": "OUTSIDE_DIAMETER",
    "instrument_type_id": "DIGITAL_CALIPER",
    "instrument_id": "CALIPER-017",
    "confirmed_at": "2026-07-27T18:22:00Z",
    "observations": [
      {
        "observation_id": "f0d99ecf-2cfc-5dcc-9abc-bd540a1058b0",
        "sequence": 1,
        "piece_id": null,
        "value": 10.01,
        "observed_at": "2026-07-27T18:20:00Z",
        "within_spec": true
      },
      {
        "observation_id": "021deba8-bd06-57f2-b079-c4a0064047c7",
        "sequence": 2,
        "piece_id": "PIECE-002",
        "value": 10.06,
        "observed_at": "2026-07-27T18:21:00Z",
        "within_spec": false
      }
    ],
    "result": { "within_spec": false, "nonconforming_observations": 1 }
  },
  "metadata": { "content_hash": "2efdbcf6b96abcb08db426257ca9c543b2b4a81e60661bb97304a8b5f0d323db" },
  "correlation_id": "SPEC-EVENT-42",
  "causation_id": "SPEC-EVENT-42"
}
```

### Invariantes
- **Grano:** 1 muestra confirmada de 1 característica bajo 1 versión de plan. Siempre se cumple
  `data.observations.length === data.sampling.sample_size`. La cámara usa `sample_size: 1`.
- **Límites:** `data.specification.lsl` o `data.specification.usl` pueden ser `null` (límite
  unilateral), nunca los dos. `nominal` puede ser `null`. La comparación es inclusiva:
  `lsl <= value <= usl`.
- **`event.severity`:** `"info"` si `data.result.within_spec === true`; `"warning"` si
  `data.result.nonconforming_observations > 0`.
- **Variantes según `data.schema_version`:**
  - `"1.0.0"` (`entry_method: "manual_entry"`): trae `operator_id`; en una corrección trae además
    `supersedes_sample_id` y `correction_reason`.
  - `"2.0.0"` (`entry_method: "plc"`): sin `operator_id`; trae `site_id`, `controller_id`,
    `cycle_id`, `confirmation_method: "data_ready"` y, opcionalmente, `vision`.
- **Idempotencia:** `event_id` es un UUIDv5 determinista de `"MEASUREMENTS_CAPTURED:v1:" + data.sample_id`.
  `metadata.content_hash` es el SHA-256 canónico de la muestra confirmada. Un mismo `event_id`
  repetido es la misma muestra: descártalo.
- **Lecturas fallidas** de la cámara (`VISION_MEASUREMENT_READ` con `status: "failed"`) **no**
  generan `MEASUREMENTS_CAPTURED`: la tool fuente las audita y no publica medición.

**Cómo lo consume `calculate_control_charts`:** por poll desde `/events/subscriptions/calculate_control_charts`, agrupando por `characteristic_id` + `inspection_plan_version` y graficando `observations[].value` en orden de `observed_at`. Con `sample_size: 1` cada evento es un punto individual; si la carta usa subgrupos (`subgroupSize`), los arma esta tool, no la fuente. Los límites de especificación vienen en `data.specification`; los de control los calcula esta tool.

## Bitácora de la comunicación
<!-- Cada cambio en el contrato entre estas dos tools se anota aquí.
     Así el programador del otro lado ve qué cambió sin leer el código.
     Formato:  - [YYYY-MM-DD] (quién) qué cambió en el payload/condición y por qué -->
- [2026-06-28] (auto) nota inicial generada desde communication-rules.json.
- [2026-11-27] (plataforma) Se oficializa el contrato v1 de `MEASUREMENTS_CAPTURED` en snake_case (`part_id`, `lot_id`, `observations[].within_spec`, `result.within_spec`, `result.nonconforming_observations`), grano 1 muestra × 1 característica. `triggerCondition` de `rule-qual-001` pasa de `defectsFound >= 0` a `always`: el payload v1 no trae `defectsFound`, así que la condición evaluaba `false` y la arista desaparecía de `/events/chain` (la entrega por suscripción no se afectaba). Nueva fuente aguas arriba: la cámara Omron vía `VISION_MEASUREMENT_READ`.
- [2026-11-27] (collect_quality_measurements) Se pegan dos ejemplos reales completos de `MEASUREMENTS_CAPTURED` (automático `schema_version` 2.0.0 y manual 1.0.0) y los invariantes del contrato. Corrección: USL/LSL viajan en `data.specification` del propio evento.

## Flujo de trabajo
1. `npm run rama:comm collect_quality_measurements__calculate_control_charts` (crea/cambia a la rama `comm/collect_quality_measurements__calculate_control_charts`).
2. Implementa el cambio en ambas tools si aplica y actualiza esta bitácora.
3. PR de la rama a `feature/filter` cuando el contrato quede estable.

