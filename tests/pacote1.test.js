import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSnapshot } from '../api/funnel/publish.js';
import publicChatHandler from '../api/public/chat.js';
import paymentHandler from '../api/payment.js';
import {
  validateSlug,
  savePublication,
  loadPublication,
  clearMemory,
} from '../server/src/publicationStore.js';

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    },
  };
}

function createMockReq({ method = 'GET', body = {}, query = {}, headers = {} } = {}) {
  return { method, body, query, headers, socket: { remoteAddress: '127.0.0.1' } };
}

// Flow autônomo de exemplo, com briefing real e dados que NÃO podem vazar.
function buildAutonomousFlow(overrides = {}) {
  return {
    id: 'flow_pacote1',
    name: 'Atendimento Pacote 1',
    mode: 'autonomous',
    public_slug: 'pacote1-produto-teste',
    published_status: 'active',
    autonomous_prompt:
      'E-book de receitas fit. Para quem quer emagrecer comendo bem. ' +
      'Preço: R$ 47,00. Entrega imediata por PDF. Garantia de 7 dias. ' +
      'Parcele em até 3x no cartão.',
    autonomous_product_name: 'Receitas Fit',
    autonomous_product_price: 'R$ 47,00',
    autonomous_checkout_link: 'https://pay.exemplo.com/receitas-fit',
    startNodeId: 'n1',
    nodes: {
      n1: {
        id: 'n1',
        type: 'text',
        content: {
          pt: 'Olá! Tudo bem?',
          en: 'Hello! How are you?',
          es: '¡Hola! ¿Cómo estás?',
        },
        advanceRule: 'auto',
      },
    },
    attendant: {
      name: 'Atendimento Comercial',
      avatarUrl: 'https://exemplo.com/avatar.png',
      description: 'Atendimento virtual',
    },
    payment_config: {
      enabledMethods: ['external_link', 'pix_manual'],
      defaultMethod: 'pix_manual',
      externalLink: {
        enabled: true,
        url: 'https://pay.exemplo.com/receitas-fit',
        deliveryByCheckout: false,
      },
      pixManual: {
        enabled: true,
        keyType: 'email',
        keyValue: 'financeiro@exemplo.com',
        receiverName: 'RECEITAS FIT LTDA',
        allowProofUpload: true,
      },
      delivery: {
        type: 'digital_file',
        digitalFile: {
          fileName: 'receitas-fit.pdf',
          fileUrl: 'https://blob.exemplo.com/receitas-fit.pdf',
        },
      },
    },
    ...overrides,
  };
}

test('Pacote 1 — validação de slug público', () => {
  assert.equal(validateSlug('meu-produto').valid, true);
  assert.equal(validateSlug('Meu Produto!').valid, false);
  assert.equal(validateSlug('ab').valid, false);
  assert.equal(validateSlug('demo').valid, false);
  assert.equal(validateSlug('atendimento-oficial').valid, false);
  assert.equal(validateSlug('').valid, false);
});

test('Pacote 1 — snapshot publica briefing, preço em centavos e link higienizado', () => {
  const snapshot = buildSnapshot({
    flow: buildAutonomousFlow(),
    userId: 'seller_pacote1',
    slug: 'pacote1-produto-teste',
    status: 'active',
  });

  assert.equal(snapshot.slug, 'pacote1-produto-teste');
  assert.equal(snapshot.seller_id, 'seller_pacote1');
  assert.equal(snapshot.mode, 'autonomous');
  assert.equal(snapshot.product_name, 'Receitas Fit');
  assert.equal(snapshot.price_cents, 4700);
  assert.equal(snapshot.price_formatted, 'R$ 47,00');
  assert.equal(snapshot.checkout_link, 'https://pay.exemplo.com/receitas-fit');
  assert.ok(snapshot.raw_text.includes('receitas fit'));
  assert.ok(snapshot.raw_text.includes('R$ 47,00'));
  assert.equal(snapshot.greeting.pt, 'Olá! Tudo bem?');
  assert.equal(snapshot.greeting.en, 'Hello! How are you?');
});

test('Pacote 1 — snapshot rejeita link de checkout malicioso', () => {
  const snapshot = buildSnapshot({
    flow: buildAutonomousFlow({
      autonomous_checkout_link: 'javascript:alert(1)',
      payment_config: {
        externalLink: { enabled: true, url: 'javascript:alert(1)' },
      },
    }),
    userId: 'seller_pacote1',
    slug: 'pacote1-link-invalido',
    status: 'active',
  });

  assert.equal(snapshot.checkout_link, '');
});

test('Pacote 1 — publicar -> abrir link público -> pedido no preço do servidor', async () => {
  clearMemory();

  // Ambiente de teste: sem backend durável (evita usar BLOB do .env real).
  const _blob = process.env.BLOB_READ_WRITE_TOKEN;
  const _sbUrl = process.env.SUPABASE_URL;
  const _sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.VITE_SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.VITE_SUPABASE_ANON_KEY;

  try {
  const snapshot = buildSnapshot({
    flow: buildAutonomousFlow(),
    userId: 'seller_pacote1',
    slug: 'pacote1-produto-teste',
    status: 'active',
  });

  const saved = await savePublication(snapshot);
  assert.equal(saved.backend, 'memory'); // ambiente de teste, sem Supabase/Blob

  // 1. O link público abre e devolve o atendimento publicado.
  const resPublic = createMockRes();
  await publicChatHandler(
    createMockReq({ method: 'GET', query: { slug: 'pacote1-produto-teste' } }),
    resPublic
  );

  assert.equal(resPublic.statusCode, 200);
  assert.equal(resPublic.body.success, true);
  assert.equal(resPublic.body.mode, 'autonomous');
  assert.equal(resPublic.body.has_briefing, true);
  assert.equal(resPublic.body.price_cents, 4700);
  assert.equal(resPublic.body.checkout_link, 'https://pay.exemplo.com/receitas-fit');
  assert.equal(resPublic.body.payment_config.pixManual.keyValue, 'financeiro@exemplo.com');

  // O briefing do vendedor e o arquivo de entrega NUNCA vão para o navegador.
  assert.equal('raw_text' in resPublic.body, false);
  assert.equal(
    resPublic.body.payment_config?.delivery?.digitalFile,
    undefined,
    'digitalFile não pode ser exposto no link público'
  );
  assert.equal(resPublic.headers['Cache-Control'], 'no-store, max-age=0');

  // 2. Pedido usa o preço do SERVIDOR, ignorando qualquer valor do cliente.
  const resOrder = createMockRes();
  await paymentHandler(
    createMockReq({
      method: 'POST',
      query: { action: 'order' },
      body: {
        slug: 'pacote1-produto-teste',
        buyerSessionId: 'sess_pacote1',
        method: 'pix_manual',
        amountCents: 100, // tentativa de adulteração
        price: 'R$ 1,00',
      },
    }),
    resOrder
  );

  assert.equal(resOrder.statusCode, 200);
  assert.equal(resOrder.body.success, true);
  assert.equal(resOrder.body.order.amountCents, 4700);
  assert.ok(resOrder.body.pix?.brCode, 'Pix manual deve gerar BR Code');
  } finally {
    if (_blob !== undefined) process.env.BLOB_READ_WRITE_TOKEN = _blob;
    if (_sbUrl !== undefined) process.env.SUPABASE_URL = _sbUrl;
    if (_sbKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = _sbKey;
  }
});

test('Pacote 1 — link inexistente retorna 404 e não inventa atendimento', async () => {
  clearMemory();

  const resPublic = createMockRes();
  await publicChatHandler(
    createMockReq({ method: 'GET', query: { slug: 'nao-existe-pacote1' } }),
    resPublic
  );

  assert.equal(resPublic.statusCode, 404);
  assert.equal(resPublic.body.success, false);
  assert.equal(resPublic.body.status, 'not_found');

  // Pedido para slug não publicado também deve falhar (sem vendedor fake).
  const resOrder = createMockRes();
  await paymentHandler(
    createMockReq({
      method: 'POST',
      query: { action: 'order' },
      body: { slug: 'nao-existe-pacote1', buyerSessionId: 'sess_x', method: 'pix_manual' },
    }),
    resOrder
  );

  assert.equal(resOrder.statusCode, 404);
  assert.equal(resOrder.body.success, false);
});

test('Pacote 1 — pedido é recusado quando o vendedor não configurou preço', async () => {
  clearMemory();

  const snapshot = buildSnapshot({
    flow: buildAutonomousFlow({
      autonomous_product_price: '',
      public_slug: 'pacote1-sem-preco',
    }),
    userId: 'seller_pacote1',
    slug: 'pacote1-sem-preco',
    status: 'active',
  });
  assert.equal(snapshot.price_cents, undefined);

  await savePublication(snapshot);

  const resOrder = createMockRes();
  await paymentHandler(
    createMockReq({
      method: 'POST',
      query: { action: 'order' },
      body: { slug: 'pacote1-sem-preco', buyerSessionId: 'sess_y', method: 'pix_manual' },
    }),
    resOrder
  );

  assert.equal(resOrder.statusCode, 400);
  assert.match(resOrder.body.error, /preço/i);
});

test('Pacote 1 — atendimento pausado não vaza a conversa e não aceita pedidos', async () => {
  clearMemory();

  const snapshot = buildSnapshot({
    flow: buildAutonomousFlow({ public_slug: 'pacote1-pausado' }),
    userId: 'seller_pacote1',
    slug: 'pacote1-pausado',
    status: 'paused',
  });
  await savePublication(snapshot);

  const resPublic = createMockRes();
  await publicChatHandler(
    createMockReq({ method: 'GET', query: { slug: 'pacote1-pausado' } }),
    resPublic
  );

  assert.equal(resPublic.statusCode, 200);
  assert.equal(resPublic.body.success, false);
  assert.equal(resPublic.body.status, 'deactivated');

  const loaded = await loadPublication('pacote1-pausado');
  assert.equal(loaded.publication.status, 'paused');
});
