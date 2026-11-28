---
tipo: comunicacion
regla: rule-pkg-006
fuente: collect_quality_measurements
destino: calculate_cpk_ppk
evento: MEASUREMENTS_CAPTURED
protocolo: REST
rama: comm/collect_quality_measurements__calculate_cpk_ppk
programadores:
actualizado: 2026-11-27
tags: [comunicacion, MEASUREMENTS_CAPTURED]
---
# collect_quality_measurements → calculate_cpk_ppk

> Regla `rule-pkg-006` · evento `MEASUREMENTS_CAPTURED` · protocolo REST
> Rama de trabajo: `comm/collect_quality_measurements__calculate_cpk_ppk`

## Las dos tools
- **Fuente:** [[../tools/collect_quality_measurements]]
- **Destino:** [[../tools/calculate_cpk_ppk]]

## Contrato
- **Evento:** `MEASUREMENTS_CAPTURED`
- **Protocolo / topic:** REST `POST /api/quality/capability`
- **Condición de disparo:** `always` (antes `defectsFound >= 0`; ver bitácora 2026-11-27)
- **Descripción:** Mediciones capturadas alimentan el cálculo de capacidad de proceso (Cpk/Ppk)

## Forma del payload — contrato v1 oficial (snake_case)

> Oficializado el 2026-11-27. La referencia es el esquema de la tool fuente:
> `src/contracts/measurementsCapturedSchema.js` del repo `collect-quality-measurements`.
> El camelCase de `tools.json` (`withinSpec`, `passFailResult`, `defectsFound`) es la
> descripcion del catalogo, **no** el contrato: no lo uses para leer este evento.

Sobre IES estandar (`event_id`, `timestamp`, `module`, `asset`, `event`, `data`, `correlation_id`).
Campos de `data` confirmados por el equipo de `collect_quality_measurements`:

| Campo | Tipo | Nota |
|---|---|---|
| `part_id` | string | **obligatorio** |
| `lot_id` | string | **obligatorio** |
| `observations[]` | array | una por medicion evaluada |
| `observations[].within_spec` | boolean | resultado contra LSL/USL del plan vigente |
| `result.within_spec` | boolean | resultado de la muestra |
| `result.nonconforming_observations` | integer | observaciones fuera de especificacion |

**Grano:** 1 muestra × 1 caracteristica por evento. Las lecturas de vision llegan
con `sample_size: 1`, asi que cada evento trae una observacion.

**Lecturas fallidas** (`VISION_MEASUREMENT_READ` con `status: "failed"`) **no** generan
`MEASUREMENTS_CAPTURED`: la tool fuente las audita y no publica medicion.

> **Pendiente:** pegar aqui un ejemplo JSON real completo, tomado del esquema
> (dónde viajan la característica, el valor y la unidad, y con qué nombres).

**Cómo lo consume `calculate_cpk_ppk`:** por poll desde `/events/subscriptions/calculate_cpk_ppk`, acumulando observaciones por `characteristic_id`; los limites USL/LSL vienen del plan (`PRODUCT_SPEC_UPDATED`), no de este evento.

## Bitácora de la comunicación
<!-- Cada cambio en el contrato entre estas dos tools se anota aquí.
     Así el programador del otro lado ve qué cambió sin leer el código.
     Formato:  - [YYYY-MM-DD] (quién) qué cambió en el payload/condición y por qué -->
- [2026-06-28] (auto) nota inicial generada desde communication-rules.json.
- [2026-11-27] (plataforma) Se oficializa el contrato v1 de `MEASUREMENTS_CAPTURED` en snake_case (`part_id`, `lot_id`, `observations[].within_spec`, `result.within_spec`, `result.nonconforming_observations`), grano 1 muestra × 1 característica. `triggerCondition` de `rule-pkg-006` pasa de `defectsFound >= 0` a `always`: el payload v1 no trae `defectsFound`, así que la condición evaluaba `false` y la arista desaparecía de `/events/chain` (la entrega por suscripción no se afectaba). Nueva fuente aguas arriba: la cámara Omron vía `VISION_MEASUREMENT_READ`.

## Flujo de trabajo
1. `npm run rama:comm collect_quality_measurements__calculate_cpk_ppk` (crea/cambia a la rama `comm/collect_quality_measurements__calculate_cpk_ppk`).
2. Implementa el cambio en ambas tools si aplica y actualiza esta bitácora.
3. PR de la rama a `feature/filter` cuando el contrato quede estable.

