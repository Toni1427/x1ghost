import assert from 'node:assert';
import test from 'node:test';
import {
  validateFunnel,
  reorderNodes,
  duplicateNode,
  deleteNodeSafely,
  migrateLegacyFunnel,
  computeContentHash,
  resolveNextNodeId,
} from '../src/lib/funnelValidation.ts';

// Mock Funnel Helper
function createMockFlow() {
  return {
    id: 'flow_1',
    name: 'Funil Teste',
    mode: 'funnel',
    startNodeId: 'node_1',
    nodes: {
      node_1: {
        id: 'node_1',
        type: 'text',
        advanceRule: 'auto',
        delayBeforeSeconds: 1.5,
        content: { pt: 'Olá! Bem-vindo.', en: 'Hello! Welcome.', es: '¡Hola! Bienvenido.' },
        nextNodeId: 'node_2',
      },
      node_2: {
        id: 'node_2',
        type: 'audio',
        advanceRule: 'wait_reply',
        delayBeforeSeconds: 2.0,
        uploadedAudioUrl: 'https://blob.vercel-storage.com/audio1.mp3',
        mediaUrls: { pt: 'https://blob.vercel-storage.com/audio1.mp3' },
        textAlternative: { pt: 'Áudio explicativo', en: 'Audio explanation', es: 'Audio explicativo' },
        nextNodeId: 'node_3',
      },
      node_3: {
        id: 'node_3',
        type: 'checkout',
        advanceRule: 'end',
        content: { pt: 'Acesse o checkout abaixo:', en: 'Access checkout below:', es: 'Accede al checkout:' },
        kirvanoOffer: {
          checkoutUrl: 'https://pay.kirvano.com/oferta-vip',
          priceText: { pt: 'R$ 97,00', en: '$19.90', es: '$19.90' },
          buttonText: { pt: 'Comprar Agora', en: 'Buy Now', es: 'Comprar Ahora' },
        },
      },
    },
  };
}

test('1. Validação de Funil Válido e Detecção de Erros', () => {
  const flow = createMockFlow();
  const result = validateFunnel(flow, 'pt');
  assert.strictEqual(result.isValid, true, 'Funil bem configurado deve ser válido');
  assert.strictEqual(result.errors.length, 0);

  // 1.1 Funil vazio deve falhar
  const emptyFlow = { ...flow, nodes: {} };
  const emptyRes = validateFunnel(emptyFlow, 'pt');
  assert.strictEqual(emptyRes.isValid, false);
  assert.strictEqual(emptyRes.errors[0].code, 'EMPTY_FUNNEL');

  // 1.2 StartNodeId inexistente deve falhar
  const badStartFlow = { ...flow, startNodeId: 'inexistente' };
  const badStartRes = validateFunnel(badStartFlow, 'pt');
  assert.strictEqual(badStartRes.isValid, false);
  assert.strictEqual(badStartRes.errors.some((e) => e.code === 'INVALID_START_NODE'), true);

  // 1.3 Mensagem de texto vazia em nó habilitado deve gerar erro
  const emptyTextFlow = JSON.parse(JSON.stringify(flow));
  emptyTextFlow.nodes.node_1.content.pt = '   ';
  const emptyTextRes = validateFunnel(emptyTextFlow, 'pt');
  assert.strictEqual(emptyTextRes.isValid, false);
  assert.strictEqual(emptyTextRes.errors.some((e) => e.code === 'EMPTY_TEXT_CONTENT'), true);

  // 1.4 Nó desabilitado não bloqueia publicação por texto vazio
  emptyTextFlow.nodes.node_1.disabled = true;
  const disabledTextRes = validateFunnel(emptyTextFlow, 'pt');
  assert.strictEqual(disabledTextRes.errors.some((e) => e.code === 'EMPTY_TEXT_CONTENT'), false);
});

test('2. Resiliência de Áudio Ausente (Políticas de Fallback)', () => {
  const flow = createMockFlow();
  // Remove áudio do nó 2
  delete flow.nodes.node_2.uploadedAudioUrl;
  delete flow.nodes.node_2.mediaUrls.pt;

  // 2.1 Com textAlternative configurado: emite warning, mas permite execução com fallback
  flow.nodes.node_2.fallbackPolicy = 'text_alternative';
  const fallbackRes = validateFunnel(flow, 'pt');
  assert.strictEqual(fallbackRes.isValid, true, 'Deve ser válido pois possui fallback');
  assert.strictEqual(
    fallbackRes.warnings.some((w) => w.code === 'MISSING_AUDIO_FALLBACK_APPLIED'),
    true
  );

  // 2.2 Com fallbackPolicy: 'skip': permite execução pulando a etapa
  flow.nodes.node_2.textAlternative.pt = '';
  flow.nodes.node_2.fallbackPolicy = 'skip';
  const skipRes = validateFunnel(flow, 'pt');
  assert.strictEqual(skipRes.isValid, true, 'Pular etapa sem áudio é permitido');

  // 2.3 Sem áudio e sem nenhuma alternativa nem política skip: bloqueia com erro
  flow.nodes.node_2.fallbackPolicy = undefined;
  flow.nodes.node_2.textAlternative = { pt: '', en: '', es: '' };
  flow.nodes.node_2.content = { pt: '', en: '', es: '' };
  const noAudioRes = validateFunnel(flow, 'pt');
  assert.strictEqual(noAudioRes.isValid, false);
  assert.strictEqual(
    noAudioRes.errors.some((e) => e.code === 'MISSING_AUDIO_NO_FALLBACK'),
    true
  );
});

test('3. Validação Rigorosa de Link de Pagamento no Checkout', () => {
  const flow = createMockFlow();

  // 3.1 Link ausente em checkout habilitado
  flow.nodes.node_3.kirvanoOffer.checkoutUrl = '';
  const emptyCheckoutRes = validateFunnel(flow, 'pt');
  assert.strictEqual(emptyCheckoutRes.isValid, false);
  assert.strictEqual(
    emptyCheckoutRes.errors.some((e) => e.code === 'EMPTY_CHECKOUT_URL'),
    true
  );

  // 3.2 Link com esquema inseguro
  flow.nodes.node_3.kirvanoOffer.checkoutUrl = 'javascript:alert(1)';
  const badCheckoutRes = validateFunnel(flow, 'pt');
  assert.strictEqual(badCheckoutRes.isValid, false);
  assert.strictEqual(
    badCheckoutRes.errors.some((e) => e.code === 'INVALID_CHECKOUT_URL'),
    true
  );
});

test('4. Reordenação Acessível e Preservação de IDs', () => {
  const flow = createMockFlow();
  const originalKeys = Object.keys(flow.nodes);
  assert.deepStrictEqual(originalKeys, ['node_1', 'node_2', 'node_3']);

  // Move primeiro item para a segunda posição
  const reordered = reorderNodes(flow.nodes, 0, 1);
  const reorderedKeys = Object.keys(reordered);
  assert.deepStrictEqual(reorderedKeys, ['node_2', 'node_1', 'node_3']);

  // Garante que todo o conteúdo e IDs foram preservados intactos
  assert.strictEqual(reordered.node_1.content.pt, 'Olá! Bem-vindo.');
  assert.strictEqual(reordered.node_2.uploadedAudioUrl, 'https://blob.vercel-storage.com/audio1.mp3');
  assert.strictEqual(reordered.node_3.kirvanoOffer.checkoutUrl, 'https://pay.kirvano.com/oferta-vip');
});

test('5. Duplicação de Etapa com ID Único', () => {
  const flow = createMockFlow();
  const { newNodes, duplicatedId } = duplicateNode(flow.nodes, 'node_1');

  assert.notStrictEqual(duplicatedId, 'node_1');
  assert.strictEqual(Object.keys(newNodes).length, 4);
  assert.strictEqual(newNodes[duplicatedId].type, 'text');
  assert.strictEqual(newNodes[duplicatedId].content.pt, 'Olá! Bem-vindo.');
  assert.strictEqual(newNodes[duplicatedId].customName, 'TEXT (Cópia)');
});

test('6. Exclusão Segura e Reparo de Referências Órfãs', () => {
  const flow = createMockFlow();
  // node_1 -> node_2 -> node_3
  assert.strictEqual(flow.nodes.node_1.nextNodeId, 'node_2');
  assert.strictEqual(flow.nodes.node_2.nextNodeId, 'node_3');

  // Ao excluir node_2, node_1 deve ser reconectado automaticamente para node_3
  const { newNodes, repairedReferences } = deleteNodeSafely(
    flow.nodes,
    'node_2',
    flow.startNodeId
  );

  assert.strictEqual(repairedReferences, 1, 'Deve reparar 1 referência apontando para node_2');
  assert.strictEqual(newNodes.node_2, undefined, 'node_2 deve ter sido removido');
  assert.strictEqual(newNodes.node_1.nextNodeId, 'node_3', 'node_1 agora deve apontar para node_3');
});

test('7. Detecção de Ciclos Infinitos Automáticos', () => {
  const flow = createMockFlow();
  // Cria um ciclo: node_1 (auto) -> node_2 (auto) -> node_1 (auto) sem nenhuma etapa de espera
  flow.nodes.node_2.advanceRule = 'auto';
  flow.nodes.node_2.nextNodeId = 'node_1';

  const loopRes = validateFunnel(flow, 'pt');
  assert.strictEqual(loopRes.isValid, false);
  assert.strictEqual(
    loopRes.errors.some((e) => e.code === 'INFINITE_AUTOMATIC_LOOP'),
    true
  );

  // Se houver espera de resposta (wait_reply), o loop não é automático e não trava o navegador
  flow.nodes.node_2.advanceRule = 'wait_reply';
  const controlledLoopRes = validateFunnel(flow, 'pt');
  assert.strictEqual(
    controlledLoopRes.errors.some((e) => e.code === 'INFINITE_AUTOMATIC_LOOP'),
    false
  );
});

test('8. Resolução da Próxima Etapa no Executor', () => {
  const flow = createMockFlow();
  const orderedIds = Object.keys(flow.nodes);

  // 8.1 Conexão explícita
  const nextExplicit = resolveNextNodeId(flow.nodes.node_1, flow.nodes, orderedIds);
  assert.strictEqual(nextExplicit, 'node_2');

  // 8.2 Sequência padrão visual (quando nextNodeId for omitido)
  const nodeWithoutNext = { ...flow.nodes.node_1, nextNodeId: undefined };
  const nextDefault = resolveNextNodeId(nodeWithoutNext, flow.nodes, orderedIds);
  assert.strictEqual(nextDefault, 'node_2');

  // 8.3 advanceRule: 'end' conclui sem avançar
  const endNode = { ...flow.nodes.node_3, advanceRule: 'end' };
  const nextEnd = resolveNextNodeId(endNode, flow.nodes, orderedIds);
  assert.strictEqual(nextEnd, null);
});

test('9. Migração Idempotente de Funis Legados', () => {
  const legacyFlow = {
    id: 'legacy_1',
    nodes: {
      step_1: {
        id: 'step_1',
        type: 'audio',
        voiceType: 'kore',
        mediaUrl: 'https://exemplo.com/audio-antigo.mp3',
        content: { pt: 'Texto antigo falado' },
        delayBeforeMs: 2000,
      },
    },
  };

  // Primeira execução
  const { flow: migrated1, migrated: isMigrated1 } = migrateLegacyFunnel(legacyFlow);
  assert.strictEqual(isMigrated1, true);
  assert.strictEqual(migrated1.nodes.step_1.advanceRule, 'auto');
  assert.strictEqual(migrated1.nodes.step_1.delayBeforeSeconds, 2);
  assert.strictEqual(migrated1.nodes.step_1.uploadedAudioUrl, 'https://exemplo.com/audio-antigo.mp3');
  assert.strictEqual(migrated1.nodes.step_1.textAlternative.pt, 'Texto antigo falado');

  // Segunda execução não altera e mantém idempotência
  const { flow: migrated2, migrated: isMigrated2 } = migrateLegacyFunnel(migrated1);
  assert.strictEqual(isMigrated2, false, 'Segunda execução deve ser no-op');
  assert.deepStrictEqual(migrated1, migrated2);
});

test('10. Hash de Conteúdo e Rastreamento de Alterações na Origem', () => {
  const text1 = 'Olá! Bem-vindo ao atendimento.';
  const hash1 = computeContentHash(text1);
  assert.strictEqual(typeof hash1, 'string');
  assert.strictEqual(hash1.length > 0, true);

  // Mesmo texto gera mesmo hash
  const hashSame = computeContentHash(text1);
  assert.strictEqual(hash1, hashSame);

  // Texto alterado gera hash diferente (sinaliza tradução desatualizada)
  const textModified = 'Olá! Bem-vindo ao atendimento exclusivo.';
  const hash2 = computeContentHash(textModified);
  assert.notStrictEqual(hash1, hash2);
});
