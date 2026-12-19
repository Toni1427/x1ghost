import type {
  DeliveryType,
  PaymentConfig,
  PixKeyType,
} from '../types/index.ts';

/**
 * Reidratação do estado da aba "Checkout e Pagamentos".
 *
 * Bug de reload (08/12/2026): o `FlowBuilder` inicializava os `useState` de
 * checkout apenas no PRIMEIRO render, com o `defaultFlow` local. A config real
 * do servidor chega depois (async) e, como o componente não tinha um efeito que
 * reescrevesse esses estados, o painel ficava com os campos vazios depois de
 * recarregar a página.
 *
 * A solução é uma função PURA (testável sem React) que converte o
 * `flow.payment_config` salvo no servidor de volta para o estado da tela.
 */

export type CheckoutMode = 'pix_manual' | 'external_link' | 'integrated';

export type WebhookProvider =
  | 'generic'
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
  | 'cakto';

export interface CheckoutState {
  checkoutMode: CheckoutMode;
  enablePix: boolean;
  pixKeyType: PixKeyType;
  pixKeyValue: string;
  pixReceiverName: string;
  pixBankName: string;
  allowProofUpload: boolean;
  deliveryType: DeliveryType;
  deliveryFileUrl: string;
  deliveryFileName: string;
  deliveryExternalUrl: string;
  deliveryInstructions: string;
  webhookProvider: WebhookProvider;
  trustModeEnabled: boolean;
}

const CHECKOUT_MODES: CheckoutMode[] = ['pix_manual', 'external_link', 'integrated'];
const WEBHOOK_PROVIDERS: WebhookProvider[] = [
  'generic',
  'kiwify',
  'kirvano',
  'mercadopago',
  'stripe',
  'hotmart',
  'eduzz',
  'monetizze',
  'braip',
  'ticto',
  'herospark',
  'cakto',
];
const PIX_KEY_TYPES: PixKeyType[] = ['cpf', 'cnpj', 'email', 'phone', 'random'];
const DELIVERY_TYPES: DeliveryType[] = [
  'digital_file',
  'external_url',
  'instructions',
  'checkout_handled',
  'manual_seller',
];

export const DEFAULT_CHECKOUT_STATE: CheckoutState = {
  checkoutMode: 'integrated',
  enablePix: true,
  pixKeyType: 'email',
  pixKeyValue: '',
  pixReceiverName: '',
  pixBankName: '',
  allowProofUpload: true,
  deliveryType: 'digital_file',
  deliveryFileUrl: '',
  deliveryFileName: 'produto.pdf',
  deliveryExternalUrl: '',
  deliveryInstructions: '',
  webhookProvider: 'generic',
  trustModeEnabled: false,
};

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return fallback;
  return fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function isCheckoutMode(value: unknown): value is CheckoutMode {
  return typeof value === 'string' && (CHECKOUT_MODES as string[]).includes(value);
}

export function isWebhookProvider(value: unknown): value is WebhookProvider {
  return typeof value === 'string' && (WEBHOOK_PROVIDERS as string[]).includes(value);
}

export function isPixKeyType(value: unknown): value is PixKeyType {
  return typeof value === 'string' && (PIX_KEY_TYPES as string[]).includes(value);
}

export function isDeliveryType(value: unknown): value is DeliveryType {
  return typeof value === 'string' && (DELIVERY_TYPES as string[]).includes(value);
}

/**
 * Converte o `payment_config` salvo no servidor no estado editável da tela.
 *
 * Regra: quando o campo não existe no payload salvo, mantemos o DEFAULT
 * (nunca `undefined`), para que a tela nunca fique com valor "undefined"
 * quebrando os inputs.
 */
export function buildCheckoutState(paymentConfig?: PaymentConfig | null): CheckoutState {
  if (!paymentConfig || typeof paymentConfig !== 'object') {
    return { ...DEFAULT_CHECKOUT_STATE };
  }

  const pixManual = paymentConfig.pixManual;
  const integratedProvider = paymentConfig.integratedProvider;
  const delivery = paymentConfig.delivery;

  return {
    checkoutMode: isCheckoutMode(paymentConfig.defaultMethod)
      ? paymentConfig.defaultMethod
      : DEFAULT_CHECKOUT_STATE.checkoutMode,
    enablePix: asBoolean(pixManual?.enabled, DEFAULT_CHECKOUT_STATE.enablePix),
    pixKeyType: isPixKeyType(pixManual?.keyType)
      ? pixManual.keyType
      : DEFAULT_CHECKOUT_STATE.pixKeyType,
    pixKeyValue: asString(pixManual?.keyValue),
    pixReceiverName: asString(pixManual?.receiverName),
    pixBankName: asString(pixManual?.bankName),
    allowProofUpload: asBoolean(
      pixManual?.allowProofUpload,
      DEFAULT_CHECKOUT_STATE.allowProofUpload
    ),
    deliveryType: isDeliveryType(delivery?.type)
      ? delivery.type
      : DEFAULT_CHECKOUT_STATE.deliveryType,
    deliveryFileUrl: asString(delivery?.digitalFile?.fileUrl),
    deliveryFileName: asString(
      delivery?.digitalFile?.fileName,
      DEFAULT_CHECKOUT_STATE.deliveryFileName
    ),
    deliveryExternalUrl: asString(delivery?.externalUrl?.url),
    deliveryInstructions: asString(delivery?.instructionsText),
    webhookProvider: isWebhookProvider(integratedProvider?.provider)
      ? integratedProvider.provider
      : DEFAULT_CHECKOUT_STATE.webhookProvider,
    trustModeEnabled: paymentConfig.trustModeEnabled === true,
  };
}

/**
 * Assinatura estável do `payment_config` — usada para decidir se o estado da
 * tela precisa ser reidratado (evita reescrever campos enquanto o usuário
 * digita).
 */
export function checkoutStateSignature(state: CheckoutState): string {
  return [
    state.checkoutMode,
    state.enablePix,
    state.pixKeyType,
    state.pixKeyValue,
    state.pixReceiverName,
    state.pixBankName,
    state.allowProofUpload,
    state.deliveryType,
    state.deliveryFileUrl,
    state.deliveryFileName,
    state.deliveryExternalUrl,
    state.deliveryInstructions,
    state.webhookProvider,
    state.trustModeEnabled,
  ].join('|');
}
