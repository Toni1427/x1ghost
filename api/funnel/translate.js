import { GoogleGenerativeAI } from '@google/generative-ai';
import { checkRateLimit } from '../../server/src/rateLimiter.js';
import { verifyUserSubscription } from '../../server/src/clerkService.js';

export function computeContentHash(text) {
  let hash = 0;
  for (let i = 0; i < (text || '').length; i++) {
    const char = text.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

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

  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  const userId = req.headers['x-user-id'] || req.body?.userId;
  const rateLimitKey = userId ? `user:translate:${userId}` : `ip:translate:${clientIp}`;
  const rateStatus = checkRateLimit(rateLimitKey, 10, 60000);

  if (!rateStatus.allowed) {
    return res.status(429).json({
      error: 'Limite de traduções por minuto excedido. Aguarde 1 minuto.',
      retryAfter: rateStatus.resetInSeconds,
    });
  }

  if (userId) {
    const sub = await verifyUserSubscription(userId);
    if (!sub.active) {
      return res.status(403).json({
        error: 'Assinatura inativa ou cancelada. Acesso bloqueado.',
      });
    }
  }

  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GOOGLE_API_KEY is not configured in server environment' });
  }

  try {
    const { nodes = {}, sourceLang = 'pt', targetLang = 'en' } = req.body || {};

    const validLangs = ['pt', 'en', 'es'];
    if (!validLangs.includes(sourceLang) || !validLangs.includes(targetLang)) {
      return res.status(400).json({ error: 'Idiomas inválidos. Suportados: pt, en, es.' });
    }

    if (sourceLang === targetLang) {
      return res.status(400).json({ error: 'Idioma de origem e destino devem ser diferentes.' });
    }

    const itemsToTranslate = {};
    let fullSourceText = '';

    for (const [nodeId, node] of Object.entries(nodes)) {
      const contentText = node.content?.[sourceLang];
      const textAlt = node.textAlternative?.[sourceLang];
      const btnText = node.checkoutOffer?.buttonText?.[sourceLang];

      if (contentText && contentText.trim()) {
        itemsToTranslate[`${nodeId}__content`] = contentText.trim();
        fullSourceText += contentText.trim() + ' ';
      }
      if (textAlt && textAlt.trim()) {
        itemsToTranslate[`${nodeId}__textAlt`] = textAlt.trim();
        fullSourceText += textAlt.trim() + ' ';
      }
      if (btnText && btnText.trim()) {
        itemsToTranslate[`${nodeId}__btnText`] = btnText.trim();
        fullSourceText += btnText.trim() + ' ';
      }
    }

    if (Object.keys(itemsToTranslate).length === 0) {
      return res.status(200).json({
        success: true,
        translatedNodes: nodes,
        message: 'Nenhum texto para traduzir nas etapas cadastradas.',
        translationMeta: {
          sourceLang,
          autoTranslated: true,
          updatedAt: new Date().toISOString(),
          sourceHash: computeContentHash(''),
          needsReview: false,
        },
      });
    }

    const targetLangNames = {
      pt: 'Português',
      en: 'Inglês (English)',
      es: 'Espanhol (Español)',
    };
    const sourceLangNames = {
      pt: 'Português',
      en: 'Inglês (English)',
      es: 'Espanhol (Español)',
    };

    const prompt = `Você é um tradutor comercial profissional e neutro para o funil de vendas X1 GHOST.
Sua tarefa é traduzir mensagens de atendimento e legendas do idioma ${sourceLangNames[sourceLang]} para ${targetLangNames[targetLang]}.

DIRETRIZES OBRIGATÓRIAS:
1. Traduza de forma natural, mantendo a formatação WhatsApp (ex: *negrito*).
2. NUNCA altere ou traduza URLs, links de pagamento, parâmetros ou e-mails.
3. NUNCA altere nomes de produtos, nomes próprios ou marcas comerciais.
4. NUNCA altere valores numéricos, preços ou moedas.
5. NUNCA crie benefícios, garantias ou urgências adicionais.
6. Retorne EXCLUSIVAMENTE um objeto JSON válido onde as chaves são idênticas às de entrada e os valores são as traduções fiéis.

Dicionário de entrada:
${JSON.stringify(itemsToTranslate, null, 2)}`;

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelCandidates = ['gemini-2.5-flash', 'gemini-1.5-flash'];
    let translatedMap = null;
    let lastError = null;

    for (const modelName of modelCandidates) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2,
          },
        });
        const result = await model.generateContent(prompt);
        const text = result.response.text();
        translatedMap = JSON.parse(text);
        if (translatedMap && typeof translatedMap === 'object') break;
      } catch (err) {
        lastError = err;
        console.warn(`Translation model ${modelName} failed, trying next:`, err.message);
      }
    }

    if (!translatedMap) {
      throw lastError || new Error('Falha ao processar tradução com IA');
    }

    // Aplica as traduções nos nós
    const translatedNodes = JSON.parse(JSON.stringify(nodes));

    for (const [nodeId, node] of Object.entries(translatedNodes)) {
      if (translatedMap[`${nodeId}__content`]) {
        if (!node.content) node.content = { pt: '', en: '', es: '' };
        node.content[targetLang] = translatedMap[`${nodeId}__content`];
      }
      if (translatedMap[`${nodeId}__textAlt`]) {
        if (!node.textAlternative) node.textAlternative = { pt: '', en: '', es: '' };
        node.textAlternative[targetLang] = translatedMap[`${nodeId}__textAlt`];
      }
      if (translatedMap[`${nodeId}__btnText`]) {
        if (node.checkoutOffer) {
          if (!node.checkoutOffer.buttonText) {
            node.checkoutOffer.buttonText = { pt: '', en: '', es: '' };
          }
          node.checkoutOffer.buttonText[targetLang] = translatedMap[`${nodeId}__btnText`];
        }
      }
    }

    const sourceHash = computeContentHash(fullSourceText);
    const translationMeta = {
      sourceLang,
      autoTranslated: true,
      updatedAt: new Date().toISOString(),
      sourceHash,
      needsReview: false,
    };

    return res.status(200).json({
      success: true,
      translatedNodes,
      translationMeta,
      message: `Funil traduzido com sucesso para ${targetLangNames[targetLang]}.`,
    });
  } catch (error) {
    console.error('[API /api/funnel/translate Error]:', error);
    return res.status(500).json({
      error: error.message || 'Erro interno ao traduzir funil.',
      hint: 'Você pode editar os textos manualmente caso a tradução automática esteja indisponível.',
    });
  }
}
