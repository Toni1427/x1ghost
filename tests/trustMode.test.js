import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrder, releaseTrustDelivery, confirmOrderManual, clearOrderStoreForTesting, getAuditLogsForOrder } from '../server/src/orderStore.js';
import { saveBuyerActiveOrder, loadBuyerActiveOrder, resetBuyerSession } from '../src/lib/buyerSession.ts';

const cfg = (trust) => ({ trustModeEnabled: trust, delivery: { type: 'digital_file', digitalFile: { fileUrl: 'https://files.example.test/p.pdf', fileName: 'p.pdf' } } });
function mk(trust, session) { return createOrder({ sellerId:'s1', slug:'teste', buyerSessionId:session, productName:'PDF', amountCents:100, method:'pix_manual', paymentConfig:cfg(trust), deliveryConfig:cfg(trust).delivery }); }

test('trust off: não libera antes; confirmação libera', () => {
  clearOrderStoreForTesting(); const o = mk(false,'b1');
  assert.equal(releaseTrustDelivery({orderId:o.id,buyerSessionId:'b1'}).released,false);
  assert.equal(o.deliveryStatus,'locked');
  const c = confirmOrderManual({orderId:o.id,sellerId:'s1'});
  assert.equal(c.order.deliveryPayload.fileUrl,'https://files.example.test/p.pdf');
});
test('trust on: libera PDF pendente uma vez, pedido segue aguardando e confirma depois', () => {
  clearOrderStoreForTesting(); const o = mk(true,'b2');
  const r = releaseTrustDelivery({orderId:o.id,buyerSessionId:'b2'});
  assert.equal(r.released,true); assert.equal(r.order.financialStatus,'pending'); assert.equal(r.order.deliveryStatus,'delivered');
  assert.equal(releaseTrustDelivery({orderId:o.id,buyerSessionId:'b2'}).alreadyDelivered,true);
  assert.ok(getAuditLogsForOrder(o.id).some(l=>l.action==='trust_delivery_released'));
  assert.equal(confirmOrderManual({orderId:o.id,sellerId:'s1'}).order.financialStatus,'confirmed');
});
test('buyer session restaura pedido sem guardar link do arquivo', () => {
  resetBuyerSession('teste');
  saveBuyerActiveOrder('teste',{id:'ord_1',publicId:'GHOST-TESTE',deliveryPayload:{fileUrl:'https://secret/p.pdf'}});
  const loaded = loadBuyerActiveOrder('teste');
  assert.equal(loaded.id,'ord_1'); assert.equal(loaded.deliveryPayload,undefined);
});
