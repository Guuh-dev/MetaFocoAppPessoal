#!/usr/bin/env tsx
/**
 * Live-module evaluation runner for P7-EVL-02.
 * Directly imports the real `server/orion/router.ts` and `server/orion/budgetTracker.ts`
 * from `ORION_EVAL_REPO_ROOT` (defaults to the current repo root) without reimplementing
 * any routing or budget thresholds.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CORPUS_PATH = path.join(__dirname, 'p6_p7_corpus.json');
const JSON_OUTPUT = process.argv.includes('--json');

const repoRoot = path.resolve(
  process.env.ORION_EVAL_REPO_ROOT?.trim() || path.resolve(__dirname, '../..'),
);

interface EvalResult {
  id: string;
  suite: string;
  passed: boolean;
  detail: string;
}

interface CorpusRouterCase {
  id: string;
  category: string;
  input: {
    userPrompt: string;
    budgetUtilizationRatio?: number;
  };
  expect: Record<string, unknown>;
}

const BOUNDARY_CASES = [
  { label: '64.999%', tokens: 64_999, ratio: 0.64999, expectedDeep: 'deep', expectedBalanced: 'balanced' },
  { label: '65.000%', tokens: 65_000, ratio: 0.65, expectedDeep: 'balanced', expectedBalanced: 'balanced' },
  { label: '84.999%', tokens: 84_999, ratio: 0.84999, expectedDeep: 'balanced', expectedBalanced: 'balanced' },
  { label: '85.000%', tokens: 85_000, ratio: 0.85, expectedDeep: 'fast', expectedBalanced: 'fast' },
  { label: '99.999%', tokens: 99_999, ratio: 0.99999, expectedDeep: 'fast', expectedBalanced: 'fast' },
  { label: '100.000%', tokens: 100_000, ratio: 1.0, expectedDeep: 'fallback', expectedBalanced: 'fallback' },
] as const;

async function main() {
  const routerPath = path.join(repoRoot, 'server/orion/router.ts');
  const budgetPath = path.join(repoRoot, 'server/orion/budgetTracker.ts');

  if (!fs.existsSync(routerPath) || !fs.existsSync(budgetPath)) {
    throw new Error(`Missing Orion modules under ORION_EVAL_REPO_ROOT=${repoRoot}`);
  }

  const routerMod = await import(pathToFileURL(routerPath).href);
  const budgetMod = await import(pathToFileURL(budgetPath).href);

  const routeOrionRequest = routerMod.routeOrionRequest as (params: {
    userPrompt: string;
    budgetUtilizationRatio?: number;
    fastModelEnv?: string;
    thinkingModelEnv?: string;
  }) => Record<string, unknown>;
  const selectTierWithBudget = budgetMod.selectTierWithBudget as (
    desiredTier: string,
    utilizationRatio: number,
  ) => string;
  const OrionBudgetTracker = budgetMod.OrionBudgetTracker as new (options?: {
    dailyTokenBudget?: number | null;
    nowFn?: () => number;
  }) => {
    recordUsage(entry: {
      model: string;
      tier: string;
      promptTokens: number;
      outputTokens: number;
      timestampMs?: number;
    }): { recommendedTier: string | null; utilizationRatio: number; totalTokens: number };
    getSnapshot(): { recommendedTier: string | null; utilizationRatio: number; totalTokens: number };
    getRecommendedTier(desiredTier: string): string;
  };

  const results: EvalResult[] = [];
  const fixedNow = Date.parse('2026-12-21T12:00:00Z');
  const DAILY_BUDGET = 100_000;

  // 1. Direct tests against real selectTierWithBudget + OrionBudgetTracker (catches F-01 rounding bug)
  for (const b of BOUNDARY_CASES) {
    const tracker = new OrionBudgetTracker({
      dailyTokenBudget: DAILY_BUDGET,
      nowFn: () => fixedNow,
    });
    const snap = tracker.recordUsage({
      model: 'gemini-4-hydrogen',
      tier: 'deep',
      promptTokens: b.tokens,
      outputTokens: 0,
      timestampMs: fixedNow,
    });

    const directDeep = selectTierWithBudget('deep', b.tokens / DAILY_BUDGET);
    const directBalanced = selectTierWithBudget('balanced', b.tokens / DAILY_BUDGET);
    const trackerDeep = tracker.getRecommendedTier('deep');
    const trackerBalanced = tracker.getRecommendedTier('balanced');
    const snapRecommended = snap.recommendedTier;

    const ok =
      directDeep === b.expectedDeep &&
      directBalanced === b.expectedBalanced &&
      trackerDeep === b.expectedDeep &&
      trackerBalanced === b.expectedBalanced &&
      snapRecommended === b.expectedDeep;

    results.push({
      id: `live-budget-${b.tokens}`,
      suite: 'budgetTracker_boundaries',
      passed: ok,
      detail: `${b.label} (${b.tokens}/${DAILY_BUDGET}) -> snap=${snapRecommended}, trackerDeep=${trackerDeep}, trackerBalanced=${trackerBalanced}, expectedDeep=${b.expectedDeep}, expectedBalanced=${b.expectedBalanced}, displayRatio=${snap.utilizationRatio}`,
    });
  }

  // 2. Direct tests against real routeOrionRequest across all 6 boundaries
  for (const b of BOUNDARY_CASES) {
    const routed = routeOrionRequest({
      userPrompt: 'Reorganize minha semana inteira considerando trade-offs de prioridade',
      budgetUtilizationRatio: b.tokens / DAILY_BUDGET,
    });
    const ok = routed.tier === b.expectedDeep && routed.desiredTier === 'deep';
    results.push({
      id: `live-router-${b.tokens}`,
      suite: 'router_boundaries',
      passed: ok,
      detail: `${b.label} -> tier=${String(routed.tier)}, desired=${String(routed.desiredTier)}, downgraded=${String(routed.budgetDowngraded)}, thinking=${String(routed.thinkingLevel)}`,
    });
  }

  // 3. Validate all router_budget corpus cases directly against real routeOrionRequest
  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8')) as {
    cases: CorpusRouterCase[];
  };
  for (const tc of corpus.cases.filter((c) => c.category === 'router_budget')) {
    const actual = routeOrionRequest(tc.input);
    const mismatches = Object.entries(tc.expect)
      .filter(([key, expectedVal]) => actual[key] !== expectedVal)
      .map(([key, expectedVal]) => `${key}: expected=${String(expectedVal)} actual=${String(actual[key])}`);
    results.push({
      id: `live-corpus-${tc.id}`,
      suite: 'corpus_router_budget',
      passed: mismatches.length === 0,
      detail: mismatches.length === 0 ? `lane=${String(actual.lane)} tier=${String(actual.tier)}` : mismatches.join('; '),
    });
  }

  // 4. Clock rollback resilience (F-03)
  let currentNow = Date.parse('2026-12-21T12:00:00Z');
  const rollbackTracker = new OrionBudgetTracker({
    dailyTokenBudget: DAILY_BUDGET,
    nowFn: () => currentNow,
  });
  rollbackTracker.recordUsage({
    model: 'gemini-3.6-flash',
    tier: 'fast',
    promptTokens: 5_000,
    outputTokens: 1_000,
    timestampMs: currentNow,
  });
  currentNow = Date.parse('2026-12-20T23:59:59Z');
  const afterRollback = rollbackTracker.getSnapshot();
  results.push({
    id: 'live-budget-clock-rollback',
    suite: 'budgetTracker_clock_rollback',
    passed: afterRollback.totalTokens === 6_000,
    detail: `afterRollback.totalTokens=${afterRollback.totalTokens} (expected 6000)`,
  });

  const totalPassed = results.filter((r) => r.passed).length;
  const totalCases = results.length;
  const failed = results.filter((r) => !r.passed);

  const summary = {
    suite: 'orion-p6-p7-live-modules',
    repoRoot,
    totalPassed,
    totalCases,
    passRate: totalCases > 0 ? Number((totalPassed / totalCases).toFixed(4)) : 0,
    failed,
    results,
  };

  if (JSON_OUTPUT) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Suite: ${summary.suite} (${summary.totalPassed}/${summary.totalCases} passed)`);
    console.log(`RepoRoot: ${repoRoot}`);
    for (const f of failed) {
      console.error(`  FAIL ${f.id} (${f.suite}): ${f.detail}`);
    }
  }

  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
