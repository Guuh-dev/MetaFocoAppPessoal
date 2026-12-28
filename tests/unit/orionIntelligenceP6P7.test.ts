import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  clearCostRecords,
  getCostRecords,
} from '../../src/services/costTelemetry';
import type { OrionMemoryEntry } from '../../server/orion/intelligence/agentContracts';
import {
  buildEngineeredContext,
  classifyOrionIntent,
  cosineSimilarity,
  hybridRetrieveMemories,
} from '../../server/orion/intelligence/memoryEngine';
import {
  CostGovernor,
  executeOrionIntelligencePipeline,
  IsolatedResponseCache,
  OrionGovernorBudgetError,
  OrionRateLimitError,
  SlidingWindowRateLimiter,
} from '../../server/orion/intelligence/modelGovernor';

function makeMemory(overrides: Partial<OrionMemoryEntry> & { id: string; content: string }): OrionMemoryEntry {
  const now = '2026-12-20T12:00:00.000Z';
  return {
    accountId: 'acc_1',
    projectId: 'proj_a',
    category: 'preferencia',
    layer: 'semantic',
    confidence: 0.9,
    validity: 'valid',
    privacyLevel: 'standard',
    provenance: {
      source: 'user',
      triggeredAt: now,
    },
    temporal: {
      createdAt: now,
      lastAccessedAt: now,
      accessCount: 1,
      relevanceScore: 0.9,
    },
    ...overrides,
  };
}

describe('P6 — Orion Intelligence (memoryEngine)', () => {
  it('classifies intents across all 8 domains and detects privacy/research/tool flags', () => {
    const cases: Array<{ prompt: string; expectedDomain: string; privateFlag?: boolean; deep?: boolean; tools?: boolean }> = [
      { prompt: 'Revisar orçamento e gastos de dezembro em reais', expectedDomain: 'finance', privateFlag: true },
      { prompt: 'Preparar resumo para prova e flashcards de cálculo', expectedDomain: 'study' },
      { prompt: 'Corrigir bug na API TypeScript e refatorar arquitetura', expectedDomain: 'software_dev' },
      { prompt: 'Fazer deep research e comparativo completo com fontes oficiais', expectedDomain: 'research', deep: true },
      { prompt: 'Configurar automação de cron para briefing diário', expectedDomain: 'automations' },
      { prompt: 'Definir milestone e sprint do projeto principal', expectedDomain: 'projects' },
      { prompt: 'Organizar hábitos e checklist na minha agenda', expectedDomain: 'organization' },
      { prompt: 'Planejar cronograma da semana e bloco de foco para hoje', expectedDomain: 'planning' },
    ];

    for (const c of cases) {
      const res = classifyOrionIntent(c.prompt);
      assert.equal(res.domain, c.expectedDomain, `Prompt: "${c.prompt}"`);
      if (c.privateFlag) assert.equal(res.privacyLevel, 'private');
      if (c.deep) {
        assert.equal(res.requiresDeepResearch, true);
        assert.equal(res.requiresResearch, true);
        assert.equal(res.recommendedMode, 'deep');
      }
    }

    const withTool = classifyOrionIntent('Criar tarefa e agendar reunião amanhã');
    assert.equal(withTool.requiresTools, true);

    const withSecret = classifyOrionIntent('Qual é a minha senha do banco?');
    assert.equal(withSecret.privacyLevel, 'private');
  });

  it('computes safe cosine similarity and handles mismatches/invalid vectors', () => {
    assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
    assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
    assert.equal(cosineSimilarity([], []), 0);
    assert.equal(cosineSimilarity([Number.NaN, 1], [1, 1]), 0);
    assert.equal(cosineSimilarity(undefined, [1, 2]), 0);
  });

  it('enforces strict account and project isolation and blocks retracted/expired memories', () => {
    const nowMs = Date.parse('2026-12-20T12:00:00.000Z');
    const records: OrionMemoryEntry[] = [
      makeMemory({ id: 'm_ok', content: 'Prefiro foco profundo pela manhã para estudar TypeScript' }),
      makeMemory({ id: 'm_global', projectId: undefined, content: 'Gosto de estudar TypeScript com exemplos práticos' }),
      makeMemory({ id: 'm_other_acc', accountId: 'acc_2', content: 'Estudar TypeScript na conta errada' }),
      makeMemory({ id: 'm_other_proj', projectId: 'proj_b', content: 'Estudar TypeScript no projeto errado' }),
      makeMemory({ id: 'm_retracted', validity: 'retracted', content: 'Estudar TypeScript retraído' }),
      makeMemory({
        id: 'm_expired',
        content: 'Estudar TypeScript expirado',
        temporal: {
          createdAt: '2026-01-01T00:00:00.000Z',
          lastAccessedAt: '2026-01-01T00:00:00.000Z',
          expiresAt: '2026-12-01T00:00:00.000Z',
          accessCount: 1,
          relevanceScore: 0.5,
        },
      }),
    ];

    const res = hybridRetrieveMemories(records, {
      text: 'estudar TypeScript',
      accountId: 'acc_1',
      projectId: 'proj_a',
      nowMs,
    });

    const ids = res.hits.map((h) => h.memory.id);
    assert.deepEqual(ids.sort(), ['m_global', 'm_ok']);
  });

  it('blocks private memory embeddings on Free Tier and allows them on Paid Tier', () => {
    const records: OrionMemoryEntry[] = [
      makeMemory({
        id: 'm_priv',
        content: 'Salário mensal e diagnóstico médico confidencial',
        privacyLevel: 'private',
        embedding: [1, 0, 0],
      }),
      makeMemory({
        id: 'm_pub',
        content: 'Prefiro revisar tarefas às 18h',
        privacyLevel: 'standard',
        embedding: [1, 0, 0],
      }),
    ];

    const freeRes = hybridRetrieveMemories(records, {
      text: 'algo sem match lexical',
      accountId: 'acc_1',
      projectId: 'proj_a',
      billingTier: 'free',
      queryEmbedding: [1, 0, 0],
    });
    assert.equal(freeRes.blockedPrivateCount, 1);
    assert.equal(freeRes.hits.some((h) => h.memory.id === 'm_priv'), false);

    const paidRes = hybridRetrieveMemories(records, {
      text: 'algo sem match lexical',
      accountId: 'acc_1',
      projectId: 'proj_a',
      billingTier: 'paid',
      allowPrivateEmbeddings: true,
      queryEmbedding: [1, 0, 0],
    });
    assert.equal(paidRes.blockedPrivateCount, 0);
    assert.equal(paidRes.hits.some((h) => h.memory.id === 'm_priv'), true);
  });

  it('applies temporal decay favoring recent episodic memories and detects contradictions', () => {
    const nowMs = Date.parse('2026-12-20T12:00:00.000Z');
    const records: OrionMemoryEntry[] = [
      makeMemory({
        id: 'm_old',
        category: 'rotina',
        layer: 'episodic',
        content: 'Acorda às 6 para treinar na rotina',
        temporal: {
          createdAt: '2026-10-01T12:00:00.000Z',
          lastAccessedAt: '2026-10-01T12:00:00.000Z',
          accessCount: 1,
          relevanceScore: 0.8,
        },
      }),
      makeMemory({
        id: 'm_new',
        category: 'rotina',
        layer: 'episodic',
        content: 'Acorda às 9 para treinar na rotina',
        temporal: {
          createdAt: '2026-12-20T11:00:00.000Z',
          lastAccessedAt: '2026-12-20T11:00:00.000Z',
          accessCount: 1,
          relevanceScore: 0.8,
        },
      }),
      makeMemory({
        id: 'm_link',
        category: 'preferencia',
        contradictionId: 'm_new',
        content: 'Rotina matinal alternativa',
      }),
    ];

    const res = hybridRetrieveMemories(records, {
      text: 'rotina',
      accountId: 'acc_1',
      projectId: 'proj_a',
      nowMs,
    });

    assert.ok(res.hits.length >= 2);
    const newIdx = res.hits.findIndex((h) => h.memory.id === 'm_new');
    const oldIdx = res.hits.findIndex((h) => h.memory.id === 'm_old');
    assert.ok(newIdx >= 0 && oldIdx >= 0 && newIdx < oldIdx);
    assert.ok(res.contradictions.some((c) => c.reason.startsWith('conflicting_wake_time')));
    assert.ok(res.contradictions.some((c) => c.reason === 'explicit_contradiction_link'));
  });

  it('builds token-bounded Context Engineering packets', () => {
    const memories: OrionMemoryEntry[] = Array.from({ length: 20 }, (_, i) =>
      makeMemory({
        id: `m_${i}`,
        content: `Planejamento item ${i}: ` + 'detalhe '.repeat(25),
      }),
    );

    const packet = buildEngineeredContext({
      prompt: 'planejamento da semana',
      accountId: 'acc_1',
      projectId: 'proj_a',
      memories,
      maxContextTokens: 100, // 400 chars
    });

    assert.ok(packet.contextText.length <= 400);
    assert.ok(packet.estimatedTokens <= 100);
    assert.equal(packet.intent.domain, 'planning');
  });
});

describe('P7 — Model Governor, Cache, Rate Limiter & Pipeline', () => {
  beforeEach(() => {
    clearCostRecords();
  });

  it('enforces atomic reserve, commit, release, and fails closed on budget overflow', () => {
    const gov = new CostGovernor({ maxTokens: 1000, maxCostUSD: 0.01 });
    const r1 = gov.reserve('exec_1', 600, 0.006);
    assert.equal(gov.snapshot.reservedTokens, 600);

    assert.throws(
      () => gov.reserve('exec_2', 500, 0.001),
      OrionGovernorBudgetError,
    );
    assert.throws(
      () => gov.reserve('exec_3', 100, 0.005),
      OrionGovernorBudgetError,
    );

    gov.commit(r1.id, 400, 0.004);
    assert.equal(gov.snapshot.reservedTokens, 0);
    assert.equal(gov.snapshot.usedTokens, 400);
    assert.equal(gov.snapshot.usedCostUSD, 0.004);

    const r2 = gov.reserve('exec_4', 500, 0.005);
    gov.release(r2.id);
    assert.equal(gov.snapshot.reservedTokens, 0);
    assert.equal(gov.snapshot.usedTokens, 400);
  });

  it('isolates cached responses by account/project and never caches private requests', () => {
    const cache = new IsolatedResponseCache({ maxEntries: 2, ttlMs: 10_000 });
    cache.set({
      accountId: 'acc_1',
      projectId: 'proj_a',
      privacyLevel: 'standard',
      model: 'gemini-3.6-flash',
      prompt: 'oi',
      value: 'resposta A',
      nowMs: 1000,
    });

    assert.deepEqual(
      cache.get({ accountId: 'acc_1', projectId: 'proj_a', privacyLevel: 'standard', model: 'gemini-3.6-flash', prompt: 'oi', nowMs: 2000 }),
      { value: 'resposta A', model: 'gemini-3.6-flash' },
    );
    assert.equal(
      cache.get({ accountId: 'acc_2', projectId: 'proj_a', privacyLevel: 'standard', model: 'gemini-3.6-flash', prompt: 'oi', nowMs: 2000 }),
      null,
    );
    assert.equal(
      cache.get({ accountId: 'acc_1', projectId: 'proj_b', privacyLevel: 'standard', model: 'gemini-3.6-flash', prompt: 'oi', nowMs: 2000 }),
      null,
    );
    assert.equal(
      cache.get({ accountId: 'acc_1', projectId: 'proj_a', privacyLevel: 'standard', model: 'gemini-3.6-flash', prompt: 'oi', nowMs: 12_000 }),
      null,
    );

    cache.set({
      accountId: 'acc_1',
      projectId: 'proj_a',
      privacyLevel: 'private',
      model: 'gemini-3.6-flash',
      prompt: 'segredo',
      value: 'nao cachear',
      nowMs: 1000,
    });
    assert.equal(
      cache.get({ accountId: 'acc_1', projectId: 'proj_a', privacyLevel: 'private', model: 'gemini-3.6-flash', prompt: 'segredo', nowMs: 2000 }),
      null,
    );
  });

  it('enforces sliding-window rate limits per scope', () => {
    const limiter = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 5000 });
    limiter.checkAndConsume('acc_1::proj_a', 1000);
    limiter.checkAndConsume('acc_1::proj_a', 2000);
    assert.throws(() => limiter.checkAndConsume('acc_1::proj_a', 3000), OrionRateLimitError);
    // Different scope is unaffected
    limiter.checkAndConsume('acc_2::proj_a', 3000);
    // After window passes, scope can request again
    limiter.checkAndConsume('acc_1::proj_a', 7000);
  });

  it('executes full P6+P7 pipeline with fallback, cache hit, telemetry, and cancellation', async () => {
    const gov = new CostGovernor({ maxTokens: 5000, maxCostUSD: 1 });
    const cache = new IsolatedResponseCache();
    const limiter = new SlidingWindowRateLimiter({ maxRequests: 5, windowMs: 60_000 });
    const memories = [makeMemory({ id: 'm1', content: 'Prefiro planejar a semana aos domingos' })];

    let attempts = 0;
    const first = await executeOrionIntelligencePipeline({
      executionId: 'exec_pipe_1',
      accountId: 'acc_1',
      projectId: 'proj_a',
      prompt: 'Me ajude a planejar a semana',
      memories,
      billingTier: 'free',
      governor: gov,
      cache,
      rateLimiter: limiter,
      invokeProvider: async ({ model, contextText }) => {
        attempts += 1;
        assert.ok(contextText.includes('domingos'));
        if (attempts === 1) {
          throw new Error('primary transient 503');
        }
        return {
          text: `plano gerado por ${model}`,
          promptTokens: 120,
          completionTokens: 80,
          costUSD: 0.0005,
          provider: 'google',
          model,
        };
      },
    });

    assert.equal(first.fallbackAttempted, true);
    assert.equal(first.cacheHit, false);
    assert.equal(first.tokensUsed, 200);
    assert.equal(gov.snapshot.usedTokens, 200);
    assert.equal(getCostRecords().length, 1);

    // Second identical non-private request hits isolated cache
    const second = await executeOrionIntelligencePipeline({
      executionId: 'exec_pipe_2',
      accountId: 'acc_1',
      projectId: 'proj_a',
      prompt: 'Me ajude a planejar a semana',
      memories,
      billingTier: 'free',
      governor: gov,
      cache,
      rateLimiter: limiter,
      invokeProvider: async () => {
        throw new Error('should not invoke provider on cache hit');
      },
    });
    assert.equal(second.cacheHit, true);
    assert.equal(second.tokensUsed, 0);

    // Cancelled signal fails cleanly before invoking provider
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        executeOrionIntelligencePipeline({
          executionId: 'exec_pipe_3',
          accountId: 'acc_1',
          projectId: 'proj_a',
          prompt: 'cancelado',
          memories,
          governor: gov,
          signal: ac.signal,
          invokeProvider: async () => {
            throw new Error('should not run');
          },
        }),
      (err: unknown) => err instanceof DOMException && err.name === 'AbortError',
    );
  });
});
