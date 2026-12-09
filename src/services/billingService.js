// src/services/billingService.js
// -----------------------------------------------------------------------------
// Cobros y suscripciones con Stripe. Una suscripcion de Stripe puede cubrir varias
// tools; en la tabla `subscriptions` queda una fila por (organization_id, tool).
// -----------------------------------------------------------------------------
import Stripe from 'stripe';
import pool from '../db/index.js';

// Catalogo de productos (Stripe Sandbox). Clave = id corto de la tool.
export const TOOL_PRODUCTS = Object.freeze({
  cpa: 'prod_VleseqWX4ljqT3',
  tpp: 'prod_Vleu6OIQpR3l7e',
  gk: 'prod_VliYT4mjFHep3A',
  dba: 'prod_VliaR1tMIUuuW3',
  af: 'prod_VlibinwgIUl4Vj',
  ipq: 'prod_Vlibu4yphk8Fyh',
  mdr: 'prod_VlicQvJkMBS9x1',
  rap: 'prod_VlidFBbu3ZrZRE',
  ccc: 'prod_Vliei2BEaPKfa1',
  rdp: 'prod_VlifSDjkO3suJZ',
  mnc: 'prod_VligaobSrl6uSX',
  g8r: 'prod_VlihaB2Gk5nvvD',
  ccp: 'prod_VliiddfWctLHTd',
  mps: 'prod_VlijaD1pW7WAWW',
  rma: 'prod_Vlil5IorF3RsOp',
  cqm: 'prod_Vlil4OJc30jXXe'
});

export const CHECKOUT_SUCCESS_URL =
  process.env.CHECKOUT_SUCCESS_URL || 'https://orcalabs.mx/success?session_id={CHECKOUT_SESSION_ID}';
export const CHECKOUT_CANCEL_URL = process.env.CHECKOUT_CANCEL_URL || 'https://orcalabs.mx';

let stripeClient = null;
export function stripe () {
  if (!stripeClient) {
    if (!process.env.STRIPE_SECRET_KEY) {
      const err = new Error('STRIPE_SECRET_KEY no configurada');
      err.status = 500;
      throw err;
    }
    stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

// Precio por defecto activo de cada producto.
export async function resolvePrices (tools) {
  return Promise.all(tools.map(async (tool) => {
    const product = await stripe().products.retrieve(TOOL_PRODUCTS[tool], { expand: ['default_price'] });
    const price = product.default_price;
    if (!product.active || !price || typeof price === 'string' || !price.active) {
      const err = new Error(`El producto de "${tool}" no tiene un precio por defecto activo`);
      err.status = 409;
      throw err;
    }
    return price.id;
  }));
}

export async function createCheckoutSession ({ organizationId, tools, userId }) {
  const prices = await resolvePrices(tools);
  return stripe().checkout.sessions.create({
    mode: 'subscription',
    line_items: prices.map((price) => ({ price, quantity: 1 })),
    metadata: { organization_id: organizationId, tools: tools.join(',') },
    // Se copia a la suscripcion para poder reconciliar desde el dashboard de Stripe.
    subscription_data: { metadata: { organization_id: organizationId, tools: tools.join(',') } },
    client_reference_id: userId,
    success_url: CHECKOUT_SUCCESS_URL,
    cancel_url: CHECKOUT_CANCEL_URL
  });
}

// En API versions recientes (>= 2025-03-31) current_period_end vive en los items.
function periodEnd (subscription) {
  const ts = subscription.current_period_end ??
    subscription.items?.data?.reduce((max, item) => Math.max(max, item.current_period_end || 0), 0);
  return ts ? new Date(ts * 1000) : null;
}

function idOf (value) {
  return value && typeof value === 'object' ? value.id : value || null;
}

// Igual: invoice.subscription se movio a invoice.parent.subscription_details.
function invoiceSubscriptionId (invoice) {
  return idOf(invoice.subscription) ||
    idOf(invoice.parent?.subscription_details?.subscription) ||
    idOf(invoice.lines?.data?.find((l) => l.parent?.subscription_item_details?.subscription)
      ?.parent.subscription_item_details.subscription);
}

async function onCheckoutCompleted (session) {
  const organizationId = session.metadata?.organization_id;
  const tools = (session.metadata?.tools || '').split(',').map((t) => t.trim()).filter(Boolean);
  const subscriptionId = idOf(session.subscription);
  if (!organizationId || tools.length === 0 || !subscriptionId) {
    console.warn('[billing] checkout.session.completed sin metadata/suscripcion; se ignora', session.id);
    return;
  }
  const subscription = await stripe().subscriptions.retrieve(subscriptionId);
  const end = periodEnd(subscription);
  const customerId = idOf(session.customer) || idOf(subscription.customer);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const tool of tools) {
      await client.query(
        `INSERT INTO subscriptions
           (organization_id, tool_name, stripe_customer_id, stripe_subscription_id, status, current_period_end, updated_at)
         VALUES ($1, $2, $3, $4, 'active', $5, NOW())
         ON CONFLICT (organization_id, tool_name) DO UPDATE SET
           stripe_customer_id     = EXCLUDED.stripe_customer_id,
           stripe_subscription_id = EXCLUDED.stripe_subscription_id,
           status                 = 'active',
           current_period_end     = EXCLUDED.current_period_end,
           updated_at             = NOW()`,
        [organizationId, tool, customerId, subscriptionId, end]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function onInvoicePaid (invoice) {
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return;
  const subscription = await stripe().subscriptions.retrieve(subscriptionId);
  await pool.query(
    `UPDATE subscriptions
        SET status = 'active', current_period_end = $2, updated_at = NOW()
      WHERE stripe_subscription_id = $1`,
    [subscriptionId, periodEnd(subscription)]
  );
}

async function onSubscriptionDeleted (subscription) {
  await pool.query(
    `UPDATE subscriptions SET status = 'canceled', updated_at = NOW()
      WHERE stripe_subscription_id = $1`,
    [subscription.id]
  );
}

export async function handleStripeEvent (event) {
  switch (event.type) {
    case 'checkout.session.completed':
      return onCheckoutCompleted(event.data.object);
    case 'invoice.paid':
      return onInvoicePaid(event.data.object);
    case 'customer.subscription.deleted':
      return onSubscriptionDeleted(event.data.object);
    default:
      return undefined;
  }
}

export async function listSubscriptions (organizationId) {
  const { rows } = await pool.query(
    `SELECT organization_id, tool_name, status, current_period_end, updated_at
       FROM subscriptions WHERE organization_id = $1 ORDER BY tool_name`,
    [organizationId]
  );
  return rows;
}
