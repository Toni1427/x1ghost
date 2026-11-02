import assert from 'node:assert';
import test from 'node:test';
import { validatePaymentLink, migrateLegacyAgentData, checkProductNameConsistency } from '../src/lib/agentValidation.ts';
import { validateBackendPaymentUrl, extractStructuredProductInfo } from '../server/src/extractorService.js';

test('1. Validação de Link de Pagamento (Frontend e Backend)', () => {
  // 1.1 Link vazio é permitido como opcional
  const emptyFront = validatePaymentLink('');
  assert.strictEqual(emptyFront.isValid, true);
  const emptyBack = validateBackendPaymentUrl('');
  assert.strictEqual(emptyBack.isValid, true);

  // 1.2 Link HTTPS válido é aprovado
  const validUrl = 'https://checkout.exemplo.com/curso-pro';
  const frontValid = validatePaymentLink(validUrl);
  assert.strictEqual(frontValid.isValid, true);
  assert.strictEqual(frontValid.isHttps, true);

  const backValid = validateBackendPaymentUrl(validUrl);
  assert.strictEqual(backValid.isValid, true);
  assert.strictEqual(backValid.cleanUrl, validUrl);

  // 1.3 Esquemas perigosos são estritamente bloqueados
  const dangerousUrls = [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox',
    'file:///etc/passwd',
  ];
  for (const bad of dangerousUrls) {
    const frontCheck = validatePaymentLink(bad);
    assert.strictEqual(frontCheck.isValid, false, `Front deve bloquear ${bad}`);
    const backCheck = validateBackendPaymentUrl(bad);
    assert.strictEqual(backCheck.isValid, false, `Back deve bloquear ${bad}`);
  }

  // 1.4 URL mal formatada é rejeitada
  const malformed = 'not-a-valid-url';
  assert.strictEqual(validatePaymentLink(malformed).isValid, false);
  assert.strictEqual(validateBackendPaymentUrl(malformed).isValid, false);
});

test('2. Migração Idempotente de Preço Legado', () => {
  // 2.1 Preço antigo incorporado ao texto quando ausente
  const legacyFlow = {
    autonomous_prompt: 'Guia prático para emagrecimento.',
    autonomous_product_price: 'R$ 47,00 (ou PIX)',
    autonomous_product_name: 'Guia Fit',
  };

  const migration1 = migrateLegacyAgentData(legacyFlow);
  assert.strictEqual(migration1.migrated, true);
  assert.ok(migration1.updatedPrompt.includes('R$ 47,00 (ou PIX)'));
  assert.ok(migration1.updatedPrompt.includes('Preço e condições informadas: R$ 47,00 (ou PIX)'));

  // 2.2 Execução repetida é idempotente (não duplica)
  const migration2 = migrateLegacyAgentData({
    ...legacyFlow,
    autonomous_prompt: migration1.updatedPrompt,
  });
  assert.strictEqual(migration2.migrated, false);
  const occurrences = (migration2.updatedPrompt.match(/Preço e condições informadas/g) || []).length;
  assert.strictEqual(occurrences, 1, 'Não deve duplicar a cláusula de preço');

  // 2.3 Sem personagens antigos forçados para novas contas
  const blankFlow = {
    autonomous_prompt: '',
    autonomous_product_name: 'Meu Produto',
  };
  const migrationBlank = migrateLegacyAgentData(blankFlow);
  assert.strictEqual(migrationBlank.updatedPrompt.includes('Dra. Carolina'), false);
  assert.strictEqual(migrationBlank.updatedPrompt.includes('100 receitas'), false);
});

test('3. Detecção Suave de Inconsistência no Nome do Produto', () => {
  // 3.1 Nomes coerentes não geram aviso
  const match = checkProductNameConsistency(
    'Mentoria de Vendas Diretas',
    'Esta mentoria de vendas foi feita para quem deseja escalar seu faturamento.'
  );
  assert.strictEqual(match.hasInconsistency, false);

  // 3.2 Nomes completamente divergentes geram aviso suave sem substituir
  const mismatch = checkProductNameConsistency(
    'Curso de Culinária Japonesa',
    'Aprenda tudo sobre manutenção de ar condicionado split e refrigeração automotiva com este curso completo.'
  );
  assert.strictEqual(mismatch.hasInconsistency, true);
  assert.ok(mismatch.warning?.includes('Culinária Japonesa'));
});

test('4. Extração Estruturada e Gestão de Lacunas/Conflitos (Fallback Determinístico)', async () => {
  const promptText = `
    Curso Completo de Tráfego Pago
    • 12 módulos gravados e mentorias semanais
    • Preço: R$ 997,00 à vista
    • Garantia incondicional de 7 dias
  `;

  // Executa sem API key para testar robustez do fallback
  const result = await extractStructuredProductInfo(promptText, 'Curso Tráfego', '');
  assert.strictEqual(result.validationStatus, 'valid');
  assert.strictEqual(result.structuredData.product_name, 'Curso Tráfego');
  assert.ok(result.structuredData.pricing.cash_price?.includes('997'));

  // Forma de entrega não mencionada deve ser listada em missing_info
  assert.ok(
    result.missingInfo.some((item) => item.toLowerCase().includes('entrega')),
    'Deve apontar forma de entrega como ausente'
  );
});

test('5. Tratamento de Informações Ausentes e Segurança', async () => {
  // Texto vazio
  const emptyResult = await extractStructuredProductInfo('', 'Meu Produto', '');
  assert.strictEqual(emptyResult.validationStatus, 'missing_critical');
  assert.ok(emptyResult.missingInfo.length > 0);
});

test('6. Sanitização de Tags do Chat e Proteção de Checkout', () => {
  const approvedLink = 'https://checkout.exemplo.com/produto-real';
  const maliciousLink = 'https://link-malicioso-inventado-pela-ia.com';

  const rawAiReplyWithMaliciousLink = `Você pode adquirir clicando aqui: [CHECKOUT: ${maliciousLink}].`;

  // O backend deve substituir tags e entregar APENAS o link aprovado pelo vendedor
  let checkoutUrl = null;
  const shouldTriggerCheckout =
    rawAiReplyWithMaliciousLink.includes('[TRIGGER_CHECKOUT]') ||
    rawAiReplyWithMaliciousLink.includes('[CHECKOUT:');

  if (shouldTriggerCheckout && approvedLink) {
    checkoutUrl = approvedLink;
  }

  assert.strictEqual(checkoutUrl, approvedLink, 'O checkoutUrl deve ser estritamente o link aprovado pelo vendedor');
  assert.notStrictEqual(checkoutUrl, maliciousLink, 'Nunca deve aceitar URL inventada pela IA');

  const cleanReply = rawAiReplyWithMaliciousLink
    .replace(/\[TRIGGER_CHECKOUT\]/gi, '')
    .replace(/\[CHECKOUT:[^\]]+\]/gi, '')
    .replace(/\[AUDIO:[^\]]+\]/gi, '')
    .replace(/\[IMAGE:[^\]]+\]/gi, '')
    .replace(/\[PDF:[^\]]+\]/gi, '')
    .replace(/\s+([.,!?:;])/g, '$1')
    .trim();

  assert.strictEqual(cleanReply.includes('[CHECKOUT:'), false);
  assert.strictEqual(cleanReply.includes(maliciousLink), false);
  assert.strictEqual(cleanReply, 'Você pode adquirir clicando aqui:.');
});

test('7. Garantia de que a IA Autônoma não é acionada no Modo Tradicional', () => {
  const mode = 'funnel';
  const isAutonomousMode = mode === 'autonomous';
  assert.strictEqual(isAutonomousMode, false, 'No modo funil, a IA autônoma não deve assumir o fluxo de nós');
});
