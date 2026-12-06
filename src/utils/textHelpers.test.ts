import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScheduleDedupKey,
  normalizeScheduleTitleKey,
  parseInlineMarkdownTokens,
  parseMarkdownMessageBlocks,
  removePhantomAppActionLines,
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

test('removePhantomAppActionLines removes pseudo-buttons without removing natural add-to-app questions', () => {
  const cleaned = removePhantomAppActionLines(
    [
      'Aqui estão duas sugestões.',
      '🎉 Adicionar ao App META',
      '- **Adicionar ao App META!**',
      'Quer que eu adicione essas missões à sua grade?',
    ].join('\n'),
  );

  assert.equal(
    cleaned,
    'Aqui estão duas sugestões.\nQuer que eu adicione essas missões à sua grade?',
  );
  assert.equal(removePhantomAppActionLines('🎉 Adicionar ao App META'), '');
});

test('normalizeScheduleTitleKey and buildScheduleDedupKey normalize [META], accents, emojis, and HH:MM consistently', () => {
  assert.equal(normalizeScheduleTitleKey('[META] 🚀 Sprint GitHub: '), 'sprint github');
  assert.equal(normalizeScheduleTitleKey('**Dev & Projetos AI**'), 'dev & projetos ai');

  const k1 = buildScheduleDedupKey({
    date: '2026-12-06',
    title: '[META] 🚀 Dev & Projetos',
    startTime: '9:05',
  });
  const k2 = buildScheduleDedupKey({
    date: '2026-12-06',
    title: 'Dev & Projetos',
    startTime: '09:05',
  });
  const k3 = buildScheduleDedupKey({
    date: '2026-12-07',
    title: 'Dev & Projetos',
    startTime: '09:05',
  });

  assert.ok(k1);
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.equal(
    buildScheduleDedupKey({ date: '2026-12-06', title: 'Feriado', allDay: true }),
    '2026-12-06::all-day::feriado',
  );
  assert.equal(buildScheduleDedupKey({ date: '', title: 'Sem data' }), null);
});
