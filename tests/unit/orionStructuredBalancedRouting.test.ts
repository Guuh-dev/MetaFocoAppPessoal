import test from 'node:test';
import assert from 'node:assert/strict';
import { ThinkingLevel } from '@google/genai';
import { generateStructuredJsonWithTelemetry } from '../../server';
import { OrionBudgetTracker } from '../../server/orion/budgetTracker';

const NOW_MS = Date.parse('2026-12-21T12:00:00.000Z');

function createFakeAi() {
  const calls: Array<{ model: string; config?: Record<string, unknown> }> = [];
  const fakeAi = {
    models: {
      generateContent: async (req: { model: string; config?: Record<string, unknown> }) => {
        calls.push({ model: req.model, config: req.config });
        return {
          text: JSON.stringify({ ok: true }),
          usageMetadata: {
            promptTokenCount: 100,
            candidatesTokenCount: 50,
            cachedContentTokenCount: 0,
          },
        };
      },
    },
  };
  return { fakeAi, calls };
}

async function withCleanModelEnv<T>(fn: () => Promise<T>): Promise<T> {
  const keys = ['GEMINI_API_KEY', 'ORION_FAST_MODEL', 'ORION_THINKING_MODEL', 'ORION_FALLBACK_MODEL'];
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
    delete process.env[key];
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function trackerAtUtilization(promptTokens: number): OrionBudgetTracker {
  const tracker = new OrionBudgetTracker({
    dailyTokenBudget: 100_000,
    nowFn: () => NOW_MS,
  });
  if (promptTokens > 0) {
    tracker.recordUsage({
      model: 'gemini-3.6-flash',
      tier: 'fast',
      promptTokens,
      outputTokens: 0,
      timestampMs: NOW_MS,
    });
  }
  return tracker;
}

test('P7 balanced (65-85%): structured thinking call runs MEDIUM thinking and records balanced usage', async () => {
  await withCleanModelEnv(async () => {
    const tracker = trackerAtUtilization(70_000); // exactly 70%
    const before = tracker.getSnapshot();
    const { fakeAi, calls } = createFakeAi();

    const { data, telemetry } = await generateStructuredJsonWithTelemetry<{ ok: boolean }>(
      fakeAi as unknown as Parameters<typeof generateStructuredJsonWithTelemetry>[0],
      {
        contents: 'Gerar plano semanal',
        config: { responseMimeType: 'application/json' },
      },
      { route: 'thinking', apiKey: '', budgetTracker: tracker },
    );

    assert.equal(data.ok, true);
    assert.equal(telemetry.modelUsed, 'gemini-4-hydrogen');
    assert.equal(telemetry.route, 'thinking');
    assert.equal(telemetry.fallbackUsed, false);
    assert.equal(calls.length, 1);
    const thinkingConfig = calls[0].config?.thinkingConfig as
      | { thinkingLevel?: ThinkingLevel }
      | undefined;
    assert.equal(thinkingConfig?.thinkingLevel, ThinkingLevel.MEDIUM);

    const snap = tracker.getSnapshot();
    assert.equal(snap.byTier.balanced.requests - before.byTier.balanced.requests, 1);
    assert.equal(snap.byTier.balanced.promptTokens - before.byTier.balanced.promptTokens, 100);
    assert.equal(snap.byTier.balanced.outputTokens - before.byTier.balanced.outputTokens, 50);
    assert.equal(snap.byTier.deep.requests - before.byTier.deep.requests, 0);
    assert.equal(snap.totalPromptTokens, 70_100);
    assert.equal(snap.totalOutputTokens, 50);
  });
});

test('P7 telemetry truth: deep band records deep and high band records fast (never balanced)', async () => {
  await withCleanModelEnv(async () => {
    // 10% -> deep chain stays deep.
    const deepTracker = trackerAtUtilization(10_000);
    const deepBefore = deepTracker.getSnapshot();
    const deepAi = createFakeAi();
    await generateStructuredJsonWithTelemetry<{ ok: boolean }>(
      deepAi.fakeAi as unknown as Parameters<typeof generateStructuredJsonWithTelemetry>[0],
      {
        contents: 'Gerar plano semanal',
        config: { responseMimeType: 'application/json' },
      },
      { route: 'thinking', apiKey: '', budgetTracker: deepTracker },
    );
    const deepConfig = deepAi.calls[0].config?.thinkingConfig as
      | { thinkingLevel?: ThinkingLevel }
      | undefined;
    assert.equal(deepConfig?.thinkingLevel, ThinkingLevel.LOW);
    assert.equal(
      deepTracker.getSnapshot().byTier.deep.requests - deepBefore.byTier.deep.requests,
      1,
    );
    assert.equal(
      deepTracker.getSnapshot().byTier.balanced.requests - deepBefore.byTier.balanced.requests,
      0,
    );

    // 90% -> fast chain, never balanced.
    const fastTracker = trackerAtUtilization(90_000);
    const fastBefore = fastTracker.getSnapshot();
    const fastAi = createFakeAi();
    const fastResult = await generateStructuredJsonWithTelemetry<{ ok: boolean }>(
      fastAi.fakeAi as unknown as Parameters<typeof generateStructuredJsonWithTelemetry>[0],
      {
        contents: 'Gerar plano semanal',
        config: { responseMimeType: 'application/json' },
      },
      { route: 'thinking', apiKey: '', budgetTracker: fastTracker },
    );
    assert.equal(fastResult.telemetry.modelUsed, 'gemini-3.6-flash');
    assert.equal(fastAi.calls[0].model, 'gemini-3.6-flash');
    assert.equal(
      fastTracker.getSnapshot().byTier.fast.requests - fastBefore.byTier.fast.requests,
      1,
    );
    assert.equal(
      fastTracker.getSnapshot().byTier.balanced.requests - fastBefore.byTier.balanced.requests,
      0,
    );

    // 100% -> fallback model and fallback tier.
    const fallbackTracker = trackerAtUtilization(100_000);
    const fallbackBefore = fallbackTracker.getSnapshot();
    const fallbackAi = createFakeAi();
    const fallbackResult = await generateStructuredJsonWithTelemetry<{ ok: boolean }>(
      fallbackAi.fakeAi as unknown as Parameters<typeof generateStructuredJsonWithTelemetry>[0],
      {
        contents: 'Gerar plano semanal',
        config: { responseMimeType: 'application/json' },
      },
      { route: 'thinking', apiKey: '', budgetTracker: fallbackTracker },
    );
    assert.equal(fallbackResult.telemetry.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(
      fallbackTracker.getSnapshot().byTier.fallback.requests -
        fallbackBefore.byTier.fallback.requests,
      1,
    );
    assert.equal(
      fallbackTracker.getSnapshot().byTier.balanced.requests -
        fallbackBefore.byTier.balanced.requests,
      0,
    );
    assert.equal(
      fallbackTracker.getSnapshot().byTier.deep.requests - fallbackBefore.byTier.deep.requests,
      0,
    );
  });
});
