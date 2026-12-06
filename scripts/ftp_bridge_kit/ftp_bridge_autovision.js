// scripts/ftp_bridge_kit/ftp_bridge_autovision.js
//
// Version autocontenida de ftp_bridge.js: manda fotos Y mediciones de
// AutoVISION, sin depender del resto del repo — solo Node.js. Pensada para
// copiarse sola a una máquina nueva junto a su .bat de configuración.
//
// ANTES DE CORRER ESTO: configura las variables de abajo (ver README.md en
// esta misma carpeta, o copia run_ftp_bridge_autovision.example.bat con
// tus valores reales).
//
// Qué hace, en dos partes:
// 1) Igual que ftp_bridge.js: vigila una carpeta y manda cada foto nueva a
//    /frames (FRAME_CAPTURED real al bus).
// 2) Si AUTOVISION_ENABLED=true: por cada foto, se conecta por TCP al
//    controlador/cámara AutoVISION, dispara el trigger, lee la medición, y
//    la manda a /measurements — el servidor (Railway) la agrupa en lotes
//    (MEASUREMENT_BATCH) y la publica; este script no necesita saber nada
//    de ese agrupado.
//
// Mantenimiento: la lógica del protocolo TCP de abajo es una copia a
// propósito de src/services/measurement/autoVisionTcpMeasurementConnector.js
// — si el protocolo o el contrato cambian ahí, hay que replicarlo aquí
// también (este archivo existe para poder descargarse solo, sin el repo).
//
// Config obligatoria (fotos):
//   PRODUCT_CODE, OPERATION_ID, STATION_ID, LINE_ID, FRAMES_URL (opcional)
//
// Config para mediciones (solo si AUTOVISION_ENABLED=true — todas
// obligatorias, pídelas a quien configuró la cámara, no son inventables):
//   AUTOVISION_HOST, AUTOVISION_PORT (default 49211)
//   AUTOVISION_SITE_ID, AUTOVISION_CONTROLLER_ID
//   AUTOVISION_CHARACTERISTIC_ID, AUTOVISION_INSTRUMENT_ID, AUTOVISION_LOT_ID
//   AUTOVISION_JOB_ID, AUTOVISION_JOB_VERSION
//   AUTOVISION_CALIBRATION_ID, AUTOVISION_CALIBRATION_VERSION
//   AUTOVISION_SUCCESS_CODE (default 0), AUTOVISION_RESULT_CODES (JSON)
//   AUTOVISION_OUTPUT_MODE (measurement_line [recomendado] | AV1)
//   AUTOVISION_MEASUREMENT_UNIT (default mm), AUTOVISION_TIMEOUT_MS (default 5000)
//
// Uso: node ftp_bridge_autovision.js "C:\ruta\a\la\carpeta\de\FileZilla"
import fs from 'fs';
import path from 'path';
import net from 'net';
import { randomUUID } from 'crypto';

const WATCH_DIR = process.argv[2];
if (!WATCH_DIR) {
  console.error('Uso: node ftp_bridge_autovision.js "C:\\ruta\\a\\la\\carpeta\\de\\FileZilla"');
  process.exit(1);
}

const FRAMES_URL = process.env.FRAMES_URL || 'https://inspect-product-quality-production.up.railway.app/frames';
const MEASUREMENTS_URL = FRAMES_URL.replace(/\/frames$/, '/measurements');
const PRODUCT_CODE = process.env.PRODUCT_CODE || 'HEYCO-TEST';
const OPERATION_ID = process.env.OPERATION_ID || 'OP-1';
const STATION_ID = process.env.STATION_ID || 'FTP-TEST';
const LINE_ID = process.env.LINE_ID || 'LINE-1';
const PARAMS = new URLSearchParams({ productCode: PRODUCT_CODE, operationId: OPERATION_ID, stationId: STATION_ID, lineId: LINE_ID });

const AUTOVISION_ENABLED = process.env.AUTOVISION_ENABLED === 'true';

function requiredEnv (name) {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable de entorno ${name} (AUTOVISION_ENABLED=true requiere todas las de AutoVISION)`);
  return value;
}

function autoVisionConfig () {
  const mode = process.env.AUTOVISION_OUTPUT_MODE || 'measurement_line';
  if (mode !== 'measurement_line' && mode !== 'AV1') throw new Error('AUTOVISION_OUTPUT_MODE debe ser measurement_line o AV1');
  return {
    mode,
    host: requiredEnv('AUTOVISION_HOST'),
    port: Number(process.env.AUTOVISION_PORT || 49211),
    siteId: requiredEnv('AUTOVISION_SITE_ID'),
    controllerId: requiredEnv('AUTOVISION_CONTROLLER_ID'),
    characteristicId: requiredEnv('AUTOVISION_CHARACTERISTIC_ID'),
    instrumentId: requiredEnv('AUTOVISION_INSTRUMENT_ID'),
    // Separado de PRODUCT_CODE a propósito: PRODUCT_CODE también decide qué
    // template de visión se compara contra la foto (lado de /frames) — el
    // part_id que collect_quality_measurements necesita para amarrar con su
    // plan de inspección puede ser distinto.
    partId: process.env.AUTOVISION_PART_ID || PRODUCT_CODE,
    lotId: process.env.AUTOVISION_LOT_ID || 'BATCH-FTP-TEST',
    jobId: requiredEnv('AUTOVISION_JOB_ID'),
    jobVersion: Number(process.env.AUTOVISION_JOB_VERSION || 1),
    calibrationId: requiredEnv('AUTOVISION_CALIBRATION_ID'),
    calibrationVersion: Number(process.env.AUTOVISION_CALIBRATION_VERSION || 1),
    successCode: Number(process.env.AUTOVISION_SUCCESS_CODE || 0),
    resultCodes: JSON.parse(process.env.AUTOVISION_RESULT_CODES || '{"0":"OK"}'),
    measurementUnit: process.env.AUTOVISION_MEASUREMENT_UNIT || 'mm',
    triggerCommand: process.env.AUTOVISION_TRIGGER_COMMAND || (mode === 'measurement_line' ? 'T' : 'TRIGGER'),
    timeoutMs: Number(process.env.AUTOVISION_TIMEOUT_MS || 5000)
  };
}

// Conecta, manda el trigger, lee una línea de respuesta, cierra. Una
// conexión nueva por lectura — más simple y robusto que mantenerla viva
// entre fotos (ver autoVisionTcpMeasurementConnector.js para la versión
// con conexión persistente y reintentos, si algún día hace falta aquí).
function readLineFromAutoVision (config) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: config.host, port: config.port });
    let buffer = '';
    let settled = false;
    const timer = setTimeout(() => finish(new Error('Timeout esperando respuesta de AutoVISION')), config.timeoutMs);

    function finish (err, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err); else resolve(value);
    }

    socket.on('connect', () => {
      const terminator = config.mode === 'AV1' ? '\r\n' : '';
      socket.write(config.triggerCommand + terminator, 'utf8');
    });
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const idx = buffer.indexOf('\n');
      if (idx === -1) return;
      finish(null, buffer.slice(0, idx).replace(/\r$/, ''));
    });
    socket.on('error', (err) => finish(err));
    socket.on('close', () => finish(new Error('La cámara cerró la conexión antes de responder')));
  });
}

function parseAutoVisionLine (line, config) {
  if (config.mode === 'measurement_line') {
    const text = line.trim();
    if (text === '<error>') return { cycleId: `local-${randomUUID()}`, visionOk: false, resultCode: 1, value: null };
    const value = Number(text);
    if (!Number.isFinite(value)) throw new Error(`Respuesta inesperada de AutoVISION: "${line}"`);
    return { cycleId: `local-${randomUUID()}`, visionOk: true, resultCode: config.successCode, value };
  }
  // AV1|cycle_id|vision_ok|result_code|valor
  const fields = line.trim().split('|');
  if (fields.length !== 5 || fields[0] !== 'AV1') throw new Error(`Línea AV1 inválida: "${line}"`);
  const [, cycleId, okText, resultCodeText, valueText] = fields;
  const visionOk = okText === '1';
  return { cycleId, visionOk, resultCode: Number(resultCodeText), value: visionOk ? Number(valueText) : null };
}

// Misma forma {source, received_at, fields, diagnostics} que devuelve
// AutoVisionTcpMeasurementConnector#readMeasurement() — el servidor
// (measurementBatchService.js) la mapea al contrato real sin saber de
// dónde vino.
async function readAutoVisionMeasurement (config) {
  const line = await readLineFromAutoVision(config);
  const record = parseAutoVisionLine(line, config);
  const simpleMode = config.mode === 'measurement_line';
  return {
    source: { type: 'autovision_tcp', site_id: config.siteId, controller_id: config.controllerId },
    received_at: new Date().toISOString(),
    fields: {
      cycle_id: record.cycleId,
      part_id: config.partId,
      lot_id: config.lotId,
      characteristic_id: config.characteristicId,
      instrument_id: config.instrumentId,
      value: record.value,
      data_ready: true,
      vision: {
        status: record.visionOk ? 'ok' : 'failed',
        result_code: simpleMode
          ? (record.visionOk ? 'MEASUREMENT_OK' : 'MEASUREMENT_INVALID')
          : (config.resultCodes[record.resultCode] ?? `AUTOVISION_CODE_${record.resultCode}`),
        result_code_value: simpleMode ? (record.visionOk ? 0 : 1) : record.resultCode,
        job_id: config.jobId,
        job_version: config.jobVersion,
        calibration_id: config.calibrationId,
        calibration_version: config.calibrationVersion,
        image_reference: null
      }
    },
    diagnostics: {
      camera: {
        status: 'Good',
        protocol: 'autovision_tcp',
        output_contract: config.mode,
        ...(simpleMode ? {
          cycle_id_source: 'local_uuid',
          result_code_source: 'adapter',
          job_calibration_source: 'profile',
          raw_response: line,
          measurement_unit: config.measurementUnit
        } : {})
      }
    }
  };
}

async function sendMeasurement (frameId) {
  const config = autoVisionConfig();
  const reading = await readAutoVisionMeasurement(config);
  const res = await fetch(MEASUREMENTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reading)
  });
  const body = await res.json().catch(async () => ({ raw: await res.text() }));
  console.log(`[ftp_bridge_autovision] medición (frame ${frameId}) -> HTTP ${res.status}`, JSON.stringify(body, null, 2));
}

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff']);
const SENT_DIR = path.join(WATCH_DIR, '_sent');
fs.mkdirSync(SENT_DIR, { recursive: true });
const seen = new Set();

async function waitUntilStable (filePath, { intervalMs = 300, stableChecks = 2 } = {}) {
  let lastSize = -1;
  let stableCount = 0;
  while (stableCount < stableChecks) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    let size;
    try {
      size = fs.statSync(filePath).size;
    } catch {
      return false;
    }
    stableCount = size === lastSize && size > 0 ? stableCount + 1 : 0;
    lastSize = size;
  }
  return true;
}

async function sendFrame (filePath, frameId) {
  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.png' ? 'image/png' : ext === '.bmp' ? 'image/bmp' : (ext === '.tif' || ext === '.tiff') ? 'image/tiff' : 'image/jpeg';
  const params = new URLSearchParams(PARAMS);
  params.set('frameId', frameId);
  const res = await fetch(`${FRAMES_URL}?${params}`, { method: 'POST', headers: { 'Content-Type': contentType }, body: buffer });
  const body = await res.json().catch(async () => ({ raw: await res.text() }));
  console.log(`[ftp_bridge_autovision] ${path.basename(filePath)} -> HTTP ${res.status}`, JSON.stringify(body, null, 2));
}

async function handleNewFile (filePath) {
  if (seen.has(filePath)) return;
  seen.add(filePath);

  const stable = await waitUntilStable(filePath);
  if (!stable) {
    console.log(`[ftp_bridge_autovision] ${filePath} desapareció antes de estabilizarse, se ignora`);
    return;
  }
  const frameId = `FRAME-${randomUUID()}`;
  try {
    await sendFrame(filePath, frameId);
    fs.renameSync(filePath, path.join(SENT_DIR, path.basename(filePath)));
  } catch (err) {
    console.error(`[ftp_bridge_autovision] error mandando ${filePath}:`, err.message);
    return;
  }

  if (AUTOVISION_ENABLED) {
    try {
      await sendMeasurement(frameId);
    } catch (err) {
      console.error(`[ftp_bridge_autovision] error leyendo/mandando medición de ${frameId}:`, err.message);
    }
  }
}

console.log(`[ftp_bridge_autovision] vigilando ${WATCH_DIR}`);
console.log(`[ftp_bridge_autovision] mandando a ${FRAMES_URL}?${PARAMS}${AUTOVISION_ENABLED ? ' (+ mediciones AutoVISION)' : ' (mediciones desactivadas — AUTOVISION_ENABLED != true)'}`);

fs.watch(WATCH_DIR, (eventType, filename) => {
  if (!filename) return;
  const ext = path.extname(filename).toLowerCase();
  if (!IMAGE_EXT.has(ext)) return;
  handleNewFile(path.join(WATCH_DIR, filename));
});

for (const filename of fs.readdirSync(WATCH_DIR)) {
  const ext = path.extname(filename).toLowerCase();
  if (IMAGE_EXT.has(ext)) handleNewFile(path.join(WATCH_DIR, filename));
}
