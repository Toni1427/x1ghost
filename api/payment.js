import { createHash, createHmac, randomBytes } from 'node:crypto';
import { authenticateSeller } from '../server/src/clerkAuth.js';
import { put } from '@vercel/blob';
import { getPublishedAttendanceAsync } from './public/chat.js';
import { computeOrderStats } from '../server/src/orderStats.js';
import { uploadToSupabaseStorage, getSupabaseStorageConfig } from '../server/src/supabaseStorage.js';
import {
  createOrderAsync,
  getOrderByIdAsync,
  getOrdersBySellerAsync,
  attachProofToOrderAsync,
  updateOrderEmailAsync,
  confirmOrderManualAsync,
  confirmOrderWebhookAsync,
  reprocessDeliveryAsync,
  cancelOrderAsync,
  refundOrderAsync,
  getAuditLogsForOrderAsync,
  releaseTrustDeliveryAsync,
  recordOrderEventAsync,
} from '../server/src/orderStore.js';
import { normalizeEmail, sendDeliveryEmailAsync } from '../server/src/emailService.js';
import { exposedDeliveryPayload } from '../server/src/privateDelivery.js';
import { getOrderStorageStatus, markWebhookEventProcessed } from '../server/src/orderRepository.js';
import {
  decryptWebhookSecret,
  detectWebhookProvider,
  verifyProviderWebhookSignature,
} from '../server/src/paymentWebhookSecurity.js';
import {
  loadPublication,
  updatePublicationData,
} from '../server/src/publicationStore.js';
import { verifyUserSubscription } from '../server/src/clerkService.js';
import {
  generatePixBrCode,
  parsePriceToCents,
  validateOfferForPayment,
} from '../server/src/paymentValidation.js';

export const config = { api: { bodyParser: false } };

const MAX_PROOF_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_PAYMENT_BODY_BYTES = 6 * 1024 * 1024;

async function sendAndLogDeliveryEmail(order, options={}) {
  const emailResult = await sendDeliveryEmailAsync(order, options);
  try {
    await recordOrderEventAsync({ orderId: order.id, action: emailResult.sent ? 'delivery_email_sent' : 'delivery_email_failed', actor: 'system', details: { provider: emailResult.provider || 'brevo', reason: emailResult.reason || null, messageId: emailResult.messageId || null, trust: options.trust === true } });
  } catch (err) { console.warn('[Email] Falha ao registrar evento:', err?.message); }
  console.log(JSON.stringify({ event: emailResult.sent ? 'x1_delivery_email_sent' : 'x1_delivery_email_failed', orderPublicId: order.publicId, reason: emailResult.reason || null, messageId: emailResult.messageId || null }));
  return emailResult;
}

const PROOF_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const EVENT_ALIASES = {
  approved: [
    'purchase_approved',
    'compra_aprovada',
    'sale_approved',
    'pix_paid',
    'pix_received',
    'paid',
    'approved',
    'aprovado',
    'confirmed',
    'payment_confirmed',
    'payment_approved',
    'payment.approved',
    'payment_successful',
    'success',
    'succeeded',
    'transaction_paid',
    'transaction.approved',
    'pagamento_aprovado',
    'order_approved',
    'order.paid',
    'order.completed',
    'payment.succeeded',
    'payment_intent.succeeded',
    'checkout.session.async_payment_succeeded',
    'charge.paid',
    'purchase.approved',
    'compra.aprovada',
  ],
  refunded: [
    'refund',
    'refunded',
    'purchase_refunded',
    'reembolso',
    'chargeback',
    'chargedback',
    'estorno',
    'order_refunded',
    'payment.refunded',
    'charge.refunded',
    'purchase.refunded',
  ],
  cancelled: [
    'cancelled',
    'canceled',
    'order_canceled',
    'order_cancelled',
    'payment.failed',
    'charge.failed',
    'checkout.session.async_payment_failed',
    'purchase_failed',
    'purchase.failed',
    'refused',
    'recusado',
    'expired',
    'expired_order',
  ],
};

function isProduction() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

function sanitizeSegment(value) {
  return String(value || 'unknown').replace(/[^A-Za-z0-9_-]/g, '');
}

function normalizeEventType(payload = {}) {
  const candidates = [
    payload.status,
    payload.payment_status,
    payload.order_status,
    payload.payment?.status,
    payload.order?.status,
    payload.transaction?.status,
    payload.purchase?.status,
    payload.sale?.status,
    payload.data?.status,
    payload.data?.payment?.status,
    payload.data?.order?.status,
    payload.data?.transaction?.status,
    payload.data?.purchase?.status,
    payload.data?.sale?.status,
    payload.data?.object?.status,
    payload.event,
    payload.type,
    payload.webhook_event_type,
    payload.event_type,
    payload.event_name,
    payload.eventName,
  ]
    .map((value) => String(value || '').trim().toLowerCase())
    .filter(Boolean);

  const eventType = candidates.find((candidate) => classifyEvent(candidate) !== 'unknown')
    || candidates[0]
    || '';
  if (
    eventType === 'checkout.session.completed' &&
    payload.data?.object?.payment_status === 'paid'
  ) {
    return 'payment.succeeded';
  }
  return eventType;
}

function classifyEvent(eventType) {
  if (EVENT_ALIASES.approved.includes(eventType)) return 'approved';
  if (EVENT_ALIASES.refunded.includes(eventType)) return 'refunded';
  if (EVENT_ALIASES.cancelled.includes(eventType)) return 'cancelled';
  return 'unknown';
}

function parseGatewayAmount(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) && value >= 1000 ? value : Math.round(value * 100);
  }

  const text = String(value ?? '').replace(/[^\d,.-]/g, '');
  if (!text) return 0;

  const normalized = text.includes(',')
    ? text.replace(/\./g, '').replace(',', '.')
    : text;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;

  return Number.isInteger(parsed) && parsed >= 1000 ? parsed : Math.round(parsed * 100);
}

function parseCaktoAmount(value) {
  const amount = typeof value === 'number' ? value : Number(String(value || '').trim());
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : 0;
}

function normalizeProviderPayload(payload, gateway) {
  if (gateway !== 'cakto' || !Array.isArray(payload.data)) return payload;

  const data = payload.data.find((item) => item?.offer_type === 'main');
  return data && typeof data === 'object' ? { ...payload, data } : { ...payload, data: null };
}

function detectGateway(payload = {}, headers = {}) {
  const detected = detectWebhookProvider({ headers, query: {} }, payload);
  if (detected !== 'generic') return detected;

  const declared = String(payload.gateway || payload.provider || payload.platform || '').toLowerCase();
  if (declared) {
    if (declared.includes('kiwify')) return 'kiwify';
    if (declared.includes('kirvano')) return 'kirvano';
    if (declared.includes('hotmart')) return 'hotmart';
    if (declared.includes('stripe')) return 'stripe';
    return declared;
  }

  const serialized = JSON.stringify(payload).toLowerCase();
  if (serialized.includes('kiwify')) return 'kiwify';
  if (serialized.includes('kirvano')) return 'kirvano';
  if (serialized.includes('hotmart')) return 'hotmart';
  if (serialized.includes('stripe')) return 'stripe';
  return 'generic';
}

function getWebhookSecrets(gateway) {
  const names = [
    `${String(gateway || 'generic').toUpperCase()}_WEBHOOK_SECRET`,
    'PAYMENT_WEBHOOK_SECRET',
  ];
  if (gateway === 'hotmart') names.push('HOTMART_HOTTOK');
  if (gateway === 'stripe') names.push('STRIPE_WEBHOOK_SECRET', 'STRIPE_WEBHOOK_SIGNING_SECRET');

  const secrets = names
    .map((name) => process.env[name])
    .filter((value) => value && String(value).trim())
    .map((value) => String(value).trim());

  return Array.from(new Set(secrets));
}

function verifyWebhookSignature(req, gateway, configuredSecret = '') {
  const secret = configuredSecret || getWebhookSecrets(gateway)[0] || '';
  return verifyProviderWebhookSignature(req, req.body || {}, gateway, secret);
}

export async function fetchMercadoPagoPayment(paymentId, accessToken) {
  const safePaymentId = String(paymentId || '');
  if (!/^\d{1,32}$/.test(safePaymentId)) {
    const error = new Error('Notificação Mercado Pago sem ID de pagamento válido.');
    error.statusCode = 400;
    throw error;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      `https://api.mercadopago.com/v1/payments/${encodeURIComponent(safePaymentId)}`,
      {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      const error = new Error(
        response.status === 401 || response.status === 403
          ? 'Access Token do Mercado Pago inválido ou sem permissão para consultar pagamentos.'
          : `Mercado Pago recusou a consulta do pagamento (HTTP ${response.status}).`
      );
      error.statusCode = 502;
      throw error;
    }

    const payment = await response.json();
    if (
      !payment ||
      typeof payment !== 'object' ||
      String(payment.id) !== safePaymentId ||
      !payment.status ||
      !Number.isFinite(Number(payment.transaction_amount)) ||
      !payment.currency_id
    ) {
      const error = new Error('Resposta inválida da API do Mercado Pago.');
      error.statusCode = 502;
      throw error;
    }
    return payment;
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('Tempo esgotado ao consultar o pagamento no Mercado Pago.');
      timeoutError.statusCode = 502;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function findOrderReference(payload = {}) {
  const candidates = [
    payload.orderRef,
    payload.order_ref,
    payload.orderId,
    payload.order_id,
    payload.client_reference_id,
    payload.external_reference,
    payload.externalReference,
    payload.metadata?.order_id,
    payload.metadata?.orderId,
    payload.metadata?.external_reference,
    payload.payment?.metadata?.order_id,
    payload.payment?.metadata?.orderId,
    payload.transaction?.order_id,
    payload.transaction?.orderId,
    payload.transaction?.external_reference,
    payload.order?.order_id,
    payload.order?.external_reference,
    payload.data?.order_id,
    payload.data?.orderId,
    payload.data?.external_reference,
    payload.data?.payment?.order_id,
    payload.data?.payment?.external_reference,
    payload.data?.transaction?.order_id,
    payload.data?.transaction?.external_reference,
    payload.data?.order?.order_id,
    payload.data?.order?.external_reference,
    payload.data?.object?.external_reference,
    payload.data?.object?.client_reference_id,
    payload.data?.object?.metadata?.order_id,
    payload.data?.object?.metadata?.orderId,
    payload.data?.object?.metadata?.external_reference,
    payload.data?.purchase?.order_id,
    payload.data?.purchase?.external_reference,
    payload.data?.callback,
    payload.purchase?.order_id,
    payload.purchase?.external_reference,
    payload.sale?.order_id,
    payload.sale?.reference,
    payload.reference,
    payload.order?.reference,
    payload.purchase?.reference,
    payload.pedido,
    payload.pedido_id,
  ];

  const found = candidates.find((value) => value && String(value).trim());
  return found ? String(found).trim() : null;
}

function deriveWebhookEventId(payload, orderRef, scope = '') {
  const explicit = [
    payload.event_id,
    payload.eventId,
    payload.transaction_id,
    payload.transactionId,
    payload.purchase_id,
    payload.id,
    payload.data?.id,
    payload.payment?.id,
  ].find((value) => value && String(value).trim());

  if (explicit) {
    const eventType = sanitizeSegment(normalizeEventType(payload) || 'event');
    return `evt_${sanitizeSegment(scope)}_${sanitizeSegment(explicit)}_${eventType}`;
  }

  // Sem id explícito: hash determinístico do corpo. Retentativas do gateway
  // com o mesmo payload caem na mesma chave de idempotência.
  const hash = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 32);
  return `evt_${sanitizeSegment(scope)}_${sanitizeSegment(orderRef || 'unknown')}_${hash}`;
}

async function storeProofBase64({ orderId, base64, mimeType }) {
  const cleanMime = String(mimeType || 'image/jpeg').toLowerCase();
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  const supabaseCfg = getSupabaseStorageConfig();
  const buffer = Buffer.from(base64, 'base64');

  // 1. Supabase Storage (prioridade em produção)
  if (supabaseCfg.hasSupabase) {
    try {
      const path = `proofs/${sanitizeSegment(orderId)}/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}.${PROOF_EXTENSIONS[cleanMime] || 'bin'}`;
      const uploaded = await uploadToSupabaseStorage({
        bucket: 'proofs',
        path,
        buffer,
        contentType: cleanMime,
      });
      if (uploaded.ok) {
        console.log(`[Proof Upload] Sucesso (Supabase Storage): ${uploaded.publicUrl}`);
        return uploaded.publicUrl;
      }
      console.warn(`[Proof Upload] Supabase Storage falhou: ${uploaded.error}. Tentando Vercel Blob...`);
    } catch (err) {
      console.warn('[Proof Upload] Supabase Storage exceção:', err?.message);
    }
  }

  if (!token) {
    if (isProduction()) {
      const err = new Error(
        'Armazenamento de comprovantes não configurado. Defina BLOB_READ_WRITE_TOKEN na Vercel para receber comprovantes de forma durável.'
      );
      err.statusCode = 503;
      throw err;
    }
    // Desenvolvimento: mantém o data URL completo em memória. Nunca é usado em
    // produção porque sem Blob a requisição falha acima.
    return `data:${cleanMime};base64,${base64}`;
  }

  const extension = PROOF_EXTENSIONS[cleanMime] || 'bin';
  const path = `proofs/${sanitizeSegment(orderId)}/${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}.${extension}`;

  const blob = await put(path, Buffer.from(base64, 'base64'), {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: cleanMime,
    token,
  });

  return blob.url;
}

function getSellerId(req) {
  const value = req.headers?.['x-user-id'] || req.body?.userId || req.query?.userId;
  return typeof value === 'string' ? value.trim() : '';
}

async function loadSellerPublication(req, slug) {
  const claimedId = getSellerId(req);
  if (!claimedId) {
    const error = new Error('Autenticação necessária.');
    error.statusCode = 401;
    throw error;
  }
  const auth = await authenticateSeller(req, claimedId);
  if (!auth.ok) {
    const error = new Error(auth.error);
    error.statusCode = auth.status;
    throw error;
  }
  const sellerId = auth.userId;

  const subscription = await verifyUserSubscription(sellerId);
  if (!subscription.active) {
    const error = new Error('Assinatura inativa.');
    error.statusCode = 403;
    throw error;
  }

  const { publication } = await loadPublication(slug);
  if (!publication) {
    const error = new Error('Atendimento não encontrado.');
    error.statusCode = 404;
    throw error;
  }
  if (publication.seller_id !== sellerId) {
    const error = new Error('Este atendimento pertence a outro vendedor.');
    error.statusCode = 403;
    throw error;
  }
  return { sellerId, publication };
}

function publicWebhookSetup(req, publication) {
  const integrated = publication.payment_config?.integratedProvider || {};
  const mercadoPagoAccessTokenConfigured = Boolean(integrated.mercadoPagoAccessTokenEncrypted);
  const credentialsConfigured =
    Boolean(integrated.webhookSecretEncrypted) &&
    (integrated.provider !== 'mercadopago' || mercadoPagoAccessTokenConfigured);
  const host = req.headers?.['x-forwarded-host'] || req.headers?.host;
  const protocol =
    req.headers?.['x-forwarded-proto'] || (String(host || '').startsWith('localhost') ? 'http' : 'https');
  const callbackUrl = host
    ? `${protocol}://${host}/api/payment/webhook?slug=${encodeURIComponent(publication.slug)}&provider=${encodeURIComponent(integrated.provider || 'generic')}${integrated.webhookId ? `&webhookId=${encodeURIComponent(integrated.webhookId)}` : ''}`
    : `/api/payment/webhook?slug=${encodeURIComponent(publication.slug)}&provider=${encodeURIComponent(integrated.provider || 'generic')}${integrated.webhookId ? `&webhookId=${encodeURIComponent(integrated.webhookId)}` : ''}`;
  const serverTestPassedAt = integrated.serverTestPassedAt || null;
  const providerTestPassedAt = integrated.providerTestPassedAt || null;
  const active =
    Boolean(integrated.enabled) &&
    credentialsConfigured &&
    Boolean(serverTestPassedAt) &&
    Boolean(providerTestPassedAt);

  return {
    enabled: Boolean(integrated.enabled),
    provider: integrated.provider || 'generic',
    configured: credentialsConfigured,
    mercadoPagoAccessTokenConfigured,
    webhookUrl: callbackUrl,
    providerTestReference: integrated.providerTestReference || null,
    serverTestPassedAt,
    providerTestPassedAt,
    deliveryAutomaticActive: active,
  };
}

function updateIntegratedProvider(publication, patch) {
  const paymentConfig = publication.payment_config || {};
  const integratedProvider = paymentConfig.integratedProvider || {};
  const next = { ...integratedProvider, ...patch };
  const credentialsConfigured =
    Boolean(next.webhookSecretEncrypted) &&
    (next.provider !== 'mercadopago' || Boolean(next.mercadoPagoAccessTokenEncrypted));
  next.status =
    next.enabled && credentialsConfigured && next.serverTestPassedAt && next.providerTestPassedAt
      ? 'production'
      : credentialsConfigured
        ? 'pending_credentials'
        : 'not_configured';

  return {
    ...publication,
    payment_config: {
      ...paymentConfig,
      integratedProvider: next,
    },
  };
}

async function ensureRawRequestBody(req) {
  if (req.rawBody) return;
  if (req.body !== undefined) {
    req.rawBody = Buffer.from(JSON.stringify(req.body ?? {}));
    return;
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > MAX_PAYMENT_BODY_BYTES) {
      const error = new Error('Corpo da requisição excede o limite permitido.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buffer);
  }

  req.rawBody = Buffer.concat(chunks);
  if (!req.rawBody.length) {
    req.body = {};
    return;
  }

  try {
    req.body = JSON.parse(req.rawBody.toString('utf8'));
  } catch {
    const error = new Error('JSON inválido.');
    error.statusCode = 400;
    throw error;
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type,Accept,x-user-id,Authorization,x-signature,x-webhook-secret'
  );

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      await ensureRawRequestBody(req);
    } catch (err) {
      return res.status(err.statusCode || 400).json({ success: false, error: err.message });
    }
  }

  // Extrai ação da query string ou do caminho da URL
  let action = req.query.action;
  if (!action && req.url) {
    const urlParts = req.url.split('?')[0].split('/');
    action = urlParts[urlParts.length - 1];
  }
  action = (action || '').toLowerCase();

  // 1. CRIAR PEDIDO (POST /api/payment/order)
  if (action === 'order') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const { slug, buyerSessionId, method = 'external_link', buyerEmail } = req.body || {};
      if (!slug || typeof slug !== 'string') {
        return res.status(400).json({ error: 'Slug do atendimento é obrigatório.' });
      }
      if (!buyerSessionId || typeof buyerSessionId !== 'string') {
        return res.status(400).json({ error: 'buyerSessionId é obrigatório.' });
      }

      // E-mail do comprador (opcional na criação; usado para envio do produto).
      const normalizedEmail = normalizeEmail(buyerEmail);
      if (buyerEmail && typeof buyerEmail === 'string' && !normalizedEmail) {
        return res.status(400).json({ success: false, error: 'E-mail inválido. Confira o endereço digitado.' });
      }

      const attendance = await getPublishedAttendanceAsync(slug);
      if (!attendance) {
        return res.status(404).json({
          success: false,
          error:
            'Atendimento não publicado ou não encontrado. O vendedor precisa publicar o link antes de receber pedidos.',
        });
      }

      const sellerId = attendance.seller_id || attendance.user_id || 'default_seller';
      const productName = attendance.product_name || 'Produto X1 Ghost';

      let amountCents = attendance.price_cents;
      if (!amountCents && attendance.price_formatted) {
        amountCents = parsePriceToCents(attendance.price_formatted);
      }
      if (!amountCents || amountCents <= 0) {
        return res.status(400).json({
          success: false,
          error:
            'O preço deste produto não está configurado. O vendedor precisa informar o valor antes de receber pedidos.',
        });
      }

      const offerCheck = validateOfferForPayment({
        productName,
        amountCents,
        currency: 'BRL',
        method,
        paymentConfig: attendance.payment_config,
      });

      if (!offerCheck.isValid) {
        return res.status(400).json({ success: false, error: offerCheck.error });
      }

      const order = await createOrderAsync({
        sellerId,
        slug,
        buyerSessionId,
        buyerEmail: normalizedEmail || undefined,
        productName,
        amountCents,
        currency: 'BRL',
        method,
        paymentConfig: attendance.payment_config,
        deliveryConfig: attendance.payment_config?.delivery,
      });

      let trustEmail = null;
      if (order.metadata?.trustModeEnabled && order.buyerEmail) {
        const rel = await releaseTrustDeliveryAsync({ orderId: order.id, buyerSessionId });
        if (rel.success && rel.released) trustEmail = await sendAndLogDeliveryEmail(rel.order, { trust: true });
        Object.assign(order, rel.order || {});
      }
      let brCodeData = null;
      const pixCfg = attendance.payment_config?.pixManual;
      if (method === 'pix_manual' && pixCfg?.keyValue) {
        brCodeData = generatePixBrCode({
          pixKey: pixCfg.keyValue,
          receiverName: pixCfg.receiverName || 'X1 GHOST',
          amountCents: order.amountCents,
          txId: order.publicId,
        });
      }

      return res.status(200).json({
        success: true,
        order: {
          id: order.id,
          publicId: order.publicId,
          productName: order.productName,
          amountCents: order.amountCents,
          amountFormatted: order.amountFormatted,
          currency: order.currency,
          method: order.method,
          financialStatus: order.financialStatus,
          deliveryStatus: order.deliveryStatus,
          proofUrl: order.proofUrl || null,
          buyerEmail: order.buyerEmail || null,
          trustModeEnabled: order.metadata?.trustModeEnabled === true,
          deliveryPayload: order.deliveryStatus === 'delivered' ? await exposedDeliveryPayload(order) : null,
          createdAt: order.createdAt,
        },
        deliveryEmail: trustEmail,
        pix: brCodeData
          ? {
            brCode: brCodeData.brCode,
            keyType: pixCfg?.keyType,
            keyValue: pixCfg?.keyValue,
            receiverName: pixCfg?.receiverName,
            bankName: pixCfg?.bankName || null,
            allowProofUpload: !!pixCfg?.allowProofUpload,
          }
          : null,
      });
    } catch (err) {
      console.error('[API /api/payment?action=order Error]:', err);
      return res.status(500).json({ success: false, error: 'Falha ao processar pedido.' });
    }
  }

  // 2. CONSULTAR STATUS (GET /api/payment/status)
  if (action === 'status') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const rawOrderId = req.query.orderId || req.query.id;
      const buyerSessionId = req.query.buyerSessionId;
      const sellerId = req.headers['x-user-id'] || req.query.sellerId;

      if (!rawOrderId) return res.status(400).json({ error: 'orderId é obrigatório.' });

      const order = await getOrderByIdAsync(rawOrderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });

      const isAuthorizedBuyer = buyerSessionId && order.buyerSessionId === buyerSessionId;
      let isAuthorizedSeller = false;
      if (!isAuthorizedBuyer && sellerId && order.sellerId === sellerId) {
        const auth = await authenticateSeller(req, sellerId);
        isAuthorizedSeller = auth.ok;
      }
      if (!isAuthorizedBuyer && !isAuthorizedSeller) {
        return res.status(403).json({ success: false, error: 'Acesso não autorizado ao pedido.' });
      }

      return res.status(200).json({
        success: true,
        order: {
          id: order.id,
          publicId: order.publicId,
          productName: order.productName,
          amountCents: order.amountCents,
          amountFormatted: order.amountFormatted,
          currency: order.currency,
          method: order.method,
          financialStatus: order.financialStatus,
          deliveryStatus: order.deliveryStatus,
          proofUrl: order.proofUrl || null,
          proofUploadedAt: order.proofUploadedAt || null,
          confirmedAt: order.confirmedAt || null,
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
          buyerEmail: order.buyerEmail || null,
          trustModeEnabled: order.metadata?.trustModeEnabled === true,
          deliveryPayload: (order.financialStatus === 'confirmed' || order.deliveryStatus === 'delivered') ? await exposedDeliveryPayload(order) : null,
        },
      });
    } catch (err) {
      console.error('[API /api/payment?action=status Error]:', err);
      return res.status(500).json({ success: false, error: 'Erro ao consultar status.' });
    }
  }

  // 3. ENVIAR COMPROVANTE (POST /api/payment/proof)
  if (action === 'proof') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const { orderId, proofUrl, base64, mimeType, buyerSessionId, buyerEmail } = req.body || {};
      const sellerId = req.headers['x-user-id'];

      if (!orderId) return res.status(400).json({ error: 'orderId é obrigatório.' });
      const order = await getOrderByIdAsync(orderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });

      if (buyerSessionId && order.buyerSessionId !== buyerSessionId) {
        const auth = sellerId ? await authenticateSeller(req, sellerId) : { ok: false };
        if (!auth.ok || order.sellerId !== auth.userId) {
          return res.status(403).json({ success: false, error: 'Acesso não autorizado.' });
        }
      }

      let finalProofUrl = proofUrl;
      if (base64) {
        const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
        if (mimeType && !allowedMimes.includes(mimeType.toLowerCase())) {
          return res.status(400).json({
            success: false,
            error: 'Formato não suportado. Envie imagem (JPG, PNG, WEBP) ou PDF.',
          });
        }
        const approxBytes = Math.round((base64.length * 3) / 4);
        if (approxBytes > MAX_PROOF_SIZE_BYTES) {
          return res.status(400).json({
            success: false,
            error: 'O comprovante excede o tamanho máximo de 5MB.',
          });
        }
        finalProofUrl = await storeProofBase64({
          orderId: order.id,
          base64,
          mimeType,
        });
      }

      if (!finalProofUrl) {
        return res.status(400).json({ error: 'proofUrl ou base64 é obrigatório.' });
      }

      const result = await attachProofToOrderAsync({
        orderId: order.id,
        proofUrl: finalProofUrl,
        buyerSessionId: order.buyerSessionId,
        sellerId,
        buyerEmail: normalizeEmail(buyerEmail) || undefined,
      });

      if (!result.success) return res.status(400).json({ success: false, error: result.error });

      return res.status(200).json({
        success: true,
        message: 'Comprovante recebido. O pagamento ainda precisa ser verificado pelo vendedor.',
        order: {
          id: result.order.id,
          publicId: result.order.publicId,
          financialStatus: result.order.financialStatus,
          proofUrl: result.order.proofUrl,
          proofUploadedAt: result.order.proofUploadedAt,
        },
      });
    } catch (err) {
      console.error('[API /api/payment?action=proof Error]:', err);
      const status = err?.statusCode || 500;
      return res.status(status).json({
        success: false,
        error:
          status === 503
            ? err.message
            : 'Erro ao registrar comprovante. Tente novamente em instantes.',
      });
    }
  }

  // 3.5 REGISTRAR E-MAIL DO COMPRADOR (POST /api/payment/buyer-email)
  if (action === 'buyer-email') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const { orderId, buyerSessionId, email } = req.body || {};
      if (!orderId) return res.status(400).json({ error: 'orderId é obrigatório.' });

      const normalized = normalizeEmail(email);
      if (!normalized) {
        return res.status(400).json({ success: false, error: 'E-mail inválido. Confira o endereço digitado.' });
      }

      const order = await getOrderByIdAsync(orderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });

      if (buyerSessionId && order.buyerSessionId !== buyerSessionId) {
        return res.status(403).json({ success: false, error: 'Acesso não autorizado.' });
      }

      const result = await updateOrderEmailAsync({
        orderId: order.id,
        email: normalized,
        buyerSessionId: order.buyerSessionId,
      });
      if (!result.success) return res.status(400).json({ success: false, error: result.error });

      let finalOrder = result.order;
      let deliveryEmail = null;
      if (finalOrder.metadata?.trustModeEnabled) {
        const rel = await releaseTrustDeliveryAsync({ orderId: finalOrder.id, buyerSessionId: finalOrder.buyerSessionId });
        if (rel.success) {
          finalOrder = rel.order;
          if (rel.released) deliveryEmail = await sendAndLogDeliveryEmail(finalOrder, { trust: true });
        }
      }
      return res.status(200).json({
        success: true,
        message: finalOrder.deliveryStatus === 'delivered' ? 'Eu confio em você: já te enviei o material. Agora fico no aguardo do teu pagamento.' : 'E-mail registrado no pedido.',
        deliveryEmail,
        order: { id: finalOrder.id, publicId: finalOrder.publicId, buyerEmail: finalOrder.buyerEmail, financialStatus: finalOrder.financialStatus, deliveryStatus: finalOrder.deliveryStatus, trustModeEnabled: finalOrder.metadata?.trustModeEnabled === true, deliveryPayload: finalOrder.deliveryStatus === 'delivered' ? await exposedDeliveryPayload(finalOrder) : null },
      });
    } catch (err) {
      console.error('[API /api/payment?action=buyer-email Error]:', err);
      return res.status(500).json({ success: false, error: 'Erro ao registrar e-mail. Tente novamente em instantes.' });
    }
  }

  // 4. CONFIRMAR MANUAL (POST /api/payment/confirm-manual)
  if (action === 'confirm-manual' || action === 'confirm_manual') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const claimedId = req.headers['x-user-id'] || req.body?.sellerId;
      const { orderId, justification } = req.body || {};

      if (!claimedId) {
        return res.status(401).json({
          success: false,
          error: 'Autenticação necessária para confirmação manual.',
        });
      }
      const auth = await authenticateSeller(req, claimedId);
      if (!auth.ok) return res.status(auth.status).json({ success: false, error: auth.error });
      const sellerId = auth.userId;
      if (!orderId) return res.status(400).json({ success: false, error: 'orderId é obrigatório.' });

      const order = await getOrderByIdAsync(orderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });
      if (order.sellerId !== sellerId) {
        return res.status(403).json({ success: false, error: 'Pedido de outro vendedor.' });
      }

      const alreadyDelivered = order.deliveryStatus === 'delivered';
      const result = await confirmOrderManualAsync({
        orderId: order.id,
        sellerId,
        justification: justification || 'Conferência bancária oficial',
      });

      if (!result.success) return res.status(400).json({ success: false, error: result.error });

      // E-mail de entrega (não bloqueia a resposta; falha é apenas registrada).
      const emailResult = alreadyDelivered ? { sent: false, reason: 'already_delivered', provider: 'brevo' } : await sendAndLogDeliveryEmail(result.order);
      if (!emailResult.sent && emailResult.reason !== 'not_configured' && emailResult.reason !== 'no_buyer_email') {
        console.warn(`[API confirm-manual] E-mail de entrega não enviado (${emailResult.reason}): pedido ${result.order.publicId}`);
      }

      return res.status(200).json({
        success: true,
        message: 'Pagamento confirmado manualmente. Entrega liberada.',
        order: result.order,
        deliveryEmail: emailResult,
      });
    } catch (err) {
      console.error('[API /api/payment?action=confirm-manual Error]:', err);
      const status = err?.statusCode || 500;
      return res.status(status).json({
        success: false,
        error:
          status === 503
            ? err.message
            : 'Erro interno ao confirmar. Nenhuma alteração foi aplicada.',
      });
    }
  }

  // 5. LISTAR / GERENCIAR PEDIDOS DO VENDEDOR (GET/POST /api/payment/orders)
  if (action === 'orders') {
    const claimedId = req.headers['x-user-id'] || req.query.sellerId;
    if (!claimedId) return res.status(401).json({ success: false, error: 'Autenticação necessária.' });
    const auth = await authenticateSeller(req, claimedId);
    if (!auth.ok) return res.status(auth.status).json({ success: false, error: auth.error });
    const sellerId = auth.userId;

    if (req.method === 'GET') {
      try {
        const orders = await getOrdersBySellerAsync(sellerId);
        const stats = computeOrderStats(orders);
        return res.status(200).json({ success: true, stats, orders });
      } catch (err) {
        console.error('[API /api/payment?action=orders GET Error]:', err);
        return res.status(500).json({ success: false, error: 'Erro ao listar pedidos.' });
      }
    }

    if (req.method === 'POST') {
      try {
        const { action: subAction, orderId, reason } = req.body || {};
        if (!orderId) return res.status(400).json({ success: false, error: 'orderId é obrigatório.' });

        if (subAction === 'reprocess_delivery') {
          const result = await reprocessDeliveryAsync({ orderId, sellerId });
          if (!result.success) return res.status(400).json(result);
          return res.status(200).json({ success: true, order: result.order });
        }
        if (subAction === 'cancel') {
          const result = await cancelOrderAsync({ orderId, sellerId, reason });
          if (!result.success) return res.status(400).json(result);
          return res.status(200).json({ success: true, order: result.order });
        }
        if (subAction === 'audit_logs') {
          const logs = await getAuditLogsForOrderAsync(orderId);
          return res.status(200).json({ success: true, logs });
        }
        return res.status(400).json({ success: false, error: 'Ação não reconhecida.' });
      } catch (err) {
        console.error('[API /api/payment?action=orders POST Error]:', err);
        const status = err?.statusCode || 500;
        return res.status(status).json({
          success: false,
          error: status === 503 ? err.message : 'Erro ao processar ação.',
        });
      }
    }
  }

  if (action === 'webhook-config') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const { publication } = await loadSellerPublication(req, req.query.slug);
      return res.status(200).json({
        success: true,
        webhook: publicWebhookSetup(req, publication),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message || 'Não foi possível carregar a configuração do webhook.',
      });
    }
  }

  if (action === 'integration-server-test') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const { publication, sellerId } = await loadSellerPublication(req, req.body?.slug);
      const integrated = publication.payment_config?.integratedProvider;
      if (!integrated?.enabled || !integrated.webhookSecretEncrypted) {
        return res.status(400).json({
          success: false,
          error: 'Configure e publique o webhook antes de testar o servidor.',
        });
      }

      const testBody = JSON.stringify({ order_id: 'x1-server-test', status: 'paid' });
      const testSignature = createHmac('sha256', 'x1-internal-validation')
        .update(testBody)
        .digest('hex');
      const signatureResult = verifyProviderWebhookSignature(
        {
          rawBody: Buffer.from(testBody),
          headers: { 'x-x1-signature': `sha256=${testSignature}` },
          query: {},
        },
        JSON.parse(testBody),
        'generic',
        'x1-internal-validation'
      );
      if (!signatureResult.ok || classifyEvent('paid') !== 'approved') {
        return res.status(500).json({ success: false, error: 'A validação interna do webhook falhou.' });
      }

      const updated = await updatePublicationData(req.body.slug, sellerId, (current) =>
        updateIntegratedProvider(current, { serverTestPassedAt: new Date().toISOString() })
      );
      return res.status(200).json({
        success: true,
        message: 'Servidor respondeu e validou o evento de teste.',
        webhook: publicWebhookSetup(req, updated),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message || 'Falha ao testar o servidor.',
      });
    }
  }

  if (action === 'integration-provider-test-start') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const { publication, sellerId } = await loadSellerPublication(req, req.body?.slug);
      const integrated = publication.payment_config?.integratedProvider;
      if (
        !integrated?.enabled ||
        !integrated.webhookSecretEncrypted ||
        (integrated.provider === 'mercadopago' && !integrated.mercadoPagoAccessTokenEncrypted)
      ) {
        return res.status(400).json({
          success: false,
          error: 'Configure e publique as credenciais do webhook antes de iniciar o teste real.',
        });
      }

      const reference = `x1test_${randomBytes(18).toString('hex')}`;
      const updated = await updatePublicationData(req.body.slug, sellerId, (current) =>
        updateIntegratedProvider(current, {
          providerTestReference: reference,
          providerTestPassedAt: undefined,
        })
      );

      return res.status(200).json({
        success: true,
        message: 'Teste iniciado. Envie um pagamento aprovado que retorne esta referência no webhook.',
        webhook: publicWebhookSetup(req, updated),
      });
    } catch (err) {
      return res.status(err.statusCode || 500).json({
        success: false,
        error: err.message || 'Falha ao iniciar o teste real do webhook.',
      });
    }
  }

  // 7. WEBHOOK FINANCEIRO MULTI-GATEWAY (ALL /api/payment/webhook)
  if (action === 'webhook') {
    if (req.method === 'GET') {
      const gateways = [
        'kiwify',
        'kirvano',
        'mercadopago',
        'stripe',
        'hotmart',
        'eduzz',
        'monetizze',
        'braip',
        'ticto',
        'herospark',
        'cakto',
        'generic',
      ].map((gateway) => ({
        gateway,
        secretConfigured: getWebhookSecrets(gateway).length > 0,
      }));

      return res.status(200).json({
        service: 'X1 GHOST Financial Webhook Engine',
        status: 'active',
        storage: getOrderStorageStatus(),
        gateways,
      });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    try {
      let payload = req.body && typeof req.body === 'object' ? req.body : {};
      const slug = typeof req.query?.slug === 'string' ? req.query.slug : '';
      let publication = null;
      let integrated = null;
      if (slug) {
        const loaded = await loadPublication(slug);
        publication = loaded.publication;
        if (!publication) {
          return res.status(404).json({ success: false, error: 'Atendimento do webhook não encontrado.' });
        }
        integrated = publication.payment_config?.integratedProvider;
        if (
          !integrated?.enabled ||
          !integrated.webhookSecretEncrypted ||
          (integrated.provider === 'mercadopago' && !integrated.mercadoPagoAccessTokenEncrypted)
        ) {
          return res.status(409).json({ success: false, error: 'Webhook não configurado para este atendimento.' });
        }
        if (integrated.webhookId && req.query?.webhookId !== integrated.webhookId) {
          return res.status(404).json({ success: false, error: 'URL de webhook inválida para este atendimento.' });
        }
      }

      const gateway = integrated?.provider || detectGateway(payload, req.headers || {});
      payload = normalizeProviderPayload(payload, gateway);
      const configuredSecret = integrated?.webhookSecretEncrypted
        ? decryptWebhookSecret(integrated.webhookSecretEncrypted)
        : '';
      const signatureCheck = verifyWebhookSignature(req, gateway, configuredSecret);
      if (!signatureCheck.ok) {
        return res.status(401).json({ success: false, error: signatureCheck.reason });
      }

      let payerEmail = null;
      if (publication && integrated?.provider === 'mercadopago') {
        const paymentId = req.query?.['data.id'] || payload.data?.id || payload.id;
        const accessToken = decryptWebhookSecret(integrated.mercadoPagoAccessTokenEncrypted);
        const payment = await fetchMercadoPagoPayment(paymentId, accessToken);
        // E-mail do pagador vem pronto do Mercado Pago — usamos para o
        // e-mail de entrega quando o comprador não digitou um no chat.
        payerEmail = normalizeEmail(payment?.payer?.email);
        payload = {
          ...payload,
          event: payment.status,
          order_id: payment.external_reference,
          amount: payment.transaction_amount,
          currency: payment.currency_id,
          livemode: payment.live_mode,
          mercadoPagoPaymentId: payment.id,
        };
      }

      const orderRef = findOrderReference(payload);
      const eventType = normalizeEventType(payload);
      const kind = classifyEvent(eventType);
      const eventId = deriveWebhookEventId(
        payload,
        orderRef,
        `${publication?.seller_id || 'legacy'}_${slug || gateway}`
      );

      if (publication && gateway === 'mercadopago' && !payload.order_id) {
        return res.status(200).json({
          received: true,
          ignored: true,
          gateway,
          notice: 'Pagamento Mercado Pago sem external_reference associado a um pedido X1.',
        });
      }

      if (publication && integrated && orderRef === integrated.providerTestReference) {
        if (kind !== 'approved') {
          return res.status(200).json({
            received: true,
            processed: false,
            test: true,
            gateway,
            notice: 'O evento de teste precisa representar um pagamento aprovado.',
          });
        }

        const updated = await updatePublicationData(slug, publication.seller_id, (current) =>
          updateIntegratedProvider(current, { providerTestPassedAt: new Date().toISOString() })
        );
        const claim = await markWebhookEventProcessed(eventId);
        return res.status(200).json({
          received: true,
          processed: true,
          test: true,
          duplicate: claim.duplicate,
          gateway,
          deliveryAutomaticActive:
            Boolean(updated.payment_config?.integratedProvider?.serverTestPassedAt) &&
            Boolean(updated.payment_config?.integratedProvider?.providerTestPassedAt),
        });
      }

      if (!orderRef) {
        return res.status(200).json({
          received: true,
          ignored: true,
          gateway,
          notice: 'Sem referência de pedido no payload.',
        });
      }

      const order = await getOrderByIdAsync(orderRef);
      if (!order) {
        return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });
      }

      if (publication && (order.sellerId !== publication.seller_id || order.slug !== publication.slug)) {
        return res.status(403).json({ success: false, error: 'Pedido não pertence a este webhook.' });
      }
      if (publication && order.method !== 'integrated') {
        return res.status(409).json({ success: false, error: 'O pedido não usa entrega automática via webhook.' });
      }
      const currency = String(
        payload.currency ||
        payload.currency_id ||
        payload.data?.currency ||
        payload.data?.currency_id ||
        payload.data?.object?.currency ||
        payload.data?.object?.currency_id ||
        ''
      ).toUpperCase();
      if (currency && currency !== order.currency) {
        return res.status(400).json({ success: false, error: 'A moeda do pagamento não corresponde à moeda do pedido.' });
      }
      const isSandbox = Boolean(
        payload.sandbox ||
        payload.is_test ||
        payload.test_mode ||
        payload.livemode === false ||
        payload.data?.sandbox ||
        payload.data?.is_test ||
        payload.data?.test_mode
      );

      if (isSandbox && !order.metadata?.isTest) {
        return res.status(400).json({ success: false, error: 'Transação de sandbox não autorizada.' });
      }

      const rawAmount =
        payload.amount ??
        payload.total ??
        payload.value ??
        payload.data?.object?.amount_total ??
        payload.data?.object?.amount ??
        payload.data?.payment?.amount ??
        payload.data?.transaction?.amount ??
        payload.data?.amount ??
        payload.transaction?.amount;

      if (gateway === 'cakto' && kind === 'approved' && (rawAmount == null || !currency)) {
        return res.status(400).json({
          success: false,
          error: 'Evento Cakto aprovado sem valor ou moeda para validar o pedido.',
        });
      }

      if (rawAmount !== undefined && rawAmount !== null && rawAmount !== '') {
        const paidCents = gateway === 'cakto'
          ? parseCaktoAmount(rawAmount)
          : parseGatewayAmount(rawAmount);
        if (paidCents > 0 && Math.abs(paidCents - order.amountCents) > 10) {
          return res.status(400).json({
            success: false,
            error: `Divergência de valor: pedido ${order.amountCents} centavos, recebido ${paidCents} centavos.`,
          });
        }
      }

      let applied = 'ignored';

      // Processa primeiro e só então registra o evento como processado. Assim
      // uma falha real de persistência devolve erro e o gateway pode tentar de
      // novo; as operações abaixo são idempotentes por natureza.
      if (kind === 'approved') {
        // Garante o e-mail do comprador: usa o que o comprador digitou no
        // chat ou, na falta, o e-mail do pagador capturado no gateway.
        if (payerEmail && !order.buyerEmail) {
          await updateOrderEmailAsync({
            orderId: order.id,
            email: payerEmail,
            actor: `webhook:${gateway}`,
          });
        }
        if (order.financialStatus !== 'confirmed') {
          const result = await confirmOrderWebhookAsync({
            orderId: order.id,
            sellerId: order.sellerId,
            provider: gateway,
            justification: `Webhook ${gateway} (${eventType}) - Evento: ${eventId}`,
          });
          if (!result.success) {
            console.warn('[Webhook] Aprovação não aplicada:', result.error);
            return res.status(200).json({
              received: true,
              processed: false,
              eventId,
              gateway,
              notice: result.error,
            });
          }
          const confirmedOrder = (await getOrderByIdAsync(order.id)) || result.order;
          const emailResult = await sendAndLogDeliveryEmail(confirmedOrder);
          if (!emailResult.sent && emailResult.reason !== 'not_configured' && emailResult.reason !== 'no_buyer_email') {
            console.warn(`[Webhook] E-mail de entrega não enviado (${emailResult.reason}): pedido ${confirmedOrder.publicId}`);
          }
        }
        applied = 'confirmed';
      } else if (kind === 'refunded') {
        const result = await refundOrderAsync({
          orderId: order.id,
          sellerId: order.sellerId,
          actor: 'webhook',
          reason: `Webhook ${gateway} (${eventType}) - Evento: ${eventId}`,
        });
        if (result.success) applied = 'refunded';
      } else if (kind === 'cancelled') {
        const result = await cancelOrderAsync({
          orderId: order.id,
          sellerId: order.sellerId,
          reason: `Webhook ${gateway} (${eventType}) - Evento: ${eventId}`,
        });
        if (result.success) applied = 'cancelled';
      }

      const claim = await markWebhookEventProcessed(eventId);
      const fresh = (await getOrderByIdAsync(order.id)) || order;

      return res.status(200).json({
        received: true,
        duplicate: claim.duplicate,
        eventId,
        gateway,
        event: kind,
        applied,
        orderId: fresh.id,
        financialStatus: fresh.financialStatus,
        deliveryStatus: fresh.deliveryStatus,
      });
    } catch (err) {
      console.error('[API /api/payment?action=webhook Error]:', err);
      const status = err?.statusCode || 500;
      return res.status(status).json({
        success: false,
        error: [400, 502, 503].includes(status)
          ? err.message
          : 'Falha no webhook. O evento pode ser reenviado pelo gateway.',
      });
    }
  }

  return res.status(404).json({ error: `Ação de pagamento '${action}' não encontrada.` });
}
