import assert from 'node:assert/strict';
import test from 'node:test';
import smartGeneratorHandler, { buildSystemPrompt } from '../api/smart-generator.js';

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('Smart Generator rejects URLs without trying to access them', async () => {
  const response = createResponse();
  await smartGeneratorHandler({
    method: 'POST',
    body: {
      url: 'https://example.com/product',
      product: { productName: 'Produto', benefits: 'Benefícios' },
    },
  }, response);

  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /não recebe URLs nem faz scraping/i);
});

test('Smart Generator requires product name and benefits', async () => {
  const response = createResponse();
  await smartGeneratorHandler({ method: 'POST', body: { product: { productName: 'Produto' } } }, response);

  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /Nome do produto e benefícios são obrigatórios/);
});

test('generated system prompt uses only supplied product facts and includes no invented price', () => {
  const prompt = buildSystemPrompt({
    productName: 'Curso de fotografia',
    description: 'Aulas gravadas',
    audience: 'Iniciantes',
    benefits: 'Aprender composição',
    price: '',
    delivery: '',
    guarantee: '',
    tone: 'Acolhedor e direto, com frases curtas.',
  });

  assert.match(prompt, /Curso de fotografia/);
  assert.match(prompt, /Aprender composição/);
  assert.match(prompt, /Estilo da conversa \(respostas em texto\): Acolhedor e direto, com frases curtas\./);
  assert.doesNotMatch(prompt, /R\$\s*\d/);
  assert.match(prompt, /Não invente preço/);
});
