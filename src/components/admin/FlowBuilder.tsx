import React, { useState, useRef, useEffect } from 'react';
import { authHeaders } from '../../lib/authHeaders';
import {
  FlowConfig,
  FlowNode,
  NodeType,
  SupportedLanguage,
  StructuredProductData,
  AgentMediaAsset,
  AgentActiveConfig,
  PixKeyType,
  DeliveryType,
  PaymentConfig,
} from '../../types';
import { validatePixKey, PIX_DISCLAIMER } from '../../lib/paymentValidation';
import {
  validatePaymentLink,
  migrateLegacyAgentData,
  checkProductNameConsistency,
} from '../../lib/agentValidation';
import {
  FunnelValidationError,
  FunnelValidationWarning,
  resolveNextNodeId,
  duplicateNode,
  reorderNodes,
  deleteNodeSafely,
} from '../../lib/funnelValidation';
import {
  Plus,
  Trash2,
  MessageSquare,
  Mic,
  Image,
  ShoppingCart,
  Globe,
  CheckCircle2,
  Loader2,
  Volume2,
  Save,
  FileText,
  UploadCloud,
  Download,
  ExternalLink,
  Copy,
  Check,
  AlertCircle,
  FileCheck,
  Bot,
  Sparkles,
  Layers,
  Sliders,
  AlertTriangle,
  Link,
  ShoppingBag,
  DollarSign,
  Info,
  ShieldCheck,
  HelpCircle,
  Zap,
  Clock,
  ArrowUp,
  ArrowDown,
  CopyPlus,
  Eye,
  QrCode,
  PackageCheck,
  CreditCard,
  EyeOff,
  Play,
  Pause,
  Languages,
  RotateCcw,
  X,
} from 'lucide-react';
import { CheckoutSettings } from './CheckoutSettings';
import { buildGuidedAgentPrompt } from '../../lib/guidedAgentPrompt';
import { normalizeTextLines, splitTextLines } from '../../lib/lineList';
import {
  buildCheckoutState,
  checkoutStateSignature,
  type CheckoutMode,
  type WebhookProvider,
} from '../../lib/checkoutState';

interface FlowBuilderProps {
  flow: FlowConfig;
  onUpdateFlow: (updated: FlowConfig) => void;
  activeLanguage: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  userId?: string;
  view?: 'agent' | 'checkout';
  /** Slug do agente selecionado no painel; trava o destino do salvamento. */
  selectedSlug?: string;
  /** false = salvar/publicar só no snapshot deste slug, nunca na config do vendedor. */
  isPrimaryAgent?: boolean;
}

const linesToList = splitTextLines;

const listToLines = (value?: string[]) => (value || []).join('\n');

/**
 * Gera um slug único baseado no nome do produto com sufixo aleatório.
 * Evita colisão com slugs de outros vendedores que usam o mesmo valor padrão.
 */
function generateSlugFromProduct(flow: FlowConfig): string {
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

export const FlowBuilder: React.FC<FlowBuilderProps> = ({
  flow,
  onUpdateFlow,
  activeLanguage,
  onLanguageChange,
  userId,
  view = 'agent',
  selectedSlug,
  isPrimaryAgent = true,
}) => {
  // Executa migração idempotente de dados legados no carregamento inicial
  const initialMigration = useRef(migrateLegacyAgentData(flow)).current;

  const [additionalInstructions, setAdditionalInstructions] = useState(
    flow.agent_additional_instructions ??
      (flow.autonomous_prompt || initialMigration.updatedPrompt || '')
  );

  const [checkoutLink, setCheckoutLink] = useState(
    flow.autonomous_checkout_link || initialMigration.updatedCheckoutLink || ''
  );

  // Estados de estruturação e ativação da IA (Etapa 2)
  const [structuredData, setStructuredData] = useState<StructuredProductData>(
    flow.agent_structured_data || {
      product_name: flow.autonomous_product_name === 'Meu Produto' ? '' : flow.autonomous_product_name || '',
    }
  );
  const updateStructuredData = (updates: Partial<StructuredProductData>) => {
    setStructuredData((current) => ({ ...current, ...updates }));
  };
  const updatePricing = (
    updates: Partial<NonNullable<StructuredProductData['pricing']>>
  ) => {
    setStructuredData((current) => ({
      ...current,
      pricing: { ...current.pricing, ...updates },
    }));
  };
  const [activeConfig, setActiveConfig] = useState<AgentActiveConfig | null>(
    flow.agent_active_config || null
  );
  const [agentVersion, setAgentVersion] = useState<number>(flow.agent_version || 1);
  const [validationStatus, setValidationStatus] = useState<'valid' | 'has_conflicts' | 'missing_critical'>(
    flow.agent_validation_status || 'valid'
  );
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [missingInfo, setMissingInfo] = useState<string[]>([]);

  // Estados do Link Público e Publicação (Etapa 4)
  // CORREÇÃO (10/12/2026): o slug NÃO nasce aleatório aqui. Antes, um slug
  // aleatório era gerado já no primeiro render e, como a config do servidor
  // chegava depois (ou nunca), cada reload publicava num slug novo.
  // O slug só é gerado uma única vez pelo efeito abaixo, e só quando não
  // houver slug salvo no servidor.
  const [publicSlug, setPublicSlug] = useState<string>(
    flow.public_slug || ''
  );
  const [publishedStatus, setPublishedStatus] = useState<'active' | 'paused' | 'unpublished'>(
    flow.published_status || 'active'
  );
  const [copiedLink, setCopiedLink] = useState(false);
  const [slugError, setSlugError] = useState<string | null>(null);
  // Declarado aqui (antes do efeito que o consome) — usar antes da declaração
  // dispara ReferenceError (TDZ) e quebra o painel inteiro.
  const [activationSuccess, setActivationSuccess] = useState(false);

  // CORREÇÃO (10/12/2026): slug aleatório gerado UMA ÚNICA VEZ e só se não
  // houver slug salvo. Antes, este efeito dependia de `flow` e `onUpdateFlow`
  // (recriada a cada render do App), rodava a cada render e regenerava o slug
  // sempre que ele estava vazio — cada reload criava um slug novo e invalidava
  // o link público. O ref garante uma única geração por montagem, e as
  // dependências são só o nome do produto (que define a base do slug).
  const slugAutoGeneratedRef = useRef(false);
  useEffect(() => {
    if (slugAutoGeneratedRef.current) return;
    if (flow.public_slug) return;
    const isDefaultOrEmpty = !publicSlug || publicSlug === 'meu-atendimento' || publicSlug === 'atendimento-oficial';
    if (isDefaultOrEmpty && (flow.agent_structured_data?.product_name || flow.autonomous_product_name)) {
      slugAutoGeneratedRef.current = true;
      const generated = generateSlugFromProduct(flow);
      setPublicSlug(generated);
      onUpdateFlow({ ...flow, public_slug: generated });
    }
  }, [flow.agent_structured_data?.product_name, flow.autonomous_product_name]);

  // Estados de publicação real (Pacote 1)
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishBackend, setPublishBackend] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);

  // Sincroniza o status exibido com o que está realmente publicado no servidor.
  useEffect(() => {
    if (!publicSlug) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/funnel/publish?slug=${encodeURIComponent(publicSlug)}`,
          { headers: { Accept: 'application/json' } }
        );
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;

        if (res.ok && data.success) {
          setPublishedStatus(data.status || 'active');
          setPublishBackend(data.backend || null);
        } else if (res.status === 404) {
          setPublishedStatus('unpublished');
          setPublishBackend(null);
        }
      } catch {
        // Silencioso: o status local continua válido até a próxima ação.
      }
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [publicSlug]);

  // Restaura o estado de ativação quando o flow indica que já está publicado
  // (evita que o botão volte para "ATIVAR E PUBLICAR" ao trocar de aba).
  useEffect(() => {
    if (flow.published_status === 'active' && !activationSuccess) {
      setActivationSuccess(true);
      setPublishedStatus('active');
    }
  }, [flow.published_status, activationSuccess]);

  const handleCopyLink = () => {
    // Link público sempre no domínio oficial: o painel pode estar aberto
    // num preview da Vercel, que é protegido e cai no login da Vercel.
    const fullUrl = `https://x1ghost.com/c/${publicSlug}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const handleSlugChange = (raw: string) => {
    const clean = raw.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    setPublicSlug(clean);
    setSlugError(null); // Limpa erro assim que o usuário começa a digitar
    onUpdateFlow({
      ...flow,
      public_slug: clean,
    });
  };

  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isSavingAutonomous, setIsSavingAutonomous] = useState(false);
  const [autonomousSaveSuccess, setAutonomousSaveSuccess] = useState(false);
  const [isActivating, setIsActivating] = useState(false);

  // Estados de Pagamentos e Pix Manual (Etapa 5) — 3 modos de checkout
  const primaryWebhookProviders: WebhookProvider[] = [
    'hotmart',
    'kiwify',
    'eduzz',
    'monetizze',
    'braip',
    'cakto',
    'kirvano',
    'generic',
  ];
  const legacyWebhookProviderLabels: Partial<Record<WebhookProvider, string>> = {
    mercadopago: 'Mercado Pago (configuração existente)',
    stripe: 'Stripe (configuração existente)',
    herospark: 'HeroSpark (formato genérico)',
    ticto: 'Ticto (formato genérico)',
  };
  type WebhookSetupState = {
    enabled: boolean;
    provider: WebhookProvider;
    configured: boolean;
    mercadoPagoAccessTokenConfigured?: boolean;
    webhookUrl: string;
    providerTestReference: string | null;
    serverTestPassedAt: string | null;
    providerTestPassedAt: string | null;
    deliveryAutomaticActive: boolean;
  };
  const [checkoutMode, setCheckoutMode] = useState<CheckoutMode>(
    (flow.payment_config?.defaultMethod as CheckoutMode) || 'integrated'
  );
  const [enablePix, setEnablePix] = useState<boolean>(flow.payment_config?.pixManual?.enabled ?? true);
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>(flow.payment_config?.pixManual?.keyType || 'email');
  const [pixKeyValue, setPixKeyValue] = useState<string>(flow.payment_config?.pixManual?.keyValue || '');
  const [pixReceiverName, setPixReceiverName] = useState<string>(flow.payment_config?.pixManual?.receiverName || '');
  const [pixBankName, setPixBankName] = useState<string>(flow.payment_config?.pixManual?.bankName || '');
  const [allowProofUpload, setAllowProofUpload] = useState<boolean>(flow.payment_config?.pixManual?.allowProofUpload ?? true);
  const [trustModeEnabled, setTrustModeEnabled] = useState<boolean>(flow.payment_config?.trustModeEnabled === true);

  // Webhook + auto PDF delivery (principal)
  const [webhookProvider, setWebhookProvider] = useState<WebhookProvider>(
    (flow.payment_config?.integratedProvider?.provider as WebhookProvider) || 'generic'
  );
  const [webhookSecret, setWebhookSecret] = useState<string>('');
  const [mercadoPagoAccessToken, setMercadoPagoAccessToken] = useState<string>('');
  const [webhookSetup, setWebhookSetup] = useState<WebhookSetupState | null>(null);
  const [webhookTestMessage, setWebhookTestMessage] = useState<string | null>(null);
  const [webhookTestError, setWebhookTestError] = useState<string | null>(null);
  const [isTestingWebhookServer, setIsTestingWebhookServer] = useState(false);
  const [isWaitingForProviderTest, setIsWaitingForProviderTest] = useState(false);

  // Estados de Entrega pós-pagamento
  const [deliveryType, setDeliveryType] = useState<DeliveryType>(flow.payment_config?.delivery?.type || 'digital_file');
  const [deliveryFileUrl, setDeliveryFileUrl] = useState<string>(flow.payment_config?.delivery?.digitalFile?.fileUrl || '');
  const [deliveryFileName, setDeliveryFileName] = useState<string>(flow.payment_config?.delivery?.digitalFile?.fileName || 'produto.pdf');
  const [deliveryExternalUrl, setDeliveryExternalUrl] = useState<string>(flow.payment_config?.delivery?.externalUrl?.url || '');
  const [deliveryInstructions, setDeliveryInstructions] = useState<string>(flow.payment_config?.delivery?.instructionsText || '');

  // Verificações em tempo real
  const nameCheck = checkProductNameConsistency(
    structuredData.product_name || '',
    buildGuidedAgentPrompt(structuredData, additionalInstructions)
  );
  const paymentUrlCheck = validatePaymentLink(checkoutLink);
  const pixKeyCheck = enablePix && pixKeyValue ? validatePixKey(pixKeyType, pixKeyValue) : { isValid: true, disclaimer: PIX_DISCLAIMER };
  const isWebhookSetupCurrent = webhookSetup?.provider === webhookProvider;
  const isWebhookSetupUnmodified =
    isWebhookSetupCurrent && !webhookSecret.trim() && !mercadoPagoAccessToken.trim();
  const isWebhookConfigured = Boolean(
    isWebhookSetupUnmodified && webhookSetup?.configured
  );
  const currentWebhookUrl =
    isWebhookSetupCurrent && webhookSetup?.webhookUrl
      ? webhookSetup.webhookUrl
      : `https://x1ghost.com/api/payment/webhook?slug=${encodeURIComponent(publicSlug)}&provider=${webhookProvider}`;

  const refreshWebhookSetup = async () => {
    if (!userId || !publicSlug) return;
    const response = await fetch(
      `/api/payment/webhook-config?slug=${encodeURIComponent(publicSlug)}`,
      { headers: { Accept: 'application/json', ...(await authHeaders(userId)) } }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      setWebhookSetup(null);
      return;
    }
    setWebhookSetup(data.webhook);
  };

  useEffect(() => {
    if (!userId || !publicSlug) {
      setWebhookSetup(null);
      return;
    }
    let cancelled = false;
    authHeaders(userId)
      .then((auth) =>
        fetch(`/api/payment/webhook-config?slug=${encodeURIComponent(publicSlug)}`, {
          headers: { Accept: 'application/json', ...auth },
        })
      )
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!cancelled) setWebhookSetup(response.ok && data.success ? data.webhook : null);
      })
      .catch(() => {
        if (!cancelled) setWebhookSetup(null);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, publicSlug]);

  /**
   * REIDRATAÇÃO do checkout (bug de reload).
   *
   * A config do servidor chega DEPOIS do primeiro render. Sem este efeito, os
   * `useState` de checkout continuariam com os valores do `defaultFlow` local e
   * a aba "Checkout e Pagamentos" apareceria vazia após o reload.
   *
   * CORREÇÃO (10/12/2026): antes, o efeito reescrevia os campos TODA vez que
   * a identidade do objeto `payment_config` mudava — mesmo que o conteúdo
   * fosse igual — apagando o que o usuário estava digitando ao trocar de aba.
   * Agora só reescreve quando o CONTEÚDO (assinatura) realmente muda, e
   * nunca quando o `payment_config` está ausente (nesse caso não há nada vindo
   * do servidor para aplicar; reescrever com o DEFAULT apagaria a tela).
   */
  const lastCheckoutSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    const paymentConfig = flow.payment_config;
    if (!paymentConfig) return;
    const next = buildCheckoutState(paymentConfig);
    const signature = checkoutStateSignature(next);
    if (signature === lastCheckoutSignatureRef.current) return;
    lastCheckoutSignatureRef.current = signature;
    setCheckoutMode(next.checkoutMode);
    setEnablePix(next.enablePix);
    setPixKeyType(next.pixKeyType);
    setPixKeyValue(next.pixKeyValue);
    setPixReceiverName(next.pixReceiverName);
    setPixBankName(next.pixBankName);
    setAllowProofUpload(next.allowProofUpload);
    setTrustModeEnabled(next.trustModeEnabled);
    setDeliveryType(next.deliveryType);
    setDeliveryFileUrl(next.deliveryFileUrl);
    setDeliveryFileName(next.deliveryFileName);
    setDeliveryExternalUrl(next.deliveryExternalUrl);
    setDeliveryInstructions(next.deliveryInstructions);
    setWebhookProvider(next.webhookProvider);
  }, [flow.payment_config]);

  /**
   * REIDRATAÇÃO do link público.
   *
   * O slug nasce de um valor ALEATÓRIO (`generateSlugFromProduct`) enquanto a
   * config do servidor não chega. Sem sincronizar, o painel continuaria
   * exibindo (e publicando) o slug aleatório em vez do slug real do vendedor.
   */
  useEffect(() => {
    const serverSlug = flow.public_slug;
    if (!serverSlug) return;
    setPublicSlug((current) => (current === serverSlug ? current : serverSlug));
  }, [flow.public_slug]);

  useEffect(() => {
    if (!isWaitingForProviderTest || !userId || !publicSlug) return;
    let attempts = 0;
    const interval = window.setInterval(async () => {
      attempts += 1;
      try {
        const response = await fetch(
          `/api/payment/webhook-config?slug=${encodeURIComponent(publicSlug)}`,
          { headers: { Accept: 'application/json', ...(await authHeaders(userId)) } }
        );
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.success) {
          setWebhookSetup(data.webhook);
          if (data.webhook?.providerTestPassedAt) {
            setIsWaitingForProviderTest(false);
            setWebhookTestMessage('Evento real validado. Entrega automática ativada.');
            setWebhookTestError(null);
          }
        }
      } catch {
        // A próxima tentativa de consulta continua ativa.
      }

      if (attempts >= 100) {
        setIsWaitingForProviderTest(false);
        setWebhookTestError('Tempo de espera encerrado. Confira o evento e tente novamente.');
      }
    }, 3000);
    return () => window.clearInterval(interval);
  }, [isWaitingForProviderTest, userId, publicSlug]);

  // CORREÇÃO (10/12/2026): re-sincronização dos campos do agente quando o
  // flow remoto chega — com guarda por assinatura. Antes, este efeito rodava
  // a cada mudança de identidade do objeto `flow` (inclusive nas trocas de
  // aba, quando o App recriava o flow) e reescrevia os campos locais,
  // apagando o que o vendedor estava digitando. Agora só aplica quando o
  // CONTEÚDO remoto realmente muda.
  const lastAgentFieldsSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    const signature = JSON.stringify([
      flow.agent_additional_instructions ?? null,
      flow.autonomous_prompt ?? null,
      flow.autonomous_product_name ?? null,
      flow.autonomous_checkout_link ?? null,
      flow.agent_structured_data ?? null,
      flow.agent_active_config ?? null,
      flow.agent_version ?? null,
      flow.agent_media_library ?? null,
    ]);
    if (signature === lastAgentFieldsSignatureRef.current) return;
    lastAgentFieldsSignatureRef.current = signature;
    if (flow.agent_additional_instructions !== undefined) {
      setAdditionalInstructions(flow.agent_additional_instructions);
    } else if (flow.autonomous_prompt && !flow.agent_structured_data) {
      setAdditionalInstructions(flow.autonomous_prompt);
    }
    if (flow.autonomous_checkout_link !== undefined) setCheckoutLink(flow.autonomous_checkout_link);
    if (flow.agent_structured_data) {
      setStructuredData(flow.agent_structured_data);
    } else if (flow.autonomous_product_name && flow.autonomous_product_name !== 'Meu Produto') {
      setStructuredData((current) => ({ ...current, product_name: flow.autonomous_product_name }));
    }
    if (flow.agent_active_config) setActiveConfig(flow.agent_active_config);
    if (flow.agent_version) setAgentVersion(flow.agent_version);
    if (flow.agent_media_library) setMediaLibrary(flow.agent_media_library);
  }, [
    flow.agent_additional_instructions,
    flow.autonomous_prompt,
    flow.autonomous_product_name,
    flow.autonomous_checkout_link,
    flow.agent_structured_data,
    flow.agent_active_config,
    flow.agent_version,
    flow.agent_media_library,
  ]);

  /**
   * Monta a configuração de pagamento a partir do estado atual da tela.
   * Fonte única para salvar rascunho, ativar e publicar.
   */
  const buildCurrentPaymentConfig = (): PaymentConfig => ({
    enabledMethods: [checkoutMode],
    defaultMethod: checkoutMode,
    externalLink: {
      enabled: checkoutMode === 'external_link' && Boolean(checkoutLink.trim()),
      url: checkoutLink.trim(),
      deliveryByCheckout: false,
    },
    pixManual: {
      enabled: checkoutMode === 'pix_manual',
      keyType: pixKeyType,
      keyValue: pixKeyValue.trim(),
      receiverName: pixReceiverName.trim() || 'Atendimento Comercial',
      bankName: pixBankName.trim() || undefined,
      allowProofUpload,
    },
    integratedProvider: {
      enabled: checkoutMode === 'integrated',
      provider: webhookProvider,
      status: 'not_configured',
      webhookSecret: webhookSecret.trim() || undefined,
      mercadoPagoAccessToken:
        webhookProvider === 'mercadopago' ? mercadoPagoAccessToken.trim() || undefined : undefined,
      autoPdfDelivery: checkoutMode === 'integrated',
    },
    delivery: {
      type: deliveryType,
      digitalFile:
        deliveryType === 'digital_file' && deliveryFileUrl
          ? {
              fileName: deliveryFileName,
              fileUrl: deliveryFileUrl,
            }
          : undefined,
      externalUrl:
        deliveryType === 'external_url' && deliveryExternalUrl
          ? {
              url: deliveryExternalUrl,
            }
          : undefined,
      instructionsText: deliveryType === 'instructions' ? deliveryInstructions : undefined,
    },
    trustModeEnabled:
      trustModeEnabled && checkoutMode === 'pix_manual' && deliveryType === 'digital_file' && Boolean(deliveryFileUrl),
  });

  const handleTestWebhookServer = async () => {
    if (!userId) {
      setWebhookTestError('Entre na sua conta antes de testar a configuração do webhook.');
      return;
    }
    setIsTestingWebhookServer(true);
    setWebhookTestMessage(null);
    setWebhookTestError(null);
    try {
      const response = await fetch('/api/payment/integration-server-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders(userId)) },
        body: JSON.stringify({ slug: publicSlug }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Não foi possível testar o servidor.');
      }
      setWebhookSetup(data.webhook);
      setWebhookTestMessage('Servidor respondeu. Esse teste não ativa o selo.');
    } catch (error) {
      setWebhookTestError(error instanceof Error ? error.message : 'Falha no teste interno.');
    } finally {
      setIsTestingWebhookServer(false);
    }
  };

  const handleStartProviderWebhookTest = async () => {
    if (!userId) {
      setWebhookTestError('Entre na sua conta antes de iniciar o teste real do webhook.');
      return;
    }
    setWebhookTestMessage(null);
    setWebhookTestError(null);
    try {
      const response = await fetch('/api/payment/integration-provider-test-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders(userId)) },
        body: JSON.stringify({ slug: publicSlug }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Não foi possível iniciar o teste real.');
      }
      setWebhookSetup(data.webhook);
      setIsWaitingForProviderTest(true);
      setWebhookTestMessage('Aguardando o evento aprovado de teste do checkout...');
    } catch (error) {
      setWebhookTestError(error instanceof Error ? error.message : 'Falha ao iniciar o teste real.');
    }
  };

  /** Preço cadastrado na ficha do produto. */
  const resolveEffectivePrice = () =>
    structuredData?.pricing?.cash_price?.trim() || '';

  /**
   * Compõe o flow que será gravado/publicado (Modo Autônomo 100%).
   * Evita publicar uma versão atrasada por causa de batching do React.
   */
  const composeFlowForPublish = (): FlowConfig => {
    const productData = {
      ...structuredData,
      benefits: normalizeTextLines(structuredData.benefits),
      differentials: normalizeTextLines(structuredData.differentials),
      payment_conditions: normalizeTextLines(structuredData.payment_conditions),
      commercial_restrictions: normalizeTextLines(structuredData.commercial_restrictions),
      pricing: structuredData.pricing
        ? { ...structuredData.pricing, offers: normalizeTextLines(structuredData.pricing.offers) }
        : undefined,
    };
    const compiledPrompt = buildGuidedAgentPrompt(productData, additionalInstructions);
    return {
      ...flow,
      mode: 'autonomous',
      public_slug: selectedSlug || publicSlug,
      autonomous_prompt: compiledPrompt,
      autonomous_product_name: '',
      autonomous_product_price: '',
      autonomous_checkout_link: checkoutLink.trim(),
      agent_additional_instructions: additionalInstructions.trim(),
      agent_structured_data: productData,
      agent_active_config: activeConfig || undefined,
      agent_version: agentVersion,
      payment_config: buildCurrentPaymentConfig(),
    };
  };

  const flowForAgentStorage = (flowToSave: FlowConfig): FlowConfig => {
    const integratedProvider = flowToSave.payment_config?.integratedProvider;
    if (!integratedProvider) return flowToSave;
    const {
      webhookSecret: _webhookSecret,
      webhookSecretEncrypted: _webhookSecretEncrypted,
      mercadoPagoAccessToken: _mercadoPagoAccessToken,
      mercadoPagoAccessTokenEncrypted: _mercadoPagoAccessTokenEncrypted,
      ...safeIntegratedProvider
    } = integratedProvider;
    return {
      ...flowToSave,
      payment_config: {
        ...flowToSave.payment_config!,
        integratedProvider: safeIntegratedProvider,
      },
    };
  };

  /** Salva a configuração no backend (Clerk metadata) sem chamar a IA extratora. */
  const saveToBackend = async (flowToSave: FlowConfig) => {
    if (!userId) {
      throw new Error('Faça login para salvar a configuração do atendimento.');
    }
    if (!isPrimaryAgent) {
      // Agente não-principal: persiste somente no snapshot do próprio slug.
      // Gravar em /api/agent/config sobrescreveria o agente principal.
      const status = flowToSave.published_status === 'active' ? 'active' : 'paused';
      await publishAttendance({ ...flowToSave, public_slug: selectedSlug || flowToSave.public_slug }, status);
      return { success: true, config: {} };
    }

    const res = await fetch('/api/agent/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(await authHeaders(userId)),
      },
      body: JSON.stringify({
        userId,
        mode: flowToSave.mode || 'autonomous',
        autonomous_prompt: flowToSave.autonomous_prompt || '',
        autonomous_product_name: '',
        autonomous_product_price: '',
        autonomous_checkout_link: flowToSave.autonomous_checkout_link || '',
        flow: flowForAgentStorage(flowToSave),
        skip_extraction: true,
        structured_data: flowToSave.agent_structured_data || undefined,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Não foi possível salvar a configuração no servidor.');
    }
    return data;
  };

  /**
   * Publica (ou pausa) o atendimento no backend durável.
   * O link /c/{slug} só funciona após esta chamada retornar sucesso.
   */
  const publishAttendance = async (
    flowToPublish: FlowConfig,
    status: 'active' | 'paused' | 'unpublished'
  ) => {
    if (!userId) {
      throw new Error('Faça login para publicar o atendimento.');
    }

    const res = await fetch('/api/funnel/publish', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(await authHeaders(userId)),
      },
      body: JSON.stringify({
        userId,
        slug: flowToPublish.public_slug,
        status,
        flow: flowToPublish,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      // `cause` não existe no lib ES2020 — atribuição manual.
      const publishError = new Error(
        data.error || 'Não foi possível publicar o atendimento.'
      ) as Error & { cause?: unknown };
      publishError.cause = data.storageErrors;
      throw publishError;
    }

    setPublishBackend(data.backend || null);
    return data as { success: true; slug: string; status: string; backend?: string; warnings?: string[] };
  };

  const handleSaveAutonomous = async (activateNow: boolean = false) => {
    setCheckoutError(null);
    setDraftError(null);
    setPublishError(null);

    // Validação de formato da URL se fornecida
    const linkValidation = validatePaymentLink(checkoutLink);
    if (!linkValidation.isValid) {
      setCheckoutError(linkValidation.error || 'Link de pagamento inválido.');
      return;
    }

    if (
      activateNow &&
      (!structuredData.product_name?.trim() || !structuredData.benefits?.some((benefit) => benefit.trim()))
    ) {
      setCheckoutError(
        'Preencha o nome do produto e pelo menos um benefício confirmado antes de ativar o atendimento.'
      );
      return;
    }

    if (activateNow) {
      setIsActivating(true);
    } else {
      setIsSavingAutonomous(true);
    }

    try {
      const flowToSave = composeFlowForPublish();

      if (!userId) {
        throw new Error('Faça login para salvar a configuração do atendimento.');
      }

      if (!isPrimaryAgent) {
        const status = activateNow || publishedStatus === 'active' ? 'active' : 'paused';
        await publishAttendance(flowToSave, status);
        onUpdateFlow(flowForAgentStorage({ ...flowToSave, published_status: status }));
        setPublishedStatus(status);
        if (activateNow) {
          setActivationSuccess(true);
          setTimeout(() => setActivationSuccess(false), 3000);
        } else {
          setAutonomousSaveSuccess(true);
          setTimeout(() => setAutonomousSaveSuccess(false), 3000);
        }
        return;
      }

      const res = await fetch('/api/agent/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(await authHeaders(userId)),
        },
        body: JSON.stringify({
          userId,
          mode: 'autonomous',
          autonomous_prompt: flowToSave.autonomous_prompt,
          autonomous_product_name: flowToSave.autonomous_product_name,
          autonomous_product_price: flowToSave.autonomous_product_price,
          autonomous_checkout_link: flowToSave.autonomous_checkout_link,
          flow: flowForAgentStorage(flowToSave),
          activate: activateNow,
          // A ficha foi preenchida e revisada pelo lojista; não a substitua por extração automática.
          skip_extraction: true,
          structured_data: flowToSave.agent_structured_data || undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Falha ao salvar no servidor');
      }

      const savedConfig = data.config || {};
      if (savedConfig.structured_data) setStructuredData(savedConfig.structured_data);
      if (savedConfig.active_config) setActiveConfig(savedConfig.active_config);
      if (savedConfig.version) setAgentVersion(savedConfig.version);
      if (savedConfig.validation_status) setValidationStatus(savedConfig.validation_status);
      if (savedConfig.conflicts) setConflicts(savedConfig.conflicts);
      if (savedConfig.missing_info) setMissingInfo(savedConfig.missing_info);

      const updatedFlow: FlowConfig = {
        ...flowToSave,
        autonomous_product_name:
          savedConfig.autonomous_product_name ||
          savedConfig.active_config?.product_name ||
          flowToSave.autonomous_product_name,
        autonomous_product_price:
          savedConfig.autonomous_product_price ||
          savedConfig.structured_data?.pricing?.cash_price ||
          flowToSave.autonomous_product_price,
        agent_structured_data:
          savedConfig.structured_data || flowToSave.agent_structured_data || undefined,
        agent_active_config: activateNow
          ? savedConfig.active_config ||
            flowToSave.agent_active_config || {
              version: savedConfig.version || (agentVersion || 1) + 1,
              activated_at: new Date().toISOString(),
              product_name:
                savedConfig.autonomous_product_name ||
                savedConfig.structured_data?.product_name ||
                '',
              raw_text: flowToSave.autonomous_prompt,
              checkout_link: checkoutLink.trim(),
              structured_data: savedConfig.structured_data || structuredData || undefined,
              validation_status: savedConfig.validation_status || validationStatus,
            }
          : flowToSave.agent_active_config,
        agent_version: savedConfig.version || flowToSave.agent_version,
        published_status: activateNow ? 'active' : publishedStatus,
      };

      onUpdateFlow(flowForAgentStorage(updatedFlow));

      if (activateNow) {
        const published = await publishAttendance(updatedFlow, 'active');
        await refreshWebhookSetup();
        setWebhookSecret('');
        setMercadoPagoAccessToken('');
        setPublishedStatus('active');
        if (published.warnings?.length) {
          console.warn('[FlowBuilder] Avisos de publicação:', published.warnings);
        }
        setActivationSuccess(true);
        setTimeout(() => setActivationSuccess(false), 3000);
      } else {
        setAutonomousSaveSuccess(true);
        setTimeout(() => setAutonomousSaveSuccess(false), 3000);
      }
    } catch (err: any) {
      const storageErrors = err?.cause;
      const errorMessage = err instanceof Error ? err.message : String(err);
      let fullMessage = errorMessage;
      if (storageErrors) {
        const parts: string[] = [];
        if (storageErrors.supabase) parts.push(`Supabase: ${storageErrors.supabase}`);
        if (storageErrors.blob) parts.push(`Vercel Blob: ${storageErrors.blob}`);
        if (parts.length > 0) fullMessage += ` (${parts.join(' | ')})`;
      }
      if (activateNow) {
        setPublishError(fullMessage);
      } else {
        setDraftError(fullMessage);
      }
    } finally {
      setIsSavingAutonomous(false);
      setIsActivating(false);
    }
  };

  const handleSaveCheckout = async () => {
    setCheckoutError(null);
    setPublishError(null);
    setDraftError(null);

    if (!paymentUrlCheck.isValid) {
      setCheckoutError(paymentUrlCheck.error || 'Link de pagamento inválido.');
      return;
    }

    if (!userId) {
      setPublishError('Faça login para salvar e publicar as configurações de checkout.');
      return;
    }

    setIsSavingAutonomous(true);
    try {
      const flowToSave = composeFlowForPublish();
      const flowToPublish = { ...flowToSave, published_status: 'active' as const };

      await saveToBackend(flowToPublish);
      await publishAttendance(flowToPublish, 'active');
      await refreshWebhookSetup();
      setWebhookSecret('');
      setMercadoPagoAccessToken('');
      setPublishedStatus('active');
      onUpdateFlow(flowForAgentStorage(flowToPublish));
      setActivationSuccess(true);
      setTimeout(() => setActivationSuccess(false), 3000);
    } catch (error) {
      const storageErrors = (error as any)?.cause;
      const errorMessage = error instanceof Error ? error.message : String(error);
      let fullMessage = errorMessage;
      if (storageErrors) {
        const parts: string[] = [];
        if (storageErrors.supabase) parts.push(`Supabase: ${storageErrors.supabase}`);
        if (storageErrors.blob) parts.push(`Vercel Blob: ${storageErrors.blob}`);
        if (parts.length > 0) fullMessage += ` (${parts.join(' | ')})`;
      }
      setPublishError(fullMessage);
    } finally {
      setIsSavingAutonomous(false);
    }
  };

  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    flow.startNodeId || Object.keys(flow.nodes || {})[0] || ''
  );
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isPublishingFunnel, setIsPublishingFunnel] = useState(false);
  const [publishSuccess, setPublishSuccess] = useState(false);
  const [funnelValidationErrors, setFunnelValidationErrors] = useState<FunnelValidationError[]>([]);
  const [funnelValidationWarnings, setFunnelValidationWarnings] = useState<FunnelValidationWarning[]>([]);

  // Multi-Language Translation states
  const [isTranslating, setIsTranslating] = useState(false);
  const [translateSuccess, setTranslateSuccess] = useState<string | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [showTranslateModal, setShowTranslateModal] = useState(false);
  const [targetTranslateLang, setTargetTranslateLang] = useState<SupportedLanguage>('en');

  // Deletion confirmation modal
  const [nodeToDelete, setNodeToDelete] = useState<string | null>(null);

  // PDF Upload states
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Audio Upload states (Seller Real Audio)
  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingAudio, setIsUploadingAudio] = useState(false);
  const [audioUploadError, setAudioUploadError] = useState<string | null>(null);

  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);

  const mediaImageInputRef = useRef<HTMLInputElement>(null);
  const mediaPdfInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingMediaImage, setIsUploadingMediaImage] = useState(false);
  const [isUploadingMediaPdf, setIsUploadingMediaPdf] = useState(false);
  const [mediaUploadError, setMediaUploadError] = useState<string | null>(null);
  const [mediaLibrary, setMediaLibrary] = useState(
    flow.agent_media_library || []
  );

  const langNames = { pt: 'Português', en: 'Inglês', es: 'Espanhol' };

  const selectedNode = flow.nodes[selectedNodeId];

  const handleUpdateNode = (nodeId: string, updates: Partial<FlowNode>) => {
    const updatedNodes = {
      ...flow.nodes,
      [nodeId]: { ...flow.nodes[nodeId], ...updates },
    };
    onUpdateFlow({ ...flow, nodes: updatedNodes });
  };

  const handleUpdateContent = (nodeId: string, text: string) => {
    const current = flow.nodes[nodeId]?.content || { pt: '', en: '', es: '' };
    handleUpdateNode(nodeId, {
      content: { ...current, [activeLanguage]: text },
    });
  };

  // Upload Real Audio File to Vercel Blob (MP3, WAV up to 15MB)
  const handleAudioUpload = async (file: File) => {
    if (!selectedNode || selectedNode.type !== 'audio') return;
    setAudioUploadError(null);

    // Max 15MB
    if (file.size > 15 * 1024 * 1024) {
      setAudioUploadError('O arquivo de áudio deve ter no máximo 15MB.');
      return;
    }

    const validExtensions = ['.mp3', '.wav', '.m4a', '.ogg', '.aac', '.weba'];
    const isAudioValid =
      file.type.startsWith('audio/') ||
      validExtensions.some((ext) => file.name.toLowerCase().endsWith(ext));

    if (!isAudioValid) {
      setAudioUploadError('Formato inválido. Por favor, envie um arquivo de áudio (.mp3 ou .wav).');
      return;
    }

    setIsUploadingAudio(true);

    try {
      const reader = new FileReader();
      const base64Promise = new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const res = reader.result as string;
          resolve(res.split(',')[1]);
        };
        reader.onerror = reject;
      });
      reader.readAsDataURL(file);
      const base64 = await base64Promise;

      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders(userId)) },
        body: JSON.stringify({
          filename: file.name,
          base64,
          contentType: file.type || 'audio/mpeg',
          size: file.size,
        }),
      });

      const data = await response.json();
      if (!response.ok || !data.url) {
        throw new Error(data.error || 'Falha ao enviar áudio para o Vercel Blob.');
      }

      const updatedMediaUrls = {
        ...(selectedNode.mediaUrls || {}),
        [activeLanguage]: data.url,
      };

      handleUpdateNode(selectedNode.id, {
        uploadedAudioUrl: data.url,
        uploadedAudioName: file.name,
        mediaUrl: data.url,
        mediaUrls: updatedMediaUrls,
      });
    } catch (err: any) {
      console.error('[Audio Upload Error]:', err);
      setAudioUploadError(err.message || 'Erro durante o upload do áudio.');
    } finally {
      setIsUploadingAudio(false);
    }
  };

  // Upload Real Image File to Vercel Blob (JPG, PNG, JPEG, WEBP up to 15MB)
  const handleImageUpload = async (file: File) => {
    if (!selectedNode || selectedNode.type !== 'image') return;
    setImageUploadError(null);

    // Max 15MB
    if (file.size > 15 * 1024 * 1024) {
      setImageUploadError('O arquivo de imagem deve ter no máximo 15MB.');
      return;
    }

    const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
    const isImageValid =
      file.type.startsWith('image/') ||
      validExtensions.some((ext) => file.name.toLowerCase().endsWith(ext));

    if (!isImageValid) {
      setImageUploadError('Formato inválido. Por favor, envie uma imagem (.jpg, .png, .webp).');
      return;
    }

    setIsUploadingImage(true);

    try {
      const reader = new FileReader();
      const base64Promise = new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const res = reader.result as string;
          resolve(res.split(',')[1]);
        };
        reader.onerror = reject;
      });
      reader.readAsDataURL(file);
      const base64 = await base64Promise;

      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders(userId)) },
        body: JSON.stringify({
          filename: file.name,
          base64,
          contentType: file.type || 'image/jpeg',
          size: file.size,
        }),
      });

      const data = await response.json();
      if (!response.ok || !data.url) {
        throw new Error(data.error || 'Falha ao enviar imagem para o Vercel Blob.');
      }

      const updatedMediaUrls = {
        ...(selectedNode.mediaUrls || {}),
        [activeLanguage]: data.url,
      };

      handleUpdateNode(selectedNode.id, {
        uploadedImageUrl: data.url,
        uploadedImageName: file.name,
        mediaUrl: data.url,
        mediaUrls: updatedMediaUrls,
      });
    } catch (err: any) {
      console.error('[Image Upload Error]:', err);
      setImageUploadError(err.message || 'Erro durante o upload da imagem.');
    } finally {
      setIsUploadingImage(false);
    }
  };

  // Upload separate image/PDF assets for the seller's media library.
  const handleMediaUpload = async (file: File, kind: 'image' | 'pdf') => {
    setMediaUploadError(null);

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImage = file.type.startsWith('image/') ||
      /\.(png|jpe?g|webp|gif)$/i.test(file.name);
    if ((kind === 'image' && !isImage) || (kind === 'pdf' && !isPdf)) {
      setMediaUploadError(kind === 'image'
        ? 'Selecione uma imagem PNG, JPG, WEBP ou GIF.'
        : 'Selecione um arquivo PDF.');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setMediaUploadError('Cada arquivo deve ter no máximo 15 MB.');
      return;
    }

    if (kind === 'image') setIsUploadingMediaImage(true);
    else setIsUploadingMediaPdf(true);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== 'string') {
            reject(new Error('Não foi possível ler o arquivo selecionado.'));
            return;
          }
          resolve(reader.result.split(',')[1] || '');
        };
        reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
        reader.readAsDataURL(file);
      });

      const contentType = kind === 'pdf' ? 'application/pdf' : file.type || 'image/jpeg';
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders(userId)) },
        body: JSON.stringify({
          filename: file.name,
          base64,
          contentType,
          size: file.size,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success || !data.url) {
        throw new Error(data.error || 'Falha ao enviar o arquivo.');
      }

      const asset = {
        url: data.url as string,
        name: data.filename || file.name,
        type: contentType,
        size: file.size,
      };
      const nextLibrary = [...mediaLibrary, asset];
      setMediaLibrary(nextLibrary);
      onUpdateFlow({ ...flow, agent_media_library: nextLibrary });
    } catch (error) {
      setMediaUploadError(
        error instanceof Error ? error.message : 'Erro ao enviar o arquivo.'
      );
    } finally {
      setIsUploadingMediaImage(false);
      setIsUploadingMediaPdf(false);
    }
  };

  const removeMedia = (index: number) => {
    const nextLibrary = mediaLibrary.filter((_, itemIndex) => itemIndex !== index);
    setMediaLibrary(nextLibrary);
    onUpdateFlow({ ...flow, agent_media_library: nextLibrary });
  };

  const updateMediaDetails = (
    index: number,
    field: 'description' | 'sendWhen',
    value: string
  ) => {
    const nextLibrary = mediaLibrary.map((asset: AgentMediaAsset, itemIndex: number) =>
      itemIndex === index ? { ...asset, [field]: value } : asset
    );
    setMediaLibrary(nextLibrary);
    onUpdateFlow({ ...flow, agent_media_library: nextLibrary });
  };

  const handleSaveDraft = async () => {
    setDraftError(null);
    setPublishError(null);
    setIsSavingDraft(true);

    try {
      const flowToSave = composeFlowForPublish();
      await saveToBackend(flowToSave);
      onUpdateFlow(flowForAgentStorage(flowToSave));
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
    } catch (err: any) {
      setDraftError(err.message || 'Não foi possível salvar o rascunho.');
    } finally {
      setIsSavingDraft(false);
    }
  };

  /** Liga/desliga o link público sem perder a configuração (Modo Autônomo). */
  const handleTogglePublishedStatus = async () => {
    setPublishError(null);
    setIsTogglingStatus(true);

    try {
      const nextStatus: 'active' | 'paused' =
        publishedStatus === 'active' ? 'paused' : 'active';
      const flowToSave = composeFlowForPublish();

      await saveToBackend({ ...flowToSave, published_status: nextStatus });
      await publishAttendance(flowToSave, nextStatus);
      await refreshWebhookSetup();
      setWebhookSecret('');
      setMercadoPagoAccessToken('');

      setPublishedStatus(nextStatus);
      onUpdateFlow(flowForAgentStorage({ ...flowToSave, published_status: nextStatus }));
    } catch (err: any) {
      setPublishError(err.message || 'Não foi possível alterar o status do atendimento.');
    } finally {
      setIsTogglingStatus(false);
    }
  };

  const handleTranslateFunnel = async (targetLang: SupportedLanguage) => {
    setIsTranslating(true);
    setTranslateError(null);
    try {
      const response = await fetch('/api/funnel/translate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(await authHeaders(userId)),
        },
        body: JSON.stringify({
          nodes: flow.nodes,
          sourceLang: 'pt',
          targetLang,
          userId,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Falha ao traduzir funil');
      }
      const updatedTranslations = {
        ...(flow.translationMetadata || {}),
        [targetLang]: data.translationMeta,
      };
      const updatedFlow: FlowConfig = {
        ...flow,
        nodes: data.translatedNodes,
        translationMetadata: updatedTranslations,
      };
      onUpdateFlow(updatedFlow);
      setTranslateSuccess(`Funil traduzido com sucesso para ${targetLang.toUpperCase()}!`);
      setShowTranslateModal(false);
      setTimeout(() => setTranslateSuccess(null), 3000);
    } catch (err: any) {
      setTranslateError(err.message || 'Erro ao traduzir etapas');
    } finally {
      setIsTranslating(false);
    }
  };

  // PDF File Upload Handler (Vercel Blob)
  const handlePdfUpload = async (file: File) => {
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setUploadError('Por favor, selecione exclusivamente um arquivo PDF (.pdf).');
      return;
    }

    setIsUploadingPdf(true);
    setUploadError(null);

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = (reader.result as string).split(',')[1];
          const response = await fetch('/api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(await authHeaders(userId)) },
            body: JSON.stringify({
              filename: file.name,
              base64,
              contentType: 'application/pdf',
              size: file.size,
            }),
          });

          const data = await response.json();
          if (!response.ok || !data.url) {
            throw new Error(data.error || 'Falha no upload do arquivo PDF.');
          }

          const formatBytes = (bytes: number) => {
            if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
            return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
          };

          handleUpdateNode(selectedNodeId, {
            fileData: {
              fileName: data.filename || file.name,
              fileSizeFormatted: formatBytes(file.size),
              fileUrl: data.url,
              pageCount: selectedNode?.fileData?.pageCount || 28,
            },
          });
        } catch (err: any) {
          console.error('[PDF Upload Error]:', err);
          setUploadError(err.message || 'Erro durante o envio do PDF.');
        } finally {
          setIsUploadingPdf(false);
        }
      };

      reader.onerror = () => {
        setUploadError('Falha ao processar o arquivo no navegador.');
        setIsUploadingPdf(false);
      };

      reader.readAsDataURL(file);
    } catch (err: any) {
      setUploadError(err.message);
      setIsUploadingPdf(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handlePdfUpload(e.dataTransfer.files[0]);
    }
  };

  const handleAddNode = (type: NodeType) => {
    const newId = `node_${Date.now()}`;
    const newNode: FlowNode = {
      id: newId,
      type,
      advanceRule: 'auto',
      delayBeforeSeconds: 1.5,
      delayBeforeMs: 1500,
      fallbackPolicy: 'text_alternative',
      content: {
        pt:
          type === 'file'
            ? '🎉 Parabéns pelo seu acesso! Baixe o seu arquivo PDF no botão abaixo:'
            : type === 'audio'
            ? 'Olá! Estou enviando este áudio com os detalhes.'
            : type === 'checkout'
            ? 'Clique no botão abaixo para garantir sua vaga com desconto especial:'
            : 'Nova mensagem...',
        en:
          type === 'file'
            ? '🎉 Congratulations on your order! Download your PDF below:'
            : type === 'audio'
            ? 'Hello! I am sending this audio message with details.'
            : type === 'checkout'
            ? 'Click the button below to secure your spot with discount:'
            : 'New message...',
        es:
          type === 'file'
            ? '🎉 ¡Felicitaciones por tu compra! Descarga tu archivo PDF abajo:'
            : type === 'audio'
            ? '¡Hola! Te envío este audio con todos los detalles.'
            : type === 'checkout'
            ? 'Haz clic en el botón de abajo para asegurar tu lugar con descuento:'
            : 'Nuevo mensaje...',
      },
      textAlternative:
        type === 'audio'
          ? {
              pt: 'Olá! Ouça o áudio acima para mais detalhes.',
              en: 'Hello! Please listen to the audio above for more details.',
              es: '¡Hola! Escucha el audio arriba para más detalles.',
            }
          : undefined,
      checkoutOffer:
        type === 'checkout'
          ? {
              checkoutUrl: '',
              buttonText: {
                pt: 'Garantir Minha Vaga',
                en: 'Get Instant Access',
                es: 'Obtener Acceso Inmediato',
              },
            }
          : undefined,
      fileData:
        type === 'file'
          ? {
              fileName: 'Guia_Exclusivo_X1_Ghost.pdf',
              fileSizeFormatted: '2.4 MB',
              fileUrl: '',
              pageCount: 20,
            }
          : undefined,
    };

    onUpdateFlow({
      ...flow,
      nodes: { ...flow.nodes, [newId]: newNode },
    });
    setSelectedNodeId(newId);
  };

  const handleDuplicateNode = (nodeId: string) => {
    try {
      const { newNodes, duplicatedId } = duplicateNode(flow.nodes, nodeId);
      onUpdateFlow({ ...flow, nodes: newNodes });
      setSelectedNodeId(duplicatedId);
    } catch (err: any) {
      console.warn('Duplicate error:', err);
    }
  };

  const handleMoveNode = (fromIndex: number, toIndex: number) => {
    const reordered = reorderNodes(flow.nodes, fromIndex, toIndex);
    onUpdateFlow({ ...flow, nodes: reordered });
  };

  const handleToggleDisable = (nodeId: string) => {
    const node = flow.nodes[nodeId];
    if (!node) return;
    handleUpdateNode(nodeId, { disabled: !node.disabled });
  };

  const handleConfirmDeleteNode = () => {
    if (!nodeToDelete) return;
    if (Object.keys(flow.nodes).length <= 1) {
      alert('O funil precisa ter pelo menos 1 etapa.');
      setNodeToDelete(null);
      return;
    }
    const { newNodes, newStartNodeId } = deleteNodeSafely(
      flow.nodes,
      nodeToDelete,
      flow.startNodeId
    );
    onUpdateFlow({
      ...flow,
      nodes: newNodes,
      startNodeId: newStartNodeId,
    });
    const remainingIds = Object.keys(newNodes);
    setSelectedNodeId(remainingIds[0] || '');
    setNodeToDelete(null);
  };

  const getNodeIcon = (type: NodeType) => {
    switch (type) {
      case 'audio':
        return <Mic className="w-4 h-4 text-[#00FF00]" />;
      case 'file':
        return <FileText className="w-4 h-4 text-red-500" />;
      case 'image':
        return <Image className="w-4 h-4 text-purple-400" />;
      case 'checkout':
        return <ShoppingCart className="w-4 h-4 text-amber-400" />;
      default:
        return <MessageSquare className="w-4 h-4 text-emerald-400" />;
    }
  };

  return (
    <div className="h-full flex flex-col bg-black text-slate-100">
      {/* Hidden file input for PDF upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            handlePdfUpload(e.target.files[0]);
          }
        }}
      />

      {/* Hidden file input for custom audio upload (Minha Voz) */}
      <input
        ref={audioFileInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            handleAudioUpload(e.target.files[0]);
          }
        }}
      />


      {/* Modo Autônomo 100% - Sem seletor de modo */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6 md:p-8 bg-black">
        <div>
          {view === 'checkout' && (
            <div className="max-w-5xl mx-auto mb-6">
              <h2 className="text-2xl font-black text-white">
                Checkout, Pagamentos, Pixels e Rastreamento
              </h2>
              <p className="mt-1 text-sm text-gray-400">
                Configure os meios de pagamento, a entrega após confirmação e os pixels de anúncios.
              </p>
            </div>
          )}
        </div>
        <div className={`mx-auto grid w-full grid-cols-1 gap-6 ${view === 'agent' ? 'max-w-4xl' : 'max-w-5xl'}`}>

          {/* Coluna Esquerda: Informações do produto + Acervo de Mídias */}
          {view === 'agent' && (
          <div className="space-y-6 lg:col-span-1">

            <div className="rounded-2xl border border-[#1f1f1f] bg-[#0d0d0d] p-5 space-y-5">
              <div>
                <h3 className="text-sm font-bold text-white">Ficha do produto</h3>
                <p className="mt-1 text-xs leading-relaxed text-gray-400">
                  Preencha o que souber. A IA só poderá usar estas informações; campos vazios não serão completados por suposição.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Nome do produto <span className="text-red-400">*</span>
                  <input
                    value={structuredData.product_name || ''}
                    onChange={(event) => updateStructuredData({ product_name: event.target.value })}
                    placeholder="Ex.: Curso de fotografia mobile"
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Público indicado
                  <input
                    value={structuredData.target_audience || ''}
                    onChange={(event) => updateStructuredData({ target_audience: event.target.value })}
                    placeholder="Para quem é indicado?"
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1.5 text-xs font-bold text-gray-300">
                O que é o produto?
                <textarea
                  rows={2}
                  value={structuredData.description || ''}
                  onChange={(event) => updateStructuredData({ description: event.target.value })}
                  placeholder="Descreva em poucas palavras."
                  className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Benefícios comprovados <span className="text-red-400">*</span>
                  <textarea
                    rows={4}
                    value={listToLines(structuredData.benefits)}
                    onChange={(event) => updateStructuredData({ benefits: linesToList(event.target.value) })}
                    placeholder={'Um benefício por linha.\nEx.: Aulas gravadas para assistir no próprio ritmo'}
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Diferenciais reais
                  <textarea
                    rows={4}
                    value={listToLines(structuredData.differentials)}
                    onChange={(event) => updateStructuredData({ differentials: linesToList(event.target.value) })}
                    placeholder={'Um diferencial por linha.\nNão inclua comparações sem comprovação.'}
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1.5 text-xs font-bold text-gray-300">
                Bônus inclusos
                <textarea
                  rows={3}
                  value={listToLines(structuredData.pricing?.offers)}
                  onChange={(event) => updatePricing({ offers: linesToList(event.target.value) })}
                  placeholder={'Um bônus por linha.\nEx.: Planner Natal Sem Estresse (grátis)'}
                  className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                />
                <span className="block text-[11px] font-normal text-gray-500">
                  A IA cita estes bônus na apresentação. Sem eles aqui, ela não pode inventá-los.
                </span>
              </label>

              <div className="space-y-3 rounded-xl border border-[#222] bg-black/50 p-4">
                <h4 className="text-xs font-bold text-white">Preço e pagamento</h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs text-gray-300">
                    Preço à vista
                    <input
                      value={structuredData.pricing?.cash_price || ''}
                      onChange={(event) => updatePricing({ cash_price: event.target.value })}
                      placeholder="Ex.: R$ 97,00"
                      className="w-full rounded-lg border border-[#262626] bg-black px-3 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs text-gray-300">
                    Parcelamento, se houver
                    <input
                      value={structuredData.pricing?.installments || ''}
                      onChange={(event) => updatePricing({ installments: event.target.value })}
                      placeholder="Ex.: 3x de R$ 35,00 ou não informado"
                      className="w-full rounded-lg border border-[#262626] bg-black px-3 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                    />
                  </label>
                </div>
                <label className="block space-y-1.5 text-xs text-gray-300">
                  Formas e condições de pagamento
                  <textarea
                    rows={2}
                    value={listToLines(structuredData.payment_conditions)}
                    onChange={(event) => updateStructuredData({ payment_conditions: linesToList(event.target.value) })}
                    placeholder="Informe apenas meios e condições realmente disponíveis."
                    className="w-full rounded-lg border border-[#262626] bg-black px-3 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Entrega e acesso
                  <textarea
                    rows={3}
                    value={structuredData.delivery || ''}
                    onChange={(event) => updateStructuredData({ delivery: event.target.value })}
                    placeholder="O que o comprador recebe e como acessa?"
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Garantia e reembolso
                  <textarea
                    rows={3}
                    value={structuredData.guarantee || ''}
                    onChange={(event) => updateStructuredData({ guarantee: event.target.value })}
                    placeholder="Informe os termos exatos ou deixe em branco."
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
              </div>
              <label className="block space-y-1.5 text-xs font-bold text-gray-300">
                Política de cancelamento ou reembolso
                <textarea
                  rows={2}
                  value={structuredData.refund_policy || ''}
                  onChange={(event) => updateStructuredData({ refund_policy: event.target.value })}
                  placeholder="Opcional. A IA não inventará uma política se ficar vazio."
                  className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                />
              </label>

              <div className="space-y-3 rounded-xl border border-[#222] bg-black/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-white">Perguntas frequentes</h4>
                    <p className="mt-1 text-[11px] text-gray-500">Adicione respostas aprovadas para dúvidas comuns.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateStructuredData({
                        faqs: [...(structuredData.faqs || []), { question: '', answer: '' }],
                      })
                    }
                    className="flex items-center gap-1.5 rounded-lg border border-[#333] px-3 py-2 text-xs font-bold text-gray-200 hover:border-[#00FF00]/50 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" /> Adicionar pergunta
                  </button>
                </div>
                {(structuredData.faqs || []).map((faq, index) => (
                  <div key={`agent-faq-${index}`} className="grid grid-cols-1 gap-2 rounded-lg border border-[#222] p-3 sm:grid-cols-[1fr_1fr_auto]">
                    <input
                      value={faq.question}
                      onChange={(event) => {
                        const faqs = [...(structuredData.faqs || [])];
                        faqs[index] = { ...faqs[index], question: event.target.value };
                        updateStructuredData({ faqs });
                      }}
                      placeholder="Pergunta do comprador"
                      aria-label={`Pergunta frequente ${index + 1}`}
                      className="w-full rounded-lg border border-[#262626] bg-black px-3 py-2.5 text-xs text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                    />
                    <input
                      value={faq.answer}
                      onChange={(event) => {
                        const faqs = [...(structuredData.faqs || [])];
                        faqs[index] = { ...faqs[index], answer: event.target.value };
                        updateStructuredData({ faqs });
                      }}
                      placeholder="Resposta confirmada"
                      aria-label={`Resposta frequente ${index + 1}`}
                      className="w-full rounded-lg border border-[#262626] bg-black px-3 py-2.5 text-xs text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateStructuredData({
                          faqs: (structuredData.faqs || []).filter((_, faqIndex) => faqIndex !== index),
                        })
                      }
                      aria-label={`Remover pergunta frequente ${index + 1}`}
                      className="flex items-center justify-center rounded-lg border border-[#333] px-3 py-2 text-rose-400 hover:border-rose-500/50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              <label className="block space-y-1.5 text-xs font-bold text-gray-300">
                O que a IA nunca deve prometer?
                <textarea
                  rows={3}
                  value={listToLines(structuredData.commercial_restrictions)}
                  onChange={(event) =>
                    updateStructuredData({ commercial_restrictions: linesToList(event.target.value) })
                  }
                  placeholder={'Um limite por linha.\nEx.: Não garantir resultados financeiros.'}
                  className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Estilo da conversa
                  <input
                    value={structuredData.tone_of_voice || ''}
                    onChange={(event) => updateStructuredData({ tone_of_voice: event.target.value })}
                    placeholder="Ex.: acolhedor e direto, com frases curtas e sem pressão."
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                  <span className="block font-normal text-gray-500">
                    Define como a IA escreve as respostas em texto; não gera nem envia áudio.
                  </span>
                </label>
                <label className="space-y-1.5 text-xs font-bold text-gray-300">
                  Orientações adicionais
                  <textarea
                    rows={2}
                    value={additionalInstructions}
                    onChange={(event) => setAdditionalInstructions(event.target.value)}
                    placeholder="Opcional. Regras extras para o atendimento."
                    className="w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                  />
                </label>
              </div>

              {flow.agent_additional_instructions === undefined && flow.autonomous_prompt?.trim() && (
                <p className="flex items-start gap-1.5 rounded-lg border border-amber-700/40 bg-amber-950/20 p-3 text-[11px] leading-relaxed text-amber-200">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Briefing anterior preservado em “Orientações adicionais”. Revise-o e remova trechos que já foram preenchidos nesta ficha.
                </p>
              )}
            </div>

            {/* Acervo de Mídias / Upload de Arquivos para a IA */}
            <div className="bg-[#0d0d0d] border border-[#1f1f1f] rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <UploadCloud className="w-4 h-4 text-[#00FF00]" />
                <span>Arquivos do produto</span>
              </div>
              <p className="text-xs text-gray-400">
                Envie imagens e PDFs. Para a IA enviar uma imagem, preencha o que ela mostra e quando deve ser usada; depois salve e publique o agente. Limite de 15 MB por arquivo.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  ref={mediaImageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleMediaUpload(file, 'image');
                    event.target.value = '';
                  }}
                />
                <input
                  ref={mediaPdfInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleMediaUpload(file, 'pdf');
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => mediaImageInputRef.current?.click()}
                  disabled={isUploadingMediaImage || isUploadingMediaPdf}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#00FF00]/50 bg-[#00FF00]/10 px-4 py-3 text-sm font-bold text-[#00FF00] transition-colors hover:bg-[#00FF00]/20 disabled:cursor-wait disabled:opacity-50"
                >
                  {isUploadingMediaImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Image className="h-4 w-4" />}
                  {isUploadingMediaImage ? 'Enviando imagem...' : 'Enviar imagem'}
                </button>
                <button
                  type="button"
                  onClick={() => mediaPdfInputRef.current?.click()}
                  disabled={isUploadingMediaImage || isUploadingMediaPdf}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#333] bg-black px-4 py-3 text-sm font-bold text-gray-200 transition-colors hover:border-[#00FF00]/50 hover:text-white disabled:cursor-wait disabled:opacity-50"
                >
                  {isUploadingMediaPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                  {isUploadingMediaPdf ? 'Enviando PDF...' : 'Enviar arquivo PDF'}
                </button>
              </div>
              {mediaUploadError && (
                <p role="alert" className="text-xs text-red-300">{mediaUploadError}</p>
              )}
                {mediaLibrary.length > 0 && (
                  <div className="mt-3 space-y-3">
                    {mediaLibrary.map((file, i) => {
                      const imageNumber = file.type.startsWith('image/')
                        ? mediaLibrary
                            .slice(0, i + 1)
                            .filter((asset) => asset.type.startsWith('image/')).length
                        : 0;
                      return (
                        <div key={`${file.url}-${i}`} className="space-y-3 rounded-lg border border-[#1f1f1f] bg-[#0a0a0a] p-3">
                          <div className="flex items-center gap-3">
                            {file.type.startsWith('image/') && (
                              <img
                                src={file.url}
                                alt={`Prévia da imagem ${imageNumber}`}
                                className="h-14 w-14 rounded-md object-cover"
                                loading="lazy"
                              />
                            )}
                            <span className="min-w-0 flex-1 truncate text-xs text-gray-300">
                              {file.type.startsWith('image/') ? `Imagem ${imageNumber} · ` : ''}{file.name}
                            </span>
                            <span className="text-[10px] text-gray-500">{file.type === 'application/pdf' ? 'PDF' : 'Imagem'}</span>
                            <a
                              href={file.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-[#00FF00] hover:underline"
                            >
                              Abrir
                            </a>
                            <button
                              type="button"
                              onClick={() => removeMedia(i)}
                              aria-label={`Remover ${file.name}`}
                              className="text-rose-400 hover:text-rose-300"
                            >
                              ✕
                            </button>
                          </div>
                          {file.type.startsWith('image/') && (
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="space-y-1.5 text-[11px] font-semibold text-gray-300">
                                O que aparece nesta imagem?
                                <textarea
                                  rows={2}
                                  value={file.description || ''}
                                  onChange={(event) => updateMediaDetails(i, 'description', event.target.value)}
                                  placeholder="Ex.: Capa do e-book e módulos incluídos."
                                  className="w-full rounded-lg border border-[#262626] bg-black px-3 py-2 text-xs font-normal text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                                />
                              </label>
                              <label className="space-y-1.5 text-[11px] font-semibold text-gray-300">
                                Quando a IA deve enviar?
                                <textarea
                                  rows={2}
                                  value={file.sendWhen || ''}
                                  onChange={(event) => updateMediaDetails(i, 'sendWhen', event.target.value)}
                                  placeholder="Ex.: Quando a pessoa perguntar o que vem no produto."
                                  className="w-full rounded-lg border border-[#262626] bg-black px-3 py-2 text-xs font-normal text-white placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none"
                                />
                              </label>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
            </div>

          </div>
          )}

          {/* Coluna Direita: Pagamento, Checkout, Entrega */}
          {view === 'checkout' && (
          <div className="space-y-6 lg:col-span-1">

            {/* Field 2: Link de Pagamento */}
            <div className="bg-[#0d0d0d] border border-[#1f1f1f] rounded-2xl p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-bold text-white flex items-center gap-2">
                  <Link className="w-4 h-4 text-[#00FF00]" />
                  <span>Link de pagamento</span>
                </label>
                  {paymentUrlCheck.isHttps && (
                    <span className="text-[10px] text-emerald-400 font-medium bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30 flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" /> HTTPS Seguro
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-400">
                  Link enviado ao comprador apenas quando houver intenção clara de compra ou fechamento.
                </p>

                <input
                  type="url"
                  value={checkoutLink}
                  onChange={(e) => {
                    setCheckoutLink(e.target.value);
                    if (checkoutError) setCheckoutError(null);
                  }}
                  placeholder="https://checkout.exemplo.com/seu-produto"
                  className={`w-full px-4 py-2.5 bg-black border rounded-xl text-sm text-white font-mono focus:outline-none transition-all ${
                    checkoutLink.trim() && !paymentUrlCheck.isValid
                      ? 'border-red-500/70 focus:border-red-500'
                      : 'border-[#262626] focus:border-[#00FF00]'
                  }`}
                />

                {checkoutLink.trim() && !paymentUrlCheck.isValid ? (
                  <div className="p-2 bg-red-950/40 border border-red-500/40 rounded-lg text-red-300 text-xs flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    <span>{paymentUrlCheck.error}</span>
                  </div>
                ) : !checkoutLink.trim() ? (
                  <div className="p-2 bg-[#141414] border border-[#262626] rounded-lg text-gray-400 text-xs flex items-center gap-2">
                    <Info className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                    <span>Link opcional: a IA avisará que o link está em preparação caso peçam para comprar.</span>
                  </div>
                ) : null}
              </div>

              {/* Field 2.1: 3 Modos de Checkout */}
              <div className="bg-[#0d0d0d] border border-[#1f1f1f] rounded-2xl p-5 space-y-4">
                <div className="border-b border-[#1c1c1c] pb-3 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <QrCode className="w-4 h-4 text-[#00FF00]" />
                      <span>Integração de pagamento</span>
                    </h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Conecte o checkout que você usa para o X1 validar o pagamento e liberar seu produto.
                    </p>
                  </div>
                </div>

                {/* 2 modos principais + Pix manual na área avançada */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('integrated')}
                    className={`text-xs py-3 px-3 rounded-xl font-bold transition-all flex flex-col items-center gap-1.5 ${
                      checkoutMode === 'integrated'
                        ? 'bg-[#00FF00] text-black shadow-neon'
                        : 'bg-black border border-[#262626] text-gray-400 hover:text-white'
                    }`}
                  >
                    <span>⚡</span>
                    <span>Seu checkout + webhook X1</span>
                    <span className="text-[9px] uppercase tracking-wide">Confirmação e entrega automáticas</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('external_link')}
                    className={`text-xs py-3 px-3 rounded-xl font-bold transition-all flex flex-col items-center gap-1.5 ${
                      checkoutMode === 'external_link'
                        ? 'bg-[#00FF00] text-black shadow-neon'
                        : 'bg-black border border-[#262626] text-gray-400 hover:text-white'
                    }`}
                  >
                    <span>🔗</span>
                    <span>Link externo sem webhook X1</span>
                    <span className="text-[9px] uppercase tracking-wide">O X1 não confirma nem libera o produto</span>
                  </button>
                </div>

                {/* Avançado: Pix manual (entrega depende de confirmação humana) */}
                <details
                  className="rounded-xl border border-[#1f1f1f] bg-black/40"
                  open={checkoutMode === 'pix_manual'}
                >
                  <summary className="cursor-pointer select-none px-4 py-2.5 text-[11px] text-gray-500 hover:text-gray-300">
                    Opções avançadas
                  </summary>
                  <div className="px-4 pb-4 pt-1 space-y-2">
                    <p className="text-[10px] text-gray-500">
                      Para quem não usa gateway e aceita confirmar cada pagamento manualmente.
                    </p>
                    <button
                      type="button"
                      onClick={() => setCheckoutMode('pix_manual')}
                      className={`text-xs py-2.5 px-3 w-full rounded-xl font-bold transition-all flex items-center justify-center gap-2 ${
                        checkoutMode === 'pix_manual'
                          ? 'bg-[#00FF00] text-black shadow-neon'
                          : 'bg-black border border-[#262626] text-gray-400 hover:text-white'
                      }`}
                    >
                      <span>💵</span>
                      <span>PIX Manual (chave própria)</span>
                    </button>
                    {checkoutMode === 'pix_manual' && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
                        ⚠️ Modo manual: o dinheiro cai direto na sua conta (sem taxa), mas a entrega só acontece
                        depois de você confirmar cada pagamento no painel. Para vender 100% no automático, use o
                        modo de checkout integrado.
                      </div>
                    )}
                  </div>
                </details>

                {/* Modo: PIX Manual */}
                {checkoutMode === 'pix_manual' && (
                  <div className="space-y-3 bg-black/40 p-4 rounded-xl border border-[#222]">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-300 mb-1">
                          Tipo de Chave
                        </label>
                        <select
                          value={pixKeyType}
                          onChange={(e) => setPixKeyType(e.target.value as PixKeyType)}
                          className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                        >
                          <option value="email">E-mail</option>
                          <option value="cpf">CPF</option>
                          <option value="cnpj">CNPJ</option>
                          <option value="phone">Telefone (com DDD)</option>
                          <option value="random">Chave Aleatória (UUID)</option>
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-gray-300 mb-1">
                          Chave Pix
                        </label>
                        <input
                          type="text"
                          value={pixKeyValue}
                          onChange={(e) => setPixKeyValue(e.target.value)}
                          placeholder={
                            pixKeyType === 'email'
                              ? 'pix@seusite.com'
                              : pixKeyType === 'cpf'
                              ? '12345678901'
                              : pixKeyType === 'cnpj'
                              ? '12345678000199'
                              : pixKeyType === 'phone'
                              ? '11999998888'
                              : '00000000-0000-0000-0000-000000000000'
                          }
                          className={`w-full px-3 py-2 bg-black border rounded-xl text-xs text-white font-mono focus:outline-none ${
                            pixKeyValue && !pixKeyCheck.isValid
                              ? 'border-red-500/80 focus:border-red-500'
                              : 'border-[#262626] focus:border-[#00FF00]'
                          }`}
                        />
                      </div>
                    </div>

                    {pixKeyValue && !pixKeyCheck.isValid ? (
                      <div className="p-2 bg-red-950/40 border border-red-500/40 rounded-lg text-red-300 text-xs flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                        <span>{pixKeyCheck.error}</span>
                      </div>
                    ) : (
                      <p className="text-[10px] text-gray-500 italic">
                        {PIX_DISCLAIMER}
                      </p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-xs font-semibold text-gray-300 mb-1">
                          Nome do Beneficiário / Titular
                        </label>
                        <input
                          type="text"
                          value={pixReceiverName}
                          onChange={(e) => setPixReceiverName(e.target.value)}
                          placeholder="Ex: Carolina Mendes ou Nome da Empresa"
                          className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-300 mb-1">
                          Instituição Bancária (Opcional)
                        </label>
                        <input
                          type="text"
                          value={pixBankName}
                          onChange={(e) => setPixBankName(e.target.value)}
                          placeholder="Ex: Banco Inter / Nubank"
                          className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                        />
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[#1c1c1c]">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-200">Modo Confiança — enviar o PDF antes do pagamento</span>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={trustModeEnabled}
                            onChange={(e) => setTrustModeEnabled(e.target.checked)}
                            className="sr-only peer"
                          />
                          <div className="w-8 h-4 bg-[#333] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-amber-500"></div>
                        </label>
                      </div>
                      <p className="text-[11px] text-amber-300/90 mt-1.5 leading-relaxed">
                        Desligado (padrão): o PDF só libera depois que você confirma o Pix. Ligado: depois da apresentação, quando o cliente diz que quer comprar, o agente pede o e-mail, envia o PDF no chat e por e-mail e cobra o Pix em seguida. Atenção: parte dos clientes não paga — essa perda é sua escolha. Vale só para venda direta com PDF.
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-[#1c1c1c]">
                      <span className="text-xs text-gray-300">Permitir upload de comprovante pelo comprador</span>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allowProofUpload}
                          onChange={(e) => setAllowProofUpload(e.target.checked)}
                          className="sr-only peer"
                        />
                        <div className="w-8 h-4 bg-[#333] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-[#00FF00]"></div>
                      </label>
                    </div>
                  </div>
                )}

                {/* Modo: Link de Checkout Externo */}
                {checkoutMode === 'external_link' && (
                  <div className="bg-black/40 p-4 rounded-xl border border-[#222]">
                    <p className="text-xs text-gray-400 mb-3">
                      O comprador é direcionado para o link de pagamento externo configurado no campo acima. A IA insere o link automaticamente no chat quando houver intenção de compra.
                    </p>
                    <div className="p-2 bg-[#141414] border border-[#262626] rounded-lg text-gray-400 text-xs flex items-center gap-2">
                      <Info className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                      <span>Link configurado no campo "Link de pagamento" acima.</span>
                    </div>
                  </div>
                )}

                {/* Modo: webhook com validação real */}
                {checkoutMode === 'integrated' && (
                  <div className="space-y-3 bg-black/40 p-4 rounded-xl border border-[#222]">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-bold text-white">Automação de pagamento</h4>
                        <p className="text-xs text-gray-400 mt-1">
                          Configure o checkout e valide um evento real antes de prometer a entrega automática.
                        </p>
                      </div>
                      {isWebhookSetupUnmodified && webhookSetup?.deliveryAutomaticActive && (
                        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-300">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Entrega Automática Ativa
                        </span>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-300 mb-1">
                        Formato do webhook
                      </label>
                      <select
                        value={webhookProvider}
                        onChange={(event) => {
                          setWebhookProvider(event.target.value as WebhookProvider);
                          setWebhookTestMessage(null);
                          setWebhookTestError(null);
                        }}
                        className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                      >
                        {!primaryWebhookProviders.includes(webhookProvider) && (
                          <option value={webhookProvider}>
                            {legacyWebhookProviderLabels[webhookProvider] || 'Checkout salvo anteriormente'}
                          </option>
                        )}
                        <option value="hotmart">Hotmart (a validar)</option>
                        <option value="kiwify">Kiwify (a validar)</option>
                        <option value="eduzz">Eduzz (a validar)</option>
                        <option value="monetizze">Monetizze (a validar)</option>
                        <option value="braip">Braip (a validar)</option>
                        <option value="cakto">Cakto (adaptador verificado)</option>
                        <option value="kirvano">Kirvano (a validar)</option>
                        <option value="generic">Outro checkout (formato genérico)</option>
                      </select>
                      <p className="text-[10px] text-gray-500 mt-1">
                        {webhookProvider === 'cakto'
                          ? 'O adaptador Cakto valida a assinatura oficial e associa a venda ao pedido pelo campo callback.'
                          : ['mercadopago', 'stripe'].includes(webhookProvider)
                            ? 'O X1 valida o evento recebido conforme o método de assinatura/token deste provedor.'
                            : 'Selecionar o nome não garante compatibilidade: este provedor ainda precisa de adaptador validado ou de um middleware que use o contrato genérico do X1.'}
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-300 mb-1">
                        Segredo de assinatura/token do checkout
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={webhookSecret}
                        onChange={(event) => setWebhookSecret(event.target.value)}
                        placeholder={
                          isWebhookSetupCurrent && webhookSetup?.configured
                            ? 'Segredo salvo; deixe vazio para manter'
                            : 'Cole o segredo configurado no checkout'
                        }
                        className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white font-mono focus:outline-none focus:border-[#00FF00]"
                      />
                      <p className="text-[10px] text-gray-500 mt-1">
                        Fica guardado com segurança no servidor e nunca aparece no chat. Salve e publique para ativar os testes.
                      </p>
                      {webhookProvider === 'cakto' && (
                        <p className="text-[10px] text-gray-500 mt-1">
                          Cole o segredo gerado ao criar o webhook na Cakto. O X1 verifica X-Cakto-Signature e X-Cakto-Timestamp, além do campo secret do corpo.
                        </p>
                      )}
                      {!['cakto', 'mercadopago', 'stripe'].includes(webhookProvider) && (
                        <p className="text-[10px] text-gray-500 mt-1">
                          Para os outros provedores, confirme na documentação que eles conseguem enviar a referência X1 e um HMAC do corpo ou token aceito pelo X1. Se não conseguirem, será necessário um adaptador/middleware.
                        </p>
                      )}
                      <p className="text-[10px] text-amber-300 mt-1">
                        Esta URL só funciona com o site publicado online (HTTPS).
                      </p>
                    </div>

                    {webhookProvider === 'mercadopago' && (
                      <div>
                        <label className="block text-xs font-semibold text-gray-300 mb-1">
                          Access Token do vendedor no Mercado Pago
                        </label>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={mercadoPagoAccessToken}
                          onChange={(event) => setMercadoPagoAccessToken(event.target.value)}
                          placeholder={
                            isWebhookSetupCurrent && webhookSetup?.mercadoPagoAccessTokenConfigured
                              ? 'Token salvo; deixe vazio para manter'
                              : 'Cole o Access Token da conta Mercado Pago'
                          }
                          className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white font-mono focus:outline-none focus:border-[#00FF00]"
                        />
                        <p className="text-[10px] text-gray-500 mt-1">
                          Usado para confirmar o pagamento direto na sua conta Mercado Pago. Fica guardado com segurança e nunca aparece no chat.
                        </p>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-gray-300 mb-1">
                        URL do webhook X1 GHOST (cole no painel do checkout)
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          readOnly
                          value={currentWebhookUrl}
                          className="w-full min-w-0 px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-gray-200 font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => navigator.clipboard?.writeText(currentWebhookUrl)}
                          className="shrink-0 rounded-xl border border-[#333] px-3 text-xs font-bold text-gray-200 hover:text-white"
                        >
                          Copiar
                        </button>
                      </div>
                    </div>

                    {webhookProvider === 'cakto' ? (
                      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-[11px] leading-relaxed text-emerald-100/80">
                        No painel Cakto, crie um webhook para purchase_approved, refund e chargeback usando a URL acima e o segredo gerado. O X1 acrescenta o ID do pedido no parâmetro callback do checkout quando o link ainda não define esse parâmetro. Para o teste real, use o código de teste como callback em uma compra de teste aprovada.
                      </div>
                    ) : !['mercadopago', 'stripe'].includes(webhookProvider) ? (
                      <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-[11px] leading-relaxed text-amber-100/80">
                        A integração automática deste provedor ainda não foi verificada. O contrato genérico exige referência do pedido, status e autenticação compatíveis com o X1; confirme os campos e a assinatura em sandbox antes de ativar entregas. Em desenvolvimento, testes locais não substituem um evento real do checkout.
                      </div>
                    ) : (
                      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-[11px] leading-relaxed text-emerald-100/80">
                        Configure esta URL e o segredo no painel do provedor. A entrega só é liberada após uma confirmação validada e vinculada ao pedido correto.
                      </div>
                    )}

                    <div className="border-t border-[#1c1c1c] pt-3 text-xs text-gray-300">
                      O produto configurado na seção Entrega será liberado no chat após a confirmação validada do pagamento.
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border-t border-[#1c1c1c] pt-3">
                      <button
                        type="button"
                        onClick={handleTestWebhookServer}
                        disabled={!isWebhookConfigured || isTestingWebhookServer}
                        className="rounded-xl border border-[#333] bg-[#111] px-3 py-2.5 text-xs font-bold text-gray-200 hover:text-white disabled:opacity-40"
                      >
                        {isTestingWebhookServer ? 'Testando servidor...' : 'Testar Servidor (Simulação Interna)'}
                      </button>
                      <button
                        type="button"
                        onClick={handleStartProviderWebhookTest}
                        disabled={!isWebhookConfigured || isWaitingForProviderTest}
                        className="rounded-xl bg-[#00FF00] px-3 py-2.5 text-xs font-black text-black hover:bg-[#1aff1a] disabled:opacity-40"
                      >
                        {isWaitingForProviderTest ? 'Aguardando evento real...' : 'Testar Webhook Real do Checkout'}
                      </button>
                    </div>
                    {!isWebhookConfigured && (
                      <p className="text-[10px] text-amber-300">
                        Salve e publique as credenciais do webhook antes de executar qualquer teste.
                      </p>
                    )}
                    {isWebhookSetupCurrent && webhookSetup?.providerTestReference && (
                      <p className="break-all rounded-lg bg-black p-2 text-[10px] text-gray-300">
                        Código de teste:{' '}
                        <code>{webhookSetup.providerTestReference}</code>
                      </p>
                    )}
                    {isWebhookSetupUnmodified && webhookSetup?.serverTestPassedAt && (
                      <p className="text-[10px] text-emerald-300">Teste de simulação concluído. Para liberar a entrega automática, use o teste real.</p>
                    )}
                    {webhookTestMessage && <p className="text-xs text-emerald-300">{webhookTestMessage}</p>}
                    {webhookTestError && <p className="text-xs text-red-300">{webhookTestError}</p>}
                  </div>
                )}
                {/* Configuração de Entrega pós-pagamento */}
                <div className="p-3.5 bg-black/60 rounded-xl border border-[#222] space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                    <PackageCheck className="w-4 h-4 text-[#00FF00]" />
                    <span>Entrega do Conteúdo Pós-Confirmação</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      { id: 'digital_file', label: 'Arquivo Digital (PDF)' },
                      { id: 'external_url', label: 'Link de Acesso (URL)' },
                      { id: 'instructions', label: 'Instruções em Texto' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDeliveryType(opt.id as DeliveryType)}
                        className={`text-xs py-2 px-3 rounded-xl font-bold transition-all ${
                          deliveryType === opt.id
                            ? 'bg-[#00FF00] text-black shadow-neon'
                            : 'bg-black border border-[#262626] text-gray-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {deliveryType === 'digital_file' && (
                    <div className="space-y-2 pt-1">
                      <label className="block text-xs font-semibold text-gray-300">
                        URL do Arquivo Protegido
                      </label>
                      <input
                        type="url"
                        value={deliveryFileUrl}
                        onChange={(e) => setDeliveryFileUrl(e.target.value)}
                        placeholder="https://.../meu-ebook-completo.pdf"
                        className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white font-mono focus:outline-none focus:border-[#00FF00]"
                      />
                      <p className="text-[10px] text-gray-500">
                        Esta URL é protegida e NUNCA é enviada ao comprador antes do pagamento ser confirmado.
                      </p>
                    </div>
                  )}

                  {deliveryType === 'external_url' && (
                    <div className="space-y-2 pt-1">
                      <label className="block text-xs font-semibold text-gray-300">
                        Link de Acesso / Área de Membros
                      </label>
                      <input
                        type="url"
                        value={deliveryExternalUrl}
                        onChange={(e) => setDeliveryExternalUrl(e.target.value)}
                        placeholder="https://membros.seusite.com/acesso"
                        className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white font-mono focus:outline-none focus:border-[#00FF00]"
                      />
                    </div>
                  )}

                  {deliveryType === 'instructions' && (
                    <div className="space-y-2 pt-1">
                      <label className="block text-xs font-semibold text-gray-300">
                        Instruções Entregues ao Comprador
                      </label>
                      <textarea
                        value={deliveryInstructions}
                        onChange={(e) => setDeliveryInstructions(e.target.value)}
                        rows={3}
                        placeholder="Ex: Seu pagamento foi confirmado! Verifique sua caixa de entrada no e-mail cadastrado ou entre em contato pelo nosso suporte..."
                        className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                {(checkoutError || publishError || draftError) && (
                  <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
                    {checkoutError || publishError || draftError}
                  </div>
                )}
                {activationSuccess && (
                  <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
                    Checkout salvo e atendimento publicado com sucesso.
                  </div>
                )}
                {/* Campo para escolher o slug do link público */}
                <div className="border border-[#262626] rounded-xl p-3 bg-black/30 mb-3">
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-xs font-semibold text-gray-300">
                      Identificador do link (slug)
                    </label>
                    <span className={`text-[10px] ${slugError ? 'text-red-400' : 'text-gray-500'}`}>
                      {slugError ? slugError : ''}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={selectedSlug || publicSlug}
                      disabled={Boolean(selectedSlug)}
                      onChange={(e) => {
                        const clean = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
                        setPublicSlug(clean);
                        setSlugError(null);
                      }}
                      placeholder="ex: receitas-natal"
                      className="w-full min-w-0 px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-gray-200 font-mono focus:outline-none focus:border-[#00FF00]"
                    />
                    <span className="text-[10px] text-gray-500 shrink-0">
                      x1ghost.com/c/
                    </span>
                  </div>
                  <p className="text-[10px] text-gray-500 mt-1">
                    {selectedSlug ? 'Agente selecionado: o link fica travado para não salvar em outro agente.' : 'Escolha um identificador único. Se já estiver em uso, tente outro nome.'}
                  </p>
                </div>

                {/* Link público do atendimento */}
                <div className="border border-[#262626] rounded-xl p-3 bg-black/30">
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-xs font-semibold text-gray-300">
                      Link público do atendimento (colo no anúncio)
                    </label>
                    <span className={`text-[10px] ${copiedLink ? 'text-[#00FF00]' : 'text-gray-500'}`}>
                      {copiedLink ? 'Copiado!' : ''}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={`https://x1ghost.com/c/${publicSlug}`}
                      className="w-full min-w-0 px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-gray-200 font-mono"
                    />
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      disabled={copiedLink}
                      className="shrink-0 rounded-xl border border-[#333] px-3 py-2 text-xs font-bold text-gray-200 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {copiedLink ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                  <p className="text-[10px] text-gray-500 mt-1">
                    Este é o link que o cliente acessa ao clicar no seu anúncio. Ele abre o chat com interface WhatsApp.
                  </p>
                </div>

                <div className="flex justify-center border-t border-[#1a1a1a] pt-4">
                  <button
                    type="button"
                    onClick={handleSaveCheckout}
                    disabled={isSavingAutonomous || isActivating}
                    className="flex min-h-12 w-full max-w-md items-center justify-center gap-2 rounded-xl bg-[#00FF00] px-5 py-2.5 text-center text-xs font-black uppercase tracking-wider text-black shadow-[0_0_15px_rgba(0,255,0,0.3)] transition-all hover:bg-[#1aff1a] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
                  >
                    {isSavingAutonomous ? (
                      <>
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                        <span>Salvando e publicando...</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4 shrink-0" />
                        <span>Salvar Checkout e Publicar</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

            <CheckoutSettings
              flow={flow}
              onUpdateFlow={onUpdateFlow}
              userId={userId}
              embedded
            />
          </div>
          )}

          {/* Botão fixo no rodapé - largura total */}
          {view === 'agent' && (<div className="lg:col-span-2">
            {(checkoutError || publishError || draftError) && (
              <div role="alert" className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
                {checkoutError || publishError || draftError}
              </div>
            )}
            {(activationSuccess || autonomousSaveSuccess) && (
              <div role="status" className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
                {activationSuccess
                  ? 'Agente ativado e atendimento publicado com sucesso.'
                  : 'Configuração salva com sucesso.'}
              </div>
            )}
            <div className="flex items-center justify-center gap-3 pt-3 pb-6 border-t border-[#1a1a1a]">
                <button
                  type="button"
                  onClick={() => handleSaveAutonomous(true)}
                  disabled={isActivating || isSavingAutonomous || conflicts.length > 0}
                  className="bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black px-5 py-2.5 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-[0_0_15px_rgba(0,255,0,0.3)] uppercase tracking-wider cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isActivating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Ativando e Publicando...</span>
                    </>
                  ) : activationSuccess ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Ativado e Publicado!</span>
                    </>
                  ) : (
                    <>
                      <Zap className="w-4 h-4 fill-current" />
                      <span>ATIVAR E PUBLICAR</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          </div>
        </div>
      </div>
    );
};

export default FlowBuilder;
