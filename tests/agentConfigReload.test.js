import assert from 'node:assert/strict';
import test from 'node:test';
import agentConfigHandler from '../api/agent/config.js';

/**
 * REGRESSÃO do BUG DE RELOAD (08/12/2026).
 *
 * O ciclo que quebrava em produção era:
 *   1. o vendedor salvava a aba "Checkout e Pagamentos";
 *   2. o backend gravava em `public_metadata.agentConfig` do Clerk;
 *   3. o payload passava de 8.192 bytes -> Clerk devolvia 422;
 *   4. o erro era engolido e a API respondia 200 "salvou";
 *   5. ao recarregar, o GET devolvia a config ANTIGA (sem `payment_config`)
 *      -> a aba Checkout aparecia vazia.
 *
 * Aqui travamos o comportamento correto: o que foi salvo volta no GET,
 * com `payment_config` inteiro.
 */

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(key, value) {
      this.headers[key] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}

function createMockReq({ method, headers = {}, body = {}, query = {} } = {}) {
  return { method, headers, body, query };
}

const USER_ID = 'seller_reload_regressao';

async function saveConfig(res, flow) {
  await agentConfigHandler(
    createMockReq({
      method: 'POST',
      headers: { 'x-user-id': USER_ID },
      body: {
        userId: USER_ID,
        mode: 'autonomous',
        autonomous_prompt: 'Venda o curso X1 Ghost com acesso imediato.',
        autonomous_checkout_link: 'https://pay.kiwify.com.br/PEkfmo3',
        flow,
        skip_extraction: true,
      },
    }),
    res
  );
  return res;
}

async function loadConfig(res) {
  await agentConfigHandler(
    createMockReq({ method: 'GET', headers: { 'x-user-id': USER_ID } }),
    res
  );
  return res;
}

test('reload: o checkout salvo volta INTEIRO no GET seguinte (aba não fica vazia)', async () => {
  const flow = {
    id: 'flow_x1_ghost_global',
    mode: 'autonomous',
    public_slug: 'minha-loja',
    payment_config: {
      enabledMethods: ['external_link'],
      defaultMethod: 'external_link',
      externalLink: {
        enabled: true,
        url: 'https://pay.kiwify.com.br/PEkfmo3',
        deliveryByCheckout: false,
      },
      pixManual: {
        enabled: false,
        keyType: 'phone',
        keyValue: '+5511999999999',
        receiverName: 'Loja X1',
        bankName: 'Banco Teste',
        allowProofUpload: false,
      },
      integratedProvider: {
        enabled: false,
        provider: 'kiwify',
        status: 'not_configured',
      },
      delivery: {
        type: 'digital_file',
        digitalFile: {
          fileName: 'curso.pdf',
          fileUrl: 'https://blob.exemplo.com/curso.pdf',
        },
        instructionsText: 'Baixe pelo link liberado.',
      },
    },
  };

  const saveRes = createMockRes();
  await saveConfig(saveRes, flow);
  assert.equal(saveRes.statusCode, 200);
  assert.equal(saveRes.body.success, true);

  const loadRes = createMockRes();
  await loadConfig(loadRes);
  assert.equal(loadRes.statusCode, 200);

  const saved = loadRes.body.flow?.payment_config;
  assert.ok(saved, 'A config precisa voltar com `payment_config` (senão a aba fica vazia).');
  assert.equal(saved.defaultMethod, 'external_link');
  assert.equal(saved.externalLink.url, 'https://pay.kiwify.com.br/PEkfmo3');
  assert.equal(saved.pixManual.keyValue, '+5511999999999');
  assert.equal(saved.pixManual.receiverName, 'Loja X1');
  assert.equal(saved.pixManual.bankName, 'Banco Teste');
  assert.equal(saved.pixManual.allowProofUpload, false);
  assert.equal(saved.integratedProvider.provider, 'kiwify');
  assert.equal(saved.delivery.type, 'digital_file');
  assert.equal(saved.delivery.digitalFile.fileName, 'curso.pdf');
  assert.equal(saved.delivery.digitalFile.fileUrl, 'https://blob.exemplo.com/curso.pdf');
  assert.equal(loadRes.body.flow.public_slug, 'minha-loja');
});

test('reload: salvar duas vezes não perde o payment_config da primeira', async () => {
  const first = createMockRes();
  await saveConfig(first, {
    id: 'flow_x1_ghost_global',
    public_slug: 'minha-loja',
    payment_config: {
      enabledMethods: ['pix_manual'],
      defaultMethod: 'pix_manual',
      pixManual: {
        enabled: true,
        keyType: 'email',
        keyValue: 'pix@loja.com',
        receiverName: 'Loja X1',
        allowProofUpload: true,
      },
    },
  });
  assert.equal(first.statusCode, 200);

  const second = createMockRes();
  await saveConfig(second, {
    id: 'flow_x1_ghost_global',
    public_slug: 'minha-loja',
    payment_config: {
      enabledMethods: ['pix_manual'],
      defaultMethod: 'pix_manual',
      pixManual: {
        enabled: true,
        keyType: 'email',
        keyValue: 'pix@loja.com',
        receiverName: 'Loja X1',
        allowProofUpload: true,
      },
    },
  });
  assert.equal(second.statusCode, 200);

  const loadRes = createMockRes();
  await loadConfig(loadRes);
  assert.equal(loadRes.body.flow.payment_config.pixManual.keyValue, 'pix@loja.com');
  assert.equal(loadRes.body.flow.payment_config.defaultMethod, 'pix_manual');
});

test('reload: GET sem userId devolve a config anônima sem quebrar', async () => {
  const res = createMockRes();
  await agentConfigHandler(createMockReq({ method: 'GET' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.userId, 'anonymous');
  assert.equal(res.body.mode, 'autonomous');
});
