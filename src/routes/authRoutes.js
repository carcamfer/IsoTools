// src/routes/authRoutes.js
// -----------------------------------------------------------------------------
// El handshake OIDC del dashboard. Vive en /auth/* (no bajo /api/v1) porque son
// navegaciones del navegador, no llamadas de API: redirigen, ponen cookies y no
// devuelven JSON salvo /auth/me.
//
// `/auth/callback` debe coincidir EXACTO con la URI permitida en el IdP.
// -----------------------------------------------------------------------------
import { Router } from 'express';
import { authEnabled, gateway, describeSession, canSelectOrganization } from '../auth/index.js';

const router = Router();

// Quien soy. Siempre responde JSON, tambien con el SSO apagado, para que el SPA
// pueda distinguir "no hay sesion" de "no hay IdP configurado" sin adivinar.
router.get('/me', (req, res) => {
  res.set('cache-control', 'no-store');
  const payload = describeSession(req);
  return res.status(payload.authenticated || !authEnabled ? 200 : 401).json(payload);
});

// Con el SSO apagado el resto del handshake no existe: devolver 404 es mas honesto
// que fingir un login que no lleva a ningun lado.
router.use((req, res, next) => {
  if (!authEnabled) {
    return res.status(404).json({
      error: 'sso_disabled',
      message: 'OIDC_ISSUER no esta configurado; la plataforma corre en modo abierto'
    });
  }
  return next();
});

router.get('/login', (req, res) => gateway.handleRoute(req, res, 'login'));
router.get('/callback', (req, res) => gateway.handleRoute(req, res, 'callback'));
router.get('/logout', (req, res) => gateway.handleRoute(req, res, 'logout'));

// Cambia la organizacion activa de la sesion. Cuerpo: `{ "organizationId": "..." }`
// (`null` = vista global, solo equipo interno).
//
// CSRF: la cookie es SameSite=Lax (no viaja en un POST cross-site) y ademas se
// exige `application/json`, que un formulario HTML de otro sitio no puede enviar
// sin preflight.
const ORGANIZATION_ID = /^[A-Za-z0-9_-]{1,64}$/;

router.post('/switch-organization', (req, res) => {
  res.set('cache-control', 'no-store');
  if (!req.session) {
    return res.status(401).json({ error: 'authentication_required', login_url: '/auth/login' });
  }
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'json_required' });
  }

  const raw = req.body?.organizationId;
  const organizationId = raw === null || raw === '' ? null : raw;
  if (organizationId !== null && (typeof organizationId !== 'string' || !ORGANIZATION_ID.test(organizationId))) {
    return res.status(400).json({ error: 'invalid_organization_id' });
  }
  if (!canSelectOrganization(req.session, organizationId)) {
    return res.status(403).json({ error: 'not_a_member_of_organization' });
  }

  const next = gateway.setActiveOrganization(req, res, organizationId);
  if (!next) {
    return res.status(401).json({ error: 'authentication_required', login_url: '/auth/login' });
  }
  req.session = next;
  return res.json(describeSession(req));
});

export default router;
