import assert from 'node:assert/strict';
import test from 'node:test';
import webhookHandler from '../api/webhook.js';
import {
  listPlans,
  setSupabaseClient,
  clearSubscriptionMemory,
} from '../server/src/subscriptionStore.js';

const ESSENCIAL_ID = '359ef7ea-1182-4fa7-a0a7-df0fa5f4063b';
const PROFISSIONAL_ID = '1f5ae1de-a0cc-45a3-87f9-f72301525286';

function mockRes() {
  const res = {
    _status: null,
    _body: null,
    setHeader() { return res; },
    status(code) { res._status = code; return res; },
    json(body) { res._body = body; return res; },
    end() { return res; },
  };
  return res;
}

function captureSupabase() {
  const inserts = [];
  const upserts = [];
  setSupabaseClient({
    from(table) {
      return {
        insert(row) { inserts.push({ table, row }); return Promise.resolve({ error: null }); },
        upsert(row) { upserts.push({ table, row }); return Promise.resolve({ error: null }); },
      };
    },
  });
  return { inserts, upserts };
}

function caktoReq(event, productId, secret = 'segredo-teste') {
  return {
    method: 'POST',
    url: '/api/cakto-webhook',
    headers: {},
    body: {
      secret,
      event,
      data: {
        id: 'pedido-1',
        status: 'paid',
        product: { id: productId, name: 'X1 Ghost' },
        customer: { name: 'Comprador', email: 'comprador@exemplo.com' },
        amount: 69.9,
      },
    },
  };
}

test.beforeEach(() => {
  process.env.CAKTO_WEBHOOK_SECRET = 'segredo-teste';
  delete process.env.CAKTO_PRODUCT_ESSENCIAL_ID;
  delete process.env.CAKTO_PRODUCT_PROFISSIONAL_ID;
  delete process.env.CLERK_SECRET_KEY;
  clearSubscriptionMemory();
});

test('preços dos planos atualizados para R$ 69,90 / R$ 99,90', () => {
  const plans = listPlans();
  assert.equal(plans[0].priceCents, 6990);
  assert.equal(plans[0].priceFormatted, 'R$ 69,90');
  assert.equal(plans[1].priceCents, 9990);
  assert.equal(plans[1].priceFormatted, 'R$ 99,90');
});

test('Cakto purchase_approved do Essencial vira pendente sem Clerk', async () => {
  const { inserts } = captureSupabase();
  const res = mockRes();
  await webhookHandler(caktoReq('purchase_approved', ESSENCIAL_ID), res);
  assert.equal(res._status, 202);
  assert.equal(res._body.plan, 'essencial');
  assert.equal(res._body.status, 'pending_link');
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].table, 'subscription_pending_links');
  assert.equal(inserts[0].row.plan, 'essencial');
  assert.equal(inserts[0].row.email, 'comprador@exemplo.com');
});

test('Cakto subscription_renewed do Profissional mapeia o plano', async () => {
  captureSupabase();
  const res = mockRes();
  await webhookHandler(caktoReq('subscription_renewed', PROFISSIONAL_ID), res);
  assert.equal(res._status, 202);
  assert.equal(res._body.plan, 'profissional');
});

test('Cakto com secret errado é rejeitado', async () => {
  captureSupabase();
  const res = mockRes();
  await webhookHandler(caktoReq('purchase_approved', ESSENCIAL_ID, 'errado'), res);
  assert.equal(res._status, 401);
});

test('Cakto produto não mapeado é ignorado com 200', async () => {
  const { inserts, upserts } = captureSupabase();
  const res = mockRes();
  await webhookHandler(caktoReq('purchase_approved', 'outro-produto'), res);
  assert.equal(res._status, 200);
  assert.equal(res._body.ignored, true);
  assert.equal(inserts.length + upserts.length, 0);
});

test('Cakto evento informativo não ativa nem cancela', async () => {
  const { inserts, upserts } = captureSupabase();
  const res = mockRes();
  await webhookHandler(caktoReq('pix_gerado', ESSENCIAL_ID), res);
  assert.equal(res._status, 200);
  assert.equal(res._body.ignored, true);
  assert.equal(inserts.length + upserts.length, 0);
});
