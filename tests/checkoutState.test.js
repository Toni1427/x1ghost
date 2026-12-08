import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCheckoutState,
  checkoutStateSignature,
  DEFAULT_CHECKOUT_STATE,
  isCheckoutMode,
  isDeliveryType,
  isPixKeyType,
  isWebhookProvider,
} from '../src/lib/checkoutState.ts';

/**
 * BUG DE RELOAD (08/12/2026): o `FlowBuilder` inicializava os `useState` de
 * checkout apenas no primeiro render (com o `defaultFlow` local). Depois do
 * reload, a config do servidor chegava e a aba "Checkout e Pagamentos" ficava
 * vazia. Estes testes travam a reidratação completa.
 */

test('checkout: reidrata TODOS os campos salvos no servidor', () => {
  const state = buildCheckoutState({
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
      type: 'external_url',
      externalUrl: { url: 'https://loja.exemplo.com/download' },
      instructionsText: 'Acesse o link para baixar.',
    },
  });

  assert.equal(state.checkoutMode, 'external_link');
  assert.equal(state.enablePix, false);
  assert.equal(state.pixKeyType, 'phone');
  assert.equal(state.pixKeyValue, '+5511999999999');
  assert.equal(state.pixReceiverName, 'Loja X1');
  assert.equal(state.pixBankName, 'Banco Teste');
  assert.equal(state.allowProofUpload, false);
  assert.equal(state.deliveryType, 'external_url');
  assert.equal(state.deliveryExternalUrl, 'https://loja.exemplo.com/download');
  assert.equal(state.deliveryInstructions, 'Acesse o link para baixar.');
  assert.equal(state.webhookProvider, 'kiwify');
});

test('checkout: reidrata o arquivo digital (nome + url)', () => {
  const state = buildCheckoutState({
    enabledMethods: ['integrated'],
    defaultMethod: 'integrated',
    integratedProvider: {
      enabled: true,
      provider: 'cakto',
      status: 'not_configured',
    },
    delivery: {
      type: 'digital_file',
      digitalFile: {
        fileName: 'curso-completo.pdf',
        fileUrl: 'https://blob.exemplo.com/curso-completo.pdf',
      },
    },
  });

  assert.equal(state.deliveryType, 'digital_file');
  assert.equal(state.deliveryFileName, 'curso-completo.pdf');
  assert.equal(state.deliveryFileUrl, 'https://blob.exemplo.com/curso-completo.pdf');
  assert.equal(state.webhookProvider, 'cakto');
});

test('checkout: config ausente ou inválida cai nos defaults (nunca undefined)', () => {
  assert.deepEqual(buildCheckoutState(null), DEFAULT_CHECKOUT_STATE);
  assert.deepEqual(buildCheckoutState(undefined), DEFAULT_CHECKOUT_STATE);
  assert.deepEqual(buildCheckoutState({}), DEFAULT_CHECKOUT_STATE);

  const invalid = buildCheckoutState({
    enabledMethods: [],
    defaultMethod: 'modo_desconhecido',
    pixManual: { keyType: 'chave', keyValue: 123 },
    delivery: { type: 'nada' },
    integratedProvider: { provider: 'desconhecido' },
  });

  assert.equal(invalid.checkoutMode, DEFAULT_CHECKOUT_STATE.checkoutMode);
  assert.equal(invalid.pixKeyType, DEFAULT_CHECKOUT_STATE.pixKeyType);
  assert.equal(invalid.pixKeyValue, '');
  assert.equal(invalid.deliveryType, DEFAULT_CHECKOUT_STATE.deliveryType);
  assert.equal(invalid.webhookProvider, DEFAULT_CHECKOUT_STATE.webhookProvider);
});

test('checkout: assinatura muda quando algum campo da tela muda', () => {
  const base = buildCheckoutState({
    enabledMethods: ['pix_manual'],
    defaultMethod: 'pix_manual',
    pixManual: {
      enabled: true,
      keyType: 'email',
      keyValue: 'pix@loja.com',
      receiverName: 'Loja',
      allowProofUpload: true,
    },
  });

  const changed = buildCheckoutState({
    enabledMethods: ['pix_manual'],
    defaultMethod: 'pix_manual',
    pixManual: {
      enabled: true,
      keyType: 'email',
      keyValue: 'novo@loja.com',
      receiverName: 'Loja',
      allowProofUpload: true,
    },
  });

  assert.notEqual(checkoutStateSignature(base), checkoutStateSignature(changed));
  assert.equal(checkoutStateSignature(base), checkoutStateSignature({ ...base }));
});

test('checkout: valida os domínios aceitos', () => {
  assert.equal(isCheckoutMode('pix_manual'), true);
  assert.equal(isCheckoutMode('external_link'), true);
  assert.equal(isCheckoutMode('integrated'), true);
  assert.equal(isCheckoutMode('qualquer'), false);

  assert.equal(isWebhookProvider('kiwify'), true);
  assert.equal(isWebhookProvider('cakto'), true);
  assert.equal(isWebhookProvider('nao_existe'), false);

  assert.equal(isPixKeyType('cpf'), true);
  assert.equal(isPixKeyType('chave'), false);

  assert.equal(isDeliveryType('digital_file'), true);
  assert.equal(isDeliveryType('instructions'), true);
  assert.equal(isDeliveryType('outro'), false);
});
