import assert from 'node:assert/strict';
import test from 'node:test';
import { getPaymentClaimReply } from '../src/lib/paymentClaim.ts';

test('manual Pix claims request proof without confirming payment', () => {
  const reply = getPaymentClaimReply('pix_manual');

  assert.match(reply, /comprovante/i);
  assert.match(reply, /antes de liberar/i);
  assert.doesNotMatch(reply, /pagamento confirmado/i);
});

test('checkout claims wait for provider confirmation and never request Pix proof', () => {
  const reply = getPaymentClaimReply('external_link');

  assert.match(reply, /aguarde a confirmação do provedor/i);
  assert.doesNotMatch(reply, /comprovante|pix/i);
  assert.match(reply, /dados do cartão/i);
});

test('integrated payments wait for a system confirmation', () => {
  const reply = getPaymentClaimReply('integrated');

  assert.match(reply, /status será atualizado aqui/i);
  assert.doesNotMatch(reply, /comprovante|pix/i);
});
