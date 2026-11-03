import { createHash, timingSafeEqual } from 'node:crypto';
import { put } from '@vercel/blob';
import { getPublishedAttendanceAsync } from './public/chat.js';
import { computeOrderStats } from '../server/src/orderStats.js';
import {
  createOrderAsync,
  getOrderByIdAsync,
  getOrdersBySellerAsync,
  attachProofToOrderAsync,
  confirmOrderManualAsync,
  reprocessDeliveryAsync,
  cancelOrderAsync,
  refundOrderAsync,
  getAuditLogsForOrderAsync,
} from '../server/src/orderStore.js';
import { getOrderStorageStatus, markWebhookEventProcessed } from '../server/src/orderRepository.js';
import {
  generatePixBrCode,
  parsePriceToCents,
  validateOfferForPayment,
} from '../server/src/paymentValidation.js';

const MAX_PROOF_SIZE_BYTES = 5 * 1024 * 1024;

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
    'pagamento_aprovado',
    'order_approved',
    'order.paid',
    'payment.succeeded',
    'payment_intent.succeeded',
    'charge.paid',
    'purchase.approved',
    'compra.aprovada',
  ],
  refunded: [
    'refund',
    'refunded',
    'reembolso',
    'chargeback',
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
  const raw =
    payload.event ||
    payload.type ||
    payload.status ||
    payload.order_status ||
    payload.webhook_event_type ||
    payload.event_type ||
    '';
  return String(raw).trim().toLowerCase();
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

function detectGateway(payload = {}, headers = {}) {
  if (headers['x-kiwify-signature'] || headers['x-kiwify-token']) return 'kiwify';
  if (headers['x-hotmart-hottok']) return 'hotmart';
  if (headers['stripe-signature']) return 'stripe';
  if (headers['x-kirvano-signature']) return 'kirvano';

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

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  try {
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

function extractProvidedSignature(req) {
  const headers = req.headers || {};
  const candidates = [
    headers['x-webhook-secret'],
    headers['x-kiwify-signature'],
    headers['x-kirvano-signature'],
    headers['x-hotmart-hottok'],
    headers['stripe-signature'],
    headers['x-signature'],
    headers['x-api-key'],
    req.query?.secret,
    req.query?.token,
    req.query?.signature,
  ].filter((value) => value && String(value).trim());

  return candidates.map((value) => String(value).trim());
}

function verifyWebhookSignature(req, gateway) {
  const secrets = getWebhookSecrets(gateway);
  if (secrets.length === 0) {
    // Sem segredo configurado não é possível verificar. Não bloqueia o
    // funcionamento em desenvolvimento, mas avisa no log de produção.
    if (isProduction()) {
      console.warn(
        `[Webhook] Nenhum segredo configurado para o gateway "${gateway}". Configure PAYMENT_WEBHOOK_SECRET ou ${gateway.toUpperCase()}_WEBHOOK_SECRET.`
      );
    }
    return { ok: true, verified: false };
  }

  const provided = extractProvidedSignature(req);
  if (provided.length === 0) return { ok: false, reason: 'Assinatura ausente.' };

  const matches = provided.some((signature) => {
    // Stripe envia "t=timestamp,v1=hash". Também aceitamos o segredo puro no
    // v1 para integrações que usam segredo compartilhado em vez de HMAC.
    const parts = signature.includes('v1=') ? signature.split(',') : [signature];
    return parts.some((part) => {
      const value = part.includes('=') ? part.split('=').slice(1).join('=') : part;
      return secrets.some((secret) => safeEqual(value.trim(), secret));
    });
  });

  return matches ? { ok: true, verified: true } : { ok: false, reason: 'Assinatura inválida.' };
}

function findOrderReference(payload = {}) {
  const candidates = [
    payload.orderRef,
    payload.order_ref,
    payload.orderId,
    payload.order_id,
    payload.reference,
    payload.external_reference,
    payload.externalReference,
    payload.client_reference_id,
    payload.pedido,
    payload.pedido_id,
    payload.metadata?.order_id,
    payload.metadata?.orderId,
    payload.order?.id,
    payload.order?.order_id,
    payload.order?.reference,
    payload.payment?.metadata?.order_id,
    payload.payment?.metadata?.orderId,
    payload.data?.object?.metadata?.order_id,
    payload.data?.object?.metadata?.orderId,
    payload.data?.object?.client_reference_id,
    payload.data?.object?.id,
  ];

  const found = candidates.find((value) => value && String(value).trim());
  return found ? String(found).trim() : null;
}

function deriveWebhookEventId(payload, orderRef) {
  const explicit = [
    payload.event_id,
    payload.eventId,
    payload.webhook_id,
    payload.webhookId,
    payload.transaction_id,
    payload.transactionId,
    payload.purchase_id,
    payload.id,
    payload.data?.id,
    payload.payment?.id,
  ].find((value) => value && String(value).trim());

  if (explicit) return `evt_${sanitizeSegment(explicit)}`;

  // Sem id explícito: hash determinístico do corpo. Retentativas do gateway
  // com o mesmo payload caem na mesma chave de idempotência.
  const hash = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 32);
  return `evt_${sanitizeSegment(orderRef || 'unknown')}_${hash}`;
}

async function storeProofBase64({ orderId, base64, mimeType }) {
  const cleanMime = String(mimeType || 'image/jpeg').toLowerCase();
  const token = process.env.BLOB_READ_WRITE_TOKEN;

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

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type,Accept,x-user-id,Authorization,x-signature,x-webhook-secret'
  );

  if (req.method === 'OPTIONS') return res.status(200).end();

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
      const { slug, buyerSessionId, method = 'external_link' } = req.body || {};
      if (!slug || typeof slug !== 'string') {
        return res.status(400).json({ error: 'Slug do atendimento é obrigatório.' });
      }
      if (!buyerSessionId || typeof buyerSessionId !== 'string') {
        return res.status(400).json({ error: 'buyerSessionId é obrigatório.' });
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
        productName,
        amountCents,
        currency: 'BRL',
        method,
        paymentConfig: attendance.payment_config,
        deliveryConfig: attendance.payment_config?.delivery,
      });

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
          createdAt: order.createdAt,
        },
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
      const isAuthorizedSeller = sellerId && order.sellerId === sellerId;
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
          deliveryPayload: order.financialStatus === 'confirmed' ? order.deliveryPayload : null,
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
      const { orderId, proofUrl, base64, mimeType, buyerSessionId } = req.body || {};
      const sellerId = req.headers['x-user-id'];

      if (!orderId) return res.status(400).json({ error: 'orderId é obrigatório.' });
      const order = await getOrderByIdAsync(orderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });

      if (buyerSessionId && order.buyerSessionId !== buyerSessionId && !sellerId) {
        return res.status(403).json({ success: false, error: 'Acesso não autorizado.' });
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

  // 4. CONFIRMAR MANUAL (POST /api/payment/confirm-manual)
  if (action === 'confirm-manual' || action === 'confirm_manual') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const sellerId = req.headers['x-user-id'] || req.body?.sellerId;
      const { orderId, justification } = req.body || {};

      if (!sellerId) {
        return res.status(401).json({
          success: false,
          error: 'Autenticação necessária para confirmação manual.',
        });
      }
      if (!orderId) return res.status(400).json({ success: false, error: 'orderId é obrigatório.' });

      const order = await getOrderByIdAsync(orderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });
      if (order.sellerId !== sellerId) {
        return res.status(403).json({ success: false, error: 'Pedido de outro vendedor.' });
      }

      const result = await confirmOrderManualAsync({
        orderId: order.id,
        sellerId,
        justification: justification || 'Conferência bancária oficial',
      });

      if (!result.success) return res.status(400).json({ success: false, error: result.error });

      return res.status(200).json({
        success: true,
        message: 'Pagamento confirmado manualmente. Entrega liberada.',
        order: result.order,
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
    const sellerId = req.headers['x-user-id'] || req.query.sellerId;
    if (!sellerId) return res.status(401).json({ success: false, error: 'Autenticação necessária.' });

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

  // 6. SIMULAR WEBHOOK (POST /api/payment/simulate)
  // Serve para o vendedor validar o próprio funil (aprovação, estorno,
  // cancelamento) sem gateway real. Exige ser o dono do pedido: o comprador
  // nunca consegue confirmar pagamento por aqui.
  if (action === 'simulate' || action === 'test-webhook') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    try {
      const sellerId = req.headers['x-user-id'] || req.body?.sellerId;
      const { orderId, event = 'approved', reason } = req.body || {};

      if (!sellerId) {
        return res.status(401).json({
          success: false,
          error: 'Autenticação necessária para simular webhook.',
        });
      }
      if (!orderId) return res.status(400).json({ success: false, error: 'orderId é obrigatório.' });

      const order = await getOrderByIdAsync(orderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });
      if (order.sellerId !== sellerId) {
        return res.status(403).json({ success: false, error: 'Pedido de outro vendedor.' });
      }

      const kind = classifyEvent(String(event).toLowerCase());
      let result;

      if (kind === 'approved') {
        result = await confirmOrderManualAsync({
          orderId: order.id,
          sellerId,
          justification: `Simulação de webhook (${event})`,
        });
      } else if (kind === 'refunded') {
        result = await refundOrderAsync({
          orderId: order.id,
          sellerId,
          actor: `seller:${sellerId}`,
          reason: reason || `Simulação de webhook (${event})`,
        });
      } else if (kind === 'cancelled') {
        result = await cancelOrderAsync({
          orderId: order.id,
          sellerId,
          reason: reason || `Simulação de webhook (${event})`,
        });
      } else {
        return res.status(400).json({
          success: false,
          error: `Evento "${event}" não suportado na simulação. Use approved, refunded ou cancelled.`,
        });
      }

      if (!result.success) return res.status(400).json({ success: false, error: result.error });

      return res.status(200).json({
        success: true,
        simulated: true,
        event: kind,
        order: {
          id: result.order.id,
          publicId: result.order.publicId,
          financialStatus: result.order.financialStatus,
          deliveryStatus: result.order.deliveryStatus,
        },
      });
    } catch (err) {
      console.error('[API /api/payment?action=simulate Error]:', err);
      const status = err?.statusCode || 500;
      return res.status(status).json({
        success: false,
        error: status === 503 ? err.message : 'Erro ao simular webhook.',
      });
    }
  }

  // 7. WEBHOOK FINANCEIRO MULTI-GATEWAY (ALL /api/payment/webhook)
  if (action === 'webhook') {
    if (req.method === 'GET') {
      const gateways = ['kiwify', 'kirvano', 'hotmart', 'stripe', 'generic'].map((gateway) => ({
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
      const payload = req.body && typeof req.body === 'object' ? req.body : {};
      const gateway = detectGateway(payload, req.headers || {});

      const signatureCheck = verifyWebhookSignature(req, gateway);
      if (!signatureCheck.ok) {
        return res.status(401).json({ success: false, error: signatureCheck.reason });
      }

      const orderRef = findOrderReference(payload);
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

      const eventId = deriveWebhookEventId(payload, orderRef);
      const eventType = normalizeEventType(payload);
      const kind = classifyEvent(eventType);
      const isSandbox = Boolean(
        payload.sandbox || payload.is_test || payload.test_mode || payload.livemode === false
      );

      if (isSandbox && !order.metadata?.isTest) {
        return res.status(400).json({ success: false, error: 'Transação de sandbox não autorizada.' });
      }

      const rawAmount =
        payload.amount ??
        payload.total ??
        payload.value ??
        payload.data?.object?.amount_total ??
        payload.data?.object?.amount;

      if (rawAmount !== undefined && rawAmount !== null && rawAmount !== '') {
        const paidCents = parseGatewayAmount(rawAmount);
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
        const result = await confirmOrderManualAsync({
          orderId: order.id,
          sellerId: order.sellerId,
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
        error:
          status === 503
            ? err.message
            : 'Falha no webhook. O evento pode ser reenviado pelo gateway.',
      });
    }
  }

  return res.status(404).json({ error: `Ação de pagamento '${action}' não encontrada.` });
}
