// scripts/ftp_bridge_kit/ftp_bridge.js
//
// ANTES DE CORRER ESTO: configura las variables de entorno de abajo para tu
// máquina/estación (ver README.md en esta misma carpeta, o copia
// run_ftp_bridge.example.bat con tus valores reales). Nada de esto funciona
// "tal cual" fuera de la máquina donde se escribió originalmente.
//
// Vigila la carpeta local donde cae cada foto (FTP o guardado local de
// AutoVISION), y la manda al endpoint /frames de inspect_product_quality en
// Railway, que publica un FRAME_CAPTURED real al bus de la plataforma.
// Pensado para dejarse corriendo (Task Scheduler) — cada foto ya mandada se
// mueve a una subcarpeta _sent, para no reprocesar todo si el proceso se
// reinicia.
//
// Solo fotos — sin dependencias externas (ni siquiera del resto del repo).
// Si también necesitas mandar mediciones de AutoVISION, usa
// ftp_bridge_autovision.js (en esta misma carpeta) en vez de este.
//
// Uso: node ftp_bridge.js "C:\ruta\a\la\carpeta\de\FileZilla"
//
// Config opcional por variables de entorno:
//   FRAMES_URL       (default: https://inspect-product-quality-production.up.railway.app/frames)
//   PRODUCT_CODE, OPERATION_ID, STATION_ID, LINE_ID  (default: HEYCO-TEST/OP-1/FTP-TEST/LINE-1)
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

const WATCH_DIR = process.argv[2];
if (!WATCH_DIR) {
  console.error('Uso: node ftp_bridge.js "C:\\ruta\\a\\la\\carpeta\\de\\FileZilla"');
  process.exit(1);
}

const FRAMES_URL = process.env.FRAMES_URL || 'https://inspect-product-quality-production.up.railway.app/frames';
const PARAMS = new URLSearchParams({
  productCode: process.env.PRODUCT_CODE || 'HEYCO-TEST',
  operationId: process.env.OPERATION_ID || 'OP-1',
  stationId: process.env.STATION_ID || 'FTP-TEST',
  lineId: process.env.LINE_ID || 'LINE-1'
});

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff']);
const SENT_DIR = path.join(WATCH_DIR, '_sent');
fs.mkdirSync(SENT_DIR, { recursive: true });
const seen = new Set();

// Espera a que el tamaño del archivo deje de cambiar antes de leerlo — un
// upload FTP en curso dispara eventos de 'change' a medio escribir.
async function waitUntilStable (filePath, { intervalMs = 300, stableChecks = 2 } = {}) {
  let lastSize = -1;
  let stableCount = 0;
  while (stableCount < stableChecks) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    let size;
    try {
      size = fs.statSync(filePath).size;
    } catch {
      return false; // el archivo desapareció (ej. FileZilla lo movió) — se descarta
    }
    stableCount = size === lastSize && size > 0 ? stableCount + 1 : 0;
    lastSize = size;
  }
  return true;
}

async function sendFrame (filePath, frameId) {
  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.png'
    ? 'image/png'
    : ext === '.bmp'
      ? 'image/bmp'
      : ext === '.tif' || ext === '.tiff'
        ? 'image/tiff'
        : 'image/jpeg';

  const params = new URLSearchParams(PARAMS);
  params.set('frameId', frameId);
  const res = await fetch(`${FRAMES_URL}?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: buffer
  });
  const body = await res.json().catch(async () => ({ raw: await res.text() }));
  console.log(`[ftp_bridge] ${path.basename(filePath)} -> HTTP ${res.status}`, JSON.stringify(body, null, 2));
}

async function handleNewFile (filePath) {
  if (seen.has(filePath)) return;
  seen.add(filePath);

  const stable = await waitUntilStable(filePath);
  if (!stable) {
    console.log(`[ftp_bridge] ${filePath} desapareció antes de estabilizarse, se ignora`);
    return;
  }
  const frameId = `FRAME-${randomUUID()}`;
  try {
    await sendFrame(filePath, frameId);
    // Se mueve a _sent tras mandarla — así un reinicio (ej. Task Scheduler
    // reviviéndolo) no vuelve a mandar todo lo que ya se procesó antes.
    fs.renameSync(filePath, path.join(SENT_DIR, path.basename(filePath)));
  } catch (err) {
    console.error(`[ftp_bridge] error mandando ${filePath}:`, err.message);
  }
}

console.log(`[ftp_bridge] vigilando ${WATCH_DIR}`);
console.log(`[ftp_bridge] mandando a ${FRAMES_URL}?${PARAMS}`);

fs.watch(WATCH_DIR, (eventType, filename) => {
  if (!filename) return;
  const ext = path.extname(filename).toLowerCase();
  if (!IMAGE_EXT.has(ext)) return;
  handleNewFile(path.join(WATCH_DIR, filename));
});

// Procesa también lo que ya esté en la carpeta al arrancar.
for (const filename of fs.readdirSync(WATCH_DIR)) {
  const ext = path.extname(filename).toLowerCase();
  if (IMAGE_EXT.has(ext)) handleNewFile(path.join(WATCH_DIR, filename));
}
