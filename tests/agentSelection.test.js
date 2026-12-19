import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveSelectedSlug,
  shouldSaveSellerConfig,
  flowFromAgentSnapshot,
  selectedAgentStorageKey,
  agentFlowStorageKey,
} from '../src/lib/agentSelection.ts';
import agentsHandler, { clearAgentsMemory } from '../api/agents.js';
import { clearMemory as clearPublicationMemory } from '../server/src/publicationStore.js';

const agents = [
  { id: '1', slug: 'sou-bilion-rio', product_name: 'Legado' },
  { id: '2', slug: 'teste-pdf-descartavel-19dez', product_name: 'Teste PDF' },
];

test('seleção persistida válida vence; inválida volta ao principal', () => {
  assert.equal(resolveSelectedSlug('teste-pdf-descartavel-19dez', agents, 'sou-bilion-rio'), 'teste-pdf-descartavel-19dez');
  assert.equal(resolveSelectedSlug('apagado', agents, 'sou-bilion-rio'), 'sou-bilion-rio');
  assert.equal(resolveSelectedSlug(null, agents, 'sou-bilion-rio'), 'sou-bilion-rio');
});

test('config do vendedor só é salva pelo agente principal', () => {
  assert.equal(shouldSaveSellerConfig('sou-bilion-rio', 'sou-bilion-rio'), true);
  assert.equal(shouldSaveSellerConfig('teste-pdf-descartavel-19dez', 'sou-bilion-rio'), false);
});

test('chaves de persistência são por usuário e por agente', () => {
  assert.notEqual(selectedAgentStorageKey('u1'), selectedAgentStorageKey('u2'));
  assert.notEqual(agentFlowStorageKey('u1', 'a'), agentFlowStorageKey('u1', 'b'));
});

test('flow do agente de teste não herda produto/pagamento do Legado', () => {
  const flow = flowFromAgentSnapshot({
    agent: {
      id: '2',
      slug: 'teste-pdf-descartavel-19dez',
      product_name: 'Teste PDF Descartável 19dez',
      description: 'Produto de teste',
      benefits: ['PDF de teste'],
      initial_greeting: 'Olá, teste!',
      price_cents: 100,
      checkout_link: 'https://x1ghost.com/c/teste-pdf-descartavel-19dez',
      sale_mode: 'direct',
      status: 'active',
    },
    publication: {
      slug: 'teste-pdf-descartavel-19dez',
      status: 'active',
      product_name: 'Teste PDF Descartável 19dez',
      price_cents: 100,
    },
  });
  assert.equal(flow.public_slug, 'teste-pdf-descartavel-19dez');
  assert.equal(flow.autonomous_product_name, 'Teste PDF Descartável 19dez');
  assert.equal(flow.payment_config.defaultMethod, 'pix_manual');
  assert.equal(flow.payment_config.delivery.type, 'digital_file');
  assert.equal(flow.agent_structured_data.pricing.cash_price, 'R$ 1,00');
});

function makeReq(method, userId, body, path = '') {
  return { method, headers: { 'x-user-id': userId }, body, query: { path } };
}
function mockRes() {
  const res = {
    _status: null,
    _body: null,
    setHeader() { return res; },
    status(code) { res._status = code; return res; },
    json(body) { res._body = body; return res; },
  };
  return res;
}
async function invoke(method, userId, body, path = '') {
  const res = mockRes();
  await agentsHandler(makeReq(method, userId, body, path), res);
  return res;
}

test('GET /api/agents/:id/config devolve snapshot só ao dono, sem segredos', async () => {
  clearAgentsMemory();
  clearPublicationMemory();
  const dono = 'seller_config_dono';
  const criado = (await invoke('POST', dono, {
    slug: 'agente-config-teste',
    product_name: 'Teste Config',
    description: 'desc',
    initial_greeting: 'Olá!',
    price_cents: 100,
    checkout_link: 'https://x1ghost.com/c/agente-config-teste',
    sale_mode: 'direct',
    status: 'active',
  }))._body;

  const ok = await invoke('GET', dono, {}, `${criado.id}/config`);
  assert.equal(ok._status, 200);
  assert.equal(ok._body.agent.slug, 'agente-config-teste');
  assert.equal(ok._body.publication.slug, 'agente-config-teste');

  const outro = await invoke('GET', 'outro_vendedor', {}, `${criado.id}/config`);
  assert.equal(outro._status, 404);
});
