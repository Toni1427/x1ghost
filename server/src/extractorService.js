import { GoogleGenerativeAI } from '@google/generative-ai';

/**
 * Domínios placeholder/de exemplo que JAMAIS podem ser aprovados como checkout.
 * Links assim já vazaram do mock para o chat real e redirecionaram o comprador
 * para página de propaganda (domínio parquinhoado). Bloqueio no backend garante
 * que mesmo se o frontend enviar lixo, o card "Oferta aprovada" não aparece.
 */
const BLOCKED_PAYMENT_HOSTS = new Set([
  'seuproduto.com',
  'www.seuproduto.com',
  'seucheckout.com',
  'www.seucheckout.com',
  'seupagamento.com',
  'www.seupagamento.com',
  'example.com',
  'www.example.com',
  'example.org',
  'example.net',
  'test.com',
  'localhost',
]);

const BLOCKED_PAYMENT_HOST_SUFFIXES = ['.example', '.local', '.test', '.invalid', '.localhost'];

/**
 * Validação rigorosa de link de pagamento no backend
 */
export function validateBackendPaymentUrl(url) {
  if (!url || typeof url !== 'string' || !url.trim()) {
    return { isValid: true, isHttps: false, cleanUrl: '' };
  }

  const clean = url.trim();
  const lower = clean.toLowerCase();

  // Bloqueia esquemas perigosos
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return {
      isValid: false,
      isHttps: false,
      error: 'Protocolo de URL inseguro ou proibido (ex: javascript:).',
      cleanUrl: '',
    };
  }

  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        isValid: false,
        isHttps: false,
        error: 'O link de pagamento deve utilizar http:// ou https://',
        cleanUrl: '',
      };
    }
    const host = parsed.hostname.toLowerCase();
    if (BLOCKED_PAYMENT_HOSTS.has(host) || BLOCKED_PAYMENT_HOST_SUFFIXES.some((sfx) => host.endsWith(sfx))) {
      return {
        isValid: false,
        isHttps: false,
        error: 'Domínio placeholder/de exemplo não é um checkout real. Cadastre o link de pagamento oficial do vendedor.',
        cleanUrl: '',
      };
    }
    return {
      isValid: true,
      isHttps: parsed.protocol === 'https:',
      cleanUrl: clean,
    };
  } catch {
    return {
      isValid: false,
      isHttps: false,
      error: 'Formato de URL inválido.',
      cleanUrl: '',
    };
  }
}

/**
 * Extração determinística de fallback (sem depender exclusivamente da IA)
 */
function deterministicExtraction(rawText, productName) {
  const text = rawText || '';
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

  const missing = [];

  // Checagem de preço explícito (prioriza menções com R$, $, €, "reais", "preço" ou valores formatados)
  const explicitPriceRegex = /(?:preço\s*[:=]?\s*)?(?:R\$\s*|\$|€)\s*\d{1,5}(?:[.,]\d{2})?(?:\s*(?:reais|usd|eur|à\s*vista|parcelado))?/i;
  const wordPriceRegex = /\b\d{1,5}(?:[.,]\d{2})?\s*reais\b/i;
  const anyPriceMatch = text.match(explicitPriceRegex) || text.match(wordPriceRegex);
  const hasPrice = Boolean(anyPriceMatch);
  if (!hasPrice) {
    missing.push('Preço ou condições de pagamento não informados explicitamente.');
  }

  // Checagem de garantia
  const hasGuarantee = /garanti|devolu|reembols|7\s*dias|30\s*dias/i.test(text);
  if (!hasGuarantee) {
    missing.push('Garantia ou política de reembolso não informada.');
  }

  // Checagem de entrega
  const hasDelivery = /entrega|acesso|imediato|envio|download|plataforma|e-mail/i.test(text);
  if (!hasDelivery) {
    missing.push('Forma ou prazo de entrega não informados.');
  }

  return {
    product_name: productName || 'Produto não especificado',
    description: lines.slice(0, 2).join(' ') || '',
    target_audience: 'Público interessado na solução',
    benefits: lines.filter((l) => l.startsWith('•') || l.startsWith('-') || l.startsWith('*')),
    differentials: [],
    pricing: {
      cash_price: hasPrice && anyPriceMatch ? anyPriceMatch[0].trim() : undefined,
    },
    payment_conditions: [],
    delivery: hasDelivery ? 'Conforme descrito nas informações' : undefined,
    guarantee: hasGuarantee ? 'Garantia mencionada nas informações' : undefined,
    refund_policy: undefined,
    faqs: [],
    tone_of_voice: 'Profissional, acolhedor e direto',
    commercial_restrictions: [],
    missing_info: missing,
    conflicts: [],
  };
}

/**
 * Extrai e estrutura as informações comerciais do produto usando Gemini (ou fallback).
 * Valida a saída estritamente no servidor.
 */
export async function extractStructuredProductInfo(rawText, productName, apiKey) {
  if (!rawText || !rawText.trim()) {
    return {
      structuredData: {
        product_name: productName || '',
        missing_info: ['Nenhuma informação do produto foi fornecida ainda.'],
        conflicts: [],
      },
      validationStatus: 'missing_critical',
      conflicts: [],
      missingInfo: ['Texto de informações está vazio.'],
    };
  }

  // Fallback se não houver chave de API
  if (!apiKey) {
    const fallbackData = deterministicExtraction(rawText, productName);
    return {
      structuredData: fallbackData,
      validationStatus: fallbackData.conflicts.length > 0 ? 'has_conflicts' : 'valid',
      conflicts: fallbackData.conflicts,
      missingInfo: fallbackData.missing_info,
    };
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      generationConfig: {
        temperature: 0.1, // Alta precisão determinística
        responseMimeType: 'application/json',
      },
    });

    const prompt = `Você é um validador e extrator rigoroso de informações de produtos comerciais para atendimento em chat.
Analise com extrema precisão o seguinte texto fornecido pelo vendedor sobre o produto "${productName || 'Produto'}":

"""
${rawText.substring(0, 8000)}
"""

Regras rigorosas:
1. Extraia APENAS o que foi expressamente declarado. NUNCA invente preços, garantias, bônus ou condições.
2. Informação ausente DEVE constar na lista "missing_info".
3. Se houver contradições relevantes (ex: dois preços à vista conflitantes), liste em "conflicts".
4. Retorne OBRIGATORIAMENTE um JSON com esta estrutura:
{
  "product_name": "string",
  "description": "string",
  "target_audience": "string",
  "benefits": ["string"],
  "differentials": ["string"],
  "pricing": {
    "cash_price": "string ou null",
    "installments": "string ou null",
    "currency": "string ou null",
    "offers": ["string"]
  },
  "payment_conditions": ["string"],
  "delivery": "string ou null",
  "guarantee": "string ou null",
  "refund_policy": "string ou null",
  "faqs": [{"question": "string", "answer": "string"}],
  "tone_of_voice": "string",
  "commercial_restrictions": ["string"],
  "missing_info": ["string"],
  "conflicts": ["string"]
}`;

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Timeout na extração estruturada do Gemini')), 12000)
    );

    const result = await Promise.race([model.generateContent(prompt), timeoutPromise]);
    const responseText = result.response.text();
    const parsed = JSON.parse(responseText);

    const conflicts = Array.isArray(parsed.conflicts) ? parsed.conflicts : [];
    const missingInfo = Array.isArray(parsed.missing_info) ? parsed.missing_info : [];

    let status = 'valid';
    if (conflicts.length > 0) {
      status = 'has_conflicts';
    }

    return {
      structuredData: parsed,
      validationStatus: status,
      conflicts,
      missingInfo,
    };
  } catch (err) {
    console.warn('[ExtractorService] Erro ou timeout no Gemini, usando extração determinística:', err.message);
    const fallbackData = deterministicExtraction(rawText, productName);
    return {
      structuredData: fallbackData,
      validationStatus: 'valid',
      conflicts: [],
      missingInfo: fallbackData.missing_info,
    };
  }
}
