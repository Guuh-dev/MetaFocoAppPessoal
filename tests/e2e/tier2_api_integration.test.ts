import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  startEphemeralServer,
  type EphemeralServerHandle,
} from './helpers/ephemeral_server.ts';

const TEST_API_KEY = 'contract-test-api-key';
let serverHandle: EphemeralServerHandle | null = null;

before(async () => {
  serverHandle = await startEphemeralServer({ apiKey: TEST_API_KEY });
});

after(async () => {
  if (serverHandle) {
    await serverHandle.stop();
    serverHandle = null;
  }
});

function getBaseUrl(): string {
  assert.ok(serverHandle, 'Ephemeral test server must be running');
  assert.notEqual(serverHandle.port, 3000, 'Must never touch port 3000');
  return serverHandle.baseUrl;
}

test('T2-API-01: GET /api/health returns 200 JSON with ok:true and boolean aiConfigured', async () => {
  const res = await fetch(`${getBaseUrl()}/api/health`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok?: unknown; aiConfigured?: unknown };
  assert.equal(body.ok, true);
  assert.equal(typeof body.aiConfigured, 'boolean');
});

test('T2-API-02: GET / serves HTML with #111312 dark theme-color and inline anti-FOUC script', async () => {
  const res = await fetch(`${getBaseUrl()}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<meta\s+name="theme-color"\s+content="#111312"\s*\/?>/i);
  assert.match(html, /prefers-color-scheme:\s*light/);
  assert.match(html, /data-theme/);
});

test('T2-API-03: POST /api/ai/chat rejects invalid payloads (empty messages or missing todayDate) with 400 or 503 JSON', async () => {
  const res = await fetch(`${getBaseUrl()}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({ messages: [], todayDate: '2026-12-03' }),
  });
  // When AI key is configured, invalid payload must fail validation with 400.
  // When AI key is absent in environment, 503 fail-closed JSON is also valid.
  assert.ok(res.status === 400 || res.status === 503, `Unexpected status ${res.status}`);
  const data = (await res.json()) as { error?: unknown };
  assert.equal(typeof data.error, 'string');
  assert.ok(typeof data.error === 'string' && data.error.length > 0);
});

test('T2-API-04: POST /api/ai/plan rejects missing mode/todayDate with 400 or 503 JSON', async () => {
  const res = await fetch(`${getBaseUrl()}/api/ai/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({ objective: 'Sem data' }),
  });
  assert.ok(res.status === 400 || res.status === 503, `Unexpected status ${res.status}`);
  const data = (await res.json()) as { error?: unknown };
  assert.equal(typeof data.error, 'string');
});

test('T2-API-05: POST /api/ai/chat accepts userProfession, userPrimaryGoal, weeklyReviewReminderEnabled without 400 schema failure', async () => {
  const serverSource = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
  const chatSlice = serverSource.slice(serverSource.indexOf("app.post('/api/ai/chat'"));
  assert.ok(
    /userProfession/.test(chatSlice),
    'server.ts /api/ai/chat must read and wire userProfession into Orion context',
  );
  assert.ok(
    /userPrimaryGoal/.test(chatSlice),
    'server.ts /api/ai/chat must read and wire userPrimaryGoal into Orion context',
  );

  const res = await fetch(`${getBaseUrl()}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'Responda apenas OK em uma palavra.' }],
      preferredMode: 'geral',
      userName: 'Teste E2E',
      userProfession: 'Docente',
      userPrimaryGoal: 'Criar curso de Python',
      weeklyReviewReminderEnabled: true,
      todayDate: '2026-12-03',
      currentTime: '14:00',
    }),
  });
  assert.notEqual(res.status, 400, 'Must not fail schema validation with 400');
  assert.notEqual(res.status, 500, 'Must not crash with unhandled 500');
  const data = (await res.json()) as Record<string, unknown>;
  assert.equal(typeof data, 'object');
  assert.ok('resposta' in data || 'error' in data);
});

test('T2-API-06: POST /api/ai/plan accepts userProfession, userPrimaryGoal, weeklyReviewReminderEnabled without 400 schema failure', async () => {
  const serverSource = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
  const planSlice = serverSource.slice(
    serverSource.indexOf("app.post('/api/ai/plan'"),
    serverSource.indexOf("app.post('/api/ai/chat'"),
  );
  assert.ok(
    /userProfession/.test(planSlice),
    'server.ts /api/ai/plan must read and wire userProfession into planner context',
  );
  assert.ok(
    /userPrimaryGoal/.test(planSlice),
    'server.ts /api/ai/plan must read and wire userPrimaryGoal into planner context',
  );

  const res = await fetch(`${getBaseUrl()}/api/ai/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({
      mode: 'goal',
      objective: 'Criar curso de Python',
      userProfession: 'Docente',
      userPrimaryGoal: 'Criar curso de Python',
      weeklyReviewReminderEnabled: true,
      todayDate: '2026-12-03',
      currentTime: '14:00',
      attributes: ['Estudo', 'Projetos'],
      freeWindows: [{ day: 'Segunda', start: '19:00', end: '21:00' }],
    }),
  });
  assert.notEqual(res.status, 400, 'Must not fail schema validation with 400');
  assert.notEqual(res.status, 500, 'Must not crash with unhandled 500');
  const data = (await res.json()) as Record<string, unknown>;
  assert.ok('missoes' in data || 'error' in data);
});

test('T2-API-07: POST /api/ai/chat remains backward-compatible when optional onboarding fields are omitted', async () => {
  const res = await fetch(`${getBaseUrl()}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'Oi' }],
      preferredMode: 'geral',
      todayDate: '2026-12-03',
    }),
  });
  assert.notEqual(res.status, 400);
  assert.notEqual(res.status, 500);
  const data = (await res.json()) as Record<string, unknown>;
  assert.ok('resposta' in data || 'error' in data);
});

test('T2-API-08: POST /api/ai/plan remains backward-compatible when optional onboarding fields are omitted', async () => {
  const res = await fetch(`${getBaseUrl()}/api/ai/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({
      mode: 'goal',
      objective: 'Organizar semana',
      todayDate: '2026-12-03',
    }),
  });
  assert.notEqual(res.status, 400);
  assert.notEqual(res.status, 500);
  const data = (await res.json()) as Record<string, unknown>;
  assert.ok('missoes' in data || 'error' in data);
});

test('T2-API-09: GET /api/tools/web-search returns 400 when q query param is missing', async () => {
  const res = await fetch(`${getBaseUrl()}/api/tools/web-search`, { headers: { Authorization: `Bearer ${TEST_API_KEY}` } });
  assert.equal(res.status, 400);
  const data = (await res.json()) as { error?: unknown };
  assert.equal(typeof data.error, 'string');
});

test('T2-API-10: legacy POST /api/whatsapp/send is retired (410) and points to official Cloud API', async () => {
  const res = await fetch(`${getBaseUrl()}/api/whatsapp/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({ to: '123' }),
  });
  assert.equal(res.status, 410);
  const data = (await res.json()) as { error?: unknown; code?: unknown; officialEndpoint?: unknown };
  assert.equal(typeof data.error, 'string');
  assert.equal(data.code, 'UNOFFICIAL_WHATSAPP_RETIRED');
  assert.equal(data.officialEndpoint, '/api/integrations/whatsapp');
});

test('T2-API-11: POST /api/ai/chat accepts conversationId, tiered memories, freeWindows and appSummary without schema failure', async () => {
  const res = await fetch(`${getBaseUrl()}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_API_KEY}` },
    body: JSON.stringify({
      conversationId: 'contract-conv-246',
      messages: [{ role: 'user', content: 'Oi Orion' }],
      preferredMode: 'geral',
      todayDate: '2026-12-10',
      currentTime: '18:00',
      memories: [
        {
          content: 'Prefere blocos de 50/10 min à noite',
          category: 'preferencia',
          layer: 'procedural',
        },
      ],
      freeWindows: [
        { dayOfWeek: 4, day: 'Quinta-feira', enabled: true, start: '19:00', end: '22:00' },
      ],
      appSummary: {
        weeklyCompletionPercent: 78,
        weeklyCompletedMissions: 11,
        weeklyTotalMissions: 14,
        weeklyFocusMinutes: 280,
      },
    }),
  });
  assert.notEqual(res.status, 400, 'Must not fail schema validation with 400');
  assert.notEqual(res.status, 500, 'Must not crash with unhandled 500');
  const data = (await res.json()) as Record<string, unknown>;
  assert.ok('resposta' in data || 'error' in data);
});

