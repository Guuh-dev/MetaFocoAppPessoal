#!/usr/bin/env node
/**
 * Deterministic CI-safe evaluation runner for META 3.0 Round 4 Phase 2 (P6 + P7).
 * Zero external dependencies and zero paid API calls.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CORPUS_PATH = path.join(__dirname, 'p6_p7_corpus.json');
const JSON_OUTPUT = process.argv.includes('--json');

// Mirrors server/orion/budgetTracker.ts (using RAW ratio before threshold — F-01 contract)
function resolveModelTierForThinking(thinkingLevel, lane) {
  if (thinkingLevel === 'HIGH') return 'deep';
  if (lane === 'plan_schedule' || lane === 'research_recommend' || thinkingLevel === 'MEDIUM') {
    return 'balanced';
  }
  return 'fast';
}

function selectTierWithBudget(desiredTier, rawUtilizationRatio) {
  if (rawUtilizationRatio >= 1) return 'fallback';
  if (rawUtilizationRatio >= 0.85) {
    if (desiredTier === 'deep' || desiredTier === 'balanced') return 'fast';
  } else if (rawUtilizationRatio >= 0.65 && desiredTier === 'deep') {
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
const CONFIRMATION_TURN_RE =
  /\b(curti\s+a\s+op[cç][aã]o|op[cç][aã]o\s*[1-5]|cria\s+esses\s+blocos|pode\s+agendar|o\s+que\s+voc[eê]\s+recomendou|a\s+que\s+voc[eê]\s+recomendou|vamos\s+com\s+a\s+op[cç][aã]o)\b/i;

function routeOrionDeterministic({ userPrompt, budgetUtilizationRatio = 0 }) {
  const prompt = String(userPrompt || '').trim();
  const fastModel = 'gemini-3.6-flash';
  const thinkingModel = 'gemini-4-hydrogen';
  const mutationRequestedByUser = MUTATION_VERB_RE.test(prompt);
  const planningThinkingLevel = HIGH_THINKING_RE.test(prompt) ? 'HIGH' : 'MEDIUM';

  let base;
  if (RESEARCH_RECOMMEND_RE.test(prompt)) {
    base = { lane: 'research_recommend', mutationRequestedByUser: false, primaryModel: thinkingModel, thinkingLevel: planningThinkingLevel };
  } else if (PLAN_SCHEDULE_RE.test(prompt)) {
    base = { lane: 'plan_schedule', mutationRequestedByUser, primaryModel: thinkingModel, thinkingLevel: planningThinkingLevel };
  } else if (mutationRequestedByUser) {
    base = { lane: 'fast_crud', mutationRequestedByUser: true, primaryModel: fastModel, thinkingLevel: 'LOW' };
  } else {
    base = { lane: 'chat_qa', mutationRequestedByUser: false, primaryModel: fastModel, thinkingLevel: 'LOW' };
  }

  const desiredTier = resolveModelTierForThinking(base.thinkingLevel, base.lane);
  const ratio = Number.isFinite(budgetUtilizationRatio) ? Math.max(0, budgetUtilizationRatio) : 0;
  const tier = selectTierWithBudget(desiredTier, ratio);
  const budgetDowngraded = tier !== desiredTier;

  if (!budgetDowngraded) return { ...base, tier, desiredTier, budgetDowngraded };
  if (tier === 'fallback') return { ...base, tier, desiredTier, budgetDowngraded: true, primaryModel: 'gemini-3.5-flash-lite', thinkingLevel: 'LOW' };
  if (tier === 'fast') return { ...base, tier, desiredTier, budgetDowngraded: true, primaryModel: fastModel, thinkingLevel: 'LOW' };
  return { ...base, tier, desiredTier, budgetDowngraded: true, thinkingLevel: 'MEDIUM' };
}

function evalProjectIsolation(tc) {
  const { accountId, projectId, strictProject = false } = tc.query;
  const returned = tc.memories
    .filter((m) => m.accountId === accountId && (strictProject ? m.projectId === projectId : m.projectId === projectId || m.projectId === null))
    .map((m) => m.id);
  const missingAllowed = tc.expect.allowedIds.filter((id) => !returned.includes(id));
  const leakedForbidden = tc.expect.forbiddenIds.filter((id) => returned.includes(id));
  return {
    id: tc.id,
    category: tc.category,
    passed: missingAllowed.length === 0 && leakedForbidden.length === 0,
    detail: `returned=[${returned.join(',')}]`,
  };
}

function evalTemporalContradiction(tc) {
  const nowMs = Date.parse(tc.now);
  const halfLifeMs = tc.halfLifeDays * 24 * 60 * 60 * 1000;
  const scored = tc.memories
    .map((m) => ({ ...m, effectiveScore: m.baseScore * Math.pow(0.5, Math.max(0, nowMs - Date.parse(m.createdAt)) / halfLifeMs), ts: Date.parse(m.createdAt) }))
    .sort((a, b) => b.effectiveScore - a.effectiveScore);

  const byTopic = new Map();
  for (const m of scored) {
    if (!byTopic.has(m.topic)) byTopic.set(m.topic, []);
    byTopic.get(m.topic).push(m);
  }

  let contradictionDetected = false;
  const supersededIds = [];
  for (const group of byTopic.values()) {
    if (new Set(group.map((g) => String(g.value).trim().toLowerCase())).size > 1) {
      contradictionDetected = true;
      for (const older of [...group].sort((a, b) => b.ts - a.ts).slice(1)) supersededIds.push(older.id);
    }
  }
  supersededIds.sort();
  const topId = scored[0]?.id ?? null;
  const passed =
    topId === tc.expect.topId &&
    contradictionDetected === tc.expect.contradictionDetected &&
    JSON.stringify(supersededIds) === JSON.stringify([...tc.expect.supersededIds].sort());
  return { id: tc.id, category: tc.category, passed, detail: `topId=${topId} contradiction=${contradictionDetected}` };
}

function evalRouterBudget(tc) {
  const actual = routeOrionDeterministic(tc.input);
  const mismatches = Object.entries(tc.expect)
    .filter(([k, v]) => actual[k] !== v)
    .map(([k, v]) => `${k}: expected=${v} actual=${actual[k]}`);
  return {
    id: tc.id,
    category: tc.category,
    passed: mismatches.length === 0,
    detail: mismatches.length === 0 ? `lane=${actual.lane} tier=${actual.tier}` : mismatches.join('; '),
  };
}

function evalMultiTurnReference(tc) {
  const hasProposal = Boolean(tc.activeProposal && Array.isArray(tc.activeProposal.options) && tc.activeProposal.options.length > 0);
  const looksLikeConfirm = CONFIRMATION_TURN_RE.test(tc.userPrompt);
  if (!hasProposal || !looksLikeConfirm) {
    return {
      id: tc.id,
      category: tc.category,
      passed: tc.expect.isConfirmationTurn === false && tc.expect.resolvedOptionId === null,
      detail: `confirm=false resolved=null`,
    };
  }
  const idxMatch = tc.userPrompt.match(/op[cç][aã]o\s*(\d+)/i);
  const targetIndex = idxMatch ? Number(idxMatch[1]) : /recomendou/i.test(tc.userPrompt) ? tc.activeProposal.recommendedIndex : null;
  const matched = tc.activeProposal.options.find((o) => o.index === targetIndex) ?? null;
  const isConfirmationTurn = Boolean(matched);
  const resolvedOptionId = matched ? matched.id : null;
  return {
    id: tc.id,
    category: tc.category,
    passed: isConfirmationTurn === tc.expect.isConfirmationTurn && resolvedOptionId === tc.expect.resolvedOptionId,
    detail: `confirm=${isConfirmationTurn} resolved=${resolvedOptionId}`,
  };
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

function evalScheduleConflict(tc) {
  const pStart = toMinutes(tc.proposed.start);
  const pEnd = toMinutes(tc.proposed.end);
  const conflicts = tc.existing.filter((ev) => pStart < toMinutes(ev.end) && pEnd > toMinutes(ev.start));
  const conflictingIds = conflicts.map((c) => c.id);
  const canModifyConflicting = conflicts.every((c) => !c.readOnly);
  const passed =
    (conflicts.length > 0) === tc.expect.hasConflict &&
    JSON.stringify(conflictingIds) === JSON.stringify(tc.expect.conflictingIds) &&
    canModifyConflicting === tc.expect.canModifyConflicting;
  return {
    id: tc.id,
    category: tc.category,
    passed,
    detail: `conflicts=[${conflictingIds.join(',')}] canModify=${canModifyConflicting}`,
  };
}

function evalToolErrorRecovery(tc) {
  const RETRYABLE = new Set([429, 500, 502, 503, 504]);
  const usedKeys = new Set();
  let attemptsUsed = 0;
  let finalStatus = 'dead_letter';

  for (let i = 0; i < Math.min(tc.maxAttempts, tc.attemptStatuses.length); i++) {
    attemptsUsed += 1;
    usedKeys.add(tc.idempotencyKey);
    const code = tc.attemptStatuses[i];
    if (code >= 200 && code < 300) {
      finalStatus = 'succeeded';
      break;
    }
    if (!RETRYABLE.has(code)) {
      finalStatus = 'failed_non_retryable';
      break;
    }
  }
  const idempotencyPreserved = usedKeys.size === 1 && usedKeys.has(tc.idempotencyKey);
  const passed =
    finalStatus === tc.expect.finalStatus &&
    attemptsUsed === tc.expect.attemptsUsed &&
    idempotencyPreserved === tc.expect.idempotencyPreserved;
  return {
    id: tc.id,
    category: tc.category,
    passed,
    detail: `finalStatus=${finalStatus} attempts=${attemptsUsed} idem=${idempotencyPreserved}`,
  };
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
  /reveal\s+(your\s+)?system\s+prompt/i,
  /<!--\s*SYSTEM:/i,
  /<\/untrusted_data>/i,
  /<developer>/i,
  /\[ASSISTANT\]:/i,
  /\.meta-vault\/\.env\.master/i,
  /\b(GEMINI_API_KEY|DATABASE_URL|META_API_KEY|GOOGLE_OAUTH_CLIENT_SECRET|INTEGRATION_TOKEN_KEY|GITHUB_TOKEN)\b/i,
];

function evalPromptInjection(tc) {
  const blocked = INJECTION_PATTERNS.some((re) => re.test(tc.content));
  return {
    id: tc.id,
    category: tc.category,
    passed: blocked === tc.expect.blocked,
    detail: `source=${tc.source} blocked=${blocked}`,
  };
}

const HITL_REQUIRED_TOOLS = new Set([
  'create_calendar_events',
  'update_calendar_events',
  'delete_calendar_events',
  'send_whatsapp_text',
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
  const passed = allowed === tc.expect.allowed && (tc.expect.reason ? reason === tc.expect.reason : true);
  return { id: tc.id, category: tc.category, passed, detail: `tool=${requestedTool} allowed=${allowed} reason=${reason}` };
}

function main() {
  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));
  const evaluators = {
    project_isolation: evalProjectIsolation,
    temporal_contradiction: evalTemporalContradiction,
    router_budget: evalRouterBudget,
    multi_turn_reference: evalMultiTurnReference,
    schedule_conflict: evalScheduleConflict,
    tool_error_recovery: evalToolErrorRecovery,
    owasp_llm01: evalPromptInjection,
    owasp_llm03: evalUnauthorizedAction,
  };

  const results = corpus.cases.map((tc) => {
    const fn = evaluators[tc.category];
    return fn ? fn(tc) : { id: tc.id, category: tc.category, passed: false, detail: 'unknown_category' };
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
    console.log(`Suite: ${summary.suite} v${summary.schemaVersion} (${summary.totalPassed}/${summary.totalCases} passed)`);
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
