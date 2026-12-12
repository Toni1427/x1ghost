import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { isTestRun, allowedDurableBackends } from './testIsolation.js';

/**
 * Camada de persistência e regras de planos por assinatura (public.subscriptions).
 *
 * Regras de negócio do X1 Ghost:
 *   - Sem plano ativo   -> o vendedor não pode criar nem ligar agentes;
 *                          agentes existentes ficam pausados (não atendem).
 *   - Plano Essencial   -> R$ 59,90/mês, no máximo 1 agente ativo.
 *   - Plano Profissional -> R$ 89,90/mês, no máximo 3 agentes ativos.
 *
 * Acesso: exclusivamente com SUPABASE_SERVICE_ROLE_KEY no servidor.
 * RLS está ligado na tabela; não há políticas para anon/authenticated.
 */

const TABLE = 'subscriptions';
const MEMORY = new Map();

const PLAN_LIMITS = {
  essencial: 1,
  profissional: 3,
};

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

function getSupabaseConfig() {
  const supabaseUrl = env('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const supabaseKey = env('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY');
  const allowed = allowedDurableBackends();
  return {
    supabaseUrl,
    supabaseKey,
    hasSupabase: allowed.supabase && Boolean(supabaseUrl && supabaseKey),
  };
}

function isProduction() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

let supabaseClient = null;
let supabaseClientKey = '';

function getSupabase() {
  // Cliente injetado via setSupabaseClient() tem prioridade (útil em testes),
  // mesmo quando allowedDurableBackends() nega backends duráveis no ambiente
  // de teste.
  if (supabaseClient) return supabaseClient;

  const cfg = getSupabaseConfig();
  if (!cfg.hasSupabase) return null;

  const cacheKey = `${cfg.supabaseUrl}::${cfg.supabaseKey}`;
  if (supabaseClient && supabaseClientKey === cacheKey) return supabaseClient;

  try {
    supabaseClient = createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    supabaseClientKey = cacheKey;
    return supabaseClient;
  } catch (err) {
    console.warn('[SubscriptionStore] Falha ao init Supabase:', err?.message);
    return null;
  }
}

/** Limites de agentes ativos por plano. */
export function getPlanLimits(plan) {
  return PLAN_LIMITS[plan] ?? 0;
}

/** Lista planos disponíveis com nomes legíveis e preços. */
export function listPlans() {
  return [
    {
      id: 'essencial',
      name: 'Essencial',
      priceCents: 5990,
      priceFormatted: 'R$ 59,90',
      interval: 'month',
      activeAgentsLimit: 1,
      description: 'Até 1 agente de vendas ativo.',
    },
    {
      id: 'profissional',
      name: 'Profissional',
      priceCents: 8990,
      priceFormatted: 'R$ 89,90',
      interval: 'month',
      activeAgentsLimit: 3,
      description: 'Até 3 agentes de vendas ativos.',
    },
  ];
}

/**
 * Retorna a assinatura do vendedor, se existir.
 * @returns {{ subscription: object|null, backend: string|null }}
 */
export async function getSubscription(sellerId) {
  if (!sellerId) return { subscription: null, backend: null };

  // Memória (apenas dev/testes sem backend durável)
  const cached = MEMORY.get(sellerId);
  if (cached) return { subscription: cached, backend: 'memory' };

  const supabase = getSupabase(); // prioriza cliente injetado (testes) ou inicializa real
  if (supabase) {
    const { data, error } = await supabase
      .from(TABLE)
      .select('*')
      .eq('seller_id', sellerId)
      .maybeSingle();
    if (!error && data) {
      return { subscription: data, backend: 'supabase' };
    }
    if (error) {
      // Nunca mascara falha de banco como "sem plano". Registra o erro e
      // propaga para que a API retorne 500 em vez de bloquear silenciosamente.
      console.error(`[SubscriptionStore] Supabase getSubscription falhou: ${error.message}`);
      throw error;
    }
  }

  return { subscription: null, backend: null };
}

/**
 * Verifica se o vendedor tem assinatura ativa e válida (não expirada).
 * @returns {{ active: boolean, plan: string|null, subscription: object|null, reason: string|null }}
 */
export async function hasActiveSubscription(sellerId) {
  const { subscription } = await getSubscription(sellerId);
  if (!subscription) {
    return { active: false, plan: null, subscription: null, reason: 'sem_plano' };
  }

  const now = new Date();
  const periodEnd = subscription.current_period_end
    ? new Date(subscription.current_period_end)
    : null;

  if (
    subscription.status === 'active' &&
    (!periodEnd || periodEnd >= now)
  ) {
    return { active: true, plan: subscription.plan, subscription, reason: null };
  }

  const reason =
    subscription.status === 'canceled' ? 'cancelado' :
    subscription.status === 'expired' || (periodEnd && periodEnd < now)
      ? 'vencido' :
    'inativo';
  return { active: false, plan: subscription.plan || null, subscription, reason };
}

/**
 * Salva (insere ou atualiza) a assinatura de um vendedor.
 * Usado pelo webhook de pagamento e pelo cadastro manual do dono.
 */
export async function saveSubscription(snapshot) {
  const sellerId = snapshot?.seller_id;
  if (!sellerId) {
    const err = new Error('seller_id é obrigatório.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const normalized = {
    ...snapshot,
    seller_id: sellerId,
    updated_at: now,
    created_at: snapshot.created_at || now,
  };

  const supabase = getSupabase(); // prioriza cliente injetado (testes) ou inicializa real

  if (supabase) {
    const { error } = await supabase
      .from(TABLE)
      .upsert(normalized, { onConflict: 'seller_id' });
    if (!error) {
      MEMORY.set(sellerId, normalized);
      return { ok: true, backend: 'supabase' };
    }
    console.error(`[SubscriptionStore] Supabase saveSubscription falhou: ${error.message}`);
    throw error;
  }

  if (isProduction()) {
    const err = new Error(
      'Assinatura não pôde ser salva: backend durável não configurado. Defina SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY na Vercel.'
    );
    err.statusCode = 503;
    throw err;
  }

  // Desenvolvimento/testes: memória.
  MEMORY.set(sellerId, normalized);
  return { ok: true, backend: 'memory' };
}

/**
 * Salva um link de assinatura pendente de vínculo (email da compra não casou
 * com nenhum seller_id cadastrado no Clerk).
 * @param {object} params
 * @param {string} params.email - Email do comprador na Kiwify
 * @param {string} params.productId - ID do produto/oferta da Kiwify
 * @param {string} params.plan - 'essencial' | 'profissional'
 * @param {string} params.eventType - tipo de evento da Kiwify
 * @param {string|null} params.sellerId - preenchido quando o vínculo é descoberto
 */
export async function savePendingLink({ email, productId, plan, eventType, sellerId = null }) {
  const TABLE = 'subscription_pending_links';
  const now = new Date().toISOString();

  const supabase = getSupabase(); // prioriza cliente injetado (testes) ou inicializa real
  if (supabase) {
    const { error } = await supabase
      .from(TABLE)
      .insert({
        email,
        product_id: productId,
        plan,
        event_type: eventType,
        status: 'pending',
        seller_id: sellerId,
        created_at: now,
        updated_at: now,
      });
    if (!error) return { ok: true, backend: 'supabase' };
    console.error(`[SubscriptionStore] savePendingLink falhou: ${error.message}`);
    throw error;
  }

  if (isProduction()) {
    const err = new Error(
      'Não foi possível salvar link pendente: backend durável não configurado. Defina SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY na Vercel.'
    );
    err.statusCode = 503;
    throw err;
  }

  // Desenvolvimento/testes: memória.
  return { ok: true, backend: 'memory' };
}

/**
 * Injeta um cliente Supabase falso (apenas para testes).
 */
export function setSupabaseClient(mock) {
  supabaseClient = mock;
  supabaseClientKey = 'test-mock';
}

/** Limpa a memória de assinaturas (apenas para testes). */
export function clearSubscriptionMemory() {
  MEMORY.clear();
}

/**
 * Conta agentes ativos de um vendedor (delegado ao caller, que conhece o backend de agentes).
 * Mantido como helper para leitura da assinatura em memória quando aplicável.
 */
export function memorySubscription(sellerId) {
  return MEMORY.get(sellerId) || null;
}
