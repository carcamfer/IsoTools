// src/auth/logto.js
// -----------------------------------------------------------------------------
// Logto (tenant pfwk8f) para los clientes de ORCA Labs.
//
// - Verificacion de access tokens Bearer (JWT firmados, JWKS del tenant).
// - Cliente M2M para la Management API (crear organizaciones, agregar miembros).
//
// Esto es independiente del SSO de la consola (src/auth/index.js, cookie OIDC):
// la consola sigue en el plano humano y /api/v1/events en el plano maquina.
// -----------------------------------------------------------------------------
import { createRemoteJWKSet, jwtVerify } from 'jose';

const ENDPOINT = (process.env.LOGTO_ENDPOINT || 'https://pfwk8f.logto.app').replace(/\/+$/, '');
const ISSUER = `${ENDPOINT}/oidc`;
const JWKS = createRemoteJWKSet(new URL(`${ISSUER}/jwks`));
// Audiencia opcional (indicador de recurso de la API Central en Logto). Si no se
// configura, no se valida `aud`: los tokens de organizacion traen
// `urn:logto:organization:<id>` y los de recurso traen el indicador del recurso.
const AUDIENCE = process.env.LOGTO_AUDIENCE?.trim() || undefined;
const MANAGEMENT_RESOURCE = `${ENDPOINT}/api`;

export class LogtoError extends Error {
  constructor (message, status = 502) {
    super(message);
    this.name = 'LogtoError';
    this.status = status;
  }
}

function bearer (req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

export async function verifyLogtoToken (token) {
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: ISSUER,
    ...(AUDIENCE ? { audience: AUDIENCE } : {})
  });
  return payload;
}

// Middleware: exige Bearer valido de Logto. Deja en `req.logto`:
//   { userId, organizationId, payload }
// Con `requireOrganization` (default) rechaza tokens sin `organization_id`: las
// rutas operativas filtran por organizacion y sin ella no hay nada que filtrar.
export function requireLogto ({ requireOrganization = true } = {}) {
  return async function logtoMiddleware (req, res, next) {
    const token = bearer(req);
    if (!token) return res.status(401).json({ error: 'missing_bearer_token' });
    let payload;
    try {
      payload = await verifyLogtoToken(token);
    } catch (err) {
      return res.status(401).json({ error: 'invalid_token', detail: err.code || err.message });
    }
    const organizationId = payload.organization_id || null;
    if (requireOrganization && !organizationId) {
      return res.status(403).json({ error: 'organization_required' });
    }
    req.logto = { userId: payload.sub, organizationId, payload };
    return next();
  };
}

// ---- Management API (M2M) ---------------------------------------------------
let cachedToken = null; // { value, expiresAt }

async function getManagementToken () {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value;
  const id = process.env.LOGTO_M2M_APP_ID;
  const secret = process.env.LOGTO_M2M_APP_SECRET;
  if (!id || !secret) throw new LogtoError('LOGTO_M2M_APP_ID / LOGTO_M2M_APP_SECRET no configurados', 500);

  const res = await fetch(`${ISSUER}/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      resource: MANAGEMENT_RESOURCE,
      scope: 'all'
    })
  });
  if (!res.ok) throw new LogtoError(`Logto token M2M fallo (${res.status}): ${await res.text()}`);
  const data = await res.json();
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
  return cachedToken.value;
}

async function management (method, path, body) {
  const token = await getManagementToken();
  const res = await fetch(`${ENDPOINT}/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) throw new LogtoError(`Logto ${method} ${path} fallo (${res.status}): ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function createOrganization (name) {
  return management('POST', '/organizations', { name });
}

export async function addUsersToOrganization (organizationId, userIds) {
  await management('POST', `/organizations/${encodeURIComponent(organizationId)}/users`, { userIds });
}

export async function userBelongsToOrganization (userId, organizationId) {
  const orgs = await management('GET', `/users/${encodeURIComponent(userId)}/organizations`);
  return Array.isArray(orgs) && orgs.some((o) => o.id === organizationId);
}

// Organizaciones de un usuario, con nombre: `[{ id, name }]`. La consola lo usa
// al iniciar sesion para que el selector muestre nombres y no ids opacos.
export async function listUserOrganizations (userId) {
  const orgs = await management('GET', `/users/${encodeURIComponent(userId)}/organizations`);
  return Array.isArray(orgs) ? orgs.map((o) => ({ id: o.id, name: o.name || o.id })) : [];
}

// Todas las organizaciones del tenant (filtro del equipo interno en la consola).
export async function listAllOrganizations ({ pageSize = 100 } = {}) {
  const orgs = await management('GET', `/organizations?page=1&page_size=${pageSize}`);
  return Array.isArray(orgs) ? orgs.map((o) => ({ id: o.id, name: o.name || o.id })) : [];
}

export function managementConfigured () {
  return Boolean(process.env.LOGTO_M2M_APP_ID && process.env.LOGTO_M2M_APP_SECRET);
}

export default {
  requireLogto,
  listUserOrganizations,
  listAllOrganizations,
  managementConfigured,
  verifyLogtoToken,
  createOrganization,
  addUsersToOrganization,
  userBelongsToOrganization,
  LogtoError
};
