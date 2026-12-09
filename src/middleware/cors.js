// src/middleware/cors.js
// -----------------------------------------------------------------------------
// CORS para el sitio de ORCA Labs (https://orcalabs.mx) y sus subdominios.
//
// Solo se refleja el origen si esta en la lista. No se envia
// Access-Control-Allow-Credentials: los clientes de orcalabs.mx se autentican con
// `Authorization: Bearer` (Logto), no con la cookie de la consola, asi que la
// cookie de sesion sigue siendo estrictamente first-party.
// -----------------------------------------------------------------------------
const ORIGIN_RE = /^https:\/\/([a-z0-9-]+\.)*orcalabs\.mx$/i;

export function isAllowedOrigin (origin) {
  return typeof origin === 'string' && ORIGIN_RE.test(origin);
}

export function corsOrcaLabs (req, res, next) {
  const origin = req.headers.origin;
  if (isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  res.vary('Origin');
  if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
    return res.sendStatus(204);
  }
  return next();
}

export default corsOrcaLabs;
