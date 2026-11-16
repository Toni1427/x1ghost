import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearChatSimulatorSession,
  getChatSimulatorStorageKey,
  loadChatSimulatorSession,
  saveChatSimulatorSession,
} from '../src/lib/chatSimulatorSession.ts';

function createStorage() {
  const entries = new Map();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
}

test('simulator sessions persist per user, flow, and restart version', () => {
  const storage = createStorage();
  const session = {
    messages: [{ id: 'm1', text: 'Olá' }],
    currentNodeId: 'pdf-delivery',
    hasStarted: true,
    activeOptions: null,
    inputText: '',
    activeOrder: {
      id: 'order-1',
      financialStatus: 'confirmed',
      deliveryPayload: { type: 'digital_file', fileUrl: 'https://blob.example.com/product.pdf' },
    },
    checkoutOfferData: { url: 'https://checkout.example.com', orderId: 'order-1' },
  };
  const key = getChatSimulatorStorageKey('seller-1', 'flow-1');

  saveChatSimulatorSession(key, session, storage);

  assert.deepEqual(loadChatSimulatorSession(key, storage), session);
  assert.notEqual(key, getChatSimulatorStorageKey('seller-2', 'flow-1'));
  assert.notEqual(key, getChatSimulatorStorageKey('seller-1', 'flow-2'));
});

test('restarting the simulator clears only its saved session', () => {
  const storage = createStorage();
  const firstKey = getChatSimulatorStorageKey('seller-1', 'flow-1');
  const secondKey = getChatSimulatorStorageKey('seller-1', 'flow-2');
  saveChatSimulatorSession(firstKey, { messages: ['old'] }, storage);
  saveChatSimulatorSession(secondKey, { messages: ['new'] }, storage);

  clearChatSimulatorSession(firstKey, storage);

  assert.equal(loadChatSimulatorSession(firstKey, storage), null);
  assert.deepEqual(loadChatSimulatorSession(secondKey, storage), { messages: ['new'] });
});
