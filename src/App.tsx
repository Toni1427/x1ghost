import React, { useState, useEffect, useCallback } from 'react';
import { authHeaders } from './lib/authHeaders';
import { ClerkProvider, SignedIn, SignedOut, UserButton, useUser, useClerk } from '@clerk/clerk-react';
import { dark } from '@clerk/themes';
import { defaultFlow } from './mockData/initialFlow';
import { FlowConfig, SupportedLanguage } from './types';
import { detectLanguage, getClerkLocalization } from './lib/i18n';
import { ChatContainer } from './components/chat/ChatContainer';
import { PublicChatPage } from './components/chat/PublicChatPage';
import { FlowBuilder } from './components/admin/FlowBuilder';
import { OrdersPanel } from './components/admin/OrdersPanel';
import { AgentsPanel } from './components/admin/AgentsPanel';
import { SmartGenerator } from './components/admin/SmartGenerator';
import { AuthPage } from './components/auth/AuthPage';
import { SubscriptionBlockedModal } from './components/auth/SubscriptionBlockedModal';
import { ProfileSettingsModal } from './components/chat/ProfileSettingsModal';
import {
  clearChatSimulatorSession,
  getChatSimulatorStorageKey,
} from './lib/chatSimulatorSession';
import {
  agentFlowStorageKey,
  flowFromAgentSnapshot,
  resolveSelectedSlug,
  selectedAgentStorageKey,
  shouldSaveSellerConfig,
  type SelectableAgent,
} from './lib/agentSelection';
import {
  Smartphone,
  Maximize2,
  RotateCcw,
  Sliders,
  Zap,
  Cpu,
  ShieldCheck,
  UserCog,
  ExternalLink,
  Copy,
  Check,
  ShoppingBag,
  ShoppingCart,
  Menu,
} from 'lucide-react';

const CLERK_PUBLISHABLE_KEY =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string) ||
  (import.meta.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY as string) ||
  '';

/**
 * Gera um slug único baseado no nome do produto com sufixo aleatório.
 * Evita colisão com slugs de outros vendedores que usam o mesmo valor padrão.
 */
function generateUniqueSlug(flow: FlowConfig): string {
  const base = (
    flow.agent_structured_data?.product_name ||
    flow.autonomous_product_name ||
    'atendimento'
  )
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'atendimento';

  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base}-${suffix}`;
}

// ============================================
// DASHBOARD CONTENT - recebe `user` como prop (NÃO chama useUser)
// ============================================
type DashboardUser = {
  id: string;
  publicMetadata?: Record<string, any> | null;
} | null;

/**
 * CORREÇÃO (10/12/2026): isDevMode NÃO pode ter default `true`.
 * Com default true, todo usuário logado caía no bypass de dev, o efeito de
 * carregamento retornava cedo e o GET /api/agent/config nunca era chamado —
 * o painel ficava sempre com o defaultFlow vazio, o slug regenerava a cada
 * reload e o simulador recusava por falta de briefing. O default agora é
 * `false`; só o DevApp (ambiente local) passa `true` explicitamente.
 */
const DashboardContent: React.FC<{ user: DashboardUser; isDevMode?: boolean }> = ({ user, isDevMode = false }) => {
  const [flow, setFlow] = useState<FlowConfig>(defaultFlow);
  const [language, setLanguage] = useState<SupportedLanguage>(detectLanguage());
  const [activeTab, setActiveTab] = useState<'chat' | 'builder' | 'orders' | 'smart-generator' | 'checkout' | 'agentes'>('chat');
  const [isMobileFrame, setIsMobileFrame] = useState(true);
  const [chatKey, setChatKey] = useState(0);
  const [isServerBlocked, setIsServerBlocked] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  /**
   * Avisa o ChatContainer quando a config remota já foi aplicada ao flow.
   * Sem esse sinal, o simulador não distingue "config chegou do servidor"
   * (não deve limpar a conversa) de "vendedor mudou a config" (deve reiniciar).
   */
  const [remoteConfigLoaded, setRemoteConfigLoaded] = useState(false);
  // Agente selecionado para configurar (Simulador/Configurar/Checkout).
  // A config única do vendedor pertence ao agente principal; os demais
  // carregam/salvam somente no snapshot do próprio slug.
  const [agentsList, setAgentsList] = useState<SelectableAgent[]>([]);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [primarySlug, setPrimarySlug] = useState('');
  const [primaryFlow, setPrimaryFlow] = useState<FlowConfig | null>(null);
  const [agentSwitchError, setAgentSwitchError] = useState<string | null>(null);

  const publicSlug = flow.public_slug || 'atendimento-oficial';
  // Link público sempre no domínio oficial (preview da Vercel é protegido).
  const publicLink = `https://x1ghost.com/c/${publicSlug}`;

  const handleCopyPublicLink = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(publicLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const clerkUserId = user?.id;
  const isDevBypass = isDevMode;

  // Check subscription status from Clerk user metadata (pulado no dev mode)
  const subscriptionStatus = user?.publicMetadata?.subscriptionStatus as string | undefined;
  const isSubscriptionInactive = !isDevBypass && (subscriptionStatus === 'inactive' || isServerBlocked);

  const fetchAgentsList = useCallback(async (): Promise<SelectableAgent[]> => {
    if (!clerkUserId || isDevBypass) return [];
    const res = await fetch('/api/agents', {
      headers: { ...(await authHeaders(clerkUserId)), Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => []);
    const list = Array.isArray(data) ? data : [];
    setAgentsList(list);
    return list;
  }, [clerkUserId, isDevBypass]);

  const loadAgentFlow = useCallback(async (agent: SelectableAgent): Promise<FlowConfig> => {
    if (!clerkUserId) throw new Error('Faça login para configurar o agente.');
    const res = await fetch(`/api/agents/${agent.id}/config`, {
      headers: { ...(await authHeaders(clerkUserId)), Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Não foi possível carregar a configuração deste agente.');
    }
    return flowFromAgentSnapshot({ agent: data.agent || agent, publication: data.publication });
  }, [clerkUserId]);

  const selectAgent = useCallback(async (slug: string, knownAgents?: SelectableAgent[], knownPrimaryFlow?: FlowConfig | null, knownPrimarySlug?: string) => {
    if (!clerkUserId || isDevBypass) return;
    setAgentSwitchError(null);
    try {
      const list = knownAgents && knownAgents.length > 0 ? knownAgents : await fetchAgentsList();
      const agent = list.find((item) => item.slug === slug);
      const effectivePrimarySlug = knownPrimarySlug ?? primarySlug;
      const effectivePrimaryFlow = knownPrimaryFlow ?? primaryFlow;
      if (!agent && slug !== effectivePrimarySlug) {
        throw new Error('Agente não encontrado na sua conta.');
      }
      localStorage.setItem(selectedAgentStorageKey(clerkUserId), slug);
      setSelectedSlug(slug);
      setRemoteConfigLoaded(false);
      if (shouldSaveSellerConfig(slug, effectivePrimarySlug) && effectivePrimaryFlow) {
        setFlow(effectivePrimaryFlow);
      } else if (agent) {
        setFlow(await loadAgentFlow(agent));
      }
      setChatKey((prev) => prev + 1);
      setRemoteConfigLoaded(true);
    } catch (err) {
      setRemoteConfigLoaded(true);
      setAgentSwitchError(err instanceof Error ? err.message : 'Não foi possível trocar de agente.');
    }
  }, [clerkUserId, isDevBypass, fetchAgentsList, loadAgentFlow, primaryFlow, primarySlug]);

  // Load tenant agent config strictly isolated by Clerk user.id (pulado no dev mode)
  useEffect(() => {
    if (isDevBypass || !clerkUserId) {
      setRemoteConfigLoaded(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const storageKey = `x1_flow_config_${clerkUserId}`;
        const headers = await authHeaders(clerkUserId);
        const [configRes, list] = await Promise.all([
          fetch(`/api/agent/config?userId=${clerkUserId}`, { headers }),
          fetchAgentsList(),
        ]);
        const data = configRes.ok ? await configRes.json().catch(() => null) : null;
        let merged: FlowConfig = { ...defaultFlow };
        const cached = localStorage.getItem(storageKey);
        if (cached) {
          try { merged = { ...merged, ...JSON.parse(cached) }; } catch { /* ignore */ }
        }
        if (data) {
          const slugSource: FlowConfig = {
            ...merged,
            ...(data.flow || {}),
            agent_structured_data: data.structured_data || data.flow?.agent_structured_data || merged.agent_structured_data,
          };
          merged = {
            ...merged,
            mode: data.mode || merged.mode || 'autonomous',
            autonomous_prompt: data.autonomous_prompt || merged.autonomous_prompt,
            autonomous_product_name: data.autonomous_product_name || merged.autonomous_product_name,
            autonomous_product_price: data.autonomous_product_price || merged.autonomous_product_price,
            autonomous_checkout_link: data.autonomous_checkout_link || merged.autonomous_checkout_link,
            ...(data.flow || {}),
            agent_structured_data: data.structured_data || data.flow?.agent_structured_data || merged.agent_structured_data,
            agent_active_config: data.active_config || data.flow?.agent_active_config || merged.agent_active_config,
            public_slug: data.flow?.public_slug || data.public_slug || merged.public_slug || generateUniqueSlug(slugSource),
          };
          localStorage.setItem(storageKey, JSON.stringify(merged));
        }
        if (cancelled) return;
        const mainSlug = merged.public_slug || '';
        setPrimaryFlow(merged);
        setPrimarySlug(mainSlug);
        const persisted = localStorage.getItem(selectedAgentStorageKey(clerkUserId));
        const initialSlug = resolveSelectedSlug(persisted, list, mainSlug);
        if (initialSlug && !shouldSaveSellerConfig(initialSlug, mainSlug)) {
          await selectAgent(initialSlug, list, merged, mainSlug);
        } else {
          setSelectedSlug(initialSlug || mainSlug);
          setFlow(merged);
          setRemoteConfigLoaded(true);
        }
      } catch (err) {
        console.warn('[App] Error fetching agent config:', err);
        if (!cancelled) setRemoteConfigLoaded(true);
      }
    })();
    return () => { cancelled = true; };
    // selectAgent/fetchAgentsList estáveis o bastante; rodar 1x por usuário.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clerkUserId, isDevBypass]);

  const handleUpdateFlow = useCallback((updated: FlowConfig) => {
    setFlow(updated);
    if (clerkUserId && !isDevBypass) {
      const slug = updated.public_slug || selectedSlug;
      if (shouldSaveSellerConfig(slug, primarySlug)) {
        setPrimaryFlow(updated);
        localStorage.setItem(`x1_flow_config_${clerkUserId}`, JSON.stringify(updated));
      } else if (slug) {
        // Cache separado por agente: nunca gravar outro agente na config
        // única do vendedor (era isso que misturava com o Legado).
        localStorage.setItem(agentFlowStorageKey(clerkUserId, slug), JSON.stringify(updated));
      }
    }
  }, [clerkUserId, isDevBypass, primarySlug, selectedSlug]);

  /**
   * Salvar o perfil da atendente (nome/foto) precisa persistir e republicar:
   * antes era só setFlow local, então o simulador mostrava o nome novo mas o
   * link público continuava com o snapshot antigo ("Atendimento Comercial").
   */
  const handleProfileUpdate = useCallback(async (updated: FlowConfig) => {
    handleUpdateFlow(updated);
    if (!clerkUserId || isDevBypass) return;
    try {
      if (shouldSaveSellerConfig(updated.public_slug || selectedSlug, primarySlug)) {
      const saveRes = await fetch('/api/agent/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders(clerkUserId)) },
        body: JSON.stringify({
          userId: clerkUserId,
          mode: updated.mode || 'autonomous',
          autonomous_prompt: updated.autonomous_prompt || '',
          autonomous_product_name: updated.autonomous_product_name || '',
          autonomous_product_price: updated.autonomous_product_price || '',
          autonomous_checkout_link: updated.autonomous_checkout_link || '',
          flow: updated,
          skip_extraction: true,
          structured_data: updated.agent_structured_data || undefined,
        }),
      });
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveData.success) {
        throw new Error(saveData.error || 'Não foi possível salvar o perfil no servidor.');
      }
      }

      // Se o atendimento já está publicado e ativo, republica o snapshot para
      // o link público refletir nome/foto novos na hora.
      const slug = updated.public_slug;
      if (!slug) return;
      const statusRes = await fetch(`/api/funnel/publish?slug=${encodeURIComponent(slug)}`, {
        headers: { Accept: 'application/json' },
      });
      const statusData = await statusRes.json().catch(() => ({}));
      if (!statusRes.ok || statusData.status !== 'active') return;

      const publishRes = await fetch('/api/funnel/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders(clerkUserId)) },
        body: JSON.stringify({ userId: clerkUserId, slug, status: 'active', flow: updated }),
      });
      const publishData = await publishRes.json().catch(() => ({}));
      if (!publishRes.ok || !publishData.success) {
        throw new Error(publishData.error || 'Perfil salvo, mas não foi possível republicar o atendimento.');
      }
    } catch (err) {
      console.error('[App] Erro ao sincronizar perfil da atendente:', err);
      window.alert(
        err instanceof Error
          ? err.message
          : 'Não foi possível sincronizar o perfil. Salve e publique novamente na aba do agente.'
      );
    }
  }, [clerkUserId, isDevBypass, handleUpdateFlow, primarySlug, selectedSlug]);

  // Restart chat simulation: limpa a conversa salva e volta para a tela
  // inicial (INICIAR ATENDIMENTO), para testar a saudação do zero.
  const handleRestartChat = () => {
    clearChatSimulatorSession(
      getChatSimulatorStorageKey(clerkUserId, flow.id)
    );
    setActiveTab('chat');
    setChatKey((prev) => prev + 1);
  };

  const handleLanguageChange = (newLang: SupportedLanguage) => {
    setLanguage(newLang);
    handleRestartChat();
  };

  const handleImportFlow = (newFlow: FlowConfig) => {
    clearChatSimulatorSession(
      getChatSimulatorStorageKey(clerkUserId, newFlow.id)
    );
    handleUpdateFlow(newFlow);
    setActiveTab('chat');
    handleRestartChat();
  };

  return (
    <div className="flex flex-col h-[100dvh] h-[100svh] w-screen overflow-hidden bg-black font-sans text-slate-100">
      {/* Banner de modo dev: nunca deve aparecer em produção. Se aparecer,
          a conta está no bypass e a config do servidor não está sendo usada. */}
      {isDevMode && (
        <div className="bg-amber-500 text-black text-xs font-bold text-center px-3 py-1.5 shrink-0">
          MODO DEV — os dados não são salvos na sua conta. Saia do modo dev para usar a configuração real.
        </div>
      )}
      {/* If subscription is inactive/canceled, show blocking modal */}
      {isSubscriptionInactive && (
        <SubscriptionBlockedModal
          reason="Sua assinatura está inativa, cancelada ou foi reembolsada. Seu acesso aos disparos e IA foi bloqueado."
        />
      )}

      {/* Top Global Control Bar - X1 GHOST Neon Theme (responsivo) */}
      <header className="bg-[#080808] border-b border-[#1f241f] text-white select-none z-30 shadow-lg shrink-0 w-full max-w-[100vw] relative">
        <div className="flex items-center justify-between gap-2 lg:gap-3 w-full px-2.5 sm:px-4 py-2 flex-nowrap">
          {/* Brand with Logo */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <div className="relative group cursor-pointer" onClick={() => setActiveTab('chat')}>
              <img
                src="/logo.png"
                alt="X1 GHOST"
                className="w-7 h-7 sm:w-8 sm:h-8 object-contain drop-shadow-[0_0_10px_rgba(0,255,0,0.6)] hover:scale-105 transition-transform shrink-0"
              />
            </div>
            <h1 className="font-black text-sm sm:text-base tracking-wider text-white flex items-center whitespace-nowrap shrink-0">
              <span>X1</span>
              <span className="text-[#00FF00] ml-1 drop-shadow-[0_0_8px_rgba(0,255,0,0.8)]">
                GHOST
              </span>
            </h1>
          </div>

          {/* Botão ☰ só no celular */}
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="flex md:hidden items-center gap-2 bg-[#121212] border border-[#222] rounded-xl px-3 py-2 text-xs font-bold text-[#00FF00] shrink-0 active:scale-95 transition-all"
            aria-label="Abrir menu"
            aria-expanded={isMobileMenuOpen}
          >
            <Menu className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Menu</span>
          </button>

          {/* View Switcher Tabs - Desktop (tudo na mesma linha) + Tablet */}
          <div className="hidden md:flex items-center gap-1 bg-[#121212] p-0.5 sm:p-1 rounded-xl border border-[#222] shrink-0">
            <button
              onClick={() => setActiveTab('chat')}
              className={`whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'chat'
                  ? 'bg-black text-[#00FF00] border border-[#00FF00]/50 shadow-[0_0_8px_rgba(0,255,0,0.3)] font-bold'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span>Simulador do Chat X1</span>
            </button>

            <button
              onClick={() => setActiveTab('builder')}
              className={`whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'builder'
                  ? 'bg-black text-[#00FF00] border border-[#00FF00]/50 shadow-[0_0_8px_rgba(0,255,0,0.3)] font-bold'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 shrink-0" />
              <span>Configurar Agente</span>
              <span
                className="text-[9px] px-1.5 py-0.5 rounded font-black uppercase tracking-wider bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40"
              >
                IA
              </span>
            </button>

            <button
              onClick={() => setActiveTab('orders')}
              className={`whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'orders'
                  ? 'bg-black text-[#00FF00] border border-[#00FF00]/50 shadow-[0_0_8px_rgba(0,255,0,0.3)] font-bold'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
              <span>Pedidos & Vendas</span>
            </button>

            <button
              onClick={() => setActiveTab('smart-generator')}
              className={`whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'smart-generator'
                  ? 'bg-black text-[#00FF00] border border-[#00FF00]/50 shadow-[0_0_8px_rgba(0,255,0,0.3)] font-bold'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span>Gerador Smart X1</span>
            </button>

            <button
              onClick={() => setActiveTab('agentes')}
              className={`whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'agentes'
                  ? 'bg-black text-[#00FF00] border border-[#00FF00]/50 shadow-[0_0_8px_rgba(0,255,0,0.3)] font-bold'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
              <span>Meus Agentes</span>
            </button>

            <button
              onClick={() => setActiveTab('checkout')}
              className={`whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'checkout'
                  ? 'bg-black text-[#00FF00] border border-[#00FF00]/50 shadow-[0_0_8px_rgba(0,255,0,0.3)] font-bold'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Zap className="w-3.5 h-3.5 text-[#00FF00] shrink-0" />
              <span className="flex flex-col items-start leading-tight">
                <span>Checkout e Pagamentos</span>
                <span className="text-[9px] font-normal opacity-75">Pixels e Rastreamento</span>
              </span>
            </button>
          </div>

          {/* Right Section: Language, Tools & Clerk Profile - Desktop/Tablet */}
          <div className="hidden md:flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Quick Language Toggle */}
            <div className="flex items-center gap-0.5 bg-[#121212] p-0.5 sm:p-1 rounded-lg border border-[#222] shrink-0">
              {(['pt', 'en', 'es'] as SupportedLanguage[]).map((l) => (
                <button
                  key={l}
                  onClick={() => handleLanguageChange(l)}
                  className={`whitespace-nowrap px-1.5 sm:px-2 py-1 rounded text-[10px] sm:text-[11px] font-bold transition-all flex items-center justify-center shrink-0 ${
                    language === l
                      ? 'bg-black text-[#00FF00] border border-[#00FF00]/40 shadow-xs'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                  title={`Mudar para ${l.toUpperCase()}`}
                >
                  {l === 'pt' ? '🇧🇷 PT' : l === 'en' ? '🇺🇸 EN' : '🇪🇸 ES'}
                </button>
              ))}
            </div>

            {activeTab === 'chat' && (
              <>
                {/* Profile Settings Button */}
                <button
                  onClick={() => setIsProfileModalOpen(true)}
                  title="Configurar Perfil do Atendente (Foto, Nome, Status)"
                  className="whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 text-gray-300 hover:text-[#00FF00] bg-[#121212] hover:bg-[#1a1a1a] border border-[#222] rounded-lg transition-colors flex items-center gap-1.5 shrink-0"
                >
                  <UserCog className="w-3.5 h-3.5 text-[#00FF00] shrink-0" />
                  <span>Perfil do Chat</span>
                </button>

                {/* Toggle Frame */}
                <button
                  onClick={() => setIsMobileFrame(!isMobileFrame)}
                  title={isMobileFrame ? 'Expandir para Tela Cheia' : 'Moldura de Celular'}
                  className="p-1.5 text-gray-400 hover:text-[#00FF00] bg-[#121212] hover:bg-[#1a1a1a] border border-[#222] rounded-lg transition-colors hidden sm:block shrink-0"
                >
                  {isMobileFrame ? <Maximize2 className="w-3.5 h-3.5" /> : <Smartphone className="w-3.5 h-3.5" />}
                </button>

                {/* Restart Chat */}
                <button
                  onClick={handleRestartChat}
                  title="Limpar conversa e voltar para a tela INICIAR ATENDIMENTO"
                  className="whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 py-1.5 text-gray-400 hover:text-[#00FF00] bg-[#121212] hover:bg-[#1a1a1a] border border-[#222] rounded-lg transition-colors flex items-center gap-1 shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Limpar conversa</span>
                </button>
              </>
            )}

            {/* User Button (Clerk) - só renderiza quando há ClerkProvider */}
            {!isDevMode && (
              <div className="pl-1 sm:pl-1.5 border-l border-[#222] shrink-0">
                <UserButton
                  afterSignOutUrl="/"
                  appearance={{
                    baseTheme: dark,
                    elements: {
                      avatarBox: 'w-7 h-7 ring-2 ring-[#00FF00]/60 hover:ring-[#00FF00] transition-all',
                    },
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {/* Menu Mobile Dropdown - só celular */}
        {isMobileMenuOpen && (
          <>
            <div className="fixed inset-0 z-40 md:hidden" onClick={() => setIsMobileMenuOpen(false)} />
            <div className="md:hidden absolute left-0 right-0 top-full z-50 bg-[#0a0a0a] border-b border-[#222] shadow-2xl px-3 py-3 flex flex-col gap-1.5 max-h-[70dvh] overflow-y-auto">
              <button
                onClick={() => { setActiveTab('chat'); setIsMobileMenuOpen(false); }}
                className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-all ${activeTab === 'chat' ? 'bg-black text-[#00FF00] border border-[#00FF00]/50' : 'text-gray-300 hover:bg-[#1a1a1a]'}`}
              >
                <Smartphone className="w-4 h-4 shrink-0" /> Simulador do Chat X1
              </button>
              <button
                onClick={() => { setActiveTab('builder'); setIsMobileMenuOpen(false); }}
                className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-all ${activeTab === 'builder' ? 'bg-black text-[#00FF00] border border-[#00FF00]/50' : 'text-gray-300 hover:bg-[#1a1a1a]'}`}
              >
                <Sliders className="w-4 h-4 shrink-0" /> Configurar Agente <span className="text-[9px] px-1.5 py-0.5 rounded font-black uppercase bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40">IA</span>
              </button>
              <button
                onClick={() => { setActiveTab('orders'); setIsMobileMenuOpen(false); }}
                className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-all ${activeTab === 'orders' ? 'bg-black text-[#00FF00] border border-[#00FF00]/50' : 'text-gray-300 hover:bg-[#1a1a1a]'}`}
              >
                <ShoppingBag className="w-4 h-4 shrink-0" /> Pedidos & Vendas
              </button>
              <button
                onClick={() => { setActiveTab('smart-generator'); setIsMobileMenuOpen(false); }}
                className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-all ${activeTab === 'smart-generator' ? 'bg-black text-[#00FF00] border border-[#00FF00]/50' : 'text-gray-300 hover:bg-[#1a1a1a]'}`}
              >
                <Cpu className="w-4 h-4 shrink-0" /> Gerador Smart X1
              </button>
              <button
                onClick={() => { setActiveTab('agentes'); setIsMobileMenuOpen(false); }}
                className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-all ${activeTab === 'agentes' ? 'bg-black text-[#00FF00] border border-[#00FF00]/50' : 'text-gray-300 hover:bg-[#1a1a1a]'}`}
              >
                <ShoppingCart className="w-4 h-4 shrink-0" /> Meus Agentes
              </button>
              <button
                onClick={() => { setActiveTab('checkout'); setIsMobileMenuOpen(false); }}
                className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm font-semibold transition-all ${activeTab === 'checkout' ? 'bg-black text-[#00FF00] border border-[#00FF00]/50' : 'text-gray-300 hover:bg-[#1a1a1a]'}`}
              >
                <Zap className="w-4 h-4 shrink-0" /> Checkout, Pagamentos, Pixels e Rastreamento
              </button>

              <div className="border-t border-[#222] mt-1 pt-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-0.5 bg-[#121212] p-0.5 rounded-lg border border-[#222]">
                  {(['pt', 'en', 'es'] as SupportedLanguage[]).map((l) => (
                    <button
                      key={l}
                      onClick={() => handleLanguageChange(l)}
                      className={`whitespace-nowrap px-2 py-1.5 rounded text-[11px] font-bold transition-all ${language === l ? 'bg-black text-[#00FF00] border border-[#00FF00]/40' : 'text-gray-400'}`}
                    >
                      {l === 'pt' ? '🇧🇷 PT' : l === 'en' ? '🇺🇸 EN' : '🇪🇸 ES'}
                    </button>
                  ))}
                </div>
                {activeTab === 'chat' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => { handleRestartChat(); setIsMobileMenuOpen(false); }}
                      title="Limpar conversa e voltar para a tela INICIAR ATENDIMENTO"
                      className="flex items-center gap-1.5 bg-[#121212] border border-[#222] rounded-lg px-3 py-2 text-xs font-bold text-gray-200 active:scale-95"
                    >
                      <RotateCcw className="w-4 h-4 text-[#00FF00]" /> Limpar conversa
                    </button>
                    <button
                      onClick={() => { setIsProfileModalOpen(true); setIsMobileMenuOpen(false); }}
                      className="flex items-center gap-1.5 bg-[#121212] border border-[#222] rounded-lg px-3 py-2 text-xs font-bold text-gray-200 active:scale-95"
                    >
                      <UserCog className="w-4 h-4 text-[#00FF00]" /> Perfil
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </header>

      {/* Seletor do agente que Simulador/Configurar/Checkout estão editando */}
      {agentsList.length > 0 && (
        <div className="bg-[#0a0a0a] border-b border-[#1f241f] px-3 sm:px-4 py-2 flex items-center gap-2 shrink-0">
          <label htmlFor="x1-agent-selector" className="text-[11px] font-bold text-gray-300 whitespace-nowrap">
            Agente configurado:
          </label>
          <select
            id="x1-agent-selector"
            value={selectedSlug}
            onChange={(e) => void selectAgent(e.target.value)}
            className="min-w-0 flex-1 sm:flex-none bg-[#121212] border border-[#00FF00]/40 rounded-lg px-2 py-1.5 text-xs font-bold text-white focus:outline-none focus:border-[#00FF00]"
          >
            {agentsList.map((agent) => (
              <option key={agent.id} value={agent.slug}>
                {agent.product_name || agent.slug} (/c/{agent.slug})
              </option>
            ))}
          </select>
          <span className="hidden sm:inline text-[10px] text-gray-500 font-mono truncate">
            x1ghost.com/c/{selectedSlug}
          </span>
          {agentSwitchError && (
            <span role="alert" className="text-[11px] text-red-300">{agentSwitchError}</span>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <main className={`flex-1 overflow-hidden relative flex items-center justify-center ${activeTab === 'chat' ? 'bg-[#111b21]' : 'bg-black'}`}>
        {activeTab === 'chat' && (
          <div
            className={`w-full h-full flex items-center justify-center ${
              isMobileFrame ? 'p-0 md:p-5' : 'p-0'
            }`}
          >
            <div
              className={`w-full h-full transition-all duration-300 ${
                isMobileFrame
                  ? 'max-w-none md:max-w-[420px] max-h-none md:max-h-[860px] rounded-none overflow-hidden shadow-none md:shadow-[0_0_35px_rgba(0,255,0,0.15)] ring-0 md:ring-4 md:ring-[#1a1a1a] border-0 md:border md:border-[#252525]'
                  : 'max-w-none max-h-none rounded-none'
              }`}
            >
              <ChatContainer
                key={`${clerkUserId || 'local'}:${flow.id}:${chatKey}`}
                flow={flow}
                language={language}
                onLanguageChange={handleLanguageChange}
                userId={clerkUserId}
                onSubscriptionBlocked={() => setIsServerBlocked(true)}
                onUpdateFlow={handleProfileUpdate}
                onOpenProfileSettings={() => setIsProfileModalOpen(true)}
                remoteConfigLoaded={remoteConfigLoaded}
              />
            </div>
          </div>
        )}

        <div
          className={`w-full h-full ${activeTab === 'builder' || activeTab === 'checkout' ? '' : 'hidden'}`}
          aria-hidden={activeTab !== 'builder' && activeTab !== 'checkout'}
        >
          <FlowBuilder
            key={selectedSlug || flow.public_slug || 'principal'}
            flow={flow}
            onUpdateFlow={handleUpdateFlow}
            activeLanguage={language}
            onLanguageChange={setLanguage}
            userId={clerkUserId}
            view={activeTab === 'checkout' ? 'checkout' : 'agent'}
            selectedSlug={selectedSlug || undefined}
            isPrimaryAgent={shouldSaveSellerConfig(selectedSlug, primarySlug)}
          />
        </div>

        {activeTab === 'orders' && (
          <div className="w-full h-full">
            <OrdersPanel userId={clerkUserId || 'default_seller'} />
          </div>
        )}

        {activeTab === 'smart-generator' && (
          <div className="w-full h-full">
            <SmartGenerator activeLanguage={language} />
          </div>
        )}

        {activeTab === 'agentes' && (
          <div className="w-full h-full">
            <AgentsPanel
              userId={clerkUserId || ''}
              selectedSlug={selectedSlug}
              onSelectAgent={(slug) => { void selectAgent(slug); setActiveTab('checkout'); }}
              onAgentCreated={(slug) => { void selectAgent(slug); }}
              onAgentDeleted={(slug) => {
                void fetchAgentsList();
                if (slug === selectedSlug && primarySlug) void selectAgent(primarySlug);
              }}
            />
          </div>
        )}

      </main>

      {/* WhatsApp Profile Customization Modal */}
      <ProfileSettingsModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        flow={flow}
        onUpdateFlow={handleProfileUpdate}
      />
    </div>
  );
};

// ============================================
// DEV APP - Sem Clerk, sem useUser, sem API
// ============================================
const DevApp: React.FC = () => {
  const mockUser: DashboardUser = { id: 'dev-user' };
  return <DashboardContent user={mockUser} isDevMode={true} />;
};

// Wrapper para Clerk: chama useUser() dentro do ClerkProvider
// CORREÇÃO (10/12/2026): passa isDevMode={false} explicitamente — usuário
// autenticado NUNCA pode cair no bypass de dev.
const SignedInContent: React.FC = () => {
  const { user } = useUser();
  return <DashboardContent user={user ?? null} isDevMode={false} />;
};

// ============================================
// APP PRINCIPAL
// ============================================
export const App: React.FC = () => {
  // CORREÇÃO (10/12/2026): o atalho devPreview só existe em ambiente de
  // desenvolvimento (`import.meta.env.DEV`, ou seja, `npm run dev` local).
  // Em produção (Vercel) ele é ignorado, mesmo que um navegador antigo ainda
  // tenha `localStorage.devPreview === 'true'` gravado — antes, essa flag
  // grudenta pulava o login para sempre naquele navegador.
  const isDevEnv = import.meta.env.DEV;
  // 0. Verificação de devPreview ANTES de qualquer lógica do Clerk
  const [devBypass, setDevBypass] = useState(false);

  useEffect(() => {
    if (!isDevEnv) {
      // Produção: limpa flag antiga de devPreview para que navegadores que
      // já gravaram essa flag voltem a ver a tela de login.
      try {
        localStorage.removeItem('devPreview');
      } catch {
        // localStorage bloqueado ou indisponível
      }
      return;
    }
    if (typeof window !== 'undefined') {
      try {
        if (localStorage.getItem('devPreview') === 'true') {
          setDevBypass(true);
        }
      } catch {
        // localStorage bloqueado ou indisponível
      }
    }
  }, [isDevEnv]);

  const isDevPreview =
    isDevEnv &&
    (devBypass || (typeof window !== 'undefined' && localStorage.getItem('devPreview') === 'true'));

  // 1. Check for Public Buyer Route (/c/:slug or /atendimento/:slug)
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const isPublicBuyerRoute = pathname.startsWith('/c/') || pathname.startsWith('/atendimento/');

  if (isPublicBuyerRoute) {
    const segments = pathname.split('/').filter(Boolean);
    const slug = segments[1] || 'atendimento-oficial';
    return <PublicChatPage slug={slug} />;
  }

  // Se devPreview ativo, renderiza DevApp diretamente (sem Clerk, sem useUser, sem API)
  if (isDevPreview) {
    return <DevApp />;
  }

  // If no Clerk Publishable Key is provided yet in .env, offer Dev Preview or Key guide
  // O bypass de dev só é oferecido em ambiente de desenvolvimento.
  if (!CLERK_PUBLISHABLE_KEY || !CLERK_PUBLISHABLE_KEY.startsWith('pk_')) {
    return <AuthPage isKeyMissing={true} onBypassDev={isDevEnv ? () => {
      try {
        localStorage.setItem('devPreview', 'true');
      } catch {
        // ignorar se localStorage indisponível
      }
      setDevBypass(true);
    } : undefined} />;
  }

  // Production Clerk Authentication
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      localization={getClerkLocalization()}
      appearance={{
        baseTheme: dark,
        variables: {
          colorPrimary: '#00FF00',
          colorBackground: '#0a0a0a',
          colorText: '#ffffff',
          colorInputBackground: '#121212',
          colorInputText: '#ffffff',
        },
      }}
    >
      <SignedOut treatPendingAsSignedOut>
        <AuthPage />
      </SignedOut>
      <SignedIn treatPendingAsSignedOut>
        <SignedInContent />
      </SignedIn>
    </ClerkProvider>
  );
};

export default App;
