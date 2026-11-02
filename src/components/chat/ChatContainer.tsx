import React, { useState, useEffect, useRef } from 'react';
import { FlowConfig, FlowNode, ChoiceOption, SupportedLanguage } from '../../types';
import { ChatHeader } from './ChatHeader';
import { MessageBubble } from './MessageBubble';
import { ChoiceButtons } from './ChoiceButtons';
import { AudioRecorder } from './AudioRecorder';
import { KirvanoCheckoutModal } from './KirvanoCheckoutModal';
import { PaymentSuccessModal } from './PaymentSuccessModal';
import { PaymentCard } from './PaymentCard';
import { ProofUploadModal } from './ProofUploadModal';
import { UI_TEXT } from '../../lib/i18n';
import { getUtmParams } from '../../lib/tracking';
import { resolveNextNodeId } from '../../lib/funnelValidation';
import {
  getOrCreateBuyerSession,
  appendBuyerMessage,
  isMessageProcessed,
} from '../../lib/buyerSession';
import { Lock, Send, Sparkles, Sliders, ArrowDown } from 'lucide-react';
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
}) => {
  const t = UI_TEXT[language] || UI_TEXT.pt;
  const utms = useRef(getUtmParams()).current;

  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [currentNodeId, setCurrentNodeId] = useState<string | null>(flow.startNodeId);
  const [headerStatus, setHeaderStatus] = useState<'online' | 'typing' | 'recording'>('online');
  const [activeOptions, setActiveOptions] = useState<ChoiceOption[] | null>(null);
  const [isWaitingReply, setIsWaitingReply] = useState(false);
  const [pendingNextNodeId, setPendingNextNodeId] = useState<string | null>(null);
  const [isFunnelEnded, setIsFunnelEnded] = useState(false);

  // User input state for interactive AI questions
  const [inputText, setInputText] = useState('');
  const [isAiResponding, setIsAiResponding] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const recognitionRef = useRef<any>(null);
  const audioFileInputRef = useRef<HTMLInputElement>(null);

  // Modals state
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isSuccessOpen, setIsSuccessOpen] = useState(false);
  const [checkoutOfferData, setCheckoutOfferData] = useState<{ url: string; price: string } | null>(
    null
  );

  // Estados de Pedidos e Pagamento (Etapa 5)
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [isProofModalOpen, setIsProofModalOpen] = useState(false);
  const [isCheckingOrderStatus, setIsCheckingOrderStatus] = useState(false);

  const handleCheckOrderStatus = async () => {
    if (!activeOrder?.id) return;
    setIsCheckingOrderStatus(true);
    try {
      const slug = publicSlug || flow.public_slug || 'atendimento-oficial';
      const session = getOrCreateBuyerSession(slug, language);
      const res = await fetch(
        `/api/payment/status?orderId=${activeOrder.id}&buyerSessionId=${session.sessionId}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.order) {
          setActiveOrder((prev) => (prev ? { ...prev, ...data.order } : data.order));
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

  const lastMessageRef = useRef<HTMLDivElement>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);

  // Restore persisted session messages on mount (for public buyer chat)
  useEffect(() => {
    if (isPublicView && publicSlug) {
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
            kirvanoOffer: m.checkoutUrl
              ? {
                checkoutUrl: m.checkoutUrl,
                priceText: { pt: 'Acesso Imediato', en: 'Instant Access', es: 'Acceso Inmediato' },
                buttonText: { pt: 'COMPRAR AGORA', en: 'BUY NOW', es: 'COMPRAR AHORA' },
              }
              : undefined,
          },
        }));
        setMessages(restored);
        setCurrentNodeId(null);
      }
    }
  }, [isPublicView, publicSlug, language]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    if (lastMessageRef.current) {
      lastMessageRef.current.scrollIntoView({ behavior, block: 'end' });
    }
    setHasNewMessages(false);
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    const scrolledUp = distanceToBottom > 100;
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

    if (isScrolledUp) {
      setHasNewMessages(true);
      return;
    }

    const el = lastMessageRef.current;
    const isLongMessage = el.offsetHeight > window.innerHeight * 0.6; // maior que 60% da tela

    if (isLongMessage) {
      // Texto grande: mostra o INÍCIO
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      // Texto curto: mostra o FINAL normal
      el.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, headerStatus, activeOptions]); // roda toda vez que chega mensagem nova

  // Listen for webhook simulated or real payment approval to unlock delivery (e.g. PDF)
  useEffect(() => {
    const handleWebhookPayment = () => {
      const checkoutNode = Object.values(flow.nodes).find((n) => n.type === 'checkout');
      if (checkoutNode?.nextNodeId) {
        console.log('[Flow Engine] Pagamento aprovado detectado! Disparando próxima etapa (Entrega PDF):', checkoutNode.nextNodeId);
        setCurrentNodeId(checkoutNode.nextNodeId || null);
      }
    };
    window.addEventListener('x1_payment_approved', handleWebhookPayment);
    return () => window.removeEventListener('x1_payment_approved', handleWebhookPayment);
  }, [flow]);

  // Step Execution Engine (Modo Funil Tradicional & Inicialização Autônoma)
  useEffect(() => {
    if (!currentNodeId) return;
    const node = flow.nodes[currentNodeId];
    if (!node) return;

    // 1. Etapa desabilitada: pula para a próxima com segurança
    if (node.disabled) {
      const nextId = resolveNextNodeId(node, flow.nodes, Object.keys(flow.nodes));
      setCurrentNodeId(nextId);
      return;
    }

    // 2. Resiliência de áudio ausente: se for áudio sem arquivo e sem alternativa, pula sem travar
    if (node.type === 'audio') {
      const currentAudioUrl =
        node.mediaUrls?.[language] ||
        node.uploadedAudioUrl ||
        node.url_audio_upload ||
        (node.fallbackPolicy === 'base_language'
          ? node.mediaUrls?.pt || node.mediaUrl
          : language === 'pt'
            ? node.mediaUrl
            : undefined);

      const hasTextAlt = !!(
        node.textAlternative?.[language] ||
        node.textAlternative?.pt ||
        node.content?.[language] ||
        node.content?.pt
      );

      if (!currentAudioUrl && !hasTextAlt && node.fallbackPolicy !== 'base_language') {
        console.warn(`[Funnel Engine] Áudio ausente na etapa "${node.id}". Pulando com segurança.`);
        const nextId = resolveNextNodeId(node, flow.nodes, Object.keys(flow.nodes));
        setCurrentNodeId(nextId);
        return;
      }
    }

    const delay =
      (node.delayBeforeSeconds ? node.delayBeforeSeconds * 1000 : node.delayBeforeMs) ?? 1500;
    const statusType = node.type === 'audio' ? 'recording' : 'typing';
    setHeaderStatus(statusType);

    const timer = setTimeout(() => {
      setHeaderStatus('online');
      playIncomingSound();

      const newItem: ChatMessageItem = {
        id: `${node.id}_${Date.now()}`,
        node,
        sender: 'bot',
        timestamp: getCurrentTimeString(),
      };

      setMessages((prev) => [...prev, newItem]);

      if (isPublicView && publicSlug) {
        appendBuyerMessage(publicSlug, {
          id: newItem.id,
          sender: 'bot',
          text: node.content?.[language] || node.content?.pt,
          mediaUrl: node.mediaUrl || node.uploadedAudioUrl,
          nodeType: node.type,
          fileData: node.fileData,
          checkoutUrl: node.kirvanoOffer?.checkoutUrl,
          timestamp: newItem.timestamp,
        });
      }

      if (node.type === 'checkout' && node.kirvanoOffer) {
        setCheckoutOfferData({
          url: node.kirvanoOffer.checkoutUrl,
          price: node.kirvanoOffer.priceText[language] || node.kirvanoOffer.priceText.pt,
        });
      }

      if (node.options && node.options.length > 0) {
        setActiveOptions(node.options);
        return;
      }

      // No Modo Autônomo, após a mensagem inicial a IA assume o controle livre
      if ((flow.mode || 'autonomous') === 'autonomous') {
        setCurrentNodeId(null);
        return;
      }

      // Regras de Avanço do Funil Tradicional
      const advanceRule = node.advanceRule || 'auto';
      const resolvedNextId = resolveNextNodeId(node, flow.nodes, Object.keys(flow.nodes));

      if (advanceRule === 'end') {
        console.log('[Funnel Engine] Etapa de encerramento atingida. Concluindo funil sem repetição.');
        setIsFunnelEnded(true);
        setCurrentNodeId(null);
        return;
      }

      if (advanceRule === 'wait_reply') {
        console.log('[Funnel Engine] Aguardando resposta do comprador para liberar próxima etapa.');
        setIsWaitingReply(true);
        setPendingNextNodeId(resolvedNextId);
        setCurrentNodeId(null);
        return;
      }

      // advanceRule === 'auto'
      if (resolvedNextId) {
        const intervalAfter =
          (node.delayAfterSeconds ? node.delayAfterSeconds * 1000 : node.delayAfterMs) ?? 1200;
        setTimeout(() => {
          setCurrentNodeId(resolvedNextId);
        }, intervalAfter);
      } else {
        setIsFunnelEnded(true);
        setCurrentNodeId(null);
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [currentNodeId, flow, language]);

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

  // Handle free-form user message responded by Gemini AI (Autonomous vs Funnel)
  const handleSendCustomMessage = async (e?: React.FormEvent, overrideText?: string, isAudioInput: boolean = false) => {
    if (e) e.preventDefault();
    const textToSend = (overrideText ?? inputText).trim();
    if (!textToSend || isAiResponding) return;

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
      userText: isAudioInput ? `🎙️ ${textToSend}` : textToSend,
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

    // MODO FUNIL TRADICIONAL: Não aciona a IA autônoma!
    if ((flow.mode || 'autonomous') === 'funnel') {
      if (isWaitingReply && pendingNextNodeId) {
        // Desbloqueia a próxima etapa aguardada de forma atômica
        setIsWaitingReply(false);
        const nextId = pendingNextNodeId;
        setPendingNextNodeId(null);
        setTimeout(() => {
          setCurrentNodeId(nextId);
        }, 700);
      }
      return;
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
        checkoutNode?.kirvanoOffer?.checkoutUrl ||
        '';

      const productName =
        activeCfg?.product_name ||
        flow.autonomous_product_name ||
        'Meu Produto';

      const promptText =
        activeCfg?.raw_text ||
        flow.autonomous_prompt ||
        '';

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
        setHeaderStatus('online');
        playIncomingSound();
        const paymentClaimReply =
          'Recebi sua mensagem! Para conferirmos seu Pix com segurança, por favor envie o comprovante clicando no botão "Enviar Comprovante" no card de pagamento acima. Nosso responsável irá conferir no extrato bancário oficial e seu acesso será liberado aqui no chat!';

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

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(userId ? { 'x-user-id': userId } : {}),
        },
        body: JSON.stringify({
          message: textToSend,
          userId,
          history,
          language,
          mode: flow.mode || 'autonomous',
          // No chat público o servidor recarrega a configuração publicada pelo slug.
          // Isso garante que a IA use o briefing real, e não dados manipuláveis no navegador.
          slug: isPublicView ? publicSlug || flow.public_slug : undefined,
          autonomous_prompt: promptText,
          autonomous_product_name: productName,
          autonomous_checkout_link: checkoutUrl,
          agent_active_config: activeCfg,
          productContext: {
            attendantName: flow.attendant.name,
            productName,
            description: promptText,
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

      // 2. Rate Limit Exceeded (Server-side 429)
      if (response.status === 429) {
        const errorData = await response.json();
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

      const data = await response.json();
      const reply = data.reply || 'Estou aqui para te ajudar! Caso queira garantir sua vaga, o acesso com desconto é imediato.';

      setHeaderStatus('online');
      playIncomingSound();

      const aiMsg: ChatMessageItem = {
        id: `ai_${Date.now()}`,
        node: {
          id: `ai_node_${Date.now()}`,
          type: 'text',
          content: { pt: reply, en: reply, es: reply },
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
          nodeType: 'text',
          timestamp: aiMsg.timestamp,
        });
      }

      // If AI triggered closing/checkout or returned checkoutUrl, attach interactive checkout card!
      if (data.checkoutUrl || data.paymentAvailable) {
        const offerUrl = data.checkoutUrl || '';
        const offerPrice =
          activeOrder?.amountFormatted || flow.autonomous_product_price || 'Acesso Imediato';

        if (offerUrl) {
          setCheckoutOfferData({ url: offerUrl, price: offerPrice });
        }

        const checkoutCardMsg: ChatMessageItem = {
          id: `checkout_offer_${Date.now()}`,
          node: {
            id: `checkout_card_${Date.now()}`,
            type: 'checkout',
            content: {
              pt: `⚡ ACESSO LIBERADO: ${productName}\n\nClique no botão abaixo para concluir sua compra com segurança no checkout oficial:`,
              en: `⚡ SECURE CHECKOUT: ${productName}\n\nClick the button below to complete your purchase securely:`,
              es: `⚡ ACCESO HABILITADO: ${productName}\n\nHaz clic en el botón de abajo para completar tu compra de forma segura:`,
            },
            kirvanoOffer: {
              checkoutUrl: offerUrl,
              priceText: {
                pt: offerPrice,
                en: offerPrice,
                es: offerPrice,
              },
              buttonText: {
                pt: `GARANTIR ${productName.toUpperCase()}`,
                en: `GET ${productName.toUpperCase()}`,
                es: `OBTENER ${productName.toUpperCase()}`,
              },
              openInModal: true,
            },
          },
          sender: 'bot',
          timestamp: getCurrentTimeString(),
        };

        // Registra pedido formal no servidor (Etapa 5)
        const currentSlug = publicSlug || flow.public_slug || 'atendimento-oficial';
        const session = getOrCreateBuyerSession(currentSlug, language);
        fetch('/api/payment/order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            slug: currentSlug,
            buyerSessionId: session.sessionId,
            method: flow.payment_config?.defaultMethod || 'pix_manual',
          }),
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((orderRes) => {
            if (orderRes?.order) {
              setActiveOrder({
                ...orderRes.order,
                metadata: {
                  brCode: orderRes.pix?.brCode,
                },
              });
            }
          })
          .catch((e) => console.warn('Erro ao registrar pedido:', e));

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
    } finally {
      setIsAiResponding(false);
    }
  };

  // Real Buyer Audio Recording Handler (MediaRecorder + Gemini Transcription)
  const handleSendAudio = async (audioBlob: Blob, durationSeconds: number, mimeType: string) => {
    const clientMsgId = `audio_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    if (isPublicView && publicSlug && isMessageProcessed(publicSlug, clientMsgId)) {
      return;
    }

    const localAudioUrl = URL.createObjectURL(audioBlob);

    const userAudioMsg: ChatMessageItem = {
      id: clientMsgId,
      clientMsgId,
      node: { id: `audio_usr_${Date.now()}`, type: 'audio' },
      sender: 'user',
      userAudioUrl: localAudioUrl,
      userAudioDuration: durationSeconds,
      timestamp: getCurrentTimeString(),
    };

    setMessages((prev) => [...prev, userAudioMsg]);

    if (isPublicView && publicSlug) {
      appendBuyerMessage(publicSlug, {
        id: clientMsgId,
        clientMsgId,
        sender: 'user',
        audioUrl: localAudioUrl,
        audioDuration: durationSeconds,
        nodeType: 'audio',
        timestamp: userAudioMsg.timestamp,
      });
    }

    setHeaderStatus('recording');
    setIsTranscribing(true);

    try {
      const reader = new FileReader();
      const base64Promise = new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const res = reader.result as string;
          resolve(res.split(',')[1]);
        };
        reader.onerror = reject;
      });
      reader.readAsDataURL(audioBlob);
      const base64 = await base64Promise;

      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64, mimeType, durationSeconds }),
      });
      const data = await res.json();

      setHeaderStatus('online');
      setIsTranscribing(false);

      if (!data.intelligible || !data.transcription) {
        // Silêncio ou ruído inaudível -> resposta educada da atendente
        setTimeout(() => {
          setHeaderStatus('typing');
          setTimeout(() => {
            setHeaderStatus('online');
            const alertReply: ChatMessageItem = {
              id: `unintelligible_${Date.now()}`,
              node: {
                id: `unintelligible_node_${Date.now()}`,
                type: 'text',
                content: {
                  pt: t.unintelligibleAudioReply || 'Não consegui ouvir sua mensagem com clareza. Você poderia enviar novamente ou mandar por texto?',
                  en: t.unintelligibleAudioReply || 'I could not hear your message clearly. Could you please send it again or type it out?',
                  es: t.unintelligibleAudioReply || 'No pude escuchar tu mensaje con claridad. ¿Podrías enviarlo de nuevo o escribirlo?',
                },
              },
              sender: 'bot',
              timestamp: getCurrentTimeString(),
            };
            setMessages((prev) => [...prev, alertReply]);
            if (isPublicView && publicSlug) {
              appendBuyerMessage(publicSlug, {
                id: alertReply.id,
                sender: 'bot',
                text: alertReply.node.content?.pt,
                nodeType: 'text',
                timestamp: alertReply.timestamp,
              });
            }
            playIncomingSound();
          }, 1000);
        }, 500);
        return;
      }

      // Transcrição bem-sucedida
      const transcribedText = data.transcription;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === clientMsgId
            ? { ...m, userText: `🎙️ "${transcribedText}"` }
            : m
        )
      );

      // MODO FUNIL TRADICIONAL: Não aciona a IA autônoma!
      if ((flow.mode || 'autonomous') === 'funnel') {
        if (isWaitingReply && pendingNextNodeId) {
          setIsWaitingReply(false);
          const nextId = pendingNextNodeId;
          setPendingNextNodeId(null);
          setTimeout(() => {
            setCurrentNodeId(nextId);
          }, 700);
        }
        return;
      }

      // MODO AUTÔNOMO: Envia a transcrição como mensagem para o Gemini responder em texto comercial
      await handleSendCustomMessage(undefined, transcribedText, true);
    } catch (err) {
      console.error('[ChatContainer] Audio transcription failed:', err);
      setHeaderStatus('online');
      setIsTranscribing(false);
    }
  };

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
        className="flex-1 overflow-y-auto p-3 custom-scrollbar flex flex-col justify-start relative"
      >
        {/* End-to-end Encryption Notice matching WhatsApp */}
        <div className="bg-[#ffeecd] text-[#54656f] text-[11px] rounded-lg p-2.5 mx-3 my-2 text-center shadow-xs flex items-center justify-center gap-1.5 select-none border border-[#fae2a6]">
          <Lock className="w-3.5 h-3.5 flex-shrink-0 text-[#8696a0]" />
          <span>{t.encryptionNotice}</span>
        </div>

        {/* Mode Indicator Pill - Strictly hidden in Public Buyer Chat */}
        {!isPublicView && (
          <div className="flex justify-center my-1 select-none">
            <span
              className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full flex items-center gap-1 border shadow-2xs ${(flow.mode || 'autonomous') === 'autonomous'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-blue-50 text-blue-800 border-blue-300'
                }`}
            >
              {(flow.mode || 'autonomous') === 'autonomous' ? (
                <>
                  <Sparkles className="w-3 h-3 text-emerald-600" />
                  <span>🟢 Modo Vendas Autônomo por IA</span>
                </>
              ) : (
                <>
                  <Sliders className="w-3 h-3 text-blue-600" />
                  <span>🔵 Funil Tradicional por Blocos</span>
                </>
              )}
            </span>
          </div>
        )}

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
                  orderId={activeOrder?.id || `ord_${item.id}`}
                  publicId={activeOrder?.publicId || 'GHOST-7K8P9'}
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
                    item.node.kirvanoOffer?.checkoutUrl
                  }
                  financialStatus={activeOrder?.financialStatus || 'pending'}
                  deliveryStatus={activeOrder?.deliveryStatus || 'locked'}
                  deliveryPayload={activeOrder?.deliveryPayload}
                  proofUploaded={Boolean(activeOrder?.proofUrl)}
                  onOpenProofModal={() => setIsProofModalOpen(true)}
                  onCheckStatus={handleCheckOrderStatus}
                  isCheckingStatus={isCheckingOrderStatus}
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
      </div>

      {/* WhatsApp Input Footer with Multiline Composition & Real MediaRecorder */}
      <footer className="bg-[#f0f2f5] px-2 py-2 border-t border-[#d1d7db] select-none shrink-0 w-full z-20">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendCustomMessage();
          }}
          className="flex items-end gap-2 w-full"
        >
          {/* Multiline expanding text input */}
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
            placeholder={
              isTranscribing
                ? '⏳ Processando áudio...'
                : t.placeholderInput || 'Mensagem'
            }
            className="flex-1 rounded-2xl px-4 py-2 text-sm text-[#111b21] placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#00a884] border-none shadow-xs transition-all resize-none bg-white max-h-28 custom-scrollbar leading-relaxed"
          />

          {inputText.trim() ? (
            <button
              type="submit"
              disabled={isAiResponding}
              className="bg-[#00a884] text-white p-2.5 rounded-full hover:bg-[#008f6f] active:scale-95 transition-all shadow-sm shrink-0 flex items-center justify-center mb-0.5"
              title={t.send}
            >
              <Send className="w-5 h-5 fill-current ml-0.5" />
            </button>
          ) : (
            <div className="mb-0.5 shrink-0">
              <AudioRecorder
                language={language}
                onSendAudio={handleSendAudio}
                disabled={isAiResponding}
              />
            </div>
          )}
        </form>
      </footer>

      {/* Kirvano Checkout Modal */}
      {checkoutOfferData && (
        <KirvanoCheckoutModal
          isOpen={isCheckoutOpen}
          onClose={() => setIsCheckoutOpen(false)}
          checkoutUrl={checkoutOfferData.url}
          priceText={checkoutOfferData.price}
          language={language}
          utms={utms}
          onPaymentApproved={() => {
            setIsCheckoutOpen(false);
            setIsSuccessOpen(true);
            // Automaticamente avança para o nó seguinte (ex: Entrega de PDF)
            const checkoutNode = Object.values(flow.nodes).find((n) => n.type === 'checkout');
            if (checkoutNode?.nextNodeId) {
              setTimeout(() => {
                setCurrentNodeId(checkoutNode.nextNodeId || null);
              }, 1200);
            }
          }}
        />
      )}

      {/* Payment Success Celebration Modal */}
      <PaymentSuccessModal
        isOpen={isSuccessOpen}
        onClose={() => setIsSuccessOpen(false)}
        language={language}
      />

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
        onProofSubmitted={(proofUrl) => {
          setActiveOrder((prev) => (prev ? { ...prev, proofUrl } : null));
        }}
      />
    </div>
  );
};
