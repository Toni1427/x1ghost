import { put } from '@vercel/blob';
import { uploadToSupabaseStorage, getSupabaseStorageConfig, ensureBuckets, createSignedStorageUrl } from '../server/src/supabaseStorage.js';
import { authenticateSeller } from '../server/src/clerkAuth.js';

/**
 * Upload de arquivos (áudio, imagem, PDF) para o funil.
 *
 * Prioridade:
 *   1. Supabase Storage (quando SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY configurados) — produção.
 *   2. Vercel Blob (quando BLOB_READ_WRITE_TOKEN configurado) — produção/fallback.
 *   3. Memória (Map) — desenvolvimento/local, sem token.
 *
 * Nunca grava no sistema de arquivos local do servidor (Vercel é serverless).
 * Nunca falha silenciosamente.
 */

const memoryStore = new Map();

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '15mb',
    },
  },
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-user-id, Authorization'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Upload é ferramenta do vendedor (foto, áudio, PDF): exige crachá válido.
  const auth = await authenticateSeller(req, req.headers?.['x-user-id']);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  try {
    const { filename, base64, contentType = 'application/octet-stream', size } = req.body || {};

    if (!base64 || !filename) {
      return res.status(400).json({ error: 'Arquivo inválido. filename e base64 são obrigatórios.' });
    }

    // Determine type: image, audio, or document
    const isImage = contentType.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(filename);
    const isAudio = contentType.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|weba)$/i.test(filename);
    const folder = isImage ? 'avatars' : isAudio ? 'audios' : 'pdfs-private';

    let cleanFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!isImage && !isAudio && !cleanFilename.toLowerCase().endsWith('.pdf')) {
      cleanFilename += '.pdf';
    }

    const buffer = Buffer.from(base64, 'base64');
    const pathname = `${folder}/${Date.now()}_${cleanFilename}`;
    const token = process.env.BLOB_READ_WRITE_TOKEN;
    const supabaseCfg = getSupabaseStorageConfig();

    const putOptions = {
      access: 'public',
      contentType: contentType || (isImage ? 'image/png' : isAudio ? 'audio/mpeg' : 'application/pdf'),
    };

    // 1. Supabase Storage (prioridade em produção)
    if (supabaseCfg.hasSupabase) {
      // Garante que os buckets existam antes de tentar enviar
      const bucketsResult = await ensureBuckets();
      console.log('[Upload] ensureBuckets:', bucketsResult);

      try {
        const uploaded = await uploadToSupabaseStorage({
          bucket: folder,
          path: pathname,
          buffer,
          contentType: putOptions.contentType,
        });
        if (uploaded.ok) {
          // PDF de entrega fica em bucket privado: o painel guarda a URL
          // assinada e a entrega gera uma nova a cada pedido (7 dias).
          let fileUrl = uploaded.publicUrl;
          if (folder === 'pdfs-private') {
            const signed = await createSignedStorageUrl(folder, pathname, 7 * 24 * 60 * 60);
            if (signed.ok) fileUrl = signed.signedUrl;
          }
          console.log(`[Upload] Sucesso (Supabase Storage): ${folder}/${pathname}`);
          return res.status(200).json({
            success: true,
            url: fileUrl,
            downloadUrl: fileUrl,
            pathname: uploaded.path,
            filename: cleanFilename,
            size: buffer.length,
            provider: 'supabase-storage',
            type: isImage ? 'image' : isAudio ? 'audio' : 'pdf',
          });
        }
        console.warn(`[Upload] Supabase Storage falhou: ${uploaded.error}. Tentando Vercel Blob...`);
      } catch (err) {
        console.warn('[Upload] Supabase Storage exceção:', err?.message);
      }
    }

    // 2. Vercel Blob (fallback)
    if (token) {
      putOptions.token = token;
      const blob = await put(pathname, buffer, putOptions);
      console.log(`[Upload] Sucesso (Vercel Blob): ${blob.url}`);
      return res.status(200).json({
        success: true,
        url: blob.url,
        downloadUrl: blob.downloadUrl || blob.url,
        pathname: blob.pathname,
        filename: cleanFilename,
        size: buffer.length,
        provider: 'vercel-blob',
        type: isImage ? 'image' : isAudio ? 'audio' : 'pdf',
      });
    }

    // Fallback para desenvolvimento sem BLOB_READ_WRITE_TOKEN.
    const blob = new Blob([buffer], { type: putOptions.contentType });
    const localUrl = URL.createObjectURL(blob);
    memoryStore.set(pathname, {
      url: localUrl,
      buffer,
      contentType: putOptions.contentType,
      filename: cleanFilename,
      size: buffer.length,
    });

    console.log(`[Upload] Sucesso (memória local): ${localUrl}`);

    return res.status(200).json({
      success: true,
      url: localUrl,
      downloadUrl: localUrl,
      pathname,
      filename: cleanFilename,
      size: buffer.length,
      provider: 'memory-local',
      type: isImage ? 'image' : isAudio ? 'audio' : 'pdf',
      warning: 'Arquivo armazenado apenas em memória local (desenvolvimento). Configure BLOB_READ_WRITE_TOKEN para persistência durável.',
    });
  } catch (error) {
    console.error('[API /api/upload Error]:', error);
    return res.status(500).json({
      error: error.message || 'Falha ao processar upload.',
      hint: !process.env.BLOB_READ_WRITE_TOKEN
        ? 'Configure BLOB_READ_WRITE_TOKEN no painel da Vercel (Storage -> Blob) para uploads em produção.'
        : undefined,
    });
  }
}
