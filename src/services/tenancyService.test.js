// Pruebas del alcance multi-tenant de la consola. Corren con el SSO ENCENDIDO
// (variables puestas antes de importar), porque en modo abierto todo es global.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.OIDC_ISSUER = 'https://tenant.example/oidc';
process.env.OIDC_CLIENT_ID = 'client';
process.env.OIDC_CLIENT_SECRET = 'secret';
process.env.OIDC_REDIRECT_URI = 'https://console.example/auth/callback';
process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.OIDC_SCOPES = '';
Reflect.deleteProperty(process.env, 'OIDC_ORGANIZATIONS_SCOPE');

const { resolveScope } = await import('./tenancyService.js');
const { resolveActiveOrganization, canSelectOrganization, authConfig } = await import('../auth/index.js');
const { signSession, verifySession } = await import('../auth/session-cookie.js');
const { extractOrganizationIds } = await import('../auth/auth-gateway.js');
const { resolveAuthConfig } = await import('../auth/oidc-config.js');
const { tenantWhere } = await import('./eventsService.js');
const { listToolViews } = await import('./deploymentService.js');
const { TOOL_PRODUCTS } = await import('./billingService.js');
const capabilities = (await import('../db/capabilities.js')).default;

const client = (extra = {}) => ({
  sub: 'u1',
  roles: ['quality.engineer'],
  organizations: [{ id: 'orgA', name: 'A' }, { id: 'orgB', name: 'B' }],
  activeOrganizationId: 'orgA',
  exp: 9e9,
  ...extra
});
const admin = (extra = {}) => ({ ...client(), roles: ['platform.admin'], activeOrganizationId: null, ...extra });
const codes = (map) => async (org) => map[org] || [];
const mustNotQuery = () => { throw new Error('no debe consultar suscripciones'); };

test('el scope de organizaciones se agrega aunque OIDC_SCOPES venga a mano', () => {
  assert.match(authConfig.scopes, /urn:logto:scope:organizations/);
  const cfg = resolveAuthConfig({ ...process.env, OIDC_SCOPES: 'openid roles' });
  assert.equal(cfg.scopes, 'openid roles urn:logto:scope:organizations');
  const off = resolveAuthConfig({ ...process.env, OIDC_ORGANIZATIONS_SCOPE: '' });
  assert.doesNotMatch(off.scopes, /organizations/);
});

test('la cookie conserva organizaciones y organizacion activa', () => {
  const secret = 'y'.repeat(40);
  const back = verifySession(signSession(client(), secret), secret, 0);
  assert.deepEqual(back.organizations, [{ id: 'orgA', name: 'A' }, { id: 'orgB', name: 'B' }]);
  assert.equal(back.activeOrganizationId, 'orgA');
  // Cookie emitida antes de este cambio: sin campos de organizacion.
  const old = verifySession(signSession({ sub: 's', roles: [], exp: 9e9 }, secret), secret, 0);
  assert.deepEqual(old.organizations, []);
  assert.equal(old.activeOrganizationId, null);
});

test('extrae los ids de organizacion del ID token', () => {
  assert.deepEqual(extractOrganizationIds({ organizations: ['a', 'b', 'a', 3] }), ['a', 'b']);
  assert.deepEqual(extractOrganizationIds({}), []);
});

test('cliente: la organizacion activa siempre es suya', () => {
  assert.equal(resolveActiveOrganization(client()), 'orgA');
  assert.equal(resolveActiveOrganization(client({ activeOrganizationId: 'ajena' })), 'orgA');
  assert.equal(resolveActiveOrganization(client({ activeOrganizationId: null })), 'orgA');
  assert.equal(resolveActiveOrganization(client({ organizations: [] })), null);
  assert.equal(canSelectOrganization(client(), 'orgB'), true);
  assert.equal(canSelectOrganization(client(), 'ajena'), false);
  assert.equal(canSelectOrganization(client(), null), false);
});

test('admin: global por defecto, puede elegir cualquier organizacion', () => {
  assert.equal(resolveActiveOrganization(admin()), null);
  assert.equal(canSelectOrganization(admin(), 'cualquiera'), true);
  assert.equal(canSelectOrganization(admin(), null), true);
});

test('cliente ve solo las tools pagadas de su organizacion', async () => {
  const scope = await resolveScope(client(), { queryCodes: codes({ orgA: ['cpa', 'gk'] }) });
  assert.equal(scope.global, false);
  assert.equal(scope.organizationId, 'orgA');
  assert.deepEqual([...scope.toolIds].sort(), ['compare_planned_vs_actual', 'generate_kpis']);
  assert.equal(scope.tenant.organizationId, 'orgA');
  assert.equal(scope.empty, false);
});

test('un auditor de cliente (seesAllTools) sigue acotado a su organizacion', async () => {
  const scope = await resolveScope(client({ roles: ['platform.auditor'] }), { queryCodes: codes({ orgA: ['ipq'] }) });
  assert.equal(scope.global, false);
  assert.deepEqual([...scope.toolIds], ['inspect_product_quality']);
});

test('cliente sin suscripciones o sin organizacion: vacio, nunca global', async () => {
  const none = await resolveScope(client(), { queryCodes: codes({}) });
  assert.equal(none.empty, true);
  assert.equal(none.global, false);
  assert.equal(none.toolIds.size, 0);

  const orphan = await resolveScope(client({ organizations: [], activeOrganizationId: null }), {
    queryCodes: mustNotQuery
  });
  assert.equal(orphan.empty, true);
  assert.equal(orphan.global, false);
});

test('admin global no consulta suscripciones; con organizacion se acota', async () => {
  const global = await resolveScope(admin(), { queryCodes: mustNotQuery });
  assert.equal(global.global, true);
  assert.equal(global.tenant, undefined);

  const filtered = await resolveScope(admin({ activeOrganizationId: 'orgZ' }), {
    queryCodes: codes({ orgZ: ['ipq'] })
  });
  assert.equal(filtered.global, false);
  assert.deepEqual([...filtered.toolIds], ['inspect_product_quality']);
});

test('el filtro SQL falla cerrado sin columna organization_id', () => {
  const values = [];
  const p = (v) => { values.push(v); return `$${values.length}`; };
  capabilities.hasOrganizationId = false;
  assert.deepEqual(tenantWhere({ organizationId: 'orgA', moduleIds: [] }, p), ['FALSE', 'module_id = ANY($1)']);
  capabilities.hasOrganizationId = true;
  assert.deepEqual(tenantWhere({ organizationId: 'orgA' }, p, 'e.'), ['e.organization_id = $2']);
  assert.deepEqual(tenantWhere({ organizationId: null }, p), ['FALSE']);
  assert.deepEqual(tenantWhere(undefined, p), []);
});

test('cada producto de Stripe corresponde a una tool registrada', () => {
  const byCode = new Set(listToolViews().map((v) => v.billingCode).filter(Boolean));
  const orphans = Object.keys(TOOL_PRODUCTS).filter((code) => !byCode.has(code));
  assert.deepEqual(orphans, [], `productos sin tool: ${orphans.join(', ')}`);
});
