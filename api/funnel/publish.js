import { checkRateLimit } from '../../server/src/rateLimiter.js';
import { verifyUserSubscription } from '../../server/src/clerkService.js';
import { validateBackendPaymentUrl } from '../../server/src/extractorService.js';
import { parsePriceToCents } from '../../server/src/paymentValidation.js';
import { randomBytes } from 'node:crypto';
import { decryptWebhookSecret, encryptWebhookSecret } from '../../server/src/paymentWebhookSecurity.js';
import {
  validateSlug,
  normalizeSlug,
  savePublication,
  loadPublication,
  getStorageConfig,
  getStorageStatus,
} from '../../server/src/publicationStore.js';
import { isSellerConfigReservedSlug } from '../../server/src/sellerConfigStore.js';

const SUPPORTED_LANGUAGES = ['pt', 'en', 'es'];

function cors(res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-user-id, Authorization'
  );
}

function cleanText(value, maxLength = 4000) {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').slice(0, maxLength).trim();
}

function localized(value) {
  if (!value || typeof value !== 'object') return undefined;
  const out = {};
  for (const lang of SUPPORTED_LANGUAGES) {
    const text = cleanText(value[lang], 4000);
    if (text) out[lang] = text;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isSafeMediaUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return false;
  if (value.startsWith('/uploads/')) return !value.includes('..') && !value.includes('\\');
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function buildMediaLibrary(raw) {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((asset) =>
      asset &&
      typeof asset === 'object' &&
      isSafeMediaUrl(asset.url) &&
      (typeof asset.type === 'string') &&
      (asset.type.startsWith('image/') || asset.type === 'application/pdf')
    )
    .map((asset) => ({
      url: asset.url,
      name: cleanText(asset.name, 255) || 'Arquivo do produto',
      type: asset.type.slice(0, 100),
      size: Number.isFinite(asset.size) && asset.size >= 0 ? asset.size : 0,
      description: cleanText(asset.description, 1000) || undefined,
      sendWhen: cleanText(asset.sendWhen, 1000) || undefined,
    }));
}

/**
 * Sanitiza a configuração de pagamento para armazenamento.
 * O arquivo digital de entrega é mantido no snapshot (uso server-side),
 * mas é removido em api/public/chat.js antes de chegar ao navegador.
 */
function buildPaymentConfig(raw, previous = undefined) {
  if (!raw || typeof raw !== 'object') return undefined;
  const config = {};

  if (Array.isArray(raw.enabledMethods)) {
    config.enabledMethods = raw.enabledMethods.filter((m) =>
      ['external_link', 'pix_manual', 'integrated'].includes(m)
    );
  }
  if (raw.defaultMethod) config.defaultMethod = raw.defaultMethod;

  if (raw.externalLink) {
    config.externalLink = {
      enabled: raw.externalLink.enabled !== false,
      url: cleanText(raw.externalLink.url, 2000),
      deliveryByCheckout: Boolean(raw.externalLink.deliveryByCheckout),
    };
  }

  if (raw.pixManual) {
    config.pixManual = {
      enabled: Boolean(raw.pixManual.enabled),
      keyType: raw.pixManual.keyType || 'email',
      keyValue: cleanText(raw.pixManual.keyValue, 200),
      receiverName: cleanText(raw.pixManual.receiverName, 200),
      bankName: cleanText(raw.pixManual.bankName, 200) || undefined,
      instructions: cleanText(raw.pixManual.instructions, 1000) || undefined,
      allowProofUpload: Boolean(raw.pixManual.allowProofUpload),
    };
  }

  if (raw.integratedProvider) {
    const previousIntegrated = previous?.integratedProvider || {};
    const supportedProviders = [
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
    const requestedProvider = raw.integratedProvider.provider || 'generic';
    const provider = requestedProvider === 'pending' ? 'generic' : requestedProvider;
    if (!supportedProviders.includes(provider)) {
      const error = new Error('Provedor de checkout inválido.');
      error.statusCode = 400;
      throw error;
    }
    const submittedSecret =
      typeof raw.integratedProvider.webhookSecret === 'string'
        ? raw.integratedProvider.webhookSecret.trim()
        : '';
    const submittedMercadoPagoAccessToken =
      typeof raw.integratedProvider.mercadoPagoAccessToken === 'string'
        ? raw.integratedProvider.mercadoPagoAccessToken.trim()
        : '';
    const previousSecret = previousIntegrated.webhookSecretEncrypted
      ? decryptWebhookSecret(previousIntegrated.webhookSecretEncrypted)
      : '';
    const previousMercadoPagoAccessToken = previousIntegrated.mercadoPagoAccessTokenEncrypted
      ? decryptWebhookSecret(previousIntegrated.mercadoPagoAccessTokenEncrypted)
      : '';
    const secretChanged = Boolean(submittedSecret && submittedSecret !== previousSecret);
    const mercadoPagoAccessTokenChanged = Boolean(
      submittedMercadoPagoAccessToken &&
        submittedMercadoPagoAccessToken !== previousMercadoPagoAccessToken
    );
    const providerChanged = Boolean(
      previousIntegrated.provider && previousIntegrated.provider !== provider
    );
    const resetVerification = secretChanged || mercadoPagoAccessTokenChanged || providerChanged;
    const encryptedSecret = submittedSecret
      ? encryptWebhookSecret(submittedSecret)
      : previousIntegrated.webhookSecretEncrypted || '';
    const encryptedMercadoPagoAccessToken =
      provider !== 'mercadopago'
        ? ''
        : submittedMercadoPagoAccessToken
          ? encryptWebhookSecret(submittedMercadoPagoAccessToken)
          : previousIntegrated.mercadoPagoAccessTokenEncrypted || '';
    const serverTestPassedAt = resetVerification
      ? undefined
      : previousIntegrated.serverTestPassedAt;
    const providerTestPassedAt = resetVerification
      ? undefined
      : previousIntegrated.providerTestPassedAt;
    const providerTestReference =
      resetVerification || !previousIntegrated.providerTestReference
        ? `x1test_${randomBytes(18).toString('hex')}`
        : previousIntegrated.providerTestReference;
    const requiredMercadoPagoToken =
      provider !== 'mercadopago' || Boolean(encryptedMercadoPagoAccessToken);
    const verified = Boolean(
      serverTestPassedAt && providerTestPassedAt && encryptedSecret && requiredMercadoPagoToken
    );

    config.integratedProvider = {
      enabled: Boolean(raw.integratedProvider.enabled),
      provider,
      webhookId: previousIntegrated.webhookId || randomBytes(18).toString('hex'),
      status: !encryptedSecret
        ? 'not_configured'
        : verified
          ? 'production'
          : 'pending_credentials',
      autoPdfDelivery: Boolean(raw.integratedProvider.autoPdfDelivery),
      webhookSecretEncrypted: encryptedSecret,
      mercadoPagoAccessTokenEncrypted: encryptedMercadoPagoAccessToken,
      providerTestReference,
      serverTestPassedAt,
      providerTestPassedAt,
    };
  }

  if (raw.delivery) {
    config.delivery = {
      type: raw.delivery.type || 'instructions',
      digitalFile: raw.delivery.digitalFile
        ? {
            fileName: cleanText(raw.delivery.digitalFile.fileName, 255),
            fileUrl: cleanText(raw.delivery.digitalFile.fileUrl, 2000),
          }
        : undefined,
      externalUrl: raw.delivery.externalUrl
        ? { url: cleanText(raw.delivery.externalUrl.url, 2000) }
        : undefined,
      instructionsText: cleanText(raw.delivery.instructionsText, 4000) || undefined,
    };
  }

  return Object.keys(config).length > 0 ? config : undefined;
}

function buildGreeting(flow) {
  const nodes = flow.nodes || {};
  const startNode = nodes[flow.startNodeId];
  if (startNode && startNode.type === 'text') {
    const greeting = localized(startNode.content);
    if (greeting) return greeting;
  }
  return {
    pt: 'Olá! Como posso te ajudar hoje?',
    en: 'Hello! How can I help you today?',
    es: '¡Hola! ¿Cómo puedo ayudarte hoy?',
  };
}

function buildFunnel(flow) {
  const nodes = flow.nodes && typeof flow.nodes === 'object' ? flow.nodes : {};
  if (!flow.startNodeId || !nodes[flow.startNodeId]) {
    return null;
  }
  return {
    startNodeId: flow.startNodeId,
    nodes,
  };
}

/**
 * Constrói o snapshot público a partir do flow do vendedor.
 * Aqui ficam os dados usados pela IA no servidor (raw_text/briefing) —
 * eles NÃO são enviados ao navegador do comprador.
 */
function buildSnapshot({ flow, userId, slug, status, previous }) {
  const mode = flow.mode === 'funnel' ? 'funnel' : 'autonomous';

  const checkoutCheck = validateBackendPaymentUrl(flow.autonomous_checkout_link || '');
  const checkoutLink = checkoutCheck.isValid ? checkoutCheck.cleanUrl : '';

  const prompt =
    cleanText(flow.agent_active_config?.raw_text, 12000) ||
    cleanText(flow.autonomous_prompt, 12000);

  const structuredData = flow.agent_structured_data || flow.agent_active_config?.structured_data || null;
  const structuredProductName = cleanText(structuredData?.product_name, 200);
  const activeProductName = cleanText(flow.agent_active_config?.product_name, 200);
  const flowProductName = cleanText(flow.autonomous_product_name, 200);
  const productName =
    (structuredProductName && structuredProductName !== 'Meu Produto' && structuredProductName) ||
    (activeProductName && activeProductName !== 'Meu Produto' && activeProductName) ||
    (flowProductName && flowProductName !== 'Meu Produto' && flowProductName) ||
    'Meu Produto';

  const defaultLanguage = SUPPORTED_LANGUAGES.includes(flow.defaultFunnelLanguage)
    ? flow.defaultFunnelLanguage
    : 'pt';

  const paymentConfig = buildPaymentConfig(flow.payment_config, previous?.payment_config);
  const priceText =
    cleanText(flow.autonomous_product_price, 60) ||
    cleanText(structuredData?.pricing?.cash_price, 60);
  let priceCents = 0;
  if (priceText) {
    try {
      priceCents = parsePriceToCents(priceText) || 0;
    } catch {
      priceCents = 0;
    }
  }

  return {
    slug,
    seller_id: userId,
    status,
    mode,
    attendant: {
      name: cleanText(flow.attendant?.name, 120) || 'Atendimento Comercial',
      avatarUrl: cleanText(flow.attendant?.avatarUrl, 2000),
      verifiedBadge: flow.attendant?.verifiedBadge !== false,
      isBusinessAccount: flow.attendant?.isBusinessAccount !== false,
      statusType: flow.attendant?.statusType || 'online',
      lastSeenTime: cleanText(flow.attendant?.lastSeenTime, 120) || 'hoje',
      description: cleanText(flow.attendant?.description, 300) || 'Atendimento virtual comercial',
    },
    product_name: productName,
    checkout_link: checkoutLink,
    price_formatted: priceText || undefined,
    price_cents: priceCents > 0 ? priceCents : undefined,
    payment_config: paymentConfig,
    agent_media_library: buildMediaLibrary(flow.agent_media_library),
    defaultLanguage,
    greeting: buildGreeting(flow),
    raw_text: prompt,
    structured_data: structuredData,
    funnel_version: Number(flow.funnel_version) || 1,
    funnel: mode === 'funnel' ? buildFunnel(flow) : undefined,
    publishedAt: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export default async function handler(req, res) {
  cors(res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const userId = req.headers['x-user-id'] || req.query.userId || req.body?.userId;

  // ---------------------------------------------------------------- GET
  if (req.method === 'GET') {
    if (req.query.diagnostics === '1' || req.query.diagnostics === 'true') {
      return res.status(200).json({
        success: true,
        storage: getStorageStatus(),
      });
    }

    const rawSlug = req.query.slug;
    if (!rawSlug) {
      return res.status(400).json({ success: false, error: 'Informe ?slug= para consultar um atendimento.' });
    }

    // Slugs reservados guardam a CONFIG do vendedor (fallback do store durável)
    // e nunca podem ser servidos como link público.
    if (isSellerConfigReservedSlug(rawSlug)) {
      return res.status(404).json({ success: false, error: 'Atendimento não encontrado.' });
    }

    try {
      const { publication, backend, warnings } = await loadPublication(rawSlug);
      if (!publication) {
        return res.status(404).json({ success: false, error: 'Atendimento não encontrado.', warnings });
      }
      return res.status(200).json({
        success: true,
        slug: publication.slug,
        status: publication.status || 'active',
        mode: publication.mode || 'autonomous',
        funnelVersion: publication.funnel_version || 1,
        updatedAt: publication.updated_at || publication.publishedAt,
        backend,
        warnings,
      });
    } catch (err) {
      console.error('[API /api/funnel/publish GET Error]:', err);
      return res.status(500).json({ success: false, error: 'Falha ao consultar o atendimento.' });
    }
  }

  // ---------------------------------------------------------------- POST
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rate = checkRateLimit(`publish:${userId || req.headers['x-forwarded-for'] || 'anon'}`, 30, 60000);
  if (!rate.allowed) {
    return res.status(429).json({
      error: 'Muitas publicações em sequência. Aguarde alguns segundos.',
      retryAfter: rate.resetInSeconds,
    });
  }

  if (!userId || typeof userId !== 'string') {
    return res.status(401).json({
      success: false,
      error: 'Faça login para publicar o atendimento.',
    });
  }

  const sub = await verifyUserSubscription(userId);
  if (!sub.active) {
    return res.status(403).json({
      success: false,
      error: 'Assinatura inativa ou cancelada. Publique novamente após regularizar.',
      subscriptionStatus: sub.status,
    });
  }

  try {
    const { flow, status = 'active' } = req.body || {};

    const slugCheck = validateSlug(req.body?.slug || flow?.public_slug);
    if (!slugCheck.valid) {
      return res.status(400).json({ success: false, error: slugCheck.error });
    }

    if (isSellerConfigReservedSlug(slugCheck.slug)) {
      return res.status(400).json({
        success: false,
        error: 'Esse endereço é reservado pelo sistema. Escolha outro link público.',
      });
    }

    if (!['active', 'paused', 'unpublished'].includes(status)) {
      return res.status(400).json({
        success: false,
        error: 'Status inválido. Use active, paused ou unpublished.',
      });
    }

    if (!flow || typeof flow !== 'object') {
      return res.status(400).json({ success: false, error: 'Configuração do atendimento ausente.' });
    }

    if (!flow.attendant || typeof flow.attendant !== 'object') {
      return res.status(400).json({ success: false, error: 'Dados do atendente ausentes.' });
    }

    const mode = flow.mode === 'funnel' ? 'funnel' : 'autonomous';

    if (mode === 'funnel') {
      if (!flow.startNodeId || !flow.nodes?.[flow.startNodeId]) {
        return res.status(400).json({
          success: false,
          error: 'O funil não possui uma etapa inicial válida. Publique após configurar a primeira etapa.',
        });
      }
    } else {
      const prompt =
        (flow.agent_active_config?.raw_text || flow.autonomous_prompt || '').trim();
      if (prompt.length < 20) {
        return res.status(400).json({
          success: false,
          error: 'Descreva o produto no briefing (mínimo de 20 caracteres) antes de ativar o atendimento.',
        });
      }
    }

    // Um slug só pode pertencer a um vendedor.
    const existing = await loadPublication(slugCheck.slug);
    if (existing.publication?.seller_id && existing.publication.seller_id !== userId) {
      return res.status(409).json({
        success: false,
        error: 'Este identificador de link já está em uso por outro vendedor. Escolha outro.',
      });
    }

    const snapshot = buildSnapshot({
      flow,
      userId,
      slug: slugCheck.slug,
      status,
      previous: existing.publication,
    });

    const saved = await savePublication(snapshot);

    return res.status(200).json({
      success: true,
      slug: slugCheck.slug,
      status,
      mode,
      url: `/c/${slugCheck.slug}`,
      backend: saved.backend,
      warnings: saved.warnings,
      storage: getStorageConfig().durable ? undefined : 'memory (apenas desenvolvimento)',
    });
  } catch (err) {
    console.error('[API /api/funnel/publish Error]:', err);
    const statusCode = err?.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      error:
        statusCode === 503
          ? err.message
          : err.message || 'Não foi possível publicar o atendimento.',
      storageErrors: err?.storageErrors || null,
    });
  }
}

// Exportado para testes de integração.
export { buildSnapshot, normalizeSlug };
