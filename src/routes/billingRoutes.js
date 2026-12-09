// src/routes/billingRoutes.js
// -----------------------------------------------------------------------------
// Cobros para clientes de orcalabs.mx. Autenticacion: Bearer de Logto.
//
//   POST /billing/create-checkout-session  token sin organizacion (cliente nuevo)
//   GET  /billing/subscriptions            token de organizacion; filtra por ella
// -----------------------------------------------------------------------------
import { Router } from 'express';
import {
  requireLogto,
  createOrganization,
  addUsersToOrganization,
  userBelongsToOrganization
} from '../auth/logto.js';
import { TOOL_PRODUCTS, createCheckoutSession, listSubscriptions } from '../services/billingService.js';

const router = Router();

router.post('/create-checkout-session', requireLogto({ requireOrganization: false }), async (req, res, next) => {
  try {
    const { userId } = req.logto;
    const { tools, organization_id: bodyOrgId, organization_name: orgName } = req.body || {};

    if (!Array.isArray(tools) || tools.length === 0) {
      return res.status(400).json({ error: 'tools debe ser un arreglo no vacio' });
    }
    const unique = [...new Set(tools.map((t) => String(t).trim().toLowerCase()))];
    const unknown = unique.filter((t) => !TOOL_PRODUCTS[t]);
    if (unknown.length) return res.status(400).json({ error: 'tools desconocidas', unknown });

    let targetOrgId = typeof bodyOrgId === 'string' ? bodyOrgId.trim() : '';
    if (!targetOrgId) {
      const name = typeof orgName === 'string' ? orgName.trim() : '';
      if (!name) return res.status(400).json({ error: 'organization_name es obligatorio para una organizacion nueva' });
      const newOrg = await createOrganization(name);
      await addUsersToOrganization(newOrg.id, [userId]);
      targetOrgId = newOrg.id;
    } else if (!(await userBelongsToOrganization(userId, targetOrgId))) {
      // Evita que un usuario compre (y escriba filas de suscripcion) a nombre de
      // una organizacion ajena.
      return res.status(403).json({ error: 'not_a_member_of_organization' });
    }

    const session = await createCheckoutSession({ organizationId: targetOrgId, tools: unique, userId });
    return res.json({ url: session.url, organization_id: targetOrgId });
  } catch (err) {
    return next(err);
  }
});

router.get('/subscriptions', requireLogto(), async (req, res, next) => {
  try {
    const rows = await listSubscriptions(req.logto.organizationId);
    return res.json({ organization_id: req.logto.organizationId, subscriptions: rows });
  } catch (err) {
    return next(err);
  }
});

export default router;
