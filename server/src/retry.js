/**
 * Retry com backoff para operações de rede instáveis.
 *
 * Contexto: em 08/12/2026 a Supabase falhou de forma intermitente a partir das
 * funções da Vercel (`TypeError: fetch failed` — DNS/conexão), enquanto a mesma
 * chamada funcionava da máquina local. Sem retry, "Salvar Checkout e Publicar"
 * devolvia 503 e o dono perdia a publicação.
 *
 * Só repetimos erros de rede/timeout (não erros de regra/validação), para não
 * insistir em operações que vão falhar de novo (ex.: constraint do Postgres).
 */

const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableError(error) {
  if (!error) return false;
  const code = error.code || error.cause?.code || error.errno;
  if (code && RETRYABLE_CODES.has(String(code))) return true;
  const message = String(error.message || error.cause?.message || '');
  if (/fetch failed|network|socket hang up|timed? ?out|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i.test(message)) {
    return true;
  }
  // 5xx do Postgres/PostgREST: indisponibilidade passageira.
  const status = error.status || error.statusCode || error.cause?.status;
  if (typeof status === 'number' && status >= 500 && status < 600) return true;
  return false;
}

/**
 * Executa `fn` repetindo em falhas transitórias de rede.
 *
 * @param {() => Promise<any>} fn
 * @param {{ attempts?: number, baseDelayMs?: number, label?: string }} options
 */
export async function withRetry(fn, options = {}) {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 400);
  const label = options.label ? `[${options.label}] ` : '';

  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const canRetry = attempt < attempts && isRetryableError(error);
      if (!canRetry) throw error;
      const delay = baseDelayMs * 2 ** (attempt - 1);
      console.warn(
        `${label}Falha transitória (tentativa ${attempt}/${attempts}): ${error?.message || error}. Repetindo em ${delay}ms.`
      );
      await sleep(delay);
    }
  }
  throw lastError;
}
