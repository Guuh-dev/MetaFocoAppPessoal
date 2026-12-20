import { ALL_MCP_SCOPES } from '../../server/mcp/types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';

async function startTestServer(options?: Parameters<typeof createMetaApp>[0]) {
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    ...options,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind test HTTP server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function rpcCall(
  baseUrl: string,
  bearerToken: string,
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${bearerToken}`,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  return { status: res.status, headers: res.headers, json };
}

test('MCP Streamable HTTP end-to-end: initialize, tools/list, resources/read, HITL ask -> approve -> execute -> undo', async () => {
  // Anchor at 22:30 America/Sao_Paulo on 2026-12-11 (2026-12-12T01:30:00Z)
  const fixedNow = Date.parse('2026-12-12T01:30:00.000Z');
  const apiKey = 'meta_test_admin_key_12345';
  const srv = await startTestServer({
    env: { META_API_KEY: apiKey, NODE_ENV: 'test' },
    nowFn: () => fixedNow,
  });

  try {
    // 1. Sync initial workspace from META app
    const syncRes = await fetch(`${srv.baseUrl}/api/mcp/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        workspace: {
          timezone: 'America/Sao_Paulo',
          totalXp: 200,
          coins: 90,
          attributes: [
            { id: 'attr-foco', name: 'Foco', color: 'lavender', icon: 'target', xp: 100 },
          ],
          missions: [
            {
              id: 'm-existing',
              title: 'Estudar TypeScript',
              attributeId: 'attr-foco',
              date: '2026-12-11',
              time: '19:00',
              durationMin: 45,
              difficulty: 'G',
              xp: 70,
              coins: 40,
              completed: false,
            },
          ],
          habits: [
            {
              id: 'h-water',
              title: 'Hidratação & Pausas Ativas',
              attributeId: 'attr-foco',
              color: 'sage',
              icon: 'heart',
              completedDates: [],
            },
          ],
          orionMemories: [
            {
              id: 'mem-1',
              content: 'Prefere blocos de 50 minutos à noite',
              category: 'preferencia',
              source: 'usuario',
              createdAt: '2026-12-10T12:00:00.000Z',
            },
          ],
        },
      }),
    });
    assert.equal(syncRes.status, 200);

    // 2. Mint an MCP Bearer token via /api/mcp/tokens
    const tokenRes = await fetch(`${srv.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ label: 'Muse AI', scopes: [...ALL_MCP_SCOPES] }),
    });
    assert.equal(tokenRes.status, 201);
    const tokenBody = (await tokenRes.json()) as { token: string; record: { id: string } };
    const mcpToken = tokenBody.token;
    assert.ok(mcpToken.startsWith('meta_mcp_'));

    // 3. MCP initialize & notifications/initialized
    const init = await rpcCall(srv.baseUrl, mcpToken, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', clientInfo: { name: 'Muse AI', version: '1.0' } },
    });
    assert.equal(init.status, 200);
    assert.equal(init.json.result.protocolVersion, '2025-03-26');
    const sessionId = init.headers.get('mcp-session-id');
    assert.ok(sessionId);

    const notif = await rpcCall(
      srv.baseUrl,
      mcpToken,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { 'Mcp-Session-Id': sessionId! },
    );
    assert.equal(notif.status, 202);

    // 4. List tools and resources
    const toolsList = await rpcCall(srv.baseUrl, mcpToken, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });
    assert.equal(toolsList.status, 200);
    assert.ok(toolsList.json.result.tools.length >= 18);

    const resRead = await rpcCall(srv.baseUrl, mcpToken, {
      jsonrpc: '2.0',
      id: 3,
      method: 'resources/read',
      params: { uri: 'meta://today' },
    });
    assert.equal(resRead.status, 200);
    const todayResource = JSON.parse(resRead.json.result.contents[0].text);
    assert.equal(todayResource.date, '2026-12-11');
    assert.equal(todayResource.missionsToday.length, 1);

    // 5. Read-only tool auto-executes under default 'allow' policy
    const todayCall = await rpcCall(srv.baseUrl, mcpToken, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'meta_get_today', arguments: {} },
    });
    const todayPayload = JSON.parse(todayCall.json.result.content[0].text);
    assert.equal(todayPayload.status, 'executed');
    assert.equal(todayPayload.data.workload.totalMissions, 1);

    // 6. Write tool ('meta_create_missions' at 01:15 overnight) defaults to HITL 'ask'
    const createCall = await rpcCall(srv.baseUrl, mcpToken, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'meta_create_missions',
        arguments: {
          items: [{ title: 'Revisar PRs', startTime: '01:15', durationMinutes: 30 }],
        },
      },
    });
    assert.equal(createCall.status, 200);
    const pendingPayload = JSON.parse(createCall.json.result.content[0].text);
    assert.equal(pendingPayload.status, 'pending_approval');
    assert.ok(pendingPayload.approvalId.startsWith('apr_'));
    // timeEngine R7 invariant: 01:15 requested at 22:30 on 2026-12-11 resolves to D+1 (2026-12-12)
    assert.ok(pendingPayload.preview.added[0].includes('2026-12-12'));
    assert.ok(pendingPayload.preview.added[0].includes('01:15'));

    // 7. Approve in META app admin endpoint -> executes atomically via ExecutionLedger
    const approveRes = await fetch(
      `${srv.baseUrl}/api/mcp/approvals/${pendingPayload.approvalId}/approve`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
      },
    );
    assert.equal(approveRes.status, 200);
    const approveBody = (await approveRes.json()) as {
      ok: boolean;
      auditLogId: string;
      receipt: { metaSummary: { createdCount: number; createdTitles: string[] } };
      pendingClientOps: Array<{ id: string; workspacePatch?: { missions?: Array<{ date: string; title: string }> } }>;
    };
    assert.equal(approveBody.ok, true);
    assert.equal(approveBody.receipt.metaSummary.createdCount, 1);
    assert.equal(approveBody.receipt.metaSummary.createdTitles[0], 'Revisar PRs');
    assert.equal(approveBody.pendingClientOps.length, 1);
    assert.equal(approveBody.pendingClientOps[0].workspacePatch?.missions?.length, 2);

    // 8. MCP client polls meta_check_approval -> sees executed status + receipt
    const checkCall = await rpcCall(srv.baseUrl, mcpToken, {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'meta_check_approval',
        arguments: { approvalId: pendingPayload.approvalId },
      },
    });
    const checkPayload = JSON.parse(checkCall.json.result.content[0].text);
    assert.equal(checkPayload.data.status, 'executed');

    // 9. Undo via admin endpoint restores original 1 mission
    const undoRes = await fetch(`${srv.baseUrl}/api/mcp/logs/${approveBody.auditLogId}/undo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    assert.equal(undoRes.status, 200);

    const afterUndoRead = await rpcCall(srv.baseUrl, mcpToken, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'meta_list_missions', arguments: { scopes: ['all'] } },
    });
    const afterUndoPayload = JSON.parse(afterUndoRead.json.result.content[0].text);
    assert.equal(afterUndoPayload.data.count, 1);

    // 10. DELETE /mcp closes session cleanly
    const delRes = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${mcpToken}`,
        'Mcp-Session-Id': sessionId!,
      },
    });
    assert.equal(delRes.status, 204);
  } finally {
    await srv.close();
  }
});
