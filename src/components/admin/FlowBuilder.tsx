import React, { useState, useRef, useEffect } from 'react';
import {
  FlowConfig,
  FlowNode,
  NodeType,
  SupportedLanguage,
  StructuredProductData,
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
   * Compõe o flow que será gravado/publicado (Modo Autônomo 100%).
   * Evita publicar uma versão atrasada por causa de batching do React.
   */
  const composeFlowForPublish = (): FlowConfig => {
    return {
      ...flow,
      mode: 'autonomous',
      public_slug: publicSlug,
      autonomous_prompt: autonomousPrompt.trim(),
      autonomous_product_name: '',
      autonomous_product_price: '',
      autonomous_checkout_link: checkoutLink.trim(),
      agent_structured_data: structuredData || undefined,
      agent_active_config: activeConfig || undefined,
      agent_version: agentVersion,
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
      const flowToSave = composeFlowForPublish();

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

  // Media Library for IA deliverables
  const [mediaLibrary, setMediaLibrary] = useState<Array<{ url: string; name: string; type: string; size: number }>>([]);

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

  // Upload de arquivo para o Acervo de Mídias da IA (entregáveis ao comprador)
  const handleMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isImage = file.type.startsWith('image/');
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isAudio = file.type.startsWith('audio/');
    if (!isImage && !isPdf && !isAudio) {
      setUploadError('Apenas arquivos de imagem, PDF ou áudio são permitidos.');
      return;
    }

    setIsUploadingPdf(true);
    setUploadError(null);

    try {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onloadend = async () => {
        const base64 = (reader.result as string).split(',')[1];
        const response = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            base64,
            contentType: file.type,
            size: file.size,
          }),
        });

        const data = await response.json();
        if (!response.ok || !data.success || !data.url) {
          throw new Error(data.error || 'Falha ao fazer upload do arquivo.');
        }

        setMediaLibrary((prev) => [
          ...prev,
          { url: data.url, name: file.name, type: file.type, size: file.size },
        ]);
        setIsUploadingPdf(false);
      };
    } catch (err: any) {
      setIsUploadingPdf(false);
      setUploadError(err.message || 'Erro ao fazer upload do arquivo.');
    }
  };

  const removeMedia = (index: number) => {
    setMediaLibrary((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveDraft = async () => {
    setDraftError(null);
    setPublishError(null);
    setIsSavingDraft(true);

    try {
      const flowToSave = composeFlowForPublish();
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
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">

          {/* Coluna Esquerda: Informações do produto + Acervo de Mídias */}
          <div className="space-y-6 lg:col-span-1">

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

            {/* Acervo de Mídias / Upload de Arquivos para a IA */}
            <div className="bg-[#0d0d0d] border border-[#1f1f1f] rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <UploadCloud className="w-4 h-4 text-[#00FF00]" />
                <span>Acervo de Mídias / Upload de Arquivos para a IA</span>
              </div>
              <p className="text-xs text-gray-400">
                Faça upload de PDFs, imagens ou áudios que estarão disponíveis para entrega ao comprador após o pagamento.
              </p>
              <div className="border border-[#262626] rounded-xl p-3 bg-black/50">
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.aac"
                  onChange={handleMediaUpload}
                  className="block w-full text-sm text-gray-400
                    file:mr-4 file:py-2 file:px-4
                    file:rounded-full file:border-0
                    file:text-sm file:font-semibold
                    file:bg-[#00FF00] file:text-black
                    hover:file:bg-[#1aff1a]
                    cursor-pointer"
                />
                {mediaLibrary.length > 0 && (
                  <div className="mt-3 space-y-1">
                    {mediaLibrary.map((file, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 p-2 bg-[#0a0a0a] border border-[#1f1f1f] rounded-lg">
                        <span className="text-xs text-gray-300 truncate">{file.name}</span>
                        <span className="text-[10px] text-gray-500">{file.type}</span>
                        <a
                          href={file.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-[#00FF00] hover:underline"
                        >
                          Abrir
                        </a>
                        <button
                          onClick={() => removeMedia(i)}
                          className="text-rose-400 hover:text-rose-300 ml-2"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

          </div>

          {/* Coluna Direita: Pagamento, Checkout, Entrega */}
          <div className="space-y-6 lg:col-span-1">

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

              {/* Field 2.1: 3 Modos de Checkout */}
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

          </div>

          {/* Botão fixo no rodapé - largura total */}
          <div className="lg:col-span-2">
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
        </div>
      </div>
    );
};

export default FlowBuilder;
