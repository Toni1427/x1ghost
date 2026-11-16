import React, { useState, useEffect } from 'react';
import { FlowConfig, SupportedLanguage, PublicAttendancePayload } from '../../types';
import { ChatContainer } from './ChatContainer';
import { resolveBuyerLanguage, UI_TEXT } from '../../lib/i18n';
import { Loader2, AlertCircle, MessageCircle, RefreshCw } from 'lucide-react';

interface PublicChatPageProps {
  slug: string;
}

export const PublicChatPage: React.FC<PublicChatPageProps> = ({ slug }) => {
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<'not_found' | 'deactivated' | 'unpublished' | 'error' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [flow, setFlow] = useState<FlowConfig | null>(null);
  const [language, setLanguage] = useState<SupportedLanguage>('pt');

  const loadPublishedAttendance = async () => {
    setLoading(true);
    setErrorState(null);
    setErrorMessage('');

    try {
      const res = await fetch(`/api/public/chat?slug=${encodeURIComponent(slug)}`, {
        headers: { Accept: 'application/json' },
      });

      const data: PublicAttendancePayload = await res.json();

      if (res.status === 404 || data.status === 'not_found') {
        setErrorState('not_found');
        setErrorMessage(data.error || 'Atendimento não encontrado. Verifique o link informado.');
        setLoading(false);
        return;
      }

      if (data.status === 'deactivated') {
        setErrorState('deactivated');
        setErrorMessage(data.error || 'Este atendimento está temporariamente desativado.');
        setLoading(false);
        return;
      }

      if (data.status === 'unpublished') {
        setErrorState('unpublished');
        setErrorMessage(data.error || 'Este atendimento ainda não foi publicado pelo vendedor.');
        setLoading(false);
        return;
      }

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao carregar atendimento.');
      }

      // Resolve language according to 5-level precedence
      const resolvedLang = resolveBuyerLanguage({
        attendanceDefaultLang: data.defaultLanguage,
      });
      setLanguage(resolvedLang);

      // Build safe FlowConfig from published snapshot
      const greetingText = data.greeting
        ? data.greeting[resolvedLang] || data.greeting.pt
        : 'Olá! Como posso te ajudar hoje?';

      const initialStartNodeId = data.mode === 'funnel' && data.funnel
        ? data.funnel.startNodeId
        : 'public_start_greeting';

      const initialNodes = data.mode === 'funnel' && data.funnel
        ? data.funnel.nodes
        : {
            public_start_greeting: {
              id: 'public_start_greeting',
              type: 'text' as const,
              delayBeforeSeconds: 1,
              content: {
                pt: data.greeting?.pt || greetingText,
                en: data.greeting?.en || greetingText,
                es: data.greeting?.es || greetingText,
              },
            },
          };

      const constructedFlow: FlowConfig = {
        id: `pub_${data.slug}`,
        name: `Atendimento ${data.attendant.name}`,
        mode: data.mode,
        public_slug: data.slug,
        published_status: 'active',
        autonomous_product_name: data.product_name,
        autonomous_product_price: data.price_formatted || '',
        autonomous_checkout_link: data.checkout_link,
        attendant: {
          name: data.attendant.name,
          avatarUrl: data.attendant.avatarUrl,
          verifiedBadge: data.attendant.verifiedBadge,
          isBusinessAccount: data.attendant.isBusinessAccount,
          statusType: data.attendant.statusType,
          lastSeenTime: data.attendant.lastSeenTime,
          description: data.attendant.description,
        },
        startNodeId: initialStartNodeId,
        nodes: initialNodes,
        payment_config: data.payment_config,
        defaultFunnelLanguage: data.defaultLanguage,
        agent_active_config: {
          version: 1,
          product_name: data.product_name || 'Meu Produto',
          raw_text: '',
          checkout_link: data.checkout_link || '',
        },
      };

      setFlow(constructedFlow);
    } catch (err: any) {
      console.error('[PublicChatPage] Error loading public attendance:', err);
      setErrorState('error');
      setErrorMessage('Não foi possível conectar ao atendimento. Verifique sua conexão e tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPublishedAttendance();
  }, [slug]);

  // Loading state
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[100dvh] min-h-[100svh] w-screen bg-[#111b21] text-slate-100 p-6 select-none">
        <div className="flex flex-col items-center gap-4 bg-[#202c33] p-8 rounded-3xl border border-[#2a3942] shadow-2xl max-w-sm text-center">
          <div className="relative">
            <div className="w-16 h-16 rounded-full bg-[#00a884]/10 flex items-center justify-center text-[#00a884] animate-pulse">
              <MessageCircle className="w-8 h-8" />
            </div>
            <Loader2 className="w-6 h-6 text-[#00a884] animate-spin absolute -bottom-1 -right-1" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#e9edef]">Conectando ao Atendimento</h2>
            <p className="text-xs text-[#8696a0] mt-1">Carregando conversa segura protegida por criptografia...</p>
          </div>
        </div>
      </div>
    );
  }

  // Error States (Not Found, Deactivated, Unpublished, Network Failure)
  if (errorState || !flow) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[100dvh] min-h-[100svh] w-screen bg-[#111b21] text-slate-100 p-6 select-none">
        <div className="flex flex-col items-center gap-4 bg-[#202c33] p-8 rounded-3xl border border-[#2a3942] shadow-2xl max-w-md text-center">
          <div className="w-16 h-16 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
            <AlertCircle className="w-8 h-8" />
          </div>

          <div>
            <h2 className="text-lg font-bold text-[#e9edef]">
              {errorState === 'not_found'
                ? 'Atendimento Não Encontrado'
                : errorState === 'deactivated'
                ? 'Atendimento Desativado'
                : errorState === 'unpublished'
                ? 'Atendimento Não Publicado'
                : 'Falha Temporária de Conexão'}
            </h2>
            <p className="text-xs text-[#8696a0] mt-2 leading-relaxed">
              {errorMessage || 'Por favor, confira o link recebido ou tente novamente mais tarde.'}
            </p>
          </div>

          <button
            type="button"
            onClick={loadPublishedAttendance}
            className="mt-3 flex items-center gap-2 bg-[#00a884] hover:bg-[#008f6f] text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-lg transition-all active:scale-95"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Tentar Novamente</span>
          </button>
        </div>
      </div>
    );
  }

  // Render Full WhatsApp Web Chat
  return (
    <div className="flex flex-col h-[100dvh] h-[100svh] w-screen overflow-hidden bg-[#111b21] font-sans text-slate-100">
      <div className="w-full h-full flex items-center justify-center p-0 md:p-4">
        <div className="w-full h-full max-w-none md:max-w-[440px] max-h-none md:max-h-[900px] rounded-none md:rounded-3xl overflow-hidden shadow-none md:shadow-2xl border-0 md:border md:border-[#2a3942] flex flex-col">
          <ChatContainer
            flow={flow}
            language={language}
            onLanguageChange={setLanguage}
            isPublicView={true}
            publicSlug={slug}
          />
        </div>
      </div>
    </div>
  );
};

export default PublicChatPage;
