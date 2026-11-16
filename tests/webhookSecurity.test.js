import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import {
  decryptWebhookSecret,
  detectWebhookProvider,
  encryptWebhookSecret,
  verifyProviderWebhookSignature,
} from '../server/src/paymentWebhookSecurity.js';
import { fetchMercadoPagoPayment } from '../api/payment.js';

const secret = 'seller-webhook-secret';

function request(rawBody, headers = {}, query = {}) {
  return {
    rawBody: Buffer.from(rawBody),
    headers: Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])),
    query,
  };
}

test('generic webhook requires a valid HMAC over the raw body', () => {
  const body = '{"order_id":"GHOST-123","status":"paid"}';
  const signature = createHmac('sha256', secret).update(body).digest('hex');

  assert.deepEqual(
    verifyProviderWebhookSignature(
      request(body, { 'x-x1-signature': `sha256=${signature}` }),
      { order_id: 'GHOST-123', status: 'paid' },
      'generic',
      secret
    ),
    { ok: true, verified: true }
  );
  assert.equal(
    verifyProviderWebhookSignature(
      request(body, { 'x-x1-signature': 'sha256=invalid' }),
      { order_id: 'GHOST-123', status: 'paid' },
      'generic',
      secret
    ).ok,
    false
  );
});

test('Mercado Pago signature validates its notification manifest', () => {
  const body = '{"data":{"id":"123456"}}';
  const dataId = '123456';
  const requestId = 'req-456';
  const timestamp = '1730000000';
  const manifest = `id:${dataId};request-id:${requestId};ts:${timestamp};`;
  const signature = createHmac('sha256', secret).update(manifest).digest('hex');
  const req = request(body, {
    'x-signature': `ts=${timestamp},v1=${signature}`,
    'x-request-id': requestId,
  });
  assert.equal(
    verifyProviderWebhookSignature(req, { data: { id: dataId } }, 'mercadopago', secret).ok,
    true
  );
});

test('Mercado Pago payment lookup uses the seller token and rejects invalid payment IDs', async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  let requestAuthorization = '';
  globalThis.fetch = async (url, options) => {
    requestUrl = String(url);
    requestAuthorization = options.headers.Authorization;
    return new Response(
      JSON.stringify({
        id: 123,
        status: 'approved',
        external_reference: 'GHOST-123',
        transaction_amount: 19.9,
        currency_id: 'BRL',
        live_mode: true,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const payment = await fetchMercadoPagoPayment('123', 'seller-access-token');
    assert.equal(requestUrl, 'https://api.mercadopago.com/v1/payments/123');
    assert.equal(requestAuthorization, 'Bearer seller-access-token');
    assert.equal(payment.external_reference, 'GHOST-123');
    await assert.rejects(() => fetchMercadoPagoPayment('123/anything', 'seller-access-token'), {
      statusCode: 400,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Stripe signature validates the exact raw body and rejects stale timestamps', () => {
  const body = '{"id":"evt_123","type":"payment_intent.succeeded"}';
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const req = request(body, { 'stripe-signature': `t=${timestamp},v1=${signature}` });

  assert.equal(verifyProviderWebhookSignature(req, {}, 'stripe', secret).ok, true);
  assert.equal(
    verifyProviderWebhookSignature(
      request(body, { 'stripe-signature': `t=${timestamp - 600},v1=${signature}` }),
      {},
      'stripe',
      secret
    ).ok,
    false
  );
});

test('Hotmart and Kiwify shared webhook tokens are compared safely', () => {
  assert.equal(
    verifyProviderWebhookSignature(
      request('{}', { 'x-hotmart-hottok': secret }),
      {},
      'hotmart',
      secret
    ).ok,
    true
  );
  assert.equal(
    verifyProviderWebhookSignature(
      request('{}', { 'x-kiwify-token': secret }),
      {},
      'kiwify',
      secret
    ).ok,
    true
  );
});

test('Kirvano generic adapter validates an HMAC signature', () => {
  const body = '{"order_id":"GHOST-456","status":"approved"}';
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(
    verifyProviderWebhookSignature(
      request(body, { 'x-kirvano-signature': `sha256=${signature}` }),
      { order_id: 'GHOST-456', status: 'approved' },
      'kirvano',
      secret
    ).ok,
    true
  );
});

test('Cakto validates its timestamped signature and body-secret contract', () => {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = '{"event":"purchase_approved","data":{"callback":"GHOST-123"}}';
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const signatureRequest = request(body, {
    'x-cakto-timestamp': timestamp,
    'x-cakto-signature': `v1=${digest}`,
  });
  assert.equal(
    verifyProviderWebhookSignature(signatureRequest, {}, 'cakto', secret).ok,
    true
  );

  assert.equal(
    verifyProviderWebhookSignature(
      request('{"secret":"seller-webhook-secret"}'),
      { secret },
      'cakto',
      secret
    ).ok,
    true
  );

  const expiredTimestamp = String(Number(timestamp) - 301);
  const expiredDigest = createHmac('sha256', secret)
    .update(`${expiredTimestamp}.${body}`)
    .digest('hex');
  assert.equal(
    verifyProviderWebhookSignature(
      request(body, {
        'x-cakto-timestamp': expiredTimestamp,
        'x-cakto-signature': `v1=${expiredDigest}`,
      }),
      {},
      'cakto',
      secret
    ).ok,
    false
  );
});

test('new checkout formats accept provider-specific HMACs or shared tokens', () => {
  const providers = ['eduzz', 'monetizze', 'braip', 'ticto', 'herospark'];
  const body = '{"order_id":"GHOST-789","status":"approved"}';
  const signature = createHmac('sha256', secret).update(body).digest('hex');

  for (const provider of providers) {
    const signatureHeader = `x-${provider}-signature`;
    assert.equal(
      verifyProviderWebhookSignature(
        request(body, { [signatureHeader]: `sha256=${signature}` }),
        { order_id: 'GHOST-789', status: 'approved' },
        provider,
        secret
      ).ok,
      true,
      `${provider} accepts its provider-specific HMAC`
    );

    assert.equal(
      verifyProviderWebhookSignature(
        request('{}', { [`x-${provider}-token`]: secret }),
        {},
        provider,
        secret
      ).ok,
      true,
      `${provider} accepts its provider-specific shared token`
    );
  }
});

test('webhook provider detection recognizes supported platform headers', () => {
  assert.equal(detectWebhookProvider(request('{}', { 'stripe-signature': 't=1,v1=x' })), 'stripe');
  assert.equal(detectWebhookProvider(request('{}', { 'x-hotmart-hottok': 'token' })), 'hotmart');
  assert.equal(detectWebhookProvider(request('{}', { 'x-kiwify-token': 'token' })), 'kiwify');
  assert.equal(detectWebhookProvider(request('{}', { 'x-eduzz-token': 'token' })), 'eduzz');
  assert.equal(detectWebhookProvider(request('{}', { 'x-cakto-token': 'token' })), 'cakto');
});

test('webhook secrets are encrypted at rest and decrypt only with the configured key', () => {
  process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = 'test-encryption-key';
  const encrypted = encryptWebhookSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(decryptWebhookSecret(encrypted), secret);

  process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = 'different-key';
  assert.throws(() => decryptWebhookSecret(encrypted));
  process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = 'test-encryption-key';
});
