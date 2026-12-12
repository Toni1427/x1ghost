import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowedDurableBackends,
  isTestRun,
} from '../server/src/testIsolation.js';
import agentsHandler, {
  clearAgentsMemory,
  setSupabaseClient as setAgentSupabaseClient,
} from '../api/agents.js';
import {
  setSupabaseClient as setSubSupabaseClient,
  clearSubscriptionMemory,
} from '../server/src/subscriptionStore.js';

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
/* Mock de Supabase compartilhado (agents + subscriptions)           */
/* ------------------------------------------------------------------ */
/*
 * O estado é mantido em um objeto compartilhado para que a assinatura
 * possa ser alterada (ex: remover o plano) sem perder os agentes já
 * criados — necessário no teste de toggle "ligar sem plano".
 */
const estado = {
  subscriptionRow: null,
  agentes: [],
  nextSeq: 1,
};

function installSupabaseMock(subscriptionRow) {
  estado.subscriptionRow = subscriptionRow;

  const mock = {
    from: (table) => {
      if (table === 'subscriptions' || table === 'public.subscriptions') {
        return {
          select: (...args) => {
            assert.ok(args.length > 0);
            return {
              eq: (...eqArgs) => {
                assert.ok(eqArgs.length >= 2);
                return {
                  maybeSingle: () => ({ data: estado.subscriptionRow, error: null }),
                };
              },
            };
          },
          upsert: () => ({ error: null }),
        };
      }

      // Tabela agents (criação, listagem, contagem, toggle, delete).
      return {
        select: (...args) => {
          assert.ok(args.length > 0);
          return {
            eq: (...eqArgs) => {
              assert.ok(eqArgs.length >= 2);
              const countAtivos = estado.agentes.filter((a) => a.status === 'active').length;
              const result = {
                eq: (...nextEqArgs) => {
                  assert.ok(nextEqArgs.length >= 2);
                  return result;
                },
                order: () => ({ data: estado.agentes, error: null }),
                maybeSingle: () => {
                  const [col, val] = eqArgs;
                  if (col === 'id') {
                    return {
                      data: estado.agentes.find((a) => a.id === val) || null,
                      error: null,
                    };
                  }
                  if (col === 'slug') {
                    return {
                      data: estado.agentes.find((a) => a.slug === val) || null,
                      error: null,
                    };
                  }
                  return { data: null, error: null };
                },
                single: () => {
                  const [col, val] = eqArgs;
                  if (col === 'id') {
                    return {
                      data: estado.agentes.find((a) => a.id === val) || null,
                      error: null,
                    };
                  }
                  return { data: null, error: null };
                },
                count: countAtivos,
              };
              return result;
            },
          };
        },
        insert: (rows) => {
          const row = rows[0];
          const novo = { ...row, id: row.id || `agent_${estado.nextSeq++}` };
          estado.agentes.push(novo);
          return {
            select: () => ({
              single: () => ({ data: novo, error: null }),
            }),
          };
        },
        update: (updates) => {
          const result = {
            eq: (...eqArgs) => {
              const [col, val] = eqArgs;
              if (col === 'id') {
                const idx = estado.agentes.findIndex((a) => a.id === val);
                if (idx !== -1) {
                  estado.agentes[idx] = { ...estado.agentes[idx], ...updates };
                }
              }
              return result;
            },
          };
          return result;
        },
        delete: () => {
          return {
            eq: (...eqArgs) => {
              const [col, val] = eqArgs;
              if (col === 'id') {
                estado.agentes = estado.agentes.filter((a) => a.id !== val);
              }
              return { error: null };
            },
          };
        },
      };
    },
  };

  setAgentSupabaseClient(mock);
  setSubSupabaseClient(mock);

  return {
    reset: () => {
      estado.subscriptionRow = null;
      estado.agentes = [];
      estado.nextSeq = 1;
    },
  };
}

function uninstallSupabaseMock() {
  setAgentSupabaseClient(null);
  setSubSupabaseClient(null);
}

/* ------------------------------------------------------------------ */
/* Isolamento                                                         */
/* ------------------------------------------------------------------ */

test('isolamento: durante os testes nenhum backend durável é usado', () => {
  assert.equal(isTestRun(), true);
  const allowed = allowedDurableBackends();
  assert.equal(allowed.supabase, false);
  assert.equal(allowed.blob, false);
});

/* ------------------------------------------------------------------ */
/* Planos por assinatura — trava de criação                           */
/* ------------------------------------------------------------------ */

test('essencial permite 1 agente ativo e bloqueia o 2º', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_essencial';

  installSupabaseMock({
    id: 'sub_1',
    seller_id: userId,
    plan: 'essencial',
    status: 'active',
    price_cents: 5990,
    current_period_start: new Date().toISOString(),
    current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });

  try {
    const r1 = await invoke('POST', userId, AGENTE_BASE('agente-essencial-1'));
    assert.equal(r1._status, 201, `1º agente falhou: ${JSON.stringify(r1._body)}`);

    const r2 = await invoke('POST', userId, AGENTE_BASE('agente-essencial-2'));
    assert.equal(r2._status, 403, `2º agente deveria ser bloqueado: ${JSON.stringify(r2._body)}`);
    assert.ok(/1 agente/.test(r2._body.error), 'Mensagem esperada: ' + r2._body.error);
  } finally {
    uninstallSupabaseMock();
  }
});

test('profissional permite 3 agentes ativos e bloqueia o 4º', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_profissional';

  installSupabaseMock({
    id: 'sub_2',
    seller_id: userId,
    plan: 'profissional',
    status: 'active',
    price_cents: 8990,
    current_period_start: new Date().toISOString(),
    current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });

  try {
    const criados = [];
    for (let i = 1; i <= 3; i++) {
      const res = await invoke('POST', userId, AGENTE_BASE(`agente-pro-${i}`));
      assert.equal(res._status, 201, `agente ${i} falhou: ${JSON.stringify(res._body)}`);
      criados.push(res._body);
    }
    assert.equal(criados.length, 3);

    const res4 = await invoke('POST', userId, AGENTE_BASE('agente-pro-4'));
    assert.equal(res4._status, 403, `4º agente deveria ser bloqueado: ${JSON.stringify(res4._body)}`);
    assert.ok(/3 agentes/.test(res4._body.error), 'Mensagem esperada: ' + res4._body.error);
  } finally {
    uninstallSupabaseMock();
  }
});

test('sem plano não cria agente (403)', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_sem_plano';

  installSupabaseMock(null);

  try {
    const res = await invoke('POST', userId, AGENTE_BASE('agente-sem-plano'));
    assert.equal(res._status, 403, `esperado 403: ${JSON.stringify(res._body)}`);
    assert.ok(/plano|assinatura/.test(res._body.error), 'Mensagem esperada: ' + res._body.error);
  } finally {
    uninstallSupabaseMock();
  }
});

test('assinatura vencida bloqueia criação de agente', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_vencido';

  installSupabaseMock({
    id: 'sub_3',
    seller_id: userId,
    plan: 'essencial',
    status: 'expired',
    price_cents: 5990,
    current_period_start: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
    current_period_end: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString(),
  });

  try {
    const res = await invoke('POST', userId, AGENTE_BASE('agente-vencido'));
    assert.equal(res._status, 403, `esperado 403: ${JSON.stringify(res._body)}`);
    assert.ok(/expir|venc|inativ/.test(res._body.error), 'Mensagem esperada: ' + res._body.error);
  } finally {
    uninstallSupabaseMock();
  }
});

test('cancelar assinatura bloqueia criação de agente', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_cancelado';

  installSupabaseMock({
    id: 'sub_4',
    seller_id: userId,
    plan: 'profissional',
    status: 'canceled',
    price_cents: 8990,
    current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });

  try {
    const res = await invoke('POST', userId, AGENTE_BASE('agente-cancelado'));
    assert.equal(res._status, 403, `esperado 403: ${JSON.stringify(res._body)}`);
    assert.ok(/cancel/.test(res._body.error), 'Mensagem esperada: ' + res._body.error);
  } finally {
    uninstallSupabaseMock();
  }
});

/* ------------------------------------------------------------------ */
/* Trava ao ligar (toggle)                                            */
/* ------------------------------------------------------------------ */

test('toggle bloqueia ligar agente sem plano ativo', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_toggle_sem_plano';

  installSupabaseMock({
    id: 'sub_toggle',
    seller_id: userId,
    plan: 'essencial',
    status: 'active',
    price_cents: 5990,
    current_period_start: new Date().toISOString(),
    current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });

  try {
    const criacao = await invoke('POST', userId, AGENTE_BASE('agente-toggle'));
    assert.equal(criacao._status, 201);
    const agenteId = criacao._body.id;

    const off = await invoke('POST', userId, {}, `${agenteId}/toggle`);
    assert.equal(off._status, 200);
    assert.equal(off._body.status, 'inactive');

    // Remove a assinatura sem perder o agente criado.
    installSupabaseMock(null);

    const on = await invoke('POST', userId, {}, `${agenteId}/toggle`);
    assert.equal(on._status, 403, `esperado 403 ao ligar sem plano: ${JSON.stringify(on._body)}`);
  } finally {
    uninstallSupabaseMock();
  }
});

test('toggle permite ligar agente com plano ativo', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_toggle_com_plano';

  installSupabaseMock({
    id: 'sub_5',
    seller_id: userId,
    plan: 'essencial',
    status: 'active',
    price_cents: 5990,
    current_period_start: new Date().toISOString(),
    current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });

  try {
    const criacao = await invoke('POST', userId, AGENTE_BASE('agente-toggle-plano'));
    assert.equal(criacao._status, 201);
    const agenteId = criacao._body.id;

    const off = await invoke('POST', userId, {}, `${agenteId}/toggle`);
    assert.equal(off._status, 200);
    assert.equal(off._body.status, 'inactive');

    const on = await invoke('POST', userId, {}, `${agenteId}/toggle`);
    assert.equal(on._status, 200);
    assert.equal(on._body.status, 'active');
    assert.ok(/ligado/.test(on._body.message));
  } finally {
    uninstallSupabaseMock();
  }
});

/* ------------------------------------------------------------------ */
/* Consulta de assinatura (GET /api/agents/subscription)             */
/* ------------------------------------------------------------------ */

test('GET /api/agents/subscription retorna plano e limite', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_consulta';

  installSupabaseMock({
    id: 'sub_6',
    seller_id: userId,
    plan: 'profissional',
    status: 'active',
    price_cents: 8990,
    current_period_start: new Date().toISOString(),
    current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });

  try {
    const res = await invoke('GET', userId, null, 'subscription');
    assert.equal(res._status, 200, JSON.stringify(res._body));
    assert.equal(res._body.hasActiveSubscription, true);
    assert.equal(res._body.plan, 'profissional');
    assert.equal(res._body.status, 'active');
    assert.equal(res._body.activeAgentsLimit, 3);
    assert.ok(Array.isArray(res._body.plans));
    assert.equal(res._body.plans.length, 2);
  } finally {
    uninstallSupabaseMock();
  }
});

test('GET /api/agents/subscription sem plano retorna hasActiveSubscription false', async () => {
  clearAgentsMemory();
  clearSubscriptionMemory();
  estado.subscriptionRow = null;
  estado.agentes = [];
  estado.nextSeq = 1;
  const userId = 'seller_consulta_sem_plano';

  installSupabaseMock(null);

  try {
    const res = await invoke('GET', userId, null, 'subscription');
    assert.equal(res._status, 200, JSON.stringify(res._body));
    assert.equal(res._body.hasActiveSubscription, false);
    assert.equal(res._body.plan, null);
    assert.equal(res._body.activeAgentsLimit, 0);
    assert.equal(res._body.canCreateMore, false);
  } finally {
    uninstallSupabaseMock();
  }
});
