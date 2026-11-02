import type {
  Order,
  PaymentConfig,
  DeliveryConfig,
  PaymentMethodType,
  FinancialAuditLog,
  DeliveryPayload,
} from '../types/index.ts';
import {
  formatCentsToBrl,
  canTransitionFinancialStatus,
} from './paymentValidation.ts';

const memoryOrders: Map<string, Order> = new Map();
const memoryAuditLogs: FinancialAuditLog[] = [];

const STORAGE_KEY_ORDERS = 'x1_orders_v1';
const STORAGE_KEY_AUDIT = 'x1_financial_audit_v1';

function getPersistedOrders(): Order[] {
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

function savePersistedOrders(orders: Order[]): void {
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

function getPersistedAuditLogs(): FinancialAuditLog[] {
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

function appendAuditLog(log: FinancialAuditLog): void {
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

export function generatePublicOrderId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = 'GHOST-';
  for (let i = 0; i < 5; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export interface CreateOrderParams {
  sellerId: string;
  slug: string;
  buyerSessionId: string;
  productName: string;
  amountCents: number;
  currency?: 'BRL' | 'USD' | 'EUR';
  method: PaymentMethodType;
  paymentConfig?: PaymentConfig;
  deliveryConfig?: DeliveryConfig;
  metadata?: Record<string, any>;
}

export function createOrder(params: CreateOrderParams): Order {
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
    return existing;
  }

  const orderId = `ord_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const publicId = generatePublicOrderId();
  const currency = params.currency || 'BRL';

  const newOrder: Order = {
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

export function getOrderById(orderId: string): Order | null {
  const allOrders = getPersistedOrders();
  return allOrders.find((o) => o.id === orderId || o.publicId === orderId) || null;
}

export function getOrdersBySeller(sellerId: string): Order[] {
  const allOrders = getPersistedOrders();
  return allOrders
    .filter((o) => o.sellerId === sellerId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getOrdersByBuyerSession(slug: string, buyerSessionId: string): Order[] {
  const allOrders = getPersistedOrders();
  return allOrders
    .filter((o) => o.slug === slug && o.buyerSessionId === buyerSessionId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function attachProofToOrder(params: {
  orderId: string;
  proofUrl: string;
  buyerSessionId?: string;
  sellerId?: string;
}): { success: boolean; order?: Order; error?: string } {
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

export function confirmOrderManual(params: {
  orderId: string;
  sellerId: string;
  justification: string;
}): { success: boolean; order?: Order; error?: string } {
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
  order.confirmedBy = `manual_seller:${params.sellerId}`;
  order.auditJustification = params.justification || 'Conferência bancária no extrato pelo vendedor';
  order.updatedAt = new Date().toISOString();

  const deliveryResult = buildDeliveryPayload(order);
  order.deliveryStatus = deliveryResult.deliveryStatus;
  order.deliveryPayload = deliveryResult.deliveryPayload;

  savePersistedOrders(allOrders);

  appendAuditLog({
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    orderId: order.id,
    sellerId: params.sellerId,
    action: 'manual_confirmed',
    actor: `seller:${params.sellerId}`,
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

function buildDeliveryPayload(order: Order): {
  deliveryStatus: 'delivered' | 'pending_delivery';
  deliveryPayload?: DeliveryPayload;
} {
  const delCfg: DeliveryConfig | undefined = order.metadata?.deliveryConfig;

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
          instructions: 'Acesso e entrega enviados diretamente pelo checkout oficial.',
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

export function reprocessDelivery(params: {
  orderId: string;
  sellerId: string;
}): { success: boolean; order?: Order; error?: string } {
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

export function cancelOrder(params: {
  orderId: string;
  sellerId: string;
  reason?: string;
}): { success: boolean; order?: Order; error?: string } {
  const allOrders = getPersistedOrders();
  const order = allOrders.find((o) => o.id === params.orderId);

  if (!order) return { success: false, error: 'Pedido não encontrado.' };
  if (order.sellerId !== params.sellerId) {
    return { success: false, error: 'Acesso não autorizado.' };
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

export function getAuditLogsForOrder(orderId: string): FinancialAuditLog[] {
  const logs = getPersistedAuditLogs();
  return logs.filter((l) => l.orderId === orderId);
}

export function clearOrderStoreForTesting(): void {
  memoryOrders.clear();
  memoryAuditLogs.length = 0;
  if (typeof window !== 'undefined' && window.localStorage) {
    localStorage.removeItem(STORAGE_KEY_ORDERS);
    localStorage.removeItem(STORAGE_KEY_AUDIT);
  }
}
