/**
 * Estatísticas do painel de pedidos (Pacote 2).
 *
 * Fonte única para o dashboard: evita que o número de "receita" ou
 * "convertidos" seja calculado de formas diferentes no servidor e no cliente.
 * Receita considera apenas pedidos confirmados (estornados/cancelados ficam
 * fora), e o abandono usa uma janela explícita de tempo.
 */

export const ABANDONED_WINDOW_MS = 30 * 60 * 1000;

export function computeOrderStats(orders = [], options = {}) {
  const now = options.now ? new Date(options.now).getTime() : Date.now();
  const abandonedWindowMs = options.abandonedWindowMs || ABANDONED_WINDOW_MS;

  const list = Array.isArray(orders) ? orders : [];

  const isConfirmed = (o) => o?.financialStatus === 'confirmed';
  const isPending = (o) => o?.financialStatus === 'pending' || o?.financialStatus === 'created';
  const isRefunded = (o) => o?.financialStatus === 'refunded';
  const isCancelled = (o) => o?.financialStatus === 'cancelled' || o?.financialStatus === 'failed';
  const isDelivered = (o) => o?.deliveryStatus === 'delivered';
  const isAbandoned = (o) => {
    if (!isPending(o)) return false;
    const updated = new Date(o.updatedAt || o.createdAt || 0).getTime();
    if (!Number.isFinite(updated) || updated <= 0) return false;
    return now - updated >= abandonedWindowMs;
  };

  const confirmedOrders = list.filter(isConfirmed);
  const totalRevenueCents = confirmedOrders.reduce(
    (acc, order) => acc + (Number(order.amountCents) || 0),
    0
  );

  return {
    totalOrders: list.length,
    pendingOrders: list.filter(isPending).length,
    confirmedOrders: confirmedOrders.length,
    refundedOrders: list.filter(isRefunded).length,
    cancelledOrders: list.filter(isCancelled).length,
    deliveredOrders: list.filter(isDelivered).length,
    deliveryPendingOrders: list.filter((o) => isConfirmed(o) && !isDelivered(o)).length,
    abandonedOrders: list.filter(isAbandoned).length,
    totalRevenueCents,
    averageTicketCents:
      confirmedOrders.length > 0 ? Math.round(totalRevenueCents / confirmedOrders.length) : 0,
    conversionRate:
      list.length > 0 ? Math.round((confirmedOrders.length / list.length) * 1000) / 10 : 0,
  };
}
