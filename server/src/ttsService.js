import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Prepend standard 44-byte WAV header to 16-bit Linear PCM (24kHz Mono)
export function pcmToWav(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  // RIFF chunk
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);

  // fmt subchunk
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // 1 = PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);

  // data subchunk
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

export function sanitizeTtsText(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  let clean = rawText.trim();
  // Strip system prompt instructions if accidentally included or passed in copy
  clean = clean.replace(/^(?:fale em portugu[eê]s|speak in (?:natural )?(?:american )?english|habla en espa[nñ]ol)[^.:;\n]*?(?:voz\s+(?:kore|puck|masculina)|voice\s+(?:kore|puck)|whatsapp\s+audio)[^.:;\n]*[.:;!–—\s-]*/i, '');
  clean = clean.replace(/^(?:fale em portugu[eê]s|speak in|habla en)[^:\n]*:\s*/i, '');
  clean = clean.replace(/^(?:conversational\s+)?whatsapp\s+audio(?:,\s*|\s*|\.\s*)/i, '');
  clean = clean.replace(/^voz\s+(?:kore|puck|masculina)(?:,\s*|\s*|\.\s*)/i, '');
  clean = clean.replace(/^voice\s+(?:kore|puck)(?:,\s*|\s*|\.\s*)/i, '');
  clean = clean.replace(/^[:\-–—\s]+/, '').trim();
  return clean || rawText.trim();
}

export async function generateGeminiAudio(text, apiKey, language = 'pt-BR', nodeId = 'etapa', voiceId = 'Kore', voiceType = 'kore') {
  if (!apiKey) throw new Error('GOOGLE_API_KEY is not defined in .env');

  const isMasculine = voiceType === 'masculina' || voiceId?.toLowerCase() === 'puck' || voiceId?.toLowerCase() === 'masculina';
  const targetGeminiVoice = isMasculine ? 'Puck' : 'Kore';

  // Normalize language code
  let langCode = 'pt-BR';
  const cleanLang = (language || 'pt-BR').toLowerCase();

  if (cleanLang === 'en' || cleanLang.includes('en')) {
    langCode = 'en-US';
  } else if (cleanLang === 'es' || cleanLang.includes('es')) {
    langCode = 'es-ES';
  } else {
    langCode = 'pt-BR';
  }

  // Pass STRICTLY the copy text to Gemini TTS (zero prompt instructions in audio script)
  const cleanText = sanitizeTtsText(text);

  const models = [
    'gemini-2.5-flash-preview-tts',
    'gemini-3.8-flash-tts',
    'gemini-2.0-flash-exp',
    'gemini-2.5-flash',
  ];

  let rawPcm = null;
  let lastError = null;

  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [{ text: cleanText }],
              },
            ],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: targetGeminiVoice,
                  },
                },
                languageCode: langCode,
              },
            },
          }),
        }
      );

      const data = await response.json();

      if (data.candidates && data.candidates[0]?.content?.parts) {
        const audioPart = data.candidates[0].content.parts.find((p) => p.inlineData);
        if (audioPart && audioPart.inlineData?.data) {
          rawPcm = Buffer.from(audioPart.inlineData.data, 'base64');
          console.log(`[TTS SUCCESS] Generated ${langCode} audio using model ${model} with voice Kore! Bytes:`, rawPcm.length);
          break;
        }
      } else if (data.error) {
        lastError = new Error(data.error.message || `Model ${model} returned error`);
        console.warn(`[TTS] Model ${model} failed for ${langCode}:`, data.error.message);
      }
    } catch (err) {
      lastError = err;
      console.warn(`[TTS] Network error on ${model} for ${langCode}:`, err.message);
    }
  }

  if (!rawPcm) {
    throw lastError || new Error(`Não foi possível gerar o áudio em ${langCode} pelo Gemini TTS.`);
  }

  // Convert raw PCM to standard playable WAV
  const wavBuffer = pcmToWav(rawPcm, 24000, 1, 16);
  const durationSeconds = Math.max(1, Math.round(rawPcm.length / (24000 * 2)));

  // Clean nodeId to avoid invalid path chars
  const safeNodeId = (nodeId || 'etapa').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `audio_${safeNodeId}_${langCode}_${Date.now()}.wav`;
  
  const publicAudiosDir = path.resolve(__dirname, '../../public/audios');
  if (!fs.existsSync(publicAudiosDir)) {
    fs.mkdirSync(publicAudiosDir, { recursive: true });
  }

  const filePath = path.join(publicAudiosDir, fileName);
  fs.writeFileSync(filePath, wavBuffer);

  return {
    success: true,
    audioUrl: `/audios/${fileName}`,
    durationSeconds,
    voiceId: targetGeminiVoice,
    voiceName: isMasculine ? 'Masculina - Voz Grave Humanizada' : 'Kore - Feminina Humanizada',
    voice: targetGeminiVoice,
    voiceType: isMasculine ? 'masculina' : 'kore',
    languageCode: langCode,
    language: langCode,
    speakingRate: 1.0,
    pitch: 0,
    volumeGainDb: 0,
    sizeBytes: wavBuffer.length,
  };
}
