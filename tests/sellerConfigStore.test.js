import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allowedDurableBackends,
  isTestRun,
} from '../server/src/testIsolation.js';
import {
  clearSellerConfigMemoryForTesting,
  getSellerConfigStorageStatus,
  isSellerConfigReservedSlug,
  loadSellerConfig,
  saveSellerConfig,
  sellerConfigFallbackSlug,
} from '../server/src/sellerConfigStore.js';
import {
  getOrderStorageConfig,
} from '../server/src/orderRepository.js';
import {
  getStorageConfig,
} from '../server/src/publicationStore.js';

test('isolamento: durante os testes nenhum backend durável é liberado', () => {
  assert.equal(isTestRun({ NODE_TEST_CONTEXT: 'child-v8' }), true);
  assert.equal(isTestRun({}, ['node', 'tests/etapa5.test.js']), true);
  assert.equal(isTestRun({}, ['node', 'E:\\kraque\\tests\\pacote1.test.js']), true);
  assert.equal(isTestRun({}, ['node', 'server/src/index.js']), false);
  // Sem argumentos: usa o `process.argv` real (este arquivo é um teste).
  assert.equal(isTestRun(), true);

  const allowed = allowedDurableBackends({ NODE_TEST_CONTEXT: 'child-v8' });
  assert.equal(allowed.supabase, false);
  assert.equal(allowed.blob, false);

  const production = allowedDurableBackends({}, ['node', 'server/src/index.js']);
  assert.equal(production.supabase, true);
  assert.equal(production.blob, true);
});

test('isolamento: os stores recusam Supabase/Blob enquanto os testes rodam', () => {
  // `node --test` define NODE_TEST_CONTEXT — os stores NÃO podem gravar em produção.
  assert.equal(isTestRun(), true, 'Este arquivo precisa rodar dentro de `node --test`.');

  const publication = getStorageConfig();
  assert.equal(publication.hasSupabase, false);
  assert.equal(publication.hasBlob, false);

  const orders = getOrderStorageConfig();
  assert.equal(orders.hasSupabase, false);
  assert.equal(orders.hasBlob, false);

  const sellerConfig = getSellerConfigStorageStatus();
  assert.equal(sellerConfig.durable, false);
});

test('store da config: grava e lê em memória durante os testes', async () => {
  clearSellerConfigMemoryForTesting();

  const userId = 'seller_teste_isolado';
  const payload = {
    userId,
    mode: 'autonomous',
    version: 1,
    flow: {
      public_slug: 'minha-loja',
      payment_config: {
        enabledMethods: ['external_link'],
        defaultMethod: 'external_link',
        externalLink: { enabled: true, url: 'https://pay.kiwify.com.br/PEkfmo3' },
      },
    },
  };

  const saved = await saveSellerConfig(userId, payload);
  assert.equal(saved.backend, 'memory');

  const loaded = await loadSellerConfig(userId);
  assert.equal(loaded.config.flow.public_slug, 'minha-loja');
  assert.equal(loaded.config.flow.payment_config.defaultMethod, 'external_link');
});

test('store da config: slug reservado não pode virar link público', () => {
  const slug = sellerConfigFallbackSlug('user_3LNi8uECCFGzfqjTOIpJm9a6JzC');
  assert.equal(slug, 'seller-config-user_3lni8ueccfgzfqjtoipjm9a6jzc');
  assert.equal(isSellerConfigReservedSlug(slug), true);
  assert.equal(isSellerConfigReservedSlug('minha-loja'), false);
  assert.equal(isSellerConfigReservedSlug(''), false);
});
