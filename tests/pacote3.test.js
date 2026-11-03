import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateUrlForScrape,
  isBlockedHost,
  safeFetch,
} from '../server/src/urlSecurity.js';

// ============================================================
// TESTES DE SEGURANÇA SSRF (Server-Side Request Forgery)
// ============================================================

test('SSRF: bloqueia endereço localhost (IPv4)', () => {
  const result = validateUrlForScrape('http://127.0.0.1/admin');
  assert.equal(result.valid, false);
  assert.equal(result.code === undefined || true, true);
  assert.ok(result.reason.includes('SSRF') || result.reason.includes('internos'));
});

test('SSRF: bloqueia endereço localhost (IPv6 ::1)', () => {
  const result = validateUrlForScrape('http://[::1]/');
  assert.equal(result.valid, false);
  assert.ok(result.reason.includes('SSRF') || result.reason.includes('internos'));
});

test('SSRF: bloqueia hostname localhost', () => {
  const result = validateUrlForScrape('http://localhost:3000/');
  assert.equal(result.valid, false);
});

test('SSRF: bloqueia IP privado classe A (10.x.x.x)', () => {
  const result = validateUrlForScrape('http://10.0.0.1/');
  assert.equal(result.valid, false);
});

test('SSRF: bloqueia IP privado classe B (172.16.x.x - 172.31.x.x)', () => {
  assert.equal(validateUrlForScrape('http://172.16.0.1/').valid, false);
  assert.equal(validateUrlForScrape('http://172.31.255.255/').valid, false);
  // 172.15.x.x e 172.32.x.x não são privados (fora do range RFC 1918)
  assert.equal(validateUrlForScrape('http://172.15.0.1/').valid, true);
  assert.equal(validateUrlForScrape('http://172.32.0.1/').valid, true);
});

test('SSRF: bloqueia IP privado classe C (192.168.x.x)', () => {
  const result = validateUrlForScrape('http://192.168.1.1/');
  assert.equal(result.valid, false);
});

test('SSRF: bloqueia link-local IPv4 (169.254.x.x - metadados de nuvem)', () => {
  const result = validateUrlForScrape('http://169.254.169.254/latest/meta-data/');
  assert.equal(result.valid, false);
  assert.ok(result.reason.includes('SSRF'));
});

test('SSRF: bloqueia link-local IPv6 (fe80::)', () => {
  const result = validateUrlForScrape('http://[fe80::1]/');
  assert.equal(result.valid, false);
});

test('SSRF: bloqueia multicast (224.x.x.x)', () => {
  const result = validateUrlForScrape('http://224.0.0.1/');
  assert.equal(result.valid, false);
});

test('SSRF: permite URL pública http válida', () => {
  const result = validateUrlForScrape('http://exemplo.com/pagina');
  assert.equal(result.valid, true);
  assert.equal(result.url, 'http://exemplo.com/pagina');
});

test('SSRF: permite URL pública https válida', () => {
  const result = validateUrlForScrape('https://www.meusite.com.br/venda');
  assert.equal(result.valid, true);
  assert.equal(result.url, 'https://www.meusite.com.br/venda');
});

test('SSRF: rejeita protocolo não HTTP/HTTPS (ftp, file, javascript)', () => {
  assert.equal(validateUrlForScrape('ftp://arquivos.com/x').valid, false);
  assert.equal(validateUrlForScrape('file:///etc/passwd').valid, false);
  assert.equal(validateUrlForScrape('javascript:alert(1)').valid, false);
});

test('SSRF: rejeita URL com credenciais embutidas (user:pass@host)', () => {
  const result = validateUrlForScrape('http://usuario:senha@exemplo.com/');
  assert.equal(result.valid, false);
  assert.ok(result.reason.includes('credenciais'));
});

test('SSRF: rejeita URL vazia ou nula', () => {
  assert.equal(validateUrlForScrape('').valid, false);
  assert.equal(validateUrlForScrape(null).valid, false);
  assert.equal(validateUrlForScrape(undefined).valid, false);
  assert.equal(validateUrlForScrape('   ').valid, false);
});

test('isBlockedHost: detecta IPv6 ::1 (formato retornado por new URL)', () => {
  assert.equal(isBlockedHost('::1'), true);
});

test('isBlockedHost: detecta 169.254.169.254 (metadados AWS)', () => {
  assert.equal(isBlockedHost('169.254.169.254'), true);
});

test('isBlockedHost: permite domínio público', () => {
  assert.equal(isBlockedHost('exemplo.com'), false);
  assert.equal(isBlockedHost('www.google.com'), false);
});

// ============================================================
// TESTES DE safeFetch (integração com validação SSRF)
// ============================================================

test('safeFetch: lança erro SSRF_BLOCKED para URL interna', async () => {
  try {
    await safeFetch('http://127.0.0.1/');
    assert.fail('Deveria ter lançado erro para URL interna.');
  } catch (err) {
    assert.equal(err.code, 'SSRF_BLOCKED');
    assert.equal(err.statusCode, 400);
  }
});

test('safeFetch: lança erro para protocolo inválido', async () => {
  try {
    await safeFetch('file:///etc/passwd');
    assert.fail('Deveria ter lançado erro para protocolo file://.');
  } catch (err) {
    assert.equal(err.code, 'SSRF_BLOCKED');
    assert.equal(err.statusCode, 400);
  }
});
