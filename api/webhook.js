import {
  verifyProviderWebhookSignature,
} from '../server/src/paymentWebhookSecurity.js';
import {
  saveSubscription,
  savePendingLink,
} from '../server/src/subscriptionStore.js';
import {
  syncKirvanoToClerk,
  resolveSellerIdByEmail,
} from '../server/src/clerkService.js';

/**
 * Webhook de pagamento multi-gateway do X1 Ghost.
 *
 * Trata Kiwify com regras específicas (sem seller_id/plan na URL):
 *   - O plano vem do produto/oferta da Kiwify (IDs mapeados por env var).
 *   - O vendedor é reconhecido pelo email da compra == email do login (Clerk).
 *   - Se o email não casar com nenhum seller_id cadastrado, grava como
 *     pendente de vínculo em public.subscription_pending_links.
 *   - Valida o token do webhook (x-kiwify-token == KIWIFY_WEBHOOK_SECRET) em
 *     toda chamada.
 *
 * Outros gateways (Kirvano, etc.) mantêm o comportamento anterior.
 *
 * Variáveis de ambiente necessárias (Kiwify):
 *   - KIWIFY_WEBHOOK_SECRET: token compartilhado configurado na Kiwify.
 *   - KIWIFY_PRODUCT_ESSENCIAL_ID: ID do produto Essencial (R$ 69,90) na Kiwify.
 *   - KIWIFY_PRODUCT_PROFISSIONAL_ID: ID do produto Profissional (R$ 99,90) na Kiwify.
 *
 * Cakto (gateway principal desde 2026-12-17, endpoint /api/cakto-webhook):
 *   - Payload { secret, event, data }; data.product.id, data.customer.email.
 *   - Assinatura HMAC v1= em X-Cakto-Signature + X-Cakto-Timestamp, ou
 *     campo secret no corpo (docs.cakto.com.br/conceitos/webhooks).
 *   - CAKTO_WEBHOOK_SECRET: secret gerado ao criar o webhook na Cakto.
 *   - CAKTO_PRODUCT_ESSENCIAL_ID / CAKTO_PRODUCT_PROFISSIONAL_ID: opcionais,
 *     sobrescrevem os IDs padrão dos produtos criados em 2026-12-17.
 *   - CLERK_SECRET_KEY: para resolver email → seller_id e sincronizar metadados.
 */

export const config = { api: { bodyParser: false } };

function isApprovedEvent(eventType) {
  return [
    'purchase_approved', 'compra_aprovada', 'sale_approved', 'pix_paid',
    'order.approved', 'order_approved', 'approved', 'paid',
    'transaction.approved', 'payment.approved', 'payment_confirmed',
    'checkout.session.async_payment_succeeded', 'payment_intent.succeeded',
    'charge.paid', 'subscription_renewed', 'subscription_resumed',
    'subscription_late_recovered',
  ].includes(eventType);
}

function isRevokedEvent(eventType) {
  return [
    'refund', 'reembolso', 'chargeback', 'subscription_canceled', 'cancelamento',
    'dispute_opened', 'order.refunded', 'order.charged_back', 'refunded',
    'canceled', 'cancelled', 'payment.failed', 'charge.failed',
    'purchase.failed', 'purchase_failed', 'refused', 'recusado',
    'expired', 'expired_order', 'subscription_paused',
  ].includes(eventType);
}

function extractEmail(payload) {
  const client = payload.client || payload.customer || payload.buyer || payload.data?.buyer || {};
  return (
    client.email ||
    payload.email ||
    payload.customer_email ||
    payload.data?.buyer?.email ||
    payload.data?.customer?.email ||
    payload.payer?.email ||
    ''
  );
}

function extractTransactionId(payload) {
  return (
    payload.transaction_id ||
    payload.id ||
    payload.order_id ||
    payload.orderId ||
    payload.data?.id ||
    payload.data?.transaction_id ||
    payload.data?.refId ||
    ''
  );
}

/**
 * Extrai o ID do produto/oferta da Kiwify no payload.
 */
function extractProductId(payload) {
  const data = Array.isArray(payload.data) ? payload.data[0] : payload.data;
  return String(
    payload.product?.id ||
    data?.product?.id ||
    payload.offer?.id ||
    data?.offer?.id ||
    payload.product_id ||
    data?.product_id ||
    ''
  );
}

// IDs dos produtos de assinatura criados na Cakto em 2026-12-17.
const CAKTO_PRODUCT_DEFAULTS = {
  essencial: '359ef7ea-1182-4fa7-a0a7-df0fa5f4063b',
  profissional: '1f5ae1de-a0cc-45a3-87f9-f72301525286',
};

/**
 * Mapeia o ID do produto Kiwify para o plano do X1 Ghost.
 * Retorna null quando não há mapeamento (produto não configurado).
 */
function mapProductToPlan(gateway, productId) {
  if (!productId) return null;
  const prefix = gateway === 'cakto' ? 'CAKTO' : 'KIWIFY';
  const defaults = gateway === 'cakto' ? CAKTO_PRODUCT_DEFAULTS : {};
  const essencialId = String(process.env[`${prefix}_PRODUCT_ESSENCIAL_ID`] || defaults.essencial || '').trim();
  const profissionalId = String(process.env[`${prefix}_PRODUCT_PROFISSIONAL_ID`] || defaults.profissional || '').trim();
  if (essencialId && productId === essencialId) return 'essencial';
  if (profissionalId && productId === profissionalId) return 'profissional';
  return null;
}

function periodEndInDays(days = 30) {
  const end = new Date();
  end.setDate(end.getDate() + days);
  return end.toISOString();
}

function priceCentsFor(plan) {
  return plan === 'profissional' ? 9990 : 6990;
}

/* ------------------------------------------------------------------ */
/* Kiwify — nova lógica (sem seller_id nem plan na URL)               */
/* ------------------------------------------------------------------ */

function isKiwifyRequest(req) {
  return String(req.headers?.['x-kiwify-token'] || '').length > 0;
}

function isCaktoRequest(req, payload) {
  if (String(req.url || '').includes('/api/cakto-webhook')) return true;
  if (req.headers?.['x-cakto-signature'] || req.headers?.['x-cakto-timestamp']) return true;
  // Envelope da Cakto: { secret, event, data } com produto/cliente em data.
  const data = Array.isArray(payload?.data) ? payload.data[0] : payload?.data;
  return Boolean(payload?.secret && payload?.event && data?.product);
}

async function handlePlanWebhook(req, res, gateway) {
  const label = gateway === 'cakto' ? 'Cakto' : 'Kiwify';
  const secretEnv = gateway === 'cakto' ? 'CAKTO_WEBHOOK_SECRET' : 'KIWIFY_WEBHOOK_SECRET';
  const secret = process.env[secretEnv] || '';
  if (!secret) {
    console.error(`[${label} Webhook] ${secretEnv} não configurado.`);
    return res.status(500).json({ success: false, error: 'Webhook não configurado no servidor.' });
  }

  const payload = req.body && typeof req.body === 'object' ? req.body : {};

  // Valida a origem do webhook em TODA chamada.
  const signatureCheck = verifyProviderWebhookSignature(req, payload, gateway, secret);
  if (!signatureCheck.ok) {
    console.warn(`[${label} Webhook] Assinatura inválida:`, signatureCheck.reason);
    return res.status(401).json({ success: false, error: signatureCheck.reason });
  }

  const eventType = String(payload.event || payload.type || payload.status || '').toLowerCase();
  const email = extractEmail(payload);
  const productId = extractProductId(payload);
  const plan = mapProductToPlan(gateway, productId);
  const transactionId = extractTransactionId(payload);

  console.log(
    `[${label} Webhook] Evento: ${eventType} | produto: ${productId || '-'} | plano: ${plan || '-'} | email: ${email || '-'}`
  );

  if (!plan) {
    // Produto de outro item da conta (ex.: ebook): confirma o recebimento
    // para o gateway não reenviar, sem mexer em nenhuma assinatura.
    return res.status(200).json({
      received: true,
      ignored: true,
      event: eventType,
      productId,
      timestamp: new Date().toISOString(),
    });
  }

  const isApproved = isApprovedEvent(eventType);
  const isRevoked = isRevokedEvent(eventType);
  const status = isApproved ? 'active' : isRevoked ? 'canceled' : null;
  const now = new Date().toISOString();

  if (!status) {
    // Evento informativo (pix_gerado, subscription_created, atraso etc.):
    // não ativa nem cancela; só confirma o recebimento.
    return res.status(200).json({
      received: true,
      ignored: true,
      event: eventType,
      plan,
      timestamp: now,
    });
  }

  // Reconhece o vendedor pelo email da compra == email do login (Clerk).
  const { sellerId, email: resolvedEmail, reason } = await resolveSellerIdByEmail(email);

  if (sellerId && status) {
    // 3️⃣ Aprovação → ativa (ou reativa) a assinatura do seller.
    // 4️⃣ Revogação → cancela a assinatura do seller.
    await saveSubscription({
      seller_id: sellerId,
      plan,
      status,
      price_cents: priceCentsFor(plan),
      current_period_start: now,
      current_period_end: isApproved ? periodEndInDays(30) : now,
      canceled_at: isRevoked ? now : null,
      updated_at: now,
    });

    if (resolvedEmail) {
      try {
        await syncKirvanoToClerk(resolvedEmail, isApproved ? 'active' : 'inactive', {
          event: eventType,
          plan,
          transactionId,
          gateway,
        });
      } catch (clerkErr) {
        console.warn(`[${label} Webhook] Falha ao sincronizar com Clerk:`, clerkErr.message);
      }
    }

    return res.status(200).json({
      received: true,
      event: eventType,
      plan,
      status,
      sellerId,
      email: resolvedEmail,
      transactionId,
      timestamp: now,
    });
  }

  // Email não casou com nenhum seller_id cadastrado → guarda como pendente de vínculo.
  await savePendingLink({ email, productId, plan, eventType, sellerId: null });

  return res.status(202).json({
    received: true,
    event: eventType,
    plan,
    status: 'pending_link',
    email,
    reason: reason || 'Email não vinculado a nenhum vendedor cadastrado. Aguarde o vínculo manual do dono.',
    timestamp: now,
  });
}

/* ------------------------------------------------------------------ */
/* Outros gateways — comportamento anterior (multi-gateway genérico) */
/* ------------------------------------------------------------------ */

async function ensureParsedBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return;
  if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
    req.rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body);
  } else if (typeof req.on === 'function') {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    req.rawBody = Buffer.concat(chunks);
  }
  try {
    req.body = req.rawBody?.length ? JSON.parse(req.rawBody.toString('utf8')) : {};
  } catch {
    req.body = {};
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader(
    'Access-Control-Allow-Methods',
    'GET,POST,OPTIONS,PATCH,DELETE,PUT'
  );
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-kiwify-token, x-cakto-signature, x-cakto-timestamp, x-webhook-secret'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Rotas dedicadas: Kiwify tem seu próprio endpoint (/api/kiwify-webhook)
  // reescrito aqui para não criar uma nova Serverless Function.
  if (req.method === 'GET') {
    return res.status(200).json({
      status: 'ok',
      service: 'X1 GHOST Webhook',
      note: 'Cakto: /api/cakto-webhook. Kiwify: /api/kiwify-webhook. Sem seller_id nem plan na query string: o plano vem do produto comprado e o vendedor é reconhecido pelo email da compra.',
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    await ensureParsedBody(req);

    // Detecção do gateway → lógica dedicada de planos (Cakto/Kiwify).
    if (isKiwifyRequest(req)) {
      return handlePlanWebhook(req, res, 'kiwify');
    }
    if (isCaktoRequest(req, req.body)) {
      return handlePlanWebhook(req, res, 'cakto');
    }

    const payload = req.body || {};
    console.log('[Multi-Gateway Webhook Received]:', JSON.stringify(payload, null, 2));

    const eventType = (payload.event || payload.type || payload.status || '').toLowerCase();
    const client = payload.client || payload.customer || payload.buyer || payload.data?.buyer || {};
    const email = client.email || payload.email || payload.customer_email || payload.data?.buyer?.email;
    const transactionId = payload.transaction_id || payload.id || payload.order_id || payload.orderId;

    let syncResult = null;

    // 1. APROVAÇÃO DE COMPRA (LIBERAR ACESSO NO CLERK) - qualquer gateway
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
    console.error('[Webhook Handler Error]:', error);
    return res.status(500).json({ error: error.message });
  }
}
