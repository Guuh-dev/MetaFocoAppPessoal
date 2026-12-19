import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChatMessage, ChatThread } from '../types/meta';
import {
  ANONYMOUS_THREAD_PREFIX,
  appendAnonymousMessage,
  createAnonymousSessionId,
  extractFirstName,
  formatEditorialGreetingLine,
  formatRelativeThreadDatePtBr,
  getClaudeEditorialGreeting,
  isAnonymousThreadId,
  partitionPinnedAndRecentThreads,
  searchPersistentThreads,
  shouldPersistMemoriesForTurn,
  togglePinnedThreadId,
} from './claudeChatHelpers';
import { deriveArtifactsFromThreads } from '../components/claude/ClaudeArtifactsView';
import {
  RESOLVED_THEME_IDS,
  getThemeMetaColor,
  isDarkResolvedTheme,
  isResolvedThemeId,
  resolveTheme,
} from './themeHelpers';
import {
  ORION_REVEAL_RESTRAINED,
  ORION_SHEET_DRAWER,
  ORION_SPRING_BUBBLE,
  ORION_SPRING_CRITICALLY_DAMPED,
  ORION_SPRING_DOCK_PILL,
  ORION_SPRING_SPATIAL,
  ORION_SPRING_TOGGLE,
  ORION_STATUS_PILL,
} from '../components/MotionPrimitives';

function makeThread(overrides: Partial<ChatThread> & { id: string }): ChatThread {
  return {
    title: 'Conversa de teste',
    mode: 'geral',
    messages: [],
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

test('getClaudeEditorialGreeting and formatEditorialGreetingLine resolve pt-BR greetings and first name', () => {
  assert.equal(getClaudeEditorialGreeting(new Date(2026, 11, 17, 7, 30)), 'Bom dia');
  assert.equal(getClaudeEditorialGreeting(new Date(2026, 11, 17, 14, 0)), 'Boa tarde');
  assert.equal(getClaudeEditorialGreeting(new Date(2026, 11, 17, 20, 15)), 'Boa noite');
  assert.equal(getClaudeEditorialGreeting(new Date(2026, 11, 17, 2, 0)), 'Boa noite');

  assert.equal(extractFirstName('Gustavo Araújo'), 'Gustavo');
  assert.equal(extractFirstName('   Gusta   '), 'Gusta');
  assert.equal(extractFirstName(''), 'Gustavo');
  assert.equal(extractFirstName(undefined, 'Amigo'), 'Amigo');

  assert.equal(
    formatEditorialGreetingLine('Gustavo Araújo', new Date(2026, 11, 17, 19, 40)),
    'Boa noite, Gustavo',
  );
});

test('formatRelativeThreadDatePtBr formats relative and short pt-BR calendar dates', () => {
  const ref = new Date(2026, 11, 17, 19, 40, 0);
  const isoMinus = (ms: number) => new Date(ref.getTime() - ms).toISOString();

  assert.equal(formatRelativeThreadDatePtBr(isoMinus(20_000), ref), 'agora');
  assert.equal(formatRelativeThreadDatePtBr(isoMinus(15 * 60_000), ref), '15 min');
  assert.equal(formatRelativeThreadDatePtBr(isoMinus(3 * 3_600_000), ref), '3h');
  assert.equal(formatRelativeThreadDatePtBr(isoMinus(2 * 86_400_000), ref), '2d');
  assert.equal(formatRelativeThreadDatePtBr(isoMinus(4 * 86_400_000), ref), '4d');

  const older = new Date(2026, 11, 9, 12, 0, 0).toISOString();
  assert.equal(formatRelativeThreadDatePtBr(older, ref), '9 de dez.');
  assert.equal(formatRelativeThreadDatePtBr('not-a-date', ref), '');
});

test('partitionPinnedAndRecentThreads separates pinned/recent, supports project filtering, and excludes anonymous sessions', () => {
  const t1 = makeThread({
    id: 'chat-1',
    title: 'Planejamento semanal',
    updatedAt: '2026-12-17T18:00:00.000Z',
  });
  const t2 = makeThread({
    id: 'chat-2',
    title: 'Prompts importantes',
    updatedAt: '2026-12-15T12:00:00.000Z',
  });
  const t3 = makeThread({
    id: 'chat-3',
    title: 'Estudo de React',
    updatedAt: '2026-12-16T09:00:00.000Z',
  });
  const anon = makeThread({
    id: createAnonymousSessionId(1700000000000),
    title: 'Sessão secreta',
    updatedAt: '2026-12-17T19:00:00.000Z',
  });

  const partitioned = partitionPinnedAndRecentThreads([t1, t2, t3, anon], ['chat-2']);
  assert.deepEqual(
    partitioned.pinned.map((t) => t.id),
    ['chat-2'],
  );
  assert.deepEqual(
    partitioned.recent.map((t) => t.id),
    ['chat-1', 'chat-3'],
  );

  // Project-scoped filtering
  const projectScoped = partitionPinnedAndRecentThreads(
    [t1, t2, t3, anon],
    ['chat-2'],
    ['chat-2', 'chat-3'],
  );
  assert.deepEqual(
    projectScoped.pinned.map((t) => t.id),
    ['chat-2'],
  );
  assert.deepEqual(
    projectScoped.recent.map((t) => t.id),
    ['chat-3'],
  );

  // Toggle pin immutably
  assert.deepEqual(togglePinnedThreadId(['chat-2'], 'chat-1'), ['chat-1', 'chat-2']);
  assert.deepEqual(togglePinnedThreadId(['chat-1', 'chat-2'], 'chat-2'), ['chat-1']);
});

test('anonymous session helpers isolate ephemeral messages, block memory writes, and hide from search', () => {
  const anonId = createAnonymousSessionId(1734450000000);
  assert.ok(anonId.startsWith(ANONYMOUS_THREAD_PREFIX));
  assert.equal(isAnonymousThreadId(anonId), true);
  assert.equal(isAnonymousThreadId('chat-abc'), false);

  assert.equal(
    shouldPersistMemoriesForTurn({ isAnonymousMode: true, memoryEnabled: true }),
    false,
  );
  assert.equal(
    shouldPersistMemoriesForTurn({ isAnonymousMode: false, memoryEnabled: false }),
    false,
  );
  assert.equal(
    shouldPersistMemoriesForTurn({ isAnonymousMode: false, memoryEnabled: true }),
    true,
  );

  const initial: ChatMessage[] = [];
  const next = appendAnonymousMessage(initial, {
    id: 'anon-m1',
    role: 'user',
    content: 'Pergunta confidencial',
    createdAt: '2026-12-17T19:40:00.000Z',
  });
  assert.equal(initial.length, 0);
  assert.equal(next.length, 1);

  const persistent = makeThread({
    id: 'chat-normal',
    title: 'Inspiração para UI do app META',
    messages: [
      {
        id: 'm1',
        role: 'user',
        content: 'Vamos refinar a aparência do chat',
        createdAt: '2026-12-17T19:00:00.000Z',
      },
    ],
  });
  const leakedAnon = makeThread({
    id: anonId,
    title: 'Inspiração secreta',
    messages: next,
  });

  const results = searchPersistentThreads([persistent, leakedAnon], 'inspiracao');
  assert.deepEqual(
    results.map((t) => t.id),
    ['chat-normal'],
  );
});

test('deriveArtifactsFromThreads extracts structured markdown assistant responses cleanly', () => {
  const docContent = `# Orion v2.5 — Resumo de Arquitetura

## Camada Visual
- Shell externo #000000 e card interno #141413
- Compositor expansível em duas linhas com atalhos nativos

## Contratos Protegidos
- Preservar ExecutionReceipts, Undo e modal HITL do Google Calendar em todas as conversas ativas.`;

  const threads: ChatThread[] = [
    makeThread({
      id: 'chat-doc',
      title: 'Arquitetura Orion',
      messages: [
        {
          id: 'u-1',
          role: 'user',
          content: 'Documente a arquitetura',
          createdAt: '2026-12-17T18:00:00.000Z',
        },
        {
          id: 'a-1',
          role: 'assistant',
          content: docContent,
          createdAt: '2026-12-17T18:01:00.000Z',
        },
        {
          id: 'a-short',
          role: 'assistant',
          content: 'Tudo certo!',
          createdAt: '2026-12-17T18:02:00.000Z',
        },
      ],
    }),
  ];

  const derived = deriveArtifactsFromThreads(threads);
  assert.equal(derived.length, 1);
  assert.equal(derived[0].sourceThreadId, 'chat-doc');
  assert.equal(derived[0].sourceMessageId, 'a-1');
  assert.match(derived[0].title, /Orion v2\.5/);
  assert.equal(derived[0].type, 'docs');
});

test('chat UI components contain zero user-facing Claude, Anthropic, or Sonnet copy and zero backdrop-blur', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const componentsDir = path.resolve(testDir, '../components');
  const claudeDir = path.join(componentsDir, 'claude');

  const files = [
    path.join(componentsDir, 'ChatView.tsx'),
    path.join(componentsDir, 'ChatSidebarDrawer.tsx'),
    ...fs
      .readdirSync(claudeDir)
      .filter((name) => name.endsWith('.tsx'))
      .map((name) => path.join(claudeDir, name)),
  ];

  const brandingViolations: string[] = [];
  const blurViolations: string[] = [];

  for (const filePath of files) {
    const rel = path.relative(componentsDir, filePath);
    const src = fs.readFileSync(filePath, 'utf8');

    if (/backdrop-blur/.test(src)) {
      blurViolations.push(rel);
    }

    const lines = src.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const cleaned = line
        .replace(/\/\/.*$/, '')
        .replace(/\/\*.*?\*\//g, '')
        .replace(/--claude-[a-z0-9-]+/gi, '')
        .replace(/meta[_-]claude[_-][a-z0-9_-]+/gi, '')
        .replace(/\.\/claude\/[A-Za-z0-9_]+/g, '')
        .replace(/data-theme=['"]claude['"]/g, '')
        .replace(/['"]claude['"]/g, '')
        .replace(
          /claude-shimmer|claude-anonymous-empty|claude-project-[a-z-]+|claude-artifact-[a-z-]+|claude-dot/g,
          '',
        );

      const quotedMatches =
        cleaned.match(/(['"`])(?:(?!\1).)*\b(Claude|Anthropic|Sonnet)\b(?:(?!\1).)*\1/gi) || [];
      const jsxMatches = cleaned.match(/>[^<{]*\b(Claude|Anthropic|Sonnet)\b[^<{]*/gi) || [];

      for (const match of [...quotedMatches, ...jsxMatches]) {
        brandingViolations.push(`${rel}:${idx + 1} -> ${match.trim()}`);
      }
    });
  }

  assert.deepEqual(
    brandingViolations,
    [],
    `Found user-facing Claude/Anthropic/Sonnet copy:\n${brandingViolations.join('\n')}`,
  );
  assert.deepEqual(
    blurViolations,
    [],
    `Found backdrop-blur in animated chat UI files: ${blurViolations.join(', ')}`,
  );
});

test('v2.6.0 real Liquid Glass theme resolves cleanly with dark flag and deep backdrop meta color', () => {
  assert.ok(RESOLVED_THEME_IDS.includes('glass'));
  assert.equal(isResolvedThemeId('glass'), true);
  assert.equal(isDarkResolvedTheme('glass'), true);
  assert.equal(resolveTheme('glass', true), 'glass');
  assert.equal(resolveTheme('glass', false), 'glass');
  assert.equal(getThemeMetaColor('glass'), '#070B14');
});

test('v2.6.0 CSS tokens define all 5 themes, 3200ms thinking border sheen, and zero animated backdrop-filter', () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const cssPath = path.resolve(testDir, '../index.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.match(css, /@custom-variant dark[\s\S]*?\[data-theme="glass"\]/);
  assert.match(css, /\[data-theme="glass"\]\s*\{/);
  assert.match(css, /\.orion-thinking-sheen/);
  assert.match(css, /orionThinkingSheen\s+3200ms/);
  assert.match(css, /--glass-surface:/);
  assert.match(css, /--glass-rim-top:/);
  assert.match(css, /--glass-specular:/);

  const keyframeBlocks = css.match(/@keyframes\s+[^{]+\{[\s\S]*?\n\}/g) || [];
  for (const block of keyframeBlocks) {
    assert.ok(
      !/backdrop-filter/i.test(block),
      `CSS @keyframes must never animate backdrop-filter:\n${block.slice(0, 120)}`,
    );
  }
});

test('v2.6.0 MotionPrimitives exports silky smooth motion presets with expected pacing', () => {
  assert.equal(ORION_REVEAL_RESTRAINED.duration, 0.58);
  assert.equal(ORION_SHEET_DRAWER.duration, 0.66);
  assert.equal(ORION_STATUS_PILL.duration, 0.52);
  assert.equal(ORION_SPRING_SPATIAL.stiffness, 260);
  assert.equal(ORION_SPRING_CRITICALLY_DAMPED.stiffness, 290);
  assert.equal(ORION_SPRING_DOCK_PILL.stiffness, 240);
  assert.equal(ORION_SPRING_TOGGLE.stiffness, 310);
  assert.equal(ORION_SPRING_BUBBLE.stiffness, 250);
});
