// src/services/tenancyService.js
// -----------------------------------------------------------------------------
// ALCANCE de una peticion de la consola: que organizacion y que tools puede ver
// quien llama. Es el UNICO lugar que decide eso; los controladores solo aplican el
// resultado.
//
//   equipo interno (platform.admin)  sin organizacion activa -> todo
//                                    con organizacion activa -> lo de esa org
//   cliente                          su organizacion activa, y SOLO las tools que
//                                    esa organizacion tiene pagadas y vigentes
//   cliente sin organizacion / sin suscripciones -> nada (catalogo vacio)
//
// La suscripcion se consulta en cada peticion (no se cachea en la cookie): un
// pago o una cancelacion surten efecto en el siguiente refresco del dashboard,
// no en el siguiente login.
// -----------------------------------------------------------------------------
import pool from "../db/index.js";
import { isCrossOrganization, resolveActiveOrganization } from "../auth/index.js";
import { listToolViews } from "./deploymentService.js";
import { connectorOrganization, loadConnectors } from "../connectors/registry.js";

export const PURCHASE_URL = process.env.PURCHASE_URL?.trim() || "https://orcalabs.mx";

// Codigos de tool (`tool_name`) con suscripcion activa y vigente.
export async function activeToolCodes (organizationId) {
  const { rows } = await pool.query(
    `SELECT DISTINCT tool_name
       FROM subscriptions
      WHERE organization_id = $1
        AND status = 'active'
        AND current_period_end > NOW()`,
    [organizationId]
  );
  return rows.map((r) => String(r.tool_name).toLowerCase());
}

// Modulos de los conectores (ERP/PLC) que son de `organizationId`. Sus eventos no
// son una tool que se pague: son los datos de la planta del cliente, asi que la
// organizacion duena los ve siempre y ninguna otra los ve nunca (el filtro por
// organization_id sigue aplicando encima).
export function ownedConnectorModules (organizationId, connectors = loadConnectors()) {
  if (!organizationId) return [];
  return [...new Set(
    connectors
      .filter((c) => connectorOrganization(c) === organizationId)
      .map((c) => c.module.id)
  )];
}

// Resuelve el alcance de `req.session`.
//
// Devuelve:
//   global          true = sin filtro de ningun tipo
//   organizationId  organizacion efectiva (null en global o cliente sin org)
//   toolIds         Set de ids de tool visibles (null = todas)
//   billingCodes    codigos contratados (null en global)
//   tenant          filtro listo para los servicios de eventos (undefined = sin filtro)
//   empty           true = no hay nada que mostrar (cliente sin org o sin pagos)
//
// Si la base no responde, LANZA: para un cliente no hay fallback seguro.
export async function resolveScope (session, { queryCodes = activeToolCodes, connectors } = {}) {
  const crossOrganization = isCrossOrganization(session);
  const organizationId = resolveActiveOrganization(session);

  if (crossOrganization && !organizationId) {
    return { global: true, crossOrganization, organizationId: null, toolIds: null, billingCodes: null, tenant: undefined, empty: false };
  }

  const billingCodes = organizationId ? await queryCodes(organizationId) : [];
  const codes = new Set(billingCodes);
  const toolIds = new Set(
    listToolViews()
      .filter((view) => view.billingCode && codes.has(view.billingCode.toLowerCase()))
      .map((view) => view.id)
  );

  return {
    global: false,
    crossOrganization,
    organizationId,
    toolIds,
    billingCodes: [...codes].sort(),
    tenant: {
      organizationId: organizationId || null,
      moduleIds: [...toolIds, ...ownedConnectorModules(organizationId, connectors)],
    },
    empty: !organizationId || toolIds.size === 0,
  };
}

export function isVisible (scope, toolId) {
  return scope.global || scope.toolIds.has(toolId);
}

// Bloque `tenancy` que viaja en el bootstrap: lo que el SPA necesita para pintar el
// selector de organizacion y el estado vacio con el boton de contratar.
export function describeScope (scope, session) {
  return {
    scope: scope.global ? "global" : "organization",
    crossOrganization: scope.crossOrganization,
    activeOrganizationId: scope.organizationId,
    organizations: session?.organizations || [],
    subscribedTools: scope.billingCodes,
    empty: scope.empty,
    purchaseUrl: PURCHASE_URL,
  };
}

export default { resolveScope, ownedConnectorModules, isVisible, describeScope, activeToolCodes, PURCHASE_URL };
