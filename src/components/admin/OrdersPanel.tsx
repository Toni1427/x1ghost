import React, { useState, useEffect } from 'react';
import {
  ShoppingBag,
  CheckCircle,
  Clock,
  XCircle,
  FileText,
  DollarSign,
  Search,
  Filter,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  RotateCcw,
  Eye,
  Check,
  Play,
  Undo2,
  TrendingUp,
  PackageCheck,
  TimerOff,
} from 'lucide-react';
import type { Order, FinancialAuditLog } from '../../types';

interface OrdersPanelProps {
  userId?: string;
}

export const OrdersPanel: React.FC<OrdersPanelProps> = ({ userId = 'default_seller' }) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [stats, setStats] = useState({
    totalOrders: 0,
    pendingOrders: 0,
    confirmedOrders: 0,
    refundedOrders: 0,
    cancelledOrders: 0,
    deliveredOrders: 0,
    deliveryPendingOrders: 0,
    abandonedOrders: 0,
    totalRevenueCents: 0,
    averageTicketCents: 0,
    conversionRate: 0,
  });
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [selectedProofUrl, setSelectedProofUrl] = useState<string | null>(null);

  // Modal de Confirmação Manual
  const [confirmModalOrder, setConfirmModalOrder] = useState<Order | null>(null);
  const [justification, setJustification] = useState('Conferido no extrato bancário oficial');
  const [isConfirming, setIsConfirming] = useState(false);
  const [actionSuccessMessage, setActionSuccessMessage] = useState<string | null>(null);

  // Modal de Auditoria
  const [auditLogsOrder, setAuditLogsOrder] = useState<Order | null>(null);
  const [auditLogs, setAuditLogs] = useState<FinancialAuditLog[]>([]);

  const fetchOrders = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/payment/orders?sellerId=${userId}`, {
        headers: { 'x-user-id': userId },
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Não foi possível carregar os pedidos.');
      }
      setOrders(data.orders || []);
      if (data.stats) setStats({ ...stats, ...data.stats });
    } catch (err: any) {
      console.error('Falha ao carregar pedidos', err);
      setActionSuccessMessage(err?.message || 'Falha ao carregar pedidos.');
      setTimeout(() => setActionSuccessMessage(null), 4000);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [userId]);

  const handleConfirmManual = async () => {
    if (!confirmModalOrder) return;
    setIsConfirming(true);
    try {
      const res = await fetch('/api/payment/confirm-manual', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userId,
        },
        body: JSON.stringify({
          orderId: confirmModalOrder.id,
          sellerId: userId,
          justification,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setActionSuccessMessage(`Pedido ${confirmModalOrder.publicId} confirmado com sucesso!`);
        setConfirmModalOrder(null);
        fetchOrders();
        setTimeout(() => setActionSuccessMessage(null), 3000);
      } else {
        alert(data.error || 'Erro ao confirmar pedido.');
      }
    } catch (err: any) {
      alert(err.message || 'Erro ao confirmar pedido.');
    } finally {
      setIsConfirming(false);
    }
  };

  const handleReprocessDelivery = async (orderId: string) => {
    try {
      const res = await fetch('/api/payment/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userId,
        },
        body: JSON.stringify({ action: 'reprocess_delivery', orderId }),
      });
      if (res.ok) {
        setActionSuccessMessage('Entrega reprocessada com sucesso!');
        fetchOrders();
        setTimeout(() => setActionSuccessMessage(null), 3000);
      }
    } catch (err) {
      console.error('Erro ao reprocessar entrega', err);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!window.confirm('Tem certeza de que deseja cancelar este pedido? O acesso será revogado.')) return;
    try {
      const res = await fetch('/api/payment/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userId,
        },
        body: JSON.stringify({ action: 'cancel', orderId, reason: 'Cancelamento manual pelo vendedor' }),
      });
      if (res.ok) {
        fetchOrders();
      }
    } catch (err) {
      console.error('Erro ao cancelar pedido', err);
    }
  };

  const handleViewAuditLogs = async (order: Order) => {
    setAuditLogsOrder(order);
    try {
      const res = await fetch('/api/payment/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userId,
        },
        body: JSON.stringify({ action: 'audit_logs', orderId: order.id }),
      });
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data.logs || []);
      }
    } catch (err) {
      console.error('Erro ao buscar auditoria', err);
    }
  };

  const filteredOrders = orders.filter((o) => {
    if (filterStatus !== 'all' && o.financialStatus !== filterStatus) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        o.publicId.toLowerCase().includes(q) ||
        o.productName.toLowerCase().includes(q) ||
        o.slug.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="h-full bg-black text-slate-100 p-4 md:p-8 overflow-y-auto custom-scrollbar">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00a884]/10 border border-[#00a884]/40 text-[#00a884] text-xs font-black uppercase tracking-wider mb-2">
              <ShoppingBag className="w-3.5 h-3.5" /> GESTÃO DE VENDAS & PEDIDOS
            </div>
            <h2 className="text-2xl font-black text-white flex items-center gap-2">
              Painel de Pedidos & Pagamentos
            </h2>
            <p className="text-xs text-gray-400 mt-1">
              Consulte pedidos gerados nos atendimentos, confira comprovantes Pix e aprove liberações com auditoria completa.
            </p>
          </div>

          <button
            onClick={fetchOrders}
            disabled={isLoading}
            className="self-start sm:self-auto bg-[#1a1a1a] hover:bg-[#252525] border border-[#333] text-gray-200 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-[#00a884]' : ''}`} />
            <span>Atualizar</span>
          </button>
        </div>

        {/* Success Alert */}
        {actionSuccessMessage && (
          <div className="bg-[#00a884]/10 border border-[#00a884]/40 text-[#00a884] px-4 py-3 rounded-xl text-xs font-semibold flex items-center gap-2 animate-bubble">
            <CheckCircle className="w-4 h-4" />
            <span>{actionSuccessMessage}</span>
          </div>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
          <div className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-4 space-y-1 shadow-lg">
            <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">
              Total de Pedidos
            </span>
            <span className="text-2xl font-black text-white">{stats.totalOrders}</span>
          </div>

          <div className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-4 space-y-1 shadow-lg">
            <span className="text-[11px] font-bold text-amber-400 uppercase tracking-wider block flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> Aguardando
            </span>
            <span className="text-2xl font-black text-amber-400">{stats.pendingOrders}</span>
          </div>

          <div className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-4 space-y-1 shadow-lg">
            <span className="text-[11px] font-bold text-[#00a884] uppercase tracking-wider block flex items-center gap-1">
              <CheckCircle className="w-3.5 h-3.5" /> Confirmados
            </span>
            <span className="text-2xl font-black text-[#00a884]">{stats.confirmedOrders}</span>
          </div>

          <div className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-4 space-y-1 shadow-lg">
            <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider block flex items-center gap-1">
              <DollarSign className="w-3.5 h-3.5" /> Receita Aprovada
            </span>
            <span className="text-xl md:text-2xl font-black text-emerald-400">
              R$ {(stats.totalRevenueCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        {/* Filters and Search */}
        <div className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por ID, produto ou slug..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3.5 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#00a884]"
            />
          </div>

          <div className="flex items-center gap-1.5 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
            {['all', 'pending', 'confirmed', 'cancelled'].map((st) => (
              <button
                key={st}
                onClick={() => setFilterStatus(st)}
                className={`text-xs py-1.5 px-3 rounded-xl font-bold whitespace-nowrap transition-all ${
                  filterStatus === st
                    ? 'bg-[#00a884] text-white shadow-sm'
                    : 'bg-black border border-[#262626] text-gray-400 hover:text-white'
                }`}
              >
                {st === 'all' && 'Todos'}
                {st === 'pending' && 'Aguardando'}
                {st === 'confirmed' && 'Confirmados'}
                {st === 'cancelled' && 'Cancelados'}
              </button>
            ))}
          </div>
        </div>

        {/* Orders Table */}
        <div className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-300">
              <thead className="bg-[#141414] text-gray-400 uppercase text-[10px] tracking-wider border-b border-[#222]">
                <tr>
                  <th className="py-3 px-4">ID Pedido</th>
                  <th className="py-3 px-4">Produto & Atendimento</th>
                  <th className="py-3 px-4">Valor</th>
                  <th className="py-3 px-4">Método</th>
                  <th className="py-3 px-4">Status Pagamento</th>
                  <th className="py-3 px-4">Entrega</th>
                  <th className="py-3 px-4">Comprovante</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a1a1a]">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-gray-500 text-xs">
                      Nenhum pedido encontrado para os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((order) => {
                    const isConfirmed = order.financialStatus === 'confirmed';
                    const isPending = order.financialStatus === 'pending';
                    const isCancelled = order.financialStatus === 'cancelled';

                    return (
                      <tr key={order.id} className="hover:bg-[#121212] transition-colors">
                        <td className="py-3.5 px-4 font-mono font-bold text-white">
                          <div>{order.publicId}</div>
                          <div className="text-[10px] text-gray-500 font-sans">
                            {new Date(order.createdAt).toLocaleDateString('pt-BR', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-white">{order.productName}</div>
                          <div className="text-[11px] text-gray-400">/c/{order.slug}</div>
                        </td>

                        <td className="py-3.5 px-4 font-black text-[#00a884]">
                          {order.amountFormatted}
                        </td>

                        <td className="py-3.5 px-4">
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#1f1f1f] text-gray-200 border border-[#2a2a2a] uppercase font-bold">
                            {order.method === 'pix_manual' ? 'Pix Manual' : 'Checkout Externo'}
                          </span>
                        </td>

                        <td className="py-3.5 px-4">
                          {isConfirmed ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#00a884] bg-[#00a884]/10 border border-[#00a884]/30 px-2 py-0.5 rounded-full">
                              <CheckCircle className="w-3 h-3" /> Pago
                            </span>
                          ) : isPending ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-400 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded-full">
                              <Clock className="w-3 h-3" /> Aguardando
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-400 bg-gray-500/10 border border-gray-500/30 px-2 py-0.5 rounded-full">
                              <XCircle className="w-3 h-3" /> Cancelado
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          {order.deliveryStatus === 'delivered' ? (
                            <span className="text-[#00a884] font-semibold text-[11px] flex items-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5" /> Liberado
                            </span>
                          ) : order.deliveryStatus === 'revoked' ? (
                            <span className="text-red-400 font-semibold text-[11px]">Revogado</span>
                          ) : (
                            <span className="text-gray-500 text-[11px]">Bloqueado</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          {order.proofUrl ? (
                            <button
                              onClick={() => setSelectedProofUrl(order.proofUrl || null)}
                              className="text-xs text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1 underline underline-offset-2"
                            >
                              <FileText className="w-3 h-3" /> Ver Comprovante
                            </button>
                          ) : (
                            <span className="text-gray-600 text-[11px]">—</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                          {/* Confirmar Manualmente */}
                          {isPending && (
                            <button
                              onClick={() => {
                                setConfirmModalOrder(order);
                                setJustification('Conferência bancária realizada no extrato oficial');
                              }}
                              className="bg-[#00a884] hover:bg-[#008f6f] text-white px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm"
                            >
                              Confirmar Pix
                            </button>
                          )}

                          {/* Reprocessar Entrega */}
                          {isConfirmed && (
                            <button
                              onClick={() => handleReprocessDelivery(order.id)}
                              title="Reprocessar entrega de conteúdo"
                              className="bg-[#1f1f1f] hover:bg-[#2a2a2a] text-gray-300 px-2 py-1.5 rounded-lg text-xs transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* Ver Auditoria */}
                          <button
                            onClick={() => handleViewAuditLogs(order)}
                            title="Ver histórico de auditoria"
                            className="bg-[#1f1f1f] hover:bg-[#2a2a2a] text-gray-400 hover:text-white px-2 py-1.5 rounded-lg text-xs transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {/* Cancelar */}
                          {isPending && (
                            <button
                              onClick={() => handleCancelOrder(order.id)}
                              title="Cancelar pedido"
                              className="bg-[#1f1f1f] hover:bg-red-500/20 text-gray-400 hover:text-red-400 px-2 py-1.5 rounded-lg text-xs transition-colors"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal: Confirmação Manual de Pagamento */}
        {confirmModalOrder && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-bubble">
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-2xl shadow-2xl max-w-md w-full p-6 text-slate-100 space-y-4">
              <div className="flex items-center gap-2 text-[#00a884] font-black text-base">
                <ShieldCheck className="w-5 h-5" />
                <span>Confirmar Pagamento Manualmente</span>
              </div>

              <div className="bg-black/60 border border-[#262626] rounded-xl p-3 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-gray-400">Pedido:</span>
                  <span className="font-mono font-bold text-white">{confirmModalOrder.publicId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Produto:</span>
                  <span className="font-semibold text-white">{confirmModalOrder.productName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">Valor a confirmar:</span>
                  <span className="font-black text-[#00a884]">{confirmModalOrder.amountFormatted}</span>
                </div>
              </div>

              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-xs text-amber-300 space-y-1">
                <p className="font-bold flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>Atenção e Auditoria:</span>
                </p>
                <p className="text-[11px] text-amber-200 leading-relaxed">
                  Confirme somente após verificar o crédito real no extrato oficial do seu banco. Esta ação será registrada no log de auditoria associada ao seu usuário.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-300 mb-1">
                  Justificativa / Referência de Auditoria:
                </label>
                <input
                  type="text"
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  placeholder="Ex: Conferido no extrato bancário do Banco Inter às 14:30"
                  className="w-full bg-black border border-[#333] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00a884]"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmModalOrder(null)}
                  className="flex-1 bg-[#252525] hover:bg-[#333] text-gray-300 font-bold py-2.5 px-3 rounded-xl text-xs transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmManual}
                  disabled={isConfirming}
                  className="flex-1 bg-[#00a884] hover:bg-[#008f6f] text-white font-bold py-2.5 px-3 rounded-xl text-xs transition-colors flex items-center justify-center gap-1.5 shadow-md"
                >
                  <Check className="w-4 h-4" />
                  <span>{isConfirming ? 'Confirmando...' : 'Confirmar e Liberar'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Visualizar Comprovante */}
        {selectedProofUrl && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-2xl max-w-lg w-full p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-sm text-white flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-[#00a884]" /> Comprovante Enviado
                </h4>
                <button
                  onClick={() => setSelectedProofUrl(null)}
                  className="text-gray-400 hover:text-white text-xs font-bold px-2 py-1"
                >
                  Fechar
                </button>
              </div>
              <div className="max-h-[70vh] overflow-y-auto rounded-xl bg-black flex items-center justify-center p-2">
                {selectedProofUrl.startsWith('data:image') || selectedProofUrl.includes('http') ? (
                  <img
                    src={selectedProofUrl}
                    alt="Comprovante"
                    className="max-h-[60vh] object-contain rounded-lg"
                  />
                ) : (
                  <div className="text-center p-6 text-gray-400 text-xs">
                    Comprovante em arquivo protegido ({selectedProofUrl})
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Modal: Histórico de Auditoria */}
        {auditLogsOrder && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-2xl max-w-lg w-full p-5 space-y-3 text-slate-100">
              <div className="flex items-center justify-between border-b border-[#2a2a2a] pb-2.5">
                <h4 className="font-bold text-sm text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#00a884]" />
                  Auditoria do Pedido {auditLogsOrder.publicId}
                </h4>
                <button
                  onClick={() => setAuditLogsOrder(null)}
                  className="text-gray-400 hover:text-white text-xs font-bold"
                >
                  Fechar
                </button>
              </div>

              <div className="max-h-80 overflow-y-auto space-y-2.5 pr-1 custom-scrollbar">
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-gray-500 py-4 text-center">Nenhum evento registrado.</p>
                ) : (
                  auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="bg-black/60 border border-[#262626] p-2.5 rounded-xl text-xs space-y-1"
                    >
                      <div className="flex justify-between font-mono text-[10px] text-gray-400">
                        <span className="font-bold text-[#00a884] uppercase">{log.action}</span>
                        <span>{new Date(log.timestamp).toLocaleString('pt-BR')}</span>
                      </div>
                      <div className="text-[11px] text-gray-300">
                        <strong>Ator:</strong> {log.actor}
                      </div>
                      {log.details && (
                        <div className="text-[10px] text-gray-400 font-mono bg-[#111] p-1.5 rounded">
                          {JSON.stringify(log.details)}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

