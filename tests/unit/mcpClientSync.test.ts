import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMcpWorkspacePayload,
  buildMuseAiConfigSnippet,
  reconcileMcpPendingOps,
  type McpClientPendingOp,
} from '../../src/services/mcpService';
import { createNewUserInitialState } from '../../src/utils/seedData';

test('buildMcpWorkspacePayload maps AppState, Google Calendar events, and opaque session handle', () => {
  const base = createNewUserInitialState(new Date('2026-12-11T12:00:00Z'));
  base.profile.name = 'Gustavo';
  base.totalXp = 420;
  base.coins = 85;

  const payload = buildMcpWorkspacePayload(base, {
    calendarEvents: [
      {
        id: 'ev-1',
        summary: 'Standup META',
        date: '2026-12-11',
        startTime: '10:00',
        endTime: '10:30',
        canEdit: true,
      },
    ],
    googleConnected: true,
    googleUserEmail: 'gustavo@example.com',
    googleSessionHandle: 'sealed-handle-abc',
    timezone: 'America/Sao_Paulo',
  });

  assert.equal(payload.profile.name, 'Gustavo');
  assert.equal(payload.totalXp, 420);
  assert.equal(payload.coins, 85);
  assert.equal(payload.googleConnected, true);
  assert.equal(payload.googleUserEmail, 'gustavo@example.com');
  assert.equal(payload.googleSessionHandle, 'sealed-handle-abc');
  assert.equal(payload.calendarEvents.length, 1);
  assert.equal(payload.calendarEvents[0].summary, 'Standup META');
  assert.equal(payload.timezone, 'America/Sao_Paulo');
});

test('reconcileMcpPendingOps applies workspace_patch, preserves reward subtitles, and collects ackOpIds', () => {
  const base = createNewUserInitialState(new Date('2026-12-11T12:00:00Z'));
  base.rewards = [
    {
      id: 'rew-1',
      title: 'Café especial',
      subtitle: 'Pausa merecida',
      cost: 30,
      icon: 'sparkles',
    },
  ];

  const ops: McpClientPendingOp[] = [
    {
      id: 'op-1',
      auditLogId: 'log-1',
      createdAt: '2026-12-11T15:00:00Z',
      summary: '1 missão criada via MCP',
      kind: 'workspace_patch',
      workspacePatch: {
        missions: [
          {
            id: 'm-mcp-1',
            title: 'Revisar arquitetura MCP',
            attributeId: base.attributes[0]?.id || 'attr-1',
            date: '2026-12-11',
            time: '16:00',
            durationMin: 50,
            difficulty: 'M',
            xp: 45,
            coins: 20,
            completed: false,
          },
        ],
        rewards: [{ id: 'rew-1', title: 'Café especial', cost: 35, icon: 'sparkles' }],
        totalXp: 510,
        coins: 120,
      },
    },
    {
      id: 'op-2',
      auditLogId: 'log-2',
      createdAt: '2026-12-11T15:01:00Z',
      summary: 'Memória adicionada',
      kind: 'memory_patch',
      memoryPatch: {
        memories: [
          {
            id: 'mem-1',
            content: 'Prefiro foco profundo das 20h às 22h',
            category: 'rotina',
            source: 'orion',
            createdAt: '2026-12-11T15:01:00Z',
          },
        ],
      },
    },
    {
      id: 'op-3',
      auditLogId: 'log-3',
      createdAt: '2026-12-11T15:02:00Z',
      summary: 'Evento criado no Google Calendar',
      kind: 'calendar_mutation',
    },
  ];

  const result = reconcileMcpPendingOps(base, ops);
  assert.equal(result.changed, true);
  assert.deepEqual(result.appliedOpIds, ['op-1', 'op-2', 'op-3']);
  assert.equal(result.calendarRefreshNeeded, true);
  assert.equal(result.nextState.missions.length, 1);
  assert.equal(result.nextState.missions[0].title, 'Revisar arquitetura MCP');
  assert.equal(result.nextState.rewards[0].subtitle, 'Pausa merecida');
  assert.equal(result.nextState.rewards[0].cost, 35);
  assert.equal(result.nextState.totalXp, 510);
  assert.equal(result.nextState.coins, 120);
  assert.equal(result.nextState.orionMemories?.length, 1);
  assert.equal(result.nextState.orionMemories?.[0].content, 'Prefiro foco profundo das 20h às 22h');
});

test('reconcileMcpPendingOps is a safe no-op for empty arrays', () => {
  const base = createNewUserInitialState(new Date('2026-12-11T12:00:00Z'));
  const result = reconcileMcpPendingOps(base, []);
  assert.equal(result.changed, false);
  assert.deepEqual(result.appliedOpIds, []);
  assert.equal(result.nextState, base);
});

test('buildMuseAiConfigSnippet emits valid Streamable HTTP JSON with Bearer Authorization', () => {
  const raw = buildMuseAiConfigSnippet('https://meta.example.com/mcp', 'meta_mcp_test_secret');
  const parsed = JSON.parse(raw) as {
    name: string;
    transport: string;
    url: string;
    headers: { Authorization: string };
  };
  assert.equal(parsed.name, 'META');
  assert.equal(parsed.transport, 'streamable-http');
  assert.equal(parsed.url, 'https://meta.example.com/mcp');
  assert.equal(parsed.headers.Authorization, 'Bearer meta_mcp_test_secret');
});
