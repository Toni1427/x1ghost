import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeTextLines, splitTextLines } from '../src/lib/lineList.ts';

test('agent line-list fields preserve spaces and blank lines while editing', () => {
  const value = 'Aulas para iniciantes  \n\n  Acesso imediato';

  assert.deepEqual(splitTextLines(value), ['Aulas para iniciantes  ', '', '  Acesso imediato']);
});

test('agent line-list fields are cleaned only when preparing saved data', () => {
  assert.deepEqual(
    normalizeTextLines(['  Benefício confirmado  ', '', '  Entrega imediata ']),
    ['Benefício confirmado', 'Entrega imediata']
  );
});
