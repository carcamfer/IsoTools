// scripts/asignarOrganizacionConector.js
// Le asigna su organizacion a los eventos que un conector publico ANTES de tener
// `organizationId` (quedaron con organization_id NULL y solo se ven en la vista
// global). Arrastra la cadena completa: todo lo que comparte correlation_id con un
// evento del conector, que son los eventos que dispararon las tools.
//
//   node scripts/asignarOrganizacionConector.js                 -> simula, no escribe
//   node scripts/asignarOrganizacionConector.js erp_microsip    -> solo ese conector
//   node scripts/asignarOrganizacionConector.js --aplicar       -> escribe
//
// Solo toca eventos con organization_id NULL: nunca le quita un evento a una
// organizacion para darselo a otra. Se puede correr varias veces.
import 'dotenv/config';
import { connectorOrganization, loadConnectors } from '../src/connectors/registry.js';
import pool from '../src/db/index.js';

const args = process.argv.slice(2);
const apply = args.includes('--aplicar');
const only = args.find(a => !a.startsWith('--'));

const connectors = loadConnectors().filter(c => (only ? c.id === only : true));
if (!connectors.length) {
  console.error(only ? `no existe el conector "${only}"` : 'no hay conectores declarados');
  process.exit(1);
}

// Correlaciones raiz: eventos del conector todavia sin organizacion. Se filtra por
// asset_id ademas de module_id porque varios conectores pueden compartir modulo.
const SELECT_CHAINS = `
  SELECT DISTINCT correlation_id
    FROM industrial_events
   WHERE module_id = $1
     AND asset_id = $2
     AND organization_id IS NULL`;

const COUNT = `
  SELECT COUNT(*)::int AS n
    FROM industrial_events
   WHERE correlation_id = ANY($1)
     AND organization_id IS NULL`;

const UPDATE = `
  UPDATE industrial_events
     SET organization_id = $2::text,
         metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('organization_id', $2::text)
   WHERE correlation_id = ANY($1)
     AND organization_id IS NULL`;

let exitCode = 0;
try {
  for (const connector of connectors) {
    const organizationId = connectorOrganization(connector);
    if (!organizationId) {
      console.log(`- ${connector.id}: sin organizationId, se omite`);
      continue;
    }
    const { rows } = await pool.query(SELECT_CHAINS, [connector.module.id, connector.asset.asset_id]);
    const chains = rows.map(r => r.correlation_id).filter(Boolean);
    if (!chains.length) {
      console.log(`- ${connector.id}: nada pendiente`);
      continue;
    }
    if (apply) {
      const { rowCount } = await pool.query(UPDATE, [chains, organizationId]);
      console.log(`- ${connector.id}: ${rowCount} evento(s) en ${chains.length} cadena(s) -> ${organizationId}`);
    } else {
      const { rows: [{ n }] } = await pool.query(COUNT, [chains]);
      console.log(`- ${connector.id}: ${n} evento(s) en ${chains.length} cadena(s) pasarian a ${organizationId}`);
    }
  }
  if (!apply) console.log('\nSimulacion. Para escribir: --aplicar');
} catch (err) {
  console.error('fallo:', err.message);
  exitCode = 1;
} finally {
  await pool.end();
}
process.exit(exitCode);
