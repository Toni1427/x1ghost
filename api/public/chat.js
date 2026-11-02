import { validateBackendPaymentUrl } from '../../server/src/extractorService.js';

// Warm lambda memory store for published attendances
const publishedCache = new Map();

/**
 * Register or update a published attendance in the memory cache
 */
export const registerPublishedAttendance = (slug, data) => {
  if (!slug) return;
  publishedCache.set(slug.toLowerCase().trim(), {
    ...data,
    publishedAt: new Date().toISOString(),
  });
};

export const getPublishedAttendance = (slug) => {
  if (!slug) return null;
  return publishedCache.get(slug.toLowerCase().trim()) || null;
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Accept');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawSlug = req.query.slug || req.query.id;
  if (!rawSlug || typeof rawSlug !== 'string') {
    return res.status(400).json({
      error: 'Identificador do atendimento (slug) é obrigatório.',
      status: 'invalid_request',
    });
  }

  const slug = rawSlug.toLowerCase().trim();

  try {
    // 1. Look in published memory cache
    let attendance = publishedCache.get(slug);

    // 2. Default initial/demo fallbacks for standard slugs
    if (!attendance && (slug === 'demo' || slug === 'atendimento-oficial' || slug === 'oficial' || slug === 'preview')) {
      attendance = {
        slug,
        status: 'active',
        mode: 'autonomous',
        attendant: {
          name: 'Atendimento Comercial',
          avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300&auto=format&fit=crop',
          verifiedBadge: true,
          isBusinessAccount: true,
          statusType: 'online',
          lastSeenTime: 'hoje às 14:32',
          description: 'Atendimento virtual comercial',
        },
        product_name: 'Método Conversão X1 Ghost',
        checkout_link: 'https://pay.kirvano.com',
        defaultLanguage: 'pt',
        greeting: {
          pt: 'Olá! Seja muito bem-vindo ao nosso atendimento oficial. Como posso te ajudar hoje?',
          en: 'Hello! Welcome to our official support. How can I help you today?',
          es: '¡Hola! Bienvenido a nuestra atención oficial. ¿Cómo puedo ayudarte hoy?',
        },
      };
    }

    // 3. Not Found check
    if (!attendance) {
      return res.status(404).json({
        success: false,
        status: 'not_found',
        error: 'Atendimento não encontrado. Verifique o link digitado.',
      });
    }

    // 4. Deactivated or Paused check
    if (attendance.status === 'deactivated' || attendance.status === 'paused') {
      return res.status(200).json({
        success: false,
        status: 'deactivated',
        error: 'Este atendimento está temporariamente desativado pelo responsável.',
      });
    }

    // 5. Unpublished check
    if (attendance.status === 'unpublished') {
      return res.status(200).json({
        success: false,
        status: 'unpublished',
        error: 'Este atendimento ainda não possui uma versão publicada ativa.',
      });
    }

    // 6. Return strictly sanitized public attendance payload
    // ZERO administrative prompts, ZERO Clerk user IDs or secrets, ZERO stack traces!
    const checkoutValidation = validateBackendPaymentUrl(attendance.checkout_link || '');
    const cleanCheckoutLink = checkoutValidation.isValid ? checkoutValidation.cleanUrl : '';

    const payload = {
      success: true,
      slug: attendance.slug || slug,
      status: 'active',
      mode: attendance.mode === 'funnel' ? 'funnel' : 'autonomous',
      attendant: {
        name: attendance.attendant?.name || 'Atendimento Comercial',
        avatarUrl: attendance.attendant?.avatarUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300&auto=format&fit=crop',
        verifiedBadge: attendance.attendant?.verifiedBadge ?? true,
        isBusinessAccount: attendance.attendant?.isBusinessAccount ?? true,
        statusType: attendance.attendant?.statusType || 'online',
        lastSeenTime: attendance.attendant?.lastSeenTime || 'hoje às 14:32',
        description: attendance.attendant?.description || 'Atendimento virtual comercial',
      },
      product_name: attendance.product_name || 'Meu Produto',
      checkout_link: cleanCheckoutLink,
      price_formatted: attendance.price_formatted || (attendance.price_cents ? `R$ ${(attendance.price_cents / 100).toFixed(2).replace('.', ',')}` : undefined),
      price_cents: attendance.price_cents || undefined,
      payment_config: attendance.payment_config ? {
        enabledMethods: attendance.payment_config.enabledMethods || ['external_link'],
        defaultMethod: attendance.payment_config.defaultMethod || 'external_link',
        externalLink: attendance.payment_config.externalLink,
        pixManual: attendance.payment_config.pixManual ? {
          enabled: !!attendance.payment_config.pixManual.enabled,
          keyType: attendance.payment_config.pixManual.keyType,
          keyValue: attendance.payment_config.pixManual.keyValue,
          receiverName: attendance.payment_config.pixManual.receiverName,
          bankName: attendance.payment_config.pixManual.bankName,
          instructions: attendance.payment_config.pixManual.instructions,
          allowProofUpload: !!attendance.payment_config.pixManual.allowProofUpload,
        } : undefined,
        integratedProvider: attendance.payment_config.integratedProvider ? {
          enabled: !!attendance.payment_config.integratedProvider.enabled,
          provider: attendance.payment_config.integratedProvider.provider || 'pending',
          status: attendance.payment_config.integratedProvider.status || 'not_configured',
        } : undefined,
        delivery: attendance.payment_config.delivery ? {
          type: attendance.payment_config.delivery.type || 'instructions',
          externalUrl: attendance.payment_config.delivery.externalUrl,
          instructionsText: attendance.payment_config.delivery.instructionsText,
          // Digital file URL is only exposed AFTER payment confirmation, NOT in public config!
        } : undefined,
      } : undefined,
      defaultLanguage: attendance.defaultLanguage || 'pt',
      greeting: attendance.greeting || {
        pt: 'Olá! Como posso te ajudar hoje?',
        en: 'Hello! How can I help you today?',
        es: '¡Hola! ¿Cómo puedo ayudarte hoy?',
      },
    };

    if (payload.mode === 'funnel' && attendance.funnel) {
      payload.funnel = {
        startNodeId: attendance.funnel.startNodeId || 'start',
        nodes: attendance.funnel.nodes || {},
      };
    }

    return res.status(200).json(payload);
  } catch (err) {
    console.error('[API /api/public/chat Error]:', err);
    return res.status(500).json({
      success: false,
      status: 'server_error',
      error: 'Ocorreu uma falha temporária ao carregar o atendimento. Tente novamente em instantes.',
    });
  }
}

