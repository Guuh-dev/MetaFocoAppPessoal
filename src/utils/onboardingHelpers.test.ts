import test from 'node:test';
import assert from 'node:assert/strict';
import type { Attribute, ChatMode, ProfessionId } from '../types/meta';
import { calculateWeeklySummary, validateBackupState } from './metaEngine';
import { PROFESSIONS_CATALOG, getProfessionById } from './professionsData';
import {
  buildOnboardingAttributes,
  buildOnboardingFreeWindows,
  createNewUserInitialState,
  createSeedState,
} from './seedData';
import {
  RESOLVED_THEME_IDS,
  THEME_META_COLORS,
  getThemeMetaColor,
  isDarkResolvedTheme,
  isResolvedThemeId,
  isThemeId,
  resolveTheme,
  subscribeSystemThemeChange,
} from './themeHelpers';

test('themeHelpers resolves system theme with dark obsidian default and sage only on explicit light', () => {
  assert.equal(resolveTheme('system', false), 'obsidian');
  assert.equal(resolveTheme('system', true), 'sage');
  assert.equal(resolveTheme('system'), 'obsidian');
  assert.equal(resolveTheme(undefined, false), 'obsidian');
  assert.equal(resolveTheme(null, false), 'obsidian');
  assert.equal(resolveTheme('invalid-theme', false), 'obsidian');
  assert.equal(resolveTheme('invalid-theme', true), 'sage');

  for (const explicit of RESOLVED_THEME_IDS) {
    assert.equal(resolveTheme(explicit, true), explicit);
    assert.equal(resolveTheme(explicit, false), explicit);
  }
});

test('themeHelpers dark check, meta colors, guards, and SSR listener behave safely', () => {
  assert.equal(isDarkResolvedTheme('obsidian'), true);
  assert.equal(isDarkResolvedTheme('claude'), true);
  assert.equal(isDarkResolvedTheme('sage'), false);
  assert.equal(isDarkResolvedTheme('terracotta'), false);

  assert.equal(getThemeMetaColor('obsidian'), THEME_META_COLORS.obsidian);
  assert.equal(getThemeMetaColor('obsidian'), '#111312');
  assert.equal(getThemeMetaColor('sage'), '#FAF8F5');
  assert.equal(getThemeMetaColor('claude'), '#0B0B0A');
  assert.equal(getThemeMetaColor('terracotta'), '#FAF4EC');

  assert.equal(isResolvedThemeId('obsidian'), true);
  assert.equal(isResolvedThemeId('system'), false);
  assert.equal(isThemeId('system'), true);
  assert.equal(isThemeId('terracotta'), true);
  assert.equal(isThemeId('unknown'), false);

  const unsubscribe = subscribeSystemThemeChange(() => {});
  assert.equal(typeof unsubscribe, 'function');
  unsubscribe();
});

test('PROFESSIONS_CATALOG contains all 21 professions in exact Chrome order with 63 valid unique suggestions', () => {
  const expectedOrder: { id: ProfessionId; label: string }[] = [
    { id: 'product_management', label: 'Gestão de produtos' },
    { id: 'software_engineering', label: 'Engenheiro(a) de software' },
    { id: 'engineering', label: 'Engenharia' },
    { id: 'human_resources', label: 'Recursos humanos' },
    { id: 'finance', label: 'Finanças' },
    { id: 'marketing', label: 'Marketing' },
    { id: 'sales', label: 'Vendas' },
    { id: 'operations', label: 'Operações' },
    { id: 'data_science', label: 'Ciência de dados' },
    { id: 'design', label: 'Design' },
    { id: 'scientist', label: 'Cientista' },
    { id: 'legal', label: 'Jurídico' },
    { id: 'student', label: 'Estudante' },
    { id: 'founder', label: 'Fundador' },
    { id: 'writer', label: 'Escritor' },
    { id: 'content_creation', label: 'Criação de conteúdo' },
    { id: 'educator', label: 'Docente' },
    { id: 'consultant', label: 'Consultor' },
    { id: 'researcher', label: 'Pesquisador' },
    { id: 'healthcare', label: 'Saúde' },
    { id: 'other', label: 'Outro' },
  ];

  assert.equal(PROFESSIONS_CATALOG.length, 21);
  assert.deepEqual(
    PROFESSIONS_CATALOG.map((p) => ({ id: p.id, label: p.label })),
    expectedOrder,
  );

  const validModes = new Set<ChatMode>(['geral', 'grill_me', 'professor', 'agenda']);
  const validAttrNames = new Set(['Negócio', 'Estudo', 'Saúde', 'Projetos']);
  const suggestionIds = new Set<string>();
  let totalSuggestions = 0;

  for (const prof of PROFESSIONS_CATALOG) {
    assert.ok(prof.iconKey.trim().length > 0);
    assert.ok(prof.defaultAttributeNames.length >= 2);
    for (const attrName of prof.defaultAttributeNames) {
      assert.ok(validAttrNames.has(attrName), `Unexpected attribute name: ${attrName}`);
    }
    assert.equal(prof.suggestions.length, 3);

    for (const suggestion of prof.suggestions) {
      totalSuggestions += 1;
      assert.ok(suggestion.id.trim().length > 0);
      assert.equal(suggestionIds.has(suggestion.id), false, `Duplicate suggestion id: ${suggestion.id}`);
      suggestionIds.add(suggestion.id);
      assert.ok(suggestion.label.trim().length > 0);
      assert.ok(suggestion.iconKey.trim().length > 0);
      assert.ok(suggestion.prompt.trim().length > 10);
      assert.ok(suggestion.suggestedGoal.trim().length > 10);
      assert.ok(validModes.has(suggestion.mode), `Invalid ChatMode: ${suggestion.mode}`);
    }
  }

  assert.equal(totalSuggestions, 63);
  assert.equal(suggestionIds.size, 63);
});

test('PROFESSIONS_CATALOG preserves verbatim Chrome screenshot suggestion labels and getProfessionById lookup', () => {
  const swe = getProfessionById('software_engineering');
  assert.ok(swe);
  assert.deepEqual(
    swe.suggestions.map((s) => s.label),
    ['Revisar meu PR diff', 'Explicar um padrão de código', 'Depurar um stack trace'],
  );

  const eng = getProfessionById('engineering');
  assert.ok(eng);
  assert.deepEqual(
    eng.suggestions.map((s) => s.label),
    [
      'Depurar comportamento inesperado',
      'Redigir um documento técnico',
      'Avaliar trade-offs de arquitetura',
    ],
  );

  assert.equal(getProfessionById(undefined), undefined);
  assert.equal(getProfessionById('non_existent'), undefined);
});

test('createSeedState preserves Gustavo baseline while createNewUserInitialState boots fresh for onboarding', () => {
  const refDate = new Date(2026, 11, 3, 10, 0, 0);
  const seed = createSeedState(refDate);
  assert.equal(seed.profile.name, 'Gustavo');
  assert.equal(seed.totalXp, 0);
  assert.equal(calculateWeeklySummary(seed, '2026-12-03').completionPercent, 0);

  const newUser = createNewUserInitialState(refDate);
  assert.equal(newUser.profile.name, '');
  assert.equal(newUser.profile.theme, 'system');
  assert.equal(newUser.profile.weeklyReviewReminderEnabled, true);
  assert.equal(newUser.onboardingCompleted, false);
  assert.equal(newUser.welcomeGoalDismissed, false);
  assert.equal(newUser.pendingOrionPrompt, null);
  assert.equal(newUser.totalXp, 0);
  assert.equal(newUser.coins, 0);
  assert.equal(newUser.lifetimeCompleted, 0);
  assert.equal(newUser.missions.length, 0);
  assert.equal(newUser.habits.length, 0);
  assert.equal(newUser.attributes.length, 3);
  assert.equal(newUser.freeWindows.length, 7);
  assert.ok(newUser.rewards.length > 0);
});

test('buildOnboardingAttributes resolves presets, aliases, empty fallback, and replay preservation', () => {
  const aliased = buildOnboardingAttributes(['carreira', 'Estudo', 'projetos', 'negocio', 'unknown']);
  assert.deepEqual(
    aliased.map((a) => a.id),
    ['attr-negocio', 'attr-estudo', 'attr-projetos'],
  );

  const fallback = buildOnboardingAttributes(['', 'invalid-id']);
  assert.deepEqual(
    fallback.map((a) => a.id),
    ['attr-negocio', 'attr-estudo', 'attr-saude'],
  );

  const existing: Attribute[] = [
    { id: 'attr-negocio', name: 'Negócio Pro', color: 'lavender', icon: 'briefcase', xp: 320 },
    { id: 'attr-custom-music', name: 'Música', color: 'slate', icon: 'music', xp: 95 },
  ];
  const replayed = buildOnboardingAttributes(['attr-negocio', 'attr-saude'], existing);
  assert.deepEqual(
    replayed.map((a) => ({ id: a.id, name: a.name, xp: a.xp })),
    [
      { id: 'attr-negocio', name: 'Negócio Pro', xp: 320 },
      { id: 'attr-saude', name: 'Saúde', xp: 0 },
      { id: 'attr-custom-music', name: 'Música', xp: 95 },
    ],
  );
});

test('buildOnboardingFreeWindows builds 7 days in [1..6, 0] order with accurate period/duration math', () => {
  const windows = buildOnboardingFreeWindows([1, 3, 5, -1, 99], 60, 'morning');
  assert.deepEqual(
    windows.map((w) => w.dayOfWeek),
    [1, 2, 3, 4, 5, 6, 0],
  );
  assert.deepEqual(
    windows.map((w) => w.enabled),
    [true, false, true, false, true, false, false],
  );
  for (const w of windows) {
    assert.equal(w.start, '07:30');
    assert.equal(w.end, '08:30');
  }

  const afternoon = buildOnboardingFreeWindows([6, 0], 30, 'afternoon');
  assert.equal(afternoon[5].enabled, true);
  assert.equal(afternoon[6].enabled, true);
  assert.equal(afternoon[5].start, '14:00');
  assert.equal(afternoon[5].end, '14:30');

  const evening = buildOnboardingFreeWindows([2], 120, 'evening');
  assert.equal(evening[1].enabled, true);
  assert.equal(evening[1].start, '19:00');
  assert.equal(evening[1].end, '21:00');
});

test('validateBackupState supports system theme, normalizes unknown theme, migrates legacy backups, and preserves onboarding fields', () => {
  const legacyRaw = JSON.parse(JSON.stringify(createSeedState(new Date(2026, 11, 3, 10, 0, 0))));
  delete legacyRaw.onboardingCompleted;
  legacyRaw.profile.theme = 'broken-theme';
  legacyRaw.profile.profession = 'invalid-prof';

  const migrated = validateBackupState(legacyRaw);
  assert.ok(migrated);
  assert.equal(migrated.onboardingCompleted, true);
  assert.equal(migrated.profile.theme, 'system');
  assert.equal(migrated.profile.profession, undefined);
  assert.equal(migrated.profile.weeklyReviewReminderEnabled, true);
  assert.equal(migrated.welcomeGoalDismissed, false);
  assert.equal(migrated.pendingOrionPrompt, null);

  const newUserRaw = JSON.parse(JSON.stringify(createNewUserInitialState()));
  newUserRaw.profile.name = 'Ana';
  newUserRaw.profile.theme = 'system';
  newUserRaw.profile.profession = 'software_engineering';
  newUserRaw.profile.professionCustomTopic = 'Rust async';
  newUserRaw.profile.primaryGoal = 'Entregar MVP em 30 dias';
  newUserRaw.profile.weeklyReviewReminderEnabled = false;
  newUserRaw.onboardingCompleted = false;
  newUserRaw.welcomeGoalDismissed = true;
  newUserRaw.pendingOrionPrompt = { text: 'Revisar meu PR diff', mode: 'geral', autoSend: true };

  const validatedNew = validateBackupState(newUserRaw);
  assert.ok(validatedNew);
  assert.equal(validatedNew.profile.theme, 'system');
  assert.equal(validatedNew.profile.profession, 'software_engineering');
  assert.equal(validatedNew.profile.professionCustomTopic, 'Rust async');
  assert.equal(validatedNew.profile.primaryGoal, 'Entregar MVP em 30 dias');
  assert.equal(validatedNew.profile.weeklyReviewReminderEnabled, false);
  assert.equal(validatedNew.onboardingCompleted, false);
  assert.equal(validatedNew.welcomeGoalDismissed, true);
  assert.deepEqual(validatedNew.pendingOrionPrompt, {
    text: 'Revisar meu PR diff',
    mode: 'geral',
    autoSend: true,
  });
});

test('hardening regression: prototype-key, non-string dailyReminderTime, and NaN/Infinity edge cases are sanitized', () => {
  // 1. getThemeMetaColor prototype-key protection
  assert.equal(getThemeMetaColor('toString' as never), '#111312');
  assert.equal(getThemeMetaColor('__proto__' as never), '#111312');
  assert.equal(getThemeMetaColor('constructor' as never), '#111312');

  // 2. buildOnboardingAttributes prototype-key protection & >= 1 invariant
  for (const key of ['__proto__', 'constructor', 'toString']) {
    const attrs = buildOnboardingAttributes([key]);
    assert.deepEqual(
      attrs.map((a) => a.id),
      ['attr-negocio', 'attr-estudo', 'attr-saude'],
    );
  }

  // 3. buildOnboardingFreeWindows prototype-key period & invalid duration protection
  for (const badPeriod of ['__proto__', 'constructor', 'toString']) {
    const wins = buildOnboardingFreeWindows([1], 60, badPeriod as never);
    assert.equal(wins.length, 7);
    assert.equal(wins[0].enabled, true);
    assert.equal(wins[0].start, '19:00');
    assert.equal(wins[0].end, '20:00');
  }
  const badDurationWins = buildOnboardingFreeWindows([2], Number.NaN as never, 'morning');
  assert.equal(badDurationWins[1].enabled, true);
  assert.equal(badDurationWins[1].start, '07:30');
  assert.equal(badDurationWins[1].end, '08:30');

  // 4. validateBackupState non-string dailyReminderTime & NaN/Infinity numeric stats
  const poisoned = JSON.parse(JSON.stringify(createSeedState(new Date(2026, 11, 3, 10, 0, 0))));
  poisoned.profile.dailyReminderTime = 42;
  poisoned.totalXp = Number.NaN;
  poisoned.coins = Number.POSITIVE_INFINITY;
  poisoned.lifetimeCompleted = Number.NaN;

  const sanitized = validateBackupState(poisoned);
  assert.ok(sanitized);
  assert.equal(sanitized.profile.dailyReminderTime, '08:30');
  assert.equal(sanitized.totalXp, 0);
  assert.equal(sanitized.coins, 0);
  assert.equal(sanitized.lifetimeCompleted, 0);

  const whitespaceReminder = JSON.parse(
    JSON.stringify(createSeedState(new Date(2026, 11, 3, 10, 0, 0))),
  );
  whitespaceReminder.profile.dailyReminderTime = '   ';
  const sanitizedWhitespace = validateBackupState(whitespaceReminder);
  assert.ok(sanitizedWhitespace);
  assert.equal(sanitizedWhitespace.profile.dailyReminderTime, '08:30');
});
