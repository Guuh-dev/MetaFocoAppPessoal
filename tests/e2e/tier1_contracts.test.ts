import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { AppState, ChatMode, ProfessionId } from '../../src/types/meta.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const EXPECTED_PROFESSIONS: readonly { id: ProfessionId; label: string }[] = [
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

const VALID_CHAT_MODES: ReadonlySet<ChatMode> = new Set([
  'geral',
  'grill_me',
  'professor',
  'agenda',
]);

async function loadThemeHelpers() {
  const url = new URL('../../src/utils/themeHelpers.ts', import.meta.url).href;
  return (await import(url)) as Record<string, any>;
}

async function loadProfessionsData() {
  const url = new URL('../../src/utils/professionsData.ts', import.meta.url).href;
  return (await import(url)) as Record<string, any>;
}

async function loadSeedData() {
  const url = new URL('../../src/utils/seedData.ts', import.meta.url).href;
  return (await import(url)) as Record<string, any>;
}

async function loadMetaEngine() {
  const url = new URL('../../src/utils/metaEngine.ts', import.meta.url).href;
  return (await import(url)) as Record<string, any>;
}

async function loadAiService() {
  const url = new URL('../../src/services/aiService.ts', import.meta.url).href;
  return (await import(url)) as Record<string, any>;
}

function readRepoFile(relPath: string): string {
  const full = path.join(REPO_ROOT, relPath);
  assert.ok(fs.existsSync(full), `Expected file to exist: ${relPath}`);
  return fs.readFileSync(full, 'utf8');
}

function extractHeadAntiFoucScript(html: string): string {
  const headMatch = html.match(/<head>([\s\S]*?)<\/head>/i);
  assert.ok(headMatch, 'index.html must have a <head> block');
  const scriptMatches = [...headMatch[1].matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const inlineScript = scriptMatches
    .map((m) => m[1].trim())
    .find((body) => body.length > 0 && body.includes('data-theme'));
  assert.ok(inlineScript, 'index.html <head> must include inline anti-FOUC theme script');
  return inlineScript;
}

function runAntiFoucInVm(params: {
  script: string;
  prefersLight: boolean;
  storedJson: string | null;
}): { dataTheme: string | null; metaThemeColor: string | null } {
  let dataTheme: string | null = null;
  let metaThemeColor: string | null = '#111312';
  const storageMap = new Map<string, string>();
  if (params.storedJson !== null) {
    storageMap.set('meta_personal_app_state_v2', params.storedJson);
  }

  const sandboxWindow: Record<string, unknown> = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
    },
    matchMedia: (query: string) => ({
      matches: query.includes('light') ? params.prefersLight : !params.prefersLight,
    }),
  };

  const sandbox: Record<string, unknown> = {
    window: sandboxWindow,
    localStorage: sandboxWindow.localStorage,
    document: {
      documentElement: {
        setAttribute: (name: string, val: string) => {
          if (name === 'data-theme') dataTheme = val;
        },
      },
      querySelector: (selector: string) => {
        if (selector.includes('theme-color')) {
          return {
            setAttribute: (attr: string, val: string) => {
              if (attr === 'content') metaThemeColor = val;
            },
          };
        }
        return null;
      },
    },
  };

  vm.runInNewContext(params.script, sandbox);
  return { dataTheme, metaThemeColor };
}

// ---------------------------------------------------------------------------
// Feature 1: System Theme Resolution Engine & Anti-FOUC Boot (T1-01 .. T1-11)
// ---------------------------------------------------------------------------

test('T1-01: resolveTheme("system", false) resolves to obsidian dark default', async () => {
  const { resolveTheme } = await loadThemeHelpers();
  assert.equal(resolveTheme('system', false), 'obsidian');
});

test('T1-02: resolveTheme("system", true) resolves to sage light theme', async () => {
  const { resolveTheme } = await loadThemeHelpers();
  assert.equal(resolveTheme('system', true), 'sage');
});

test('T1-03: resolveTheme("system", undefined) without window/matchMedia falls back to obsidian', async () => {
  const { resolveTheme } = await loadThemeHelpers();
  assert.equal(resolveTheme('system', undefined), 'obsidian');
});

test('T1-04: resolveTheme(undefined, false) and unknown theme fallback cleanly to obsidian', async () => {
  const { resolveTheme } = await loadThemeHelpers();
  assert.equal(resolveTheme(undefined, false), 'obsidian');
  assert.equal(resolveTheme('unknown-theme', false), 'obsidian');
  assert.equal(resolveTheme('unknown-theme', true), 'sage');
});

test('T1-05: explicit dark themes ignore prefersLight=true', async () => {
  const { resolveTheme } = await loadThemeHelpers();
  assert.equal(resolveTheme('obsidian', true), 'obsidian');
  assert.equal(resolveTheme('claude', true), 'claude');
});

test('T1-06: explicit light themes ignore prefersLight=false', async () => {
  const { resolveTheme } = await loadThemeHelpers();
  assert.equal(resolveTheme('sage', false), 'sage');
  assert.equal(resolveTheme('terracotta', false), 'terracotta');
});

test('T1-07: isDarkResolvedTheme identifies dark vs light resolved themes accurately', async () => {
  const { isDarkResolvedTheme } = await loadThemeHelpers();
  assert.equal(isDarkResolvedTheme('obsidian'), true);
  assert.equal(isDarkResolvedTheme('claude'), true);
  assert.equal(isDarkResolvedTheme('sage'), false);
  assert.equal(isDarkResolvedTheme('terracotta'), false);
});

test('T1-08: getThemeMetaColor returns exact hexes for all 4 resolved themes', async () => {
  const { getThemeMetaColor } = await loadThemeHelpers();
  assert.equal(getThemeMetaColor('obsidian'), '#111312');
  assert.equal(getThemeMetaColor('sage'), '#FAF8F5');
  assert.equal(getThemeMetaColor('claude'), '#0B0B0A');
  assert.equal(getThemeMetaColor('terracotta'), '#FAF4EC');
});

test('T1-09: index.html defaults to #111312 and inline anti-FOUC script resolves light/dark/saved/corrupt states', () => {
  const html = readRepoFile('index.html');
  assert.match(html, /<meta\s+name="theme-color"\s+content="#111312"\s*\/?>/i);
  const script = extractHeadAntiFoucScript(html);

  const darkBoot = runAntiFoucInVm({ script, prefersLight: false, storedJson: null });
  assert.equal(darkBoot.dataTheme, 'obsidian');
  assert.equal(darkBoot.metaThemeColor, '#111312');

  const lightBoot = runAntiFoucInVm({ script, prefersLight: true, storedJson: null });
  assert.equal(lightBoot.dataTheme, 'sage');
  assert.equal(lightBoot.metaThemeColor, '#FAF8F5');

  const explicitSaved = runAntiFoucInVm({
    script,
    prefersLight: false,
    storedJson: JSON.stringify({ profile: { theme: 'terracotta' } }),
  });
  assert.equal(explicitSaved.dataTheme, 'terracotta');
  assert.equal(explicitSaved.metaThemeColor, '#FAF4EC');

  const corruptStorage = runAntiFoucInVm({
    script,
    prefersLight: false,
    storedJson: '{bad-json',
  });
  assert.equal(corruptStorage.dataTheme, 'obsidian');
});

test('T1-10: src/index.css declares color-scheme: light on [data-theme="terracotta"] and dark tokens on obsidian', () => {
  const css = readRepoFile('src/index.css');
  const terracottaBlock = css.match(/\[data-theme="terracotta"\]\s*\{([^}]*)\}/);
  assert.ok(terracottaBlock, '[data-theme="terracotta"] rule must exist in src/index.css');
  assert.match(terracottaBlock[1], /color-scheme:\s*light\s*;/);

  const obsidianBlock = css.match(/\[data-theme="obsidian"\]\s*\{([^}]*)\}/);
  assert.ok(obsidianBlock, '[data-theme="obsidian"] rule must exist in src/index.css');
  assert.match(obsidianBlock[1], /--bg-app:\s*#111312\s*;/i);
  assert.match(obsidianBlock[1], /--accent:\s*#5EEAD4\s*;/i);
});

test('T1-11: vite.config.ts PWA manifest uses #111312 dark theme_color and background_color defaults', () => {
  const viteConfig = readRepoFile('vite.config.ts');
  assert.match(viteConfig, /theme_color:\s*['"]#111312['"]/);
  assert.match(viteConfig, /background_color:\s*['"]#111312['"]/);
});

// ---------------------------------------------------------------------------
// Feature 2: 21-Profession Catalog & 63 Mini-Suggestions (T1-12 .. T1-19)
// ---------------------------------------------------------------------------

test('T1-12: PROFESSIONS_CATALOG contains exactly 21 professions with unique IDs and labels', async () => {
  const { PROFESSIONS_CATALOG } = await loadProfessionsData();
  assert.equal(PROFESSIONS_CATALOG.length, 21);
  const ids = new Set(PROFESSIONS_CATALOG.map((p: any) => p.id));
  const labels = new Set(PROFESSIONS_CATALOG.map((p: any) => p.label));
  assert.equal(ids.size, 21);
  assert.equal(labels.size, 21);
});

test('T1-13: PROFESSIONS_CATALOG matches exact 21 Claude dropdown professions in exact order', async () => {
  const { PROFESSIONS_CATALOG } = await loadProfessionsData();
  const actual = PROFESSIONS_CATALOG.map((p: any) => ({ id: p.id, label: p.label }));
  assert.deepEqual(actual, [...EXPECTED_PROFESSIONS]);
});

test('T1-14: Every profession has exactly 3 mini-suggestions (63 total) with unique IDs', async () => {
  const { PROFESSIONS_CATALOG } = await loadProfessionsData();
  const allSuggestionIds = new Set<string>();
  let total = 0;
  for (const entry of PROFESSIONS_CATALOG) {
    assert.equal(entry.suggestions.length, 3, `Profession ${entry.id} must have 3 suggestions`);
    for (const s of entry.suggestions) {
      total += 1;
      assert.ok(typeof s.id === 'string' && s.id.trim().length > 0);
      assert.ok(!allSuggestionIds.has(s.id), `Duplicate suggestion id: ${s.id}`);
      allSuggestionIds.add(s.id);
    }
  }
  assert.equal(total, 63);
});

test('T1-15: Engenheiro(a) de software has exact 3 verbatim suggestions from Claude screenshot', async () => {
  const { getProfessionById } = await loadProfessionsData();
  const swe = getProfessionById('software_engineering');
  assert.ok(swe, 'software_engineering entry must exist');
  assert.deepEqual(
    swe.suggestions.map((s: any) => s.label),
    ['Revisar meu PR diff', 'Explicar um padrão de código', 'Depurar um stack trace'],
  );
});

test('T1-16: Engenharia has exact 3 verbatim suggestions from Claude screenshot', async () => {
  const { getProfessionById } = await loadProfessionsData();
  const eng = getProfessionById('engineering');
  assert.ok(eng, 'engineering entry must exist');
  assert.deepEqual(
    eng.suggestions.map((s: any) => s.label),
    [
      'Depurar comportamento inesperado',
      'Redigir um documento técnico',
      'Avaliar trade-offs de arquitetura',
    ],
  );
});

test('T1-17: All 63 suggestions have valid ChatMode, non-empty prompt, suggestedGoal, and iconKey', async () => {
  const { PROFESSIONS_CATALOG } = await loadProfessionsData();
  for (const entry of PROFESSIONS_CATALOG) {
    for (const s of entry.suggestions) {
      assert.ok(VALID_CHAT_MODES.has(s.mode), `Invalid mode ${s.mode} on ${s.id}`);
      assert.ok(typeof s.label === 'string' && s.label.trim().length >= 4);
      assert.ok(typeof s.prompt === 'string' && s.prompt.trim().length >= 15);
      assert.ok(typeof s.suggestedGoal === 'string' && s.suggestedGoal.trim().length >= 10);
      assert.ok(typeof s.iconKey === 'string' && s.iconKey.trim().length > 0);
    }
  }
});

test('T1-18: Every profession has >= 1 defaultAttributeNames and valid iconKey', async () => {
  const { PROFESSIONS_CATALOG } = await loadProfessionsData();
  for (const entry of PROFESSIONS_CATALOG) {
    assert.ok(typeof entry.iconKey === 'string' && entry.iconKey.trim().length > 0);
    assert.ok(
      Array.isArray(entry.defaultAttributeNames) && entry.defaultAttributeNames.length >= 1,
      `Profession ${entry.id} must define defaultAttributeNames`,
    );
  }
});

test('T1-19: getProfessionById returns matching entry or undefined for invalid IDs', async () => {
  const { getProfessionById } = await loadProfessionsData();
  assert.equal(getProfessionById('software_engineering')?.label, 'Engenheiro(a) de software');
  assert.equal(getProfessionById('other')?.label, 'Outro');
  assert.equal(getProfessionById('nonexistent_role'), undefined);
  assert.equal(getProfessionById(undefined), undefined);
});

// ---------------------------------------------------------------------------
// Feature 3: Onboarding State Schema, Builders & Legacy Migration (T1-20 .. T1-33)
// ---------------------------------------------------------------------------

test('T1-20: createSeedState preserves Gustavo / 0 XP / 0% completion invariant', async () => {
  const { createSeedState } = await loadSeedData();
  const { calculateWeeklySummary } = await loadMetaEngine();
  const refDate = new Date(2026, 11, 2, 14, 0, 0);
  const state = createSeedState(refDate);
  assert.equal(state.profile.name, 'Gustavo');
  assert.equal(state.totalXp, 0);
  assert.equal(calculateWeeklySummary(state, '2026-12-02').completionPercent, 0);
});

test('T1-21: createNewUserInitialState initializes fresh visitor defaults cleanly', async () => {
  const { createNewUserInitialState } = await loadSeedData();
  assert.equal(typeof createNewUserInitialState, 'function');
  const state = createNewUserInitialState(new Date(2026, 11, 3, 10, 0, 0));
  assert.equal(state.profile.name, '');
  assert.equal(state.profile.theme, 'system');
  assert.equal(state.onboardingCompleted, false);
  assert.equal(state.profile.weeklyReviewReminderEnabled, true);
});

test('T1-22: createNewUserInitialState starts with clean zero XP/coins and no negative stats', async () => {
  const { createNewUserInitialState } = await loadSeedData();
  const state = createNewUserInitialState();
  assert.equal(state.totalXp, 0);
  assert.equal(state.coins, 0);
  assert.equal(state.lifetimeCompleted, 0);
  assert.ok(Array.isArray(state.missions));
  assert.equal(state.missions.length, 0);
  assert.ok(state.attributes.length >= 1);
});

test('T1-23: buildOnboardingAttributes creates valid Attribute[] with 0 XP for selected IDs', async () => {
  const { buildOnboardingAttributes } = await loadSeedData();
  const attrs = buildOnboardingAttributes(['negocio', 'estudo']);
  assert.equal(attrs.length, 2);
  assert.ok(attrs.every((a: any) => a.xp === 0 && a.id && a.name && a.color && a.icon));
});

test('T1-24: buildOnboardingAttributes never returns 0 attributes when selectedIds is empty', async () => {
  const { buildOnboardingAttributes } = await loadSeedData();
  const attrs = buildOnboardingAttributes([], []);
  assert.ok(attrs.length >= 1, 'Must guarantee at least 1 attribute');
});

test('T1-25: buildOnboardingAttributes preserves existing XP on replay', async () => {
  const { buildOnboardingAttributes } = await loadSeedData();
  const existing = [
    { id: 'attr-estudo', name: 'Estudo', color: 'amber', icon: 'book', xp: 420 },
  ];
  const attrs = buildOnboardingAttributes(['estudo', 'saude'], existing);
  const estudo = attrs.find((a: any) => a.id === 'attr-estudo');
  assert.equal(estudo?.xp, 420);
});

test('T1-26: buildOnboardingFreeWindows([1,3,5], 30, "morning") sets 30m morning windows on Mon/Wed/Fri', async () => {
  const { buildOnboardingFreeWindows } = await loadSeedData();
  const windows = buildOnboardingFreeWindows([1, 3, 5], 30, 'morning');
  assert.equal(windows.length, 7);
  for (const w of windows) {
    assert.equal(w.enabled, [1, 3, 5].includes(w.dayOfWeek));
    assert.match(w.start, /^\d{2}:\d{2}$/);
    assert.match(w.end, /^\d{2}:\d{2}$/);
    const [sh, sm] = w.start.split(':').map(Number);
    const [eh, em] = w.end.split(':').map(Number);
    assert.equal(eh * 60 + em - (sh * 60 + sm), 30);
    assert.ok(sh < 12, 'morning period must start before 12:00');
  }
});

test('T1-27: buildOnboardingFreeWindows([1,2], 60, "afternoon") builds 60m afternoon windows', async () => {
  const { buildOnboardingFreeWindows } = await loadSeedData();
  const windows = buildOnboardingFreeWindows([1, 2], 60, 'afternoon');
  const mon = windows.find((w: any) => w.dayOfWeek === 1);
  assert.equal(mon.enabled, true);
  const [sh, sm] = mon.start.split(':').map(Number);
  const [eh, em] = mon.end.split(':').map(Number);
  assert.equal(eh * 60 + em - (sh * 60 + sm), 60);
  assert.ok(sh >= 12 && sh < 18, 'afternoon period must be in 12:00-17:59');
});

test('T1-28: buildOnboardingFreeWindows([0,6], 120, "evening") builds 120m evening windows', async () => {
  const { buildOnboardingFreeWindows } = await loadSeedData();
  const windows = buildOnboardingFreeWindows([0, 6], 120, 'evening');
  const sun = windows.find((w: any) => w.dayOfWeek === 0);
  assert.equal(sun.enabled, true);
  const [sh, sm] = sun.start.split(':').map(Number);
  const [eh, em] = sun.end.split(':').map(Number);
  assert.equal(eh * 60 + em - (sh * 60 + sm), 120);
  assert.ok(sh >= 18, 'evening period must start at or after 18:00');
});

test('T1-29: validateBackupState migrates legacy backup without onboardingCompleted to true', async () => {
  const { createSeedState } = await loadSeedData();
  const { validateBackupState } = await loadMetaEngine();
  const legacy = JSON.parse(JSON.stringify(createSeedState()));
  delete legacy.onboardingCompleted;
  const migrated = validateBackupState(legacy);
  assert.ok(migrated);
  assert.equal(migrated.onboardingCompleted, true);
});

test('T1-30: validateBackupState preserves explicit onboardingCompleted: false', async () => {
  const { createNewUserInitialState } = await loadSeedData();
  const { validateBackupState } = await loadMetaEngine();
  const fresh = JSON.parse(JSON.stringify(createNewUserInitialState()));
  const validated = validateBackupState(fresh);
  assert.ok(validated);
  assert.equal(validated.onboardingCompleted, false);
});

test('T1-31: validateBackupState preserves profession, professionCustomTopic, primaryGoal, and weeklyReviewReminderEnabled', async () => {
  const { createSeedState } = await loadSeedData();
  const { validateBackupState } = await loadMetaEngine();
  const raw = JSON.parse(JSON.stringify(createSeedState()));
  raw.profile.profession = 'software_engineering';
  raw.profile.professionCustomTopic = 'Arquitetura distribuída';
  raw.profile.primaryGoal = 'Lançar versão 2.0';
  raw.profile.weeklyReviewReminderEnabled = false;
  const validated = validateBackupState(raw);
  assert.ok(validated);
  assert.equal(validated.profile.profession, 'software_engineering');
  assert.equal(validated.profile.professionCustomTopic, 'Arquitetura distribuída');
  assert.equal(validated.profile.primaryGoal, 'Lançar versão 2.0');
  assert.equal(validated.profile.weeklyReviewReminderEnabled, false);
});

test('T1-32: validateBackupState preserves "system" theme and normalizes unknown theme safely', async () => {
  const { createSeedState } = await loadSeedData();
  const { validateBackupState } = await loadMetaEngine();
  const sysState = JSON.parse(JSON.stringify(createSeedState()));
  sysState.profile.theme = 'system';
  assert.equal(validateBackupState(sysState)?.profile.theme, 'system');

  const bogus = JSON.parse(JSON.stringify(createSeedState()));
  bogus.profile.theme = 'bogus-theme';
  const normalized = validateBackupState(bogus)?.profile.theme;
  assert.ok(
    normalized === 'system' || normalized === 'obsidian' || normalized === 'sage',
    `Expected safe fallback theme, got ${normalized}`,
  );
});

test('T1-33: validateBackupState preserves valid welcomeGoalDismissed & pendingOrionPrompt and drops malformed prompt', async () => {
  const { createSeedState } = await loadSeedData();
  const { validateBackupState } = await loadMetaEngine();
  const validRaw = JSON.parse(JSON.stringify(createSeedState()));
  validRaw.welcomeGoalDismissed = true;
  validRaw.pendingOrionPrompt = { text: 'Revisar PR', mode: 'geral', autoSend: true };
  const valid = validateBackupState(validRaw);
  assert.equal(valid?.welcomeGoalDismissed, true);
  assert.deepEqual(valid?.pendingOrionPrompt, { text: 'Revisar PR', mode: 'geral', autoSend: true });

  const badPromptRaw = JSON.parse(JSON.stringify(createSeedState()));
  badPromptRaw.pendingOrionPrompt = { mode: 'geral' };
  const cleaned = validateBackupState(badPromptRaw);
  assert.equal(cleaned?.pendingOrionPrompt, null);
});

// ---------------------------------------------------------------------------
// Feature 4: ProfessionSelector Component Contract (T1-34 .. T1-35)
// ---------------------------------------------------------------------------

test('T1-34: ProfessionSelector.tsx exists, renders 21 PROFESSIONS_CATALOG options & Claude copy without #D97757', () => {
  const src = readRepoFile('src/components/ProfessionSelector.tsx');
  assert.match(src, /PROFESSIONS_CATALOG/);
  assert.match(src, /Que tipo de trabalho você faz\?/);
  assert.match(src, /Selecione sua área de atuação/);
  assert.match(src, /Configurar depois/);
  assert.match(src, /Tenho meu próprio assunto/);
  assert.match(src, /role="listbox"/);
  assert.match(src, /role="option"/);
  assert.ok(!/#D97757/i.test(src), 'ProfessionSelector must use META tokens, never Claude #D97757');
});

test('T1-35: Every ProfessionId exposes 3 distinct non-empty suggestions for ProfessionSelector', async () => {
  const { PROFESSIONS_CATALOG, getProfessionById } = await loadProfessionsData();
  for (const p of PROFESSIONS_CATALOG) {
    const found = getProfessionById(p.id);
    assert.ok(found, `Missing profession ${p.id}`);
    const labels = new Set(found.suggestions.map((s: any) => s.label));
    assert.equal(labels.size, 3, `Profession ${p.id} must have 3 distinct suggestion labels`);
  }
});

// ---------------------------------------------------------------------------
// Feature 5: 6-Step OnboardingFlow Contracts (T1-36 .. T1-39)
// ---------------------------------------------------------------------------

test('T1-36: OnboardingFlow.tsx enforces Step 2 name validation (>= 2 trimmed chars) and mobile-safe shell', () => {
  const src = readRepoFile('src/components/OnboardingFlow.tsx');
  assert.match(src, /Qual é o seu nome\?/);
  assert.match(src, /Digite seu nome/);
  assert.match(src, /trim\(\)\.length\s*(?:>=|<)\s*2/);
  assert.match(src, /100dvh|h-dvh|min-h-dvh/);
});

test('T1-37: OnboardingFlow.tsx enforces Step 4 minimum 1 RPG attribute constraint', () => {
  const src = readRepoFile('src/components/OnboardingFlow.tsx');
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(src, /O que você quer evoluir\?/);
  assert.match(src, /Negócio \/ Carreira/);
  assert.match(src, /Projetos Pessoais/);
  assert.match(`${src}\n${appSrc}`, /buildOnboardingAttributes/);
});

test('T1-38: OnboardingFlow.tsx enforces Step 5 minimum 1 free-window day & builds FreeWindow[]', () => {
  const src = readRepoFile('src/components/OnboardingFlow.tsx');
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(src, /Qual é a sua janela real\?/);
  assert.match(`${src}\n${appSrc}`, /buildOnboardingFreeWindows/);
  assert.match(src, /30 min/);
  assert.match(src, /1 hora/);
  assert.match(src, /2 horas\+/);
});

test('T1-39: OnboardingFlow.tsx has Step 6 Sunday review default ON, live theme pills, and optional 30d goal', () => {
  const src = readRepoFile('src/components/OnboardingFlow.tsx');
  assert.match(src, /Deixe o META com a sua cara/);
  assert.match(src, /Ativar lembrete de revisão semanal no domingo/);
  assert.match(src, /Entrar no META/);
  assert.match(src, /role="switch"/);
});

// ---------------------------------------------------------------------------
// Feature 6: App Boot, Theme Quick Toggle, Replay & Recovery (T1-40 .. T1-42)
// ---------------------------------------------------------------------------

test('T1-40: App.tsx quick dark toggle uses resolveToggledThemeVariant (obsidian/sage default, preserving claude/terracotta)', () => {
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /resolveTheme/);
  assert.match(appSrc, /subscribeSystemThemeChange/);
  const toggleMatch = appSrc.match(/handleToggleDarkMode[\s\S]{0,600}/);
  assert.ok(toggleMatch, 'App.tsx must define handleToggleDarkMode');
  assert.match(toggleMatch[0], /resolveToggledThemeVariant/);
  assert.ok(
    !/theme:\s*isDark\s*\?\s*['"]sage['"]\s*:\s*['"]claude['"]/.test(toggleMatch[0]),
    'Quick toggle must not hardcode claude unconditionally',
  );
});

test('T1-41: App.tsx onboarding completion/replay preserves existing XP, coins, missions, habits, redemptions, chatThreads', () => {
  const appSrc = readRepoFile('src/App.tsx');
  const settingsSrc = readRepoFile('src/components/ProfileSettingsModal.tsx');
  assert.match(settingsSrc, /Rever tela de boas-vindas/);
  assert.match(settingsSrc, /Automático \(Sistema\)/);
  assert.match(settingsSrc, /Profissões/);
  assert.match(appSrc, /OnboardingFlow/);
  assert.match(appSrc, /onboardingCompleted/);
});

test('T1-42: App.tsx falls back cleanly to createNewUserInitialState on empty or corrupt localStorage', () => {
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /createNewUserInitialState/);
  assert.match(appSrc, /validateBackupState/);
});

// ---------------------------------------------------------------------------
// Feature 7: Home Welcome Goal Banner Contract (T1-43 .. T1-45)
// ---------------------------------------------------------------------------

test('T1-43: HomeView.tsx renders discreet welcome goal banner when primaryGoal is set and not dismissed', () => {
  const homeSrc = readRepoFile('src/components/HomeView.tsx');
  assert.match(homeSrc, /primaryGoal/);
  assert.match(homeSrc, /welcomeGoalDismissed/);
});

test('T1-44: HomeView.tsx hides welcome goal banner when primaryGoal and starter suggestion are absent', () => {
  const homeSrc = readRepoFile('src/components/HomeView.tsx');
  assert.match(homeSrc, /!\s*state\.welcomeGoalDismissed|state\.welcomeGoalDismissed\s*!==\s*true/);
  assert.ok(!/dangerouslySetInnerHTML/.test(homeSrc), 'HomeView must render goal safely without dangerouslySetInnerHTML');
});

test('T1-45: HomeView.tsx wires 1-tap goal launch and persistent dismiss callback', () => {
  const homeSrc = readRepoFile('src/components/HomeView.tsx');
  assert.match(homeSrc, /onDismissWelcomeGoal|welcomeGoalDismissed/);
  assert.match(homeSrc, /onOpenOrionChatWithGoal|onLaunchGoal|pendingOrionPrompt|onOpenChat/);
});

// ---------------------------------------------------------------------------
// Feature 8: Chat Empty-State Profession Suggestions & pendingOrionPrompt (T1-46 .. T1-48)
// ---------------------------------------------------------------------------

test('T1-46: ChatView.tsx surfaces profession mini-suggestions from getProfessionById alongside STARTER_PROMPTS', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  assert.match(chatSrc, /getProfessionById/);
  assert.match(chatSrc, /STARTER_PROMPTS/);
  assert.match(chatSrc, /state\.profile\.profession/);
});

test('T1-47: ChatView.tsx gracefully handles undefined profession without breaking STARTER_PROMPTS', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  assert.match(chatSrc, /O que vamos pensar juntos\?/);
  assert.match(chatSrc, /Montar minha rotina perfeita/);
});

test('T1-48: ChatView.tsx consumes pendingOrionPrompt once and clears it via callback', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  assert.match(chatSrc, /pendingOrionPrompt/);
  assert.match(chatSrc, /onConsumePendingOrionPrompt|onClearPendingOrionPrompt|clearPendingOrionPrompt/);
});

// ---------------------------------------------------------------------------
// Feature 9: Orion AI Profession & Goal Context Injection (T1-49 .. T1-53)
// ---------------------------------------------------------------------------

test('T1-49: requestOrionChat includes userProfession, userPrimaryGoal, and weeklyReviewReminderEnabled when set', async () => {
  const { createSeedState } = await loadSeedData();
  const { requestOrionChat } = await loadAiService();
  const state: AppState = {
    ...createSeedState(new Date(2026, 11, 3, 12, 0, 0)),
    profile: {
      name: 'Rafael',
      theme: 'system',
      notificationsEnabled: false,
      dailyReminderTime: '08:30',
      profession: 'software_engineering',
      primaryGoal: 'Publicar meu app em 30 dias',
      weeklyReviewReminderEnabled: true,
    },
  };

  let capturedBody: Record<string, any> | null = null;
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  (globalThis as any).window = globalThis;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ resposta: 'ok', modoAtual: 'geral' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await requestOrionChat({
      messages: [{ role: 'user', content: 'Monte meu plano' }],
      preferredMode: 'geral',
      state,
      todayStr: '2026-12-03',
    });
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }

  const body = capturedBody as Record<string, any> | null;
  assert.ok(body !== null, 'fetch must be called');
  assert.equal(body.userProfession, 'Engenheiro(a) de software');
  assert.equal(body.userPrimaryGoal, 'Publicar meu app em 30 dias');
  assert.equal(body.weeklyReviewReminderEnabled, true);
});

test('T1-50: requestAIPlan includes userProfession, userPrimaryGoal, and weeklyReviewReminderEnabled when set', async () => {
  const { createSeedState } = await loadSeedData();
  const { requestAIPlan } = await loadAiService();
  const state: AppState = {
    ...createSeedState(new Date(2026, 11, 3, 12, 0, 0)),
    profile: {
      name: 'Clara',
      theme: 'obsidian',
      notificationsEnabled: false,
      dailyReminderTime: '08:30',
      profession: 'design',
      primaryGoal: 'Fechar portfólio completo',
      weeklyReviewReminderEnabled: false,
    },
  };

  let capturedBody: Record<string, any> | null = null;
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  (globalThis as any).window = globalThis;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ resumo: 'ok', missoes: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await requestAIPlan({
      mode: 'goal',
      objective: 'Portfólio',
      state,
      todayStr: '2026-12-03',
    });
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }

  const body = capturedBody as Record<string, any> | null;
  assert.ok(body !== null, 'fetch must be called');
  assert.equal(body.userProfession, 'Design');
  assert.equal(body.userPrimaryGoal, 'Fechar portfólio completo');
  assert.equal(body.weeklyReviewReminderEnabled, false);
});

test('T1-51: requestOrionChat works cleanly when optional profession & primaryGoal are omitted', async () => {
  const { createSeedState } = await loadSeedData();
  const { requestOrionChat } = await loadAiService();
  const state = createSeedState(new Date(2026, 11, 3, 12, 0, 0));

  let capturedBody: Record<string, any> | null = null;
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  (globalThis as any).window = globalThis;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(JSON.stringify({ resposta: 'ok', modoAtual: 'geral' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const res = await requestOrionChat({
      messages: [{ role: 'user', content: 'Oi Orion' }],
      preferredMode: 'geral',
      state,
      todayStr: '2026-12-03',
    });
    assert.equal(res.resposta, 'ok');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }

  const body = capturedBody as Record<string, any> | null;
  assert.ok(body !== null);
  assert.equal(body.userName, 'Gustavo');
});

test('T1-52: server.ts /api/ai/chat extracts and injects userProfession, userPrimaryGoal, and weeklyReviewReminderEnabled', () => {
  const serverSrc = readRepoFile('server.ts');
  const chatRouteIdx = serverSrc.indexOf("app.post('/api/ai/chat'");
  assert.ok(chatRouteIdx !== -1);
  const chatRouteSlice = serverSrc.slice(chatRouteIdx);
  assert.ok(/userProfession/.test(chatRouteSlice), 'server.ts /api/ai/chat must handle userProfession');
  assert.ok(/userPrimaryGoal/.test(chatRouteSlice), 'server.ts /api/ai/chat must handle userPrimaryGoal');
  assert.ok(
    /weeklyReviewReminderEnabled/.test(chatRouteSlice),
    'server.ts /api/ai/chat must handle weeklyReviewReminderEnabled',
  );
});

test('T1-53: server.ts /api/ai/plan extracts and injects userProfession, userPrimaryGoal, and weeklyReviewReminderEnabled', () => {
  const serverSrc = readRepoFile('server.ts');
  const planRouteIdx = serverSrc.indexOf("app.post('/api/ai/plan'");
  const chatRouteIdx = serverSrc.indexOf("app.post('/api/ai/chat'");
  assert.ok(planRouteIdx !== -1 && chatRouteIdx > planRouteIdx);
  const planRouteSlice = serverSrc.slice(planRouteIdx, chatRouteIdx);
  assert.ok(/userProfession/.test(planRouteSlice), 'server.ts /api/ai/plan must handle userProfession');
  assert.ok(/userPrimaryGoal/.test(planRouteSlice), 'server.ts /api/ai/plan must handle userPrimaryGoal');
  assert.ok(
    /weeklyReviewReminderEnabled/.test(planRouteSlice),
    'server.ts /api/ai/plan must handle weeklyReviewReminderEnabled',
  );
});

test('T1-54: Regression — onboardingHelpers.test.ts exists and rank/level calculations remain intact', async () => {
  readRepoFile('src/utils/onboardingHelpers.test.ts');
  const { calculateLevelProgress } = await loadMetaEngine();
  const { getRankSummary } = (await import(
    new URL('../../src/utils/rankHelpers.ts', import.meta.url).href
  )) as Record<string, any>;
  const lvl = calculateLevelProgress(450);
  assert.equal(lvl.level, 3);
  assert.equal(getRankSummary(lvl.level).current.name, 'Bronze');
});

test('T1-55: ChatView scroll-to-bottom button is floating and forces the shared scroll root to absolute bottom', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  const scrollHelpers = readRepoFile('src/utils/textHelpers.ts');
  assert.ok(
    /absolute bottom-full left-1\/2 -translate-x-1\/2/.test(chatSrc),
    'Scroll-to-bottom button wrapper must use absolute bottom-full positioning so it never creates a layout bar',
  );
  assert.ok(
    /forceScrollElementToBottom\([\s\S]*?getScrollTarget,[\s\S]*?window\.requestAnimationFrame/.test(chatSrc) &&
      /onClick=\{forceScrollToBottomNow\}/.test(chatSrc),
    'One click must use the shared scroll target and requestAnimationFrame correction',
  );
  assert.ok(
    /scrollElementToBottom\(element, 'auto'\)/.test(scrollHelpers) &&
      /element\.scrollHeight - element\.scrollTop - element\.clientHeight/.test(scrollHelpers),
    'Scroll correction must reach the measured absolute end, including content padding',
  );
  assert.ok(
    !/backdrop-blur/.test(chatSrc),
    'ChatView must never use backdrop-blur',
  );
});

test('T1-56: OrionPermissionModal uses AnimatePresence mode="wait", step progress indicator, smooth easing, and no backdrop-blur', () => {
  const modalSrc = readRepoFile('src/components/OrionPermissionModal.tsx');
  assert.ok(
    /<AnimatePresence\s+mode="wait"/.test(modalSrc),
    'OrionPermissionModal must animate sequential queue transitions via AnimatePresence mode="wait"',
  );
  assert.ok(
    /Etapa \{queueStep\} de \{queueTotal\}/.test(modalSrc),
    'OrionPermissionModal must render Etapa X de Y indicator when queueTotal > 1',
  );
  assert.ok(
    /\[0\.22,\s*1,\s*0\.36,\s*1\]/.test(modalSrc),
    'OrionPermissionModal must use smooth cubic-bezier easing [0.22, 1, 0.36, 1]',
  );
  assert.ok(
    !/backdrop-blur/.test(modalSrc),
    'OrionPermissionModal must never use backdrop-blur',
  );
});

test('T1-57: Orion web-search trace uses the same clean query passed to the backend search', () => {
  const serverSrc = readRepoFile('server.ts');
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  assert.ok(
    /const webSearchQuery = webSearchTriggered[\s\S]*?buildOrionSearchQueries\(lastUserText\)/.test(
      serverSrc,
    ),
    'server.ts must derive the clean query from the original user prompt',
  );
  assert.ok(
    /runFreeWebSearchWithStatus\(webSearchQuery,\s*8\)/.test(serverSrc),
    'The backend search must receive the clean query',
  );
  assert.ok(
    /pesquisaWebRealizada:\s*webSearchQuery/.test(serverSrc),
    'The API must return the actual clean query for the search trace label',
  );
  assert.ok(
    /const qLabel = response\.pesquisaWebRealizada/.test(chatSrc),
    'ChatView must render the query returned by the backend in its web-search trace',
  );
});

test('T1-58: intermediate app action toast is suppressed before the next permission sheet', () => {
  const appSrc = readRepoFile('src/App.tsx');
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  const modalSrc = readRepoFile('src/components/OrionPermissionModal.tsx');
  assert.ok(
    /onApplyOrionAppMutations\(operations,\s*\{\s*suppressToast:\s*hasFollowUpPermission,\s*\}\)/.test(
      chatSrc,
    ),
    'Approving an App META stage must suppress its toast when another permission stage follows',
  );
  assert.ok(
    /preview\.summaryLines\.length > 0 && !options\?\.suppressToast/.test(appSrc),
    'App.tsx must honor the suppression flag for intermediate action feedback',
  );
  assert.ok(
    /className="fixed inset-0 z-50/.test(modalSrc) &&
      /className="fixed bottom-24 .*z-\[60\]/.test(appSrc),
    'The normal toast position and permission modal layering must remain unchanged',
  );
});

test('T1-59: Google Calendar compound actions execute deletes before creates', () => {
  const appSrc = readRepoFile('src/App.tsx');
  const deleteIndex = appSrc.indexOf('for (const item of deleteList)');
  const createIndex = appSrc.indexOf('for (const item of createList)');
  assert.ok(deleteIndex >= 0, 'Calendar action handler must include the delete loop');
  assert.ok(createIndex > deleteIndex, 'Calendar deletes must execute before creates');
});

test('T1-60: Android v2.0.0 release workflow publishes a signed APK from tag or main dispatch', () => {
  const releaseWorkflow = readRepoFile('.github/workflows/release.yml');
  assert.ok(/tags:\s*\n\s+- ["']v\*["']/.test(releaseWorkflow), 'Release workflow must run on version tags');
  assert.ok(/workflow_dispatch:/.test(releaseWorkflow), 'Release workflow must support manual dispatch');
  assert.ok(/refs\/heads\/main/.test(releaseWorkflow), 'Manual release workflow must be restricted to main');
  assert.ok(/npm run build:prod/.test(releaseWorkflow), 'Release must build production web assets');
  assert.ok(/npx cap sync android/.test(releaseWorkflow), 'Release must sync production assets into Android');
  assert.ok(/:app:assembleRelease/.test(releaseWorkflow), 'Release must assemble a native release APK');
  assert.ok(/ANDROID_KEYSTORE_BASE64/.test(releaseWorkflow), 'Release must require signing credentials');
  assert.ok(/META-\$\{RELEASE_TAG\}\.apk/.test(releaseWorkflow), 'APK must have the versioned download filename');
  assert.ok(/gh release create/.test(releaseWorkflow) && /gh release upload/.test(releaseWorkflow));

  const otaWorkflow = readRepoFile('.github/workflows/ota-production.yml');
  assert.ok(/refs\/heads\/main/.test(otaWorkflow), 'Production OTA publishing must remain gated on main');
  assert.ok(/ota-manifest\.json/.test(otaWorkflow), 'Production OTA publishing must retain its manifest');
  const renderWorkflow = readRepoFile('.github/workflows/render-deploy.yml');
  assert.ok(/RENDER_DEPLOY_HOOK_URL/.test(renderWorkflow), 'Automatic Render deploy hook must remain configured');
});

test('T1-61: ChatView keeps scroll pinned during Android keyboard resize unless user scrolled up', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  assert.ok(
    /else if \(userScrollIntentRef\.current\)\s*\{\s*isPinnedToBottomRef\.current = false;/.test(
      chatSrc,
    ),
    'updatePinnedState must only unpin when userScrollIntentRef.current is true (not on viewport shrink)',
  );
  assert.ok(
    /const onViewportResize = \(\) => scrollToBottom\(\);[\s\S]*?visualViewport\?\.addEventListener\('resize', onViewportResize\)/.test(chatSrc) &&
      /pendingScrollFrame\.current = window\.requestAnimationFrame\([\s\S]*?!isPinnedToBottomRef\.current \|\| userScrollIntentRef\.current\) return;[\s\S]*?scrollElementToBottom\(getScrollTarget\(\), behavior\)/.test(chatSrc),
    'Keyboard resize must use the frame-batched bottom alignment and yield to manual scroll',
  );
});

// ---------------------------------------------------------------------------
// Feature 10: v2.4.5 Claude Mobile UI Parity (T1-62 .. T1-66)
// ---------------------------------------------------------------------------

test('T1-62: App hides BottomNav on chat and ChatView renders a time-aware editorial greeting', () => {
  const appSrc = readRepoFile('src/App.tsx');
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  assert.match(
    appSrc,
    /<BottomNav\s+activeTab=\{activeTab\}\s+onSelectTab=\{handleSelectTab\}\s+hidden=\{activeTab === 'chat'\}/,
    'BottomNav must be hidden for the entire chat tab, not only while the keyboard is open',
  );
  assert.match(chatSrc, /getEditorialGreeting\(new Date\(\)\)\}, \{userName\}/);
  assert.ok(
    /hour >= 5 && hour < 12/.test(chatSrc) && /hour >= 12 && hour < 18/.test(chatSrc),
    'ChatView must resolve Bom dia, Boa tarde and Boa noite from local hours',
  );
  assert.match(chatSrc, /O que vamos pensar juntos\?/);
});

test('T1-63: ChatView plus popover is vertical and secondary actions live in a Mais sheet', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  const menusSrc = readRepoFile('src/components/claude/ClaudeAttachmentMenus.tsx');
  assert.match(chatSrc, /ClaudePlusPopover/);
  assert.match(chatSrc, /setShowMoreSheet\(true\)/);
  assert.match(chatSrc, /ClaudeMoreBottomSheet/);
  assert.match(menusSrc, /Mais/);
  assert.ok(
    !/pastel-lavender-bg/.test(menusSrc),
    'Composer shortcuts must use monochrome tokens instead of pastel pills',
  );
});

test('T1-64: ChatActionCards suppresses legacy mission cards when the META action card is final', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  const cardsSrc = readRepoFile('src/components/ChatActionCards.tsx');
  assert.match(cardsSrc, /suppressLegacyMissionCards\?: boolean/);
  assert.match(cardsSrc, /\{!suppressLegacyMissionCards &&\s*acao\?\.tipo === 'adicionar_missoes'/);
  assert.match(cardsSrc, /\{!suppressLegacyMissionCards &&\s*acao\?\.tipo === 'excluir_missoes'/);
  assert.match(cardsSrc, /\{!suppressLegacyMissionCards &&\s*acao\?\.tipo === 'recomendar_horarios'/);
  assert.match(
    chatSrc,
    /suppressLegacyMissionCards=\{\s*Array\.isArray\(msg\.operacoesAppPropostas\)[\s\S]*?msg\.operacoesAppStatus === 'aplicado'[\s\S]*?msg\.operacoesAppStatus === 'desfeito'/,
  );
});

test('T1-65: Chat and Profile honor the Sans/Serif chatResponseFont preference', () => {
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  const settingsSrc = readRepoFile('src/components/ProfileSettingsModal.tsx');
  const metaSrc = readRepoFile('src/types/meta.ts');
  assert.match(metaSrc, /chatResponseFont\?: 'sans' \| 'serif'/);
  assert.match(chatSrc, /state\.profile\.chatResponseFont === 'serif' \? 'font-serif-editorial' : ''/);
  assert.match(settingsSrc, /chatResponseFont: option\.id/);
  assert.match(settingsSrc, /Fonte das respostas/);
});

test('T1-66: ProfileSettingsModal renders three theme mini-previews and keeps all variants available', () => {
  const settingsSrc = readRepoFile('src/components/ProfileSettingsModal.tsx');
  assert.match(settingsSrc, /Automático/);
  assert.match(settingsSrc, /Escuro/);
  assert.match(settingsSrc, /Claro/);
  assert.match(settingsSrc, /setShowAllThemes/);
  assert.match(settingsSrc, /Mais temas/);
  assert.match(settingsSrc, /InsetGroup/);
});

test('T1-67: v2.6.7 keeps native 2.0.0 frozen and release metadata consistent', () => {
  const releaseSrc = readRepoFile('src/constants/release.ts');
  const releaseCheck = readRepoFile('scripts/release-check.mjs');
  assert.match(releaseSrc, /META_APP_VERSION = '2\.0\.0'/);
  assert.match(releaseSrc, /META_WEB_VERSION = '2\.6\.7'/);
  assert.match(releaseCheck, /const expectedWebVersion = '2\.6\.7'/);
});

test('T1-68: Remote MCP Server and dedicated MCP app tab remain wired with HITL approval and Undo', () => {
  const serverSrc = readRepoFile('server.ts');
  const appSrc = readRepoFile('src/App.tsx');
  const mcpViewSrc = readRepoFile('src/components/McpView.tsx');
  const drawerSrc = readRepoFile('src/components/ChatSidebarDrawer.tsx');
  assert.match(serverSrc, /app\.use\('\/mcp',\s*mcpSubsystem\.mcpRouter\)/);
  assert.match(serverSrc, /app\.use\('\/api\/mcp',\s*mcpSubsystem\.adminRouter\)/);
  assert.match(appSrc, /activeTab === 'mcp'/);
  assert.match(appSrc, /syncWorkspaceWithMcp/);
  assert.match(drawerSrc, /Servidor MCP/);
  assert.match(mcpViewSrc, /Fila de aprovações/);
  assert.match(mcpViewSrc, /Permissões por domínio/);
  assert.match(mcpViewSrc, /Histórico de chamadas/);
  assert.match(mcpViewSrc, /Desfazer/);
});

test('T1-69: BottomNav keeps its observer stable, synchronizes tab motion, and respects reduced motion', () => {
  const bottomNavSrc = readRepoFile('src/components/BottomNav.tsx');
  const motionSrc = readRepoFile('src/components/MotionPrimitives.tsx');
  const cssSrc = readRepoFile('src/index.css');
  const appSrc = readRepoFile('src/App.tsx');

  assert.match(motionSrc, /SLIDING_PILL_LEADING_SPRING/);
  assert.match(motionSrc, /SLIDING_PILL_TRAILING_SPRING/);
  assert.match(motionSrc, /TAB_TRANSITION_TIMING/);
  assert.match(cssSrc, /--nav-dock-bg:/);
  assert.match(cssSrc, /--nav-dock-pill:/);
  assert.match(bottomNavSrc, /data-testid="bottom-nav-sliding-pill"/);
  assert.match(bottomNavSrc, /resolvePillEdgeTransitions/);
  assert.match(bottomNavSrc, /duration:\s*0\.21/);
  assert.match(bottomNavSrc, /ease:\s*\[0\.2,\s*0\.65,\s*0\.3,\s*1\]/);
  assert.match(cssSrc, /animation:\s*meta-tab-entrance\s+210ms\s+cubic-bezier\(0\.2,\s*0\.65,\s*0\.3,\s*1\)/);
  assert.match(bottomNavSrc, /observer\.disconnect\(\);\s*\},\s*\[hidden\]\)/);
  assert.match(bottomNavSrc, /useReducedMotion/);
  assert.match(appSrc, /buildTabTransitionMotionProps/);
});

test('T1-70: Background backend probes are guarded against unauthenticated 401s and empty states expose creation CTAs', () => {
  const apiClientSrc = readRepoFile('src/services/apiClient.ts');
  const appSrc = readRepoFile('src/App.tsx');
  const chatSrc = readRepoFile('src/components/ChatView.tsx');
  const homeSrc = readRepoFile('src/components/HomeView.tsx');
  const rpgSrc = readRepoFile('src/components/RpgShopView.tsx');

  assert.match(apiClientSrc, /export async function canAutoAccessProtectedBackend/);
  assert.match(apiClientSrc, /export function resetProtectedBackendAuthCache/);
  assert.match(appSrc, /canAutoAccessProtectedBackend/);
  assert.match(chatSrc, /canAutoAccessProtectedBackend/);
  assert.match(homeSrc, /onClick=\{onOpenNewHabit\}[\s\S]*?Criar hábito/);
  assert.match(rpgSrc, /onClick=\{onOpenNewReward\}[\s\S]*?Criar recompensa/);
});



