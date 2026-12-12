import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowedDurableBackends,
  isTestRun,
} from '../server/src/testIsolation.js';
import agentsHandler, {
  clearAgentsMemory,
  setSupabaseClient,
} from '../api/agents.js';
import {
  loadPublication,
  clearMemory as clearPublicationMemory,
} from '../server/src/publicationStore.js';

/* ------------------------------------------------------------------ */
/* Helpers de requisição/resposta mock                                */
/* ------------------------------------------------------------------ */

function makeReq(method, userId, body, path = '') {
  return {
    method,
    headers: { 'x-user-id': userId },
    body,
    query: { path },
  };
}

function mockRes() {
  const res = {
    _headers: {},
    _status: null,
    _body: null,
    setHeader() {
      return res;
    },
    status(code) {
      res._status = code;
      return res;
    },
    json(body) {
      res._body = body;
      return res;
    },
  };
  return res;
}

async function invoke(method, userId, body, path = '') {
  const req = makeReq(method, userId, body, path);
  const res = mockRes();
  await agentsHandler(req, res);
  return res;
}

const AGENTE_BASE = (slug = `ag-${Date.now()}`) => ({
  slug,
  product_name: 'Método X1',
  description: 'Descrição do método',
  initial_greeting: 'Olá! Em que posso ajudar?',
  price_cents: 19700,
  checkout_link: 'https://pay.kiwify.com.br/PEkfmo3',
  sale_mode: 'external',
  status: 'active',
});

/* ------------------------------------------------------------------ */
/* Isolamento de ambiente                                             */
/* ------------------------------------------------------------------ */

test('isolamento: durante os testes nenhum backend durável é usado', () => {
  assert.equal(isTestRun(), true);
  const allowed = allowedDurableBackends();
  assert.equal(allowed.supabase, false);
  assert.equal(allowed.blob, false);
});

/* ------------------------------------------------------------------ */
/* CRUD de agentes (memória)                                          */
/* ------------------------------------------------------------------ */

test('cria até 3 agentes ativos e bloqueia o 4º', async () => {
  clearAgentsMemory();
  const userId = 'seller_3agentes';

  const criados = [];
    for (let i = 1; i <= 3; i++) {
    const res = await invoke('POST', userId, AGENTE_BASE(`agente-${i}`));
    assert.equal(res._status, 201, `agente ${i} falhou: ${JSON.stringify(res._body)}`);
    criados.push(res._body);
  }

  assert.equal(criados.length, 3);

  // 4º agente ativo deve ser bloqueado pelo limite do plano.
  const res4 = await invoke('POST', userId, AGENTE_BASE('agente-4'));
  assert.equal(res4._status, 403);
  assert.ok(/3 agentes/.test(res4._body.error), 'Mensagem esperada: ' + res4._body.error);

  // Listagem do vendedor deve conter exatamente os 3 agentes.
  const list = await invoke('GET', userId);
  assert.equal(list._status, 200);
  assert.equal(list._body.length, 3);
});

test('slug duplicado é rejeitado com 409', async () => {
  clearAgentsMemory();
  const userId = 'seller_slug';

  const r1 = await invoke('POST', userId, AGENTE_BASE('minha-loja'));
  assert.equal(r1._status, 201);

  const r2 = await invoke('POST', userId, { ...AGENTE_BASE('minha-loja'), id: undefined });
  assert.equal(r2._status, 409);
  assert.ok(/já está em uso/.test(r2._body.error));
});

test('lista não vaza agentes de outro vendedor', async () => {
  clearAgentsMemory();
  const dono = 'seller_dono';
  const outro = 'seller_outro';

  await invoke('POST', dono, AGENTE_BASE('agente-dono'));

  const listOutro = await invoke('GET', outro);
  assert.equal(listOutro._status, 200);
  assert.equal(listOutro._body.length, 0);

  const listDono = await invoke('GET', dono);
  assert.equal(listDono._body.length, 1);
});

test('PATCH atualiza campos do agente', async () => {
  clearAgentsMemory();
  const userId = 'seller_patch';
  const criado = (await invoke('POST', userId, AGENTE_BASE('agente-patch')))._body;

  const res = await invoke('PATCH', userId, {
    product_name: 'Novo Nome',
    price_cents: 29900,
  }, criado.id);
  assert.equal(res._status, 200);

  const list = await invoke('GET', userId);
  const atualizado = list._body.find((a) => a.id === criado.id);
  assert.equal(atualizado.product_name, 'Novo Nome');
  assert.equal(atualizado.price_cents, 29900);
});

test('toggle desliga e liga o agente, refletindo no link público', async () => {
  clearAgentsMemory();
  clearPublicationMemory();
  const userId = 'seller_toggle';
  const slug = 'agente-toggle';

  const criado = (await invoke('POST', userId, AGENTE_BASE(slug)))._body;
  assert.equal(criado.status, 'active');

  // Desliga.
  const off = await invoke('POST', userId, {}, `${criado.id}/toggle`);
  assert.equal(off._status, 200);
  assert.equal(off._body.status, 'inactive');
  assert.ok(/desligado/.test(off._body.message));

  // Link público deve refletir pausa.
  const publicado = (await loadPublication(slug)).publication;
  assert.equal(publicado.status, 'paused');

  // Liga novamente.
  const on = await invoke('POST', userId, {}, `${criado.id}/toggle`);
  assert.equal(on._status, 200);
  assert.equal(on._body.status, 'active');
  assert.ok(/ligado/.test(on._body.message));

  const publicado2 = (await loadPublication(slug)).publication;
  assert.equal(publicado2.status, 'active');
});

test('exclui agente que não tem pedidos vinculados', async () => {
  clearAgentsMemory();
  const userId = 'seller_del';
  const criado = (await invoke('POST', userId, AGENTE_BASE('agente-del')))._body;

  const res = await invoke('DELETE', userId, {}, criado.id);
  assert.equal(res._status, 200);

  const list = await invoke('GET', userId);
  assert.equal(list._body.length, 0);
});

test('retorna 404 ao acessar agente inexistente ou de outro vendedor', async () => {
  clearAgentsMemory();
  const userId = 'seller_404';
  await invoke('POST', userId, AGENTE_BASE('agente-404'));

  const off = await invoke('POST', 'outro_vendedor', {}, 'id-inexistente/toggle');
  assert.equal(off._status, 404);

  const del = await invoke('DELETE', 'outro_vendedor', {}, 'id-inexistente');
  assert.equal(del._status, 404);
});

/* ------------------------------------------------------------------ */
/* Caminho Supabase (cliente injetado)                                */
/* ------------------------------------------------------------------ */

test('usa cliente Supabase injetado quando disponível', async () => {
  clearAgentsMemory();
  const userId = 'seller_supabase_mock';

  const agentes = [
    { id: 'a1', seller_id: userId, slug: 'mock-1', status: 'active' },
    { id: 'a2', seller_id: userId, slug: 'mock-2', status: 'inactive' },
  ];

  const mock = {
    from: (table) => {
      if (table === 'public_attendances') {
        // Migração segura: não há publicações para migrar neste teste.
        return {
          select: () => ({
            eq: () => ({ data: [], error: null }),
          }),
        };
      }
      assert.equal(table, 'agents');
      return {
        select: (...args) => {
          assert.ok(args.length > 0);
          return {
            eq: (...eqArgs) => {
              assert.ok(eqArgs.length >= 2);
              return {
                order: () => ({ data: agentes, error: null }),
                maybeSingle: () => ({ data: null, error: null }),
              };
            },
          };
        },
      };
    },
  };

  setSupabaseClient(mock);
  try {
    const res = await invoke('GET', userId);
    assert.equal(res._status, 200);
    assert.equal(res._body.length, 2);
    assert.equal(res._body[0].id, 'a1');
  } finally {
    setSupabaseClient(null);
    clearAgentsMemory();
  }
});
