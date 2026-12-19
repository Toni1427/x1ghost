import {
  formatCentsToBrl,
  canTransitionFinancialStatus,
} from './paymentValidation.js';
import {
  persistOrder,
  loadOrder,
  listOrdersBySeller,
  findPendingOrder,
  appendOrderEvents,
  listOrderEvents,
} from './orderRepository.js';

const memoryOrders = new Map();
const memoryAuditLogs = [];

const STORAGE_KEY_ORDERS = 'x1_orders_v1';
const STORAGE_KEY_AUDIT = 'x1_financial_audit_v1';

function getPersistedOrders() {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_ORDERS);
      if (raw) return JSON.parse(raw);
    } catch {
      // fallback
    }
  }
  return Array.from(memoryOrders.values());
}

function savePersistedOrders(orders) {
  memoryOrders.clear();
  orders.forEach((o) => memoryOrders.set(o.id, o));

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem(STORAGE_KEY_ORDERS, JSON.stringify(orders));
    } catch (err) {
      console.warn('[OrderStore] Falha ao persistir pedidos no localStorage:', err);
    }
  }
}

function getPersistedAuditLogs() {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_AUDIT);
      if (raw) return JSON.parse(raw);
    } catch {
      // fallback
    }
  }
  return [...memoryAuditLogs];
}

function appendAuditLog(log) {
  memoryAuditLogs.push(log);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const logs = getPersistedAuditLogs();
      logs.push(log);
      localStorage.setItem(STORAGE_KEY_AUDIT, JSON.stringify(logs.slice(-500)));
    } catch (err) {
      console.warn('[OrderStore] Falha ao persistir audit log:', err);
    }
  }
}

export function generatePublicOrderId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = 'GHOST-';
  for (let i = 0; i < 5; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export function createOrder(params) {
  const allOrders = getPersistedOrders();

  const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const existing = allOrders.find(
    (o) =>
      o.buyerSessionId === params.buyerSessionId &&
      o.slug === params.slug &&
      o.productName === params.productName &&
      o.financialStatus === 'pending' &&
      o.createdAt >= fifteenMinutesAgo
  );

  if (existing) {
    if (existing.method !== params.method) {
      existing.method = params.method;
      existing.updatedAt = new Date().toISOString();
      savePersistedOrders(allOrders);
    }
    // E-mail pode chegar depois da criação (preenchido no cartão de pagamento).
    if (params.buyerEmail && !existing.buyerEmail) {
      existing.buyerEmail = params.buyerEmail;
      existing.updatedAt = new Date().toISOString();
      savePersistedOrders(allOrders);
    }
    return existing;
  }

  const orderId = `ord_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const publicId = generatePublicOrderId();
  const currency = params.currency || 'BRL';

  const newOrder = {
    id: orderId,
    publicId,
    sellerId: params.sellerId,
    slug: params.slug,
    buyerSessionId: params.buyerSessionId,
    productName: params.productName,
    amountCents: params.amountCents,
    amountFormatted: formatCentsToBrl(params.amountCents),
    currency,
    method: params.method,
    financialStatus: 'pending',
    deliveryStatus: 'locked',
    metadata: {
      ...params.metadata,
      deliveryConfig: params.deliveryConfig || params.paymentConfig?.delivery,
      trustModeEnabled: params.paymentConfig?.trustModeEnabled === true && params.method === 'pix_manual',
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  allOrders.push(newOrder);
  savePersistedOrders(allOrders);

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId,
    sellerId: params.sellerId,
    action: 'order_created',
    actor: `buyer_session:${params.buyerSessionId}`,
    details: {
      publicId,
      amountCents: params.amountCents,
      method: params.method,
    },
    timestamp: newOrder.createdAt,
  });

  return newOrder;
}

export function getOrderById(orderId) {
  const allOrders = getPersistedOrders();
  return allOrders.find((o) => o.id === orderId || o.publicId === orderId) || null;
}

export function getOrdersBySeller(sellerId) {
  const allOrders = getPersistedOrders();
  return allOrders
    .filter((o) => o.sellerId === sellerId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getOrdersByBuyerSession(slug, buyerSessionId) {
  const allOrders = getPersistedOrders();
  return allOrders
    .filter((o) => o.slug === slug && o.buyerSessionId === buyerSessionId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function attachProofToOrder(params) {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId || o.publicId === params.orderId);

  if (!order) {
    return { success: false, error: 'Pedido não encontrado.' };
  }

  if (params.buyerSessionId && order.buyerSessionId !== params.buyerSessionId) {
    return { success: false, error: 'Acesso não autorizado ao pedido.' };
  }
  if (params.sellerId && order.sellerId !== params.sellerId) {
    return { success: false, error: 'Acesso não autorizado ao pedido.' };
  }

  order.proofUrl = params.proofUrl;
  order.proofUploadedAt = new Date().toISOString();
  if (params.buyerEmail && !order.buyerEmail) {
    order.buyerEmail = params.buyerEmail;
  }
  order.updatedAt = new Date().toISOString();

  if (order.financialStatus === 'created') {
    order.financialStatus = 'pending';
  }

  savePersistedOrders(allOrders);

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId: order.id,
    sellerId: order.sellerId,
    action: 'proof_uploaded',
    actor: params.sellerId ? `seller:${params.sellerId}` : `buyer:${params.buyerSessionId}`,
    details: { proofUrl: params.proofUrl },
    timestamp: new Date().toISOString(),
  });

  return { success: true, order };
}

function confirmOrder(params, confirmation) {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId || o.publicId === params.orderId);

  if (!order) {
    return { success: false, error: 'Pedido não encontrado.' };
  }

  if (order.sellerId !== params.sellerId) {
    return { success: false, error: 'Operação não autorizada. Este pedido pertence a outro vendedor.' };
  }

  if (order.financialStatus === 'confirmed') {
    return { success: true, order };
  }

  if (!canTransitionFinancialStatus(order.financialStatus, 'confirmed')) {
    return {
      success: false,
      error: `Transição inválida de ${order.financialStatus} para confirmed.`,
    };
  }

  order.financialStatus = 'confirmed';
  order.confirmedAt = new Date().toISOString();
  order.confirmedBy = confirmation.confirmedBy;
  order.auditJustification = params.justification || confirmation.defaultJustification;
  order.updatedAt = new Date().toISOString();

  const deliveryResult = buildDeliveryPayload(order);
  order.deliveryStatus = deliveryResult.deliveryStatus;
  order.deliveryPayload = deliveryResult.deliveryPayload;

  savePersistedOrders(allOrders);

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId: order.id,
    sellerId: params.sellerId,
    action: confirmation.auditAction,
    actor: confirmation.actor,
    details: {
      confirmedBy: order.confirmedBy,
      justification: order.auditJustification,
    },
    timestamp: order.confirmedAt,
  });

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId: order.id,
    sellerId: params.sellerId,
    action: 'delivery_released',
    actor: `system`,
    details: {
      deliveryStatus: order.deliveryStatus,
      deliveryType: order.deliveryPayload?.type,
    },
    timestamp: new Date().toISOString(),
  });

  return { success: true, order };
}

export function confirmOrderManual(params) {
  return confirmOrder(params, {
    confirmedBy: `manual_seller:${params.sellerId}`,
    defaultJustification: 'Conferência bancária no extrato pelo vendedor',
    auditAction: 'manual_confirmed',
    actor: `seller:${params.sellerId}`,
  });
}

/**
 * Registra o e-mail do comprador no pedido (fonte: cartão de pagamento,
 * comprovante ou gateway). Acesso: a própria sessão do comprador ou o
 * sistema (webhook do gateway capturando o e-mail do pagador).
 */
export function updateOrderEmail(params) {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId || o.publicId === params.orderId);

  if (!order) {
    return { success: false, error: 'Pedido não encontrado.' };
  }

  if (params.buyerSessionId && order.buyerSessionId !== params.buyerSessionId) {
    return { success: false, error: 'Acesso não autorizado ao pedido.' };
  }

  order.buyerEmail = params.email;
  order.updatedAt = new Date().toISOString();

  savePersistedOrders(allOrders);

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId: order.id,
    sellerId: order.sellerId,
    action: 'buyer_email_registered',
    actor: params.actor || `buyer:${order.buyerSessionId}`,
    details: { email: params.email },
    timestamp: new Date().toISOString(),
  });

  return { success: true, order };
}

export function confirmOrderWebhook(params) {
  const provider = params.provider || 'generic';
  return confirmOrder(params, {
    confirmedBy: `webhook:${provider}`,
    defaultJustification: `Pagamento confirmado por webhook (${provider}).`,
    auditAction: 'webhook_confirmed',
    actor: `webhook:${provider}`,
  });
}

function buildDeliveryPayload(order) {
  const delCfg = order.metadata?.deliveryConfig;

  if (!delCfg) {
    return {
      deliveryStatus: 'delivered',
      deliveryPayload: {
        type: 'instructions',
        instructions: 'Pagamento confirmado! O vendedor entrará em contato com mais detalhes de entrega.',
        unlockedAt: new Date().toISOString(),
      },
    };
  }

  switch (delCfg.type) {
    case 'digital_file':
      return {
        deliveryStatus: 'delivered',
        deliveryPayload: {
          type: 'digital_file',
          fileUrl: delCfg.digitalFile?.fileUrl,
          fileName: delCfg.digitalFile?.fileName || 'produto.pdf',
          unlockedAt: new Date().toISOString(),
        },
      };
    case 'external_url':
      return {
        deliveryStatus: 'delivered',
        deliveryPayload: {
          type: 'external_url',
          externalUrl: delCfg.externalUrl?.url,
          unlockedAt: new Date().toISOString(),
        },
      };
    case 'instructions':
      return {
        deliveryStatus: 'delivered',
        deliveryPayload: {
          type: 'instructions',
          instructions: delCfg.instructionsText || 'Pagamento confirmado com sucesso!',
          unlockedAt: new Date().toISOString(),
        },
      };
    case 'checkout_handled':
      return {
        deliveryStatus: 'delivered',
        deliveryPayload: {
          type: 'checkout_handled',
          instructions: 'Acesso e entrega enviados diretamente pela página oficial de pagamento.',
          unlockedAt: new Date().toISOString(),
        },
      };
    case 'manual_seller':
    default:
      return {
        deliveryStatus: 'pending_delivery',
        deliveryPayload: {
          type: 'manual_seller',
          instructions: 'Pagamento confirmado. O vendedor enviará seu produto diretamente.',
          unlockedAt: new Date().toISOString(),
        },
      };
  }
}

export function releaseTrustDelivery(params) {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId || o.publicId === params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };
  if (params.buyerSessionId && order.buyerSessionId !== params.buyerSessionId) return { success: false, error: 'Acesso não autorizado ao pedido.' };
  if (!order.metadata?.trustModeEnabled || order.method !== 'pix_manual') return { success: false, released: false, order };
  if (order.deliveryStatus === 'delivered' && order.deliveryPayload?.fileUrl) return { success: true, released: false, alreadyDelivered: true, order };
  const deliveryResult = buildDeliveryPayload(order);
  if (deliveryResult.deliveryPayload?.type !== 'digital_file' || !deliveryResult.deliveryPayload.fileUrl) return { success: false, error: 'Arquivo digital não configurado.' };
  order.deliveryStatus = 'delivered';
  order.deliveryPayload = deliveryResult.deliveryPayload;
  order.metadata = { ...order.metadata, trustDeliveredAt: new Date().toISOString() };
  order.updatedAt = new Date().toISOString();
  savePersistedOrders(allOrders);
  appendAuditLog({ id: `aud_${Date.now()}_${Math.random().toString(36).substring(2,6)}`, orderId: order.id, sellerId: order.sellerId, action: 'trust_delivery_released', actor: 'system', details: { deliveryType: 'digital_file', financialStatus: order.financialStatus }, timestamp: order.updatedAt });
  return { success: true, released: true, order };
}

export function recordOrderEvent(params) {
  const order = getOrderById(params.orderId);
  if (!order) return null;
  const log = { id: `aud_${Date.now()}_${Math.random().toString(36).substring(2,6)}`, orderId: order.id, sellerId: order.sellerId, action: params.action, actor: params.actor || 'system', details: params.details || {}, timestamp: new Date().toISOString() };
  appendAuditLog(log);
  return log;
}

export function reprocessDelivery(params) {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId);

  if (!order) return { success: false, error: 'Pedido não encontrado.' };
  if (order.sellerId !== params.sellerId) {
    return { success: false, error: 'Acesso não autorizado.' };
  }
  if (order.financialStatus !== 'confirmed') {
    return { success: false, error: 'Apenas pedidos confirmados podem ter a entrega reprocessada.' };
  }

  const deliveryResult = buildDeliveryPayload(order);
  order.deliveryStatus = deliveryResult.deliveryStatus;
  order.deliveryPayload = deliveryResult.deliveryPayload;
  order.updatedAt = new Date().toISOString();

  savePersistedOrders(allOrders);
  return { success: true, order };
}

export function cancelOrder(params) {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId);

  if (!order) return { success: false, error: 'Pedido não encontrado.' };
  if (order.sellerId !== params.sellerId) {
    return { success: false, error: 'Acesso não autorizado.' };
  }

  // Idempotência: gateways podem reenviar o mesmo evento de cancelamento.
  if (order.financialStatus === 'cancelled') {
    return { success: true, order };
  }

  order.financialStatus = 'cancelled';
  if (order.deliveryStatus === 'delivered') {
    order.deliveryStatus = 'revoked';
  }
  order.updatedAt = new Date().toISOString();

  savePersistedOrders(allOrders);

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId: order.id,
    sellerId: params.sellerId,
    action: 'order_cancelled',
    actor: `seller:${params.sellerId}`,
    details: { reason: params.reason },
    timestamp: new Date().toISOString(),
  });

  return { success: true, order };
}

export function refundOrder(params) {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId || o.publicId === params.orderId);

  if (!order) return { success: false, error: 'Pedido não encontrado.' };
  if (params.sellerId && order.sellerId !== params.sellerId) {
    return { success: false, error: 'Acesso não autorizado.' };
  }
  if (order.financialStatus === 'refunded') {
    return { success: true, order };
  }
  if (!canTransitionFinancialStatus(order.financialStatus, 'refunded')) {
    return {
      success: false,
      error: `Transição inválida de ${order.financialStatus} para refunded.`,
    };
  }

  order.financialStatus = 'refunded';
  order.deliveryStatus = 'revoked';
  order.refundedAt = new Date().toISOString();
  order.updatedAt = new Date().toISOString();

  savePersistedOrders(allOrders);

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId: order.id,
    sellerId: order.sellerId,
    action: 'order_refunded',
    actor: params.actor || 'webhook',
    details: { reason: params.reason },
    timestamp: order.refundedAt,
  });

  return { success: true, order };
}

export function getAuditLogsForOrder(orderId) {
  const logs = getPersistedAuditLogs();
  return logs.filter((l) => l.orderId === orderId);
}

// ---------------------------------------------------------------------------
// Camada assíncrona durável (Pacote 2)
// A API usa estas funções para que pedidos sobrevivam a cold starts e a
// diferentes lambdas na Vercel. Os testes/consumidores legados continuam
// podendo usar as funções síncronas acima.
// ---------------------------------------------------------------------------

function registerOrderInMemory(order) {
  if (!order?.id) return;
  memoryOrders.set(order.id, order);
}

async function persistNewAuditLogs(orderId, beforeIds) {
  const fresh = getAuditLogsForOrder(orderId).filter((log) => !beforeIds.has(log.id));
  if (fresh.length > 0) {
    await appendOrderEvents(fresh);
  }
  return fresh;
}

function auditIdSet(orderId) {
  return new Set(getAuditLogsForOrder(orderId).map((log) => log.id));
}

export async function createOrderAsync(params) {
  const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();

  // Idempotência entre lambdas: procura antes no backend durável.
  const durableExisting = await findPendingOrder({
    slug: params.slug,
    buyerSessionId: params.buyerSessionId,
    productName: params.productName,
    sinceIso: fifteenMinutesAgo,
  });

  if (durableExisting) {
    registerOrderInMemory(durableExisting);
    if (durableExisting.method !== params.method) {
      durableExisting.method = params.method;
      durableExisting.updatedAt = new Date().toISOString();
      await persistOrder(durableExisting);
    }
    return durableExisting;
  }

  const before = new Set();
  const order = createOrder(params);
  await persistOrder(order);
  await persistNewAuditLogs(order.id, before);
  return order;
}

export async function getOrderByIdAsync(ref) {
  // Backend durável é a fonte de verdade quando configurado.
  const remote = await loadOrder(ref);
  if (remote.order) {
    registerOrderInMemory(remote.order);
    return remote.order;
  }
  return getOrderById(ref);
}

export async function getOrdersBySellerAsync(sellerId) {
  const remote = await listOrdersBySeller(sellerId);
  if (remote.orders && remote.orders.length > 0) {
    remote.orders.forEach(registerOrderInMemory);
    return remote.orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  return getOrdersBySeller(sellerId);
}

export async function attachProofToOrderAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };

  const before = auditIdSet(order.id);
  const result = attachProofToOrder({ ...params, orderId: order.id });
  if (result.success) {
    await persistOrder(result.order);
    await persistNewAuditLogs(order.id, before);
  }
  return result;
}

export async function updateOrderEmailAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };

  const before = auditIdSet(order.id);
  const result = updateOrderEmail({ ...params, orderId: order.id });
  if (result.success) {
    await persistOrder(result.order);
    await persistNewAuditLogs(order.id, before);
  }
  return result;
}

export async function confirmOrderManualAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };

  const before = auditIdSet(order.id);
  const result = confirmOrderManual({ ...params, orderId: order.id });
  if (result.success) {
    await persistOrder(result.order);
    await persistNewAuditLogs(order.id, before);
  }
  return result;
}

export async function confirmOrderWebhookAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };

  const before = auditIdSet(order.id);
  const result = confirmOrderWebhook({ ...params, orderId: order.id });
  if (result.success) {
    await persistOrder(result.order);
    await persistNewAuditLogs(order.id, before);
  }
  return result;
}

export async function reprocessDeliveryAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };

  const before = auditIdSet(order.id);
  const result = reprocessDelivery({ ...params, orderId: order.id });
  if (result.success) {
    await persistOrder(result.order);
    await persistNewAuditLogs(order.id, before);
  }
  return result;
}

export async function cancelOrderAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };

  const before = auditIdSet(order.id);
  const result = cancelOrder({ ...params, orderId: order.id });
  if (result.success) {
    await persistOrder(result.order);
    await persistNewAuditLogs(order.id, before);
  }
  return result;
}

export async function refundOrderAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };

  const before = auditIdSet(order.id);
  const result = refundOrder({ ...params, orderId: order.id });
  if (result.success) {
    await persistOrder(result.order);
    await persistNewAuditLogs(order.id, before);
  }
  return result;
}

export async function releaseTrustDeliveryAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return { success: false, error: 'Pedido não encontrado.' };
  const before = auditIdSet(order.id);
  const result = releaseTrustDelivery({ ...params, orderId: order.id });
  if (result.success && result.released) { await persistOrder(result.order); await persistNewAuditLogs(order.id, before); }
  return result;
}

export async function recordOrderEventAsync(params) {
  const order = await getOrderByIdAsync(params.orderId);
  if (!order) return null;
  const before = auditIdSet(order.id);
  const log = recordOrderEvent({ ...params, orderId: order.id });
  await persistNewAuditLogs(order.id, before);
  return log;
}

export async function getAuditLogsForOrderAsync(orderId) {
  const durable = await listOrderEvents(orderId);
  const local = getAuditLogsForOrder(orderId);

  const byId = new Map();
  for (const log of [...durable, ...local]) {
    if (log?.id) byId.set(log.id, log);
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(a.timestamp).localeCompare(String(b.timestamp))
  );
}

export function clearOrderStoreForTesting() {
  memoryOrders.clear();
  memoryAuditLogs.length = 0;
  if (typeof window !== 'undefined' && window.localStorage) {
    localStorage.removeItem(STORAGE_KEY_ORDERS);
    localStorage.removeItem(STORAGE_KEY_AUDIT);
  }
}

