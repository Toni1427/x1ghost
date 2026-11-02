import type { FlowConfig, StructuredProductData } from '../types/index.ts';

/**
 * Validação rigorosa de URL de pagamento
 * - Apenas esquemas HTTP/HTTPS são permitidos
 * - Bloqueio de esquemas perigosos (javascript:, data:, vbscript:, etc.)
 */
export function validatePaymentLink(url: string | undefined | null): {
  isValid: boolean;
  isHttps: boolean;
  error?: string;
} {
  if (!url || !url.trim()) {
    return { isValid: true, isHttps: false }; // Opcional
  }

  const clean = url.trim();

  // Bloqueio explícito de protocolos maliciosos
  const lower = clean.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return {
      isValid: false,
      isHttps: false,
      error: 'Protocolo de URL inválido ou inseguro. Use https://',
    };
  }

  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        isValid: false,
        isHttps: false,
        error: 'O link de pagamento deve iniciar com http:// ou https://',
      };
    }
    return {
      isValid: true,
      isHttps: parsed.protocol === 'https:',
    };
  } catch {
    return {
      isValid: false,
      isHttps: false,
      error: 'Formato de link inválido. Exemplo: https://checkout.exemplo.com/seu-produto',
    };
  }
}

/**
 * Migração idempotente de dados antigos da IA vendedora.
 * Preserva o preço antigo caso não esteja no texto principal.
 * Não duplica trechos se executada múltiplas vezes.
 */
export function migrateLegacyAgentData(flow: Partial<FlowConfig>): {
  updatedPrompt: string;
  updatedProductName: string;
  updatedPrice: string;
  updatedCheckoutLink: string;
  migrated: boolean;
} {
  let prompt = (flow.autonomous_prompt || '').trim();
  const oldPrice = (flow.autonomous_product_price || '').trim();
  const productName = (flow.autonomous_product_name || 'Meu Produto').trim();
  const checkoutLink = (flow.autonomous_checkout_link || '').trim();

  let migrated = false;

  // Se existe preço antigo configurado e o preço não está no texto do produto
  if (oldPrice && !prompt.includes(oldPrice)) {
    const priceMarker = `Preço e condições informadas: ${oldPrice}`;
    if (!prompt.includes(priceMarker)) {
      prompt = prompt ? `${prompt}\n\n${priceMarker}` : priceMarker;
      migrated = true;
    }
  }

  return {
    updatedPrompt: prompt,
    updatedProductName: productName,
    updatedPrice: oldPrice,
    updatedCheckoutLink: checkoutLink,
    migrated,
  };
}

/**
 * Verificação suave de consistência entre o Nome do Produto e o texto principal.
 * Não substitui silenciosamente o nome cadastrado.
 */
export function checkProductNameConsistency(
  productName: string,
  promptText: string
): { hasInconsistency: boolean; warning?: string } {
  if (!productName.trim() || !promptText.trim()) {
    return { hasInconsistency: false };
  }

  const pLower = productName.trim().toLowerCase();
  const textLower = promptText.toLowerCase();

  // Stopwords e termos genéricos de produto que não caracterizam especificidade
  const stopWords = new Set([
    'curso', 'guia', 'mentoria', 'treinamento', 'metodo', 'método', 'ebook', 'livro',
    'plano', 'programa', 'manual', 'servico', 'serviço', 'para', 'com', 'seu', 'sua',
    'de', 'da', 'do', 'das', 'dos', 'em', 'um', 'uma', 'como', 'mais'
  ]);

  const words = pLower
    .split(/[\s,.-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 3 && !stopWords.has(w));

  if (words.length > 0 && promptText.length > 60) {
    const mentionsAnyWord = words.some((w) => textLower.includes(w));
    if (!mentionsAnyWord) {
      return {
        hasInconsistency: true,
        warning: `Aviso: O texto principal não parece mencionar o nome "${productName}". Verifique se o nome do produto corresponde ao que está sendo descrito.`,
      };
    }
  }

  return { hasInconsistency: false };
}
