import { GoogleGenerativeAI } from '@google/generative-ai';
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
import { authenticateSeller } from '../../server/src/clerkAuth.js';

const SUPPORTED_LANGUAGES = ['pt', 'en', 'es'];

/* ========================================================================
   CORS helper
   ======================================================================== */

function cors(res, methods = 'GET,POST,OPTIONS') {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-user-id, Authorization'
  );
}

/* ========================================================================
   Utilidades de publish
   ======================================================================== */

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
      typeof asset.type === 'string' &&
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
      'generic', 'kiwify', 'kirvano', 'mercadopago', 'stripe', 'hotmart',
      'eduzz', 'monetizze', 'braip', 'ticto', 'herospark', 'cakto',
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
      submittedMercadoPagoAccessToken && submittedMercadoPagoAccessToken !== previousMercadoPagoAccessToken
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
    const serverTestPassedAt = resetVerification ? undefined : previousIntegrated.serverTestPassedAt;
    const providerTestPassedAt = resetVerification ? undefined : previousIntegrated.providerTestPassedAt;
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

  config.trustModeEnabled =
    raw.trustModeEnabled === true &&
    config.defaultMethod === 'pix_manual' &&
    raw.delivery?.type === 'digital_file' &&
    Boolean(raw.delivery?.digitalFile?.fileUrl);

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

  // Bônus cadastrados na ficha do produto (estruturada ou ativa). A IA só pode
  // citar bônus que estejam aqui — nunca inventar.
  const structuredBenefits = Array.isArray(structuredData?.benefits) ? structuredData.benefits : [];
  const structuredBonuses = Array.isArray(structuredData?.bonuses) ? structuredData.bonuses : [];
  const agentActiveBenefits = Array.isArray(flow.agent_active_config?.structured_data?.benefits)
    ? flow.agent_active_config.structured_data.benefits
    : [];
  const agentActiveBonuses = Array.isArray(flow.agent_active_config?.structured_data?.bonuses)
    ? flow.agent_active_config.structured_data.bonuses
    : [];
  const allBenefits = [
    ...structuredBenefits,
    ...structuredBonuses,
    ...agentActiveBenefits,
    ...agentActiveBonuses,
  ];
  const benefits = [...new Set(allBenefits.filter(Boolean))];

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
    benefits: benefits.length > 0 ? benefits : undefined,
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

/* ========================================================================
   Utilidades de translate
   ======================================================================== */

function computeContentHash(text) {
  let hash = 0;
  for (let i = 0; i < (text || '').length; i++) {
    const char = text.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

/* ========================================================================
   Handlers
   ======================================================================== */

async function handleTranslate(req, res) {
  cors(res, 'GET,OPTIONS,PATCH,DELETE,POST,PUT');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  const claimedId = req.headers['x-user-id'] || req.body?.userId;
  const auth = await authenticateSeller(req, claimedId);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
  const userId = auth.userId;
  const rateLimitKey = userId ? `user:translate:${userId}` : `ip:translate:${clientIp}`;
  const rateStatus = checkRateLimit(rateLimitKey, 10, 60000);

  if (!rateStatus.allowed) {
    return res.status(429).json({
      error: 'Limite de traduções por minuto excedido. Aguarde 1 minuto.',
      retryAfter: rateStatus.resetInSeconds,
    });
  }

  if (userId) {
    const sub = await verifyUserSubscription(userId);
    if (!sub.active) {
      return res.status(403).json({
        error: 'Assinatura inativa ou cancelada. Acesso bloqueado.',
      });
    }
  }

  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GOOGLE_API_KEY is not configured in server environment' });
  }

  try {
    const { nodes = {}, sourceLang = 'pt', targetLang = 'en' } = req.body || {};

    const validLangs = ['pt', 'en', 'es'];
    if (!validLangs.includes(sourceLang) || !validLangs.includes(targetLang)) {
      return res.status(400).json({ error: 'Idiomas inválidos. Suportados: pt, en, es.' });
    }

    if (sourceLang === targetLang) {
      return res.status(400).json({ error: 'Idioma de origem e destino devem ser diferentes.' });
    }

    const itemsToTranslate = {};
    let fullSourceText = '';

    for (const [nodeId, node] of Object.entries(nodes)) {
      const contentText = node.content?.[sourceLang];
      const textAlt = node.textAlternative?.[sourceLang];
      const btnText = node.checkoutOffer?.buttonText?.[sourceLang];

      if (contentText && contentText.trim()) {
        itemsToTranslate[`${nodeId}__content`] = contentText.trim();
        fullSourceText += contentText.trim() + ' ';
      }
      if (textAlt && textAlt.trim()) {
        itemsToTranslate[`${nodeId}__textAlt`] = textAlt.trim();
        fullSourceText += textAlt.trim() + ' ';
      }
      if (btnText && btnText.trim()) {
        itemsToTranslate[`${nodeId}__btnText`] = btnText.trim();
        fullSourceText += btnText.trim() + ' ';
      }
    }

    if (Object.keys(itemsToTranslate).length === 0) {
      return res.status(200).json({
        success: true,
        translatedNodes: nodes,
        message: 'Nenhum texto para traduzir nas etapas cadastradas.',
        translationMeta: {
          sourceLang,
          autoTranslated: true,
          updatedAt: new Date().toISOString(),
          sourceHash: computeContentHash(''),
          needsReview: false,
        },
      });
    }

    const targetLangNames = {
      pt: 'Português',
      en: 'Inglês (English)',
      es: 'Espanhol (Español)',
    };
    const sourceLangNames = {
      pt: 'Português',
      en: 'Inglês (English)',
      es: 'Espanhol (Español)',
    };

    const prompt = `Você é um tradutor comercial profissional e neutro para o funil de vendas X1 GHOST.
Sua tarefa é traduzir mensagens de atendimento e legendas do idioma ${sourceLangNames[sourceLang]} para ${targetLangNames[targetLang]}.

DIRETRIZES OBRIGATÓRIAS:
1. Traduza de forma natural, mantendo a formatação WhatsApp (ex: *negrito*).
2. NUNCA altere ou traduza URLs, links de pagamento, parâmetros ou e-mails.
3. NUNCA altere nomes de produtos, nomes próprios ou marcas comerciais.
4. NUNCA altere valores numéricos, preços ou moedas.
5. NUNCA crie benefícios, garantias ou urgências adicionais.
6. Retorne EXCLUSIVAMENTE um objeto JSON válido onde as chaves são idênticas às de entrada e os valores são as traduções fiéis.

Dicionário de entrada:
${JSON.stringify(itemsToTranslate, null, 2)}`;

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelCandidates = ['gemini-2.5-flash', 'gemini-1.5-flash'];
    let translatedMap = null;
    let lastError = null;

    for (const modelName of modelCandidates) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2,
          },
        });
        const result = await model.generateContent(prompt);
        const text = result.response.text();
        translatedMap = JSON.parse(text);
        if (translatedMap && typeof translatedMap === 'object') break;
      } catch (err) {
        lastError = err;
        console.warn(`Translation model ${modelName} failed, trying next:`, err.message);
      }
    }

    if (!translatedMap) {
      throw lastError || new Error('Falha ao processar tradução com IA');
    }

    const translatedNodes = JSON.parse(JSON.stringify(nodes));

    for (const [nodeId, node] of Object.entries(translatedNodes)) {
      if (translatedMap[`${nodeId}__content`]) {
        if (!node.content) node.content = { pt: '', en: '', es: '' };
        node.content[targetLang] = translatedMap[`${nodeId}__content`];
      }
      if (translatedMap[`${nodeId}__textAlt`]) {
        if (!node.textAlternative) node.textAlternative = { pt: '', en: '', es: '' };
        node.textAlternative[targetLang] = translatedMap[`${nodeId}__textAlt`];
      }
      if (translatedMap[`${nodeId}__btnText`]) {
        if (node.checkoutOffer) {
          if (!node.checkoutOffer.buttonText) {
            node.checkoutOffer.buttonText = { pt: '', en: '', es: '' };
          }
          node.checkoutOffer.buttonText[targetLang] = translatedMap[`${nodeId}__btnText`];
        }
      }
    }

    const sourceHash = computeContentHash(fullSourceText);
    const translationMeta = {
      sourceLang,
      autoTranslated: true,
      updatedAt: new Date().toISOString(),
      sourceHash,
      needsReview: false,
    };

    return res.status(200).json({
      success: true,
      translatedNodes,
      translationMeta,
      message: `Funil traduzido com sucesso para ${targetLangNames[targetLang]}.`,
    });
  } catch (error) {
    console.error('[API /api/funnel/translate Error]:', error);
    return res.status(500).json({
      error: error.message || 'Erro interno ao traduzir funil.',
      hint: 'Você pode editar os textos manualmente caso a tradução automática esteja indisponível.',
    });
  }
}

async function handlePublish(req, res) {
  cors(res, 'GET,POST,OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  let userId = req.headers['x-user-id'] || req.query.userId || req.body?.userId;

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

  const auth = await authenticateSeller(req, userId);
  if (!auth.ok) {
    return res.status(auth.status).json({ success: false, error: auth.error });
  }
  userId = auth.userId;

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
    const statusCode = err?.statusCode || 503;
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

/* ========================================================================
   Dispatcher único (uma única Serverless Function para /api/funnel/*)
   ======================================================================== */

export default async function handler(req, res) {
  const action = req.query.action || '';

  if (action === 'translate') {
    return handleTranslate(req, res);
  }

  // 'publish' ou qualquer outro -> handler de publish (compatível com as rotas antigas)
  return handlePublish(req, res);
}

// Exportado para testes de integração.
export { buildSnapshot, normalizeSlug, computeContentHash };