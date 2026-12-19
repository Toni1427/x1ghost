export type SupportedLanguage = 'pt' | 'en' | 'es';

export type NodeType = 'text' | 'audio' | 'image' | 'video' | 'question' | 'checkout' | 'delay' | 'file';

export interface LocalizedContent {
  pt: string;
  en: string;
  es: string;
}

export interface ChoiceOption {
  id: string;
  label: LocalizedContent;
  nextNodeId?: string;
  value?: string;
  triggerEvent?: string;
}

export type AdvanceRule = 'auto' | 'wait_reply' | 'end';

export type FallbackAudioPolicy = 'skip' | 'text_alternative' | 'base_language';

export interface FunnelTranslationMeta {
  sourceLang: string;
  autoTranslated: boolean;
  updatedAt: string;
  sourceHash?: string;
  needsReview?: boolean;
}

export interface FunnelActiveConfig {
  version: number;
  activated_at?: string;
  startNodeId: string;
  nodes: Record<string, FlowNode>;
  defaultLanguage?: SupportedLanguage;
}

export interface FlowNode {
  id: string;
  type: NodeType;
  customName?: string;
  content?: LocalizedContent;
  mediaUrl?: string; // Legacy fallback
  mediaUrls?: {
    pt?: string;
    en?: string;
    es?: string;
  };
  audioDurationSeconds?: number; // Legacy fallback
  audioDurations?: {
    pt?: number;
    en?: number;
    es?: number;
  };
  // Áudio real enviado pelo vendedor (sem síntese de voz IA)
  uploadedAudioUrl?: string;
  uploadedAudioName?: string;
  url_audio_upload?: string;
  audio_url?: string;

  // Imagem real enviada pelo vendedor (sem geração de imagem IA)
  uploadedImageUrl?: string;
  uploadedImageName?: string;

  textAlternative?: LocalizedContent; // Legenda ou alternativa em texto
  fallbackPolicy?: FallbackAudioPolicy; // Política para ausência de áudio

  // Regras de Avanço e Espera
  advanceRule?: AdvanceRule; // 'auto' | 'wait_reply' | 'end'
  delayBeforeSeconds?: number; // Intervalo antes do envio (segundos)
  delayBeforeMs?: number; // Compatibilidade em milissegundos
  delayAfterSeconds?: number; // Intervalo até próxima etapa (segundos)
  delayAfterMs?: number; // Intervalo em ms
  disabled?: boolean; // Etapa desabilitada

  // Próxima Etapa
  nextNodeId?: string | null;

  // Opções / Respostas
  options?: ChoiceOption[];
  requiresInput?: boolean;
  inputKey?: 'name' | 'email' | 'phone' | 'custom';

  // Checkout / Pagamento
  checkoutOffer?: {
    checkoutUrl: string;
    buttonText: LocalizedContent;
    openInModal?: boolean;
  };

  // Arquivo PDF
  fileData?: {
    fileName: string;
    fileSizeFormatted?: string;
    fileUrl: string;
    pageCount?: number;
    caption?: LocalizedContent;
  };

  // Campos legados preservados para compatibilidade
  voiceId?: string;
  voiceName?: string;
  voiceType?: 'kore' | 'masculina' | 'upload';
  tipo_voz?: 'kore' | 'masculina' | 'upload';
  audioSource?: 'none' | 'manual' | 'ai';
  audio_type?: 'manual' | 'ai' | 'none';
  languageCode?: string;
  speakingRate?: number;
  pitch?: number;
}

export type AttendantStatusType = 'online' | 'last_seen' | 'business' | 'blank';

export type AgentMode = 'funnel' | 'autonomous';

export interface StructuredProductData {
  product_name?: string;
  description?: string;
  target_audience?: string;
  benefits?: string[];
  /** Bônus inclusos na oferta (ex.: planner, guia, cartões). A IA só pode
      citar bônus que estejam cadastrados aqui ou em pricing.offers. */
  bonuses?: string[];
  differentials?: string[];
  pricing?: {
    cash_price?: string;
    installments?: string;
    currency?: string;
    offers?: string[];
  };
  payment_conditions?: string[];
  delivery?: string;
  guarantee?: string;
  refund_policy?: string;
  faqs?: Array<{ question: string; answer: string }>;
  tone_of_voice?: string;
  commercial_restrictions?: string[];
  missing_info?: string[];
  conflicts?: string[];
}

export interface AgentActiveConfig {
  version: number;
  activated_at?: string;
  product_name: string;
  raw_text: string;
  checkout_link: string;
  structured_data?: StructuredProductData;
  validation_status?: 'valid' | 'has_conflicts' | 'missing_critical';
}

export interface AgentMediaAsset {
  url: string;
  name: string;
  type: string;
  size: number;
  description?: string;
  sendWhen?: string;
}

export interface FlowConfig {
  id: string;
  name: string;
  mode?: AgentMode; // 'autonomous' (default) | 'funnel'
  autonomous_prompt?: string;
  autonomous_product_name?: string;
  autonomous_product_price?: string; // Mantido para compatibilidade e migração idempotente
  autonomous_checkout_link?: string;
  agent_media_library?: AgentMediaAsset[];
  agent_additional_instructions?: string;
  agent_structured_data?: StructuredProductData;
  agent_active_config?: AgentActiveConfig;
  agent_version?: number;
  agent_validation_status?: 'valid' | 'has_conflicts' | 'missing_critical';
  attendant: {
    name: string;
    avatarUrl: string;
    verifiedBadge?: boolean;
    isBusinessAccount?: boolean;
    statusType?: AttendantStatusType;
    lastSeenTime?: string;
    onlineStatusText?: LocalizedContent;
    description?: string; // Descrição curta opcional (ex: Atendimento virtual oficial)
  };
  startNodeId: string;
  nodes: Record<string, FlowNode>;
  funnel_version?: number;
  funnel_active_config?: FunnelActiveConfig;
  translationMetadata?: Partial<Record<SupportedLanguage, FunnelTranslationMeta>>;
  defaultFunnelLanguage?: SupportedLanguage;
  funnel_validation_status?: 'valid' | 'has_warnings' | 'has_errors';
  metaPixelId?: string;
  tiktokPixelId?: string;
  checkoutWebhookUrl?: string;
  public_slug?: string; // Slug público do atendimento (ex: /c/meu-produto)
  published_status?: 'active' | 'paused' | 'unpublished'; // Status do link público
  payment_config?: PaymentConfig; // Configuração unificada de pagamentos e entrega (Etapa 5)
}

export interface BuyerSessionMessage {
  id: string;
  clientMsgId?: string;
  sender: 'bot' | 'user';
  text?: string;
  audioUrl?: string;
  audioDuration?: number;
  timestamp: string;
  status?: 'sent' | 'delivered' | 'read';
  nodeType?: NodeType;
  mediaUrl?: string;
  fileData?: any;
  checkoutUrl?: string;
}

export interface PublicAttendancePayload {
  slug: string;
  status: 'active' | 'paused' | 'deactivated' | 'unpublished' | 'not_found' | 'server_error' | 'invalid_request';
  success?: boolean;
  error?: string;
  mode: AgentMode;
  attendant: {
    name: string;
    avatarUrl: string;
    verifiedBadge: boolean;
    isBusinessAccount: boolean;
    statusType: AttendantStatusType;
    lastSeenTime: string;
    description?: string;
  };
  product_name?: string;
  checkout_link?: string;
  price_formatted?: string;
  price_cents?: number;
  payment_config?: PaymentConfig;
  defaultLanguage: SupportedLanguage;
  greeting?: LocalizedContent;
  funnel?: {
    startNodeId: string;
    nodes: Record<string, FlowNode>;
  };
}

export interface TranscriptionResult {
  success: boolean;
  intelligible: boolean;
  transcription: string;
  detectedLanguage?: string;
  durationSeconds?: number;
  error?: string;
}

export interface UtmParams {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  src?: string;
  sck?: string;
  [key: string]: string | undefined;
}

export interface LeadSession {
  id: string;
  language: SupportedLanguage;
  name?: string;
  email?: string;
  phone?: string;
  utms: UtmParams;
  startedAt: string;
  completedAt?: string;
  status: 'active' | 'checkout_initiated' | 'paid' | 'abandoned';
}

// ==========================================
// ETAPA 5: MODELOS DE PAGAMENTO, PIX E ENTREGA
// ==========================================

export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'random';

export type PaymentMethodType = 'external_link' | 'pix_manual' | 'integrated';

export type DeliveryType =
  | 'digital_file'
  | 'external_url'
  | 'instructions'
  | 'checkout_handled'
  | 'manual_seller';

export interface PixManualConfig {
  enabled: boolean;
  keyType: PixKeyType;
  keyValue: string;
  receiverName: string;
  bankName?: string;
  instructions?: string;
  allowProofUpload: boolean;
  amountCents?: number; // Preço oficial em centavos (ex: 1990)
}

export interface ExternalLinkConfig {
  enabled: boolean;
  url: string;
  deliveryByCheckout: boolean; // Se o checkout externo entrega diretamente
}

export interface IntegratedProviderConfig {
  enabled: boolean;
  provider:
    | 'kiwify'
    | 'kirvano'
    | 'mercadopago'
    | 'stripe'
    | 'hotmart'
    | 'eduzz'
    | 'monetizze'
    | 'braip'
    | 'ticto'
    | 'herospark'
    | 'cakto'
    | 'generic'
    | 'pending';
  status: 'not_configured' | 'pending_credentials' | 'sandbox' | 'production' | 'error';
  environment?: 'sandbox' | 'production';
  webhookUrl?: string;
  webhookSecret?: string;
  webhookSecretEncrypted?: string;
  mercadoPagoAccessToken?: string;
  mercadoPagoAccessTokenEncrypted?: string;
  autoPdfDelivery?: boolean;
  providerTestReference?: string;
  serverTestPassedAt?: string;
  providerTestPassedAt?: string;
}

export interface DeliveryConfig {
  type: DeliveryType;
  digitalFile?: {
    fileName: string;
    fileUrl: string;
    fileSizeFormatted?: string;
    mimeType?: string;
  };
  externalUrl?: {
    url: string;
    buttonText?: string;
  };
  instructionsText?: string;
}

export interface PaymentConfig {
  enabledMethods: PaymentMethodType[];
  defaultMethod: PaymentMethodType;
  externalLink?: ExternalLinkConfig;
  pixManual?: PixManualConfig;
  integratedProvider?: IntegratedProviderConfig;
  delivery?: DeliveryConfig;
  /** Modo Confiança: entrega o PDF antes do Pix (só venda direta). Padrão desligado. */
  trustModeEnabled?: boolean;
}

export type FinancialStatus =
  | 'created'
  | 'pending'
  | 'processing'
  | 'confirmed'
  | 'failed'
  | 'expired'
  | 'cancelled'
  | 'refunded';

export type DeliveryStatus =
  | 'locked'
  | 'pending_delivery'
  | 'delivered'
  | 'delivery_failed'
  | 'revoked';

export interface DeliveryPayload {
  type: DeliveryType;
  fileUrl?: string;
  fileName?: string;
  externalUrl?: string;
  instructions?: string;
  unlockedAt: string;
}

export interface Order {
  id: string;
  publicId: string; // Ex: GHOST-8F3K2
  sellerId: string;
  slug: string;
  buyerSessionId: string;
  buyerEmail?: string; // E-mail do comprador para envio do produto (preenchido no cartão de pagamento ou capturado do gateway)
  productName: string;
  amountCents: number; // Centavos exatos para cálculos sem floating point errors
  amountFormatted: string; // Ex: "R$ 19,90"
  currency: 'BRL' | 'USD' | 'EUR';
  method: PaymentMethodType;
  financialStatus: FinancialStatus;
  deliveryStatus: DeliveryStatus;
  proofUrl?: string;
  proofUploadedAt?: string;
  confirmedAt?: string;
  confirmedBy?: string; // Ex: 'manual_seller:user_123' ou 'webhook:provider'
  auditJustification?: string;
  deliveryPayload?: DeliveryPayload | null;
  trustModeEnabled?: boolean;
  metadata?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentAttempt {
  id: string;
  orderId: string;
  method: PaymentMethodType;
  status: FinancialStatus;
  externalTransactionId?: string;
  createdAt: string;
}

export interface FinancialAuditLog {
  id: string;
  orderId: string;
  sellerId: string;
  action:
    | 'order_created'
    | 'proof_uploaded'
    | 'manual_confirmed'
    | 'webhook_confirmed'
    | 'delivery_released'
    | 'order_cancelled'
    | 'access_revoked';
  actor: string;
  details?: any;
  timestamp: string;
}

