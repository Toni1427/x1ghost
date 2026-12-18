import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import {
  validatePixKey,
  generatePixBrCode,
  calculateCrc16,
  parsePriceToCents,
  formatCentsToBrl,
  canTransitionFinancialStatus,
  validateOfferForPayment,
  PIX_DISCLAIMER,
} from '../server/src/paymentValidation.js';

import {
  createOrder,
  getOrderById,
  attachProofToOrder,
  confirmOrderManual,
  cancelOrder,
  reprocessDelivery,
  clearOrderStoreForTesting,
  getAuditLogsForOrder,
} from '../server/src/orderStore.js';

import paymentHandler from '../api/payment.js';
import { registerPublishedAttendance } from '../api/public/chat.js';
import { encryptWebhookSecret } from '../server/src/paymentWebhookSecurity.js';
import { clearMemory, savePublication } from '../server/src/publicationStore.js';

const paymentOrderHandler = (req, res) => {
  req.query = { ...req.query, action: 'order' };
  return paymentHandler(req, res);
};
const paymentStatusHandler = (req, res) => {
  req.query = { ...req.query, action: 'status' };
  return paymentHandler(req, res);
};
const paymentProofHandler = (req, res) => {
  req.query = { ...req.query, action: 'proof' };
  return paymentHandler(req, res);
};
const paymentConfirmManualHandler = (req, res) => {
  req.query = { ...req.query, action: 'confirm-manual' };
  return paymentHandler(req, res);
};
const paymentWebhookHandler = (req, res) => {
  req.query = { ...req.query, action: 'webhook' };
  return paymentHandler(req, res);
};

function createMockReqRes({ method = 'GET', body = {}, query = {}, headers = {} } = {}) {
  const req = {
    method,
    body,
    query,
    headers,
  };

  let statusCode = 200;
  let responseData = null;
  const resHeaders = {};

  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(data) {
      responseData = data;
      return res;
    },
    end() {
      return res;
    },
    setHeader(key, val) {
      resHeaders[key.toLowerCase()] = val;
    },
    getHeader(key) {
      return resHeaders[key.toLowerCase()];
    },
    _getData: () => responseData,
    _getStatus: () => statusCode,
  };

  return { req, res };
}

test('1. Validação de Chaves Pix de Todos os Tipos com Disclaimer Legal Obrigatório', () => {
  // CPF válido e inválido
  const cpfVal = validatePixKey('cpf', '111.444.777-35');
  assert.equal(cpfVal.isValid, true, 'CPF válido deve passar');
  assert.equal(cpfVal.disclaimer, PIX_DISCLAIMER, 'Disclaimer mandatório presente');

  const cpfInval = validatePixKey('cpf', '111.111.111-11');
  assert.equal(cpfInval.isValid, false, 'CPF com todos os dígitos iguais deve falhar');

  // CNPJ válido e inválido
  const cnpjVal = validatePixKey('cnpj', '00.000.000/0001-91');
  assert.equal(cnpjVal.isValid, true, 'CNPJ do Banco do Brasil deve passar');

  const cnpjInval = validatePixKey('cnpj', '12.345.678/0001-00');
  assert.equal(cnpjInval.isValid, false, 'CNPJ com dígito verificador errado deve falhar');

  // E-mail
  const emailVal = validatePixKey('email', 'vendedor@x1ghost.com');
  assert.equal(emailVal.isValid, true);
  const emailInval = validatePixKey('email', 'email_sem_arroba.com');
  assert.equal(emailInval.isValid, false);

  // Telefone
  const phoneVal = validatePixKey('phone', '11987654321');
  assert.equal(phoneVal.isValid, true);
  assert.equal(phoneVal.formattedKey, '+5511987654321');
  const phoneInval = validatePixKey('phone', '1234');
  assert.equal(phoneInval.isValid, false);

  // Chave Aleatória UUID
  const randomVal = validatePixKey('random', '123e4567-e89b-12d3-a456-426614174000');
  assert.equal(randomVal.isValid, true);
  const randomInval = validatePixKey('random', 'chave-curta');
  assert.equal(randomInval.isValid, false);
});

test('2. Geração de BR Code Oficial Padrão Banco Central com Validação de CRC16-CCITT', () => {
  const result = generatePixBrCode({
    pixKey: 'pix@x1ghost.com',
    receiverName: 'CAROLINA MENDES',
    receiverCity: 'SAO PAULO',
    amountCents: 1990,
    txId: 'GHOST-8F3K2',
  });

  assert.ok(result.brCode.startsWith('000201'), 'BR Code deve iniciar com Payload Format 000201');
  assert.ok(result.brCode.includes('br.gov.bcb.pix'), 'Deve conter GUI do Banco Central');
  assert.ok(result.brCode.includes('5303986'), 'Moeda BRL (986)');
  assert.ok(result.brCode.includes('540519.90'), 'Valor formatado com duas casas decimais');
  assert.ok(result.brCode.includes('5802BR'), 'Código do país BR');

  // Validação do CRC16
  const payloadBeforeCrc = result.brCode.slice(0, -4);
  const calculatedCrc = calculateCrc16(payloadBeforeCrc);
  assert.equal(result.crc, calculatedCrc, 'CRC16 deve coincidir exatamente com o padrão');
  assert.equal(result.crc.length, 4, 'CRC deve ter exatamente 4 caracteres hexadecimais');
});

test('3. Criação de Pedido com Preço do Servidor e Rejeição de Adulteração de Preço pelo Cliente', async () => {
  clearOrderStoreForTesting();

  // Registra atendimento com preço oficial R$ 47,00 (4700 centavos)
  registerPublishedAttendance('produto-oficial-etapa5', {
    slug: 'produto-oficial-etapa5',
    seller_id: 'seller_123',
    product_name: 'Curso Conversão X1 Ghost',
    price_cents: 4700,
    price_formatted: 'R$ 47,00',
    checkout_link: 'https://pay.kirvano.com/produto-47',
    payment_config: {
      enabledMethods: ['external_link', 'pix_manual'],
      defaultMethod: 'pix_manual',
      pixManual: {
        enabled: true,
        keyType: 'email',
        keyValue: 'financeiro@x1ghost.com',
        receiverName: 'X1 GHOST OFICIAL',
        allowProofUpload: true,
      },
    },
  });

  // Cliente tenta criar pedido enviando preço falso de R$ 1,00
  const { req, res } = createMockReqRes({
    method: 'POST',
    body: {
      slug: 'produto-oficial-etapa5',
      buyerSessionId: 'sess_buyer_tamper',
      method: 'pix_manual',
      clientPrice: 100, // Tentativa de adulteração
    },
  });

  await paymentOrderHandler(req, res);
  assert.equal(res._getStatus(), 200);

  const data = res._getData();
  assert.equal(data.success, true);
  assert.equal(data.order.amountCents, 4700, 'Preço deve ser 4700 centavos derivado do servidor, ignorando cliente');
  assert.equal(data.order.amountFormatted, 'R$ 47,00');
  assert.equal(data.order.financialStatus, 'pending');
});

test('4. Isolamento Multi-Tenant: Vendedor B NÃO Consegue Acessar nem Confirmar Pedido de Vendedor A', async () => {
  clearOrderStoreForTesting();

  const orderA = createOrder({
    sellerId: 'seller_alice',
    slug: 'slug-alice',
    buyerSessionId: 'buyer_session_1',
    productName: 'Mentoria Alice',
    amountCents: 9700,
    method: 'pix_manual',
  });

  // Vendedor Bob tenta confirmar o pedido da Alice
  const { req, res } = createMockReqRes({
    method: 'POST',
    headers: { 'x-user-id': 'seller_bob' },
    body: {
      orderId: orderA.id,
      sellerId: 'seller_bob',
      justification: 'Tentativa indevida',
    },
  });

  await paymentConfirmManualHandler(req, res);
  assert.equal(res._getStatus(), 403, 'Deve barrar com 403 Forbidden acesso a pedido de outro vendedor');

  // Verifica que o pedido de Alice continua pendente
  const freshOrder = getOrderById(orderA.id);
  assert.equal(freshOrder.financialStatus, 'pending', 'Status não deve ter sido alterado');
});

test('5. Idempotência na Criação de Pedido: Retentativa com Mesma Sessão NÃO Duplica Pedido', () => {
  clearOrderStoreForTesting();

  const order1 = createOrder({
    sellerId: 'seller_x',
    slug: 'meu-slug',
    buyerSessionId: 'sess_repeat_123',
    productName: 'PLR Ebook',
    amountCents: 1990,
    method: 'pix_manual',
  });

  const order2 = createOrder({
    sellerId: 'seller_x',
    slug: 'meu-slug',
    buyerSessionId: 'sess_repeat_123',
    productName: 'PLR Ebook',
    amountCents: 1990,
    method: 'pix_manual',
  });

  assert.equal(order1.id, order2.id, 'Ambas as chamadas devem retornar o mesmo pedido idempotente');
  assert.equal(order1.publicId, order2.publicId);
});

test('6. Envio de Comprovante pelo Comprador NÃO Confirma Pagamento (Permanece Pending)', async () => {
  clearOrderStoreForTesting();

  const order = createOrder({
    sellerId: 'seller_x',
    slug: 'slug-proof',
    buyerSessionId: 'buyer_proof_sess',
    productName: 'Ebook',
    amountCents: 1990,
    method: 'pix_manual',
  });

  const { req, res } = createMockReqRes({
    method: 'POST',
    body: {
      orderId: order.id,
      buyerSessionId: 'buyer_proof_sess',
      proofUrl: 'https://blob.vercel-storage.com/comprovante_123.jpg',
    },
  });

  await paymentProofHandler(req, res);
  assert.equal(res._getStatus(), 200);

  const data = res._getData();
  assert.equal(data.success, true);
  assert.equal(data.order.financialStatus, 'pending', 'Status financeiro DEVE continuar pending após envio de comprovante');

  const logs = getAuditLogsForOrder(order.id);
  assert.ok(logs.some((l) => l.action === 'proof_uploaded'), 'Deve registrar evento no log de auditoria');
});

test('7. Confirmação Manual pelo Vendedor Autenticado Libera Entrega e Registra Auditoria', async () => {
  clearOrderStoreForTesting();

  const order = createOrder({
    sellerId: 'seller_auth_valid',
    slug: 'slug-auth',
    buyerSessionId: 'buyer_sess_auth',
    productName: 'Curso Pro',
    amountCents: 2990,
    method: 'pix_manual',
    deliveryConfig: {
      type: 'digital_file',
      digitalFile: {
        fileName: 'curso_pro.pdf',
        fileUrl: 'https://blob.vercel-storage.com/curso_pro.pdf',
      },
    },
  });

  // Confirmação manual autorizada
  const { req, res } = createMockReqRes({
    method: 'POST',
    headers: { 'x-user-id': 'seller_auth_valid' },
    body: {
      orderId: order.id,
      sellerId: 'seller_auth_valid',
      justification: 'Pix recebido no Banco Inter às 15:40',
    },
  });

  await paymentConfirmManualHandler(req, res);
  assert.equal(res._getStatus(), 200);

  const data = res._getData();
  assert.equal(data.order.financialStatus, 'confirmed');
  assert.equal(data.order.deliveryStatus, 'delivered');
  assert.equal(data.order.deliveryPayload.type, 'digital_file');
  assert.equal(data.order.deliveryPayload.fileName, 'curso_pro.pdf');

  // Confere logs de auditoria
  const logs = getAuditLogsForOrder(order.id);
  assert.ok(logs.some((l) => l.action === 'manual_confirmed' && l.actor === 'seller:seller_auth_valid'));
  assert.ok(logs.some((l) => l.action === 'delivery_released'));
});

test('8. Proteção do Arquivo Digital: Comprador Pendente NÃO Recebe o Link de Download', async () => {
  clearOrderStoreForTesting();

  const order = createOrder({
    sellerId: 'seller_protect',
    slug: 'slug-protect',
    buyerSessionId: 'buyer_sess_protect',
    productName: 'Manual Secreto',
    amountCents: 1990,
    method: 'pix_manual',
    deliveryConfig: {
      type: 'digital_file',
      digitalFile: {
        fileName: 'manual.pdf',
        fileUrl: 'https://blob.vercel-storage.com/manual_secreto.pdf',
      },
    },
  });

  // Consulta de status do pedido enquanto 'pending'
  const { req, res } = createMockReqRes({
    method: 'GET',
    query: {
      orderId: order.id,
      buyerSessionId: 'buyer_sess_protect',
    },
  });

  await paymentStatusHandler(req, res);
  assert.equal(res._getStatus(), 200);

  const data = res._getData();
  assert.equal(data.order.financialStatus, 'pending');
  assert.equal(data.order.deliveryStatus, 'locked');
  assert.equal(data.order.deliveryPayload, null, 'deliveryPayload DEVE ser nulo enquanto pendente');
});

test('9. Webhook Financeiro: Confirmação Automática, Idempotência e Bloqueio de Divergência de Valor', async () => {
  clearOrderStoreForTesting();
  const previousSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  process.env.PAYMENT_WEBHOOK_SECRET = 'test-payment-webhook-secret';

  const signedWebhook = (body) => {
    const rawBody = JSON.stringify(body);
    const signature = createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('hex');
    return createMockReqRes({
      method: 'POST',
      body,
      headers: { 'x-x1-signature': `sha256=${signature}` },
    });
  };

  const order = createOrder({
    sellerId: 'seller_wh',
    slug: 'slug-wh',
    buyerSessionId: 'buyer_wh',
    productName: 'Oferta Especial',
    amountCents: 5000,
    method: 'external_link',
  });

  // 1. Webhook com valor divergente (esperava 5000 centavos, recebeu 1000)
  const reqDivergent = signedWebhook({
      order_id: order.id,
      event: 'purchase_approved',
      amount: 1000, // Divergente
      transaction_id: 'tx_div_1',
  });
  await paymentWebhookHandler(reqDivergent.req, reqDivergent.res);
  assert.equal(reqDivergent.res._getStatus(), 400, 'Deve rejeitar divergência de valor com 400');

  // 2. Webhook válido
  const reqValid = signedWebhook({
      order_id: order.id,
      event: 'purchase_approved',
      amount: 5000,
      transaction_id: 'tx_valid_100',
  });
  await paymentWebhookHandler(reqValid.req, reqValid.res);
  assert.equal(reqValid.res._getStatus(), 200);
  assert.equal(reqValid.res._getData().financialStatus, 'confirmed');

  // 3. Replay do mesmo evento (idempotente)
  const reqReplay = signedWebhook({
      order_id: order.id,
      event: 'purchase_approved',
      amount: 5000,
      transaction_id: 'tx_valid_100',
  });
  await paymentWebhookHandler(reqReplay.req, reqReplay.res);
  assert.equal(reqReplay.res._getStatus(), 200);
  assert.equal(reqReplay.res._getData().duplicate, true, 'Deve sinalizar evento duplicado sem reprocessar entrega');

  if (previousSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
  else process.env.PAYMENT_WEBHOOK_SECRET = previousSecret;
});

test('Webhook vinculado à publicação valida URL, assinatura, status e libera o produto', async () => {
  clearOrderStoreForTesting();
  clearMemory();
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
  const secret = 'local-eduzz-webhook-secret';
  const webhookId = 'local-hook-unique-123';
  process.env.NODE_ENV = 'test';
  process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = 'local-test-encryption-key';
  for (const name of envNames.slice(2)) delete process.env[name];

  try {
    await savePublication({
      slug: 'slug-webhook-local',
      seller_id: 'seller_webhook_local',
      status: 'active',
      payment_config: {
        integratedProvider: {
          enabled: true,
          provider: 'eduzz',
          webhookId,
          webhookSecretEncrypted: encryptWebhookSecret(secret),
        },
      },
    });

    const order = createOrder({
      sellerId: 'seller_webhook_local',
      slug: 'slug-webhook-local',
      buyerSessionId: 'buyer_webhook_local',
      productName: 'Produto digital',
      amountCents: 5000,
      method: 'integrated',
      deliveryConfig: {
        type: 'digital_file',
        digitalFile: {
          fileName: 'produto.pdf',
          fileUrl: 'https://files.example.test/produto.pdf',
        },
      },
    });
    const body = {
      event: 'payment.updated',
      status: 'approved',
      order: {
        id: 'provider-order-id',
        external_reference: order.publicId,
      },
      amount: 5000,
      currency: 'BRL',
      transaction_id: 'local-tx-1',
    };
    const rawBody = JSON.stringify(body);
    const signature = createHmac('sha256', secret).update(rawBody).digest('hex');

    const wrongUrl = createMockReqRes({
      method: 'POST',
      body,
      query: {
        slug: order.slug,
        provider: 'eduzz',
        webhookId: 'another-publication-hook',
      },
      headers: { 'x-eduzz-signature': `sha256=${signature}` },
    });
    await paymentWebhookHandler(wrongUrl.req, wrongUrl.res);
    assert.equal(wrongUrl.res._getStatus(), 404);
    assert.equal(getOrderById(order.id).financialStatus, 'pending');

    const validWebhook = createMockReqRes({
      method: 'POST',
      body,
      query: { slug: order.slug, provider: 'eduzz', webhookId },
      headers: { 'x-eduzz-signature': `sha256=${signature}` },
    });
    await paymentWebhookHandler(validWebhook.req, validWebhook.res);

    assert.equal(validWebhook.res._getStatus(), 200);
    assert.equal(validWebhook.res._getData().financialStatus, 'confirmed');
    assert.equal(validWebhook.res._getData().deliveryStatus, 'delivered');
    assert.equal(getOrderById(order.id).deliveryPayload.fileUrl, 'https://files.example.test/produto.pdf');
  } finally {
    clearMemory();
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('Webhook Cakto usa callback, assinatura oficial e valor decimal em reais', async () => {
  clearOrderStoreForTesting();
  clearMemory();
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
  const secret = 'local-cakto-webhook-secret';
  const webhookId = 'local-cakto-hook-123';
  process.env.NODE_ENV = 'test';
  process.env.PAYMENT_WEBHOOK_ENCRYPTION_KEY = 'local-test-encryption-key';
  for (const name of envNames.slice(2)) delete process.env[name];

  try {
    await savePublication({
      slug: 'slug-webhook-cakto',
      seller_id: 'seller_webhook_cakto',
      status: 'active',
      payment_config: {
        integratedProvider: {
          enabled: true,
          provider: 'cakto',
          webhookId,
          webhookSecretEncrypted: encryptWebhookSecret(secret),
        },
      },
    });

    const order = createOrder({
      sellerId: 'seller_webhook_cakto',
      slug: 'slug-webhook-cakto',
      buyerSessionId: 'buyer_webhook_cakto',
      productName: 'Produto digital',
      amountCents: 100000,
      method: 'integrated',
      deliveryConfig: {
        type: 'digital_file',
        digitalFile: {
          fileName: 'produto.pdf',
          fileUrl: 'https://files.example.test/produto.pdf',
        },
      },
    });
    const body = {
      secret,
      event: 'purchase_approved',
      data: [
        {
          id: 'cakto-bump-1',
          refId: 'REF-BUMP',
          status: 'paid',
          offer_type: 'orderbump',
          callback: order.publicId,
          amount: 5,
          currency: 'BRL',
        },
        {
          id: 'cakto-order-1',
          refId: 'REF-1',
          status: 'paid',
          offer_type: 'main',
          callback: order.publicId,
          amount: 1000,
          currency: 'BRL',
        },
      ],
    };
    const incompleteBody = {
      ...body,
      data: body.data.map((item) =>
        item.offer_type === 'main' ? { ...item, amount: null } : item
      ),
    };
    const incompleteWebhook = createMockReqRes({
      method: 'POST',
      body: incompleteBody,
      query: { slug: order.slug, provider: 'cakto', webhookId },
    });
    await paymentWebhookHandler(incompleteWebhook.req, incompleteWebhook.res);
    assert.equal(incompleteWebhook.res._getStatus(), 400);
    assert.equal(getOrderById(order.id).financialStatus, 'pending');

    const rawBody = JSON.stringify(body);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex');
    const webhook = createMockReqRes({
      method: 'POST',
      body,
      query: { slug: order.slug, provider: 'cakto', webhookId },
      headers: {
        'x-cakto-timestamp': timestamp,
        'x-cakto-signature': `v1=${signature}`,
      },
    });

    await paymentWebhookHandler(webhook.req, webhook.res);

    assert.equal(webhook.res._getStatus(), 200);
    assert.equal(webhook.res._getData().financialStatus, 'confirmed');
    assert.equal(webhook.res._getData().deliveryStatus, 'delivered');
    assert.equal(getOrderById(order.id).deliveryPayload.fileUrl, 'https://files.example.test/produto.pdf');
  } finally {
    clearMemory();
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('Webhook simulation endpoint cannot confirm a real order', async () => {
  clearOrderStoreForTesting();
  const order = createOrder({
    sellerId: 'seller_simulation',
    slug: 'slug-simulation',
    buyerSessionId: 'buyer_simulation',
    productName: 'Produto',
    amountCents: 5000,
    method: 'integrated',
  });
  const request = createMockReqRes({
    method: 'POST',
    body: { orderId: order.id, event: 'approved' },
    headers: { 'x-user-id': 'seller_simulation' },
  });
  request.req.query = { action: 'simulate' };

  await paymentHandler(request.req, request.res);

  assert.equal(request.res._getStatus(), 404);
  assert.equal(getOrderById(order.id).financialStatus, 'pending');
});

test('10. Máquina de Estados: Pagamento Confirmado NUNCA Regride para Pendente por Evento Antigo', () => {
  // Confirmado não pode voltar para pending, processing ou failed
  assert.equal(canTransitionFinancialStatus('confirmed', 'pending'), false, 'Confirmed nunca regride para pending');
  assert.equal(canTransitionFinancialStatus('confirmed', 'processing'), false);
  assert.equal(canTransitionFinancialStatus('confirmed', 'failed'), false);
  assert.equal(canTransitionFinancialStatus('confirmed', 'refunded'), true, 'Confirmed pode apenas transicionar para refunded');

  // Reembolsado é estado terminal
  assert.equal(canTransitionFinancialStatus('refunded', 'confirmed'), false);
  assert.equal(canTransitionFinancialStatus('refunded', 'pending'), false);
});

test('11. Cancelamento e Revogação Segura de Acesso', () => {
  clearOrderStoreForTesting();

  const order = createOrder({
    sellerId: 'seller_revoke',
    slug: 'slug-revoke',
    buyerSessionId: 'buyer_sess_revoke',
    productName: 'Produto Cancelável',
    amountCents: 1990,
    method: 'pix_manual',
  });

  // Confirma o pedido
  confirmOrderManual({
    orderId: order.id,
    sellerId: 'seller_revoke',
    justification: 'Pago via Pix',
  });

  assert.equal(order.financialStatus, 'confirmed');
  assert.equal(order.deliveryStatus, 'delivered');

  // Vendedor cancela o pedido
  const cancelResult = cancelOrder({
    orderId: order.id,
    sellerId: 'seller_revoke',
    reason: 'Solicitação do cliente',
  });

  assert.equal(cancelResult.success, true);
  assert.equal(cancelResult.order.financialStatus, 'cancelled');
  assert.equal(cancelResult.order.deliveryStatus, 'revoked', 'Entrega deve ser revogada ao cancelar pedido');
});

test('12. Conversão e Validação Rigorosa de Moeda para Pix (Apenas BRL)', () => {
  // Pix exige BRL
  const usdCheck = validateOfferForPayment({
    productName: 'Ebook Global',
    amountCents: 1990,
    currency: 'USD',
    method: 'pix_manual',
    paymentConfig: {
      pixManual: {
        enabled: true,
        keyType: 'email',
        keyValue: 'teste@pix.com',
        receiverName: 'Recebedor',
        allowProofUpload: true,
      },
    },
  });
  assert.equal(usdCheck.isValid, false, 'Pix não pode aceitar USD');
  assert.ok(usdCheck.error.includes('BRL'));

  // Conversão segura de formato para centavos sem floating-point error
  assert.equal(parsePriceToCents('R$ 19,90'), 1990);
  assert.equal(parsePriceToCents('19.90'), 1990);
  assert.equal(parsePriceToCents('1.250,50'), 125050);
  assert.equal(formatCentsToBrl(1990), 'R$ 19,90');
  assert.equal(formatCentsToBrl(125050), 'R$ 1.250,50');
});

test('parsePriceToCents usa só o primeiro preço quando há âncora', () => {
  assert.equal(parsePriceToCents('R$ 19,90 (de R$ 59,90)'), 1990);
  assert.equal(parsePriceToCents('de R$ 59,90 por R$ 19,90'), 5990);
  assert.equal(parsePriceToCents('R$ 1.250,50'), 125050);
});
