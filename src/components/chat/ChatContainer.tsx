import React, { useState, useEffect, useRef } from 'react';
import { authHeaders } from '../../lib/authHeaders';
import { FlowConfig, FlowNode, ChoiceOption, SupportedLanguage } from '../../types';
import { ChatHeader } from './ChatHeader';
import { MessageBubble } from './MessageBubble';
import { ChoiceButtons } from './ChoiceButtons';
import { CheckoutModal } from './CheckoutModal';
import { PaymentCard } from './PaymentCard';
import { ProofUploadModal } from './ProofUploadModal';
import { UI_TEXT } from '../../lib/i18n';
import { getUtmParams } from '../../lib/tracking';
import { resolveNextNodeId } from '../../lib/funnelValidation';
import { getChatErrorText, getChatRequestFailureContent } from '../../lib/chatErrors';
import { getPaymentClaimReply } from '../../lib/paymentClaim';
import {
  getChatSimulatorStorageKey,
  loadChatSimulatorSession,
  saveChatSimulatorSession,
  clearChatSimulatorSession,
} from '../../lib/chatSimulatorSession';
import {
  getOrCreateBuyerSession,
  appendBuyerMessage,
  isMessageProcessed,
  saveBuyerActiveOrder,
  loadBuyerActiveOrder,
} from '../../lib/buyerSession';
import { Lock, Send, Sliders, ArrowDown, Smile, Mic, Paperclip, ShieldCheck, Clock, ArrowRight, BadgeCheck } from 'lucide-react';
import type { Order } from '../../types';

interface ChatMessageItem {
  id: string;
  clientMsgId?: string;
  node: FlowNode;
  sender: 'bot' | 'user';
  userText?: string;
  userAudioUrl?: string;
  userAudioDuration?: number;
  timestamp: string;
}

interface ChatSimulatorSnapshot {
  messages: ChatMessageItem[];
  currentNodeId: string | null;
  hasStarted: boolean;
  activeOptions: ChoiceOption[] | null;
  inputText: string;
  activeOrder: Order | null;
  checkoutOfferData: { url: string; orderId: string; provider?: string } | null;
}

function isChatSimulatorSnapshot(value: unknown): value is ChatSimulatorSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Partial<ChatSimulatorSnapshot>;
  return (
    Array.isArray(snapshot.messages) &&
    (snapshot.currentNodeId === null || typeof snapshot.currentNodeId === 'string') &&
    typeof snapshot.hasStarted === 'boolean' &&
    (snapshot.activeOptions === null || Array.isArray(snapshot.activeOptions)) &&
    typeof snapshot.inputText === 'string' &&
    (snapshot.activeOrder === null || typeof snapshot.activeOrder === 'object') &&
    (snapshot.checkoutOfferData === null ||
      (typeof snapshot.checkoutOfferData === 'object' &&
        typeof snapshot.checkoutOfferData.url === 'string' &&
        typeof snapshot.checkoutOfferData.orderId === 'string'))
  );
}

interface ChatContainerProps {
  flow: FlowConfig;
  language: SupportedLanguage;
  onLanguageChange?: (lang: SupportedLanguage) => void;
  userId?: string;
  isPublicView?: boolean;
  publicSlug?: string;
  onSubscriptionBlocked?: () => void;
  onUpdateFlow?: (flow: FlowConfig) => void;
  onOpenProfileSettings?: () => void;
  /**
   * Indica que a configuração remota (servidor) já foi aplicada ao flow.
   *
   * Sem isso, o simulador não consegue distinguir "a config acabou de chegar
   * do servidor" (não deve limpar a conversa) de "o vendedor mudou a config"
   * (deve reiniciar o simulador). Era exatamente isso que zerava a conversa do
   * simulador a cada reload da página.
   */
  remoteConfigLoaded?: boolean;
}

/**
 * Assinatura do flow que afeta o que o simulador renderiza.
 * Quando ela muda DEPOIS da config remota ser aplicada, o simulador reinicia.
 * CORREÇÃO (10/12/2026): o `public_slug` NÃO faz parte da assinatura. Antes,
 * cada regeneração aleatória de slug mudava a assinatura, resetava o simulador
 * e fazia a saudação duplicar a cada retorno à aba.
 */
function buildSimulatorFlowSignature(flow: FlowConfig): string {
  return [
    flow.id,
    flow.startNodeId,
    flow.mode,
    flow.autonomous_checkout_link || '',
    flow.payment_config?.defaultMethod || '',
    flow.payment_config?.externalLink?.url || '',
    flow.payment_config?.integratedProvider?.provider || '',
    flow.agent_version || 0,
    flow.agent_active_config?.version || 0,
  ].join('|');
}

export const ChatContainer: React.FC<ChatContainerProps> = ({
  flow,
  language,
  onLanguageChange,
  userId,
  isPublicView = false,
  publicSlug,
  onSubscriptionBlocked,
  onUpdateFlow,
  onOpenProfileSettings,
  remoteConfigLoaded = false,
}) => {
  const t = UI_TEXT[language] || UI_TEXT.pt;
  const utms = useRef(getUtmParams()).current;
  const simulatorStorageKey = getChatSimulatorStorageKey(userId, flow.id);
  const savedSimulatorSnapshot = isPublicView
    ? null
    : loadChatSimulatorSession<unknown>(simulatorStorageKey);
  const initialSimulatorSnapshot = useRef(
    isChatSimulatorSnapshot(savedSimulatorSnapshot) ? savedSimulatorSnapshot : null
  ).current;
  const restoredOrderId = useRef(initialSimulatorSnapshot?.activeOrder?.id || null);

  const [messages, setMessages] = useState<ChatMessageItem[]>(initialSimulatorSnapshot?.messages || []);
  const [currentNodeId, setCurrentNodeId] = useState<string | null>(
    initialSimulatorSnapshot?.currentNodeId ?? flow.startNodeId
  );
  const [headerStatus, setHeaderStatus] = useState<'online' | 'typing'>('online');
  const [hasStarted, setHasStarted] = useState(initialSimulatorSnapshot?.hasStarted || false);
  const [activeOptions, setActiveOptions] = useState<ChoiceOption[] | null>(
    initialSimulatorSnapshot?.activeOptions || null
  );

  // User input state for interactive AI questions
  const [inputText, setInputText] = useState(initialSimulatorSnapshot?.inputText || '');
  const [showEmoji, setShowEmoji] = useState(false);
  const [isAiResponding, setIsAiResponding] = useState(false);

  // Modals state
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [checkoutOfferData, setCheckoutOfferData] = useState<{
    url: string;
    orderId: string;
    provider?: string;
  } | null>(initialSimulatorSnapshot?.checkoutOfferData || null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Estados de Pedidos e Pagamento (Etapa 5)
  const [activeOrder, setActiveOrder] = useState<Order | null>(
    initialSimulatorSnapshot?.activeOrder || null
  );
  const [isProofModalOpen, setIsProofModalOpen] = useState(false);
  const [isCheckingOrderStatus, setIsCheckingOrderStatus] = useState(false);

  const handleCheckOrderStatus = async () => {
    if (!activeOrder?.id) return;
    setIsCheckingOrderStatus(true);
    try {
      const slug = activeOrder.slug || publicSlug || flow.public_slug || 'atendimento-oficial';
      const session = getOrCreateBuyerSession(slug, language);
      const res = await fetch(
        `/api/payment/status?orderId=${encodeURIComponent(activeOrder.id)}&buyerSessionId=${encodeURIComponent(session.sessionId)}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.order) {
          const merged = { ...(activeOrder || {}), ...data.order, slug: data.order.slug || activeOrder.slug || slug };
          setActiveOrder(merged as Order);
          if (isPublicView && publicSlug) saveBuyerActiveOrder(publicSlug, merged);
          if ((data.order.financialStatus === 'confirmed' || data.order.deliveryStatus === 'delivered') && data.order.deliveryPayload) {
            const deliveryId = `delivery_${data.order.id}`;
            const trustPending = data.order.financialStatus !== 'confirmed';
            const text = trustPending
              ? 'Eu confio em você: já te enviei o material aqui no chat e também por e-mail. Agora fico no aguardo do teu pagamento pelo Pix do cartão acima.'
              : 'Pagamento confirmado! Seu material foi liberado aqui no chat, no cartão do pedido acima, e também foi enviado para o seu e-mail.';
            setMessages((prev) => prev.some((m) => m.id === deliveryId) ? prev : [...prev, { id: deliveryId, node: { id: deliveryId, type: 'text', content: { pt: text, en: text, es: text } }, sender: 'bot', timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }]);
            if (isPublicView && publicSlug) appendBuyerMessage(publicSlug, { id: deliveryId, sender: 'bot', text, nodeType: 'text', timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
          }
          if (data.order.financialStatus === 'confirmed') {
            const checkoutNode = Object.values(flow.nodes).find((n) => n.type === 'checkout');
            if (checkoutNode?.nextNodeId) {
              setCurrentNodeId(checkoutNode.nextNodeId);
            }
          }
        }
      }
    } catch (err) {
      console.warn('Falha ao verificar status do pedido:', err);
    } finally {
      setIsCheckingOrderStatus(false);
    }
  };

  useEffect(() => {
    if (!activeOrder?.id) return;
    if (!isPublicView && activeOrder.id !== restoredOrderId.current) return;
    restoredOrderId.current = null;
    void handleCheckOrderStatus();
    if (activeOrder.financialStatus === 'confirmed' && activeOrder.deliveryStatus === 'delivered') return;
    const timer = window.setInterval(() => { void handleCheckOrderStatus(); }, 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrder?.id, activeOrder?.financialStatus, activeOrder?.deliveryStatus, isPublicView]);

  const registerBuyerOrder = async (slug: string, method: string) => {
    const session = getOrCreateBuyerSession(slug, language);
    const response = await fetch('/api/payment/order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug,
        buyerSessionId: session.sessionId,
        method,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.order) {
      throw new Error(result.error || 'Não foi possível registrar o pedido.');
    }

    const order = { ...result.order, slug };
    const withMeta = { ...order, metadata: { brCode: result.pix?.brCode } };
    setActiveOrder(withMeta);
    if (isPublicView && publicSlug) saveBuyerActiveOrder(publicSlug, withMeta);
    return order;
  };

  /** Salva o e-mail do comprador no pedido (garantia de entrega fora do chat). */
  const saveBuyerEmail = async (email: string): Promise<boolean> => {
    if (!activeOrder?.id) return false;
    try {
      const response = await fetch('/api/payment/buyer-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: activeOrder.id,
          buyerSessionId: getOrCreateBuyerSession(activeOrder.slug || publicSlug || '', language).sessionId,
          email,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) return false;
      setActiveOrder((prev) => {
        const merged = prev ? { ...prev, ...(result.order || {}), buyerEmail: result.order?.buyerEmail || email } : prev;
        if (merged && isPublicView && publicSlug) saveBuyerActiveOrder(publicSlug, merged);
        return merged;
      });
      if (result.order?.deliveryStatus === 'delivered') void handleCheckOrderStatus();
      return true;
    } catch (err) {
      console.error('Erro ao salvar e-mail do comprador:', err);
      return false;
    }
  };

  const lastMessageRef = useRef<HTMLDivElement>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);

  // Restore persisted session messages on mount (for public buyer chat)
  useEffect(() => {
    if (isPublicView && publicSlug) {
      const savedOrder0 = loadBuyerActiveOrder(publicSlug);
      if (savedOrder0?.id) setActiveOrder(savedOrder0 as Order);
      const session = getOrCreateBuyerSession(publicSlug, language);
      if (session.messages && session.messages.length > 0) {
        const restored: ChatMessageItem[] = session.messages.map((m) => ({
          id: m.id,
          clientMsgId: m.clientMsgId,
          sender: m.sender,
          userText: m.text,
          userAudioUrl: m.audioUrl,
          userAudioDuration: m.audioDuration,
          timestamp: m.timestamp,
          node: {
            id: m.id,
            type: m.nodeType || (m.audioUrl ? 'audio' : 'text'),
            content: { pt: m.text || '', en: m.text || '', es: m.text || '' },
            mediaUrl: m.mediaUrl,
            fileData: m.fileData,
            checkoutOffer: m.checkoutUrl
              ? {
                checkoutUrl: m.checkoutUrl,
                buttonText: { pt: 'COMPRAR AGORA', en: 'BUY NOW', es: 'COMPRAR AHORA' },
              }
              : undefined,
          },
        }));
        const savedOrder = loadBuyerActiveOrder(publicSlug);
        if (savedOrder?.id) setActiveOrder(savedOrder as Order);
        setMessages(restored);
        setCurrentNodeId(null);
        // BUG DE RELOAD: sem restaurar `hasStarted`, a conversa voltava do
        // início (a tela mostrava apenas o botão "INICIAR ATENDIMENTO").
        setHasStarted(true);
      }
    }
  }, [isPublicView, publicSlug, language]);

  useEffect(() => {
    if (isPublicView) return;
    saveChatSimulatorSession<ChatSimulatorSnapshot>(simulatorStorageKey, {
      messages,
      currentNodeId,
      hasStarted,
      activeOptions,
      inputText,
      activeOrder,
      checkoutOfferData,
    });
  }, [
    activeOrder,
    activeOptions,
    checkoutOfferData,
    currentNodeId,
    hasStarted,
    inputText,
    isPublicView,
    messages,
    simulatorStorageKey,
  ]);

  /**
   * Quando o flow é atualizado DEPOIS da config remota ser aplicada (ex.: após
   * publicar), reinicia o simulador para carregar a nova configuração
   * imediatamente, sem precisar recarregar a página.
   *
   * BUG DE RELOAD: antes, este efeito rodava já no primeiro render e limpava a
   * sessão salva — a conversa do simulador voltava do início a cada reload.
   * Agora a sessão só é limpa quando a config muda DEPOIS de carregada.
   */
  const remoteConfigAppliedRef = useRef(false);
  const simulatorFlowSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (isPublicView) return;

    const signature = buildSimulatorFlowSignature(flow);
    const justAppliedRemoteConfig = remoteConfigLoaded && !remoteConfigAppliedRef.current;
    remoteConfigAppliedRef.current = remoteConfigLoaded;

    if (!remoteConfigLoaded || justAppliedRemoteConfig) {
      // Ainda não há config do servidor (ou ela acabou de chegar):
      // guarda a assinatura como referência e PRESERVA a conversa restaurada.
      simulatorFlowSignatureRef.current = signature;
      return;
    }

    const previousSignature = simulatorFlowSignatureRef.current;
    simulatorFlowSignatureRef.current = signature;
    if (previousSignature === null || previousSignature === signature) return;

    clearChatSimulatorSession(simulatorStorageKey);
    setHasStarted(false);
    setActiveOrder(null);
    setCheckoutOfferData(null);
    setCheckoutError(null);
    setMessages([]);
    setCurrentNodeId(flow.startNodeId);
  }, [
    // Só reinicia o simulador quando algo que afeta a conversa muda de verdade.
    // Evita re-inicialização (e saudação duplicada) ao apenas trocar de aba.
    // O slug NÃO está aqui de propósito: mudar só o slug não reinicia o chat.
    flow.autonomous_checkout_link,
    flow.payment_config?.defaultMethod,
    flow.payment_config?.externalLink?.url,
    flow.agent_structured_data?.product_name,
    flow.agent_structured_data?.pricing?.cash_price,
    flow.startNodeId,
    isPublicView,
    simulatorStorageKey,
]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    if (lastMessageRef.current) {
      lastMessageRef.current.scrollIntoView({ behavior, block: 'end' });
    }
    stickToBottomRef.current = true;
    setHasNewMessages(false);
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    const scrolledUp = distanceToBottom > 100;
    // Só desliga o auto-scroll quando a pessoa rola para cima de propósito.
    // Mensagem longa alinhada pelo início não pode desligar as próximas.
    if (distanceToBottom <= 100) stickToBottomRef.current = true;
    else if (target.scrollTop < lastScrollTopRef.current - 2) stickToBottomRef.current = false;
    lastScrollTopRef.current = target.scrollTop;
    setIsScrolledUp(scrolledUp);
    if (!scrolledUp) {
      setHasNewMessages(false);
    }
  };

  const getCurrentTimeString = () => {
    const now = new Date();
    return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  // Play subtle WhatsApp incoming notification sound using Web Audio API
  const playIncomingSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
    } catch {
      // AudioContext might be blocked before first user gesture
    }
  };

  useEffect(() => {
    if (!lastMessageRef.current) return;

    const lastMessage = messages[messages.length - 1];
    if (!stickToBottomRef.current && lastMessage?.sender !== 'user') {
      setHasNewMessages(true);
      return;
    }
    stickToBottomRef.current = true;

    const el = lastMessageRef.current;
    const isLongMessage = el.offsetHeight > window.innerHeight * 0.6; // maior que 60% da tela

    if (isLongMessage) {
      // Texto grande: mostra o INÍCIO
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      // Texto curto: mostra o FINAL normal. Repete após layout/imagem
      // carregar, porque a altura pode crescer depois do primeiro scroll.
      el.scrollIntoView({ behavior: 'smooth', block: 'end' });
      const timers = [120, 500].map((ms) => setTimeout(() => {
        const box = messagesContainerRef.current;
        if (box && stickToBottomRef.current) box.scrollTop = box.scrollHeight;
      }, ms));
      return () => timers.forEach(clearTimeout);
    }
  }, [messages, headerStatus, activeOptions]); // roda toda vez que chega mensagem nova

  // Autonomous Mode Initialization Engine (100% IA Autônoma)
  // Envia a mensagem inicial do nó startNodeId (se existir) e depois a IA assume livremente
  useEffect(() => {
    if (!hasStarted || !currentNodeId) return;
    const node = flow.nodes[currentNodeId];
    if (!node) return;

    // 1. Etapa desabilitada: pula para a próxima com segurança
    if (node.disabled) {
      const nextId = resolveNextNodeId(node, flow.nodes, Object.keys(flow.nodes));
      setCurrentNodeId(nextId);
      return;
    }

    const delay =
      (node.delayBeforeSeconds ? node.delayBeforeSeconds * 1000 : node.delayBeforeMs) ?? 1500;
    setHeaderStatus('typing');

    const timer = setTimeout(() => {
      setHeaderStatus('online');
      playIncomingSound();

      const newItem: ChatMessageItem = {
        id: `${node.id}_${Date.now()}`,
        node,
        sender: 'bot',
        timestamp: getCurrentTimeString(),
      };

      // CORREÇÃO (10/12/2026): dedup da saudação. Ao trocar de aba o
      // ChatContainer desmonta e remonta, restaurando a sessão salva; sem
      // esta guarda, o efeito do nó inicial anexava uma nova saudação por
      // cima da restaurada a cada retorno. Não anexa se já existir uma
      // mensagem deste mesmo nó na conversa.
      setMessages((prev) => {
        if (prev.some((m) => m.node.id === node.id)) return prev;
        return [...prev, newItem];
      });

      if (isPublicView && publicSlug) {
        appendBuyerMessage(publicSlug, {
          id: newItem.id,
          sender: 'bot',
          text: node.content?.[language] || node.content?.pt,
          mediaUrl: node.mediaUrl || node.uploadedImageUrl || node.mediaUrls?.[language] || node.mediaUrls?.pt || node.uploadedAudioUrl,
          nodeType: node.type,
          fileData: node.fileData,
          checkoutUrl: node.checkoutOffer?.checkoutUrl,
          timestamp: newItem.timestamp,
        });
      }

      if (node.type === 'checkout') {
        const checkoutUrl =
          node.checkoutOffer?.checkoutUrl ||
          flow.payment_config?.externalLink?.url ||
          flow.autonomous_checkout_link;
        if (checkoutUrl) {
          const currentSlug = publicSlug || flow.public_slug || 'atendimento-oficial';
          const method = flow.payment_config?.defaultMethod || 'external_link';
          const provider =
            method === 'integrated' ? flow.payment_config?.integratedProvider?.provider : undefined;
          setCheckoutError(null);
          void registerBuyerOrder(currentSlug, method)
            .then((order) => setCheckoutOfferData({ url: checkoutUrl, orderId: order.publicId, provider }))
            .catch((error) => {
              console.error('Erro ao registrar pedido:', error);
              setCheckoutError(error.message || 'Não foi possível registrar o pedido.');
            });
        }
      }

      if (node.options && node.options.length > 0) {
        setActiveOptions(node.options);
        setCurrentNodeId(null);
        return;
      }

      // Modo Autônomo: após mensagem inicial (ou se não houver startNodeId), IA assume controle livre
      setCurrentNodeId(null);
    }, delay);

    return () => clearTimeout(timer);
  }, [currentNodeId, flow, language, hasStarted]);

  // Handle user selecting quick response option
  const handleSelectOption = (option: ChoiceOption) => {
    setActiveOptions(null);
    const userText = option.label[language] || option.label.pt;

    const userMsg: ChatMessageItem = {
      id: `user_${Date.now()}`,
      node: { id: `opt_resp_${Date.now()}`, type: 'text' },
      sender: 'user',
      userText,
      timestamp: getCurrentTimeString(),
    };

    setMessages((prev) => [...prev, userMsg]);

    if (option.nextNodeId) {
      setTimeout(() => {
        setCurrentNodeId(option.nextNodeId || null);
      }, 700);
    }
  };

  // Handle free-form user message responded by Gemini AI (Autonomous Mode)
  const handleSendCustomMessage = async (e?: React.FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const textToSend = (overrideText ?? inputText).trim();
    if (!textToSend || isAiResponding) return;
    let requestController: AbortController | null = null;
    let requestTimeout: number | null = null;

    const clientMsgId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    if (isPublicView && publicSlug && isMessageProcessed(publicSlug, clientMsgId)) {
      return;
    }

    setInputText('');

    // Append outgoing user message
    const userMsg: ChatMessageItem = {
      id: clientMsgId,
      clientMsgId,
      node: { id: `custom_${Date.now()}`, type: 'text' },
      sender: 'user',
      userText: textToSend,
      timestamp: getCurrentTimeString(),
    };

    setMessages((prev) => [...prev, userMsg]);

    if (isPublicView && publicSlug) {
      appendBuyerMessage(publicSlug, {
        id: clientMsgId,
        clientMsgId,
        sender: 'user',
        text: userMsg.userText,
        nodeType: 'text',
        timestamp: userMsg.timestamp,
      });
    }

    setIsAiResponding(true);
    setHeaderStatus('typing');

    try {
      // Build conversation history
      const history = messages.slice(-8).map((m) => ({
        role: m.sender === 'user' ? 'user' : 'model',
        text: m.userText || (m.node.content ? m.node.content[language] || m.node.content.pt : ''),
      }));

      const activeCfg = flow.agent_active_config;
      const checkoutNode = Object.values(flow.nodes).find((n) => n.type === 'checkout');
      const checkoutUrl =
        activeCfg?.checkout_link ||
        flow.autonomous_checkout_link ||
        checkoutNode?.checkoutOffer?.checkoutUrl ||
        '';

      const structuredData =
        activeCfg?.structured_data || flow.agent_structured_data;
      const productName =
        structuredData?.product_name ||
        (activeCfg?.product_name !== 'Meu Produto' ? activeCfg?.product_name : '') ||
        (flow.autonomous_product_name !== 'Meu Produto'
          ? flow.autonomous_product_name
          : '') ||
        '';
      const displayProductName =
        productName ||
        'Meu Produto';
      const productPrice =
        structuredData?.pricing?.cash_price ||
        flow.autonomous_product_price ||
        '';

      let promptText =
        activeCfg?.raw_text ||
        flow.autonomous_prompt ||
        '';
      // CORREÇÃO (10/12/2026): fallback do briefing. Se o flow local estiver
      // vazio (config remota ainda não carregou no painel), busca o briefing
      // no servidor em vez de recusar o teste. Sem isso, o simulador do
      // painel recusava sempre que a config não tinha sido carregada.
      let remoteBriefing: { prompt?: string; structuredData?: typeof structuredData; checkoutLink?: string } | null = null;
      if (!isPublicView && !promptText.trim() && userId) {
        try {
          const configRes = await fetch(`/api/agent/config?userId=${encodeURIComponent(userId)}`, {
            headers: await authHeaders(userId),
          });
          if (configRes.ok) {
            const configData = await configRes.json().catch(() => ({}));
            const sellerSlug = configData?.flow?.public_slug || configData?.public_slug;
            const fetchedPrompt = sellerSlug && flow.public_slug && sellerSlug !== flow.public_slug
              ? ''
              : configData?.autonomous_prompt ||
              configData?.flow?.autonomous_prompt ||
              configData?.active_config?.raw_text ||
              '';
            if (fetchedPrompt.trim()) {
              promptText = fetchedPrompt;
              remoteBriefing = {
                prompt: fetchedPrompt,
                structuredData:
                  configData?.structured_data ||
                  configData?.flow?.agent_structured_data ||
                  configData?.active_config?.structured_data,
                checkoutLink:
                  configData?.autonomous_checkout_link ||
                  configData?.flow?.autonomous_checkout_link ||
                  configData?.active_config?.checkout_link,
              };
            }
          }
        } catch {
          // Servidor indisponível: cai no aviso de configuração abaixo.
        }
      }

      // Interceptação de "já paguei" / envio de comprovante (Etapa 5)
      // REGRA DE OURO: A IA NUNCA marca pagamento como pago com base em mensagens do comprador!
      const lowerText = textToSend.toLowerCase();
      const isClaimingPayment =
        lowerText.includes('paguei') ||
        lowerText.includes('ja paguei') ||
        lowerText.includes('já paguei') ||
        lowerText.includes('fiz o pix') ||
        lowerText.includes('enviei o pix') ||
        lowerText.includes('mandei o pix');

      if (isClaimingPayment) {
        if (activeOrder?.id) await handleCheckOrderStatus();
        setHeaderStatus('online');
        playIncomingSound();
        const paymentMethod =
          activeOrder?.method || flow.payment_config?.defaultMethod || 'external_link';
        const delivered = activeOrder?.deliveryStatus === 'delivered' || activeOrder?.financialStatus === 'confirmed';
        const paymentClaimReply = delivered
          ? 'Seu material já está liberado aqui no chat, no cartão do pedido acima, com botão para baixar. Também enviamos para o seu e-mail.'
          : getPaymentClaimReply(paymentMethod);

        const claimMsg: ChatMessageItem = {
          id: `claim_${Date.now()}`,
          node: {
            id: `claim_node_${Date.now()}`,
            type: 'text',
            content: { pt: paymentClaimReply, en: paymentClaimReply, es: paymentClaimReply },
          },
          sender: 'bot',
          timestamp: getCurrentTimeString(),
        };

        setMessages((prev) => [...prev, claimMsg]);
        if (isPublicView && publicSlug) {
          appendBuyerMessage(publicSlug, {
            id: claimMsg.id,
            sender: 'bot',
            text: paymentClaimReply,
            nodeType: 'text',
            timestamp: claimMsg.timestamp,
          });
        }
        return;
      }

      if (!isPublicView && !promptText.trim()) {
        const warning = {
          pt: 'Configure e ative o agente em “Configurar Agente” antes de testar. Ainda não há briefing do produto para orientar as respostas.',
          en: 'Configure and activate the agent in “Configure Agent” before testing. There is no product brief to guide its responses yet.',
          es: 'Configura y activa el agente en “Configurar Agente” antes de probarlo. Aún no hay información del producto para guiar sus respuestas.',
        };
        const warningMsg: ChatMessageItem = {
          id: `agent_setup_${Date.now()}`,
          node: {
            id: `agent_setup_node_${Date.now()}`,
            type: 'text',
            content: warning,
          },
          sender: 'bot',
          timestamp: getCurrentTimeString(),
        };
        setHeaderStatus('online');
        setMessages((prev) => [...prev, warningMsg]);
        return;
      }

      requestController = new AbortController();
      requestTimeout = window.setTimeout(() => requestController?.abort(), 60_000);
      const response = await fetch('/api/chat', {
        method: 'POST',
        signal: requestController.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(!isPublicView && userId ? await authHeaders(userId) : {}),
        },
        body: JSON.stringify({
          message: textToSend,
          userId: isPublicView ? undefined : userId,
          history,
          language,
          mode: 'autonomous',
          // No chat público o servidor recarrega a configuração publicada pelo slug.
          // Isso garante que a IA use o briefing real, e não dados manipuláveis no navegador.
          slug: isPublicView ? publicSlug || flow.public_slug : undefined,
          autonomous_prompt: promptText,
          autonomous_product_name: productName,
          autonomous_product_price: productPrice,
          autonomous_checkout_link: remoteBriefing?.checkoutLink || checkoutUrl,
          agent_active_config: activeCfg,
          agent_structured_data: remoteBriefing?.structuredData || structuredData,
          agent_media_library: isPublicView ? undefined : flow.agent_media_library,
          productContext: {
            attendantName: flow.attendant.name,
            productName,
            description: promptText,
            price: productPrice,
            checkoutUrl,
          },
        }),
      });

      // 1. Subscription Inactive / Blocked (Server-side 403)
      if (response.status === 403) {
        console.warn('[Security] 403 Forbidden: Subscription inactive on server');
        setHeaderStatus('online');
        if (onSubscriptionBlocked) {
          onSubscriptionBlocked();
        }
        return;
      }

      let responseBody: any = null;
      try {
        responseBody = await response.json();
      } catch {
        responseBody = null;
      }

      // 1b. Agente desligado ou atendimento pausado: aviso ao comprador,
      // sem nenhuma resposta de venda da IA.
      if (responseBody?.status === 'deactivated') {
        setHeaderStatus('online');
        const alertMsg: ChatMessageItem = {
          id: `deactivated_${Date.now()}`,
          node: {
            id: `deactivated_node_${Date.now()}`,
            type: 'text',
            content: {
              pt: responseBody.error || 'Atendimento temporariamente desativado.',
              en: responseBody.error || 'Attendance temporarily deactivated.',
              es: responseBody.error || 'Atención temporal desactivada.',
            },
          },
          sender: 'bot',
          timestamp: getCurrentTimeString(),
        };
        setMessages((prev) => [...prev, alertMsg]);
        return;
      }

      // 2. Rate Limit Exceeded (Server-side 429)
      if (response.status === 429) {
        const errorData = responseBody || {};
        setHeaderStatus('online');
        const alertMsg: ChatMessageItem = {
          id: `ratelimit_${Date.now()}`,
          node: {
            id: `ratelimit_node_${Date.now()}`,
            type: 'text',
            content: {
              pt: errorData.error || '⚠️ Limite de 20 mensagens por minuto excedido. Aguarde 1 minuto.',
              en: errorData.error || '⚠️ Rate limit of 20 requests per minute exceeded. Please wait 1 minute.',
              es: errorData.error || '⚠️ Límite de 20 mensajes por minuto excedido. Espere 1 minuto.',
            },
          },
          sender: 'bot',
          timestamp: getCurrentTimeString(),
        };
        setMessages((prev) => [...prev, alertMsg]);
        return;
      }

      if (!response.ok) {
        const errorString =
          (typeof responseBody?.error === 'string' && responseBody.error.trim()) ||
          (typeof responseBody?.message === 'string' && responseBody.message.trim()) ||
          'O servidor não respondeu corretamente.';

        setHeaderStatus('online');
        const errorText = {
          pt: getChatErrorText({
            statusCode: response.status,
            serverMessage: errorString,
            language: 'pt',
          }),
          en: getChatErrorText({
            statusCode: response.status,
            serverMessage: errorString,
            language: 'en',
          }),
          es: getChatErrorText({
            statusCode: response.status,
            serverMessage: errorString,
            language: 'es',
          }),
        };

        const errorMsg: ChatMessageItem = {
          id: `api_error_${Date.now()}`,
          node: {
            id: `api_error_node_${Date.now()}`,
            type: 'text',
            content: errorText,
          },
          sender: 'bot',
          timestamp: getCurrentTimeString(),
        };
        setMessages((prev) => [...prev, errorMsg]);
        return;
      }

      const data = responseBody;
      const reply = data.reply || 'Estou aqui para te ajudar! Caso queira garantir sua vaga, o acesso com desconto é imediato.';
      const selectedImage =
        data.image && typeof data.image.url === 'string' ? data.image : null;

      setHeaderStatus('online');
      playIncomingSound();

      const aiMsg: ChatMessageItem = {
        id: `ai_${Date.now()}`,
        node: {
          id: `ai_node_${Date.now()}`,
          type: selectedImage ? 'image' : 'text',
          content: { pt: reply, en: reply, es: reply },
          mediaUrl: selectedImage?.url,
          uploadedImageName: selectedImage?.name,
        },
        sender: 'bot',
        timestamp: getCurrentTimeString(),
      };

      setMessages((prev) => [...prev, aiMsg]);

      if (isPublicView && publicSlug) {
        appendBuyerMessage(publicSlug, {
          id: aiMsg.id,
          sender: 'bot',
          text: reply,
          nodeType: selectedImage ? 'image' : 'text',
          mediaUrl: selectedImage?.url,
          timestamp: aiMsg.timestamp,
        });
      }

      // If AI triggered closing/checkout or returned checkoutUrl, attach interactive checkout card!
      if (data.checkoutUrl || data.paymentAvailable) {
        const offerUrl = data.checkoutUrl || '';

        const currentSlug = publicSlug || flow.public_slug || 'atendimento-oficial';
        const method = flow.payment_config?.defaultMethod || 'external_link';
        const provider =
          method === 'integrated' ? flow.payment_config?.integratedProvider?.provider : undefined;
        let order;
        try {
          order = await registerBuyerOrder(currentSlug, method);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Não foi possível registrar o pedido.';
          setCheckoutError(message);
          const errorMsg: ChatMessageItem = {
            id: `checkout_error_${Date.now()}`,
            node: {
              id: `checkout_error_node_${Date.now()}`,
              type: 'text',
              content: {
                pt: `Não consegui preparar seu pedido com segurança: ${message}`,
                en: `I could not prepare your order securely: ${message}`,
                es: `No pude preparar tu pedido de forma segura: ${message}`,
              },
            },
            sender: 'bot',
            timestamp: getCurrentTimeString(),
          };
          setMessages((prev) => [...prev, errorMsg]);
          return;
        }
        const paymentUrl =
          offerUrl ||
          flow.payment_config?.externalLink?.url ||
          flow.autonomous_checkout_link ||
          '';
        if (paymentUrl) setCheckoutOfferData({ url: paymentUrl, orderId: order.publicId, provider });

        const checkoutCardMsg: ChatMessageItem = {
          id: `checkout_offer_${Date.now()}`,
          node: {
            id: `checkout_card_${Date.now()}`,
            type: 'checkout',
            content: {
              pt: `Pedido: ${displayProductName}`,
              en: `⚡ SECURE PAYMENT: ${displayProductName}\n\nClick the button below to complete your purchase securely:`,
              es: `⚡ ACCESO HABILITADO: ${displayProductName}\n\nHaz clic en el botón de abajo para completar tu compra de forma segura:`,
            },
            checkoutOffer: {
              checkoutUrl: offerUrl,
              buttonText: {
                pt: `GARANTIR ${displayProductName.toUpperCase()}`,
                en: `GET ${displayProductName.toUpperCase()}`,
                es: `OBTENER ${displayProductName.toUpperCase()}`,
              },
              openInModal: true,
            },
          },
          sender: 'bot',
          timestamp: getCurrentTimeString(),
        };

        setTimeout(() => {
          setMessages((prev) => [...prev, checkoutCardMsg]);
          if (isPublicView && publicSlug) {
            appendBuyerMessage(publicSlug, {
              id: checkoutCardMsg.id,
              sender: 'bot',
              text: checkoutCardMsg.node.content?.pt,
              checkoutUrl: offerUrl,
              nodeType: 'checkout',
              timestamp: checkoutCardMsg.timestamp,
            });
          }
          playIncomingSound();
        }, 600);
      }
    } catch (err) {
      console.error('Error calling Gemini X1 Chat API:', err);
      setHeaderStatus('online');
      const errorMsg: ChatMessageItem = {
        id: `request_error_${Date.now()}`,
        node: {
          id: `request_error_node_${Date.now()}`,
          type: 'text',
          content: getChatRequestFailureContent({
            timedOut: requestController?.signal.aborted,
          }),
        },
        sender: 'bot',
        timestamp: getCurrentTimeString(),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      if (requestTimeout !== null) window.clearTimeout(requestTimeout);
      setIsAiResponding(false);
    }
  };


  // Tela inicial premium (antes de iniciar): foto/nome configurados pelo
  // vendedor no painel, selo azul de verificado. Ao clicar, entra na
  // conversa que simula o WhatsApp, sem nenhuma mudança nela.
  if (!hasStarted) {
    const attendantName = flow.attendant.name || 'Atendimento';
    const initials = attendantName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('');
    return (
      <div className="whatsapp-container flex flex-col w-full max-w-md mx-auto shadow-2xl overflow-hidden relative bg-black text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 90% 55% at 50% 0%, rgba(0,230,118,0.22), transparent 65%), radial-gradient(ellipse 80% 45% at 50% 108%, rgba(0,230,118,0.16), transparent 65%)',
          }}
        />
        <div className="relative flex-1 flex flex-col items-center justify-center px-8 py-10 text-center">
          {flow.attendant.avatarUrl ? (
            <img
              src={flow.attendant.avatarUrl}
              alt={attendantName}
              className="w-32 h-32 rounded-full aspect-square object-cover border-4 border-[#00e676] shadow-[0_0_45px_rgba(0,230,118,0.45)] bg-[#111]"
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : (
            <div className="w-32 h-32 rounded-full aspect-square flex items-center justify-center border-4 border-[#00e676] shadow-[0_0_45px_rgba(0,230,118,0.45)] bg-[#0b2e1f] text-4xl font-bold text-[#00e676]">
              {initials}
            </div>
          )}

          <div className="mt-6 flex items-center justify-center gap-2 max-w-full">
            <h1 className="text-2xl font-bold tracking-tight truncate">{attendantName}</h1>
            {flow.attendant.verifiedBadge !== false && (
              <BadgeCheck className="w-6 h-6 shrink-0 text-white fill-[#0095f6]" aria-label="Conta verificada" />
            )}
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-white/70">
            <span className="w-2.5 h-2.5 rounded-full bg-[#00e676] shadow-[0_0_8px_rgba(0,230,118,0.9)]" />
            online agora
          </p>

          <p className="mt-10 text-xl font-semibold">Olá! Seja bem-vindo.</p>
          <p className="mt-1.5 text-sm text-white/60">Toque para começar o atendimento</p>

          <button
            type="button"
            onClick={() => setHasStarted(true)}
            className="mt-8 w-full max-w-[22rem] min-h-14 rounded-full bg-[#00e676] px-6 py-4 text-base font-extrabold tracking-wide text-black shadow-[0_0_35px_rgba(0,230,118,0.45)] transition-all hover:bg-[#00f07d] active:scale-[0.98] flex items-center justify-center gap-2"
          >
            INICIAR ATENDIMENTO
            <ArrowRight className="w-5 h-5" />
          </button>

          <div className="mt-10 w-full max-w-[22rem] flex flex-col items-center text-center text-sm text-white/80">
            <p className="flex w-full items-center justify-center gap-2.5 py-2.5 border-b border-white/10">
              <ShieldCheck className="w-5 h-5 text-[#00e676] shrink-0" />
              Atendimento humanizado
            </p>
            <p className="flex w-full items-center justify-center gap-2.5 py-2.5">
              <Clock className="w-5 h-5 text-[#00e676] shrink-0" />
              Resposta imediata
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="whatsapp-container flex flex-col w-full max-w-md mx-auto shadow-2xl bg-[#efeae2] whatsapp-bg overflow-hidden relative border-x border-gray-300">
      {/* WhatsApp Header */}
      <ChatHeader
        name={flow.attendant.name}
        avatarUrl={flow.attendant.avatarUrl}
        verified={flow.attendant.verifiedBadge}
        isBusinessAccount={flow.attendant.isBusinessAccount}
        statusType={flow.attendant.statusType}
        lastSeenTime={flow.attendant.lastSeenTime}
        description={flow.attendant.description}
        status={headerStatus}
        language={language}
        isPublicView={isPublicView}
        onOpenProfileSettings={onOpenProfileSettings}
      />

      {/* Chat Messages List */}
      <div
        ref={messagesContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto custom-scrollbar relative pb-24 p-3 flex flex-col justify-start"
      >
        <>
        {/* End-to-end Encryption Notice matching WhatsApp */}
        <div className="bg-[#ffeecd] text-[#54656f] text-[11px] rounded-lg p-2.5 mx-3 my-2 text-center shadow-xs flex items-center justify-center gap-1.5 select-none border border-[#fae2a6]">
          <Lock className="w-3.5 h-3.5 flex-shrink-0 text-[#8696a0]" />
          <span>{t.encryptionNotice}</span>
        </div>

        {/* Date Pill (TODAY / HOJE) */}
        <div className="flex justify-center my-1">
          <span className="bg-[#ffffff] text-[#54656f] text-[10px] font-semibold px-2.5 py-1 rounded-md shadow-xs uppercase tracking-wider select-none border border-black/5">
            {t.today}
          </span>
        </div>

        {/* Rendered Messages */}
        {messages.map((item, index) => (
          <div
            key={item.id}
            ref={index === messages.length - 1 ? lastMessageRef : null}
            id={`msg-${item.id}`}
          >
            {item.node.type === 'checkout' ? (
              <div className="flex justify-start mb-2.5 animate-bubble">
                <PaymentCard
                  orderId={activeOrder?.id || ''}
                  publicId={activeOrder?.publicId || ''}
                  productName={activeOrder?.productName || flow.autonomous_product_name || 'Meu Produto'}
                  amountFormatted={
                    activeOrder?.amountFormatted ||
                    flow.autonomous_product_price ||
                    'Acesso Imediato'
                  }
                  method={activeOrder?.method || flow.payment_config?.defaultMethod || 'pix_manual'}
                  availableMethods={flow.payment_config?.enabledMethods || ['external_link', 'pix_manual']}
                  pixData={{
                    keyValue: flow.payment_config?.pixManual?.keyValue,
                    keyType: flow.payment_config?.pixManual?.keyType || 'email',
                    receiverName:
                      flow.payment_config?.pixManual?.receiverName || flow.autonomous_product_name,
                    bankName: flow.payment_config?.pixManual?.bankName,
                    allowProofUpload: flow.payment_config?.pixManual?.allowProofUpload ?? true,
                    brCode: activeOrder?.metadata?.brCode,
                  }}
                  externalCheckoutUrl={
                    flow.payment_config?.externalLink?.url ||
                    flow.autonomous_checkout_link ||
                    item.node.checkoutOffer?.checkoutUrl
                  }
                  financialStatus={activeOrder?.financialStatus || 'pending'}
                  deliveryStatus={activeOrder?.deliveryStatus || 'locked'}
                  deliveryPayload={activeOrder?.deliveryPayload}
                  proofUploaded={Boolean(activeOrder?.proofUrl)}
                  buyerEmail={activeOrder?.buyerEmail}
                  onSaveEmail={activeOrder ? saveBuyerEmail : undefined}
                  onOpenProofModal={activeOrder ? () => setIsProofModalOpen(true) : undefined}
                  onOpenCheckout={() => {
                    if (checkoutOfferData?.orderId) setIsCheckoutOpen(true);
                  }}
                  onCheckStatus={handleCheckOrderStatus}
                  isCheckingStatus={isCheckingOrderStatus}
                  checkoutReady={Boolean(activeOrder && checkoutOfferData?.orderId)}
                  checkoutError={checkoutError}
                />
              </div>
            ) : (
              <MessageBubble
                node={item.node}
                sender={item.sender}
                userText={item.userText}
                userAudioUrl={item.userAudioUrl}
                userAudioDuration={item.userAudioDuration}
                avatarUrl={flow.attendant.avatarUrl}
                timestamp={item.timestamp}
                language={language}
                onOpenCheckout={() => setIsCheckoutOpen(true)}
              />
            )}
          </div>
        ))}

        {/* Typing indicator bubble if attendant is typing */}
        {headerStatus === 'typing' && (
          <div className="flex justify-start mb-2.5 animate-bubble">
            <div className="bg-white rounded-2xl rounded-tl-none px-4 py-2.5 shadow-sm border border-black/5 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-gray-400 animate-bounce"></span>
              <span className="w-2 h-2 rounded-full bg-gray-400 animate-bounce [animation-delay:0.2s]"></span>
              <span className="w-2 h-2 rounded-full bg-gray-400 animate-bounce [animation-delay:0.4s]"></span>
            </div>
          </div>
        )}

        {/* Interactive Choice Buttons */}
        {activeOptions && (
          <ChoiceButtons
            options={activeOptions}
            language={language}
            onSelect={handleSelectOption}
          />
        )}

        {/* Floating Indicator for New Messages when user is scrolled up */}
        {hasNewMessages && (
          <div className="sticky bottom-2 flex justify-center z-30 pointer-events-none mt-2">
            <button
              type="button"
              onClick={() => scrollToBottom('smooth')}
              className="pointer-events-auto bg-[#202c33] text-[#00a884] border border-[#00a884]/40 px-3 py-1 rounded-full text-xs font-semibold shadow-lg hover:bg-[#2a3942] flex items-center gap-1 transition-all animate-bounce"
            >
              <ArrowDown className="w-3.5 h-3.5" />
              <span>{t.newMessages || 'Novas mensagens'}</span>
            </button>
          </div>
        )}
        </>
      </div>

      {/* Caixa de digitação - igual referência 02.00.36: pill branca "Digite aqui..." + bolão verde enviar (IA autônoma) */}
      <footer className="w-full px-2 py-2 pb-safe z-50 flex items-end gap-2 flex-shrink-0" style={{ flexShrink: 0 }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendCustomMessage();
          }}
          className="flex items-center gap-2 w-full"
        >
          <textarea
            rows={1}
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSendCustomMessage();
              }
            }}
            maxLength={1000}
            placeholder="Digite aqui..."
            aria-label="Digite aqui..."
            className="flex-1 min-w-0 rounded-full px-5 py-3 text-[16px] text-[#111b21] placeholder-[#8696a0] focus:outline-none border-none shadow-[0_1px_2px_rgba(0,0,0,0.12)] resize-none bg-white max-h-28 custom-scrollbar leading-relaxed"
          />

          <button
            type={inputText.trim() ? 'submit' : 'button'}
            onClick={() => { if (!inputText.trim()) setInputText((v) => v); }}
            disabled={Boolean(inputText.trim()) && isAiResponding}
            className="bg-[#008069] text-white w-12 h-12 rounded-full hover:bg-[#007052] active:scale-95 transition-all shadow-[0_2px_6px_rgba(0,0,0,0.25)] shrink-0 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
            title={t.send}
            aria-label={inputText.trim() ? 'Enviar mensagem' : 'Enviar'}
          >
            <Send className="w-5 h-5 fill-current" />
          </button>
        </form>
      </footer>

      {/* Checkout Modal */}
      {checkoutOfferData && (
        <CheckoutModal
          isOpen={isCheckoutOpen}
          onClose={() => setIsCheckoutOpen(false)}
          checkoutUrl={checkoutOfferData.url}
          language={language}
          utms={utms}
          orderId={checkoutOfferData.orderId}
          provider={checkoutOfferData.provider}
        />
      )}

      {/* Proof Upload Modal (Etapa 5) */}
      <ProofUploadModal
        isOpen={isProofModalOpen}
        onClose={() => setIsProofModalOpen(false)}
        orderId={activeOrder?.id || ''}
        publicId={activeOrder?.publicId}
        buyerSessionId={
          getOrCreateBuyerSession(publicSlug || flow.public_slug || 'atendimento-oficial', language)
            .sessionId
        }
        buyerEmail={activeOrder?.buyerEmail}
        onProofSubmitted={(proofUrl) => {
          setActiveOrder((prev) => { const next = prev ? { ...prev, proofUrl } : null; if (next && isPublicView && publicSlug) saveBuyerActiveOrder(publicSlug, next); return next; });
          void handleCheckOrderStatus();
        }}
      />
    </div>
  );
};
