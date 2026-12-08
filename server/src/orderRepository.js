import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { put, list } from '@vercel/blob';
import { allowedDurableBackends } from './testIsolation.js';
import { withRetry } from './retry.js';

/**
 * Persistência durável de PEDIDOS (Pacote 2).
 *
 * Antes: pedidos/comprovantes/auditoria viviam em um Map na memória da lambda.
 * Na Vercel cada rota pode cair em uma lambda diferente, então o pedido criado
 * em /api/payment/order sumia quando o webhook era processado.
 *
 * Backends, em ordem:
 *   1. Supabase  -> tabelas `orders`, `order_events`, `webhook_events`
 *   2. Vercel Blob -> `orders/by-seller/<seller>/<orderId>.json` etc.
 *   3. Memória   -> apenas desenvolvimento/testes
 *
 * Em produção, se não houver backend durável, `persistOrder` FALHA. É melhor o
 * vendedor ver um erro do que o comprador receber um Pix que nunca será confirmado.
 */

const ORDERS_TABLE = 'orders';
const EVENTS_TABLE = 'order_events';
const WEBHOOK_TABLE = 'webhook_events';

const BLOB_ORDER_PREFIX = 'orders/by-seller/';
const BLOB_PUBLIC_PREFIX = 'orders/by-public/';
const BLOB_EVENTS_PREFIX = 'orders/events/';
const BLOB_WEBHOOK_PREFIX = 'webhook-events/';

const memoryWebhookEvents = new Set();

export const ORDER_STORAGE_NOT_CONFIGURED =
  'Armazenamento de pedidos não configurado. Adicione SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (recomendado) ou BLOB_READ_WRITE_TOKEN nas variáveis de ambiente.';

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export function getOrderStorageConfig() {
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
    durable:
      (allowed.supabase && Boolean(supabaseUrl && supabaseKey)) ||
      (allowed.blob && Boolean(blobToken)),
  };
}

export function isDurableOrderStorage() {
  return getOrderStorageConfig().durable;
}

export function getOrderStorageStatus() {
  const cfg = getOrderStorageConfig();
  return {
    durable: cfg.durable,
    backends: {
      supabase: cfg.hasSupabase,
      vercelBlob: cfg.hasBlob,
      memory: true,
    },
    tables: {
      orders: ORDERS_TABLE,
      events: EVENTS_TABLE,
      webhookEvents: WEBHOOK_TABLE,
    },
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
  const cfg = getOrderStorageConfig();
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
    console.warn('[OrderRepository] Failed to init Supabase client:', err?.message);
    return null;
  }
}

function sanitizeOrderNumber(value) {
  return String(value || '').replace(/[^A-Za-z0-9_-]/g, '');
}

function orderRow(order) {
  return {
    id: order.id,
    public_id: order.publicId,
    seller_id: order.sellerId,
    slug: order.slug,
    buyer_session_id: order.buyerSessionId,
    product_name: order.productName,
    amount_cents: order.amountCents,
    currency: order.currency,
    method: order.method,
    financial_status: order.financialStatus,
    delivery_status: order.deliveryStatus,
    payload: order,
    created_at: order.createdAt,
    updated_at: order.updatedAt,
  };
}

async function persistToSupabase(order) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const { error } = await withRetry(
    () => supabase.from(ORDERS_TABLE).upsert(orderRow(order), { onConflict: 'id' }),
    { label: 'orderRepository.persistToSupabase' }
  );

  if (error) return { ok: false, reason: `Supabase: ${error.message}` };
  return { ok: true, backend: 'supabase' };
}

async function loadFromSupabase(ref) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const base = supabase
    .from(ORDERS_TABLE)
    .select('payload')
    .limit(1);

  const byId = await withRetry(() => base.eq('id', ref).maybeSingle(), {
    label: 'orderRepository.loadFromSupabase.id',
  });
  if (byId.error) return { ok: false, reason: `Supabase: ${byId.error.message}` };
  if (byId.data?.payload) return { ok: true, backend: 'supabase', order: byId.data.payload };

  const byPublic = await withRetry(
    () =>
      supabase
        .from(ORDERS_TABLE)
        .select('payload')
        .eq('public_id', ref)
        .maybeSingle(),
    { label: 'orderRepository.loadFromSupabase.publicId' }
  );
  if (byPublic.error) return { ok: false, reason: `Supabase: ${byPublic.error.message}` };
  if (byPublic.data?.payload) return { ok: true, backend: 'supabase', order: byPublic.data.payload };

  return { ok: false, notFound: true };
}

async function listFromSupabase(sellerId) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const { data, error } = await withRetry(
    () =>
      supabase
        .from(ORDERS_TABLE)
        .select('payload')
        .eq('seller_id', sellerId)
        .order('created_at', { ascending: false })
        .limit(500),
    { label: 'orderRepository.listFromSupabase' }
  );

  if (error) return { ok: false, reason: `Supabase: ${error.message}` };
  return { ok: true, backend: 'supabase', orders: (data || []).map((row) => row.payload) };
}

async function findPendingFromSupabase({ slug, buyerSessionId, productName, sinceIso }) {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase não configurado.' };

  const { data, error } = await supabase
    .from(ORDERS_TABLE)
    .select('payload')
    .eq('slug', slug)
    .eq('buyer_session_id', buyerSessionId)
    .eq('product_name', productName)
    .eq('financial_status', 'pending')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return { ok: false, reason: `Supabase: ${error.message}` };
  return { ok: true, order: data?.payload || null };
}

async function persistToBlob(order) {
  const cfg = getOrderStorageConfig();
  if (!cfg.hasBlob) return { ok: false, skipped: true, reason: 'Vercel Blob não configurado.' };

  const sellerId = sanitizeOrderNumber(order.sellerId) || 'unknown';
  const orderId = sanitizeOrderNumber(order.id);
  const publicId = sanitizeOrderNumber(order.publicId);

  try {
    const body = JSON.stringify(order);
    await put(`${BLOB_ORDER_PREFIX}${sellerId}/${orderId}.json`, body, {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      token: cfg.blobToken,
    });
    await put(`${BLOB_PUBLIC_PREFIX}${publicId}.json`, body, {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      token: cfg.blobToken,
    });
    return { ok: true, backend: 'vercel-blob' };
  } catch (err) {
    return { ok: false, reason: `Vercel Blob: ${err?.message || err}` };
  }
}

async function fetchBlobJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadFromBlob(ref) {
  const cfg = getOrderStorageConfig();
  if (!cfg.hasBlob) return { ok: false, skipped: true, reason: 'Vercel Blob não configurado.' };

  const cleanRef = sanitizeOrderNumber(ref);

  try {
    if (!cleanRef.startsWith('ord_')) {
      const listed = await list({
        prefix: `${BLOB_PUBLIC_PREFIX}${cleanRef}.json`,
        token: cfg.blobToken,
        limit: 10,
      });
      const found = (listed.blobs || []).find(
        (item) => item.pathname === `${BLOB_PUBLIC_PREFIX}${cleanRef}.json`
      );
      if (!found) return { ok: false, notFound: true };
      const order = await fetchBlobJson(found.url);
      return { ok: true, backend: 'vercel-blob', order };
    }

    const listed = await list({ prefix: BLOB_ORDER_PREFIX, token: cfg.blobToken, limit: 1000 });
    const found = (listed.blobs || []).find((item) =>
      item.pathname.endsWith(`/${cleanRef}.json`)
    );
    if (!found) return { ok: false, notFound: true };
    const order = await fetchBlobJson(found.url);
    return { ok: true, backend: 'vercel-blob', order };
  } catch (err) {
    return { ok: false, reason: `Vercel Blob: ${err?.message || err}` };
  }
}

async function listFromBlob(sellerId) {
  const cfg = getOrderStorageConfig();
  if (!cfg.hasBlob) return { ok: false, skipped: true, reason: 'Vercel Blob não configurado.' };

  const cleanSeller = sanitizeOrderNumber(sellerId) || 'unknown';
  try {
    const listed = await list({
      prefix: `${BLOB_ORDER_PREFIX}${cleanSeller}/`,
      token: cfg.blobToken,
      limit: 1000,
    });
    const blobs = (listed.blobs || []).filter((item) =>
      item.pathname.startsWith(`${BLOB_ORDER_PREFIX}${cleanSeller}/`)
    );
    const orders = await Promise.all(
      blobs.map(async (item) => {
        try {
          return await fetchBlobJson(item.url);
        } catch {
          return null;
        }
      })
    );
    return { ok: true, backend: 'vercel-blob', orders: orders.filter(Boolean) };
  } catch (err) {
    return { ok: false, reason: `Vercel Blob: ${err?.message || err}` };
  }
}

async function findPendingFromBlob({ slug, buyerSessionId, productName, sinceIso }) {
  const cfg = getOrderStorageConfig();
  if (!cfg.hasBlob) return { ok: false, skipped: true, reason: 'Vercel Blob não configurado.' };

  try {
    const listed = await list({ prefix: BLOB_ORDER_PREFIX, token: cfg.blobToken, limit: 1000 });
    const candidates = await Promise.all(
      (listed.blobs || []).map(async (item) => {
        try {
          return await fetchBlobJson(item.url);
        } catch {
          return null;
        }
      })
    );
    const match = candidates
      .filter(Boolean)
      .filter(
        (o) =>
          o.slug === slug &&
          o.buyerSessionId === buyerSessionId &&
          o.productName === productName &&
          o.financialStatus === 'pending' &&
          o.createdAt >= sinceIso
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

    return { ok: true, order: match || null };
  } catch (err) {
    return { ok: false, reason: `Vercel Blob: ${err?.message || err}` };
  }
}

/** Salva/atualiza um pedido. @throws quando não há backend durável em produção. */
export async function persistOrder(order) {
  if (!order?.id) throw new Error('Pedido inválido para persistência.');

  const cfg = getOrderStorageConfig();
  const warnings = [];

  if (cfg.hasSupabase) {
    const result = await persistToSupabase(order);
    if (result.ok) return { backend: result.backend, warnings };
    warnings.push(result.reason);
  }

  if (cfg.hasBlob) {
    const result = await persistToBlob(order);
    if (result.ok) return { backend: result.backend, warnings };
    warnings.push(result.reason);
  }

  if (isProduction()) {
    const err = new Error(
      warnings.length > 0
        ? `Não foi possível salvar o pedido: ${warnings.join(' | ')}`
        : ORDER_STORAGE_NOT_CONFIGURED
    );
    err.statusCode = 503;
    throw err;
  }

  return { backend: 'memory', warnings };
}

/** Busca por id interno (ord_...) ou publicId (GHOST-...). */
export async function loadOrder(ref) {
  if (!ref) return { order: null, backend: null, warnings: [] };

  const cfg = getOrderStorageConfig();
  const warnings = [];

  if (cfg.hasSupabase) {
    const result = await loadFromSupabase(ref);
    if (result.ok) return { order: result.order, backend: result.backend, warnings };
    if (!result.notFound && result.reason) warnings.push(result.reason);
  }

  if (cfg.hasBlob) {
    const result = await loadFromBlob(ref);
    if (result.ok) return { order: result.order, backend: result.backend, warnings };
    if (!result.notFound && result.reason) warnings.push(result.reason);
  }

  return { order: null, backend: null, warnings };
}

export async function listOrdersBySeller(sellerId) {
  if (!sellerId) return { orders: [], backend: null, warnings: [] };

  const cfg = getOrderStorageConfig();
  const warnings = [];

  if (cfg.hasSupabase) {
    const result = await listFromSupabase(sellerId);
    if (result.ok) return { orders: result.orders, backend: result.backend, warnings };
    if (result.reason) warnings.push(result.reason);
  }

  if (cfg.hasBlob) {
    const result = await listFromBlob(sellerId);
    if (result.ok) return { orders: result.orders, backend: result.backend, warnings };
    if (result.reason) warnings.push(result.reason);
  }

  return { orders: [], backend: null, warnings };
}

export async function findPendingOrder(params) {
  const cfg = getOrderStorageConfig();

  if (cfg.hasSupabase) {
    const result = await findPendingFromSupabase(params);
    if (result.ok) return result.order;
  }

  if (cfg.hasBlob) {
    const result = await findPendingFromBlob(params);
    if (result.ok) return result.order;
  }

  return null;
}

export async function appendOrderEvents(logs) {
  if (!Array.isArray(logs) || logs.length === 0) return { backend: 'none' };

  const cfg = getOrderStorageConfig();

  if (cfg.hasSupabase) {
    const supabase = getSupabase();
    if (supabase) {
      const rows = logs.map((log) => ({
        id: log.id,
        order_id: log.orderId,
        seller_id: log.sellerId,
        action: log.action,
        actor: log.actor,
        details: log.details || {},
        created_at: log.timestamp,
      }));
      const { error } = await supabase
        .from(EVENTS_TABLE)
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (!error) return { backend: 'supabase' };
      console.warn('[OrderRepository] Supabase event append failed:', error.message);
    }
  }

  if (cfg.hasBlob) {
    try {
      await Promise.all(
        logs.map((log) =>
          put(
            `${BLOB_EVENTS_PREFIX}${sanitizeOrderNumber(log.orderId)}/${sanitizeOrderNumber(log.id)}.json`,
            JSON.stringify(log),
            {
              access: 'public',
              addRandomSuffix: false,
              allowOverwrite: true,
              contentType: 'application/json',
              token: cfg.blobToken,
            }
          )
        )
      );
      return { backend: 'vercel-blob' };
    } catch (err) {
      console.warn('[OrderRepository] Blob event append failed:', err?.message);
    }
  }

  return { backend: 'memory' };
}

export async function listOrderEvents(orderId) {
  const cfg = getOrderStorageConfig();
  const cleanId = sanitizeOrderNumber(orderId);

  if (cfg.hasSupabase) {
    const supabase = getSupabase();
    if (supabase) {
      const { data, error } = await supabase
        .from(EVENTS_TABLE)
        .select('id,order_id,seller_id,action,actor,details,created_at')
        .eq('order_id', cleanId)
        .order('created_at', { ascending: true })
        .limit(500);
      if (!error) {
        return (data || []).map((row) => ({
          id: row.id,
          orderId: row.order_id,
          sellerId: row.seller_id,
          action: row.action,
          actor: row.actor,
          details: row.details,
          timestamp: row.created_at,
        }));
      }
      console.warn('[OrderRepository] Supabase event list failed:', error.message);
    }
  }

  if (cfg.hasBlob) {
    try {
      const listed = await list({
        prefix: `${BLOB_EVENTS_PREFIX}${cleanId}/`,
        token: cfg.blobToken,
        limit: 500,
      });
      const logs = await Promise.all(
        (listed.blobs || []).map(async (item) => {
          try {
            return await fetchBlobJson(item.url);
          } catch {
            return null;
          }
        })
      );
      return logs.filter(Boolean).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    } catch (err) {
      console.warn('[OrderRepository] Blob event list failed:', err?.message);
    }
  }

  return [];
}

/**
 * Marca um evento de webhook como processado.
 * @returns {Promise<{duplicate: boolean, backend: string}>}
 */
export async function markWebhookEventProcessed(eventId) {
  if (!eventId) return { duplicate: false, backend: 'none' };
  const cleanId = sanitizeOrderNumber(eventId);

  if (memoryWebhookEvents.has(cleanId)) {
    return { duplicate: true, backend: 'memory' };
  }

  const cfg = getOrderStorageConfig();

  if (cfg.hasSupabase) {
    const supabase = getSupabase();
    if (supabase) {
      // insert com unique(event_id): erro de duplicidade = evento já processado.
      const { error } = await supabase.from(WEBHOOK_TABLE).insert({ event_id: cleanId });
      if (!error) {
        memoryWebhookEvents.add(cleanId);
        return { duplicate: false, backend: 'supabase' };
      }
      if (error.code === '23505' || /duplicate|unique/i.test(error.message)) {
        memoryWebhookEvents.add(cleanId);
        return { duplicate: true, backend: 'supabase' };
      }
      console.warn('[OrderRepository] Supabase webhook mark failed:', error.message);
    }
  }

  if (cfg.hasBlob) {
    try {
      const path = `${BLOB_WEBHOOK_PREFIX}${cleanId}.json`;
      const listed = await list({ prefix: path, token: cfg.blobToken, limit: 10 });
      const exists = (listed.blobs || []).some((item) => item.pathname === path);
      if (exists) {
        memoryWebhookEvents.add(cleanId);
        return { duplicate: true, backend: 'vercel-blob' };
      }
      await put(path, JSON.stringify({ eventId: cleanId, at: new Date().toISOString() }), {
        access: 'public',
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: 'application/json',
        token: cfg.blobToken,
      });
      memoryWebhookEvents.add(cleanId);
      return { duplicate: false, backend: 'vercel-blob' };
    } catch (err) {
      console.warn('[OrderRepository] Blob webhook mark failed:', err?.message);
    }
  }

  memoryWebhookEvents.add(cleanId);
  return { duplicate: false, backend: 'memory' };
}

export function clearOrderRepositoryMemoryForTesting() {
  memoryWebhookEvents.clear();
}
