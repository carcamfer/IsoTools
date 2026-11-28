// scripts/visionGatewayMock.js
// ─────────────────────────────────────────────────────────────────────────────
// MOCK DE LA API LOCAL DE LA CAMARA (gateway edge de vision, Omron)
//
// Simula la API que corre en la planta junto a la camara Omron y que el
// conector central `vision_omron` (src/data/connectors/vision-omron.json) sondea.
// Es la contraparte de `app.py` (ERP_MOCK=1) para mediciones de vision: sirve
// para desarrollar y demostrar la cadena completa sin hardware.
//
//   camara -> API local (ESTE mock) -> conector central -> VISION_MEASUREMENT_READ
//          -> /events/subscriptions/collect_quality_measurements
//
// Cero dependencias (solo node:http). Uso:
//   npm run vision:mock
//   VISION_API_KEY=demo-key VISION_MOCK_RATE_PER_MIN=120 npm run vision:mock
//
// CONTRATO QUE LA API REAL DE PLANTA DEBE CUMPLIR (el mock es la referencia):
//   GET /health                -> 200 siempre que el proceso viva (sin auth)
//   GET /ready                 -> 200 si puede leer su almacenamiento (sin auth)
//   GET /api/measurements?desde_id=N&limit=L   (X-API-Key si VISION_API_KEY)
//       -> array plano de lecturas con reading_id > N, orden ASCENDENTE por
//          reading_id, como maximo L (tope duro VISION_MAX_ROWS).
//
// Cada lectura (una caracteristica por renglon):
//   reading_id          entero monotonico de INGESTA (no de reloj). Obligatorio:
//                       es el cursor del conector y la clave de idempotencia.
//   device_id           camara que midio (OMRON_001).
//   characteristic_id   caracteristica del plan (la API traduce Measure1/2 -> id).
//   value               numero, o null si status = "failed".
//   unit                unidad del valor ("mm").
//   status              "ok" | "failed".
//   measured_at         ISO-8601 UTC del momento de la medicion.
//   part_id, lot_id     OBLIGATORIOS. La camara no los conoce: los adjunta la API
//                       desde la configuracion de estacion / orden de produccion.
//   instrument_type_id  OPCIONAL. Solo si el plan admite mas de un tipo de
//                       instrumento para la misma caracteristica.
//
// Las lecturas son DETERMINISTAS por reading_id: pedir dos veces el mismo id
// devuelve el mismo valor, igual que una base real. Eso es lo que permite probar
// la idempotencia del conector (cursor reiniciado -> duplicados, no eventos nuevos).
// ─────────────────────────────────────────────────────────────────────────────
import http from 'node:http';

function envInt (name, def) {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) ? n : def;
}

const PORT = envInt('VISION_GATEWAY_PORT', 5100);
const API_KEY = process.env.VISION_API_KEY || '';
const MAX_ROWS = Math.max(1, envInt('VISION_MAX_ROWS', 500));
const RATE_PER_MIN = Math.max(1, envInt('VISION_MOCK_RATE_PER_MIN', 60)); // lecturas por minuto
const BACKLOG = Math.max(0, envInt('VISION_MOCK_BACKLOG', 20)); // lecturas ya disponibles al arrancar
const FAIL_EVERY = Math.max(0, envInt('VISION_MOCK_FAIL_EVERY', 40)); // 1 de cada N con status "failed" (0 = nunca)
const INVALID_EVERY = Math.max(0, envInt('VISION_MOCK_INVALID_EVERY', 0)); // 1 de cada N sin part_id (prueba de cuarentena; 0 = nunca)
const DEVICE_ID = process.env.VISION_MOCK_DEVICE_ID || 'OMRON_001';
const PART_ID = process.env.VISION_MOCK_PART_ID || 'PART-001';
const LOT_ID = process.env.VISION_MOCK_LOT_ID || 'LOT-001';

// Dos caracteristicas por pieza, alternadas. Solo el diametro declara
// instrument_type_id, para que el consumidor pruebe ambos caminos (presente/ausente).
const CHARACTERISTICS = [
  { id: 'CHAR-DIAM-01', unit: 'mm', nominal: 10.0, sigma: 0.012, decimals: 3, instrumentTypeId: 'VISION_OMRON_FH' },
  { id: 'CHAR-LEN-01', unit: 'mm', nominal: 25.0, sigma: 0.03, decimals: 3, instrumentTypeId: null }
];

const INTERVAL_MS = 60000 / RATE_PER_MIN;
const STARTED_AT = Date.now();
const ANCHOR = STARTED_AT - BACKLOG * INTERVAL_MS; // measured_at del reading_id 1

// PRNG determinista por semilla (mulberry32): mismo id -> mismo valor.
function rand (seed) {
  let t = (seed + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Normal estandar (Box-Muller) a partir de dos uniformes deterministas.
function gaussian (id) {
  const u1 = Math.max(rand(id * 2), 1e-12);
  const u2 = rand(id * 2 + 1);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function availableCount () {
  return BACKLOG + Math.floor((Date.now() - STARTED_AT) / INTERVAL_MS);
}

function reading (id) {
  const ch = CHARACTERISTICS[(id - 1) % CHARACTERISTICS.length];
  const failed = FAIL_EVERY > 0 && id % FAIL_EVERY === 0;
  const value = failed ? null : Number((ch.nominal + gaussian(id) * ch.sigma).toFixed(ch.decimals));

  const row = {
    reading_id: id,
    device_id: DEVICE_ID,
    characteristic_id: ch.id,
    value,
    unit: ch.unit,
    status: failed ? 'failed' : 'ok',
    measured_at: new Date(ANCHOR + (id - 1) * INTERVAL_MS).toISOString(),
    part_id: PART_ID,
    lot_id: LOT_ID
  };
  if (ch.instrumentTypeId) row.instrument_type_id = ch.instrumentTypeId;
  if (INVALID_EVERY > 0 && id % INVALID_EVERY === 0) delete row.part_id; // lectura incompleta a proposito
  return row;
}

function send (res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function parseNonNegInt (value, def) {
  if (value == null || value === '') return def;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method !== 'GET') return send(res, 405, { error: 'method_not_allowed' });

  if (url.pathname === '/health') {
    return send(res, 200, { status: 'ok', service: 'vision-gateway', mode: 'mock', device_id: DEVICE_ID, time: new Date().toISOString() });
  }
  if (url.pathname === '/ready') {
    return send(res, 200, { status: 'ready', mode: 'mock' });
  }

  if (url.pathname === '/api/measurements') {
    if (API_KEY && req.headers['x-api-key'] !== API_KEY) {
      return send(res, 401, { error: 'unauthorized' });
    }
    const desdeId = parseNonNegInt(url.searchParams.get('desde_id'), 0);
    const limit = parseNonNegInt(url.searchParams.get('limit'), MAX_ROWS);
    if (Number.isNaN(desdeId) || Number.isNaN(limit)) {
      return send(res, 400, { error: 'desde_id y limit deben ser enteros no negativos' });
    }
    const top = availableCount();
    const take = Math.min(Math.max(limit, 1), MAX_ROWS);
    const rows = [];
    for (let id = desdeId + 1; id <= top && rows.length < take; id++) rows.push(reading(id));
    return send(res, 200, rows);
  }

  return send(res, 404, { error: 'not_found', path: url.pathname });
});

server.listen(PORT, () => {
  console.log(`[vision-mock] API de camara simulada en http://localhost:${PORT}`);
  console.log(`[vision-mock] ${RATE_PER_MIN} lecturas/min · backlog ${BACKLOG} · failed 1/${FAIL_EVERY || '∞'} · sin part_id 1/${INVALID_EVERY || '∞'} · auth ${API_KEY ? 'X-API-Key' : 'desactivada'}`);
});
