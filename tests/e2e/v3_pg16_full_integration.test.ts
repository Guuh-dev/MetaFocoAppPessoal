import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import pg from 'pg';
import { createMetaApp } from '../../server.ts';
import type { PgPoolLike } from '../../server/mcp/pgBackend.ts';
import {
  ProductionPersistenceRequiredError,
  V3UnifiedApiBridge,
  V3_UNIFIED_DOMAINS,
  createDomainStateAccessor,
} from '../../server/persistence/v3UnifiedApiBridge.ts';
import { createFinanceRouter } from '../../server/finance/financeEngine.ts';
import { createStudyRouter } from '../../server/study/studyEngine.ts';
import { createDevRouter } from '../../server/dev/devEngine.ts';
import { createBusinessRouter } from '../../server/business/businessEngine.ts';
import { createHealthRouter } from '../../server/health/healthEngine.ts';
import { createObjectivesRouter } from '../../server/objectives/objectivesEngine.ts';
import { createRpgRouter } from '../../server/rpg/rpgEngine.ts';
import { createDiscoveryRouter } from '../../server/orion/discovery/discoveryEngine.ts';
import { createCommandCenterRouter } from '../../server/commandCenter/commandCenterEngine.ts';

const PG_URL = process.env.MCP_TEST_DATABASE_URL || process.env.DATABASE_URL;
const API_KEY = 'v3-pg16-e2e-test-key';

function assertLocalSyntheticDatabase(rawUrl: string): void {
  const connection = new URL(rawUrl);
  assert.ok(
    ['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname),
    'only a local synthetic database is permitted',
  );
  assert.equal(connection.pathname, '/meta_mcp_test', 'dedicated synthetic database required');
}

async function startHttpApp(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      const disposeMcp = app.locals.disposeMcp as (() => Promise<void>) | undefined;
      if (disposeMcp) {
        await disposeMcp();
      }
    },
  };
}

async function withIsolatedPgSchema(
  fn: (ctx: { pool: pg.Pool; schema: string }) => Promise<void>,
): Promise<void> {
  assert.ok(PG_URL, 'DATABASE_URL / MCP_TEST_DATABASE_URL must be configured');
  assertLocalSyntheticDatabase(PG_URL);
  const schema = `v3_e2e_${crypto.randomBytes(6).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: PG_URL });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({
    connectionString: PG_URL,
    options: `-c search_path=${schema}`,
  });
  try {
    await fn({ pool, schema });
  } finally {
    await pool.end();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
}

const authHeaders = () => ({
  'Content-Type': 'application/json',
  'x-meta-api-key': API_KEY,
});

test('fail-closed: createDomainStateAccessor and HTTP routes reject production without PostgreSQL bridge', async () => {
  const accessor = createDomainStateAccessor(
    'finance',
    'meta-finance.json',
    () => ({ accounts: [], transactions: [], budgets: [], goals: [] }),
    { bridge: null, env: { NODE_ENV: 'production' } },
  );

  await assert.rejects(
    () => accessor.load('owner'),
    (err: unknown) => err instanceof ProductionPersistenceRequiredError,
  );
  await assert.rejects(
    () => accessor.mutate('owner', () => true),
    (err: unknown) => err instanceof ProductionPersistenceRequiredError,
  );

  const app = await createMetaApp({
    enableViteDev: false,
    mcpInMemory: true,
    env: {
      NODE_ENV: 'production',
      META_API_KEY: API_KEY,
    },
  });
  const srv = await startHttpApp(app);
  try {
    const res = await fetch(`${srv.baseUrl}/api/finance/summary`, {
      headers: authHeaders(),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { ok: boolean; code?: string };
    assert.equal(body.ok, false);
    assert.equal(body.code, 'PRODUCTION_DATABASE_URL_REQUIRED');
  } finally {
    await srv.close();
  }
});

test(
  'PG16 E2E: full HTTP CRUD + restart durability + Command Center + cross-account isolation across all 9 routers',
  { skip: !PG_URL },
  async () => {
    await withIsolatedPgSchema(async ({ pool }) => {
      const alpha = 'acc_alpha';
      const beta = 'acc_beta';

      // === Instance 1 ===
      const app1 = await createMetaApp({
        enableViteDev: false,
        mcpInMemory: true,
        v3PgPool: pool as unknown as PgPoolLike,
        env: {
          NODE_ENV: 'production',
          META_API_KEY: API_KEY,
          INTEGRATION_TOKEN_KEY: 'pg16-e2e-integration-vault-key-0123456789',
        },
      });
      const srv1 = await startHttpApp(app1);
      const u1 = (p: string) => `${srv1.baseUrl}${p}`;

      let financeTxId = '';
      let financeGoalId = '';
      let studySubjectId = '';
      let dueCardId = '';
      let futureCardId = '';
      let activeProjectId = '';
      let blockedTaskId = '';
      let leadId = '';
      let subId = '';
      let workoutId = '';
      let objectiveId = '';
      let confirmedEntryId = '';

      try {
        // 1) FINANCE
        const accCheckRes = await fetch(u1('/api/finance/accounts'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            id: 'w_main',
            name: 'Conta Principal',
            type: 'checking',
            openingBalanceCents: 100000,
          }),
        });
        assert.equal(accCheckRes.status, 201);

        const txCreateRes = await fetch(u1('/api/finance/transactions'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            walletId: 'w_main',
            kind: 'income',
            amountCents: 300000,
            description: 'Consultoria Inicial',
            category: 'Projetos',
            date: '2026-12-10',
          }),
        });
        assert.equal(txCreateRes.status, 201);
        const txCreated = (await txCreateRes.json()) as { transaction: { id: string } };
        financeTxId = txCreated.transaction.id;

        const txPatchRes = await fetch(u1(`/api/finance/transactions/${financeTxId}`), {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            amountCents: 350000,
            description: 'Consultoria Atualizada',
          }),
        });
        assert.equal(txPatchRes.status, 200);
        const txPatched = (await txPatchRes.json()) as { transaction: { amountCents: number; description: string } };
        assert.equal(txPatched.transaction.amountCents, 350000);
        assert.equal(txPatched.transaction.description, 'Consultoria Atualizada');

        // Temp tx to verify DELETE
        const txTmpRes = await fetch(u1('/api/finance/transactions'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            walletId: 'w_main',
            kind: 'expense',
            amountCents: 5000,
            description: 'Descartável',
            category: 'Testes',
          }),
        });
        const txTmp = (await txTmpRes.json()) as { transaction: { id: string } };
        const txDelRes = await fetch(u1(`/api/finance/transactions/${txTmp.transaction.id}?accountId=${alpha}`), {
          method: 'DELETE',
          headers: authHeaders(),
        });
        assert.equal(txDelRes.status, 200);

        const budgetRes = await fetch(u1('/api/finance/budgets'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            category: 'Projetos',
            month: '2026-12',
            limitCents: 50000,
          }),
        });
        assert.equal(budgetRes.status, 201);

        const goalRes = await fetch(u1('/api/finance/goals'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            name: 'Servidor Home Lab',
            category: 'home_lab',
            targetCents: 400000,
            savedCents: 100000,
            monthlyContributionCents: 50000,
            priority: 'high',
          }),
        });
        assert.equal(goalRes.status, 201);
        financeGoalId = ((await goalRes.json()) as { goal: { id: string } }).goal.id;

        const simRes = await fetch(u1('/api/finance/goals/simulate'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            goalId: financeGoalId,
            months: 12,
            scenario: 'base',
          }),
        });
        assert.equal(simRes.status, 200);
        const simBody = (await simRes.json()) as { projection: { reached: boolean; nature: string } };
        assert.equal(simBody.projection.reached, true);
        assert.equal(simBody.projection.nature, 'simulated');

        const csvRes = await fetch(u1(`/api/finance/export?accountId=${alpha}&format=csv`), {
          headers: authHeaders(),
        });
        assert.equal(csvRes.status, 200);
        const csvText = await csvRes.text();
        assert.ok(csvText.includes('Consultoria Atualizada'));

        // 2) STUDY
        const subj1Res = await fetch(u1('/api/study/subjects'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, name: 'Sistemas Distribuídos', weeklyMinutesGoal: 240 }),
        });
        assert.equal(subj1Res.status, 201);
        studySubjectId = ((await subj1Res.json()) as { subject: { id: string } }).subject.id;

        const subjTmpRes = await fetch(u1('/api/study/subjects'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, name: 'Disciplina Temporária' }),
        });
        const subjTmpId = ((await subjTmpRes.json()) as { subject: { id: string } }).subject.id;
        assert.equal(
          (await fetch(u1(`/api/study/subjects/${subjTmpId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const dueCardRes = await fetch(u1('/api/study/flashcards'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            subjectId: studySubjectId,
            deck: 'PG16',
            front: 'O que é MVCC?',
            back: 'Multi-Version Concurrency Control',
            nextReviewAt: new Date(Date.now() - 60_000).toISOString(),
          }),
        });
        assert.equal(dueCardRes.status, 201);
        dueCardId = ((await dueCardRes.json()) as { card: { id: string } }).card.id;

        const futureCardRes = await fetch(u1('/api/study/flashcards'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            subjectId: studySubjectId,
            deck: 'PG16',
            front: 'O que é WAL?',
            back: 'Write-Ahead Logging',
            nextReviewAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          }),
        });
        assert.equal(futureCardRes.status, 201);
        futureCardId = ((await futureCardRes.json()) as { card: { id: string } }).card.id;

        const tmpCardRes = await fetch(u1('/api/study/flashcards'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, front: 'Temp', back: 'Delete me' }),
        });
        const tmpCardId = ((await tmpCardRes.json()) as { card: { id: string } }).card.id;
        assert.equal(
          (await fetch(u1(`/api/study/flashcards/${tmpCardId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const sessRes = await fetch(u1('/api/study/sessions'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            subjectId: studySubjectId,
            date: '2026-12-27',
            startMinute: 19 * 60,
            endMinute: 20 * 60,
            completed: true,
          }),
        });
        assert.equal(sessRes.status, 201);

        const conflictRes = await fetch(u1('/api/study/sessions/check-conflict'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            candidate: { date: '2026-12-27', startMinute: 19 * 60 + 30, endMinute: 20 * 60 + 30 },
          }),
        });
        assert.equal(conflictRes.status, 200);
        const conflictBody = (await conflictRes.json()) as { hasConflict: boolean; conflicts: string[] };
        assert.equal(conflictBody.hasConflict, true);
        assert.equal(conflictBody.conflicts.length, 1);

        const gradeRes = await fetch(u1('/api/study/grades/average'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            policy: 'weighted_average',
            entries: [
              { id: '1', label: 'P1', score: 9, weight: 2 },
              { id: '2', label: 'P2', score: 6, weight: 1 },
            ],
          }),
        });
        assert.equal(gradeRes.status, 200);
        assert.equal(((await gradeRes.json()) as { result: { average: number } }).result.average, 8);

        // 3) DEV
        const proj1Res = await fetch(u1('/api/dev/projects'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, name: 'META Core V3', stack: ['TypeScript', 'PostgreSQL'] }),
        });
        assert.equal(proj1Res.status, 201);
        activeProjectId = ((await proj1Res.json()) as { project: { id: string } }).project.id;

        const projPausedRes = await fetch(u1('/api/dev/projects'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, name: 'Projeto Pausado', stack: ['Rust'] }),
        });
        const pausedProjId = ((await projPausedRes.json()) as { project: { id: string } }).project.id;
        assert.equal(
          (
            await fetch(u1(`/api/dev/projects/${pausedProjId}`), {
              method: 'PATCH',
              headers: authHeaders(),
              body: JSON.stringify({ accountId: alpha, status: 'paused' }),
            })
          ).status,
          200,
        );

        const projDelRes = await fetch(u1('/api/dev/projects'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, name: 'Projeto Descartado' }),
        });
        const delProjId = ((await projDelRes.json()) as { project: { id: string } }).project.id;
        assert.equal(
          (await fetch(u1(`/api/dev/projects/${delProjId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const task1Res = await fetch(u1('/api/dev/tasks'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            projectId: activeProjectId,
            title: 'Corrigir migração PG16',
            kind: 'bug',
            status: 'blocked',
            priority: 'high',
          }),
        });
        assert.equal(task1Res.status, 201);
        blockedTaskId = ((await task1Res.json()) as { task: { id: string } }).task.id;

        const task2Res = await fetch(u1('/api/dev/tasks'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            projectId: activeProjectId,
            title: 'Task temporária',
            kind: 'feature',
            status: 'backlog',
          }),
        });
        const task2Id = ((await task2Res.json()) as { task: { id: string } }).task.id;
        assert.equal(
          (
            await fetch(u1(`/api/dev/tasks/${task2Id}`), {
              method: 'PATCH',
              headers: authHeaders(),
              body: JSON.stringify({ accountId: alpha, status: 'done' }),
            })
          ).status,
          200,
        );
        assert.equal(
          (await fetch(u1(`/api/dev/tasks/${task2Id}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const aiSessRes = await fetch(u1('/api/dev/ai-sessions'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            projectId: activeProjectId,
            tool: 'antigravity',
            objective: 'Conectar roteadores ao PG16',
            nextAction: 'Validar testes E2E',
            durationMinutes: 45,
          }),
        });
        assert.equal(aiSessRes.status, 201);

        const handoffRes = await fetch(u1(`/api/dev/projects/${activeProjectId}/handoff?accountId=${alpha}`), {
          headers: authHeaders(),
        });
        assert.equal(handoffRes.status, 200);
        assert.ok(((await handoffRes.json()) as { handoff: string }).handoff.includes('META Core V3'));

        // 4) BUSINESS
        const lead1Res = await fetch(u1('/api/business/leads'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            name: 'Clínica Exemplo',
            stage: 'lead',
            priority: 'high',
            estimatedValueCents: 300000,
          }),
        });
        assert.equal(lead1Res.status, 201);
        leadId = ((await lead1Res.json()) as { lead: { id: string } }).lead.id;

        const leadPatchRes = await fetch(u1(`/api/business/leads/${leadId}`), {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, stage: 'proposal' }),
        });
        assert.equal(leadPatchRes.status, 200);
        assert.equal(((await leadPatchRes.json()) as { lead: { stage: string } }).lead.stage, 'proposal');

        const leadTmpRes = await fetch(u1('/api/business/leads'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, name: 'Lead Temporário' }),
        });
        const leadTmpId = ((await leadTmpRes.json()) as { lead: { id: string } }).lead.id;
        assert.equal(
          (await fetch(u1(`/api/business/leads/${leadTmpId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const sub1Res = await fetch(u1('/api/business/subscriptions'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            clientId: 'cli_meta',
            currency: 'BRL',
            monthlyCents: 150000,
            setupFeeCents: 200000,
            revenueStatus: 'received',
          }),
        });
        assert.equal(sub1Res.status, 201);
        subId = ((await sub1Res.json()) as { subscription: { id: string } }).subscription.id;

        const subPatchRes = await fetch(u1(`/api/business/subscriptions/${subId}`), {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, monthlyCents: 180000 }),
        });
        assert.equal(subPatchRes.status, 200);
        assert.equal(((await subPatchRes.json()) as { subscription: { monthlyCents: number } }).subscription.monthlyCents, 180000);

        const subTmpRes = await fetch(u1('/api/business/subscriptions'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, clientId: 'cli_tmp', monthlyCents: 10000 }),
        });
        const subTmpId = ((await subTmpRes.json()) as { subscription: { id: string } }).subscription.id;
        assert.equal(
          (await fetch(u1(`/api/business/subscriptions/${subTmpId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const sync1 = await fetch(u1(`/api/business/subscriptions/${subId}/sync-finance-preview`), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, month: '2026-12', confirm: true }),
        });
        assert.equal(sync1.status, 200);
        assert.equal(((await sync1.json()) as { alreadySynced: boolean }).alreadySynced, false);

        const sync2 = await fetch(u1(`/api/business/subscriptions/${subId}/sync-finance-preview`), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, month: '2026-12', confirm: true }),
        });
        assert.equal(((await sync2.json()) as { alreadySynced: boolean }).alreadySynced, true);

        // 5) HEALTH
        assert.equal(
          (
            await fetch(u1('/api/health-module/sleep'), {
              method: 'POST',
              headers: authHeaders(),
              body: JSON.stringify({ accountId: alpha, durationMinutes: 460, quality: 4 }),
            })
          ).status,
          201,
        );
        assert.equal(
          (
            await fetch(u1('/api/health-module/hydration'), {
              method: 'POST',
              headers: authHeaders(),
              body: JSON.stringify({ accountId: alpha, amountMl: 750 }),
            })
          ).status,
          201,
        );
        const wrk1Res = await fetch(u1('/api/health-module/workouts'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            title: 'Treino Força A',
            durationMinutes: 55,
            exercises: [{ name: 'Supino', sets: 4, reps: 8, loadKg: 60 }],
          }),
        });
        assert.equal(wrk1Res.status, 201);
        workoutId = ((await wrk1Res.json()) as { workout: { id: string } }).workout.id;

        const wrkTmpRes = await fetch(u1('/api/health-module/workouts'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, title: 'Treino Temp', durationMinutes: 20 }),
        });
        const wrkTmpId = ((await wrkTmpRes.json()) as { workout: { id: string } }).workout.id;
        assert.equal(
          (await fetch(u1(`/api/health-module/workouts/${wrkTmpId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const healthGoalsRes = await fetch(u1('/api/health-module/goals'), {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, dailyHydrationMl: 2500, weeklyWorkouts: 4 }),
        });
        assert.equal(healthGoalsRes.status, 200);
        assert.equal(((await healthGoalsRes.json()) as { goals: { dailyHydrationMl: number } }).goals.dailyHydrationMl, 2500);

        // 6) OBJECTIVES
        const obj1Res = await fetch(u1('/api/objectives'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            title: 'Lançar META 3.0',
            horizon: 'quarterly',
            priority: 'high',
            metricKind: 'quantity',
            currentValue: 4,
            targetValue: 10,
            linkedModule: 'dev',
          }),
        });
        assert.equal(obj1Res.status, 201);
        objectiveId = ((await obj1Res.json()) as { objective: { id: string } }).objective.id;

        const objPatchRes = await fetch(u1(`/api/objectives/${objectiveId}`), {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, title: 'Lançar META 3.0 PG16' }),
        });
        assert.equal(objPatchRes.status, 200);

        const objProgRes = await fetch(u1(`/api/objectives/${objectiveId}/progress`), {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, currentValue: 7 }),
        });
        assert.equal(objProgRes.status, 200);
        assert.equal(((await objProgRes.json()) as { objective: { progress: { percent: number } } }).objective.progress.percent, 70);

        const objTmpRes = await fetch(u1('/api/objectives'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, title: 'Objetivo Temporário' }),
        });
        const objTmpId = ((await objTmpRes.json()) as { objective: { id: string } }).objective.id;
        assert.equal(
          (await fetch(u1(`/api/objectives/${objTmpId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        // 7) RPG
        const xpRes1 = await fetch(u1('/api/rpg/xp'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, category: 'dev', xp: 260, idempotencyKey: 'pg16_e2e_1', reason: 'PG16 Integration' }),
        });
        assert.equal(xpRes1.status, 200);
        assert.equal(((await xpRes1.json()) as { profile: { level: number } }).profile.level, 2);

        const xpRes2 = await fetch(u1('/api/rpg/xp'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, category: 'dev', xp: 260, idempotencyKey: 'pg16_e2e_1', reason: 'Replay' }),
        });
        assert.equal(((await xpRes2.json()) as { deduplicated: boolean }).deduplicated, true);

        const rpgSetRes = await fetch(u1('/api/rpg/settings'), {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, gamificationEnabled: false }),
        });
        assert.equal(rpgSetRes.status, 200);
        assert.equal(((await rpgSetRes.json()) as { profile: { gamificationEnabled: boolean } }).profile.gamificationEnabled, false);

        // 8) DISCOVERY
        const discIntRes = await fetch(u1('/api/orion/discovery/interests'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, areas: ['development', 'ai'] }),
        });
        assert.equal(discIntRes.status, 200);

        const discEntry1Res = await fetch(u1('/api/orion/discovery/entries'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            kind: 'technical',
            label: 'PostgreSQL 16',
            summary: 'Banco relacional principal',
            confirmedByUser: true,
          }),
        });
        assert.equal(discEntry1Res.status, 201);
        confirmedEntryId = ((await discEntry1Res.json()) as { entry: { id: string } }).entry.id;

        const discInfRes = await fetch(u1('/api/orion/discovery/entries'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            accountId: alpha,
            kind: 'inference',
            label: 'Foco Noturno',
            summary: 'Preferência inferida pendente de revisão',
            confirmedByUser: false,
          }),
        });
        assert.equal(discInfRes.status, 201);

        const discTmpRes = await fetch(u1('/api/orion/discovery/entries'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, label: 'Remover Isto', summary: 'Temporário' }),
        });
        const discTmpId = ((await discTmpRes.json()) as { entry: { id: string } }).entry.id;
        assert.equal(
          (await fetch(u1(`/api/orion/discovery/entries/${discTmpId}?accountId=${alpha}`), { method: 'DELETE', headers: authHeaders() })).status,
          200,
        );

        const learnRes = await fetch(u1('/api/orion/discovery/learn-platform'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, platform: 'PostgreSQL' }),
        });
        assert.equal(learnRes.status, 503);

        // 9) COMMAND CENTER BEFORE REVIEWING DUE FLASHCARD
        const briefBeforeRes = await fetch(u1(`/api/command-center/briefing?accountId=${alpha}`), {
          headers: authHeaders(),
        });
        assert.equal(briefBeforeRes.status, 200);
        const briefBefore = (await briefBeforeRes.json()) as {
          source: string;
          recordedFacts: {
            dueFlashcardsCount: number;
            unconfirmedDiscoveryCount: number;
            activeProjectsCount: number;
            activeObjectivesCount: number;
            openLeadsCount: number;
            activeSubscriptionsCount: number;
            financeTransactionsCount: number;
            workoutsRecordedCount: number;
            prioritiesCount: number;
          };
        };
        assert.equal(briefBefore.source, 'postgresql_v3_bridge');
        assert.equal(briefBefore.recordedFacts.dueFlashcardsCount, 1, 'Only due flashcard counted, never future cards');
        assert.equal(briefBefore.recordedFacts.unconfirmedDiscoveryCount, 1);
        assert.equal(briefBefore.recordedFacts.activeProjectsCount, 1);
        assert.equal(briefBefore.recordedFacts.activeObjectivesCount, 1);
        assert.equal(briefBefore.recordedFacts.openLeadsCount, 1);
        assert.equal(briefBefore.recordedFacts.activeSubscriptionsCount, 1);
        assert.equal(briefBefore.recordedFacts.financeTransactionsCount, 1);
        assert.equal(briefBefore.recordedFacts.workoutsRecordedCount, 1);
        assert.equal(briefBefore.recordedFacts.prioritiesCount, 4);

        // Review the due flashcard -> nextReviewAt moves to +1 day -> dueFlashcardsCount becomes 0
        const reviewRes = await fetch(u1('/api/study/flashcards/review'), {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ accountId: alpha, cardId: dueCardId, quality: 5 }),
        });
        assert.equal(reviewRes.status, 200);

        const briefAfterReview = (await (
          await fetch(u1(`/api/command-center/briefing?accountId=${alpha}`), { headers: authHeaders() })
        ).json()) as { recordedFacts: { dueFlashcardsCount: number } };
        assert.equal(briefAfterReview.recordedFacts.dueFlashcardsCount, 0);
      } finally {
        await srv1.close();
      }

      // Verify PostgreSQL 16 actually persisted rows for ALL 8 domains!
      const pgRows = await pool.query<{ domain: string; revision: number }>(
        `SELECT domain, revision FROM v3_domain_records WHERE account_id = $1 ORDER BY domain ASC`,
        [alpha],
      );
      const persistedDomains = pgRows.rows.map((r) => r.domain).sort();
      assert.deepEqual(persistedDomains, [...V3_UNIFIED_DOMAINS].sort());

      // === Instance 2 (Fresh Server Restart Durability + Cross-Account Isolation) ===
      const app2 = await createMetaApp({
        enableViteDev: false,
        mcpInMemory: true,
        v3PgPool: pool as unknown as PgPoolLike,
        env: {
          NODE_ENV: 'production',
          META_API_KEY: API_KEY,
          INTEGRATION_TOKEN_KEY: 'pg16-e2e-integration-vault-key-0123456789',
        },
      });
      const srv2 = await startHttpApp(app2);
      const u2 = (p: string) => `${srv2.baseUrl}${p}`;

      try {
        // Verify alpha's data survived server restart across ALL 9 routers
        const fin2 = (await (await fetch(u2(`/api/finance/summary?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          summary: { realCashFlow: { incomeCents: number }; netWorthCents: number };
          transactions: Array<{ id: string }>;
          goals: Array<{ id: string }>;
        };
        assert.equal(fin2.summary.realCashFlow.incomeCents, 350000);
        assert.equal(fin2.summary.netWorthCents, 450000);
        assert.equal(fin2.transactions.length, 1);
        assert.equal(fin2.transactions[0].id, financeTxId);
        assert.equal(fin2.goals.length, 1);

        const study2 = (await (await fetch(u2(`/api/study/dashboard?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          subjects: Array<{ id: string }>;
          flashcards: Array<{ id: string }>;
          completedMinutes: number;
          retention: { dueCards: number; reviewedCards: number };
        };
        assert.equal(study2.subjects.length, 1);
        assert.equal(study2.subjects[0].id, studySubjectId);
        assert.equal(study2.flashcards.length, 2);
        assert.ok(study2.flashcards.some((f) => f.id === futureCardId));
        assert.equal(study2.completedMinutes, 60);
        assert.equal(study2.retention.dueCards, 0);
        assert.equal(study2.retention.reviewedCards, 1);

        const dev2 = (await (await fetch(u2(`/api/dev/dashboard?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          analytics: { activeProjects: number; blockedTasks: number; totalDevMinutes: number };
          tasks: Array<{ id: string }>;
        };
        assert.equal(dev2.analytics.activeProjects, 1);
        assert.equal(dev2.analytics.blockedTasks, 1);
        assert.equal(dev2.analytics.totalDevMinutes, 45);
        assert.equal(dev2.tasks[0].id, blockedTaskId);

        const biz2 = (await (await fetch(u2(`/api/business/dashboard?accountId=${alpha}&currency=BRL`), { headers: authHeaders() })).json()) as {
          metrics: { mrrCents: number; nonRecurringSetupCents: number; openPipelineCount: number };
          leads: Array<{ id: string; stage: string }>;
        };
        assert.equal(biz2.metrics.mrrCents, 180000);
        assert.equal(biz2.metrics.nonRecurringSetupCents, 200000);
        assert.equal(biz2.metrics.openPipelineCount, 1);
        assert.equal(biz2.leads[0].id, leadId);
        assert.equal(biz2.leads[0].stage, 'proposal');

        // Idempotency key survived restart
        const syncAfterRestart = (await (
          await fetch(u2(`/api/business/subscriptions/${subId}/sync-finance-preview`), {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ accountId: alpha, month: '2026-12', confirm: true }),
          })
        ).json()) as { alreadySynced: boolean };
        assert.equal(syncAfterRestart.alreadySynced, true);

        const health2 = (await (await fetch(u2(`/api/health-module/dashboard?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          analytics: { avgSleepMinutes: number; todayHydrationMl: number; workoutCount: number; goals: { dailyHydrationMl: number } };
          workouts: Array<{ id: string }>;
        };
        assert.equal(health2.analytics.avgSleepMinutes, 460);
        assert.equal(health2.analytics.todayHydrationMl, 750);
        assert.equal(health2.analytics.workoutCount, 1);
        assert.equal(health2.analytics.goals.dailyHydrationMl, 2500);
        assert.equal(health2.workouts[0].id, workoutId);

        const obj2 = (await (await fetch(u2(`/api/objectives?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          objectives: Array<{ id: string; title: string; progress: { percent: number } }>;
        };
        assert.equal(obj2.objectives.length, 1);
        assert.equal(obj2.objectives[0].id, objectiveId);
        assert.equal(obj2.objectives[0].title, 'Lançar META 3.0 PG16');
        assert.equal(obj2.objectives[0].progress.percent, 70);

        const rpg2 = (await (await fetch(u2(`/api/rpg/profile?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          profile: { totalXp: number; level: number; gamificationEnabled: boolean };
        };
        assert.equal(rpg2.profile.totalXp, 260);
        assert.equal(rpg2.profile.level, 2);
        assert.equal(rpg2.profile.gamificationEnabled, false);

        const disc2 = (await (await fetch(u2(`/api/orion/discovery/export?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          profile: { selectedAreas: string[]; entries: Array<{ id: string }> };
        };
        assert.deepEqual(disc2.profile.selectedAreas, ['development', 'ai']);
        assert.equal(disc2.profile.entries.length, 2);
        assert.ok(disc2.profile.entries.some((e) => e.id === confirmedEntryId));

        const brief2 = (await (await fetch(u2(`/api/command-center/briefing?accountId=${alpha}`), { headers: authHeaders() })).json()) as {
          source: string;
          recordedFacts: { activeProjectsCount: number; dueFlashcardsCount: number; prioritiesCount: number };
        };
        assert.equal(brief2.source, 'postgresql_v3_bridge');
        assert.equal(brief2.recordedFacts.activeProjectsCount, 1);
        assert.equal(brief2.recordedFacts.dueFlashcardsCount, 0);
        assert.equal(brief2.recordedFacts.prioritiesCount, 4);

        // === Cross-Account Isolation (beta sees ZERO of alpha's data and cannot mutate alpha's IDs) ===
        const finBeta = (await (await fetch(u2(`/api/finance/summary?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          transactions: unknown[];
        };
        assert.equal(finBeta.transactions.length, 0);

        const studyBeta = (await (await fetch(u2(`/api/study/dashboard?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          subjects: unknown[];
          flashcards: unknown[];
        };
        assert.equal(studyBeta.subjects.length, 0);
        assert.equal(studyBeta.flashcards.length, 0);

        const devBeta = (await (await fetch(u2(`/api/dev/dashboard?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          projects: unknown[];
        };
        assert.equal(devBeta.projects.length, 0);

        const bizBeta = (await (await fetch(u2(`/api/business/dashboard?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          leads: unknown[];
          subscriptions: unknown[];
        };
        assert.equal(bizBeta.leads.length, 0);
        assert.equal(bizBeta.subscriptions.length, 0);

        const healthBeta = (await (await fetch(u2(`/api/health-module/dashboard?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          workouts: unknown[];
        };
        assert.equal(healthBeta.workouts.length, 0);

        const objBeta = (await (await fetch(u2(`/api/objectives?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          objectives: unknown[];
        };
        assert.equal(objBeta.objectives.length, 0);

        const rpgBeta = (await (await fetch(u2(`/api/rpg/profile?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          profile: { totalXp: number };
        };
        assert.equal(rpgBeta.profile.totalXp, 0);

        const discBeta = (await (await fetch(u2(`/api/orion/discovery/profile?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          profile: { entries: unknown[] };
        };
        assert.equal(discBeta.profile.entries.length, 0);

        const briefBeta = (await (await fetch(u2(`/api/command-center/briefing?accountId=${beta}`), { headers: authHeaders() })).json()) as {
          recordedFacts: { activeProjectsCount: number; prioritiesCount: number; financeTransactionsCount: number };
        };
        assert.equal(briefBeta.recordedFacts.activeProjectsCount, 0);
        assert.equal(briefBeta.recordedFacts.prioritiesCount, 0);
        assert.equal(briefBeta.recordedFacts.financeTransactionsCount, 0);

        // Beta cannot delete alpha's records
        assert.equal(
          (await fetch(u2(`/api/finance/transactions/${financeTxId}?accountId=${beta}`), { method: 'DELETE', headers: authHeaders() })).status,
          404,
        );
        assert.equal(
          (await fetch(u2(`/api/objectives/${objectiveId}?accountId=${beta}`), { method: 'DELETE', headers: authHeaders() })).status,
          404,
        );
      } finally {
        await srv2.close();
      }

      // === Owner-session Cross-Account Spoofing Protection (403 across ALL 9 routers) ===
      const bridge = V3UnifiedApiBridge.fromEnv({ pool: pool as unknown as PgPoolLike, ownsPool: false });
      await bridge.migrate();
      const spoofApp = express();
      spoofApp.use(express.json());
      spoofApp.use((req, _res, next) => {
        (req as express.Request & { ownerSession?: { sub: string } }).ownerSession = { sub: 'owner_locked' };
        next();
      });
      const opts = { bridge };
      spoofApp.use('/api/finance', createFinanceRouter(opts));
      spoofApp.use('/api/study', createStudyRouter(opts));
      spoofApp.use('/api/dev', createDevRouter(opts));
      spoofApp.use('/api/business', createBusinessRouter(opts));
      spoofApp.use('/api/health-module', createHealthRouter(opts));
      spoofApp.use('/api/objectives', createObjectivesRouter(opts));
      spoofApp.use('/api/rpg', createRpgRouter(opts));
      spoofApp.use('/api/orion/discovery', createDiscoveryRouter(opts));
      spoofApp.use('/api/command-center', createCommandCenterRouter(opts));

      const spoofSrv = await startHttpApp(spoofApp);
      try {
        const spoofedGets = [
          '/api/finance/summary?accountId=acc_alpha',
          '/api/study/dashboard?accountId=acc_alpha',
          '/api/dev/dashboard?accountId=acc_alpha',
          '/api/business/dashboard?accountId=acc_alpha',
          '/api/health-module/dashboard?accountId=acc_alpha',
          '/api/objectives?accountId=acc_alpha',
          '/api/rpg/profile?accountId=acc_alpha',
          '/api/orion/discovery/profile?accountId=acc_alpha',
          '/api/command-center/briefing?accountId=acc_alpha',
        ];
        for (const ep of spoofedGets) {
          const res = await fetch(`${spoofSrv.baseUrl}${ep}`);
          assert.equal(res.status, 403, `Expected 403 cross-account spoofing block on ${ep}`);
        }
      } finally {
        await spoofSrv.close();
      }
    });
  },
);
