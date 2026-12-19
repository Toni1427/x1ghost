import React, { useState, useEffect, useCallback } from 'react';
import { authHeaders } from '../../lib/authHeaders';
import {
  Plus,
  Edit2,
  Trash2,
  Copy,
  ShoppingCart,
  FileText,
  Banknote,
  Check,
  AlertTriangle,
  CreditCard,
  RefreshCw,
} from 'lucide-react';
import { ErrorBoundary } from './ErrorBoundary';

type Agent = {
  id: string;
  seller_id: string;
  slug: string;
  product_name: string;
  description: string;
  benefits: string[];
  initial_greeting: string;
  price_cents: number;
  checkout_link: string;
  sale_mode: string;
  status: string;
  created_at: string;
  updated_at: string;
};

type Plan = {
  id: string;
  name: string;
  priceCents: number;
  priceFormatted: string;
  interval: string;
  activeAgentsLimit: number;
  description: string;
};

type Subscription = {
  hasActiveSubscription: boolean;
  plan: string | null;
  status: string | null;
  activeAgentsLimit: number;
  activeAgentsCount: number;
  canCreateMore: boolean;
  reason: string | null;
  currentPeriodEnd: string | null;
  plans: Plan[];
};

type AgentsPanelProps = {
  userId: string;
  selectedSlug?: string;
  onSelectAgent?: (slug: string) => void;
  onAgentCreated?: (slug: string) => void;
  onAgentDeleted?: (slug: string) => void;
};

export const AgentsPanel: React.FC<AgentsPanelProps> = ({ userId, selectedSlug, onSelectAgent, onAgentCreated, onAgentDeleted }) => {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [openCreate, setOpenCreate] = useState(false);
  const [openEdit, setOpenEdit] = useState(false);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [snack, setSnack] = useState<{ message: string; severity: 'success' | 'error' } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Agent | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [subscriptionLoading, setSubscriptionLoading] = useState(true);

  const sellerHeaders = async (extra: Record<string, string> = {}) => ({
    ...(await authHeaders(userId)),
    Accept: 'application/json',
    ...extra,
  });

  // Garante que benefits seja sempre um array (defensiva contra dados antigos no Supabase)
  const normalizeAgent = (agent: any): Agent => ({
    id: agent.id,
    seller_id: agent.seller_id,
    slug: agent.slug,
    product_name: agent.product_name || '',
    description: agent.description || '',
    benefits: Array.isArray(agent.benefits) ? agent.benefits : [],
    initial_greeting: agent.initial_greeting || '',
    price_cents: Number(agent.price_cents) || 0,
    checkout_link: agent.checkout_link || '',
    sale_mode: agent.sale_mode || 'external',
    status: agent.status || 'active',
    created_at: agent.created_at || new Date().toISOString(),
    updated_at: agent.updated_at || new Date().toISOString(),
  });

  const formatDateBR = (iso: string | null) => {
    if (!iso) return '-';
    try {
      return new Date(iso).toLocaleDateString('pt-BR');
    } catch {
      return '-';
    }
  };

  const activeAgentsCount = agents.filter((a) => a.status === 'active').length;

  const fetchAgents = useCallback(async () => {
    if (!userId) {
      setError('Usuário não identificado. Faça login novamente.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/agents', {
        headers: await sellerHeaders(),
      });
      if (!res.ok) throw new Error('Não foi possível carregar os agentes.');
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setAgents(list.map(normalizeAgent));
    } catch (err: any) {
      const msg = err?.message || 'Erro ao carregar agentes.';
      setError(msg);
      setSnack({ message: msg, severity: 'error' });
    } finally {
      setLoading(false);
    }
  }, [userId]);

  const fetchSubscription = useCallback(async () => {
    if (!userId) {
      setSubscriptionLoading(false);
      return;
    }
    setSubscriptionLoading(true);
    try {
      const res = await fetch('/api/agents/subscription', {
        headers: await sellerHeaders(),
      });
      if (!res.ok) {
        // Sem backend de assinatura configurado ainda: segue sem bloqueio.
        setSubscription(null);
        return;
      }
      const data = await res.json();
      setSubscription(data);
    } catch (err) {
      console.warn('[AgentsPanel] Falha ao carregar assinatura:', err);
      setSubscription(null);
    } finally {
      setSubscriptionLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchAgents();
    fetchSubscription();
  }, [fetchAgents, fetchSubscription]);

  const showSnack = (message: string, severity: 'success' | 'error') => {
    setSnack({ message, severity });
    setTimeout(() => setSnack(null), 4000);
  };

  const canCreateMore = subscription?.canCreateMore ?? true;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const form = new FormData(e.currentTarget as HTMLFormElement);
      const body = {
        slug: form.get('slug'),
        product_name: form.get('product_name'),
        description: form.get('description') || '',
        benefits: (form.get('benefits') || '')
          .toString()
          .split(',')
          .map((b) => b.trim())
          .filter(Boolean),
        initial_greeting: form.get('initial_greeting'),
        price_cents: Number(form.get('price_cents')),
        checkout_link: form.get('checkout_link'),
        sale_mode: (form.get('sale_mode') || 'external') as 'external' | 'direct',
        status: 'active',
      };

      if (!body.slug || !body.product_name || !body.initial_greeting || !body.checkout_link) {
        throw new Error('Preencha todos os campos obrigatórios.');
      }

      // Bloqueia localmente se já atingiu o limite do plano (evita chamada inútil).
      if (!canCreateMore) {
        throw new Error(
          `Seu plano permite até ${subscription?.activeAgentsLimit} agente ativo. Faça upgrade para criar mais.`
        );
      }

      const res = await fetch('/api/agents', {
        method: 'POST',
        headers: await sellerHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Não foi possível criar o agente.');
      }

      setOpenCreate(false);
      showSnack('Agente criado com sucesso.', 'success');
      if (data?.slug) onAgentCreated?.(data.slug);
      fetchAgents();
      fetchSubscription();
    } catch (err: any) {
      showSnack(err?.message || 'Erro ao criar agente.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAgent) return;
    setSaving(true);
    try {
      const form = new FormData(e.currentTarget as HTMLFormElement);
      const body = {
        product_name: form.get('product_name'),
        description: form.get('description') || '',
        benefits: (form.get('benefits') || '')
          .toString()
          .split(',')
          .map((b) => b.trim())
          .filter(Boolean),
        initial_greeting: form.get('initial_greeting'),
        price_cents: Number(form.get('price_cents')),
        checkout_link: form.get('checkout_link'),
        sale_mode: (form.get('sale_mode') || 'external') as 'external' | 'direct',
        status: editingAgent.status,
        slug: editingAgent.slug,
      };

      const res = await fetch(`/api/agents/${editingAgent.id}`, {
        method: 'PATCH',
        headers: await sellerHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Não foi possível atualizar o agente.');
      }

      setOpenEdit(false);
      setEditingAgent(null);
      showSnack('Agente atualizado com sucesso.', 'success');
      fetchAgents();
      fetchSubscription();
    } catch (err: any) {
      showSnack(err?.message || 'Erro ao atualizar agente.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (agent: Agent) => {
    // Não permite ligar se não há plano ativo e o agente está desligado.
    if (agent.status !== 'active' && !subscription?.hasActiveSubscription) {
      showSnack(
        'Você não tem um plano ativo. Assine o Essencial ou Profissional para ligar agentes.',
        'error'
      );
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/agents/${agent.id}/toggle`, {
        method: 'POST',
        headers: await sellerHeaders({ 'Content-Type': 'application/json' }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Não foi possível alterar o status.');
      }

      showSnack(data.message || 'Status alterado.', 'success');
      fetchAgents();
      fetchSubscription();
    } catch (err: any) {
      showSnack(err?.message || 'Erro ao alterar status.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConfirm = (agent: Agent) => {
    setDeleteTarget(agent);
  };

  const handleDeleteCancel = () => {
    setDeleteTarget(null);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const agent = deleteTarget;
    setSaving(true);
    try {
      const res = await fetch(`/api/agents/${agent.id}`, {
        method: 'DELETE',
        headers: await sellerHeaders({ 'Content-Type': 'application/json' }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Não foi possível excluir o agente.');
      }

      setDeleteTarget(null);
      showSnack('Agente excluído.', 'success');
      onAgentDeleted?.(agent.slug);
      fetchAgents();
      fetchSubscription();
    } catch (err: any) {
      setDeleteTarget(null);
      showSnack(err?.message || 'Erro ao excluir agente.', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Link público sempre no domínio oficial (preview da Vercel é protegido).
  const publicLink = (slug: string) => `https://x1ghost.com/c/${slug}`;

  const selectedPlan = subscription?.plans?.find((p) => p.id === subscription?.plan);
  const hasActiveSubscription = Boolean(subscription?.hasActiveSubscription);

  // Tela de assinatura: exibida quando o vendedor não tem plano ativo.
  if (!hasActiveSubscription && !subscriptionLoading) {
    const reasonLabel: Record<string, string> = {
      sem_plano: 'Você ainda não possui um plano ativo.',
      cancelado: 'Sua assinatura foi cancelada.',
      vencido: 'Sua assinatura expirou.',
      inativo: 'Sua assinatura está inativa.',
    };

    return (
      <ErrorBoundary fallback={
        <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-black text-slate-300">
          <div className="bg-[#dc2626]/10 border border-[#dc2626]/30 rounded-2xl p-8 max-w-md w-full">
            <h2 className="text-xl font-bold text-white mb-2">Não foi possível carregar a assinatura</h2>
            <p className="text-sm text-slate-400 mb-6">{error || 'Erro inesperado.'}</p>
            <button
              onClick={() => {
                setError(null);
                fetchSubscription();
              }}
              className="bg-[#00FF00] text-black px-4 py-2 rounded-xl font-bold hover:bg-[#33FF33] transition-colors"
            >
              Tentar novamente
            </button>
          </div>
        </div>
      }>
        <div className="h-full bg-black text-slate-100 p-4 md:p-8 overflow-y-auto">
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00a884]/10 border border-[#00a884]/40 text-[#00a884] text-xs font-black uppercase tracking-wider mb-2">
                  ASSINATURA NECESSÁRIA
                </div>
                <h2 className="text-2xl font-black text-white flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-[#00FF00]" />
                  Assine um plano para criar agentes
                </h2>
                <p className="text-xs text-gray-400 mt-1">
                  {reasonLabel[subscription?.reason || 'sem_plano']}
                </p>
              </div>
            </div>

            <div className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-8 text-center">
              <AlertTriangle className="w-10 h-10 text-[#fbbf24] mx-auto mb-4" />
              <h3 className="font-bold text-white mb-2">Sem plano ativo</h3>
              <p className="text-gray-400 mb-6">
                Sem uma assinatura ativa, seus agentes existentes ficam pausados e
                não é possível criar novos agentes. Escolha um plano abaixo:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
                {(subscription?.plans || []).map((plan) => (
                  <button
                    key={plan.id}
                    onClick={() => {
                      const url = plan.id === 'profissional'
                        ? 'https://pay.cakto.com.br/32pzxi6_1488349'
                        : 'https://pay.cakto.com.br/hf2k6sw_1488322';
                      showSnack(
                        `Acesse a página de pagamento do plano ${plan.name} para concluir a assinatura.`,
                        'success'
                      );
                      if (typeof window !== 'undefined') window.open(url, '_blank');
                    }}
                    className="flex flex-col items-center p-4 rounded-xl border border-[#262626] bg-[#0a0a0a] hover:border-[#00FF00]/50 transition-colors"
                  >
                    <div className="text-[#00FF00] font-bold mb-1">
                      {plan.priceFormatted}
                    </div>
                    <div className="text-[10px] text-gray-500 mb-2">
                      {plan.interval === 'month' ? '/mês' : ''}
                    </div>
                    <div className="text-xs font-medium text-white mb-1">
                      {plan.activeAgentsLimit} agente{plan.activeAgentsLimit > 1 ? 's' : ''} ativo{' '}
                    </div>
                    <div className="text-[10px] text-gray-400">
                      {plan.description}
                    </div>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-gray-500">
                Após o pagamento aprovado, a assinatura é ativada automaticamente. Use o mesmo e-mail da sua conta do X1 Ghost.
              </p>
            </div>
          </div>
        </div>
      </ErrorBoundary>
    );
  }

  // Tela de erro amigável quando algo falhou ao carregar
  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-black text-slate-300">
        <div className="bg-[#dc2626]/10 border border-[#dc2626]/30 rounded-2xl p-8 max-w-md w-full">
          <div className="w-10 h-10 rounded-full bg-[#dc2626]/20 flex items-center justify-center mx-auto mb-4 text-[#dc2626]">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.859-3.207l-.309-.767a2 2 0 0 0-1.859-2.224l-2.302-1.535a2 2 0 0 0-2.302 0l-2.302 1.535a2 2 0 0 0-1.859 2.224l-.309.767c-.643 1.54.319 3.207 1.859 3.207z" />
            </svg>
          </div>
          <h2 className="text-xl font-bold text-white mb-2">Não foi possível carregar os agentes</h2>
          <p className="text-sm text-slate-400 mb-6">{error}</p>
          <button
            onClick={() => {
              setError(null);
              fetchAgents();
            }}
            className="bg-[#00FF00] text-black px-4 py-2 rounded-xl font-bold hover:bg-[#33FF33] transition-colors"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  if (loading || subscriptionLoading) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-[#00FF00]/30 border-t-[#00FF00] rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <ErrorBoundary fallback={
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-black text-slate-300">
        <div className="bg-[#dc2626]/10 border border-[#dc2626]/30 rounded-2xl p-8 max-w-md w-full">
          <div className="w-10 h-10 rounded-full bg-[#dc2626]/20 flex items-center justify-center mx-auto mb-4 text-[#dc2626]">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.859-3.207l-.309-.767a2 2 0 0 0-1.859-2.224l-2.302-1.535a2 2 0 0 0-2.302 0l-2.302 1.535a2 2 0 0 0-1.859 2.224l-.309.767c-.643 1.54.319 3.207 1.859 3.207z" />
            </svg>
          </div>
          <h2 className="text-xl font-bold text-white mb-2">Ops, esta aba teve um erro</h2>
          <p className="text-sm text-slate-400 mb-6">
            Algo inesperado aconteceu ao renderizar Meus Agentes.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="bg-[#00FF00] text-black px-4 py-2 rounded-xl font-bold hover:bg-[#33FF33] transition-colors"
          >
            Recarregar página
          </button>
        </div>
      </div>
    }>
      <div className="h-full bg-black text-slate-100 p-4 md:p-8 overflow-y-auto">
        <div className="max-w-5xl mx-auto space-y-6">

          {/* Header com controle de plano */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00a884]/10 border border-[#00a884]/40 text-[#00a884] text-xs font-black uppercase tracking-wider mb-2">
                MEUS AGENTES
              </div>
              <h2 className="text-2xl font-black text-white flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-[#00FF00]" />
                Gestão de Agentes de Vendas
              </h2>
              <p className="text-xs text-gray-400 mt-1">
                Cada agente tem seu próprio link público{' '}
                <code className="bg-[#1a1a1a] px-1.5 py-0.5 rounded text-[#00FF00] text-[10px]">
                  {`/c/<slug>`}
                </code>
                .
              </p>
            </div>

            {/* Cartão de plano */}
            <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl border bg-[#0a0a0a] text-sm">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4" />
                <span className="font-bold text-white">
                  {selectedPlan ? selectedPlan.name : 'Sem plano'}
                </span>
                {subscription?.status && (
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase ${
                      subscription.status === 'active'
                        ? 'bg-[#00a884]/10 text-[#00a884] border border-[#00a884]/30'
                        : 'bg-[#dc2626]/10 text-[#dc2626] border border-[#dc2626]/30'
                    }`}
                  >
                    {subscription.status === 'active' ? 'Ativo' : 'Inativo'}
                  </span>
                )}
              </div>
              {subscription?.currentPeriodEnd && (
                <span className="text-gray-400">
                  Vence: {formatDateBR(subscription.currentPeriodEnd)}
                </span>
              )}
              {subscription?.hasActiveSubscription && subscription?.canCreateMore === false && (
                <button
                  onClick={() => {
                    const url = 'https://pay.cakto.com.br/32pzxi6_1488349';
                    showSnack('Acesse a página de pagamento para fazer upgrade do seu plano.', 'success');
                    if (typeof window !== 'undefined') window.open(url, '_blank');
                  }}
                  className="text-[10px] font-bold text-[#00FF00] hover:underline ml-2"
                >
                  Fazer upgrade
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border bg-[#0a0a0a] text-[11px]">
              <span className="font-bold text-white">
                {activeAgentsCount}/{subscription?.activeAgentsLimit || 3}
              </span>
              <span className="text-gray-400">agentes ativos</span>
              {!canCreateMore && (
                <span className="text-[#dc2626] font-bold">Limite atingido</span>
              )}
            </div>

            <button
              onClick={() => setOpenCreate(true)}
              disabled={saving || !canCreateMore}
              className={`flex items-center gap-2 bg-[#00FF00] text-black hover:bg-[#33FF33] font-bold rounded-xl px-4 py-2 text-sm transition-all disabled:opacity-60 ${
                saving || !canCreateMore ? 'opacity-60 cursor-not-allowed' : ''
              }`}
            >
              <Plus className="w-4 h-4" />
              {canCreateMore ? 'Novo Agente' : 'Limite atingido'}
            </button>
          </div>

          {/* Aviso quando sem plano ativo (mesmo com agentes cadastrados) */}
          {!subscription?.hasActiveSubscription && agents.length > 0 && (
            <div className="bg-[#dc2626]/10 border border-[#dc2626]/30 rounded-xl p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-[#dc2626] flex-shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-bold text-white text-sm">Assinatura inativa</h3>
                  <p className="text-xs text-gray-400 mt-1">
                    Seus agentes existentes ficam{' '}
                    {subscription?.reason === 'sem_plano'
                      ? 'pausados porque você não tem um plano ativo.'
                      : `pausados (assinatura ${subscription?.reason ?? 'sem_plano'}).`}
                    Regularize a assinatura para reativá-los.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Lista de agentes em cartões */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {agents.length === 0 ? (
              <div className="col-span-3 bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-12 text-center">
                <FileText className="w-12 h-12 text-gray-600 mx-auto mb-3" />
                <h3 className="font-bold text-white mb-1">Nenhum agente ainda</h3>
                <p className="text-xs text-gray-400">
                  {canCreateMore
                    ? 'Clique em "Novo Agente" para criar seu primeiro atendimento de vendas.'
                    : 'Você atingiu o limite de agentes do seu plano. Faça upgrade para criar mais.'}
                </p>
              </div>
            ) : (
              agents.map((agent) => (
                <div
                  key={agent.id}
                  className="bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl overflow-hidden transition-all hover:shadow-[0_0_20px_rgba(0,255,0,0.05)] flex flex-col"
                >
                  <div className="bg-[#121212] border-b border-[#1f1f1f] px-4 py-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-white text-sm">{agent.product_name}</h3>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                          agent.status === 'active'
                            ? 'bg-[#00a884]/10 text-[#00a884] border border-[#00a884]/30'
                            : 'bg-[#dc2626]/10 text-[#dc2626] border border-[#dc2626]/30'
                        }`}
                      >
                        {agent.status === 'active' ? 'Ligado' : 'Desligado'}
                      </span>
                    </div>
                  </div>

                  <div className="px-4 py-3 space-y-3 flex-1">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-gray-400 font-mono truncate">{`/c/${agent.slug}`}</span>
                      <button
                        onClick={() => navigator.clipboard.writeText(publicLink(agent.slug))}
                        className="text-gray-400 hover:text-[#00FF00] transition-colors"
                        title="Copiar link público"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                    </div>

                    {agent.description && (
                      <p className="text-[11px] text-gray-400 line-clamp-2">
                        {agent.description}
                      </p>
                    )}

                    <div className="flex items-center justify-between text-xs text-gray-400 mb-1">
                      <span>
                        <Banknote className="w-3 h-3 inline mr-1" />
                        {agent.price_cents > 0
                          ? `R$ ${(agent.price_cents / 100).toLocaleString('pt-BR', {
                              minimumFractionDigits: 2,
                            })}`
                          : 'Grátis'}
                      </span>
                      <span>
                        <FileText className="w-3 h-3 inline mr-1" />
                        {agent.sale_mode === 'external' ? 'Checkout externo' : 'Venda direta'}
                      </span>
                    </div>

                    {agent.benefits && agent.benefits.length > 0 && (
                      <div className="flex gap-1 flex-wrap">
                        {agent.benefits.slice(0, 3).map((b, i) => (
                          <span
                            key={i}
                            className="bg-[#1a1a1a] border border-[#262626] rounded px-2 py-0.5 text-[10px] text-[#00a884]"
                          >
                            {b}
                          </span>
                        ))}
                        {agent.benefits.length > 3 && (
                          <span className="bg-[#1a1a1a] border border-[#262626] rounded px-2 py-0.5 text-[10px] text-gray-400">
                            +{agent.benefits.length - 3}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="px-4 py-3 border-t border-[#1f1f1f] bg-[#121212]">
                    <div className="flex items-center gap-2 w-full mb-2">
                      <button
                        onClick={() => handleToggle(agent)}
                        disabled={saving || (!subscription?.hasActiveSubscription && agent.status !== 'active')}
                        className={`relative inline-flex w-12 h-6 items-center rounded-full transition-colors focus:outline-none ${
                          agent.status === 'active'
                            ? 'bg-[#00FF00]'
                            : 'bg-[#333]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            agent.status === 'active' ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                      <span className={`text-[11px] font-bold ${
                        agent.status === 'active' ? 'text-[#00FF00]' : 'text-gray-500'
                      }`}>
                        {agent.status === 'active' ? 'Ativo' : 'Pausado'}
                      </span>
                    </div>

                    <div className="flex gap-1">
                      <button
                        onClick={() => onSelectAgent?.(agent.slug)}
                        disabled={saving}
                        className={`flex-1 flex items-center justify-center gap-2 text-xs font-bold border rounded-lg px-3 py-1.5 transition-colors disabled:opacity-60 ${selectedSlug === agent.slug ? 'text-black bg-[#00FF00] border-[#00FF00]' : 'text-[#00FF00] border-[#00FF00]/50 hover:border-[#00FF00]'}`}
                      >
                        {selectedSlug === agent.slug ? 'Configurando este' : 'Configurar'}
                      </button>
                      <button
                        onClick={() => {
                          setEditingAgent(agent);
                          setOpenEdit(true);
                        }}
                        disabled={saving}
                        className="flex-1 flex items-center justify-center gap-2 text-xs font-medium text-gray-300 hover:text-[#00FF00] border border-[#333] hover:border-[#00FF00] rounded-lg px-3 py-1.5 transition-colors disabled:opacity-60"
                      >
                        <Edit2 className="w-3 h-3" /> Editar
                      </button>
                      <button
                        onClick={() => handleDeleteConfirm(agent)}
                        disabled={saving}
                        className="flex items-center justify-center gap-2 text-xs font-medium text-gray-400 hover:text-[#dc2626] border border-[#333] hover:border-[#dc2626] rounded-lg px-3 py-1.5 transition-colors disabled:opacity-60"
                      >
                        <Trash2 className="w-3 h-3" /> Excluir
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

        </div>

        {/* Modal: Criar Agente */}
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center ${
            openCreate ? '' : 'hidden'
          }`}
        >
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setOpenCreate(false)} />
          <div className="relative bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-6 md:p-8 w-full max-w-md max-h-[90dvh] overflow-y-auto z-10 shadow-2xl">
            <div className="flex items-center gap-2 mb-4">
              <Plus className="w-5 h-5 text-[#00FF00]" />
              <h3 className="font-bold text-white text-lg">Novo Agente de Vendas</h3>
            </div>
            <form onSubmit={handleCreate} className="space-y-3" noValidate>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Nome do produto
                </label>
                <input
                  name="product_name"
                  required
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  placeholder="Ex: E-book Receitas Fit"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Identificador do link (slug)
                </label>
                <input
                  name="slug"
                  required
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  placeholder="Ex: receitas-fit"
                />
                <p className="text-[10px] text-gray-500 mt-1">
                  Será usado na URL {'/c/<slug>'}. Apenas letras minúsculas, números, hífen e underline.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Saudação inicial
                </label>
                <input
                  name="initial_greeting"
                  required
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  placeholder="Ex: Olá! Como posso te ajudar?"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Descrição
                </label>
                <input
                  name="description"
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  placeholder="Ex: Guia completo de receitas saudáveis"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Bônus (separados por vírgula)
                </label>
                <input
                  name="benefits"
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  placeholder="Ex: Planner, Guia PDF, Cartões de receita"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Preço (centavos)
                </label>
                <input
                  name="price_cents"
                  type="number"
                  required
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  placeholder="Ex: 4700 para R$ 47,00"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Link de checkout (Kiwify, Hotmart, etc.)
                </label>
                <input
                  name="checkout_link"
                  required
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  placeholder="Ex: https://pay.exemplo.com/produto"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1">
                  Modo de venda
                </label>
                <select
                  name="sale_mode"
                  className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                >
                  <option value="external">Checkout externo (link)</option>
                  <option value="direct">Venda direta</option>
                </select>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOpenCreate(false)}
                  disabled={saving}
                  className="flex-1 bg-[#121212] border border-[#222] rounded-xl px-4 py-2 text-gray-300 hover:text-white text-sm font-medium transition-colors disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving || !canCreateMore}
                  className="flex-1 bg-[#00FF00] text-black hover:bg-[#33FF33] rounded-xl px-4 py-2 font-bold text-sm transition-colors disabled:opacity-60"
                >
                  {saving ? 'Criando…' : 'Criar Agente'}
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Modal: Editar Agente */}
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center ${
            openEdit ? '' : 'hidden'
          }`}
        >
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setOpenEdit(false)} />
          {!editingAgent ? null : (
            <div className="relative bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-6 md:p-8 w-full max-w-md max-h-[90dvh] overflow-y-auto z-10 shadow-2xl">
              <div className="flex items-center gap-2 mb-4">
                <Edit2 className="w-5 h-5 text-[#00FF00]" />
                <h3 className="font-bold text-white text-lg">
                  Editar Agente — {editingAgent.product_name}
                </h3>
              </div>
              <form onSubmit={handleUpdate} className="space-y-3" noValidate>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Nome do produto
                  </label>
                  <input
                    name="product_name"
                    defaultValue={editingAgent.product_name}
                    required
                    className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Identificador do link (slug)
                  </label>
                  <input
                    name="slug"
                    defaultValue={editingAgent.slug}
                    required
                    disabled
                    className="w-full bg-[#1a1a1a] border border-[#222] rounded-xl px-3 py-2 text-gray-400 text-sm focus:border-[#00FF00] focus:outline-none"
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    O identificador não pode ser alterado após a criação.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Saudação inicial
                  </label>
                  <input
                    name="initial_greeting"
                    defaultValue={editingAgent.initial_greeting}
                    required
                    className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Descrição
                  </label>
                  <input
                    name="description"
                    defaultValue={editingAgent.description}
                    className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Bônus (separados por vírgula)
                  </label>
                  <input
                    name="benefits"
                    defaultValue={editingAgent.benefits.join(', ')}
                    className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Preço (centavos)
                  </label>
                  <input
                    name="price_cents"
                    type="number"
                    defaultValue={editingAgent.price_cents}
                    required
                    className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Link de checkout
                  </label>
                  <input
                    name="checkout_link"
                    defaultValue={editingAgent.checkout_link}
                    required
                    className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1">
                    Modo de venda
                  </label>
                  <select
                    name="sale_mode"
                    defaultValue={editingAgent.sale_mode || 'external'}
                    className="w-full bg-[#0a0a0a] border border-[#222] rounded-xl px-3 py-2 text-white text-sm focus:border-[#00FF00] focus:outline-none"
                  >
                    <option value="external">Checkout externo (link)</option>
                    <option value="direct">Venda direta</option>
                  </select>
                </div>
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setOpenEdit(false)}
                    disabled={saving}
                    className="flex-1 bg-[#121212] border border-[#222] rounded-xl px-4 py-2 text-gray-300 hover:text-white text-sm font-medium transition-colors disabled:opacity-60"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 bg-[#00FF00] text-black hover:bg-[#33FF33] rounded-xl px-4 py-2 font-bold text-sm transition-colors disabled:opacity-60"
                  >
                    {saving ? 'Salvando…' : 'Salvar Alterações'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Modal: Confirmação de Exclusão */}
        {deleteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center">
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={handleDeleteCancel} />
            <div className="relative bg-[#0c0c0c] border border-[#1f1f1f] rounded-2xl p-6 md:p-8 w-full max-w-md z-10 shadow-2xl">
              <div className="flex items-center gap-2 mb-4">
                <Trash2 className="w-5 h-5 text-[#dc2626]" />
                <h3 className="font-bold text-white text-lg">Excluir Agente</h3>
              </div>
              <p className="text-sm text-slate-300 mb-6">
                Tem certeza que deseja excluir <strong>{deleteTarget.product_name}</strong>? Esta ação não pode ser desfeita.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={handleDeleteCancel}
                  className="flex-1 bg-[#121212] border border-[#222] rounded-xl px-4 py-2 text-gray-300 hover:text-white text-sm font-medium transition-colors"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleDelete}
                  disabled={saving}
                  className="flex-1 bg-[#dc2626] text-white hover:bg-[#ef4444] rounded-xl px-4 py-2 font-bold text-sm transition-colors disabled:opacity-60"
                >
                  {saving ? 'Excluindo…' : 'Sim, excluir'}
                </button>
              </div>
            </div>
          </div>
        )}

        {snack && (
          <div className={`fixed bottom-4 right-4 z-50`}>
            <div
              className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm font-medium ${
                snack.severity === 'success'
                  ? 'bg-[#00FF00]/10 border-[#00FF00]/40 text-[#00FF00]'
                  : 'bg-[#dc2626]/10 border-[#dc2626]/40 text-[#dc2626]'
              }`}
            >
              {snack.severity === 'success' ? (
                <Check className="w-4 h-4" />
              ) : (
                <AlertTriangle className="w-4 h-4" />
              )}
              <span>{snack.message}</span>
            </div>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
};
