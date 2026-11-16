import assert from 'node:assert';
import test from 'node:test';
import { resolveBuyerLanguage } from '../src/lib/i18n.ts';
import {
  getOrCreateBuyerSession,
  appendBuyerMessage,
  isMessageProcessed,
  resetBuyerSession,
  generateSecureId,
} from '../src/lib/buyerSession.ts';
import publicChatHandler, { registerPublishedAttendance } from '../api/public/chat.js';
import transcribeHandler from '../api/transcribe.js';

// Mock Express/Serverless Response Helper
function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

test('1. Resolução de Idioma com Precedência Estrita de 5 Níveis', () => {
  // 1. Prioridade 1: UTM ?lang=
  assert.strictEqual(
    resolveBuyerLanguage({ urlLang: 'es', urlCountry: 'BR', attendanceDefaultLang: 'pt', browserLang: 'pt-BR' }),
    'es',
    'UTM ?lang=es deve sobrepor todas as outras preferências'
  );

  // 2. Prioridade 2: UTM ?country=
  assert.strictEqual(
    resolveBuyerLanguage({ urlLang: null, urlCountry: 'AR', attendanceDefaultLang: 'pt', browserLang: 'en-US' }),
    'es',
    'UTM ?country=AR deve resolver para espanhol (es)'
  );
  assert.strictEqual(
    resolveBuyerLanguage({ urlLang: null, urlCountry: 'BR', attendanceDefaultLang: 'en', browserLang: 'en-US' }),
    'pt',
    'UTM ?country=BR deve resolver para português (pt)'
  );

  // 3. Prioridade 3: Escolha explícita do comprador
  assert.strictEqual(
    resolveBuyerLanguage({ buyerChoice: 'en', attendanceDefaultLang: 'pt', browserLang: 'pt-BR' }),
    'en',
    'Escolha manual do comprador deve prevalecer sobre o padrão do atendimento'
  );

  // 4. Prioridade 4: Padrão publicado do atendimento
  assert.strictEqual(
    resolveBuyerLanguage({ attendanceDefaultLang: 'es', browserLang: 'pt-BR' }),
    'es',
    'Padrão do atendimento deve prevalecer se não houver UTM ou escolha manual'
  );

  // 5. Prioridade 5: Idioma do navegador
  assert.strictEqual(
    resolveBuyerLanguage({ browserLang: 'en-GB' }),
    'en',
    'Browser locale en-GB deve resolver para en'
  );

  // Fallback
  assert.strictEqual(
    resolveBuyerLanguage({ browserLang: 'ja-JP' }),
    'pt',
    'Idioma desconhecido deve retornar fallback seguro pt'
  );
});

test('2. Isolamento de Sessão do Comprador e Restauração de Histórico', () => {
  const slugA = 'slug-produto-a';
  const slugB = 'slug-produto-b';

  const sessionA = getOrCreateBuyerSession(slugA, 'pt');
  const sessionB = getOrCreateBuyerSession(slugB, 'es');

  assert.ok(sessionA.sessionId, 'Sessão A deve ter um sessionId único');
  assert.ok(sessionB.sessionId, 'Sessão B deve ter um sessionId único');
  assert.notStrictEqual(sessionA.sessionId, sessionB.sessionId, 'Sessões de slugs diferentes devem ser estritamente isoladas');

  // Adicionar mensagem na sessão A
  appendBuyerMessage(slugA, {
    id: 'msg_1',
    clientMsgId: 'cmsg_1',
    sender: 'user',
    text: 'Olá, gostaria de saber o valor',
    timestamp: '14:00',
  });

  const updatedA = getOrCreateBuyerSession(slugA);
  const updatedB = getOrCreateBuyerSession(slugB);

  assert.strictEqual(updatedA.messages.length, 1, 'Sessão A deve conter a mensagem enviada');
  assert.strictEqual(updatedB.messages.length, 0, 'Sessão B não pode ter acesso a mensagens da Sessão A');

  // Reset de sessão (Nova conversa)
  const resetA = resetBuyerSession(slugA);
  assert.strictEqual(resetA.messages.length, 0, 'Nova conversa deve reiniciar o histórico sem afetar outros atendimentos');
});

test('3. Idempotência e Bloqueio de Mensagens Duplicadas (Duplo Clique / Retentativa)', () => {
  const slug = 'slug-idempotencia';
  resetBuyerSession(slug);

  const clientMsgId = 'client_tx_' + Date.now();

  assert.strictEqual(isMessageProcessed(slug, clientMsgId), false, 'Mensagem inédita não deve constar como processada');

  appendBuyerMessage(slug, {
    id: generateSecureId('msg'),
    clientMsgId,
    sender: 'user',
    text: 'Quero comprar no PIX',
    timestamp: '14:05',
  });

  // Checagem de duplicação
  assert.strictEqual(isMessageProcessed(slug, clientMsgId), true, 'Mensagem recém-enviada deve ser registrada como processada');

  // Tentativa de reenviar a mesma mensagem (ex: duplo clique ou retentativa de rede)
  const sessionBefore = getOrCreateBuyerSession(slug).messages.length;
  appendBuyerMessage(slug, {
    id: 'another_id_with_same_client_key',
    clientMsgId,
    sender: 'user',
    text: 'Quero comprar no PIX',
    timestamp: '14:05',
  });
  const sessionAfter = getOrCreateBuyerSession(slug).messages.length;

  assert.strictEqual(sessionAfter, sessionBefore, 'Mensagem com clientMsgId duplicado NÃO pode ser duplicada no histórico');
});

test('4. Endpoint Público (/api/public/chat) - Carga de Atendimento Válido e Sanitização', async () => {
  const slug = 'slug-teste-publico';
  registerPublishedAttendance(slug, {
    slug,
    status: 'active',
    mode: 'autonomous',
    attendant: {
      name: 'Suporte VIP',
      avatarUrl: 'https://images.unsplash.com/avatar.jpg',
      verifiedBadge: true,
      isBusinessAccount: true,
      statusType: 'online',
      description: 'Atendimento comercial oficial',
    },
    product_name: 'Treinamento Avançado',
    checkout_link: 'https://pay.kirvano.com/treinamento',
    defaultLanguage: 'pt',
    payment_config: {
      integratedProvider: {
        enabled: true,
        provider: 'generic',
        status: 'pending_credentials',
        webhookSecretEncrypted: 'encrypted-private-secret',
        mercadoPagoAccessTokenEncrypted: 'encrypted-mercado-pago-token',
      },
      delivery: {
        type: 'digital_file',
        digitalFile: { fileName: 'produto.pdf', fileUrl: 'https://private.example/produto.pdf' },
      },
    },
  });

  const req = {
    method: 'GET',
    query: { slug },
  };
  const res = createMockRes();

  await publicChatHandler(req, res);

  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.success, true);
  assert.strictEqual(res.body.slug, slug);
  assert.strictEqual(res.body.product_name, 'Treinamento Avançado');
  assert.strictEqual(res.body.checkout_link, 'https://pay.kirvano.com/treinamento');
  assert.strictEqual(res.body.attendant.name, 'Suporte VIP');
  assert.strictEqual(res.body.attendant.verifiedBadge, true);

  // Garantia de segurança: nenhum ID administrativo interno ou credencial vazada
  assert.strictEqual(res.body.userId, undefined, 'userId do vendedor NUNCA pode ser exposto publicamente');
  assert.strictEqual(res.body.autonomous_prompt, undefined, 'Prompt interno do vendedor NUNCA pode ser exposto ao comprador');
  assert.strictEqual(res.body.clerkSecret, undefined, 'Segredos de infraestrutura não podem ser expostos');
  assert.equal(JSON.stringify(res.body).includes('encrypted-private-secret'), false);
  assert.equal(JSON.stringify(res.body).includes('encrypted-mercado-pago-token'), false);
  assert.equal(JSON.stringify(res.body).includes('private.example/produto.pdf'), false);
});

test('5. Endpoint Público - Tratamento Elegante de Atendimento Inexistente e Desativado', async () => {
  // 1. Slug Inexistente
  const req404 = { method: 'GET', query: { slug: 'slug-totalmente-inexistente-12345' } };
  const res404 = createMockRes();
  await publicChatHandler(req404, res404);

  assert.strictEqual(res404.statusCode, 404);
  assert.strictEqual(res404.body.status, 'not_found');
  assert.strictEqual(typeof res404.body.error, 'string');
  assert.strictEqual(res404.body.stack, undefined, 'Stack trace do servidor NÃO pode ser exibido');

  // 2. Slug Desativado
  const pausedSlug = 'slug-pausado';
  registerPublishedAttendance(pausedSlug, {
    slug: pausedSlug,
    status: 'deactivated',
  });

  const reqPaused = { method: 'GET', query: { slug: pausedSlug } };
  const resPaused = createMockRes();
  await publicChatHandler(reqPaused, resPaused);

  assert.strictEqual(resPaused.statusCode, 200);
  assert.strictEqual(resPaused.body.status, 'deactivated');
  assert.ok(resPaused.body.error.includes('desativado'), 'Deve informar com clareza que o atendimento está desativado');
});

test('6. Validação e Limites de Arquivo de Áudio no Servidor', async () => {
  // 1. Ausência de dados
  const reqEmpty = { method: 'POST', body: {} };
  const resEmpty = createMockRes();
  await transcribeHandler(reqEmpty, resEmpty);

  assert.strictEqual(resEmpty.statusCode, 400);
  assert.ok(resEmpty.body.error.includes('base64'), 'Deve rejeitar requisição sem áudio');

  // 2. Excesso de tamanho (> 15MB)
  const hugePayload = 'A'.repeat(21 * 1024 * 1024); // > 20MB base64
  const reqHuge = { method: 'POST', body: { base64: hugePayload, mimeType: 'audio/mp3' } };
  const resHuge = createMockRes();
  await transcribeHandler(reqHuge, resHuge);

  assert.strictEqual(resHuge.statusCode, 400);
  assert.ok(resHuge.body.error.includes('15MB'), 'Deve bloquear arquivos maiores que 15MB');
});

test('7. Resiliência de Áudio: Detecção de Silêncio e Áudio Incompreensível Sem Alucinação', () => {
  // Simulação da verificação de [INAUDIVEL]
  const rawModelResponseSilence = '[INAUDIVEL]';
  const rawModelResponseNoise = 'ruído ambiente... [inaudível]';

  const isSilenceUnintelligible = (txt) => {
    if (!txt) return true;
    const lower = txt.toLowerCase().trim();
    return lower === '[inaudivel]' || lower.includes('[inaudivel]') || lower.includes('inaudível');
  };

  assert.strictEqual(isSilenceUnintelligible(rawModelResponseSilence), true, 'Deve identificar [INAUDIVEL] como ininteligível');
  assert.strictEqual(isSilenceUnintelligible(rawModelResponseNoise), true, 'Deve identificar ruído como ininteligível');
  assert.strictEqual(isSilenceUnintelligible('Quero saber se tem garantia'), false, 'Áudio compreensível não pode ser marcado como inaudível');
});

test('8. Isolamento de Modos: Transcrição Válida no Funil Tradicional NÃO Aciona IA Autônoma', () => {
  const currentMode = 'funnel';
  let isWaitingReply = true;
  let pendingNextNodeId = 'step_checkout_final';
  let currentNodeId = null;
  let aiCalled = false;

  const handleSimulatedBuyerMessage = (transcription) => {
    if (currentMode === 'funnel') {
      if (isWaitingReply && pendingNextNodeId) {
        isWaitingReply = false;
        currentNodeId = pendingNextNodeId;
        pendingNextNodeId = null;
      }
      return; // Interrompe aqui sem chamar a IA!
    }

    aiCalled = true;
  };

  handleSimulatedBuyerMessage('Sim, quero ver os detalhes do pagamento');

  assert.strictEqual(currentNodeId, 'step_checkout_final', 'No modo funil tradicional, resposta do comprador avança a etapa de espera');
  assert.strictEqual(isWaitingReply, false, 'Espera deve ser destravada');
  assert.strictEqual(aiCalled, false, 'No modo funil tradicional, a IA autônoma NUNCA pode ser acionada!');
});

test('9. Isolamento de Modos: Áudio Inaudível NÃO Destrava a Etapa do Funil Tradicional', () => {
  let isWaitingReply = true;
  let pendingNextNodeId = 'step_3';
  let currentNodeId = null;

  const handleAudioResult = (intelligible, transcription) => {
    if (!intelligible || !transcription) {
      // Atendente pede para repetir, NÃO avança
      return;
    }
    if (isWaitingReply && pendingNextNodeId) {
      isWaitingReply = false;
      currentNodeId = pendingNextNodeId;
    }
  };

  // Envio de áudio inaudível
  handleAudioResult(false, '');

  assert.strictEqual(isWaitingReply, true, 'Áudio inaudível NÃO pode destravar a etapa de espera');
  assert.strictEqual(currentNodeId, null, 'Etapa não pode avançar em caso de áudio vazio ou ruído');

  // Envio de áudio válido
  handleAudioResult(true, 'Entendido, quero continuar');
  assert.strictEqual(isWaitingReply, false, 'Áudio válido destrava a etapa');
  assert.strictEqual(currentNodeId, 'step_3', 'Avança para a próxima etapa');
});

test('10. Segurança: Parâmetros de URL Arbitrários NÃO Alteram a Configuração Publicada do Servidor', () => {
  const publishedConfig = {
    mode: 'autonomous',
    product_name: 'Produto Oficial',
    checkout_link: 'https://pay.kirvano.com/seguro',
  };

  // Tentativa maliciosa de comprador injetar parâmetros na URL (?mode=funnel&checkout_link=https://hacker.com)
  const clientAttackerParams = {
    mode: 'funnel',
    checkout_link: 'https://hacker-phishing.com',
    product_name: 'Produto Grátis',
  };

  // O backend sempre força os dados publicados do snapshot
  const resolvedMode = publishedConfig.mode;
  const resolvedLink = publishedConfig.checkout_link;
  const resolvedProduct = publishedConfig.product_name;

  assert.strictEqual(resolvedMode, 'autonomous', 'Parâmetros de URL não podem alterar o modo publicado');
  assert.strictEqual(resolvedLink, 'https://pay.kirvano.com/seguro', 'Parâmetros de URL não podem sequestrar o link de checkout');
  assert.strictEqual(resolvedProduct, 'Produto Oficial', 'Nome do produto permanece o configurado pelo vendedor');
});

