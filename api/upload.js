import { put } from '@vercel/blob';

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

    console.log(`[Vercel Blob Upload] Enviando "${pathname}" (${buffer.length} bytes)...`);

    // Put directly into Vercel Blob (exclusive cloud storage, zero local fs)
    const putOptions = {
      access: 'public',
      contentType: contentType || (isImage ? 'image/png' : isAudio ? 'audio/mpeg' : 'application/pdf'),
    };

    if (token) {
      putOptions.token = token;
    }

    const blob = await put(pathname, buffer, putOptions);

    console.log(`[Vercel Blob Upload] Sucesso: ${blob.url}`);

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
  } catch (error) {
    console.error('[API /api/upload Error]:', error);
    return res.status(500).json({
      error: error.message || 'Falha ao processar upload no Vercel Blob.',
      hint: !process.env.BLOB_READ_WRITE_TOKEN
        ? 'Verifique se a variável BLOB_READ_WRITE_TOKEN está configurada no painel da Vercel (Storage -> Blob).'
        : undefined,
    });
  }
}
