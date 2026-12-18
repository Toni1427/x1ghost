import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { isTestRun } from './testIsolation.js';

/**
 * Validação do JWT de sessão do Clerk (crachá do vendedor).
 *
 * Antes, as rotas do vendedor confiavam no header `x-user-id` enviado pelo
 * navegador — qualquer pessoa podia fingir ser outro vendedor mandando o id
 * dele. Agora o navegador manda também `Authorization: Bearer <token>` (token
 * de sessão emitido pelo Clerk) e o servidor confere:
 *   1. assinatura RS256 contra as chaves públicas do Clerk (JWKS);
 *   2. emissor (iss) = domínio do Clerk do X1 Ghost;
 *   3. validade (exp/nbf);
 *   4. dono do token (sub) = id que a rota vai usar.
 * Sem token válido, rota de vendedor responde 401. Rotas públicas do comprador
 * (chat do link /c/<slug>, pedido, comprovante) NÃO passam por aqui.
 */

const DEFAULT_ISSUER = 'https://clerk.x1ghost.com';
const CLOCK_SKEW_SECONDS = 60;

let jwksCache = { url: '', keys: null, fetchedAt: 0 };
const JWKS_TTL_MS = 60 * 60 * 1000;

export function clerkIssuer(env = process.env) {
  const explicit = String(env.CLERK_ISSUER || '').trim();
  if (explicit) return explicit.replace(/\/$/, '');
  // A publishable key do Clerk codifica o host do frontend API em base64
  // (ex.: pk_live_<base64 de "clerk.x1ghost.com$">). Se ela estiver no
  // ambiente do servidor, o emissor sai dela; senão, o domínio oficial.
  const pk = String(env.VITE_CLERK_PUBLISHABLE_KEY || env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || '');
  const encoded = pk.replace(/^pk_(live|test)_/, '');
  if (encoded && encoded !== pk) {
    try {
      const host = Buffer.from(encoded, 'base64').toString('utf8').replace(/\$$/, '');
      if (/^[a-z0-9.-]+$/i.test(host)) return `https://${host}`;
    } catch {
      /* cai no padrão */
    }
  }
  return DEFAULT_ISSUER;
}

function base64UrlToBuffer(value) {
  return Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function decodeJsonPart(part) {
  return JSON.parse(base64UrlToBuffer(part).toString('utf8'));
}

async function loadJwks(jwksUrl, fetchImpl, force = false) {
  const now = Date.now();
  if (!force && jwksCache.url === jwksUrl && jwksCache.keys && now - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const res = await fetchImpl(jwksUrl);
  if (!res || !res.ok) throw new Error(`JWKS HTTP ${res ? res.status : 'sem resposta'}`);
  const body = await res.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  jwksCache = { url: jwksUrl, keys, fetchedAt: now };
  return keys;
}

/**
 * Verifica um JWT do Clerk. Retorna { ok, userId } ou { ok:false, reason }.
 * `options` permite injetar JWKS/fetch/relógio nos testes.
 */
export async function verifyClerkToken(token, options = {}) {
  try {
    if (!token || typeof token !== 'string') return { ok: false, reason: 'token ausente' };
    const parts = token.split('.');
    if (parts.length !== 3) return { ok: false, reason: 'token malformado' };

    const header = decodeJsonPart(parts[0]);
    const payload = decodeJsonPart(parts[1]);
    if (header.alg !== 'RS256') return { ok: false, reason: 'algoritmo não aceito' };
    if (!header.kid) return { ok: false, reason: 'kid ausente' };

    const issuer = (options.issuer || clerkIssuer(options.env)).replace(/\/$/, '');
    if (payload.iss !== issuer) return { ok: false, reason: 'emissor inválido' };
    if (!payload.sub || typeof payload.sub !== 'string') return { ok: false, reason: 'sub ausente' };

    const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
    if (typeof payload.exp !== 'number' || payload.exp < nowSeconds - CLOCK_SKEW_SECONDS) {
      return { ok: false, reason: 'token expirado' };
    }
    if (typeof payload.nbf === 'number' && payload.nbf > nowSeconds + CLOCK_SKEW_SECONDS) {
      return { ok: false, reason: 'token ainda não válido' };
    }

    const jwksUrl = options.jwksUrl || `${issuer}/.well-known/jwks.json`;
    const fetchImpl = options.fetchImpl || fetch;
    let keys = options.jwksKeys || (await loadJwks(jwksUrl, fetchImpl));
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk && !options.jwksKeys) {
      // Chave rotacionada: recarrega o JWKS uma vez antes de recusar.
      keys = await loadJwks(jwksUrl, fetchImpl, true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return { ok: false, reason: 'chave de assinatura desconhecida' };

    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
    const signature = base64UrlToBuffer(parts[2]);
    const valid = cryptoVerify('RSA-SHA256', signed, publicKey, signature);
    if (!valid) return { ok: false, reason: 'assinatura inválida' };

    return { ok: true, userId: payload.sub, payload };
  } catch (err) {
    return { ok: false, reason: err?.message || 'falha ao verificar token' };
  }
}

export function bearerToken(req) {
  const raw = req?.headers?.authorization || req?.headers?.Authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(raw).trim());
  return match ? match[1].trim() : '';
}

/**
 * Autentica o vendedor da requisição.
 * - `claimedId`: id que a rota pretendia usar (x-user-id/body/query). Se vier,
 *   precisa ser o dono do token; o retorno usa sempre o dono do token.
 * - Em execução de teste (node --test), mantém o comportamento antigo para a
 *   suíte existente não precisar de token real — nunca em produção, porque
 *   isTestRun só é verdade dentro do runner de testes.
 * Retorna { ok:true, userId } ou { ok:false, status, error }.
 */
export async function authenticateSeller(req, claimedId, options = {}) {
  if (options.allowTestBypass !== false && isTestRun()) {
    return { ok: true, userId: claimedId || 'test-seller', testBypass: true };
  }
  const token = bearerToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'Faça login para continuar.' };
  }
  const verified = await verifyClerkToken(token, options);
  if (!verified.ok) {
    return { ok: false, status: 401, error: 'Sessão inválida ou expirada. Faça login novamente.' };
  }
  if (claimedId && claimedId !== verified.userId) {
    return { ok: false, status: 403, error: 'Esta conta não corresponde ao vendedor solicitado.' };
  }
  return { ok: true, userId: verified.userId };
}
