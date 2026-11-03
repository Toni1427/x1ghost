import { put } from '@vercel/blob';

/**
 * Upload de arquivos (áudio, imagem, PDF) para o funil.
 *
 * Prioridade:
 *   1. Vercel Blob (quando BLOB_READ_WRITE_TOKEN está configurado) — produção.
 *   2. Memória (Map) — desenvolvimento/local, sem token. O URL retornado é um
 *      blob: URL local que funciona apenas na sessão atual do navegador.
 *
 * Nunca falha silenciosamente: se não houver nem Blob nem memória, retorna erro claro.
 */

const memoryStore = new Map(); // pathname -> { url, buffer, contentType, filename, size }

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
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { filename, base64, contentType = 'application/octet-stream', size } = req.body || {};

    if (!base64 || !filename) {
      return res.status(400).json({ error: 'Arquivo inválido. filename e base64 são obrigatórios.' });
    }

    // Determine type: image, audio, or document
    const isImage = contentType.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(filename);
    const isAudio = contentType.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|weba)$/i.test(filename);
    const folder = isImage ? 'avatars' : isAudio ? 'audios' : 'pdfs';

    let cleanFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!isImage && !isAudio && !cleanFilename.toLowerCase().endsWith('.pdf')) {
      cleanFilename += '.pdf';
    }

    const buffer = Buffer.from(base64, 'base64');
    const pathname = `${folder}/${Date.now()}_${cleanFilename}`;
    const token = process.env.BLOB_READ_WRITE_TOKEN;

    console.log(`[Upload] Enviando "${pathname}" (${buffer.length} bytes)...`);

    const putOptions = {
      access: 'public',
      contentType: contentType || (isImage ? 'image/png' : isAudio ? 'audio/mpeg' : 'application/pdf'),
    };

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
    // Cria um blob: URL local que funciona no navegador atual.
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
