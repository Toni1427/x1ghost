import React, { useState, useRef, useEffect } from 'react';
import {
  FlowConfig,
  FlowNode,
  NodeType,
  SupportedLanguage,
  StructuredProductData,
  AgentActiveConfig,
  AdvanceRule,
  FallbackAudioPolicy,
  FunnelActiveConfig,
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
  validateFunnel,
  reorderNodes,
  duplicateNode,
  deleteNodeSafely,
  migrateLegacyFunnel,
  computeContentHash,
  resolveNextNodeId,
  FunnelValidationError,
  FunnelValidationWarning,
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

interface FlowBuilderProps {
  flow: FlowConfig;
  onUpdateFlow: (updated: FlowConfig) => void;
  activeLanguage: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  userId?: string;
}

export const FlowBuilder: React.FC<FlowBuilderProps> = ({
  flow,
  onUpdateFlow,
  activeLanguage,
  onLanguageChange,
  userId,
}) => {
  const currentMode = flow.mode || 'autonomous';

  // Executa migração idempotente de dados legados no carregamento inicial
  const initialMigration = useRef(migrateLegacyAgentData(flow)).current;

  const [autonomousPrompt, setAutonomousPrompt] = useState(
    flow.autonomous_prompt || initialMigration.updatedPrompt || ''
  );

  // Nome do Produto e Preço removidos — cliente informa tudo na caixa Persona (Imagem 1)

  const [checkoutLink, setCheckoutLink] = useState(
    flow.autonomous_checkout_link || initialMigration.updatedCheckoutLink || ''
  );

  // Estados de estruturação e ativação da IA (Etapa 2)
  const [structuredData, setStructuredData] = useState<StructuredProductData | null>(
    flow.agent_structured_data || null
  );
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
  const [publicSlug, setPublicSlug] = useState<string>(flow.public_slug || 'atendimento-oficial');
  const [publishedStatus, setPublishedStatus] = useState<'active' | 'paused' | 'unpublished'>(
    flow.published_status || 'active'
  );
  const [copiedLink, setCopiedLink] = useState(false);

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

  const handleCopyLink = () => {
    const fullUrl = `${window.location.origin}/c/${publicSlug}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const handleSlugChange = (raw: string) => {
    const clean = raw.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    setPublicSlug(clean);
    onUpdateFlow({
      ...flow,
      public_slug: clean,
    });
  };

  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isSavingAutonomous, setIsSavingAutonomous] = useState(false);
  const [autonomousSaveSuccess, setAutonomousSaveSuccess] = useState(false);
  const [isActivating, setIsActivating] = useState(false);
  const [activationSuccess, setActivationSuccess] = useState(false);

  // Estados de Pagamentos e Pix Manual (Etapa 5) — 3 modos de checkout
  type CheckoutMode = 'pix_manual' | 'external_link' | 'integrated';
  const [checkoutMode, setCheckoutMode] = useState<CheckoutMode>(flow.payment_config?.defaultMethod as CheckoutMode || 'pix_manual');
  const [enablePix, setEnablePix] = useState<boolean>(flow.payment_config?.pixManual?.enabled ?? true);
  const [pixKeyType, setPixKeyType] = useState<PixKeyType>(flow.payment_config?.pixManual?.keyType || 'email');
  const [pixKeyValue, setPixKeyValue] = useState<string>(flow.payment_config?.pixManual?.keyValue || '');
  const [pixReceiverName, setPixReceiverName] = useState<string>(flow.payment_config?.pixManual?.receiverName || '');
  const [pixBankName, setPixBankName] = useState<string>(flow.payment_config?.pixManual?.bankName || '');
  const [allowProofUpload, setAllowProofUpload] = useState<boolean>(flow.payment_config?.pixManual?.allowProofUpload ?? true);

  // Webhook + auto PDF delivery (API integração genérica)
  const [webhookUrl, setWebhookUrl] = useState<string>(flow.payment_config?.integratedProvider?.webhookUrl || '');
  const [autoPdfDelivery, setAutoPdfDelivery] = useState<boolean>(flow.payment_config?.integratedProvider?.autoPdfDelivery ?? false);

  // Estados de Entrega pós-pagamento
  const [deliveryType, setDeliveryType] = useState<DeliveryType>(flow.payment_config?.delivery?.type || 'digital_file');
  const [deliveryFileUrl, setDeliveryFileUrl] = useState<string>(flow.payment_config?.delivery?.digitalFile?.fileUrl || '');
  const [deliveryFileName, setDeliveryFileName] = useState<string>(flow.payment_config?.delivery?.digitalFile?.fileName || 'produto.pdf');
  const [deliveryExternalUrl, setDeliveryExternalUrl] = useState<string>(flow.payment_config?.delivery?.externalUrl?.url || '');
  const [deliveryInstructions, setDeliveryInstructions] = useState<string>(flow.payment_config?.delivery?.instructionsText || '');

  // Verificações em tempo real
  const nameCheck = checkProductNameConsistency('', autonomousPrompt);
  const paymentUrlCheck = validatePaymentLink(checkoutLink);
  const pixKeyCheck = enablePix && pixKeyValue ? validatePixKey(pixKeyType, pixKeyValue) : { isValid: true, disclaimer: PIX_DISCLAIMER };

  useEffect(() => {
    if (flow.autonomous_prompt) setAutonomousPrompt(flow.autonomous_prompt);
    if (flow.autonomous_checkout_link !== undefined) setCheckoutLink(flow.autonomous_checkout_link);
    if (flow.agent_structured_data) setStructuredData(flow.agent_structured_data);
    if (flow.agent_active_config) setActiveConfig(flow.agent_active_config);
    if (flow.agent_version) setAgentVersion(flow.agent_version);
  }, [
    flow.autonomous_prompt,
    flow.autonomous_checkout_link,
    flow.agent_structured_data,
    flow.agent_active_config,
    flow.agent_version,
  ]);

  const handleSwitchMode = async (newMode: 'autonomous' | 'funnel') => {
    const updatedFlow: FlowConfig = {
      ...flow,
      mode: newMode,
      autonomous_prompt: autonomousPrompt,
      autonomous_product_name: '',
      autonomous_product_price: '',
      autonomous_checkout_link: checkoutLink,
      agent_structured_data: structuredData || undefined,
      agent_active_config: activeConfig || undefined,
      agent_version: agentVersion,
    };
    onUpdateFlow(updatedFlow);

    if (userId) {
      try {
        await fetch('/api/agent/config', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': userId,
          },
          body: JSON.stringify({
            userId,
            mode: newMode,
            autonomous_prompt: autonomousPrompt,
            autonomous_product_name: '',
            autonomous_product_price: '',
            autonomous_checkout_link: checkoutLink,
            flow: updatedFlow,
            skip_extraction: true,
            structured_data: structuredData || undefined,
          }),
        });
      } catch (err) {
        console.warn('[FlowBuilder] Error syncing mode to backend:', err);
      }
    }
  };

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
      provider: 'generic',
      status: checkoutMode === 'integrated' && webhookUrl.trim() ? 'sandbox' : 'not_configured',
      webhookUrl: webhookUrl.trim(),
      autoPdfDelivery: autoPdfDelivery,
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
  });

  /** Preço efetivo: preço extraído pelo servidor (Nome do Produto e Preço removidos — cliente informa na Persona). */
  const resolveEffectivePrice = () =>
    structuredData?.pricing?.cash_price?.trim() || '';

  /**
   * Compõe o flow que será gravado/publicado, já com o estado local mais recente.
   * Evita publicar uma versão atrasada por causa de batching do React.
   */
  const composeFlowForPublish = (mode: 'autonomous' | 'funnel'): FlowConfig => {
    return {
      ...flow,
      mode,
      public_slug: publicSlug,
      autonomous_prompt: autonomousPrompt.trim(),
      autonomous_product_name: '',
      autonomous_product_price: '',
      autonomous_checkout_link: checkoutLink.trim(),
      agent_structured_data: structuredData || undefined,
      agent_active_config: activeConfig || undefined,
      agent_version: agentVersion,
      defaultFunnelLanguage:
        flow.defaultFunnelLanguage || (mode === 'funnel' ? activeLanguage : 'pt'),
      payment_config: buildCurrentPaymentConfig(),
    };
  };

  /** Salva a configuração no backend (Clerk metadata) sem chamar a IA extratora. */
  const saveToBackend = async (flowToSave: FlowConfig) => {
    if (!userId) {
      throw new Error('Faça login para salvar a configuração do atendimento.');
    }

    const res = await fetch('/api/agent/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': userId,
      },
      body: JSON.stringify({
        userId,
        mode: flowToSave.mode || 'autonomous',
        autonomous_prompt: flowToSave.autonomous_prompt || '',
        autonomous_product_name: '',
        autonomous_product_price: '',
        autonomous_checkout_link: flowToSave.autonomous_checkout_link || '',
        flow: flowToSave,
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
        'x-user-id': userId,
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
      throw new Error(data.error || 'Não foi possível publicar o atendimento.');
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

    if (activateNow && autonomousPrompt.trim().length < 20) {
      setCheckoutError(
        'Descreva o produto no briefing (mínimo de 20 caracteres) antes de ativar o atendimento.'
      );
      return;
    }

    if (activateNow) {
      setIsActivating(true);
    } else {
      setIsSavingAutonomous(true);
    }

    try {
      const flowToSave = composeFlowForPublish('autonomous');

      if (!userId) {
        throw new Error('Faça login para salvar a configuração do atendimento.');
      }

      const res = await fetch('/api/agent/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userId,
        },
        body: JSON.stringify({
          userId,
          mode: 'autonomous',
          autonomous_prompt: flowToSave.autonomous_prompt,
          autonomous_product_name: flowToSave.autonomous_product_name,
          autonomous_product_price: flowToSave.autonomous_product_price,
          autonomous_checkout_link: flowToSave.autonomous_checkout_link,
          flow: flowToSave,
          activate: activateNow,
          // Rascunho não precisa pagar o custo/latência da extração estruturada.
          skip_extraction: !activateNow,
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
        agent_structured_data:
          savedConfig.structured_data || flowToSave.agent_structured_data || undefined,
        agent_active_config: activateNow
          ? savedConfig.active_config ||
            flowToSave.agent_active_config || {
              version: savedConfig.version || (agentVersion || 1) + 1,
              activated_at: new Date().toISOString(),
              product_name: '',
              raw_text: autonomousPrompt.trim(),
              checkout_link: checkoutLink.trim(),
              structured_data: savedConfig.structured_data || structuredData || undefined,
              validation_status: savedConfig.validation_status || validationStatus,
            }
          : flowToSave.agent_active_config,
        agent_version: savedConfig.version || flowToSave.agent_version,
        published_status: activateNow ? 'active' : publishedStatus,
      };

      onUpdateFlow(updatedFlow);

      if (activateNow) {
        const published = await publishAttendance(updatedFlow, 'active');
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
      if (activateNow) {
        setPublishError(err.message || 'Erro ao ativar o atendimento.');
      } else {
        setDraftError(err.message || 'Erro ao salvar configurações autônomas');
      }
    } finally {
      setIsSavingAutonomous(false);
      setIsActivating(false);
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
        headers: { 'Content-Type': 'application/json' },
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
        headers: { 'Content-Type': 'application/json' },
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

  const handleSaveDraft = async () => {
    setDraftError(null);
    setPublishError(null);
    setIsSavingDraft(true);

    try {
      const flowToSave = composeFlowForPublish(
        currentMode === 'funnel' ? 'funnel' : 'autonomous'
      );
      await saveToBackend(flowToSave);
      onUpdateFlow(flowToSave);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
    } catch (err: any) {
      setDraftError(err.message || 'Não foi possível salvar o rascunho.');
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handlePublishFunnel = async () => {
    if (!userId) {
      setPublishError('Faça login para publicar o atendimento.');
      return;
    }

    const validation = validateFunnel(flow, activeLanguage);
    if (!validation.isValid) {
      setFunnelValidationErrors(validation.errors);
      setFunnelValidationWarnings(validation.warnings);
      return;
    }
    setFunnelValidationErrors([]);
    setFunnelValidationWarnings(validation.warnings);
    setPublishError(null);
    setIsPublishingFunnel(true);
    try {
      const flowToPublish = composeFlowForPublish('funnel');
      const nextVersion = (flow.funnel_version || 1) + 1;
      const funnelActiveConfig: FunnelActiveConfig = {
        version: nextVersion,
        activated_at: new Date().toISOString(),
        startNodeId: flow.startNodeId,
        nodes: flow.nodes,
        defaultLanguage: activeLanguage,
      };
      const updatedFlow: FlowConfig = {
        ...flowToPublish,
        funnel_version: nextVersion,
        funnel_active_config: funnelActiveConfig,
        funnel_validation_status: 'valid',
        published_status: 'active',
      };

      await saveToBackend(updatedFlow);
      const published = await publishAttendance(updatedFlow, 'active');

      onUpdateFlow(updatedFlow);
      setPublishedStatus('active');
      if (published.warnings?.length) {
        console.warn('[FlowBuilder] Avisos de publicação:', published.warnings);
      }
      setPublishSuccess(true);
      setTimeout(() => setPublishSuccess(false), 3000);
    } catch (err: any) {
      console.error('Publish error:', err);
      setPublishError(err.message || 'Erro ao publicar o atendimento.');
    } finally {
      setIsPublishingFunnel(false);
    }
  };

  /** Liga/desliga o link público sem perder a configuração. */
  const handleTogglePublishedStatus = async () => {
    setPublishError(null);
    setIsTogglingStatus(true);

    try {
      const nextStatus: 'active' | 'paused' =
        publishedStatus === 'active' ? 'paused' : 'active';
      const flowToSave = composeFlowForPublish(
        currentMode === 'funnel' ? 'funnel' : 'autonomous'
      );

      await saveToBackend({ ...flowToSave, published_status: nextStatus });
      await publishAttendance(flowToSave, nextStatus);

      setPublishedStatus(nextStatus);
      onUpdateFlow({ ...flowToSave, published_status: nextStatus });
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
          ...(userId ? { 'x-user-id': userId } : {}),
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
            headers: { 'Content-Type': 'application/json' },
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
    <div className="h-full flex flex-col bg-black text-slate-100 overflow-hidden">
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

      {/* Top Toggle / Mode Selector Bar */}
      <div className="bg-[#0a0a0a] border-b border-[#1f241f] px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3 shrink-0 select-none z-20">
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button
            onClick={() => handleSwitchMode('autonomous')}
            className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
              currentMode === 'autonomous'
                ? 'bg-[#00FF00] text-black shadow-[0_0_15px_rgba(0,255,0,0.45)] ring-2 ring-[#00FF00]/50'
                : 'bg-[#151515] text-gray-300 hover:text-white border border-[#262626] hover:border-[#383838]'
            }`}
          >
            <Bot className="w-4 h-4 shrink-0" />
            <span>🟢 Ativar Modo Vendas Autônomo por IA</span>
            <span
              className={`hidden sm:inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded font-black ${
                currentMode === 'autonomous' ? 'bg-black/20 text-black' : 'bg-[#222] text-[#00FF00]'
              }`}
            >
              Recomendado
            </span>
          </button>

          <button
            onClick={() => handleSwitchMode('funnel')}
            className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
              currentMode === 'funnel'
                ? 'bg-[#0084ff] text-white shadow-[0_0_15px_rgba(0,132,255,0.45)] ring-2 ring-[#0084ff]/50'
                : 'bg-[#151515] text-gray-300 hover:text-white border border-[#262626] hover:border-[#383838]'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span>🔵 Usar Funil Tradicional por Blocos</span>
          </button>
        </div>

        <div className="hidden lg:flex items-center gap-2 text-xs">
          {currentMode === 'autonomous' ? (
            <span className="flex items-center gap-1.5 text-[#00FF00] font-semibold bg-[#00FF00]/10 px-3 py-1 rounded-full border border-[#00FF00]/30 shadow-xs">
              <Sparkles className="w-3.5 h-3.5" /> IA Vendedora Autônoma Ativa
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-blue-400 font-semibold bg-blue-500/10 px-3 py-1 rounded-full border border-blue-500/30">
              <Sliders className="w-3.5 h-3.5" /> Funil Sequencial por Blocos Ativo
            </span>
          )}
        </div>
      </div>

      {/* Public Link Banner / Card (Etapa 4 - Link Público do Atendimento) */}
      <div className="bg-[#0b120c] border-b border-[#1b2b1d] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs select-none z-10">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="flex items-center gap-1.5 font-bold text-white bg-black/60 px-2.5 py-1 rounded-lg border border-[#2a392e]">
            <Globe className="w-3.5 h-3.5 text-[#00FF00]" />
            <span>Link do Atendimento:</span>
          </span>

          <div className="flex items-center gap-1 bg-black/80 px-2.5 py-1 rounded-lg border border-[#00FF00]/40 font-mono text-[#00FF00]">
            <span className="text-gray-400">/c/</span>
            <input
              type="text"
              value={publicSlug}
              onChange={(e) => handleSlugChange(e.target.value)}
              placeholder="seu-identificador"
              className="bg-transparent text-[#00FF00] font-mono focus:outline-none w-36 sm:w-48 text-xs font-semibold"
            />
          </div>

          <span
            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
              publishedStatus === 'active'
                ? 'bg-[#00FF00]/15 text-[#00FF00] border border-[#00FF00]/40'
                : 'bg-rose-500/15 text-rose-400 border border-rose-500/40'
            }`}
          >
            {publishedStatus === 'active' ? '● Publicado e Ativo' : '○ Desativado'}
          </span>

          {publishBackend && (
            <span className="text-[10px] text-gray-500 font-mono">
              persistência: {publishBackend}
            </span>
          )}
        </div>

          {publishError && (
          <div className="w-full flex items-center gap-2 bg-red-950/60 border border-red-500/50 text-red-200 px-3 py-2 rounded-lg text-[11px]">
            <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
            <span className="flex-1">{publishError}</span>
            <button
              type="button"
              onClick={() => setPublishError(null)}
              className="text-red-300 hover:text-white"
              aria-label="Fechar aviso de publicação"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Content: Mode Autonomous VS Mode Funnel */}
      {currentMode === 'autonomous' ? (
        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-6 md:p-8 bg-black">
          <div className="max-w-4xl mx-auto space-y-6">
            {/* Header Banner */}
            <div className="bg-gradient-to-r from-[#0d170d] via-[#091109] to-[#0d170d] border border-[#00FF00]/30 rounded-2xl p-5 sm:p-6 shadow-[0_0_25px_rgba(0,255,0,0.1)] relative overflow-hidden">
              <div className="absolute top-0 right-0 w-64 h-64 bg-[#00FF00]/5 rounded-full blur-3xl pointer-events-none"></div>
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#00FF00]/20 text-[#00FF00] border border-[#00FF00]/40">
                      Modo Autônomo Ativo
                    </span>
                    <span className="text-xs text-gray-400">Multi-Tenant Isolado por Clerk ID</span>
                  </div>
                  <h1 className="text-lg sm:text-xl font-black text-white tracking-wide flex items-center gap-2">
                    <span>Configuração da IA Vendedora Autônoma</span>
                    <Sparkles className="w-5 h-5 text-[#00FF00]" />
                  </h1>
                  <p className="text-xs sm:text-sm text-gray-300 max-w-2xl leading-relaxed">
                    A IA atende seus clientes no WhatsApp, tira dúvidas com base no contexto do produto sem travar em palavras-chave exatas, e fecha vendas inserindo o link de checkout seguro automaticamente.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSaveAutonomous(false)}
                    disabled={isSavingAutonomous || isActivating}
                    className="bg-[#181818] hover:bg-[#252525] text-gray-200 hover:text-white font-bold px-3.5 sm:px-4 py-2.5 rounded-xl text-xs sm:text-sm border border-[#333] transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isSavingAutonomous ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Salvando Rascunho...</span>
                      </>
                    ) : autonomousSaveSuccess ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-[#00FF00]" />
                        <span>Rascunho Salvo!</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        <span>Salvar Rascunho</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSaveAutonomous(true)}
                    disabled={isActivating || isSavingAutonomous || conflicts.length > 0}
                    className="bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black px-4 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm flex items-center gap-2 transition-all shadow-[0_0_20px_rgba(0,255,0,0.4)] uppercase tracking-wider cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {isActivating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Ativando...</span>
                      </>
                    ) : activationSuccess ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Ativado!</span>
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4 fill-current" />
                        <span>Ativar</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Validation Alert */}
              {checkoutError && (
                <div className="mt-4 p-3 bg-red-950/70 border border-red-500/50 rounded-xl text-red-200 text-xs sm:text-sm flex items-center gap-2.5 animate-pulse">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{checkoutError}</span>
                </div>
              )}

              {draftError && (
                <div className="mt-4 p-3 bg-red-950/70 border border-red-500/50 rounded-xl text-red-200 text-xs sm:text-sm flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{draftError}</span>
                </div>
              )}
            </div>

            {/* Field 1: Informações do produto e orientações de atendimento */}
            <div className="bg-[#0d0d0d] border border-[#1f1f1f] hover:border-[#2a2a2a] transition-colors rounded-2xl p-5 space-y-3.5">
              <div>
                <label className="text-sm font-bold text-white flex items-center gap-2">
                  <span>1. Informações do produto e orientações de atendimento</span>
                  <span className="text-red-400">*</span>
                </label>
                <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                  Conte o que você vende, para quem é indicado, os benefícios, o preço, as condições de pagamento, a entrega, as garantias e as orientações que a IA deve seguir.
                </p>
              </div>

              <textarea
                value={autonomousPrompt}
                onChange={(e) => setAutonomousPrompt(e.target.value)}
                rows={11}
                placeholder={`Descreva seu produto ou serviço e como deseja atender seus compradores.

Você pode informar:
• O que está sendo vendido.
• Para quem é indicado.
• Benefícios e diferenciais.
• Preço, parcelamento e condições.
• Como funciona a entrega.
• Garantias e política de cancelamento.
• Dúvidas frequentes.
• Tom de voz e orientações de atendimento.

Escreva com suas palavras. A IA usará essas informações como base para conversar com seus compradores.`}
                className="w-full px-4 py-3.5 bg-black border border-[#262626] focus:border-[#00FF00] rounded-xl text-sm text-gray-200 focus:outline-none transition-all leading-relaxed font-sans custom-scrollbar placeholder:text-gray-600"
              />

              <div className="flex items-center justify-between text-[11px] text-gray-500">
                <span className="flex items-center gap-1">
                  <Info className="w-3.5 h-3.5 text-[#00FF00]" /> A IA responderá dúvidas livremente com base estrita no que foi informado aqui.
                </span>
                <span>{autonomousPrompt.length} caracteres</span>
              </div>
            </div>

            {/* Field 2: Link de Pagamento */}
            <div className="bg-[#0d0d0d] border border-[#1f1f1f] rounded-2xl p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-bold text-white flex items-center gap-2">
                  <Link className="w-4 h-4 text-[#00FF00]" />
                  <span>2. Link de pagamento</span>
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

              {/* Field 2.1: 3 Modos de Checkout (Etapa 5) */}
              <div className="bg-[#0d0d0d] border border-[#1f1f1f] rounded-2xl p-5 space-y-4">
                <div className="border-b border-[#1c1c1c] pb-3 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <QrCode className="w-4 h-4 text-[#00FF00]" />
                      <span>3.1 Modo de Checkout</span>
                    </h3>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Escolha como o comprador paga: Pix manual com chave, link de checkout externo, ou integração via API com webhook e entrega automática de PDF.
                    </p>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#00FF00]/10 text-[#00FF00] border border-[#00FF00]/30">
                    Etapa 5
                  </span>
                </div>

                {/* 3 Modos de Checkout (mutuamente exclusivos) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('pix_manual')}
                    className={`text-xs py-3 px-3 rounded-xl font-bold transition-all flex flex-col items-center gap-1.5 ${
                      checkoutMode === 'pix_manual'
                        ? 'bg-[#00FF00] text-black shadow-neon'
                        : 'bg-black border border-[#262626] text-gray-400 hover:text-white'
                    }`}
                  >
                    <span>💵</span>
                    <span>PIX Manual</span>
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
                    <span>Link Checkout</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckoutMode('integrated')}
                    className={`text-xs py-3 px-3 rounded-xl font-bold transition-all flex flex-col items-center gap-1.5 ${
                      checkoutMode === 'integrated'
                        ? 'bg-[#00FF00] text-black shadow-neon'
                        : 'bg-black border border-[#262626] text-gray-400 hover:text-white'
                    }`}
                  >
                    <span>🔌</span>
                    <span>API Integrada</span>
                  </button>
                </div>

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
                      <span>Link configurado no campo "Link de pagamento" (Field 2).</span>
                    </div>
                  </div>
                )}

                {/* Modo: API Integrada (genérica) */}
                {checkoutMode === 'integrated' && (
                  <div className="space-y-3 bg-black/40 p-4 rounded-xl border border-[#222]">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-gray-300 mb-1">
                          Provedor de Pagamento
                        </label>
                        <select
                          className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                          defaultValue="generic"
                          onChange={() => {}}
                        >
                          <option value="generic">API Genérica (qualquer gateway)</option>
                          <option value="mercadopago">Mercado Pago</option>
                          <option value="asaas">Asaas</option>
                          <option value="stripe">Stripe</option>
                        </select>
                        <p className="text-[10px] text-gray-500 mt-1 italic">
                          Integração via webhook/postback. Funciona com qualquer gateway de pagamento.
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-300 mb-1">
                          URL do Webhook (Postback)
                        </label>
                        <input
                          type="url"
                          value={webhookUrl}
                          onChange={(e) => setWebhookUrl(e.target.value)}
                          placeholder="https://seusite.com/api/webhook"
                          className="w-full px-3 py-2 bg-black border border-[#262626] rounded-xl text-xs text-white font-mono focus:outline-none focus:border-[#00FF00]"
                        />
                        <p className="text-[10px] text-gray-500 mt-1">
                          Cole esta URL na seção de Webhooks/Postbacks do seu gateway para receber notificações em tempo real.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-[#1c1c1c]">
                      <span className="text-xs text-gray-300">Entrega automática de PDF na conversa ou e-mail após pagamento confirmado</span>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoPdfDelivery}
                          onChange={(e) => setAutoPdfDelivery(e.target.checked)}
                          className="sr-only peer"
                        />
                        <div className="w-8 h-4 bg-[#333] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-[#00FF00]"></div>
                      </label>
                    </div>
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
                        URL do Arquivo Seguro (Vercel Blob / Supabase)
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
            </div>

            {/* Field 4: Diagnóstico das Informações & Ativação Comercial */}
            <div className="bg-[#0d0d0d] border border-[#1f1f1f] rounded-2xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#1c1c1c] pb-3">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <FileCheck className="w-4 h-4 text-[#00FF00]" />
                    <span>4. Diagnóstico das Informações & Ativação Comercial</span>
                  </h3>
                  <p className="text-xs text-gray-400">
                    Resumo validado das informações que a IA usará para responder seus compradores.
                  </p>
                </div>

                <div>
                  {activeConfig ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#00FF00]/15 text-[#00FF00] border border-[#00FF00]/30 shadow-xs">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Versão Ativa (v{activeConfig.version})</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Rascunho não ativado</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Conflitos Críticos (se houver) */}
              {conflicts.length > 0 && (
                <div className="p-3.5 bg-red-950/50 border border-red-500/50 rounded-xl space-y-1.5 text-xs text-red-200">
                  <div className="font-bold flex items-center gap-2 text-red-400">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Conflitos Comerciais Detectados (Corrija antes de ativar):</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1">
                    {conflicts.map((conf, i) => (
                      <li key={i}>{conf}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Informações Ausentes / Alertas Preventivos */}
              {missingInfo.length > 0 && (
                <div className="p-3 bg-amber-950/20 border border-amber-500/30 rounded-xl space-y-1.5 text-xs text-amber-300">
                  <div className="font-bold flex items-center gap-1.5 text-amber-400">
                    <Info className="w-3.5 h-3.5" />
                    <span>Informações não mencionadas no texto (a IA declarará que não estão disponíveis):</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-gray-300">
                    {missingInfo.map((infoItem, i) => (
                      <li key={i}>{infoItem}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Resumo Estruturado */}
              {structuredData && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-1">
                  <div className="p-3 bg-black rounded-xl border border-[#222] space-y-1">
                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Preço Identificado</span>
                    <p className="text-xs font-semibold text-white">
                      {structuredData.pricing?.cash_price || structuredData.pricing?.offers?.[0] || 'Não informado'}
                    </p>
                  </div>
                  <div className="p-3 bg-black rounded-xl border border-[#222] space-y-1">
                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Garantia</span>
                    <p className="text-xs font-semibold text-white">
                      {structuredData.guarantee || 'Não informada'}
                    </p>
                  </div>
                  <div className="p-3 bg-black rounded-xl border border-[#222] space-y-1">
                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Entrega</span>
                    <p className="text-xs font-semibold text-white">
                      {structuredData.delivery || 'Não informada'}
                    </p>
                  </div>
                </div>
              )}

              {/* Ações de Ativação */}
              <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <p className="text-xs text-gray-400">
                  Apenas a configuração <strong>Ativa</strong> é utilizada pelo simulador e pelos compradores.
                </p>

                <button
                  type="button"
                  onClick={() => handleSaveAutonomous(true)}
                  disabled={isActivating || isSavingAutonomous || conflicts.length > 0}
                  className="bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black px-5 py-2.5 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-[0_0_15px_rgba(0,255,0,0.3)] uppercase tracking-wider cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isActivating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Validando & Ativando...</span>
                    </>
                  ) : activationSuccess ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Versão Ativada!</span>
                    </>
                  ) : (
                    <>
                      <Zap className="w-4 h-4 fill-current" />
                      <span>Ativar Configuração para Atendimento</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Bottom Save Bar */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 pb-6 border-t border-[#1a1a1a]">
              <div className="text-xs text-gray-400">
                {activeConfig ? (
                  <span>Configuração ativa: <strong>v{activeConfig.version}</strong></span>
                ) : (
                  <span>Nenhuma versão ativada ainda.</span>
                )}
              </div>

              <div className="flex items-center gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleSaveAutonomous(false)}
                  disabled={isSavingAutonomous || isActivating}
                  className="flex-1 sm:flex-initial bg-[#151515] hover:bg-[#222] text-gray-200 hover:text-white font-bold px-5 py-2.5 rounded-xl text-xs sm:text-sm border border-[#2a2a2a] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSavingAutonomous ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Salvando Rascunho...</span>
                    </>
                  ) : autonomousSaveSuccess ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#00FF00]" />
                      <span>Rascunho Salvo!</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>Salvar Rascunho</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleSaveAutonomous(true)}
                  disabled={isActivating || isSavingAutonomous || conflicts.length > 0}
                  className="flex-1 sm:flex-initial bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black px-5 py-2.5 rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-[0_0_15px_rgba(0,255,0,0.3)] uppercase tracking-wider cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isActivating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Ativando...</span>
                    </>
                  ) : activationSuccess ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Ativado!</span>
                    </>
                  ) : (
                    <>
                      <Zap className="w-4 h-4 fill-current" />
                      <span>Ativar</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
      ) : (
        /* Funnel Mode: Two Columns (Nodes List + Editor) */
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
          {/* Left Column: Nodes List */}
          <div className="w-full md:w-80 border-r border-[#1a1a1a] flex flex-col bg-[#080808]">
            <div className="p-3.5 border-b border-[#1a1a1a] flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-black tracking-wider text-[#00FF00] uppercase">
                  Etapas do Funil
                </h2>
                <span className="text-[10px] text-gray-400">X1 GHOST Builder</span>
              </div>

              {/* Action Buttons to Add Nodes */}
              <div className="flex gap-1.5 flex-wrap">
                <button
                  onClick={() => handleAddNode('text')}
                  title="Adicionar Mensagem de Texto"
                  className="px-2 py-1 bg-[#151515] hover:bg-[#202020] text-gray-200 hover:text-white rounded-md text-xs font-bold flex items-center gap-1 border border-[#2a2a2a] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[#00FF00]" /> Texto
                </button>
                <button
                  onClick={() => handleAddNode('audio')}
                  title="Adicionar Áudio Real do Vendedor"
                  className="px-2 py-1 bg-[#00FF00]/10 hover:bg-[#00FF00]/20 text-[#00FF00] rounded-md text-xs font-bold flex items-center gap-1 border border-[#00FF00]/40 transition-colors"
                >
                  <Mic className="w-3.5 h-3.5" /> Adicionar áudio
                </button>
                <button
                  onClick={() => handleAddNode('image')}
                  title="Adicionar Imagem"
                  className="px-2 py-1 bg-purple-500/10 hover:bg-purple-500/20 text-purple-400 rounded-md text-xs font-bold flex items-center gap-1 border border-purple-500/40 transition-colors"
                >
                  <Image className="w-3.5 h-3.5 text-purple-400" /> + Imagem
                </button>
                <button
                  onClick={() => handleAddNode('file')}
                  title="Adicionar Arquivo PDF"
                  className="px-2 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-md text-xs font-bold flex items-center gap-1 border border-red-500/40 transition-colors"
                >
                  <FileText className="w-3.5 h-3.5 text-red-500" /> + PDF
                </button>
                <button
                  onClick={() => handleAddNode('checkout')}
                  title="Adicionar Link de Pagamento"
                  className="px-2 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 rounded-md text-xs font-bold flex items-center gap-1 border border-amber-500/40 transition-colors"
                >
                  <ShoppingCart className="w-3.5 h-3.5 text-amber-400" /> + Checkout
                </button>
              </div>
            </div>

            {/* List of nodes with accessible reordering (Move Up / Down) */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 custom-scrollbar">
              {Object.values(flow.nodes).map((node, index, arr) => {
                const isSelected = node.id === selectedNodeId;
                const textPreview =
                  node.type === 'file'
                    ? `📄 ${node.fileData?.fileName || 'Arquivo PDF'}`
                    : node.type === 'checkout'
                    ? `💳 ${node.checkoutOffer?.checkoutUrl || 'Sem link configurado'}`
                    : node.type === 'audio'
                    ? `🎵 ${node.uploadedAudioName || node.textAlternative?.[activeLanguage] || 'Arquivo de Áudio'}`
                    : node.content?.[activeLanguage] || node.content?.pt || `[${node.type}]`;

                const isAudioMissing =
                  node.type === 'audio' &&
                  !node.mediaUrls?.[activeLanguage] &&
                  !node.uploadedAudioUrl &&
                  !node.url_audio_upload;

                return (
                  <div
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    className={`p-2.5 rounded-xl cursor-pointer border transition-all flex flex-col gap-2 select-none ${
                      isSelected
                        ? 'bg-[#111611] border-[#00FF00]/60 shadow-[0_0_15px_rgba(0,255,0,0.2)]'
                        : 'bg-[#0e0e0e] border-[#1c1c1c] hover:border-[#2e2e2e]'
                    } ${node.disabled ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 overflow-hidden">
                        <span className="text-gray-500 font-mono text-[10px] w-4 shrink-0">
                          {index + 1}
                        </span>
                        <span className="p-1.5 bg-black rounded-lg border border-[#222] shrink-0">
                          {getNodeIcon(node.type)}
                        </span>
                        <div className="overflow-hidden">
                          <span className="text-xs font-bold text-gray-200 uppercase tracking-wider block truncate">
                            {node.customName || (node.type === 'file' ? 'Arquivo PDF' : node.type)}
                          </span>
                          <p className="text-[10px] text-gray-400 truncate max-w-[140px]">
                            {textPreview}
                          </p>
                        </div>
                      </div>

                      {/* Controls on Node Card */}
                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* Move Up */}
                        <button
                          type="button"
                          onClick={() => handleMoveNode(index, index - 1)}
                          disabled={index === 0}
                          title="Mover para cima"
                          className="p-1 text-gray-400 hover:text-white disabled:opacity-20 hover:bg-[#1a1a1a] rounded transition-colors"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>

                        {/* Move Down */}
                        <button
                          type="button"
                          onClick={() => handleMoveNode(index, index + 1)}
                          disabled={index === arr.length - 1}
                          title="Mover para baixo"
                          className="p-1 text-gray-400 hover:text-white disabled:opacity-20 hover:bg-[#1a1a1a] rounded transition-colors"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>

                        {/* Duplicate */}
                        <button
                          type="button"
                          onClick={() => handleDuplicateNode(node.id)}
                          title="Duplicar etapa"
                          className="p-1 text-gray-400 hover:text-emerald-400 hover:bg-[#1a1a1a] rounded transition-colors"
                        >
                          <CopyPlus className="w-3.5 h-3.5" />
                        </button>

                        {/* Disable Toggle */}
                        <button
                          type="button"
                          onClick={() => handleToggleDisable(node.id)}
                          title={node.disabled ? 'Habilitar etapa' : 'Desabilitar etapa'}
                          className={`p-1 rounded transition-colors ${
                            node.disabled
                              ? 'text-amber-400 hover:bg-amber-950/40'
                              : 'text-gray-400 hover:text-white hover:bg-[#1a1a1a]'
                          }`}
                        >
                          {node.disabled ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>

                        {/* Delete */}
                        <button
                          type="button"
                          onClick={() => setNodeToDelete(node.id)}
                          title="Excluir etapa"
                          className="p-1 text-gray-400 hover:text-rose-400 hover:bg-rose-950/30 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Node status pills */}
                    <div className="flex items-center gap-1.5 flex-wrap text-[9px] pt-1 border-t border-[#1a1a1a]">
                      {node.disabled && (
                        <span className="bg-gray-800 text-gray-400 px-1.5 py-0.2 rounded font-semibold">
                          Desabilitada
                        </span>
                      )}
                      {node.advanceRule === 'wait_reply' ? (
                        <span className="bg-amber-500/10 text-amber-400 border border-amber-500/30 px-1.5 py-0.2 rounded font-semibold">
                          Aguarda Resposta
                        </span>
                      ) : node.advanceRule === 'end' ? (
                        <span className="bg-rose-500/10 text-rose-400 border border-rose-500/30 px-1.5 py-0.2 rounded font-semibold">
                          Encerrar
                        </span>
                      ) : (
                        <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.2 rounded font-semibold">
                          Avanço Auto
                        </span>
                      )}
                      {isAudioMissing && (
                        <span className="bg-amber-950/40 text-amber-300 border border-amber-800 px-1.5 py-0.2 rounded">
                          Fallback áudio
                        </span>
                      )}
                      {node.delayBeforeSeconds && (
                        <span className="text-gray-500 font-mono">
                          {node.delayBeforeSeconds}s delay
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Column: Node Details & Multi-Language Editor */}
          <div className="flex-1 flex flex-col bg-black overflow-y-auto custom-scrollbar p-4 md:p-6">
            {selectedNode ? (
              <div className="max-w-2xl w-full mx-auto space-y-5">
                {/* Header of Editor with Save & Publish Buttons */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-[#1a1a1a] pb-3.5 gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="p-2 bg-[#121212] border border-[#222] rounded-xl">
                      {getNodeIcon(selectedNode.type)}
                    </span>
                    <div>
                      <h3 className="font-bold text-base text-white capitalize flex items-center gap-2">
                        <span>
                          Editar Etapa:{' '}
                          <span
                            className={
                              selectedNode.type === 'file'
                                ? 'text-red-400'
                                : selectedNode.type === 'checkout'
                                ? 'text-amber-400'
                                : 'text-[#00FF00]'
                            }
                          >
                            {selectedNode.customName ||
                              (selectedNode.type === 'file'
                                ? 'Arquivo PDF (Entrega)'
                                : selectedNode.type === 'checkout'
                                ? 'Link de Pagamento'
                                : selectedNode.type)}
                          </span>
                        </span>
                        {flow.funnel_active_config?.version && (
                          <span className="text-[10px] bg-blue-500/10 text-blue-400 border border-blue-500/30 px-2 py-0.5 rounded-full font-mono">
                            v{flow.funnel_active_config.version}
                          </span>
                        )}
                      </h3>
                      <p className="text-xs text-gray-400 font-mono">
                        {selectedNode.customName ||
                          (selectedNode.type === 'file'
                            ? 'Arquivo PDF (Entrega)'
                            : selectedNode.type === 'checkout'
                            ? 'Link de Pagamento'
                            : selectedNode.type)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleSaveDraft}
                      disabled={isSavingDraft}
                      className="bg-[#181818] hover:bg-[#222] text-gray-200 hover:text-white border border-[#333] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50"
                    >
                      {isSavingDraft ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Salvando...</span>
                        </>
                      ) : saveSuccess ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#00FF00]" />
                          <span>Rascunho Salvo!</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          <span>Salvar Rascunho</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handlePublishFunnel}
                      disabled={isPublishingFunnel}
                      className="bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 transition-all shadow-[0_0_15px_rgba(0,255,0,0.3)] uppercase tracking-wider disabled:opacity-50"
                    >
                      {isPublishingFunnel ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Validando...</span>
                        </>
                      ) : publishSuccess ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Publicado!</span>
                        </>
                      ) : (
                        <>
                          <Zap className="w-3.5 h-3.5 fill-current" />
                          <span>Publicar Funil</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Erros reais de salvamento/publicação */}
                {(draftError || publishError) && (
                  <div className="p-3.5 bg-rose-950/40 border border-rose-800 rounded-xl flex items-start gap-2.5 text-xs text-rose-200">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span className="flex-1">{draftError || publishError}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftError(null);
                        setPublishError(null);
                      }}
                      className="text-rose-300 hover:text-white"
                      aria-label="Fechar aviso"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Validation Errors & Warnings Alert Box */}
                {funnelValidationErrors.length > 0 && (
                  <div className="p-4 bg-rose-950/40 border border-rose-800 rounded-xl space-y-2">
                    <div className="flex items-center gap-2 text-rose-300 font-bold text-xs uppercase tracking-wider">
                      <AlertCircle className="w-4 h-4 text-rose-400" />
                      <span>Erros que impedem a publicação do funil:</span>
                    </div>
                    <ul className="text-xs text-rose-200 list-disc list-inside space-y-1">
                      {funnelValidationErrors.map((err, i) => (
                        <li key={i}>{err.message}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {funnelValidationWarnings.length > 0 && (
                  <div className="p-3 bg-amber-950/30 border border-amber-800/60 rounded-xl space-y-1">
                    <div className="flex items-center gap-2 text-amber-300 font-semibold text-xs">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                      <span>Avisos de configuração do funil:</span>
                    </div>
                    <ul className="text-[11px] text-amber-200/90 list-disc list-inside space-y-0.5">
                      {funnelValidationWarnings.map((warn, i) => (
                        <li key={i}>{warn.message}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Language Indicator Bar (Separando Idioma do Painel vs Idioma do Funil) */}
                <div className="bg-[#0c0c0c] p-3.5 rounded-xl border border-[#1f241f] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-[#00FF00]" />
                      <span className="text-xs font-bold text-white">
                        Editando conteúdo em:{' '}
                        <strong className="text-[#00FF00]">
                          {activeLanguage === 'pt'
                            ? 'Português'
                            : activeLanguage === 'en'
                            ? 'English'
                            : 'Español'}
                        </strong>
                      </span>
                    </div>
                    {flow.translationMetadata?.[activeLanguage] && (
                      <p className="text-[10px] text-gray-400 font-mono">
                        Última tradução:{' '}
                        {new Date(
                          flow.translationMetadata[activeLanguage].updatedAt
                        ).toLocaleDateString()}
                        {flow.translationMetadata[activeLanguage].needsReview && (
                          <span className="text-amber-400 font-bold ml-1.5">
                            (Tradução possivelmente desatualizada)
                          </span>
                        )}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 bg-black p-1 rounded-lg border border-[#222]">
                      {(['pt', 'en', 'es'] as SupportedLanguage[]).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => onLanguageChange(lang)}
                          className={`px-3 py-1 rounded text-xs font-black transition-all uppercase ${
                            activeLanguage === lang
                              ? 'bg-[#00FF00] text-black shadow-neon'
                              : 'text-gray-400 hover:text-white'
                          }`}
                        >
                          {lang === 'pt' ? '🇧🇷 PT' : lang === 'en' ? '🇺🇸 EN' : '🇪🇸 ES'}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowTranslateModal(true)}
                      className="px-3 py-1.5 bg-[#181818] hover:bg-[#252525] border border-[#333] hover:border-[#00FF00]/50 text-gray-200 hover:text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                      <Languages className="w-3.5 h-3.5 text-[#00FF00]" />
                      <span>Traduzir do idioma base</span>
                    </button>
                  </div>
                </div>

                {/* Internal Node Custom Name (Opcional) */}
                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1">
                    Nome interno da etapa (opcional):
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Mensagem de Boas-Vindas, Áudio de Prova Social..."
                    value={selectedNode.customName || ''}
                    onChange={(e) =>
                      handleUpdateNode(selectedNode.id, { customName: e.target.value })
                    }
                    className="w-full px-3.5 py-2 bg-[#0c0c0c] border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                  />
                </div>

                {/* 1. PDF FILE NODE */}
                {selectedNode.type === 'file' && (
                  <div className="p-5 bg-[#100808] border border-red-500/40 rounded-2xl space-y-4 shadow-[0_0_25px_rgba(239,68,68,0.15)]">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileText className="w-5 h-5 text-red-500" />
                        <span className="text-sm font-black text-white uppercase tracking-wider">
                          Upload do Arquivo PDF (Vercel Blob)
                        </span>
                      </div>
                      <span className="text-[10px] bg-red-500/20 text-red-400 font-black px-2.5 py-0.5 rounded-full border border-red-500/30 uppercase tracking-wider">
                        Entrega de Arquivo
                      </span>
                    </div>

                    {uploadError && (
                      <div className="bg-red-950/40 border border-red-800 text-red-300 p-3 rounded-xl text-xs flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                        <span>{uploadError}</span>
                      </div>
                    )}

                    {selectedNode.fileData?.fileUrl ? (
                      <div className="bg-black border border-[#262626] rounded-xl p-4 flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3 overflow-hidden">
                            <div className="w-12 h-12 rounded-xl bg-red-500/15 border border-red-500/30 flex flex-col items-center justify-center shrink-0 text-red-500">
                              <FileText className="w-6 h-6 text-red-500" />
                              <span className="text-[9px] font-black uppercase tracking-tighter">PDF</span>
                            </div>
                            <div className="text-left overflow-hidden">
                              <h4 className="text-xs sm:text-sm font-bold text-white truncate max-w-[240px]">
                                {selectedNode.fileData.fileName || 'arquivo_entregavel.pdf'}
                              </h4>
                              <p className="text-[11px] text-gray-400 font-mono mt-0.5">
                                {selectedNode.fileData.fileSizeFormatted || 'PDF'} • Pronto para Envio
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={isUploadingPdf}
                            className="px-3 py-1.5 bg-[#181818] hover:bg-[#222] border border-[#333] text-gray-200 hover:text-white rounded-lg text-xs font-bold transition-all"
                          >
                            Substituir PDF
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDragOver(true);
                        }}
                        onDragLeave={() => setIsDragOver(false)}
                        onDrop={handleDrop}
                        onClick={() => fileInputRef.current?.click()}
                        className={`border-2 border-dashed rounded-2xl p-6 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-2.5 ${
                          isDragOver
                            ? 'border-red-500 bg-red-950/20 shadow-[0_0_20px_rgba(239,68,68,0.3)]'
                            : 'border-[#2a2a2a] hover:border-red-500/60 bg-black/50'
                        }`}
                      >
                        {isUploadingPdf ? (
                          <div className="py-4 space-y-2 flex flex-col items-center">
                            <Loader2 className="w-8 h-8 text-red-500 animate-spin" />
                            <p className="text-xs font-bold text-white">Fazendo upload para o Vercel Blob...</p>
                          </div>
                        ) : (
                          <>
                            <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center text-red-500 shadow-sm">
                              <UploadCloud className="w-6 h-6" />
                            </div>
                            <div>
                              <p className="text-xs sm:text-sm font-bold text-white">
                                Arraste seu PDF aqui ou <span className="text-red-400 underline">clique para selecionar</span>
                              </p>
                              <p className="text-[11px] text-gray-400 mt-1">
                                Restrito a arquivos .PDF até 15MB.
                              </p>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    <div className="text-[11px] text-gray-300 leading-relaxed bg-black/60 p-3 rounded-xl border border-[#1f1a1a]">
                      📌 <strong>Informação:</strong> Este arquivo será disponibilizado nesta etapa do atendimento.
                    </div>
                  </div>
                )}

                {/* 2. AUDIO STEP: SELLER REAL AUDIO FILE UPLOAD */}
                {selectedNode.type === 'audio' && (() => {
                  const activeAudioUrl =
                    selectedNode.mediaUrls?.[activeLanguage] ||
                    (activeLanguage === 'pt' ? selectedNode.uploadedAudioUrl || selectedNode.mediaUrl : '');

                  const langNames = { pt: 'Português', en: 'Inglês', es: 'Espanhol' };

                  return (
                    <div className="p-4 sm:p-5 bg-[#081208] border border-[#00FF00]/40 rounded-2xl space-y-4 shadow-[0_0_20px_rgba(0,255,0,0.15)]">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Volume2 className="w-5 h-5 text-[#00FF00]" />
                          <div>
                            <span className="text-sm font-black text-white uppercase tracking-wider block">
                              Arquivo de áudio
                            </span>
                            <span className="text-[11px] text-gray-400">
                              Áudio enviado pelo vendedor ({langNames[activeLanguage]})
                            </span>
                          </div>
                        </div>
                        <span className="text-[10px] bg-[#00FF00]/15 text-[#00FF00] font-black px-2.5 py-0.5 rounded-full border border-[#00FF00]/40 uppercase tracking-widest">
                          {activeAudioUrl ? 'Áudio Cadastrado' : 'Sem Arquivo'}
                        </span>
                      </div>

                      {audioUploadError && (
                        <div className="text-xs text-rose-400 bg-rose-950/40 p-2.5 rounded-lg border border-rose-800 flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{audioUploadError}</span>
                        </div>
                      )}

                      {activeAudioUrl ? (
                        <div className="bg-black/90 p-4 rounded-xl border border-[#222] space-y-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <Play className="w-3.5 h-3.5 text-[#00FF00]" />
                              <span className="text-xs font-bold text-gray-300">Áudio Cadastrado</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => audioFileInputRef.current?.click()}
                                disabled={isUploadingAudio}
                                className="px-3 py-1 bg-[#1a1a1a] hover:bg-[#252525] border border-[#333] text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1"
                              >
                                <UploadCloud className="w-3.5 h-3.5 text-[#00FF00]" />
                                Substituir arquivo
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const updatedMediaUrls = { ...(selectedNode.mediaUrls || {}) };
                                  delete updatedMediaUrls[activeLanguage];
                                  handleUpdateNode(selectedNode.id, {
                                    mediaUrls: updatedMediaUrls,
                                    uploadedAudioUrl: activeLanguage === 'pt' ? undefined : selectedNode.uploadedAudioUrl,
                                    mediaUrl: activeLanguage === 'pt' ? undefined : selectedNode.mediaUrl,
                                  });
                                }}
                                className="px-2.5 py-1 bg-rose-950/30 hover:bg-rose-900/50 border border-rose-800 text-rose-300 rounded-lg text-xs font-bold transition-all flex items-center gap-1"
                                title="Remover áudio deste idioma"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remover arquivo
                              </button>
                            </div>
                          </div>
                          <div className="text-[11px] text-gray-500 text-center mt-1">
                            O áudio será enviado aos compradores nesta etapa. Sem arquivo, o funil segue como texto.
                          </div>
                        </div>
                      ) : (
                        <div
                          onClick={() => audioFileInputRef.current?.click()}
                          className="border-2 border-dashed border-[#333] hover:border-[#00FF00]/60 p-5 rounded-xl text-center cursor-pointer transition-all bg-black/40"
                        >
                          {isUploadingAudio ? (
                            <div className="py-2 flex flex-col items-center gap-2">
                              <Loader2 className="w-6 h-6 text-[#00FF00] animate-spin" />
                              <span className="text-xs font-bold text-white">Enviando áudio para o Vercel Blob...</span>
                            </div>
                          ) : (
                            <>
                              <UploadCloud className="w-6 h-6 text-gray-400 mx-auto mb-1.5" />
                              <p className="text-xs font-bold text-white">
                                Enviar arquivo de áudio ({langNames[activeLanguage]})
                              </p>
                              <p className="text-[11px] text-gray-400 mt-0.5">
                                Clique para selecionar um arquivo MP3 ou WAV gravado por você (até 15MB)
                              </p>
                            </>
                          )}
                        </div>
                      )}

                      {/* Text Alternative / Legend */}
                      <div>
                        <label className="block text-xs font-bold text-gray-300 mb-1">
                          Legenda ou alternativa em texto ({activeLanguage.toUpperCase()}):
                        </label>
                        <textarea
                          rows={2}
                          value={selectedNode.textAlternative?.[activeLanguage] || selectedNode.content?.[activeLanguage] || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            handleUpdateNode(selectedNode.id, {
                              textAlternative: {
                                pt: '',
                                en: '',
                                es: '',
                                ...(selectedNode.textAlternative || {}),
                                [activeLanguage]: val,
                              },
                              content: {
                                pt: '',
                                en: '',
                                es: '',
                                ...(selectedNode.content || {}),
                                [activeLanguage]: val,
                              },
                            });
                          }}
                          placeholder="Digite aqui o texto que será exibido caso o áudio falhe ou como legenda do áudio..."
                          className="w-full px-3.5 py-2 bg-[#0c0c0c] border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                        />
                        <span className="text-[10px] text-gray-400 mt-1 block">
                          Será exibida se o arquivo de áudio não estiver disponível ou como legenda de acompanhamento no WhatsApp.
                        </span>
                      </div>

                      {/* Fallback Policy */}
                      <div>
                        <label className="block text-xs font-bold text-gray-300 mb-1">
                          Política para áudio ausente:
                        </label>
                        <select
                          value={selectedNode.fallbackPolicy || 'text_alternative'}
                          onChange={(e) =>
                            handleUpdateNode(selectedNode.id, {
                              fallbackPolicy: e.target.value as FallbackAudioPolicy,
                            })
                          }
                          className="w-full px-3 py-2 bg-[#0c0c0c] border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                        >
                          <option value="text_alternative">Usar alternativa em texto (Recomendado)</option>
                          <option value="skip">Pular etapa sem travar o funil</option>
                          <option value="base_language">Usar áudio do idioma base Português (se disponível)</option>
                        </select>
                      </div>
                    </div>
                  );
                })()}

                {/* 3. IMAGE NODE: SELLER REAL IMAGE FILE UPLOAD */}
                {selectedNode.type === 'image' && (
                  <div className="p-4 sm:p-5 bg-[#081208] border border-[#00FF00]/40 rounded-2xl space-y-4 shadow-[0_0_20px_rgba(0,255,0,0.15)]">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Image className="w-5 h-5 text-[#00FF00]" />
                        <div>
                          <span className="text-sm font-black text-white uppercase tracking-wider block">
                            Arquivo de Imagem
                          </span>
                          <span className="text-[11px] text-gray-400">
                            Imagem enviada pelo vendedor ({langNames[activeLanguage]})
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] bg-[#00FF00]/15 text-[#00FF00] font-black px-2.5 py-0.5 rounded-full border border-[#00FF00]/40 uppercase tracking-widest">
                        {selectedNode.mediaUrls?.[activeLanguage] || selectedNode.uploadedImageUrl ? 'Imagem Cadastrada' : 'Sem Arquivo'}
                      </span>
                    </div>

                    {imageUploadError && (
                      <div className="text-xs text-rose-400 bg-rose-950/40 p-2.5 rounded-lg border border-rose-800 flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{imageUploadError}</span>
                      </div>
                    )}

                    {/* Upload & Image Preview Section */}
                    {selectedNode.mediaUrls?.[activeLanguage] || selectedNode.uploadedImageUrl ? (
                      <div className="bg-black/90 p-4 rounded-xl border border-[#222] space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Image className="w-3.5 h-3.5 text-[#00FF00]" />
                            <span className="text-xs font-bold text-gray-300">Imagem Cadastrada</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => imageFileInputRef.current?.click()}
                              disabled={isUploadingImage}
                              className="px-3 py-1 bg-[#1a1a1a] hover:bg-[#252525] border border-[#333] text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1"
                            >
                              <UploadCloud className="w-3.5 h-3.5 text-[#00FF00]" />
                              Substituir arquivo
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const updatedMediaUrls = { ...(selectedNode.mediaUrls || {}) };
                                delete updatedMediaUrls[activeLanguage];
                                handleUpdateNode(selectedNode.id, {
                                  mediaUrls: updatedMediaUrls,
                                  uploadedImageUrl: activeLanguage === 'pt' ? undefined : selectedNode.uploadedImageUrl,
                                  mediaUrl: activeLanguage === 'pt' ? undefined : selectedNode.mediaUrl,
                                });
                              }}
                              className="px-2.5 py-1 bg-rose-950/30 hover:bg-rose-900/50 border border-rose-800 text-rose-300 rounded-lg text-xs font-bold transition-all flex items-center gap-1"
                              title="Remover imagem deste idioma"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Remover arquivo
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center justify-center">
                          <img
                            src={selectedNode.mediaUrls?.[activeLanguage] || selectedNode.uploadedImageUrl || ''}
                            alt="Prévia da imagem"
                            className="max-w-[200px] max-h-[200px] rounded-lg border border-[#222] object-cover"
                          />
                        </div>
                        <div className="text-[11px] text-gray-500 text-center mt-1">
                          A imagem será exibida aos compradores nesta etapa. Sem arquivo, a etapa segue como texto.
                        </div>
                      </div>
                    ) : (
                      <div
                        onClick={() => imageFileInputRef.current?.click()}
                        className="border-2 border-dashed border-[#333] hover:border-[#00FF00]/60 p-5 rounded-xl text-center cursor-pointer transition-all bg-black/40"
                      >
                        {isUploadingImage ? (
                          <div className="py-2 flex flex-col items-center gap-2">
                            <Loader2 className="w-6 h-6 text-[#00FF00] animate-spin" />
                            <span className="text-xs font-bold text-white">Enviando imagem para o Vercel Blob...</span>
                          </div>
                        ) : (
                          <>
                            <Image className="w-8 h-8 text-gray-400 mx-auto mb-1.5" />
                            <p className="text-xs font-bold text-white">
                              Enviar arquivo de imagem ({langNames[activeLanguage]})
                            </p>
                            <p className="text-[11px] text-gray-400 mt-0.5">
                              Clique para selecionar um arquivo JPG, PNG ou WEBP gravado por você (até 15MB)
                            </p>
                          </>
                        )}
                      </div>
                    )}

                    {/* Hidden file input for image upload */}
                    <input
                      ref={imageFileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          handleImageUpload(e.target.files[0]);
                        }
                      }}
                    />

                    {/* Text Caption */}
                    <div>
                      <label className="block text-xs font-bold text-gray-300 mb-1">
                        Legenda da Imagem ({activeLanguage.toUpperCase()}):
                      </label>
                      <textarea
                        rows={2}
                        value={selectedNode.content?.[activeLanguage] || ''}
                        onChange={(e) => handleUpdateContent(selectedNode.id, e.target.value)}
                        placeholder="Digite aqui a legenda da imagem..."
                        className="w-full px-3.5 py-2 bg-[#0c0c0c] border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                      />
                      <span className="text-[10px] text-gray-400 mt-1 block">
                        Será exibida abaixo da imagem no WhatsApp.
                      </span>
                    </div>
                  </div>
                )}

                {/* 4. TEXT MESSAGE / CAPTION (For Text, Image, File) */}
                {selectedNode.type !== 'audio' && (
                  <div>
                    <label className="block text-xs font-bold text-gray-300 mb-1">
                      {selectedNode.type === 'file'
                        ? `Legenda de Envio do PDF (${activeLanguage.toUpperCase()})`
                        : `Texto / Mensagem (${activeLanguage.toUpperCase()})`}
                    </label>
                    <textarea
                      rows={4}
                      value={selectedNode.content?.[activeLanguage] || ''}
                      onChange={(e) => handleUpdateContent(selectedNode.id, e.target.value)}
                      placeholder={
                        selectedNode.type === 'file'
                          ? 'Escreva a legenda que acompanha o arquivo PDF no WhatsApp...'
                          : 'Escreva a mensagem aqui... Use *texto* para negrito.'
                      }
                      className="w-full px-3.5 py-2.5 bg-[#0c0c0c] border border-[#222] rounded-xl text-sm text-white focus:outline-none focus:border-[#00FF00] transition-colors leading-relaxed font-sans"
                    />
                  </div>
                )}

                {/* 5. CHECKOUT NODE CONFIG */}
                {selectedNode.type === 'checkout' && selectedNode.checkoutOffer && (
                  <div className="p-4 bg-[#0e160e] border border-[#00FF00]/40 rounded-2xl space-y-3.5 shadow-[0_0_15px_rgba(0,255,0,0.1)]">
                    <div className="flex items-center gap-2 text-[#00FF00] font-black text-sm">
                      <ShoppingCart className="w-4 h-4" />
                      <span>Configurações de Checkout</span>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-300 mb-1">
                        Link de Checkout do Produto (qualquer gateway de pagamento)
                      </label>
                      <input
                        type="url"
                        placeholder="https://checkout.seuproduto.com"
                        value={selectedNode.checkoutOffer.checkoutUrl}
                        onChange={(e) =>
                          handleUpdateNode(selectedNode.id, {
                            checkoutOffer: {
                              ...selectedNode.checkoutOffer!,
                              checkoutUrl: e.target.value,
                            },
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-black border border-[#222] rounded-xl text-sm text-white focus:outline-none focus:border-[#00FF00] font-mono"
                      />
                      <span className="text-[11px] text-gray-400 mt-1 block">
                        Os parâmetros UTM e dados do cliente são injetados automaticamente pela plataforma X1 GHOST.
                      </span>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-300 mb-1">
                        Texto do Botão CTA ({activeLanguage.toUpperCase()})
                      </label>
                      <input
                        type="text"
                        value={selectedNode.checkoutOffer.buttonText[activeLanguage] || ''}
                        onChange={(e) =>
                          handleUpdateNode(selectedNode.id, {
                            checkoutOffer: {
                              ...selectedNode.checkoutOffer!,
                              buttonText: {
                                ...selectedNode.checkoutOffer!.buttonText,
                                [activeLanguage]: e.target.value,
                              },
                            },
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-black border border-[#222] rounded-xl text-sm text-white focus:outline-none focus:border-[#00FF00]"
                      />
                    </div>
                  </div>
                )}

                {/* Timing & Delays */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1a1a1a]">
                  <div>
                    <label className="block text-xs font-bold text-gray-300 mb-1">
                      Intervalo antes do envio (segundos)
                    </label>
                    <input
                      type="number"
                      min="0.5"
                      max="10"
                      step="0.5"
                      value={
                        selectedNode.delayBeforeSeconds !== undefined
                          ? selectedNode.delayBeforeSeconds
                          : selectedNode.delayBeforeMs
                          ? selectedNode.delayBeforeMs / 1000
                          : 1.5
                      }
                      onChange={(e) => {
                        const secs = Math.max(0.5, Math.min(10, Number(e.target.value) || 1.5));
                        handleUpdateNode(selectedNode.id, {
                          delayBeforeSeconds: secs,
                          delayBeforeMs: Math.round(secs * 1000),
                        });
                      }}
                      className="w-full px-3 py-2 bg-[#0c0c0c] border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                    />
                    <span className="text-[10px] text-gray-500 mt-0.5 block">
                      Tempo simulando digitação/gravação antes de enviar.
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-300 mb-1">
                      Intervalo até a próxima etapa (segundos)
                    </label>
                    <input
                      type="number"
                      min="0.5"
                      max="15"
                      step="0.5"
                      value={
                        selectedNode.delayAfterSeconds !== undefined
                          ? selectedNode.delayAfterSeconds
                          : selectedNode.delayAfterMs
                          ? selectedNode.delayAfterMs / 1000
                          : 1.2
                      }
                      onChange={(e) => {
                        const secs = Math.max(0.5, Math.min(15, Number(e.target.value) || 1.2));
                        handleUpdateNode(selectedNode.id, {
                          delayAfterSeconds: secs,
                          delayAfterMs: Math.round(secs * 1000),
                        });
                      }}
                      className="w-full px-3 py-2 bg-[#0c0c0c] border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                    />
                    <span className="text-[10px] text-gray-500 mt-0.5 block">
                      Pausa antes de avançar para a próxima mensagem.
                    </span>
                  </div>
                </div>

                {/* Advance Rule Selector */}
                <div>
                  <label className="block text-xs font-bold text-gray-300 mb-1">
                    Regra de Avanço:
                  </label>
                  <select
                    value={selectedNode.advanceRule || 'auto'}
                    onChange={(e) =>
                      handleUpdateNode(selectedNode.id, {
                        advanceRule: e.target.value as AdvanceRule,
                      })
                    }
                    className="w-full px-3 py-2.5 bg-[#0c0c0c] border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                  >
                    <option value="auto">Avanço automático (após intervalo configurado)</option>
                    <option value="wait_reply">Aguardar resposta do comprador (pausa até mensagem)</option>
                    <option value="end">Encerrar funil aqui (fim do atendimento)</option>
                  </select>
                </div>

                {/* Next Node Connector */}
                {selectedNode.advanceRule !== 'end' && (
                  <div>
                    <label className="block text-xs font-bold text-gray-300 mb-1">
                      Próxima Etapa do Funil
                    </label>
                    <select
                      value={selectedNode.nextNodeId || ''}
                      onChange={(e) =>
                        handleUpdateNode(selectedNode.id, {
                          nextNodeId: e.target.value || undefined,
                        })
                      }
                      className="w-full px-3.5 py-2.5 bg-[#0c0c0c] border border-[#222] rounded-xl text-sm text-white focus:outline-none focus:border-[#00FF00] transition-colors"
                    >
                      <option value="">Sequência padrão (próxima da lista visual)</option>
                      {Object.values(flow.nodes)
                        .filter((n) => n.id !== selectedNode.id)
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.id} [{n.type.toUpperCase()}]:{' '}
                            {(n.type === 'file'
                              ? n.fileData?.fileName
                              : n.content?.[activeLanguage] || n.content?.pt
                            )?.substring(0, 35) || 'Etapa'}...
                          </option>
                        ))}
                    </select>
                    {selectedNode.nextNodeId && (
                      <span className="text-[11px] text-blue-400 mt-1 block">
                        Próxima etapa definida: {selectedNode.nextNodeId}.
                      </span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-center h-full text-gray-500">
                Selecione uma etapa para editar.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Multi-Language Translation Modal */}
      {showTranslateModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#101010] border border-[#262626] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222] pb-3">
              <div className="flex items-center gap-2">
                <Languages className="w-5 h-5 text-[#00FF00]" />
                <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                  Traduzir do Idioma Base (Português)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowTranslateModal(false)}
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-300 leading-relaxed">
              O motor de inteligência artificial Gemini traduzirá automaticamente os textos e legendas das etapas de <strong>Português</strong> para o idioma selecionado.
            </p>

            <div className="text-[11px] text-gray-400 bg-black/60 p-3 rounded-xl border border-[#222] space-y-1">
              <p className="font-bold text-white">🔒 Proteção Comercial Garantida:</p>
              <p>• Links de pagamento e URLs NÃO são alterados.</p>
              <p>• Preços, moedas e números NÃO são modificados.</p>
              <p>• Nomes de produtos permanecem intactos.</p>
              <p>• O rascunho poderá ser revisado antes de salvar ou publicar.</p>
            </div>

            {translateError && (
              <div className="text-xs text-rose-400 bg-rose-950/40 p-2.5 rounded-lg border border-rose-800">
                {translateError}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-gray-300 mb-1">
                Selecione o Idioma de Destino:
              </label>
              <select
                value={targetTranslateLang}
                onChange={(e) => setTargetTranslateLang(e.target.value as SupportedLanguage)}
                className="w-full px-3 py-2 bg-black border border-[#333] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
              >
                <option value="en">🇺🇸 Inglês (English)</option>
                <option value="es">🇪🇸 Espanhol (Español)</option>
              </select>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#222]">
              <button
                type="button"
                onClick={() => setShowTranslateModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs text-gray-400 hover:text-white border border-[#2a2a2a] hover:bg-[#1a1a1a]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handleTranslateFunnel(targetTranslateLang)}
                disabled={isTranslating}
                className="px-4 py-2 bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black rounded-xl text-xs flex items-center gap-2 transition-all disabled:opacity-50"
              >
                {isTranslating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Traduzindo com IA...</span>
                  </>
                ) : (
                  <>
                    <Languages className="w-3.5 h-3.5" />
                    <span>Traduzir Agora</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {nodeToDelete && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#101010] border border-rose-900/60 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 text-rose-400 font-bold text-sm">
              <AlertTriangle className="w-5 h-5 text-rose-500" />
              <span>Confirmar Exclusão de Etapa</span>
            </div>
            <p className="text-xs text-gray-300 leading-relaxed">
              Tem certeza que deseja excluir esta etapa ({nodeToDelete})? As etapas anteriores que apontavam para ela serão reconectadas automaticamente para manter a integridade do fluxo.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#222]">
              <button
                type="button"
                onClick={() => setNodeToDelete(null)}
                className="px-3.5 py-2 rounded-xl text-xs text-gray-400 hover:text-white border border-[#2a2a2a]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteNode}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl text-xs transition-colors"
              >
                Sim, Excluir Etapa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FlowBuilder;
