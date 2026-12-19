import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSupabaseStorageUrl, resolveDeliveryFileUrl, exposedDeliveryPayload, DELIVERY_LINK_TTL_SECONDS } from '../server/src/privateDelivery.js';

const PUB = 'https://ckjlfruahjopkgsoyitu.supabase.co/storage/v1/object/public/pdfs/pdfs/123_produto.pdf';
const PRIV = 'https://ckjlfruahjopkgsoyitu.supabase.co/storage/v1/object/sign/pdfs-private/pdfs-private/123_produto.pdf?token=velho';

test('TTL é 7 dias e parse reconhece public/sign', () => {
  assert.equal(DELIVERY_LINK_TTL_SECONDS, 7 * 24 * 60 * 60);
  assert.deepEqual(parseSupabaseStorageUrl(PUB), { bucket: 'pdfs', path: 'pdfs/123_produto.pdf' });
  assert.equal(parseSupabaseStorageUrl(PRIV).bucket, 'pdfs-private');
  assert.equal(parseSupabaseStorageUrl('https://exemplo.com/a.pdf'), null);
});

test('legado público: copia p/ privado por pedido e assina, nunca devolve público', async () => {
  const calls = [];
  const url = await resolveDeliveryFileUrl(PUB, { publicId: 'GHOST-ABC' }, {
    sign: async (bucket, path) => { calls.push(['sign', bucket, path]); return calls.length === 1 ? { ok: false } : { ok: true, signedUrl: `https://x/sign/${bucket}/${path}?token=novo` }; },
    copy: async (fb, fp, tb, tp) => { calls.push(['copy', fb, fp, tb, tp]); return { ok: true }; },
  });
  assert.match(url, /pdfs-private\/orders\/GHOST-ABC\.pdf\?token=novo/);
  assert.ok(!url.includes('/public/'));
  assert.deepEqual(calls[1], ['copy', 'pdfs', 'pdfs/123_produto.pdf', 'pdfs-private', 'orders/GHOST-ABC.pdf']);
});

test('privado: re-assina caminho; falha de assinatura não vaza endereço', async () => {
  const ok = await resolveDeliveryFileUrl(PRIV, {}, { sign: async () => ({ ok: true, signedUrl: 'https://x/sign/novo' }) });
  assert.equal(ok, 'https://x/sign/novo');
  const fail = await resolveDeliveryFileUrl(PRIV, {}, { sign: async () => ({ ok: false }) });
  assert.equal(fail, null);
});

test('URL externa do vendedor passa intacta; payload exposto marca expiração', async () => {
  const payload = await exposedDeliveryPayload(
    { publicId: 'GHOST-1', deliveryPayload: { type: 'digital_file', fileUrl: 'https://loja.com/ebook.pdf', fileName: 'ebook.pdf' } },
    { sign: async () => ({ ok: true, signedUrl: 'nao-usar' }) },
  );
  assert.equal(payload.fileUrl, 'https://loja.com/ebook.pdf');
  assert.equal(payload.linkExpiresInDays, 7);
});
