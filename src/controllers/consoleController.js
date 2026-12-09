// src/controllers/consoleController.js
// -----------------------------------------------------------------------------
// LA BFF DEL DASHBOARD (backend-for-frontend).
//
// Por que existe en vez de que el navegador llame a /api/v1/events directo: esa API
// se autentica con `x-api-key`, y una API key en el navegador es una API key
// filtrada — queda en el bundle, en el devtools y en cualquier extension. Aqui el
// navegador presenta su cookie de sesion, y el core lee la base EN PROCESO. Ni hay
// segundo salto ni hay credencial de maquina del lado del cliente.
//
// El otro trabajo de esta capa es dar forma: el SPA no deberia tener que unir
// tools.json con agents.json con el registro de despliegue con la salud. Recibe la
// vista ya armada.
// -----------------------------------------------------------------------------
import config from "../config.js";
import { describeSession } from "../auth/index.js";
import { listAgentGroups, listToolViews, getToolView } from "../services/deploymentService.js";
import { probeMap } from "../services/healthProbe.js";
import { buildEventCatalog, getEventStandard } from "../services/catalogService.js";
import { fetchEvents, fetchChain } from "../services/eventsService.js";
import { summarize, evidenceByTool, chainsInvolving } from "../services/consoleStatsService.js";
import { seesAllTools } from "../auth/role-mapping.js";
import { resolveScope, isVisible, describeScope } from "../services/tenancyService.js";
import pool from "../db/index.js";
import { listAllOrganizations, managementConfigured } from "../auth/logto.js";

// Middleware: resuelve el alcance (organizacion + tools pagadas) una vez por
// peticion y lo deja en `req.scope`. Todo lo de abajo lo aplica; nada lo calcula.
export async function attachScope (req, res, next) {
  try {
    req.scope = await resolveScope(req.session);
    return next();
  } catch (error) {
    // Sin poder leer suscripciones no hay respuesta segura para un cliente.
    console.error("[console] no se pudo resolver el alcance:", error.message);
    return res.status(503).json({ error: "scope_unavailable", message: "no se pudieron leer las suscripciones" });
  }
}

function visibleViews (scope) {
  return listToolViews().filter((view) => isVisible(scope, view.id));
}

// Decide si ESTE usuario puede entrar a una tool.
//
// Ojo con la distincion: `accessible` es visibilidad y entrada en el dashboard. NO
// es autoridad de dominio. Que alguien pueda abrir la tool de no conformidades no
// dice nada sobre si puede autorizar una disposicion UseAsIs: eso lo decide la
// politica de esa tool con los roles del token. El dashboard nunca concede
// autoridad, solo abre puertas.
function decorateAccess (view, session, authEnabled) {
  const roles = session?.roles || [];
  const accessible =
    !authEnabled ||
    view.requiredRoles.length === 0 ||
    seesAllTools(roles) ||
    view.requiredRoles.some((role) => roles.includes(role));
  return { ...view, accessible };
}

// Una sola llamada con todo lo que el shell necesita para pintarse: plataforma,
// sesion, barra lateral y salud. Evita la cascada de cuatro peticiones en el
// arranque, que es justo cuando la pantalla esta vacia.
export async function getBootstrap (req, res, next) {
  try {
    const session = describeSession(req);
    const authEnabled = session.mode === "sso";
    const health = await probeMap().catch(() => ({}));

    const scope = req.scope;

    // Un cliente solo ve las tools que su organizacion tiene pagadas: los grupos
    // sin ninguna se omiten. La vista global conserva la barra lateral completa.
    const groups = listAgentGroups()
      .map((group) => ({
        ...group,
        tools: group.tools
          .filter((view) => isVisible(scope, view.id))
          .map((view) => ({
            ...decorateAccess(view, req.session, authEnabled),
            health: health[view.id] || null,
          })),
      }))
      .filter((group) => scope.global || group.tools.length > 0);

    const tools = visibleViews(scope);
    return res.json({
      platform: {
        name: config.platform.name,
        domain: config.platform.domain,
        authMode: session.mode,
      },
      session,
      tenancy: describeScope(scope, req.session),
      agents: groups,
      counts: {
        tools: tools.length,
        federated: tools.filter((t) => t.kind === "federated").length,
        native: tools.filter((t) => t.kind === "native").length,
        planned: tools.filter((t) => t.kind === "planned").length,
      },
    });
  } catch (error) {
    return next(error);
  }
}

export async function getTools (req, res, next) {
  try {
    const session = describeSession(req);
    const authEnabled = session.mode === "sso";
    const health = await probeMap().catch(() => ({}));
    const { kind, category, q } = req.query;

    let tools = visibleViews(req.scope).map((view) => ({
      ...decorateAccess(view, req.session, authEnabled),
      health: health[view.id] || null,
    }));

    if (kind) tools = tools.filter((t) => t.kind === kind);
    if (category) tools = tools.filter((t) => t.category === category);
    if (q) {
      const needle = String(q).toLowerCase();
      tools = tools.filter(
        (t) =>
          t.id.includes(needle) ||
          (t.name || "").toLowerCase().includes(needle) ||
          (t.description || "").toLowerCase().includes(needle)
      );
    }

    return res.json({ count: tools.length, tools });
  } catch (error) {
    return next(error);
  }
}

// Ficha de una tool: contrato + despliegue + su actividad reciente. Es la pantalla
// que responde "esta tool esta viva y publicando lo que dice que publica?".
export async function getToolDetail (req, res, next) {
  try {
    const view = getToolView(req.params.toolId);
    // Una tool no contratada responde igual que una inexistente: no se confirma
    // ni se describe lo que el cliente no paga.
    if (!view || !isVisible(req.scope, view.id)) {
      return res.status(404).json({ error: `tool desconocida '${req.params.toolId}'` });
    }

    const session = describeSession(req);
    const health = await probeMap().catch(() => ({}));
    const { events } = await fetchEvents({ moduleId: view.id, limit: 25, tenant: req.scope.tenant })
      .catch(() => ({ events: [] }));

    return res.json({
      tool: {
        ...decorateAccess(view, req.session, session.mode === "sso"),
        health: health[view.id] || null,
      },
      recentEvents: events,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getHealth (req, res, next) {
  try {
    const all = await probeMap();
    const health = Object.fromEntries(
      Object.entries(all).filter(([toolId]) => isVisible(req.scope, toolId))
    );
    res.set("cache-control", "no-store");
    return res.json({ checkedAt: new Date().toISOString(), health });
  } catch (error) {
    return next(error);
  }
}

// Catalogo de eventos: quien produce y quien consume cada tipo. Ya se publica sin
// key en /api/v1/catalog; aqui se sirve tambien para que el SPA hable con un solo
// prefijo y un solo modo de autenticacion.
//
// Para un cliente se acota a los tipos que producen o consumen SUS tools, y los
// productores/consumidores se recortan a las suyas.
export function getCatalog (req, res, next) {
  try {
    const scope = req.scope;
    let events = buildEventCatalog();
    if (!scope.global) {
      const mine = (ids) => ids.filter((id) => scope.toolIds.has(id));
      events = events
        .map((entry) => ({ ...entry, producers: mine(entry.producers), consumers: mine(entry.consumers) }))
        .filter((entry) => entry.producers.length > 0 || entry.consumers.length > 0);
    }
    return res.json({
      standard: getEventStandard(),
      events,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getSummary (req, res, next) {
  try {
    return res.json(await summarize({ hours: req.query.hours, tenant: req.scope.tenant }));
  } catch (error) {
    return next(error);
  }
}

// Feed de actividad. Sin cursor y sin ventana devuelve los mas recientes, que es
// lo que quiere una pantalla; las tools siguen usando el keyset de /events.
export async function getRecentEvents (req, res, next) {
  try {
    const { module_id: moduleId, category, severity, limit } = req.query;
    const types = parseList(req.query.type);
    const { events } = await fetchEvents({
      moduleId,
      category,
      severity,
      types,
      limit: limit || 50,
      tenant: req.scope.tenant,
    });
    return res.json({ count: events.length, events });
  } catch (error) {
    return next(error);
  }
}

export async function getChain (req, res, next) {
  try {
    // La cadena se acota a la organizacion, no a las tools contratadas: es la
    // traza de SUS datos y debe verse completa.
    const tenant = req.scope.global ? undefined : { organizationId: req.scope.organizationId };
    const events = await fetchChain(req.params.correlationId, { tenant });
    return res.json({ correlation_id: req.params.correlationId, count: events.length, events });
  } catch (error) {
    return next(error);
  }
}

// REPORTE DE AUDITORIA ISO 9001.
//
// Vive aqui y no en una tool porque el dashboard es el unico punto que ve los
// eventos de TODAS las tools. Un auditor no pregunta "cuantos eventos hubo": pide
// evidencia de que cada clausula tiene registros, con fecha, y trazabilidad de las
// no conformidades. Una tool registrada que no publico nada en el periodo es un
// HALLAZGO, no una fila vacia, y por eso se reporta explicitamente.
export async function getAuditReport (req, res, next) {
  try {
    const { start, end } = req.query;
    const deployed = visibleViews(req.scope).filter((t) => t.kind !== "planned");
    const tenant = req.scope.tenant;

    const [evidence, ncChains] = await Promise.all([
      evidenceByTool({ start, end, tenant }),
      chainsInvolving({
        types: ["NC_CREATED", "NC_REQUIRES_8D", "DEFECT_FOUND", "OUT_OF_CONTROL_DETECTED"],
        start,
        end,
        limit: 25,
        tenant,
      }),
    ]);

    const byTool = new Map();
    for (const row of evidence) {
      if (!byTool.has(row.tool_id)) byTool.set(row.tool_id, []);
      byTool.get(row.tool_id).push(row);
    }

    const rows = deployed.map((tool) => {
      const records = byTool.get(tool.id) || [];
      const total = records.reduce((sum, r) => sum + r.records, 0);
      return {
        toolId: tool.id,
        name: tool.name,
        isoClause: tool.isoClause,
        kind: tool.kind,
        owner: tool.owner,
        declaredProduces: tool.produces,
        observedEventTypes: records.map((r) => r.event_type),
        records: total,
        lastRecordAt: records.reduce(
          (latest, r) => (!latest || r.last_at > latest ? r.last_at : latest),
          null
        ),
        // El veredicto es lo unico que un auditor lee de corrido.
        verdict: total > 0 ? "con evidencia" : "sin evidencia en el periodo",
      };
    });

    return res.json({
      generatedAt: new Date().toISOString(),
      organizationId: req.scope.organizationId,
      period: { start: start || null, end: end || null },
      standard: "ISO 9001:2015",
      coverage: {
        toolsDeployed: rows.length,
        toolsWithEvidence: rows.filter((r) => r.records > 0).length,
        findings: rows.filter((r) => r.records === 0).map((r) => r.toolId),
      },
      tools: rows,
      traceability: ncChains,
    });
  } catch (error) {
    return next(error);
  }
}

// Organizaciones que puede elegir quien llama en el selector de la consola.
//   cliente        -> las suyas (vienen en la sesion).
//   equipo interno -> todas: las de Logto (si hay M2M) unidas a las que tienen
//                     suscripciones, por si Logto no responde.
let allOrganizationsCache = { at: 0, value: null };
const ORGANIZATIONS_TTL_MS = 5 * 60 * 1000;

export async function getOrganizations (req, res, next) {
  try {
    if (!req.scope.crossOrganization) {
      return res.json({ organizations: req.session.organizations || [] });
    }
    if (!allOrganizationsCache.value || Date.now() - allOrganizationsCache.at > ORGANIZATIONS_TTL_MS) {
      const byId = new Map();
      if (managementConfigured()) {
        try {
          for (const org of await listAllOrganizations()) byId.set(org.id, org);
        } catch (error) {
          console.warn("[console] Logto no listo organizaciones:", error.message);
        }
      }
      const { rows } = await pool.query("SELECT DISTINCT organization_id FROM subscriptions ORDER BY 1");
      for (const { organization_id: id } of rows) {
        if (!byId.has(id)) byId.set(id, { id, name: id });
      }
      allOrganizationsCache = {
        at: Date.now(),
        value: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)),
      };
    }
    return res.json({ organizations: allOrganizationsCache.value });
  } catch (error) {
    return next(error);
  }
}

function parseList (value) {
  if (value == null) return [];
  const raw = Array.isArray(value) ? value : [value];
  return raw
    .flatMap((item) => String(item).split(","))
    .map((s) => s.trim())
    .filter(Boolean);
}
