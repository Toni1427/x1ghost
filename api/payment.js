import { getPublishedAttendance } from './public/chat.js';
import {
  createOrder,
  getOrderById,
  getOrdersBySeller,
  attachProofToOrder,
  confirmOrderManual,
  reprocessDelivery,
  cancelOrder,
  getAuditLogsForOrder,
} from '../server/src/orderStore.js';
import {
  generatePixBrCode,
  parsePriceToCents,
  validateOfferForPayment,
  canTransitionFinancialStatus,
} from '../server/src/paymentValidation.js';

const processedEvents = new Set();
const MAX_PROOF_SIZE_BYTES = 5 * 1024 * 1024;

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

      const attendance = getPublishedAttendance(slug) || {
        slug,
        seller_id: 'default_seller',
        product_name: 'Método Conversão X1 Ghost',
        price_cents: 1990,
        checkout_link: 'https://pay.kirvano.com',
        payment_config: {
          enabledMethods: ['external_link', 'pix_manual'],
          defaultMethod: 'pix_manual',
          pixManual: {
            enabled: true,
            keyType: 'email',
            keyValue: 'pix@x1ghost.com',
            receiverName: 'X1 GHOST OFICIAL',
            allowProofUpload: true,
          },
        },
      };

      const sellerId = attendance.seller_id || attendance.user_id || 'default_seller';
      const productName = attendance.product_name || 'Produto X1 Ghost';

      let amountCents = attendance.price_cents;
      if (!amountCents) {
        amountCents = parsePriceToCents(attendance.price_formatted || attendance.autonomous_product_price || '19.90');
      }
      if (!amountCents || amountCents <= 0) amountCents = 1990;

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

      const order = createOrder({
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

      const order = getOrderById(rawOrderId);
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
      const order = getOrderById(orderId);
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
        finalProofUrl = `data:${mimeType || 'image/jpeg'};base64,${base64.slice(0, 50)}...[armazenado]`;
      }

      if (!finalProofUrl) {
        return res.status(400).json({ error: 'proofUrl ou base64 é obrigatório.' });
      }

      const result = attachProofToOrder({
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
      return res.status(500).json({ success: false, error: 'Erro ao registrar comprovante.' });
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

      const order = getOrderById(orderId);
      if (!order) return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });
      if (order.sellerId !== sellerId) {
        return res.status(403).json({ success: false, error: 'Pedido de outro vendedor.' });
      }

      const result = confirmOrderManual({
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
      return res.status(500).json({ success: false, error: 'Erro interno ao confirmar.' });
    }
  }

  // 5. LISTAR / GERENCIAR PEDIDOS DO VENDEDOR (GET/POST /api/payment/orders)
  if (action === 'orders') {
    const sellerId = req.headers['x-user-id'] || req.query.sellerId;
    if (!sellerId) return res.status(401).json({ success: false, error: 'Autenticação necessária.' });

    if (req.method === 'GET') {
      try {
        const orders = getOrdersBySeller(sellerId);
        const stats = {
          totalOrders: orders.length,
          pendingOrders: orders.filter((o) => o.financialStatus === 'pending').length,
          confirmedOrders: orders.filter((o) => o.financialStatus === 'confirmed').length,
          totalRevenueCents: orders
            .filter((o) => o.financialStatus === 'confirmed')
            .reduce((acc, curr) => acc + curr.amountCents, 0),
        };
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
          const result = reprocessDelivery({ orderId, sellerId });
          if (!result.success) return res.status(400).json(result);
          return res.status(200).json({ success: true, order: result.order });
        }
        if (subAction === 'cancel') {
          const result = cancelOrder({ orderId, sellerId, reason });
          if (!result.success) return res.status(400).json(result);
          return res.status(200).json({ success: true, order: result.order });
        }
        if (subAction === 'audit_logs') {
          const logs = getAuditLogsForOrder(orderId);
          return res.status(200).json({ success: true, logs });
        }
        return res.status(400).json({ success: false, error: 'Ação não reconhecida.' });
      } catch (err) {
        return res.status(500).json({ success: false, error: 'Erro ao processar ação.' });
      }
    }
  }

  // 6. WEBHOOK FINANCEIRO (ALL /api/payment/webhook)
  if (action === 'webhook') {
    if (req.method === 'GET') {
      return res.status(200).json({
        service: 'X1 GHOST Financial Webhook Engine',
        status: 'active',
      });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    try {
      const payload = req.body || {};
      const signature = req.headers['x-signature'] || req.headers['x-webhook-secret'];
      const configuredSecret = process.env.PAYMENT_WEBHOOK_SECRET;

      if (configuredSecret && signature !== configuredSecret) {
        return res.status(401).json({ success: false, error: 'Assinatura inválida.' });
      }

      const eventId =
        payload.event_id ||
        payload.id ||
        payload.transaction_id ||
        payload.transactionId ||
        `evt_${Date.now()}`;

      if (processedEvents.has(eventId)) {
        return res.status(200).json({ received: true, duplicate: true });
      }

      const eventType = (payload.event || payload.type || payload.status || '').toLowerCase();
      const isSandbox = Boolean(payload.sandbox || payload.is_test || payload.test_mode);

      const orderRef =
        payload.order_id ||
        payload.orderId ||
        payload.metadata?.order_id ||
        payload.reference;

      if (!orderRef) {
        processedEvents.add(eventId);
        return res.status(200).json({ received: true, notice: 'Sem referência de pedido.' });
      }

      const order = getOrderById(orderRef);
      if (!order) {
        return res.status(404).json({ success: false, error: 'Pedido não encontrado.' });
      }

      if (isSandbox && !order.metadata?.isTest) {
        return res.status(400).json({ success: false, error: 'Transação de sandbox não autorizada.' });
      }

      if (payload.amount !== undefined) {
        const paidCents =
          typeof payload.amount === 'number'
            ? payload.amount > 1000
              ? payload.amount
              : Math.round(payload.amount * 100)
            : 0;
        if (paidCents > 0 && Math.abs(paidCents - order.amountCents) > 10) {
          return res.status(400).json({ success: false, error: 'Divergência de valor.' });
        }
      }

      const isApproved =
        eventType === 'purchase_approved' ||
        eventType === 'compra_aprovada' ||
        eventType === 'sale_approved' ||
        eventType === 'pix_paid' ||
        eventType === 'paid';

      const isRefunded =
        eventType === 'refund' ||
        eventType === 'reembolso' ||
        eventType === 'chargeback' ||
        eventType === 'refunded';

      if (isApproved) {
        confirmOrderManual({
          orderId: order.id,
          sellerId: order.sellerId,
          justification: `Webhook (${eventType}) - Transação: ${eventId}`,
        });
      } else if (isRefunded) {
        if (canTransitionFinancialStatus(order.financialStatus, 'refunded')) {
          order.financialStatus = 'refunded';
          order.deliveryStatus = 'revoked';
          order.updatedAt = new Date().toISOString();
        }
      }

      processedEvents.add(eventId);
      return res.status(200).json({
        received: true,
        orderId: order.id,
        financialStatus: order.financialStatus,
        deliveryStatus: order.deliveryStatus,
      });
    } catch (err) {
      console.error('[API /api/payment?action=webhook Error]:', err);
      return res.status(500).json({ success: false, error: 'Falha no webhook.' });
    }
  }

  return res.status(404).json({ error: `Ação de pagamento '${action}' não encontrada.` });
}
