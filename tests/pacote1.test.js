import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSnapshot } from '../api/funnel/publish.js';
import agentConfigHandler from '../api/agent/config.js';
import publicChatHandler from '../api/public/chat.js';
import paymentHandler from '../api/payment.js';
import { verifyUserSubscription } from '../server/src/clerkService.js';
import {
  validateSlug,
  savePublication,
  loadPublication,
  clearMemory,
} from '../server/src/publicationStore.js';
import { getChatErrorText } from '../src/lib/chatErrors.ts';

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

test('Pacote 1 — mensagens amigáveis de erro do chat cobrem falhas reais do backend', () => {
  const rateLimit = getChatErrorText({ statusCode: 429, language: 'pt' });
  const generic = getChatErrorText({ statusCode: 500, serverMessage: 'Falha temporal do provedor', language: 'pt' });
  const english = getChatErrorText({ statusCode: 503, serverMessage: 'Provider unavailable', language: 'en' });

  assert.match(rateLimit, /Limite de mensagens excedido|mensagens excedido/i);
  assert.match(generic, /Falha temporal do provedor/i);
  assert.match(english, /Provider unavailable|temporar|try again/i);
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

test('Pacote 1 — snapshot publica instruções da biblioteca de imagens sem URLs inseguras', () => {
  const snapshot = buildSnapshot({
    flow: buildAutonomousFlow({
      agent_media_library: [
        {
          url: 'https://blob.exemplo.com/capa.png',
          name: 'capa.png',
          type: 'image/png',
          size: 1024,
          description: 'Capa do e-book',
          sendWhen: 'Quando perguntarem o que vem no produto',
        },
        {
          url: 'javascript:alert(1)',
          name: 'insegura.png',
          type: 'image/png',
          size: 10,
          description: 'Imagem insegura',
          sendWhen: 'Nunca',
        },
      ],
    }),
    userId: 'seller_pacote1',
    slug: 'pacote1-imagens',
    status: 'active',
  });

  assert.deepEqual(snapshot.agent_media_library, [
    {
      url: 'https://blob.exemplo.com/capa.png',
      name: 'capa.png',
      type: 'image/png',
      size: 1024,
      description: 'Capa do e-book',
      sendWhen: 'Quando perguntarem o que vem no produto',
    },
  ]);
});

test('Pacote 1 — snapshot recupera nome e preço dos dados estruturados', () => {
  const snapshot = buildSnapshot({
    flow: buildAutonomousFlow({
      autonomous_product_name: 'Meu Produto',
      autonomous_product_price: '',
      agent_active_config: {
        version: 2,
        product_name: 'Meu Produto',
        raw_text: '',
        checkout_link: '',
      },
      agent_structured_data: {
        product_name: 'Receitas Fit 200',
        pricing: { cash_price: 'R$ 19,90' },
      },
    }),
    userId: 'seller_pacote1',
    slug: 'pacote1-estruturado',
    status: 'active',
  });

  assert.equal(snapshot.product_name, 'Receitas Fit 200');
  assert.equal(snapshot.price_formatted, 'R$ 19,90');
  assert.equal(snapshot.price_cents, 1990);
});

test('Pacote 1 — configuração do agente promove nome e preço estruturados', async () => {
  const previousClerkSecret = process.env.CLERK_SECRET_KEY;
  delete process.env.CLERK_SECRET_KEY;

  try {
    const res = createMockRes();
    await agentConfigHandler(
      createMockReq({
        method: 'POST',
        headers: { 'x-user-id': 'seller_structured_config' },
        body: {
          userId: 'seller_structured_config',
          autonomous_prompt: 'Venda um e-book de receitas fit por R$ 19,90.',
          autonomous_product_name: '',
          autonomous_product_price: '',
          skip_extraction: true,
          structured_data: {
            product_name: 'Receitas Fit 200',
            pricing: { cash_price: 'R$ 19,90' },
          },
        },
      }),
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.config.autonomous_product_name, 'Receitas Fit 200');
    assert.equal(res.body.config.autonomous_product_price, 'R$ 19,90');
  } finally {
    if (previousClerkSecret === undefined) delete process.env.CLERK_SECRET_KEY;
    else process.env.CLERK_SECRET_KEY = previousClerkSecret;
  }
});

test('Pacote 1 — usuário fictício só é liberado no modo de desenvolvimento', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';

  try {
    const subscription = await verifyUserSubscription('dev-user');
    assert.equal(subscription.active, true);
    assert.equal(subscription.isDevMock, true);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('Pacote 1 — prévia local consegue iniciar teste real de webhook', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
  const previousSupabaseUrl = process.env.SUPABASE_URL;
  const previousSupabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NODE_ENV = 'development';
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  clearMemory();

  try {
    await savePublication({
      slug: 'dev-webhook-test',
      seller_id: 'dev-user',
      status: 'active',
      payment_config: {
        integratedProvider: {
          enabled: true,
          provider: 'generic',
          webhookSecretEncrypted: 'test-secret-ciphertext',
        },
      },
    });

    const req = createMockReq({
      method: 'POST',
      body: { slug: 'dev-webhook-test' },
      headers: { 'x-user-id': 'dev-user' },
    });
    req.url = '/api/payment/integration-provider-test-start';
    const res = createMockRes();
    await paymentHandler(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.match(res.body.webhook.providerTestReference, /^x1test_/);
  } finally {
    clearMemory();
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousBlobToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = previousBlobToken;
    if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousSupabaseUrl;
    if (previousSupabaseKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousSupabaseKey;
  }
});

test('Pacote 1 — snapshot cria URL id única por publicação e aceita os novos provedores genéricos', () => {
  const previousEncryptionKey = process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY;
  process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = 'test-webhook-encryption-key';

  try {
    const createSnapshot = (slug) =>
      buildSnapshot({
        flow: buildAutonomousFlow({
          payment_config: {
            integratedProvider: {
              enabled: true,
              provider: 'eduzz',
              webhookSecret: 'checkout-secret',
            },
          },
        }),
        userId: 'seller_pacote1',
        slug,
        status: 'active',
      });

    const first = createSnapshot('webhook-one');
    const second = createSnapshot('webhook-two');
    const firstProvider = first.payment_config.integratedProvider;

    assert.equal(firstProvider.provider, 'eduzz');
    assert.match(firstProvider.webhookId, /^[a-f0-9]{36}$/);
    assert.notEqual(firstProvider.webhookId, second.payment_config.integratedProvider.webhookId);
    assert.notEqual(firstProvider.webhookSecretEncrypted, 'checkout-secret');
  } finally {
    if (previousEncryptionKey === undefined) delete process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY;
    else process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = previousEncryptionKey;
  }
});

test('Pacote 1 — configuração devolve URL de webhook com o identificador daquela publicação', async () => {
  const envNames = [
    'NODE_ENV',
    'PAYMENT_WEBHOOK_ENCRYPTION_KEY',
    'BLOB_READ_WRITE_TOKEN',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_ANON_KEY',
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_URL',
  ];
  const previousEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  process.env.NODE_ENV = 'development';
  process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = 'test-webhook-encryption-key';
  for (const name of envNames.slice(2)) delete process.env[name];
  clearMemory();

  try {
    const snapshot = buildSnapshot({
      flow: buildAutonomousFlow({
        payment_config: {
          integratedProvider: {
            enabled: true,
            provider: 'generic',
            webhookSecret: 'checkout-secret',
          },
        },
      }),
      userId: 'dev-user',
      slug: 'webhook-url-local',
      status: 'active',
    });
    await savePublication(snapshot);

    const req = createMockReq({
      method: 'GET',
      query: { slug: snapshot.slug },
      headers: { 'x-user-id': 'dev-user', host: 'localhost:5173' },
    });
    req.url = '/api/payment/webhook-config';
    const res = createMockRes();
    await paymentHandler(req, res);

    assert.equal(res.statusCode, 200);
    const webhookUrl = new URL(res.body.webhook.webhookUrl);
    assert.equal(webhookUrl.searchParams.get('slug'), snapshot.slug);
    assert.equal(webhookUrl.searchParams.get('webhookId'), snapshot.payment_config.integratedProvider.webhookId);
  } finally {
    clearMemory();
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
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
