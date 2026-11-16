/**
 * Segurança de URL para prevenção de SSRF (Server-Side Request Forgery).
 *
 * O X1 GHOST faz scraping de páginas concorrentes informadas pelo vendedor.
 * Sem proteção, um usuário mal-intencionado (ou um link errado) poderia fazer
 * o servidor acessar recursos internos (localhost, metadados da nuvem, IPs
 * privados, serviços internos da empresa) e expor dados sensíveis.
 *
 * Regras aplicadas:
 *   - Somente http:// ou https://
 *   - Bloqueia IPs privados (RFC 1918), loopback, link-local e multicast
 *   - Bloqueia hostnames que resolvem para endereços proibidos
 *   - Bloqueia URLs com credenciais embutidas (user:pass@host)
 *   - Limita tamanho da resposta e tempo de espera
 */

const BLOCKED_HOST_PATTERNS = [
  // Loopback
  /^localhost$/i,
  /^localhost\.\d+$/i,
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^\[::1\]$/i,
  /^::1$/i,
  /^\[0:0:0:0:0:0:0:1\]$/i,
  // Link-local (APIPA / IPv6 link-local)
  /^169\.254\.\d{1,3}\.\d{1,3}$/,
  /^\[fe80:/i,
  /^fe80:/i,
  // IPv4 privado (RFC 1918)
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3}$/,
  /^192\.168\.\d{1,3}\.\d{1,3}$/,
  // Multicast / reservado
  /^224\./i,
  /^240\./i,
  /^0\.0\.0\.0$/,
  /^\[::\]$/i,
  /^::$/i,
];

const ALLOWED_PROTOCOLS = ['http:', 'https:'];

const MAX_RESPONSE_BYTES = 2_000_000; // 2 MB
const FETCH_TIMEOUT_MS = 15_000; // 15 s

export function isBlockedHost(hostname) {
  if (!hostname || typeof hostname !== 'string') return true;

  const h = hostname.trim().toLowerCase();

  // IPv6 entre colchetes (ex: [::1]) ou IPv6 puro (ex: ::1) — new URL() retorna sem colchetes.
  let ipToCheck = h;
  if (h.startsWith('[')) {
    const closing = h.indexOf(']');
    ipToCheck = closing > 0 ? h.slice(1, closing) : h;
  } else if (h.includes(':')) {
    // IPv6 sem colchetes: usar diretamente (não fazer split por ':').
    ipToCheck = h;
  } else {
    // IPv4 ou hostname: remove porta se houver (ex: exemplo.com:8080).
    ipToCheck = h.split(':')[0];
  }

  for (const pattern of BLOCKED_HOST_PATTERNS) {
    if (pattern.test(ipToCheck)) return true;
  }

  return false;
}

/**
 * Valida e sanitiza uma URL antes de qualquer fetch externo.
 * @returns {valid: boolean, url?: string, reason?: string}
 */
export function validateUrlForScrape(input) {
  if (!input || typeof input !== 'string') {
    return { valid: false, reason: 'URL é obrigatória.' };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return { valid: false, reason: 'URL não pode estar vazia.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'URL inválida.' };
  }

  if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
    return { valid: false, reason: 'Somente URLs http:// e https:// são permitidas.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'URLs com credenciais embutidas (user:pass@) são proibidas.' };
  }

  if (isBlockedHost(parsed.hostname)) {
    return { valid: false, reason: 'Acesso a endereços internos/locais é proibido (proteção SSRF).' };
  }

  return { valid: true, url: parsed.toString() };
}

/**
 * Faz fetch de uma URL com proteção SSRF, limite de tamanho e timeout.
 * Lança erro claro em caso de falha ou conteúdo bloqueado.
 */
export async function safeFetch(urlString, options = {}) {
  const validation = validateUrlForScrape(urlString);
  if (!validation.valid || !validation.url) {
    const err = new Error(validation.reason || 'URL bloqueada por política de segurança.');
    err.statusCode = 400;
    err.code = 'SSRF_BLOCKED';
    throw err;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    options.timeoutMs || FETCH_TIMEOUT_MS
  );

  try {
    const maxRedirects = options.maxRedirects ?? 5;
    let currentUrl = validation.url;
    let response;

    for (let redirects = 0; ; redirects += 1) {
      response = await fetch(currentUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        },
        redirect: 'manual',
      });

      if (![301, 302, 303, 307, 308].includes(response.status)) break;

      const location = response.headers.get('location');
      if (!location) break;
      if (redirects >= maxRedirects) {
        throw new Error(`O site excedeu o limite de ${maxRedirects} redirecionamentos.`);
      }

      const redirectUrl = new URL(location, currentUrl).toString();
      const redirectValidation = validateUrlForScrape(redirectUrl);
      if (!redirectValidation.valid || !redirectValidation.url) {
        const err = new Error(
          redirectValidation.reason || 'Redirecionamento para URL bloqueada por segurança.'
        );
        err.statusCode = 400;
        err.code = 'SSRF_BLOCKED';
        throw err;
      }

      await response.body?.cancel();
      currentUrl = redirectValidation.url;
    }

    if (!response.ok) {
      throw new Error(`Servidor retornou HTTP ${response.status} para ${currentUrl}`);
    }

    const contentLength = response.headers.get('content-length');
    if (contentLength && Number(contentLength) > (options.maxBytes || MAX_RESPONSE_BYTES)) {
      throw new Error(`Resposta excede o tamanho máximo permitido (${options.maxBytes || MAX_RESPONSE_BYTES} bytes).`);
    }

    // Lê o corpo em chunks para respeitar o limite de bytes mesmo sem content-length.
    const chunks = [];
    let totalBytes = 0;
    const maxBytes = options.maxBytes || MAX_RESPONSE_BYTES;

    if (!response.body) {
      throw new Error('Não foi possível ler o corpo da resposta.');
    }

    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          throw new Error(`Resposta excede o tamanho máximo permitido (${maxBytes} bytes).`);
        }
      }
    }

    const buffer = Buffer.concat(chunks, totalBytes);
    const html = buffer.toString('utf-8', 0, totalBytes);

    return {
      url: currentUrl,
      status: response.status,
      contentType: response.headers.get('content-type') || 'text/html',
      html,
      sizeBytes: totalBytes,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error(`Tempo esgotado ao acessar ${validation.url}.`);
      timeoutErr.statusCode = 504;
      timeoutErr.code = 'FETCH_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}
