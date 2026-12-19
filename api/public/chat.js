import { validateBackendPaymentUrl } from '../../server/src/extractorService.js';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { allowedDurableBackends } from '../../server/src/testIsolation.js';
import {
  loadPublication,
  registerInMemory,
  getFromMemory,
  normalizeSlug,
} from '../../server/src/publicationStore.js';
import { isSellerConfigReservedSlug } from '../../server/src/sellerConfigStore.js';
import { hasActiveSubscription } from '../../server/src/subscriptionStore.js';

/**
 * Registro em memória do atendimento publicado.
 * Mantido por compatibilidade com testes e com lambdas "quentes".
 * A persistência real fica em server/src/publicationStore.js (Supabase/Blob).
 */
export const registerPublishedAttendance = (slug, data) => {
  registerInMemory(slug, data);
};

/** Apenas memória (síncrono) — usado em testes e caminhos legados. */
export const getPublishedAttendance = (slug) => {
  return getFromMemory(slug);
};

/** Memória -> Supabase -> Vercel Blob. */
export const getPublishedAttendanceAsync = async (slug) => {
  const { publication } = await loadPublication(slug);
  return publication;
};

const DEMO_SLUGS = new Set(['demo', 'atendimento-oficial', 'oficial', 'preview']);

function envSupabase(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

function getSupabase() {
  // Em ambiente de teste nunca usa Supabase durÃ¡vel (impedi acessar o banco
  // de produÃ§Ã£o durante a suÃ­te de testes).
  if (!allowedDurableBackends().supabase) return null;

  const url = envSupabase('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const key = envSupabase('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY');
  if (!url || !key) return null;
  try {
    return createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}

function buildDemoAttendance(slug) {
  return {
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
    checkout_link: '',
    defaultLanguage: 'pt',
    raw_text: '',
    greeting: {
      pt: 'Olá! Seja muito bem-vindo ao nosso atendimento oficial. Como posso te ajudar hoje?',
      en: 'Hello! Welcome to our official support. How can I help you today?',
      es: '¡Hola! Bienvenido a nuestra atención oficial. ¿Cómo puedo ayudarte hoy?',
    },
  };
}

/** Remove qualquer dado interno/administrativo antes de enviar ao comprador. */
function sanitizePaymentConfig(paymentConfig) {
  if (!paymentConfig) return undefined;

  return {
    enabledMethods: Array.isArray(paymentConfig.enabledMethods)
      ? paymentConfig.enabledMethods
      : ['external_link'],
    defaultMethod: paymentConfig.defaultMethod || 'external_link',
    trustModeEnabled: paymentConfig.trustModeEnabled === true,
    externalLink: paymentConfig.externalLink || undefined,
    pixManual: paymentConfig.pixManual
      ? {
          enabled: !!paymentConfig.pixManual.enabled,
          keyType: paymentConfig.pixManual.keyType,
          keyValue: paymentConfig.pixManual.keyValue,
          receiverName: paymentConfig.pixManual.receiverName,
          bankName: paymentConfig.pixManual.bankName,
          instructions: paymentConfig.pixManual.instructions,
          allowProofUpload: !!paymentConfig.pixManual.allowProofUpload,
        }
      : undefined,
    integratedProvider: paymentConfig.integratedProvider
      ? {
          enabled: !!paymentConfig.integratedProvider.enabled,
          provider: paymentConfig.integratedProvider.provider || 'pending',
          status: paymentConfig.integratedProvider.status || 'not_configured',
        }
      : undefined,
    // O arquivo digital NUNCA é exposto na configuração pública.
    // Ele só é liberado após a confirmação do pagamento (api/payment.js).
    delivery: paymentConfig.delivery
      ? {
          type: paymentConfig.delivery.type || 'instructions',
          externalUrl: paymentConfig.delivery.externalUrl,
          instructionsText: paymentConfig.delivery.instructionsText,
        }
      : undefined,
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Accept');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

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

  const slug = normalizeSlug(rawSlug);

  // Slugs reservados guardam a CONFIG do vendedor e nunca são atendimentos públicos.
  if (isSellerConfigReservedSlug(slug)) {
    return res.status(404).json({
      success: false,
      status: 'not_found',
      error: 'Atendimento não encontrado. Verifique o link digitado.',
    });
  }

  try {
    // Sempre lê do backend durável: memória de lambda quente pode guardar
    // snapshot antigo (ex.: nome/foto da atendente antes da republicação).
    const loaded = await loadPublication(slug);
    let attendance = loaded.publication;
    let backend = loaded.backend;

    if (!attendance && DEMO_SLUGS.has(slug)) {
      attendance = buildDemoAttendance(slug);
      backend = 'demo';
    }

    if (!attendance) {
      return res.status(404).json({
        success: false,
        status: 'not_found',
        error: 'Atendimento não encontrado. Verifique o link digitado.',
      });
    }

    // Desligar o agente interrompe a conversa aberta: o servidor confere o
    // status do agente na tabela agents a cada carregamento do link público,
    // sem cache de conversa. Também confere se o vendedor tem assinatura ativa.
    // Em ambiente de desenvolvimento/teste sem backend durável, segue permissivo.
    //
    // Publicações LEGACY (criadas antes da tabela agents) que estão ativas
    // NUNCA são pausadas por esta correção: continuam ativas e ganham o
    // registro em agents na primeira leitura, contando no limite do plano.
    if (attendance.seller_id && attendance.slug) {
      const supabase = getSupabase();
      if (supabase) {
        const { data: agentesRows = [], error: agenteError } = await supabase
          .from('agents')
          .select('id, status')
          .eq('slug', attendance.slug)
          .eq('seller_id', attendance.seller_id);

        const agente = agentesRows[0];
        let agenteAtivo = Boolean(agente && agente.status === 'active');

        if (!agente && !agenteError) {
          // Nenhum registro em agents: recupera o status direto da publicação.
          // Publicação ativa continua ativa e vira registro em agents agora.
          const { data: publicacoes = [], error: pubError } = await supabase
            .from('public_attendances')
            .select('status')
            .eq('slug', attendance.slug)
            .eq('seller_id', attendance.seller_id);

          if (!pubError && publicacoes.some((p) => p.status === 'active')) {
            const now = new Date().toISOString();
            const { error: insertError } = await supabase.from('agents').insert({
              id: randomUUID(),
              seller_id: attendance.seller_id,
              slug: attendance.slug,
              product_name: attendance.product_name || 'Meu Produto',
              description: attendance.description || '',
              benefits: Array.isArray(attendance.benefits) ? attendance.benefits : [],
              initial_greeting: attendance.initial_greeting || 'Olá! Como posso te ajudar?',
              price_cents: Number(attendance.price_cents) || 0,
              checkout_link: attendance.checkout_link || '',
              sale_mode: attendance.checkout_link ? 'external' : 'direct',
              status: 'active',
              created_at: attendance.updated_at || now,
              updated_at: now,
            });
            if (insertError) {
              console.error(
                '[PublicChat] Falha ao migrar publicação para agents:',
                insertError?.message,
              );
              return res.status(200).json({
                success: false,
                status: 'deactivated',
                error: 'Este atendimento está temporariamente desativado pelo responsável.',
              });
            }
            agenteAtivo = true;
          }
        }

        if (agenteError || !agenteAtivo) {
          return res.status(200).json({
            success: false,
            status: 'deactivated',
            error: 'Este atendimento está temporariamente desativado pelo responsável.',
          });
        }

        // Assinatura inativa: também interrompe a conversa aberta.
        const { active: planoAtivo } = await hasActiveSubscription(attendance.seller_id);
        if (!planoAtivo) {
          return res.status(200).json({
            success: false,
            status: 'deactivated',
            error: 'Este atendimento está temporariamente desativado pelo responsável.',
          });
        }
      }
    }

    if (attendance.status === 'deactivated' || attendance.status === 'paused') {
      return res.status(200).json({
        success: false,
        status: 'deactivated',
        error: 'Este atendimento está temporariamente desativado pelo responsável.',
      });
    }

    if (attendance.status === 'unpublished') {
      return res.status(200).json({
        success: false,
        status: 'unpublished',
        error: 'Este atendimento ainda não possui uma versão publicada ativa.',
      });
    }

    // Link de checkout higienizado (nunca aceita javascript:, data:, etc.)
    const checkoutValidation = validateBackendPaymentUrl(attendance.checkout_link || '');
    let cleanCheckoutLink = checkoutValidation.isValid ? checkoutValidation.cleanUrl : '';

    const paymentConfig = sanitizePaymentConfig(attendance.payment_config);
    if (!cleanCheckoutLink && paymentConfig?.externalLink?.url) {
      const externalCheck = validateBackendPaymentUrl(paymentConfig.externalLink.url);
      cleanCheckoutLink = externalCheck.isValid ? externalCheck.cleanUrl : '';
    }

    const mode = attendance.mode === 'funnel' ? 'funnel' : 'autonomous';

    const payload = {
      success: true,
      slug: attendance.slug || slug,
      status: 'active',
      mode,
      backend,
      attendant: {
        name: attendance.attendant?.name || 'Atendimento Comercial',
        avatarUrl:
          attendance.attendant?.avatarUrl ||
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300&auto=format&fit=crop',
        verifiedBadge: attendance.attendant?.verifiedBadge ?? true,
        isBusinessAccount: attendance.attendant?.isBusinessAccount ?? true,
        statusType: attendance.attendant?.statusType || 'online',
        lastSeenTime: attendance.attendant?.lastSeenTime || 'hoje',
        description: attendance.attendant?.description || 'Atendimento virtual comercial',
      },
      product_name: attendance.product_name || 'Meu Produto',
      checkout_link: cleanCheckoutLink,
      price_formatted:
        attendance.price_formatted ||
        (attendance.price_cents
          ? `R$ ${(attendance.price_cents / 100).toFixed(2).replace('.', ',')}`
          : undefined),
      price_cents: attendance.price_cents || undefined,
      benefits: Array.isArray(attendance.benefits) ? attendance.benefits : undefined,
      payment_config: paymentConfig,
      defaultLanguage: attendance.defaultLanguage || 'pt',
      greeting: attendance.greeting || {
        pt: 'Olá! Como posso te ajudar hoje?',
        en: 'Hello! How can I help you today?',
        es: '¡Hola! ¿Cómo puedo ayudarte hoy?',
      },
      // Sinaliza ao frontend se o vendedor já configurou o briefing da IA.
      has_briefing: Boolean((attendance.raw_text || '').trim()),
    };

    if (mode === 'funnel') {
      const funnel = attendance.funnel || {
        startNodeId: attendance.startNodeId,
        nodes: attendance.nodes,
      };
      if (funnel?.startNodeId && funnel?.nodes) {
        payload.funnel = {
          startNodeId: funnel.startNodeId,
          nodes: funnel.nodes,
        };
      }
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
