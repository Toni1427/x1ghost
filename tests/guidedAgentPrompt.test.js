import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGuidedAgentPrompt } from '../src/lib/guidedAgentPrompt.ts';

test('guided agent prompt includes approved product facts and FAQs', () => {
  const prompt = buildGuidedAgentPrompt({
    product_name: 'Curso de fotografia',
    description: 'Aulas gravadas',
    target_audience: 'Iniciantes',
    benefits: ['Aprender composição'],
    differentials: ['Acesso no próprio ritmo'],
    pricing: { cash_price: 'R$ 97,00', installments: '3x de R$ 35,00' },
    payment_conditions: ['Pix'],
    delivery: 'Acesso por e-mail após confirmação',
    guarantee: '7 dias',
    refund_policy: 'Solicitar por e-mail',
    faqs: [
      { question: 'Como acesso?', answer: 'O acesso chega por e-mail após confirmação.' },
      { question: '', answer: '' },
    ],
    tone_of_voice: 'Direto e acolhedor',
    commercial_restrictions: ['Não garantir renda'],
  }, 'Encaminhe dúvidas técnicas ao lojista.');

  for (const fact of [
    'Curso de fotografia',
    'Aprender composição',
    'R$ 97,00',
    'Pagamento:',
    'Estilo da conversa (respostas em texto): Direto e acolhedor',
    'Como acesso?',
    'Não garantir renda',
    'Encaminhe dúvidas técnicas ao lojista.',
    'não invente preço',
  ]) {
    assert.ok(prompt.includes(fact), `expected prompt to include: ${fact}`);
  }
  assert.equal(prompt.includes('P: \nR: '), false);
});
