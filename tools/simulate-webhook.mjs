#!/usr/bin/env node
/**
 * Simulador de Webhook X1 GHOST — testa todos os gateways sem contas reais.
 *
 * Gera um payload no formato do gateway, assina com o segredo configurado na
 * publicação e dispara contra o próprio webhook do X1.
 *
 * Uso (na pasta D:\kraque):
 *   node tools/simulate-webhook.mjs --slug=meu-atendimento --provider=cakto --order=GHOST-XXXX
 *   node tools/simulate-webhook.mjs --slug=meu-atendimento --provider=kiwify --order=GHOST-XXXX
 *   node tools/simulate-webhook.mjs --slug=meu-atendimento --provider=mercadopago --order=GHOST-XXXX
 *
 * Variáveis de ambiente necessárias (as mesmas do .env):
 *   PAYMENT_WEBHOOK_ENCRYPTION_KEY  -> para descriptografar o segredo salvo
 *   BLOB_READ_WRITE_TOKEN           -> para ler a publicação do Vercel Blob
 *   X1_BASE_URL                     -> opcional, padrão https://x1ghost.com
 *
 * Se --order não for informado, o script usa o providerTestReference da
 * publicação (modo "teste de provedor" do painel).
 */

import { createHmac, randomBytes } from 'node:crypto';
import { loadPublication } from '../server/src/publicationStore.js';
import { decryptWebhookSecret } from '../server/src/paymentWebhookSecurity.js';

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, '').split('=');
    return [key, rest.join('=') || true];
  })
);

const slug = args.slug;
const provider = String(args.provider || 'generic').toLowerCase();
const orderId = args.order;
const baseUrl = (args.base || process.env.X1_BASE_URL || 'https://x1ghost.com').replace(/\/$/, '');

if (!slug) {
  console.error('Uso: node tools/simulate-webhook.mjs --slug=SEU-SLUG --provider=cakto [--order=GHOST-XXXX] [--secret=SEU_SEGREDO]');
  process.exit(1);
}

const providedSecret = typeof args.secret === 'string' ? args.secret : '';

function buildPayload(provider, orderRef, { amount = 1.0, currency = 'BRL', test = true } = {}) {
  const now = new Date().toISOString();
  const id = `sim_${randomBytes(8).toString('hex')}`;
  const base = {
    id,
    order_id: orderRef,
    external_reference: orderRef,
    status: 'approved',
    event: 'approved',
    amount,
    total: amount,
    value: amount,
    currency,
    currency_id: currency,
    sandbox: test,
    is_test: test,
    test_mode: test,
    livemode: !test,
    created_at: now,
    paid_at: now,
    data: {
      id,
      status: 'approved',
      external_reference: orderRef,
      amount,
      currency,
      sandbox: test,
    },
  };

  switch (provider) {
    case 'mercadopago':
      return {
        ...base,
        action: 'payment.updated',
        api_version: 'v1',
        data: { id: randomBytes(6).toString('hex') },
        type: 'payment',
        live_mode: !test,
      };
    case 'cakto':
      return {
        ...base,
        event: 'purchase_approved',
        purchase: {
          id,
          status: 'approved',
          external_reference: orderRef,
          amount,
          currency,
        },
      };
    case 'kiwify':
      return {
        ...base,
        event: 'purchase_approved',
        order: {
          id,
          status: 'approved',
          external_reference: orderRef,
          amount,
          currency,
        },
      };
    case 'hotmart':
      return {
        ...base,
        event: 'PURCHASE_APPROVED',
        purchase: {
          id,
          status: 'approved',
          external_reference: orderRef,
          price: amount,
          currency,
        },
      };
    case 'stripe':
      return {
        ...base,
        type: 'checkout.session.completed',
        data: {
          object: {
            id,
            payment_status: 'paid',
            amount_total: Math.round(amount * 100),
            currency: currency.toLowerCase(),
            metadata: { external_reference: orderRef },
          },
        },
      };
    default:
      return base;
  }
}

function signPayload(provider, rawBody, secret, { payload, query = {} } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const timestamp = Math.floor(Date.now() / 1000).toString();

  switch (provider) {
    case 'mercadopago': {
      const requestId = `sim-req-${randomBytes(6).toString('hex')}`;
      const dataId = payload?.data?.id || payload?.id || randomBytes(6).toString('hex');
      const manifest = `id:${String(dataId).toLowerCase()};request-id:${requestId};ts:${timestamp};`;
      const signature = createHmac('sha256', secret).update(manifest).digest('hex');
      headers['x-signature'] = `ts=${timestamp},v1=${signature}`;
      headers['x-request-id'] = requestId;
      query['data.id'] = dataId;
      break;
    }
    case 'cakto': {
      const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
      headers['x-cakto-timestamp'] = timestamp;
      headers['x-cakto-signature'] = `v1=${signature}`;
      headers['x-cakto-token'] = 'simulator';
      break;
    }
    case 'stripe': {
      const signature = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
      headers['stripe-signature'] = `t=${timestamp},v1=${signature}`;
      break;
    }
    case 'hotmart':
      headers['x-hotmart-hottok'] = secret;
      break;
    case 'kiwify':
      headers['x-kiwify-token'] = secret;
      break;
    default: {
      const signature = createHmac('sha256', secret).update(rawBody).digest('hex');
      headers['x-webhook-signature'] = `sha256=${signature}`;
      headers['x-webhook-token'] = secret;
    }
  }
  return { headers, query };
}

async function main() {
  let secret = providedSecret;
  let orderRef = orderId;
  const query = { slug, provider };

  if (!secret) {
    console.log(`[simulador] Carregando publicação "${slug}"...`);
    const { publication, warnings } = await loadPublication(slug);
    if (warnings?.length) {
      console.warn('[simulador] Avisos ao carregar publicação:', warnings.join(' | '));
    }
    if (!publication) {
      console.error(`[simulador] Publicação não encontrada: ${slug}`);
      console.error('[simulador] Dica: passe --secret=SEU_SEGREDO para testar sem carregar a publicação.');
      process.exit(1);
    }

    const integrated = publication.payment_config?.integratedProvider || {};
    secret = integrated.webhookSecretEncrypted
      ? decryptWebhookSecret(integrated.webhookSecretEncrypted)
      : '';
    if (!orderRef) orderRef = integrated.providerTestReference;
    if (integrated.webhookId) query.webhookId = integrated.webhookId;

    if (!secret) {
      console.error('[simulador] Segredo de webhook não configurado nesta publicação. Configure e publique primeiro.');
      process.exit(1);
    }
  }

  if (!orderRef) {
    console.error('[simulador] Informe --order=GHOST-XXXX ou inicie o teste de provedor no painel.');
    process.exit(1);
  }

  const payload = buildPayload(provider, orderRef, { amount: 1.0, test: true });
  const rawBody = JSON.stringify(payload);
  const { headers, query: signedQuery } = signPayload(provider, rawBody, secret, { payload, query });
  Object.assign(query, signedQuery);

  const qs = new URLSearchParams(query).toString();
  const url = `${baseUrl}/api/payment/webhook?${qs}`;

  console.log(`[simulador] Disparando webhook ${provider} para ${url}`);
  console.log(`[simulador] Referência do pedido: ${orderRef}`);

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: rawBody,
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  console.log(`[simulador] HTTP ${response.status}`);
  console.log(JSON.stringify(data, null, 2));

  if (!response.ok) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[simulador] Erro:', err?.message || err);
  process.exit(1);
});
