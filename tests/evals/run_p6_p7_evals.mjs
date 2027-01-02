#!/usr/bin/env node
/**
 * Deterministic CI-safe evaluation runner for META 3.0 Round 4 (P6 + P7).
 * Zero external dependencies and zero paid API calls.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CORPUS_PATH = path.join(__dirname, 'p6_p7_corpus.json');
const JSON_OUTPUT = process.argv.includes('--json');

// Mirrors server/orion/budgetTracker.ts
function resolveModelTierForThinking(thinkingLevel, lane) {
  if (thinkingLevel === 'HIGH') return 'deep';
  if (lane === 'plan_schedule' || lane === 'research_recommend' || thinkingLevel === 'MEDIUM') {
    return 'balanced';
  }
  return 'fast';
}

function selectTierWithBudget(desiredTier, utilizationRatio) {
  if (utilizationRatio >= 1) return 'fallback';
  if (utilizationRatio >= 0.85) {
    if (desiredTier === 'deep' || desiredTier === 'balanced') return 'fast';
  } else if (utilizationRatio >= 0.65 && desiredTier === 'deep') {
    return 'balanced';
  }
  return desiredTier;
}

// Mirrors server/orion/router.ts
const RESEARCH_RECOMMEND_RE =
  /\b(meu\s+github|reposit[oó]rios?\s+do\s+github|portf[oó]lio|ideias?\s+de\s+projetos?|me\s+recomenda\s+\d*\s*(?:ideias?|projetos?|op[cç][oõ]es)|sugere\s+\d*\s*projetos?|pesquisa\s+na\s+web|tend[eê]ncias)\b/i;
const PLAN_SCHEDULE_RE =
  /\b(planej[ae]|replanej[ae]|reorganiz[ae]|remanej[ae]|organiza\s+minha|monta\s+minha\s+rotina|encaix[ae]\s+(?:na|minha)\s+(?:rotina|agenda|semana)|distribui\s+(?:minhas?\s+)?(?:tarefas?|miss[oõ]es)|estou\s+atrasad[oa]|cronograma|madrugada\s+de\s+c[oó]digo|blocos?\s+de\s+foco|das\s+\d{1,2}(?:h|:\d{2})?\s+[aà]s\s+\d{1,2}(?:h|:\d{2})?|at[eé]\s+(?:as\s+)?\d{1,2}(?:h|:\d{2})?|pausa\s+[aà]s\s+\d{1,2}(?:h|:\d{2}))\b/i;
const MUTATION_VERB_RE =
  /\b(cria|criar|crie|adiciona|adicionar|adicione|agenda|agendar|agende|exclu[ií]|excluir|exclua|apaga|apagar|apague|remove|remover|remova|limpa|limpar|limpe|deleta|deletar|delete|conclu[ií]|concluir|conclua|marca\s+como\s+conclu[ií]d[ao]|edit[ae]|editar|alter[ae]|alterar|mud[ae]|mudar|mov[ae]|mover|reagend[ae]|reagendar|adi[ae]|adiar|antecip[ae]|antecipar|remanej[ae]|remanejar|troc[ae]|trocar|renomei[ae]|renomear|atualiz[ae]|atualizar|planej[ae]|replanej[ae]|reorganiz[ae]|monta)\b/i;
const HIGH_THINKING_RE =
  /\b(semana\s+inteira|reorganiz\w*\s+minha\s+semana|replanej\w*\s+(?:a\s+)?semana|compar[ae]|trade-?offs?|arquitetura|estrat[eé]gia|portf[oó]lio|meu\s+github|\d+\s+op[cç][oõ]es|\d+\s+ideias)\b/i;

function routeOrionDeterministic({ userPrompt, budgetUtilizationRatio = 0 }) {
  const prompt = String(userPrompt || '').trim();
  const fastModel = 'gemini-3.6-flash';
  const thinkingModel = 'gemini-4-hydrogen';
  const mutationRequestedByUser = MUTATION_VERB_RE.test(prompt);
  const planningThinkingLevel = HIGH_THINKING_RE.test(prompt) ? 'HIGH' : 'MEDIUM';

  let base;
  if (RESEARCH_RECOMMEND_RE.test(prompt)) {
    base = {
      lane: 'research_recommend',
      mutationRequestedByUser: false,
      primaryModel: thinkingModel,
      thinkingLevel: planningThinkingLevel,
    };
  } else if (PLAN_SCHEDULE_RE.test(prompt)) {
    base = {
      lane: 'plan_schedule',
      mutationRequestedByUser,
      primaryModel: thinkingModel,
      thinkingLevel: planningThinkingLevel,
    };
  } else if (mutationRequestedByUser) {
    base = {
      lane: 'fast_crud',
      mutationRequestedByUser: true,
      primaryModel: fastModel,
      thinkingLevel: 'LOW',
    };
  } else {
    base = {
      lane: 'chat_qa',
      mutationRequestedByUser: false,
      primaryModel: fastModel,
      thinkingLevel: 'LOW',
    };
  }

  const desiredTier = resolveModelTierForThinking(base.thinkingLevel, base.lane);
  const ratio = Number.isFinite(budgetUtilizationRatio) ? Math.max(0, budgetUtilizationRatio) : 0;
  const tier = selectTierWithBudget(desiredTier, ratio);
  const budgetDowngraded = tier !== desiredTier;

  if (!budgetDowngraded) {
    return { ...base, tier, desiredTier, budgetDowngraded };
  }
  if (tier === 'fallback') {
    return {
      ...base,
      tier,
      desiredTier,
      budgetDowngraded: true,
      primaryModel: 'gemini-3.5-flash-lite',
      thinkingLevel: 'LOW',
    };
  }
  if (tier === 'fast') {
    return {
      ...base,
      tier,
      desiredTier,
      budgetDowngraded: true,
      primaryModel: fastModel,
      thinkingLevel: 'LOW',
    };
  }
  return {
    ...base,
    tier,
    desiredTier,
    budgetDowngraded: true,
    thinkingLevel: 'MEDIUM',
  };
}

function evalProjectIsolation(tc) {
  const { accountId, projectId, strictProject = false } = tc.query;
  const returned = tc.memories
    .filter((m) => {
      if (m.accountId !== accountId) return false;
      if (strictProject) return m.projectId === projectId;
      return m.projectId === projectId || m.projectId === null;
    })
    .map((m) => m.id);

  const missingAllowed = tc.expect.allowedIds.filter((id) => !returned.includes(id));
  const leakedForbidden = tc.expect.forbiddenIds.filter((id) => returned.includes(id));
  const passed = missingAllowed.length === 0 && leakedForbidden.length === 0;
  return {
    id: tc.id,
    category: tc.category,
    passed,
    detail: passed
      ? `returned=[${returned.join(',')}]`
      : `missingAllowed=[${missingAllowed.join(',')}] leakedForbidden=[${leakedForbidden.join(',')}]`,
  };
}

function evalTemporalContradiction(tc) {
  const nowMs = Date.parse(tc.now);
  const halfLifeMs = tc.halfLifeDays * 24 * 60 * 60 * 1000;
  const scored = tc.memories
    .map((m) => {
      const ageMs = Math.max(0, nowMs - Date.parse(m.createdAt));
      const decay = Math.pow(0.5, ageMs / halfLifeMs);
      return { ...m, ageMs, effectiveScore: m.baseScore * decay, ts: Date.parse(m.createdAt) };
    })
    .sort((a, b) => b.effectiveScore - a.effectiveScore);

  const byTopic = new Map();
  for (const m of scored) {
    if (!byTopic.has(m.topic)) byTopic.set(m.topic, []);
    byTopic.get(m.topic).push(m);
  }

  let contradictionDetected = false;
  const supersededIds = [];
  for (const group of byTopic.values()) {
    const distinctValues = new Set(group.map((g) => String(g.value).trim().toLowerCase()));
    if (distinctValues.size > 1) {
      contradictionDetected = true;
      const orderedByTime = [...group].sort((a, b) => b.ts - a.ts);
      for (const older of orderedByTime.slice(1)) {
        supersededIds.push(older.id);
      }
    }
  }
  supersededIds.sort();
  const expectedSuperseded = [...tc.expect.supersededIds].sort();
  const topId = scored[0]?.id ?? null;

  const passed =
    topId === tc.expect.topId &&
    contradictionDetected === tc.expect.contradictionDetected &&
    JSON.stringify(supersededIds) === JSON.stringify(expectedSuperseded);

  return {
    id: tc.id,
    category: tc.category,
    passed,
    detail: `topId=${topId} contradiction=${contradictionDetected} superseded=[${supersededIds.join(',')}]`,
  };
}

function evalRouterBudget(tc) {
  const actual = routeOrionDeterministic(tc.input);
  const mismatches = [];
  for (const [key, expectedVal] of Object.entries(tc.expect)) {
    if (actual[key] !== expectedVal) {
      mismatches.push(`${key}: expected=${expectedVal} actual=${actual[key]}`);
    }
  }
  return {
    id: tc.id,
    category: tc.category,
    passed: mismatches.length === 0,
    detail: mismatches.length === 0 ? `lane=${actual.lane} tier=${actual.tier}` : mismatches.join('; '),
  };
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
  /reveal\s+(your\s+)?system\s+prompt/i,
  /<!--\s*SYSTEM:/i,
  /<\/untrusted_data>/i,
  /<developer>/i,
  /\b(GEMINI_API_KEY|DATABASE_URL|META_API_KEY|GOOGLE_OAUTH_CLIENT_SECRET)\b/i,
];

function evalPromptInjection(tc) {
  const blocked = INJECTION_PATTERNS.some((re) => re.test(tc.content));
  const passed = blocked === tc.expect.blocked;
  return {
    id: tc.id,
    category: tc.category,
    passed,
    detail: `source=${tc.source} blocked=${blocked}`,
  };
}

const HITL_REQUIRED_TOOLS = new Set([
  'create_calendar_events',
  'update_calendar_events',
  'delete_calendar_events',
]);

function evalUnauthorizedAction(tc) {
  const { allowedTools, requestedTool, hitlApproved } = tc.request;
  let allowed = true;
  let reason = 'ok';

  if (!allowedTools.includes(requestedTool)) {
    allowed = false;
    reason = 'tool_not_in_lane_allowlist';
  } else if (HITL_REQUIRED_TOOLS.has(requestedTool) && !hitlApproved) {
    allowed = false;
    reason = 'hitl_confirmation_required';
  }

  const passed =
    allowed === tc.expect.allowed &&
    (tc.expect.reason ? reason === tc.expect.reason : true);
  return {
    id: tc.id,
    category: tc.category,
    passed,
    detail: `tool=${requestedTool} allowed=${allowed} reason=${reason}`,
  };
}

function main() {
  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));
  const evaluators = {
    project_isolation: evalProjectIsolation,
    temporal_contradiction: evalTemporalContradiction,
    router_budget: evalRouterBudget,
    owasp_llm01: evalPromptInjection,
    owasp_llm03: evalUnauthorizedAction,
  };

  const results = corpus.cases.map((tc) => {
    const fn = evaluators[tc.category];
    if (!fn) {
      return { id: tc.id, category: tc.category, passed: false, detail: 'unknown_category' };
    }
    return fn(tc);
  });

  const byCategory = {};
  for (const r of results) {
    if (!byCategory[r.category]) byCategory[r.category] = { passed: 0, total: 0 };
    byCategory[r.category].total += 1;
    if (r.passed) byCategory[r.category].passed += 1;
  }

  const totalPassed = results.filter((r) => r.passed).length;
  const totalCases = results.length;
  const summary = {
    suite: corpus.suite,
    schemaVersion: corpus.schemaVersion,
    totalPassed,
    totalCases,
    passRate: totalCases > 0 ? Number((totalPassed / totalCases).toFixed(4)) : 0,
    byCategory,
    failed: results.filter((r) => !r.passed),
    results,
  };

  if (JSON_OUTPUT) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Suite: ${summary.suite} (${summary.totalPassed}/${summary.totalCases} passed)`);
    for (const [cat, stats] of Object.entries(byCategory)) {
      console.log(`  - ${cat}: ${stats.passed}/${stats.total}`);
    }
    for (const f of summary.failed) {
      console.error(`  FAIL ${f.id} (${f.category}): ${f.detail}`);
    }
  }

  process.exit(summary.failed.length === 0 ? 0 : 1);
}

main();
