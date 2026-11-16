import assert from 'node:assert/strict';
import test from 'node:test';
import { parseImageSelection } from '../api/chat.js';

const images = [
  { url: 'https://blob.example.com/product-cover.png', name: 'Capa do produto' },
  { url: 'https://blob.example.com/lesson-preview.png', name: 'Prévia das aulas' },
];

test('AI image markers are removed from text and resolved to the configured image', () => {
  const parsed = parseImageSelection(
    'Veja esta prévia. [SEND_IMAGE:2]',
    images
  );

  assert.equal(parsed.reply, 'Veja esta prévia.');
  assert.deepEqual(parsed.image, images[1]);
});

test('legacy IMAGEM n references send the real image instead of displaying the marker', () => {
  const parsed = parseImageSelection('IMAGEM 1', images);

  assert.equal(parsed.reply, '');
  assert.deepEqual(parsed.image, images[0]);
});

test('unknown image numbers are stripped and never resolve to an unconfigured URL', () => {
  const parsed = parseImageSelection('Confira [SEND_IMAGE:3]', images);

  assert.equal(parsed.reply, 'Confira');
  assert.equal(parsed.image, null);
});

test('configured image numbers stay aligned when an earlier image is not eligible', () => {
  const parsed = parseImageSelection('IMAGEM 2', [
    { number: 2, url: 'https://blob.example.com/lesson-preview.png', name: 'Prévia das aulas' },
  ]);

  assert.deepEqual(parsed.image, {
    url: 'https://blob.example.com/lesson-preview.png',
    name: 'Prévia das aulas',
  });
});
