// src/routes/stripeWebhookRoutes.js
// -----------------------------------------------------------------------------
// POST /webhooks/stripe — publico (sin Logto). La autenticidad la da la firma
// `Stripe-Signature`, verificada sobre el cuerpo CRUDO: por eso este router se
// monta ANTES de express.json() en server.js.
// -----------------------------------------------------------------------------
import express, { Router } from 'express';
import { stripe, handleStripeEvent } from '../services/billingService.js';

const router = Router();

router.post('/stripe', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.status(500).json({ error: 'STRIPE_WEBHOOK_SECRET no configurado' });

  let event;
  try {
    event = stripe().webhooks.constructEvent(req.body, req.headers['stripe-signature'], secret);
  } catch (err) {
    return res.status(400).json({ error: `firma invalida: ${err.message}` });
  }

  try {
    await handleStripeEvent(event);
    return res.json({ received: true });
  } catch (err) {
    // 500 => Stripe reintenta el evento.
    console.error(`[billing] error procesando ${event.type} (${event.id}):`, err);
    return res.status(500).json({ error: 'processing_failed' });
  }
});

export default router;
