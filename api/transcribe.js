import { GoogleGenerativeAI } from '@google/generative-ai';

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
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { base64, mimeType = 'audio/mp3', durationSeconds } = req.body || {};
    if (!base64 || typeof base64 !== 'string') {
      return res.status(400).json({ error: 'base64 audio data is required' });
    }

    // Size limit check: approx base64 size limit (15MB raw = ~20MB base64)
    if (base64.length > 20 * 1024 * 1024) {
      return res.status(400).json({ error: 'Arquivo de áudio excede o limite máximo permitido de 15MB.' });
    }

    const apiKey = process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'GOOGLE_API_KEY is not configured' });
    }

    const cleanMime = (mimeType || 'audio/mp3').split(';')[0].trim().toLowerCase();

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

    const prompt =
      'Você é um transcrevedor de áudio rigoroso e neutro. Transcreva com exatidão as palavras faladas no idioma original (geralmente Português do Brasil). ' +
      'NÃO traduza, NÃO invente palavras, NÃO resuma e NÃO adicione saudações ou comentários. ' +
      'Se o áudio contiver apenas silêncio, ruído ambiente, estática, respiração ou se a fala for completamente inaudível/incompreensível, responda EXATAMENTE e APENAS: [INAUDIVEL].';

    const result = await model.generateContent([
      {
        inlineData: {
          data: base64,
          mimeType: cleanMime,
        },
      },
      prompt,
    ]);

    const rawTranscription = result.response.text().trim();

    // Silence or unintelligible noise detection
    const isUnintelligible =
      !rawTranscription ||
      rawTranscription === '[INAUDIVEL]' ||
      rawTranscription.toLowerCase().includes('[inaudivel]') ||
      rawTranscription.toLowerCase().includes('inaudível') ||
      rawTranscription.length === 0;

    if (isUnintelligible) {
      return res.status(200).json({
        success: true,
        intelligible: false,
        transcription: '',
        message: 'Áudio inaudível, com silêncio ou ruído incompreensível.',
      });
    }

    // Clean transcription
    const cleanTranscription = rawTranscription
      .replace(/^["']|["']$/g, '')
      .replace(/\[INAUDIVEL\]/gi, '')
      .trim();

    return res.status(200).json({
      success: true,
      intelligible: true,
      transcription: cleanTranscription,
      durationSeconds: durationSeconds ? Number(durationSeconds) : undefined,
    });
  } catch (error) {
    console.error('[API /api/transcribe Error]:', error);
    return res.status(500).json({
      success: false,
      intelligible: false,
      error: error.message || 'Erro na transcrição do áudio',
    });
  }
}
