import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { allowedDurableBackends } from './testIsolation.js';
import { withRetry } from './retry.js';

/**
 * Persistência da CONFIG DO VENDEDOR (painel do SaaS).
 *
 * Por que este módulo existe (bug de reload, 08/12/2026):
 * a config era guardada em `public_metadata.agentConfig` do Clerk, que aceita
 * no máximo **8.192 bytes** (medido: 8.047 bytes OK / 8.247 bytes -> HTTP 422).
 * O flow completo do lojista passou desse limite, o PATCH falhava, o erro era
 * engolido e a API respondia "salvou" — mas nada era gravado. Ao recarregar a
 * página, o painel vinha sem `payment_config` (aba Checkout vazia).
 *
 * Backends, em ordem:
 *   1. Supabase -> tabela `seller_configs` (SQL em docs/sql/seller_configs.sql)
 *   2. Supabase -> tabela `public_attendances` com slug reservado
 *      `seller-config-<userId>` (fallback para não depender do SQL rodado)
 *   3. Memória   -> desenvolvimento/testes
 *
 * A tabela `seller_configs` é preferida; o fallback é usado enquanto o SQL
 * não tiver sido executado (o código detecta o erro PGRST205 automaticamente).
 */

const SELLER_CONFIG_TABLE = 'seller_configs';
const ATTENDANCES_TABLE = 'public_attendances';
const SELLER_CONFIG_SLUG_PREFIX = 'seller-config-';

const MEMORY = new Map();

export const SELLER_CONFIG_STORAGE_NOT_CONFIGURED =
  'Nenhum armazenamento durável configurado para a configuração do vendedor. Adicione SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.';

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export function getSellerConfigStorageConfig() {
  const supabaseUrl = env('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const supabaseKey = env('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY');
  const allowed = allowedDurableBackends();

  return {
    supabaseUrl,
    supabaseKey,
    hasSupabase: allowed.supabase && Boolean(supabaseUrl && supabaseKey),
  };
}

export function getSellerConfigStorageStatus() {
  const cfg = getSellerConfigStorageConfig();
  return {
    durable: cfg.hasSupabase,
    backends: { supabase: cfg.hasSupabase, memory: true },
    table: SELLER_CONFIG_TABLE,
    fallbackTable: ATTENDANCES_TABLE,
    hint: cfg.hasSupabase
      ? undefined
      : 'Configure SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY para a config do vendedor sobreviver ao reload.',
  };
}

function isProduction() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

let supabaseClient = null;
let supabaseClientKey = '';
let sellerConfigTableMissing = false;

function getSupabase() {
  const cfg = getSellerConfigStorageConfig();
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
    console.warn('[SellerConfigStore] Failed to init Supabase client:', err?.message);
    return null;
  }
}

/** Slug reservado usado no fallback (tabela `public_attendances`). */
export function sellerConfigFallbackSlug(userId) {
  const clean = String(userId || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 48);
  return clean ? `${SELLER_CONFIG_SLUG_PREFIX}${clean}` : '';
}

/** O slug reservado nunca pode ser usado como link público. */
export function isSellerConfigReservedSlug(slug) {
  return String(slug || '')
    .toLowerCase()
    .startsWith(SELLER_CONFIG_SLUG_PREFIX);
}

function isMissingTableError(error) {
  const message = String(error?.message || '');
  return error?.code === 'PGRST205' || /does not exist|Could not find the table/i.test(message);
}

async function saveToSellerConfigsTable(userId, payload) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const row = {
    user_id: userId,
    payload,
    updated_at: new Date().toISOString(),
  };

  const { error } = await withRetry(
    () => supabase.from(SELLER_CONFIG_TABLE).upsert(row, { onConflict: 'user_id' }),
    { label: 'sellerConfigStore.save.seller_configs' }
  );

  if (error) {
    if (isMissingTableError(error)) {
      sellerConfigTableMissing = true;
      return { ok: false, missingTable: true, reason: `Supabase: ${error.message}` };
    }
    return { ok: false, reason: `Supabase: ${error.message}` };
  }
  return { ok: true, backend: 'supabase', table: SELLER_CONFIG_TABLE };
}

async function saveToAttendancesFallback(userId, payload) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const slug = sellerConfigFallbackSlug(userId);
  if (!slug) return { ok: false, reason: 'Usuário inválido para armazenar a configuração.' };

  const row = {
    slug,
    seller_id: userId,
    status: 'config',
    mode: payload?.mode || 'autonomous',
    payload,
    updated_at: new Date().toISOString(),
  };

  const { error } = await withRetry(
    () => supabase.from(ATTENDANCES_TABLE).upsert(row, { onConflict: 'slug' }),
    { label: 'sellerConfigStore.save.public_attendances' }
  );
  if (error) return { ok: false, reason: `Supabase: ${error.message}` };
  return { ok: true, backend: 'supabase', table: ATTENDANCES_TABLE };
}

async function loadFromSellerConfigsTable(userId) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const { data, error } = await withRetry(
    () => supabase.from(SELLER_CONFIG_TABLE).select('payload').eq('user_id', userId).maybeSingle(),
    { label: 'sellerConfigStore.load.seller_configs' }
  );

  if (error) {
    if (isMissingTableError(error)) {
      sellerConfigTableMissing = true;
      return { ok: false, missingTable: true, reason: `Supabase: ${error.message}` };
    }
    return { ok: false, reason: `Supabase: ${error.message}` };
  }
  if (!data?.payload) return { ok: false, notFound: true };
  return { ok: true, backend: 'supabase', table: SELLER_CONFIG_TABLE, config: data.payload };
}

async function loadFromAttendancesFallback(userId) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const slug = sellerConfigFallbackSlug(userId);
  if (!slug) return { ok: false, notFound: true };

  const { data, error } = await withRetry(
    () => supabase.from(ATTENDANCES_TABLE).select('payload').eq('slug', slug).maybeSingle(),
    { label: 'sellerConfigStore.load.public_attendances' }
  );
  if (error) return { ok: false, reason: `Supabase: ${error.message}` };
  if (!data?.payload) return { ok: false, notFound: true };
  return { ok: true, backend: 'supabase', table: ATTENDANCES_TABLE, config: data.payload };
}

/**
 * Salva a config do vendedor.
 * @returns {Promise<{backend: string, warnings: string[]}>}
 * @throws quando não há backend durável em produção (falha visível, sem mentira).
 */
export async function saveSellerConfig(userId, payload) {
  if (!userId) throw new Error('Usuário inválido para salvar a configuração.');

  const cfg = getSellerConfigStorageConfig();
  const warnings = [];

  if (cfg.hasSupabase) {
    const result = await saveToSellerConfigsTable(userId, payload);
    if (result.ok) return { backend: result.backend, table: result.table, warnings };
    if (!result.missingTable) warnings.push(result.reason);

    const fallback = await saveToAttendancesFallback(userId, payload);
    if (fallback.ok) {
      if (result.missingTable) {
        warnings.push(
          `Tabela ${SELLER_CONFIG_TABLE} ainda não existe no Supabase — usando ${ATTENDANCES_TABLE} como fallback (rode docs/sql/seller_configs.sql).`
        );
      }
      return { backend: fallback.backend, table: fallback.table, warnings };
    }
    warnings.push(fallback.reason);
  }

  if (isProduction()) {
    const err = new Error(
      warnings.length > 0
        ? `Não foi possível salvar a configuração do vendedor: ${warnings.join(' | ')}`
        : SELLER_CONFIG_STORAGE_NOT_CONFIGURED
    );
    err.statusCode = 503;
    throw err;
  }

  MEMORY.set(userId, payload);
  return { backend: 'memory', warnings };
}

/**
 * Carrega a config do vendedor.
 * @returns {Promise<{config: object|null, backend: string|null, warnings: string[]}>}
 */
export async function loadSellerConfig(userId) {
  if (!userId) return { config: null, backend: null, warnings: [] };

  const cfg = getSellerConfigStorageConfig();
  const warnings = [];

  if (cfg.hasSupabase) {
    const result = await loadFromSellerConfigsTable(userId);
    if (result.ok) return { config: result.config, backend: result.backend, warnings };
    if (!result.notFound && !result.missingTable) warnings.push(result.reason);

    const fallback = await loadFromAttendancesFallback(userId);
    if (fallback.ok) return { config: fallback.config, backend: fallback.backend, warnings };
    if (!fallback.notFound && fallback.reason) warnings.push(fallback.reason);
  }

  const cached = MEMORY.get(userId);
  if (cached) return { config: cached, backend: 'memory', warnings };

  return { config: null, backend: null, warnings };
}

export function clearSellerConfigMemoryForTesting() {
  MEMORY.clear();
  sellerConfigTableMissing = false;
}

export function isSellerConfigTableMissing() {
  return sellerConfigTableMissing;
}
