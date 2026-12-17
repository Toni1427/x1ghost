import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { put, list, del } from '@vercel/blob';
import { allowedDurableBackends } from './testIsolation.js';
import { withRetry } from './retry.js';

/**
 * Camada de persistência do ATENDIMENTO PÚBLICO (link /c/:slug).
 *
 * Motivo de existir: antes o atendimento publicado vivia apenas em um Map
 * na memória da lambda (api/public/chat.js), que nunca era populado. Resultado:
 * todo link público retornava 404, exceto os slugs de demonstração.
 *
 * Backends, em ordem de preferência:
 *   1. Supabase  -> tabela `public_attendances`
 *   2. Vercel Blob -> `attendances/<slug>/<timestamp>.json`
 *   3. Memória   -> apenas em desenvolvimento/testes
 *
 * Em produção, se nenhum backend durável estiver configurado, o save FALHA
 * (em vez de fingir sucesso). Isso é intencional: publicar e o comprador
 * receber 404 é pior do que o vendedor ver um erro claro.
 */

const TABLE = 'public_attendances';
const BLOB_PREFIX = 'attendances/';
const MEMORY = new Map();

const SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{2,63}$/;

// Slugs usados pelo atendimento de demonstração embutido.
export const RESERVED_SLUGS = new Set([
  'demo',
  'oficial',
  'preview',
  'atendimento-oficial',
]);

export const PUBLISH_STORAGE_NOT_CONFIGURED =
  'Nenhum armazenamento durável configurado. Adicione SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (recomendado) ou BLOB_READ_WRITE_TOKEN nas variáveis de ambiente da Vercel.';

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export function getStorageConfig() {
  const supabaseUrl = env('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const supabaseKey = env('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY');
  const blobToken = env('BLOB_READ_WRITE_TOKEN');
  const allowed = allowedDurableBackends();

  return {
    supabaseUrl,
    supabaseKey,
    blobToken,
    hasSupabase: allowed.supabase && Boolean(supabaseUrl && supabaseKey),
    hasBlob: allowed.blob && Boolean(blobToken),
    durable: allowed.supabase && Boolean(supabaseUrl && supabaseKey) || (allowed.blob && Boolean(blobToken)),
  };
}

export function getStorageStatus() {
  const cfg = getStorageConfig();
  return {
    durable: cfg.durable,
    backends: {
      supabase: cfg.hasSupabase,
      vercelBlob: cfg.hasBlob,
      memory: true,
    },
    table: TABLE,
    hint: cfg.durable
      ? undefined
      : 'Configure SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (recomendado) ou BLOB_READ_WRITE_TOKEN.',
  };
}

function isProduction() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

let supabaseClient = null;
let supabaseClientKey = '';

function getSupabase() {
  const cfg = getStorageConfig();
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
    console.warn('[PublicationStore] Failed to init Supabase client:', err?.message);
    return null;
  }
}

export function normalizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase();
}

export function validateSlug(raw) {
  const slug = normalizeSlug(raw);

  if (!slug) {
    return { valid: false, slug, error: 'Informe um identificador para o link público.' };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return {
      valid: false,
      slug,
      error: `O identificador "${slug}" é reservado para a demonstração. Escolha outro.`,
    };
  }
  if (!SLUG_REGEX.test(slug)) {
    return {
      valid: false,
      slug,
      error:
        'O identificador deve ter de 3 a 64 caracteres e usar apenas letras minúsculas, números, hífen e underline.',
    };
  }
  return { valid: true, slug };
}

/** Registro em memória (testes locais e warm lambda). Não é persistência real. */
export function registerInMemory(slug, data) {
  const key = normalizeSlug(slug);
  if (!key) return;
  MEMORY.set(key, {
    ...data,
    slug: key,
    publishedAt: data?.publishedAt || new Date().toISOString(),
  });
}

export function getFromMemory(slug) {
  const key = normalizeSlug(slug);
  if (!key) return null;
  return MEMORY.get(key) || null;
}

export function clearMemory() {
  MEMORY.clear();
}

async function saveToSupabase(snapshot) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const { error } = await withRetry(
    () =>
      supabase.from(TABLE).upsert(
        {
          slug: snapshot.slug,
          seller_id: snapshot.seller_id,
          status: snapshot.status,
          mode: snapshot.mode,
          payload: snapshot,
          updated_at: snapshot.updated_at,
        },
        { onConflict: 'slug' }
      ),
    { label: 'publicationStore.saveToSupabase' }
  );

  if (error) {
    return { ok: false, reason: `Supabase: ${error.message}` };
  }
  return { ok: true, backend: 'supabase' };
}

async function loadFromSupabase(slug) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const { data, error } = await withRetry(
    () =>
      supabase
        .from(TABLE)
        .select('slug,status,mode,seller_id,payload,updated_at')
        .eq('slug', slug)
        .maybeSingle(),
    { label: 'publicationStore.loadFromSupabase' }
  );

  if (error) {
    return { ok: false, reason: `Supabase: ${error.message}` };
  }
  if (!data) return { ok: false, notFound: true };

  const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
  return {
    ok: true,
    backend: 'supabase',
    publication: {
      ...payload,
      slug: data.slug,
      status: data.status || payload.status || 'active',
      mode: data.mode || payload.mode || 'autonomous',
      seller_id: data.seller_id || payload.seller_id,
      updated_at: data.updated_at || payload.updated_at,
    },
  };
}

function blobPathFor(slug, stamp) {
  return `${BLOB_PREFIX}${slug}/${stamp}.json`;
}

async function saveToBlob(snapshot) {
  const cfg = getStorageConfig();
  if (!cfg.hasBlob) return { ok: false, skipped: true, reason: 'Vercel Blob não configurado.' };

  const stamp = `${Date.now()}`;
  const pathname = blobPathFor(snapshot.slug, stamp);

  try {
    const blob = await put(pathname, JSON.stringify(snapshot), {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      token: cfg.blobToken,
    });

    // Limpa versões antigas para não acumular arquivos (best-effort).
    try {
      const existing = await list({ prefix: `${BLOB_PREFIX}${snapshot.slug}/`, token: cfg.blobToken, limit: 1000 });
      const stale = (existing.blobs || [])
        .filter((item) => item.pathname !== pathname)
        .map((item) => item.url);
      if (stale.length > 0) {
        await del(stale, { token: cfg.blobToken });
      }
    } catch (cleanupErr) {
      console.warn('[PublicationStore] Blob cleanup skipped:', cleanupErr?.message);
    }

    return { ok: true, backend: 'vercel-blob', url: blob.url };
  } catch (err) {
    return { ok: false, reason: `Vercel Blob: ${err?.message || err}` };
  }
}

async function loadFromBlob(slug) {
  const cfg = getStorageConfig();
  if (!cfg.hasBlob) return { ok: false, skipped: true, reason: 'Vercel Blob não configurado.' };

  try {
    const listed = await list({ prefix: `${BLOB_PREFIX}${slug}/`, token: cfg.blobToken, limit: 1000 });
    const candidates = (listed.blobs || [])
      .filter((item) => item.pathname.startsWith(`${BLOB_PREFIX}${slug}/`))
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

    if (candidates.length === 0) return { ok: false, notFound: true };

    const res = await fetch(candidates[0].url, { cache: 'no-store' });
    if (!res.ok) {
      return { ok: false, reason: `Vercel Blob: HTTP ${res.status} ao ler o snapshot.` };
    }

    const publication = await res.json();
    return { ok: true, backend: 'vercel-blob', publication };
  } catch (err) {
    return { ok: false, reason: `Vercel Blob: ${err?.message || err}` };
  }
}

/**
 * Salva (publica) um atendimento.
 * @returns {Promise<{ backend: string, warnings: string[] }>}
 * @throws quando não há backend durável e não estamos em desenvolvimento.
 */
export async function savePublication(snapshot) {
  const slugCheck = validateSlug(snapshot?.slug);
  if (!slugCheck.valid) {
    const err = new Error(slugCheck.error);
    err.statusCode = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const normalized = {
    ...snapshot,
    slug: slugCheck.slug,
    updated_at: now,
    publishedAt: snapshot.publishedAt || now,
  };

  const warnings = [];
  const cfg = getStorageConfig();

  let supabaseResult = null;
  let blobResult = null;

  if (cfg.hasSupabase) {
    supabaseResult = await saveToSupabase(normalized);
    if (supabaseResult.ok) {
      registerInMemory(normalized.slug, normalized);
      return { backend: supabaseResult.backend, warnings };
    }
    warnings.push(`Supabase: ${supabaseResult.reason}`);
  }

  if (cfg.hasBlob) {
    blobResult = await saveToBlob(normalized);
    if (blobResult.ok) {
      registerInMemory(normalized.slug, normalized);
      return { backend: blobResult.backend, warnings };
    }
    warnings.push(`Vercel Blob: ${blobResult.reason}`);
  }

  if (isProduction()) {
    const err = new Error(
      warnings.length > 0
        ? `Falha na publicação: ${warnings.join(' | ')}`
        : PUBLISH_STORAGE_NOT_CONFIGURED
    );
    err.statusCode = 503;
    err.storageErrors = {
      supabase: supabaseResult?.reason || null,
      blob: blobResult?.reason || null,
    };
    throw err;
  }

  // Desenvolvimento/testes: memória é aceitável.
  registerInMemory(normalized.slug, normalized);
  return { backend: 'memory', warnings };
}

/**
 * Carrega um atendimento publicado.
 * Com backend durável configurado, ele é a fonte da verdade e a memória da
 * lambda é só reserva em caso de falha: republicar em outra lambda não
 * atualiza a memória desta, e servir o cache mostrava snapshot antigo
 * (nome/foto da atendente) no link público por tempo indeterminado.
 * Sem backend durável (dev/testes), a memória é a fonte.
 * @returns {Promise<{ publication: object|null, backend: string|null, warnings: string[] }>}
 */
export async function loadPublication(rawSlug) {
  const slug = normalizeSlug(rawSlug);
  if (!slug) return { publication: null, backend: null, warnings: [] };

  const warnings = [];
  const cfg = getStorageConfig();

  if (!cfg.durable) {
    const cached = MEMORY.get(slug);
    if (cached) return { publication: cached, backend: 'memory', warnings };
    return { publication: null, backend: null, warnings };
  }

  if (cfg.hasSupabase) {
    const result = await loadFromSupabase(slug);
    if (result.ok) {
      registerInMemory(slug, result.publication);
      return { publication: result.publication, backend: result.backend, warnings };
    }
    if (result.notFound) {
      // Pode existir no Blob se o Supabase foi configurado depois.
      if (!cfg.hasBlob) return { publication: null, backend: 'supabase', warnings };
    } else if (result.reason) {
      warnings.push(result.reason);
    }
  }

  if (cfg.hasBlob) {
    const result = await loadFromBlob(slug);
    if (result.ok) {
      registerInMemory(slug, result.publication);
      return { publication: result.publication, backend: result.backend, warnings };
    }
    if (result.reason && !result.notFound) warnings.push(result.reason);
  }

  // Backend durável falhou (não foi "não encontrado"): reserva é a memória.
  if (warnings.length > 0) {
    const cached = MEMORY.get(slug);
    if (cached) return { publication: cached, backend: 'memory', warnings };
  }

  return { publication: null, backend: null, warnings };
}

/** Atualiza apenas o status publicado (active | paused | unpublished). */
export async function updatePublicationStatus(slug, status, sellerId) {
  const allowed = ['active', 'paused', 'unpublished'];
  if (!allowed.includes(status)) {
    const err = new Error('Status inválido. Use active, paused ou unpublished.');
    err.statusCode = 400;
    throw err;
  }

  const { publication } = await loadPublication(slug);
  if (!publication) {
    const err = new Error('Atendimento não encontrado para este identificador.');
    err.statusCode = 404;
    throw err;
  }
  if (sellerId && publication.seller_id && publication.seller_id !== sellerId) {
    const err = new Error('Este atendimento pertence a outro vendedor.');
    err.statusCode = 403;
    throw err;
  }

  return savePublication({
    ...publication,
    status,
    updated_at: new Date().toISOString(),
  });
}

export async function updatePublicationData(slug, sellerId, update) {
  const { publication } = await loadPublication(slug);
  if (!publication) {
    const err = new Error('Atendimento não encontrado para este identificador.');
    err.statusCode = 404;
    throw err;
  }
  if (!sellerId || publication.seller_id !== sellerId) {
    const err = new Error('Este atendimento pertence a outro vendedor.');
    err.statusCode = 403;
    throw err;
  }

  const updated = typeof update === 'function' ? update(publication) : null;
  if (!updated || typeof updated !== 'object') {
    const err = new Error('Atualização do atendimento inválida.');
    err.statusCode = 400;
    throw err;
  }

  await savePublication({
    ...updated,
    slug: publication.slug,
    seller_id: publication.seller_id,
    updated_at: new Date().toISOString(),
  });
  return updated;
}
