/**
 * SEMENTE (seed) da configuração do vendedor no novo store durável.
 *
 * CONTEXTO (08/12/2026): a config do vendedor vivia no `public_metadata` do
 * Clerk (limite de 8.192 bytes) e passou a ser gravada em
 * `public_attendances` (Supabase). Este script reconstrói a config do vendedor
 * a partir da ÚLTIMA PUBLICAÇÃO REAL dele (que é o estado mais recente que o
 * próprio dono savou no navegador) e grava no store durável.
 *
 * Uso (na raiz do projeto, com o .env carregado):
 *   node tools/seed-seller-config.mjs
 *
 * É idempotente: pode rodar de novo sem efeito colateral.
 */

import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { saveSellerConfig, loadSellerConfig } from '../server/src/sellerConfigStore.js';

const SELLER_ID = process.env.X1_SELLER_ID || 'user_3LNi8uECCFGzfqjTOIpJm9a6JzC';
const SELLER_SLUG = process.env.X1_SELLER_SLUG || 'legado-do-natal';

function readEnvFile(path = '.env') {
  try {
    const raw = readFileSync(path, 'utf8');
    const parsed = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx < 0) continue;
      parsed[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
    }
    return parsed;
  } catch {
    return {};
  }
}

const fileEnv = readEnvFile();
const supabaseUrl = process.env.SUPABASE_URL || fileEnv.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || fileEnv.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function loadPublication(slug) {
  const { data, error } = await supabase
    .from('public_attendances')
    .select('slug,seller_id,status,mode,updated_at,payload')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw error;
  return data;
}

function buildFlowFromPublication(publication) {
  const p = publication.payload || {};

  return {
    id: 'flow_x1_ghost_global',
    mode: publication.mode === 'funnel' ? 'funnel' : 'autonomous',
    name: p.attendant?.name || 'Atendimento Comercial',
    attendant: p.attendant || {},
    public_slug: publication.slug,
    startNodeId: 'node_1_greeting_audio',
    agent_version: 1,
    published_status: publication.status || 'active',
    funnel_version: p.funnel_version || 1,
    defaultFunnelLanguage: p.defaultLanguage || 'pt',
    autonomous_prompt: p.raw_text || '',
    autonomous_product_name: p.product_name || '',
    autonomous_product_price: p.price_formatted || '',
    autonomous_checkout_link: p.checkout_link || '',
    agent_additional_instructions: p.raw_text || '',
    agent_structured_data: p.structured_data || null,
    agent_active_config: {
      version: 1,
      activated_at: p.publishedAt || publication.updated_at,
      product_name: p.product_name || '',
      raw_text: p.raw_text || '',
      checkout_link: p.checkout_link || '',
      structured_data: p.structured_data || null,
      validation_status: 'valid',
    },
    agent_media_library: p.agent_media_library || [],
    payment_config: p.payment_config || null,
  };
}

const publication = await loadPublication(SELLER_SLUG);
if (!publication) {
  console.error(`Publicação "${SELLER_SLUG}" não encontrada no Supabase.`);
  process.exit(1);
}

if (publication.seller_id !== SELLER_ID) {
  console.error(
    `A publicação "${SELLER_SLUG}" pertence a "${publication.seller_id}" (esperado "${SELLER_ID}"). Abortando.`
  );
  process.exit(1);
}

const flow = buildFlowFromPublication(publication);
const config = {
  userId: SELLER_ID,
  mode: flow.mode,
  autonomous_prompt: flow.autonomous_prompt,
  autonomous_product_name: flow.autonomous_product_name,
  autonomous_product_price: flow.autonomous_product_price,
  autonomous_checkout_link: flow.autonomous_checkout_link,
  version: 1,
  structured_data: flow.agent_structured_data,
  validation_status: 'valid',
  conflicts: [],
  missing_info: [],
  active_config: flow.agent_active_config,
  flow,
  updatedAt: new Date().toISOString(),
};

const saved = await saveSellerConfig(SELLER_ID, config);
console.log(`[seed] Config gravada no store durável: backend=${saved.backend} table=${saved.table || '-'}`);
if (saved.warnings?.length) {
  console.warn('[seed] Avisos:', saved.warnings);
}

const loaded = await loadSellerConfig(SELLER_ID);
console.log('[seed] Relendo do store…');
console.log(
  '[seed] payment_config.defaultMethod =',
  loaded.config?.flow?.payment_config?.defaultMethod
);
console.log(
  '[seed] payment_config.externalLink.url =',
  loaded.config?.flow?.payment_config?.externalLink?.url
);
console.log('[seed] public_slug =', loaded.config?.flow?.public_slug);
console.log(
  '[seed] bytes =',
  Buffer.byteLength(JSON.stringify(loaded.config), 'utf8'),
  '(limite do Clerk: 8192)'
);
