---
tipo: comunicacion
regla: rule-maint-004
fuente: analyze_failure_modes
destino: schedule_preventive_maintenance
evento: FMEA_CRITICAL_FOUND
protocolo: REST
rama: comm/analyze_failure_modes__schedule_preventive_maintenance
programadores:
actualizado: 2026-06-28
tags: [comunicacion, FMEA_CRITICAL_FOUND]
---
# analyze_failure_modes → schedule_preventive_maintenance

> Regla `rule-maint-004` · evento `FMEA_CRITICAL_FOUND` · protocolo REST
> Rama de trabajo: `comm/analyze_failure_modes__schedule_preventive_maintenance`

## Las dos tools
- **Fuente:** [[../tools/analyze_failure_modes]]
- **Destino:** [[../tools/schedule_preventive_maintenance]]

## Contrato
- **Evento:** `FMEA_CRITICAL_FOUND`
- **Protocolo / topic:** REST `POST /api/maintenance/pm/schedule`
- **Condición de disparo:** `criticalItems > 0`
- **Descripción:** Modos de falla críticos detectados activan revisión del plan de mantenimiento preventivo

## Forma del payload
Mismo payload que publica `analyze_failure_modes` para `manage_nonconformances` (es el mismo
evento `FMEA_CRITICAL_FOUND`, con dos destinos vía reglas distintas) — ver
[[analyze_failure_modes__manage_nonconformances]] para la forma completa y las notas de cada campo.
`schedule_preventive_maintenance` sigue `planned` (apagada), no se ha verificado en vivo contra ella.

```json
{
  "event": { "type": "FMEA_CRITICAL_FOUND", "category": "maintenance", "severity": "critical" },
  "data": {
    "asset_id": "MOTOR-014",
    "analysis_type": "both",
    "failure_modes": ["..."],
    "criticalItems": 1,
    "maintenance_strategy": "PM-condition-based",
    "rpn_threshold": 100
  },
  "metadata": { "organization_id": "<de la organización del evento de entrada>" }
}
```

## Bitácora de la comunicación
<!-- Cada cambio en el contrato entre estas dos tools se anota aquí.
     Así el programador del otro lado ve qué cambió sin leer el código.
     Formato:  - [YYYY-MM-DD] (quién) qué cambió en el payload/condición y por qué -->
- [2026-06-28] (auto) nota inicial generada desde communication-rules.json.
- [2026-12-11] (Rumbar) se llena la forma del payload (idéntica a la de `manage_nonconformances`, mismo evento) y se agrega `metadata.organization_id` como obligatorio (acuerdo de equipo del 2026-12-07, multi-empresa). `analyze_failure_modes` pone en cuarentena cualquier evento de entrada sin ese campo, así que nunca publica sin `organization_id`.

## Flujo de trabajo
1. `npm run rama:comm analyze_failure_modes__schedule_preventive_maintenance` (crea/cambia a la rama `comm/analyze_failure_modes__schedule_preventive_maintenance`).
2. Implementa el cambio en ambas tools si aplica y actualiza esta bitácora.
3. PR de la rama a `feature/filter` cuando el contrato quede estable.

