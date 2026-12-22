import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createMcpSubsystem } from '../../server/mcp/index';

async function startMcpServer() {
  let nowMs = Date.parse('2026-12-21T12:00:00.000Z');
  const mcp = createMcpSubsystem({
    inMemory: true,
    nowFn: () => nowMs,
    dedupTtlMs: 60_000,
  });
  await mcp.init();

  const app = express();
  app.use(express.json());
  app.use('/mcp', mcp.mcpRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to start MCP test server');

  return {
    mcp,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    advanceMs: (delta: number) => {
      nowMs += delta;
    },
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await mcp.dispose();
    },
  };
}

async function rpcToolCall(params: {
  baseUrl: string;
  token: string;
  toolName: string;
  args: Record<string, unknown>;
  idempotencyKey?: string;
}) {
  const res = await fetch(`${params.baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.token}`,
      ...(params.idempotencyKey ? { 'Idempotency-Key': params.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: params.toolName,
        arguments: params.args,
      },
    }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    result: { isError?: boolean; content: Array<{ text: string }> };
  };
  return JSON.parse(body.result.content[0].text) as Record<string, unknown>;
}

test('MCP runtime deduplication blocks duplicate mutating HITL & ALLOW calls across agents while allowing read-only calls', async () => {
  const srv = await startMcpServer();
  try {
    const tokenA = srv.mcp.tokenService.createToken({
      label: 'Claude-Desktop',
      scopes: ['routine:read', 'routine:write', 'memory:write'],
    });
    const tokenB = srv.mcp.tokenService.createToken({
      label: 'Codex-CLI',
      scopes: ['routine:read', 'routine:write', 'memory:write'],
    });

    // 1. Mutating tool under default ASK policy: Agent A enqueues HITL approval
    const firstAsk = await rpcToolCall({
      baseUrl: srv.baseUrl,
      token: tokenA.token,
      toolName: 'meta_create_missions',
      args: { items: [{ title: 'Revisar arquitetura V3', date: '2026-12-22', startTime: '09:00' }] },
    });
    assert.equal(firstAsk.status, 'pending_approval');
    assert.equal(srv.mcp.approvalQueue.list('pending').length, 1);

    // 2. Agent B submits exact same logical payload (different key order) -> deduplicated without creating second approval!
    const dupAsk = await rpcToolCall({
      baseUrl: srv.baseUrl,
      token: tokenB.token,
      toolName: 'meta_create_missions',
      args: { items: [{ startTime: '09:00', date: '2026-12-22', title: 'Revisar arquitetura V3' }] },
    });
    assert.equal(dupAsk.status, 'deduplicated');
    assert.equal(dupAsk.deduplicated, true);
    assert.equal(dupAsk.originalAgentId, 'Claude-Desktop');
    assert.equal(srv.mcp.approvalQueue.list('pending').length, 1);

    // 3. Mutating tool under ALLOW policy with explicit Idempotency-Key header
    srv.mcp.policyEngine.updatePolicies({ policies: { memory_write: 'allow' } });
    const firstAllow = await rpcToolCall({
      baseUrl: srv.baseUrl,
      token: tokenA.token,
      toolName: 'meta_memory_save',
      args: { content: 'Prefiro revisar finanças domingo às 18h', category: 'preferencia' },
      idempotencyKey: 'mem-sync-001',
    });
    assert.equal(firstAllow.status, 'executed');

    const dupAllow = await rpcToolCall({
      baseUrl: srv.baseUrl,
      token: tokenB.token,
      toolName: 'meta_memory_save',
      args: { content: 'Texto diferente mas mesma chave', category: 'preferencia' },
      idempotencyKey: 'mem-sync-001',
    });
    assert.equal(dupAllow.status, 'deduplicated');
    assert.equal(dupAllow.originalAgentId, 'Claude-Desktop');

    // 4. Read-only tools are NEVER deduplicated
    const read1 = await rpcToolCall({
      baseUrl: srv.baseUrl,
      token: tokenA.token,
      toolName: 'meta_list_missions',
      args: {},
    });
    const read2 = await rpcToolCall({
      baseUrl: srv.baseUrl,
      token: tokenA.token,
      toolName: 'meta_list_missions',
      args: {},
    });
    assert.notEqual(read1.status, 'deduplicated');
    assert.notEqual(read2.status, 'deduplicated');

    // 5. After TTL expires, the same action can execute again
    srv.advanceMs(61_000);
    const afterTtl = await rpcToolCall({
      baseUrl: srv.baseUrl,
      token: tokenA.token,
      toolName: 'meta_memory_save',
      args: { content: 'Prefiro revisar finanças domingo às 18h', category: 'preferencia' },
      idempotencyKey: 'mem-sync-001',
    });
    assert.equal(afterTtl.status, 'executed');
  } finally {
    await srv.close();
  }
});
