import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

function getEncryptionKey() {
  const configured = process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY;
  if (!configured) {
    const error = new Error('Configure PAYMENT_WEBHOOK_ENCRYPTION_KEY para salvar segredos de webhook.');
    error.statusCode = 503;
    throw error;
  }
  return createHash('sha256').update(configured).digest();
}

export function encryptWebhookSecret(secret) {
  const value = String(secret || '').trim();
  if (!value) return '';

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
}

export function decryptWebhookSecret(encryptedValue) {
  if (!encryptedValue) return '';
  const [ivValue, tagValue, encrypted] = String(encryptedValue).split('.');
  if (!ivValue || !tagValue || !encrypted) throw new Error('Segredo de webhook armazenado em formato inválido.');

  const decipher = createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivValue, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

function rawBody(req) {
  const value = req.rawBody ?? req.body;
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === 'string') return Buffer.from(value);
  return null;
}

function signatureParts(value) {
  return String(value || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.includes('=') ? part.slice(part.indexOf('=') + 1) : part);
}

function verifyHmac(req, secret, headers) {
  const body = rawBody(req);
  if (!body) return false;
  const candidates = headers.flatMap((name) => signatureParts(req.headers?.[name]));
  if (candidates.length === 0) return false;

  const expected = createHmac('sha256', secret).update(body).digest('hex');
  return candidates.some((candidate) => constantTimeEqual(candidate.replace(/^sha256=/i, ''), expected));
}

function verifyStripe(req, secret) {
  const signature = String(req.headers?.['stripe-signature'] || '');
  const fields = Object.fromEntries(
    signature.split(',').map((part) => {
      const separator = part.indexOf('=');
      return separator < 0 ? ['', ''] : [part.slice(0, separator), part.slice(separator + 1)];
    })
  );
  const timestamp = Number(fields.t);
  const body = rawBody(req);
  if (!Number.isFinite(timestamp) || !body || !fields.v1) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) return false;

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${body.toString('utf8')}`)
    .digest('hex');
  return signatureParts(signature)
    .filter((part) => part.length === 64)
    .some((candidate) => constantTimeEqual(candidate, expected));
}

function verifyMercadoPago(req, payload, secret) {
  const signature = String(req.headers?.['x-signature'] || '');
  const fields = Object.fromEntries(
    signature.split(',').map((part) => {
      const separator = part.indexOf('=');
      return separator < 0 ? ['', ''] : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
    })
  );
  const requestId = req.headers?.['x-request-id'];
  const dataId = req.query?.['data.id'] || payload?.data?.id || payload?.id;
  if (!fields.ts || !fields.v1 || !requestId || !dataId) return false;

  const manifest = `id:${String(dataId).toLowerCase()};request-id:${requestId};ts:${fields.ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest('hex');
  return constantTimeEqual(fields.v1, expected);
}

function verifyCakto(req, payload, secret) {
  const timestamp = String(req.headers?.['x-cakto-timestamp'] || '');
  const signature = String(req.headers?.['x-cakto-signature'] || '');
  const body = rawBody(req);
  const timestampSeconds = Number(timestamp);

  if (
    body &&
    Number.isInteger(timestampSeconds) &&
    Math.abs(Math.floor(Date.now() / 1000) - timestampSeconds) <= 300
  ) {
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.`)
      .update(body)
      .digest('hex');
    if (constantTimeEqual(signature, `v1=${expected}`)) {
      return { ok: true, verified: true };
    }
  }

  if (constantTimeEqual(payload?.secret, secret)) {
    return { ok: true, verified: true };
  }

  return { ok: false, reason: 'Assinatura ou segredo Cakto ausente ou inválido.' };
}

function normalizeProvider(value) {
  const provider = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  if (provider.includes('mercadopago')) return 'mercadopago';
  if (provider.includes('stripe')) return 'stripe';
  if (provider.includes('hotmart')) return 'hotmart';
  if (provider.includes('kiwify')) return 'kiwify';
  if (provider.includes('kirvano')) return 'kirvano';
  if (['eduzz', 'monetizze', 'braip', 'ticto', 'herospark', 'cakto'].includes(provider)) {
    return provider;
  }
  return 'generic';
}

export function detectWebhookProvider(req, payload = {}) {
  const headers = req.headers || {};
  const hinted =
    req.query?.provider ||
    payload.gateway ||
    payload.provider ||
    payload.platform ||
    (headers['stripe-signature'] && 'stripe') ||
    (headers['x-hotmart-hottok'] && 'hotmart') ||
    (headers['x-kiwify-token'] && 'kiwify') ||
    (headers['x-kirvano-signature'] && 'kirvano') ||
    (headers['x-eduzz-token'] && 'eduzz') ||
    (headers['x-monetizze-token'] && 'monetizze') ||
    (headers['x-braip-token'] && 'braip') ||
    (headers['x-ticto-token'] && 'ticto') ||
    (headers['x-herospark-token'] && 'herospark') ||
    (headers['x-cakto-token'] && 'cakto') ||
    (headers['x-signature'] && 'mercadopago');
  return normalizeProvider(hinted);
}

export function verifyProviderWebhookSignature(req, payload, provider, secret) {
  if (!secret) return { ok: false, reason: 'Segredo de assinatura não configurado.' };

  const selected = normalizeProvider(provider);
  const headers = req.headers || {};

  if (selected === 'mercadopago') {
    return verifyMercadoPago(req, payload, secret)
      ? { ok: true, verified: true }
      : { ok: false, reason: 'Assinatura Mercado Pago ausente ou inválida.' };
  }
  if (selected === 'stripe') {
    return verifyStripe(req, secret)
      ? { ok: true, verified: true }
      : { ok: false, reason: 'Assinatura Stripe ausente ou inválida.' };
  }
  if (selected === 'cakto') return verifyCakto(req, payload, secret);
  if (selected === 'hotmart') {
    const provided = headers['x-hotmart-hottok'] || req.query?.hottok || payload?.hottok;
    return constantTimeEqual(provided, secret)
      ? { ok: true, verified: true }
      : { ok: false, reason: 'Token Hotmart ausente ou inválido.' };
  }
  if (selected === 'kiwify') {
    const token = headers['x-kiwify-token'] || headers['x-webhook-token'];
    if (token && constantTimeEqual(token, secret)) return { ok: true, verified: true };
  }

  const signatureHeaders = [
    `x-${selected}-signature`,
    `x-${selected}-webhook-signature`,
    'x-x1-signature',
    'x-webhook-signature',
    'x-signature',
    'x-hub-signature-256',
  ];
  if (verifyHmac(req, secret, signatureHeaders)) return { ok: true, verified: true };

  const authorization = String(headers.authorization || '');
  const bearerToken = /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim();
  const sharedToken =
    headers[`x-${selected}-secret`] ||
    headers[`x-${selected}-token`] ||
    headers['x-webhook-secret'] ||
    headers['x-webhook-token'] ||
    bearerToken;
  if (sharedToken && constantTimeEqual(sharedToken, secret)) return { ok: true, verified: true };

  return { ok: false, reason: 'Assinatura HMAC ou token compartilhado ausente ou inválido.' };
}
