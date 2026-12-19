import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

/**
 * Supabase Storage client (server-side).
 *
 * Buckets dedicados por tipo de arquivo:
 *   - avatars   -> fotos de perfil do atendente (Configurar Agente > Perfil)
 *   - audios    -> áudios personalizados ("Minha Voz")
 *   - pdfs      -> PDFs de entrega de e-books / criativos
 *   - proofs    -> comprovantes de Pix enviados pelos compradores
 *
 * Regras de produção (Vercel serverless):
 *   - Nunca grava no sistema de arquivos local (somente leitura/imutável).
 *   - Tudo vai para Supabase Storage; o banco guarda apenas a URL pública.
 *   - Se Supabase Storage não estiver configurado, cai para Vercel Blob.
 */

const BUCKETS = ['avatars', 'audios', 'pdfs', 'proofs'];
const PRIVATE_BUCKETS = ['pdfs-private'];

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export function getSupabaseStorageConfig() {
  const supabaseUrl = env('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const supabaseKey = env('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY');
  const blobToken = env('BLOB_READ_WRITE_TOKEN');

  return {
    supabaseUrl,
    supabaseKey,
    blobToken,
    hasSupabase: Boolean(supabaseUrl && supabaseKey),
    hasBlob: Boolean(blobToken),
  };
}

let supabaseClient = null;
let supabaseClientKey = '';

function getSupabaseStorageClient() {
  const cfg = getSupabaseStorageConfig();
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
    console.warn('[SupabaseStorage] Failed to init client:', err?.message);
    return null;
  }
}

/**
 * Garante que os buckets existam (best-effort; ignora se já existirem).
 */
export async function ensureBuckets() {
  const supabase = getSupabaseStorageClient();
  if (!supabase) return { ok: false, skipped: true, reason: 'Supabase Storage não configurado.' };

  for (const bucket of [...BUCKETS, ...PRIVATE_BUCKETS]) {
    try {
      const { data: buckets } = await supabase.storage.listBuckets();
      const exists = (buckets || []).some((b) => b.name === bucket);
      if (!exists) {
        await supabase.storage.createBucket(bucket, { public: !PRIVATE_BUCKETS.includes(bucket) });
        console.log(`[SupabaseStorage] Bucket criado: ${bucket}`);
      }
    } catch (err) {
      // Bucket pode já existir; ignore erros de duplicidade.
      console.warn(`[SupabaseStorage] Bucket ${bucket} já existe ou não pôde ser criado:`, err?.message);
    }
  }
  return { ok: true, buckets: [...BUCKETS, ...PRIVATE_BUCKETS] };
}

/**
 * Faz upload de um buffer para o Supabase Storage e retorna a URL pública.
 */
export async function uploadToSupabaseStorage(params) {
  const { bucket, path, buffer, contentType } = params;
  const supabase = getSupabaseStorageClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase Storage não configurado.' };
  }

  try {
    const { error } = await supabase.storage.from(bucket).upload(path, buffer, {
      contentType,
      upsert: true,
    });
    if (error) {
      return { ok: false, error: `Supabase Storage: ${error.message}` };
    }

    const { data } = supabase.storage.from(bucket).getPublicUrl(path);
    return { ok: true, publicUrl: data.publicUrl, path };
  } catch (err) {
    return { ok: false, error: `Supabase Storage: ${err?.message || err}` };
  }
}

/**
 * Remove um arquivo do Supabase Storage.
 */
export async function deleteFromSupabaseStorage(params) {
  const { bucket, path } = params;
  const supabase = getSupabaseStorageClient();
  if (!supabase) {
    return { ok: false, error: 'Supabase Storage não configurado.' };
  }

  try {
    const { error } = await supabase.storage.from(bucket).remove([path]);
    if (error) return { ok: false, error: `Supabase Storage: ${error.message}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Supabase Storage: ${err?.message || err}` };
  }
}

export { BUCKETS };

/** URL temporária assinada (bucket privado). */
export async function createSignedStorageUrl(bucket, path, expiresInSeconds) {
  const supabase = getSupabaseStorageClient();
  if (!supabase) return { ok: false, error: 'Supabase Storage não configurado.' };
  try {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expiresInSeconds);
    if (error || !data?.signedUrl) return { ok: false, error: error?.message || 'sem signedUrl' };
    return { ok: true, signedUrl: data.signedUrl };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/** Copia objeto de um bucket para outro (ex.: pdfs público -> pdfs-private). */
export async function copyToPrivateBucket(fromBucket, fromPath, toBucket, toPath) {
  const supabase = getSupabaseStorageClient();
  if (!supabase) return { ok: false, error: 'Supabase Storage não configurado.' };
  try {
    await ensureBuckets();
    const { data, error } = await supabase.storage.from(fromBucket).download(fromPath);
    if (error || !data) return { ok: false, error: error?.message || 'download falhou' };
    const buffer = Buffer.from(await data.arrayBuffer());
    const up = await supabase.storage.from(toBucket).upload(toPath, buffer, { contentType: 'application/pdf', upsert: true });
    if (up.error) return { ok: false, error: up.error.message };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}
