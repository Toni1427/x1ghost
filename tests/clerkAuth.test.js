import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { verifyClerkToken, authenticateSeller, clerkIssuer } from '../server/src/clerkAuth.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig' };
const ISSUER = 'https://clerk.x1ghost.com';
const NOW = Date.now();

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}
function makeToken(payloadOverrides = {}, headerOverrides = {}, key = privateKey) {
  const header = { alg: 'RS256', kid: 'test-kid', typ: 'JWT', ...headerOverrides };
  const payload = {
    iss: ISSUER,
    sub: 'user_dono',
    exp: Math.floor(NOW / 1000) + 3600,
    nbf: Math.floor(NOW / 1000) - 10,
    ...payloadOverrides,
  };
  const data = `${b64url(header)}.${b64url(payload)}`;
  const signature = sign('RSA-SHA256', Buffer.from(data), key).toString('base64url');
  return `${data}.${signature}`;
}
const opts = { jwksKeys: [jwk], issuer: ISSUER, nowMs: NOW };

test('token válido do Clerk é aceito e devolve o dono', async () => {
  const r = await verifyClerkToken(makeToken(), opts);
  assert.equal(r.ok, true);
  assert.equal(r.userId, 'user_dono');
});

test('token expirado é recusado', async () => {
  const r = await verifyClerkToken(makeToken({ exp: Math.floor(NOW / 1000) - 3600 }), opts);
  assert.equal(r.ok, false);
});

test('assinatura de outra chave é recusada', async () => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const r = await verifyClerkToken(makeToken({}, {}, other.privateKey), opts);
  assert.equal(r.ok, false);
});

test('emissor diferente é recusado', async () => {
  const r = await verifyClerkToken(makeToken({ iss: 'https://clerk.outro.com' }), opts);
  assert.equal(r.ok, false);
});

test('algoritmo none/HS256 é recusado', async () => {
  const r = await verifyClerkToken(makeToken({}, { alg: 'HS256' }), opts);
  assert.equal(r.ok, false);
});

test('authenticateSeller: sem token = 401 (fora do bypass de teste)', async () => {
  const r = await authenticateSeller({ headers: {} }, 'user_dono', { ...opts, allowTestBypass: false });
  assert.equal(r.ok, false);
  assert.equal(r.status, 401);
});

test('authenticateSeller: token de outro vendedor = 403', async () => {
  const req = { headers: { authorization: `Bearer ${makeToken()}` } };
  const r = await authenticateSeller(req, 'user_outro', { ...opts, allowTestBypass: false });
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
});

test('authenticateSeller: token do dono = ok com id do token', async () => {
  const req = { headers: { authorization: `Bearer ${makeToken()}` } };
  const r = await authenticateSeller(req, 'user_dono', { ...opts, allowTestBypass: false });
  assert.equal(r.ok, true);
  assert.equal(r.userId, 'user_dono');
});

test('clerkIssuer sai da publishable key quando presente', () => {
  const pk = 'pk_live_' + Buffer.from('clerk.x1ghost.com$').toString('base64');
  assert.equal(clerkIssuer({ VITE_CLERK_PUBLISHABLE_KEY: pk }), ISSUER);
  assert.equal(clerkIssuer({}), ISSUER);
});
