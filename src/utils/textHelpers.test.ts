import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInlineMarkdownTokens,
  parseMarkdownMessageBlocks,
} from './textHelpers';

test('parseInlineMarkdownTokens tokenizes inline code, bold, italic, and plain text without raw syntax leaks', () => {
  const tokens = parseInlineMarkdownTokens(
    '🎮 **[14:50 - 16:00] Tempo com Irmã** (`Banana` - *Lazer*)',
  );

  assert.deepEqual(tokens, [
    { type: 'text', content: '🎮 ' },
    { type: 'bold', content: '[14:50 - 16:00] Tempo com Irmã' },
    { type: 'text', content: ' (' },
    { type: 'code', content: 'Banana' },
    { type: 'text', content: ' - ' },
    { type: 'italic', content: 'Lazer' },
    { type: 'text', content: ')' },
  ]);
});

test('parseMarkdownMessageBlocks renders headings (# to ####), bullets, ordered lists, dividers, and paragraphs cleanly', () => {
  const blocks = parseMarkdownMessageBlocks(
    [
      '### 🕒 Nova Grade de Hoje (05/12):',
      '- 🎮 **Bloco 1**',
      '1. Primeiro passo',
      '---',
      'Texto final.',
    ].join('\n'),
  );

  assert.deepEqual(blocks, [
    { type: 'heading', level: 3, content: '🕒 Nova Grade de Hoje (05/12):' },
    { type: 'bullet', content: '🎮 **Bloco 1**' },
    { type: 'ordered', marker: '1.', content: 'Primeiro passo' },
    { type: 'hr' },
    { type: 'paragraph', content: 'Texto final.' },
  ]);
});
