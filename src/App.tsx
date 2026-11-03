import React, { useState, useEffect } from 'react';
import { ClerkProvider, SignedIn, SignedOut, UserButton, useUser, useClerk } from '@clerk/clerk-react';
import { dark } from '@clerk/themes';
import { defaultFlow } from './mockData/initialFlow';
import { FlowConfig, SupportedLanguage } from './types';
import { detectLanguage, getClerkLocalization } from './lib/i18n';
import { ChatContainer } from './components/chat/ChatContainer';
import { PublicChatPage } from './components/chat/PublicChatPage';
import { FlowBuilder } from './components/admin/FlowBuilder';
import { CheckoutSettings } from './components/admin/CheckoutSettings';
import { OrdersPanel } from './components/admin/OrdersPanel';
import { ReverseEngineer } from './components/admin/ReverseEngineer';
import { AuthPage } from './components/auth/AuthPage';
import { SubscriptionBlockedModal } from './components/auth/SubscriptionBlockedModal';
import { ProfileSettingsModal } from './components/chat/ProfileSettingsModal';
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
} from 'lucide-react';

const CLERK_PUBLISHABLE_KEY =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string) ||
  (import.meta.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY as string) ||
  '';

// ============================================
// DASHBOARD CONTENT - recebe `user` como prop (NÃO chama useUser)
// ============================================
type DashboardUser = {
  id: string;
  publicMetadata?: Record<string, any> | null;
} | null;

const DashboardContent: React.FC<{ user: DashboardUser; isDevMode?: boolean }> = ({ user, isDevMode = false }) => {
  const [flow, setFlow] = useState<FlowConfig>(defaultFlow);
  const [language, setLanguage] = useState<SupportedLanguage>(detectLanguage());
  const [activeTab, setActiveTab] = useState<'chat' | 'builder' | 'orders' | 'reverse' | 'checkout'>('chat');
  const [isMobileFrame, setIsMobileFrame] = useState(true);
  const [chatKey, setChatKey] = useState(0);
  const [isServerBlocked, setIsServerBlocked] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const publicSlug = flow.public_slug || 'atendimento-oficial';
  const publicLink = typeof window !== 'undefined' ? `${window.location.origin}/c/${publicSlug}` : `/c/${publicSlug}`;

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

  // Load tenant agent config strictly isolated by Clerk user.id (pulado no dev mode)
  useEffect(() => {
    if (isDevBypass || !clerkUserId) return;
    const storageKey = `x1_flow_config_${clerkUserId}`;
    const cached = localStorage.getItem(storageKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (parsed) setFlow((prev) => ({ ...prev, ...parsed }));
      } catch {
        // ignore
      }
    }

    fetch(`/api/agent/config?userId=${clerkUserId}`, {
      headers: { 'x-user-id': clerkUserId },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setFlow((prev) => {
            const merged: FlowConfig = {
              ...prev,
              mode: data.mode || prev.mode || 'autonomous',
              autonomous_prompt: data.autonomous_prompt || prev.autonomous_prompt,
              autonomous_product_name: data.autonomous_product_name || prev.autonomous_product_name,
              autonomous_product_price: data.autonomous_product_price || prev.autonomous_product_price,
              autonomous_checkout_link: data.autonomous_checkout_link || prev.autonomous_checkout_link,
              ...(data.flow || {}),
            };
            localStorage.setItem(storageKey, JSON.stringify(merged));
            return merged;
          });
        }
      })
      .catch((err) => console.warn('[App] Error fetching agent config:', err));
  }, [clerkUserId, isDevBypass]);

  const handleUpdateFlow = (updated: FlowConfig) => {
    setFlow(updated);
    if (clerkUserId && !isDevBypass) {
      const storageKey = `x1_flow_config_${clerkUserId}`;
      localStorage.setItem(storageKey, JSON.stringify(updated));
    }
  };

  // Restart chat simulation
  const handleRestartChat = () => {
    setChatKey((prev) => prev + 1);
  };

  const handleLanguageChange = (newLang: SupportedLanguage) => {
    setLanguage(newLang);
    handleRestartChat();
  };

  const handleImportFlow = (newFlow: FlowConfig) => {
    handleUpdateFlow(newFlow);
    setActiveTab('chat');
    handleRestartChat();
  };

  return (
    <div className="flex flex-col h-[100dvh] h-[100svh] w-screen overflow-hidden bg-black font-sans text-slate-100">
      {/* If subscription is inactive/canceled, show blocking modal */}
      {isSubscriptionInactive && (
        <SubscriptionBlockedModal
          reason="Sua assinatura está inativa, cancelada ou foi reembolsada. Seu acesso aos disparos e IA foi bloqueado."
        />
      )}

      {/* Top Global Control Bar - X1 GHOST Neon Theme */}
      <header className="bg-[#080808] border-b border-[#1f241f] text-white select-none z-30 shadow-lg shrink-0 w-full max-w-[100vw] overflow-x-hidden">
        <div className="flex items-center justify-between gap-2 lg:gap-3 w-full px-2.5 sm:px-4 py-2 overflow-x-hidden flex-nowrap">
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

          {/* View Switcher Tabs - Strictly Single Line & Compact */}
          <div className="flex items-center gap-1 bg-[#121212] p-0.5 sm:p-1 rounded-xl border border-[#222] shrink-0">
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
                className={`text-[9px] px-1.5 py-0.5 rounded font-black uppercase tracking-wider ${
                  (flow.mode || 'autonomous') === 'autonomous'
                    ? 'bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40'
                    : 'bg-[#0084ff]/20 text-[#0084ff] border border-[#0084ff]/40'
                }`}
              >
                {(flow.mode || 'autonomous') === 'autonomous' ? 'IA' : 'Funil'}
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
              onClick={() => setActiveTab('reverse')}
              className={`whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 sm:px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all shrink-0 ${
                activeTab === 'reverse'
                  ? 'bg-black text-[#00FF00] border border-[#00FF00]/50 shadow-[0_0_8px_rgba(0,255,0,0.3)] font-bold'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span>Engenharia Reversa</span>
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
              <span>Gateways de Pagamento</span>
            </button>
          </div>

          {/* Right Section: Language, Tools & Clerk Profile */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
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

            {/* Public Link Action */}
            <div className="hidden xl:flex items-center gap-1.5 bg-[#121212] px-2 py-1 rounded-lg border border-[#222]">
              <span className="w-2 h-2 rounded-full bg-[#00FF00] animate-pulse" title="Link Público Ativo" />
              <span className="text-[11px] text-gray-300 font-mono">/c/{publicSlug}</span>
              <button
                onClick={handleCopyPublicLink}
                title="Copiar link público do atendimento para anúncios"
                className="p-1 text-gray-400 hover:text-[#00FF00] transition-colors"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-[#00FF00]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
              <a
                href={`/c/${publicSlug}`}
                target="_blank"
                rel="noreferrer"
                title="Abrir atendimento público em nova aba"
                className="p-1 text-gray-400 hover:text-[#00FF00] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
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
                  <span>Perfil WhatsApp</span>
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
                  title="Reiniciar Simulação do Início"
                  className="whitespace-nowrap text-[11px] lg:text-xs font-medium tracking-tight px-2 py-1.5 text-gray-400 hover:text-[#00FF00] bg-[#121212] hover:bg-[#1a1a1a] border border-[#222] rounded-lg transition-colors flex items-center gap-1 shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Reiniciar</span>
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
      </header>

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
                  ? 'max-w-none md:max-w-[420px] max-h-none md:max-h-[860px] rounded-none md:rounded-3xl overflow-hidden shadow-none md:shadow-[0_0_35px_rgba(0,255,0,0.15)] ring-0 md:ring-4 md:ring-[#1a1a1a] border-0 md:border md:border-[#252525]'
                  : 'max-w-none max-h-none rounded-none'
              }`}
            >
              <ChatContainer
                key={chatKey}
                flow={flow}
                language={language}
                onLanguageChange={handleLanguageChange}
                userId={clerkUserId}
                onSubscriptionBlocked={() => setIsServerBlocked(true)}
                onUpdateFlow={setFlow}
                onOpenProfileSettings={() => setIsProfileModalOpen(true)}
              />
            </div>
          </div>
        )}

        {activeTab === 'builder' && (
          <div className="w-full h-full">
            <FlowBuilder
              flow={flow}
              onUpdateFlow={handleUpdateFlow}
              activeLanguage={language}
              onLanguageChange={setLanguage}
              userId={clerkUserId}
            />
          </div>
        )}

        {activeTab === 'orders' && (
          <div className="w-full h-full">
            <OrdersPanel userId={clerkUserId || 'default_seller'} />
          </div>
        )}

        {activeTab === 'reverse' && (
          <div className="w-full h-full">
            <ReverseEngineer
              onImportFlow={handleImportFlow}
              activeLanguage={language}
              userId={clerkUserId}
            />
          </div>
        )}

        {activeTab === 'checkout' && (
          <div className="w-full h-full">
            <CheckoutSettings
              flow={flow}
              onUpdateFlow={setFlow}
              userId={clerkUserId}
            />
          </div>
        )}
      </main>

      {/* WhatsApp Profile Customization Modal */}
      <ProfileSettingsModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        flow={flow}
        onUpdateFlow={setFlow}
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
const SignedInContent: React.FC = () => {
  const { user } = useUser();
  return <DashboardContent user={user ?? null} />;
};

// ============================================
// APP PRINCIPAL
// ============================================
export const App: React.FC = () => {
  // 0. Verificação de devPreview ANTES de qualquer lógica do Clerk
  const [devBypass, setDevBypass] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        if (localStorage.getItem('devPreview') === 'true') {
          setDevBypass(true);
        }
      } catch {
        // localStorage bloqueado ou indisponível
      }
    }
  }, []);

  const isDevPreview =
    devBypass || (typeof window !== 'undefined' && localStorage.getItem('devPreview') === 'true');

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
  if (!CLERK_PUBLISHABLE_KEY || !CLERK_PUBLISHABLE_KEY.startsWith('pk_')) {
    return <AuthPage isKeyMissing={true} onBypassDev={() => {
      try {
        localStorage.setItem('devPreview', 'true');
      } catch {
        // ignorar se localStorage indisponível
      }
      setDevBypass(true);
    }} />;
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
      <SignedOut>
        <AuthPage />
      </SignedOut>
      <SignedIn>
        <SignedInContent />
      </SignedIn>
    </ClerkProvider>
  );
};

export default App;
