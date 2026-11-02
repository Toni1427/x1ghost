import { syncKirvanoToClerk } from '../server/src/clerkService.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(200).json({ status: 'ok', service: 'X1 GHOST Multi-Gateway Webhook Serverless' });
  }

  try {
    const payload = req.body || {};
    console.log('[Multi-Gateway Webhook Received]:', JSON.stringify(payload, null, 2));

    const eventType = (payload.event || payload.type || payload.status || '').toLowerCase();
    const client = payload.client || payload.customer || payload.buyer || payload.data?.buyer || {};
    const email = client.email || payload.email || payload.customer_email || payload.data?.buyer?.email;
    const transactionId = payload.transaction_id || payload.id || payload.order_id || payload.orderId;

    let syncResult = null;

    // 1. APROVAÇÃO DE COMPRA (LIBERAR ACESSO NO CLERK) - Kiwify, Hotmart, Eduzz, Kirvano, etc.
    const isApproved =
      eventType === 'purchase_approved' ||
      eventType === 'compra_aprovada' ||
      eventType === 'sale_approved' ||
      eventType === 'pix_paid' ||
      eventType === 'order.approved' ||
      eventType === 'order_approved' ||
      eventType === 'approved' ||
      eventType === 'paid';

    // 2. REEMBOLSO / CHARGEBACK / CANCELAMENTO (BLOQUEAR ACESSO NO CLERK)
    const isRevoked =
      eventType === 'refund' ||
      eventType === 'reembolso' ||
      eventType === 'chargeback' ||
      eventType === 'subscription_canceled' ||
      eventType === 'cancelamento' ||
      eventType === 'dispute_opened' ||
      eventType === 'order.refunded' ||
      eventType === 'order.charged_back' ||
      eventType === 'refunded' ||
      eventType === 'canceled' ||
      eventType === 'cancelled';

    if (isApproved) {
      if (email) {
        console.log(`[Webhook] Liberando acesso no Clerk para: ${email}`);
        syncResult = await syncKirvanoToClerk(email, 'active', {
          event: eventType,
          plan: payload.product?.name || payload.plan?.name || payload.data?.product?.name || 'pro',
          transactionId,
        });
      }
    } else if (isRevoked) {
      if (email) {
        console.log(`[Webhook] Bloqueando acesso e revogando sessões no Clerk para: ${email}`);
        syncResult = await syncKirvanoToClerk(email, 'inactive', {
          event: eventType,
          transactionId,
        });
      }
    }

    return res.status(200).json({
      received: true,
      event: eventType,
      email: email || null,
      clerkSynced: !!syncResult,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Kirvano Webhook Handler Error]:', error);
    return res.status(500).json({ error: error.message });
  }
}
