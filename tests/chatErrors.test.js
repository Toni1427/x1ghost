import assert from 'node:assert/strict';
import test from 'node:test';
import { getChatRequestFailureContent } from '../src/lib/chatErrors.ts';

test('chat request timeout explains how to retry', () => {
  assert.match(
    getChatRequestFailureContent({ timedOut: true }).pt,
    /conexão expirou.*enviar sua mensagem novamente/i
  );
});

test('chat connection failure asks the user to check connection and retry', () => {
  assert.match(
    getChatRequestFailureContent().pt,
    /verifique sua conexão.*tente enviar novamente/i
  );
});
