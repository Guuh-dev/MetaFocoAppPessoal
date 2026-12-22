import { ALL_MCP_SCOPES } from '../../server/mcp/types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMetaApp } from '../../server';
import { hashMcpToken, McpTokenService } from '../../server/mcp/tokenService';
import { McpStore } from '../../server/mcp/store';

async function startSecuredServer(options?: {
  apiKey?: string;
  nowFn?: () => number;
  mcpApprovalTtlMs?: number;
  staticTokenHash?: string;
  staticTokenScopes?: string;
}) {
  const apiKey = options?.apiKey ?? 'meta_admin_secret_key_999';
  const app = await createMetaApp({
    enableViteDev: false,
    restoreWhatsApp: false,
    mcpInMemory: true,
    mcpApprovalTtlMs: options?.mcpApprovalTtlMs,
    nowFn: options?.nowFn,
    env: {
      META_API_KEY: apiKey,
      NODE_ENV: 'production',
      MCP_STATIC_TOKEN_HASH: options?.staticTokenHash,
      MCP_STATIC_TOKEN_SCOPES: options?.staticTokenScopes,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to start test server');
  }
  return {
    apiKey,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('MCP security: /mcp rejects unauthenticated requests and rejects META_API_KEY; MCP token cannot access /api/*', async () => {
  const srv = await startSecuredServer();
  try {
    // 1. Missing Authorization on /mcp -> 401
    const noAuth = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(noAuth.status, 401);

    // 2. META_API_KEY must NOT open /mcp
    const adminKeyOnMcp = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.apiKey}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    assert.equal(adminKeyOnMcp.status, 401);

    // 3. Create scoped MCP token via authenticated /api/mcp/tokens
    const createRes = await fetch(`${srv.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.apiKey}`,
      },
      body: JSON.stringify({
        label: 'Read-Only Client',
        scopes: ['routine:read'],
      }),
    });
    assert.equal(createRes.status, 201);
    const { token: mcpToken, record } = (await createRes.json()) as {
      token: string;
      record: { id: string };
    };

    // 4. MCP token must NOT open /api/mcp/bootstrap or any /api/* route
    const mcpTokenOnAdmin = await fetch(`${srv.baseUrl}/api/mcp/bootstrap`, {
      headers: { Authorization: `Bearer ${mcpToken}` },
    });
    assert.equal(mcpTokenOnAdmin.status, 401);

    // 5. Bootstrap endpoint must never leak raw token or tokenHash
    const bootstrapRes = await fetch(`${srv.baseUrl}/api/mcp/bootstrap`, {
      headers: { Authorization: `Bearer ${srv.apiKey}` },
    });
    assert.equal(bootstrapRes.status, 200);
    const bootstrapText = await bootstrapRes.text();
    assert.equal(bootstrapText.includes(mcpToken), false);
    assert.equal(bootstrapText.includes('tokenHash'), false);

    // 6. Token without calendar:write scope is blocked from calling meta_calendar_create_events
    const outOfScope = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mcpToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'meta_calendar_create_events',
          arguments: { events: [{ title: 'Blocked', startTime: '10:00' }] },
        },
      }),
    });
    const outOfScopeJson = await outOfScope.json();
    assert.equal(outOfScopeJson.result.isError, true);
    const outOfScopeInner = JSON.parse(outOfScopeJson.result.content[0].text);
    assert.equal(outOfScopeInner.code, 'INSUFFICIENT_SCOPE');

    // 7. Revoking token blocks subsequent /mcp calls immediately
    const revokeRes = await fetch(`${srv.baseUrl}/api/mcp/tokens/${record.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${srv.apiKey}` },
    });
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mcpToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' }),
    });
    assert.equal(afterRevoke.status, 401);
  } finally {
    await srv.close();
  }
});

test('MCP HTTP rejects a static token without scopes and reports its configuration accurately', async () => {
  const token = 'meta_mcp_static_http_test_token_1234567890';
  for (const scopes of [undefined, 'routine:read']) {
    const srv = await startSecuredServer({ staticTokenHash: hashMcpToken(token), staticTokenScopes: scopes });
    try {
      const response = await fetch(`${srv.baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      });
      assert.equal(response.status, scopes ? 200 : 401);
      const bootstrap = await fetch(`${srv.baseUrl}/api/mcp/bootstrap`, { headers: { Authorization: `Bearer ${srv.apiKey}` } });
      assert.equal(bootstrap.status, 200);
      const body = await bootstrap.json() as { staticTokenConfigured: boolean };
      assert.equal(body.staticTokenConfigured, Boolean(scopes));
    } finally { await srv.close(); }
  }
});

test('MCP token creation rejects invalid scopes without changing existing tokens', async () => {
  const srv = await startSecuredServer();
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${srv.apiKey}` };
  try {
    const valid = await fetch(`${srv.baseUrl}/api/mcp/tokens`, {
      method: 'POST', headers,
      body: JSON.stringify({ label: 'Existing', scopes: ['routine:read', 'routine:read'] }),
    });
    assert.equal(valid.status, 201);
    const created = await valid.json() as { token: string; record: { id: string; scopes: string[] } };
    assert.deepEqual(created.record.scopes, ['routine:read']);

    const invalidBodies = [
      { label: 'Missing' },
      { label: 'Null', scopes: null },
      { label: 'String', scopes: 'routine:read' },
      { label: 'Object', scopes: {} },
      { label: 'Empty', scopes: [] },
      { label: 'Unknown', scopes: ['invalid:scope'] },
      { label: 'Mixed', scopes: ['routine:read', 'invalid:scope'] },
      { label: 'Non-string', scopes: ['routine:read', 1] },
    ];
    for (const body of invalidBodies) {
      const response = await fetch(`${srv.baseUrl}/api/mcp/tokens`, {
        method: 'POST', headers, body: JSON.stringify(body),
      });
      assert.equal(response.status, 400, `Rejected scopes for ${body.label}`);
    }

    const bootstrap = await fetch(`${srv.baseUrl}/api/mcp/bootstrap`, { headers });
    const snapshot = await bootstrap.json() as { tokens: Array<{ id: string; scopes: string[] }> };
    assert.deepEqual(snapshot.tokens.map((token) => token.id), [created.record.id]);
    const ping = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${created.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(ping.status, 200);
  } finally {
    await srv.close();
  }
});

test('MCP security: deny policy blocks mutations and expired HITL approvals cannot be executed', async () => {
  let now = Date.parse('2026-12-11T16:00:00.000Z');
  const srv = await startSecuredServer({
    nowFn: () => now,
    mcpApprovalTtlMs: 30_000,
  });

  try {
    const createRes = await fetch(`${srv.baseUrl}/api/mcp/tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.apiKey}`,
      },
      body: JSON.stringify({ label: 'Muse AI Full', scopes: [...ALL_MCP_SCOPES] }),
    });
    const { token: mcpToken } = (await createRes.json()) as { token: string };

    // Set calendar_write to deny
    const polRes = await fetch(`${srv.baseUrl}/api/mcp/policies`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${srv.apiKey}`,
      },
      body: JSON.stringify({ policies: { calendar_write: 'deny' } }),
    });
    assert.equal(polRes.status, 200);

    const deniedCall = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mcpToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'meta_calendar_create_events',
          arguments: { events: [{ title: 'Should Be Denied', startTime: '18:00' }] },
        },
      }),
    });
    const deniedJson = await deniedCall.json();
    assert.equal(deniedJson.result.isError, true);
    const deniedInner = JSON.parse(deniedJson.result.content[0].text);
    assert.equal(deniedInner.code, 'POLICY_DENIED');

    // Enqueue HITL approval on routine_write (default 'ask')
    const askCall = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mcpToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'meta_create_missions',
          arguments: { items: [{ title: 'Tarefa Temporária', startTime: '19:00' }] },
        },
      }),
    });
    const askJson = await askCall.json();
    const askInner = JSON.parse(askJson.result.content[0].text);
    assert.equal(askInner.status, 'pending_approval');

    // Advance clock past 30s TTL -> approval must return 410 Gone and never execute
    now += 45_000;
    const approveExpired = await fetch(
      `${srv.baseUrl}/api/mcp/approvals/${askInner.approvalId}/approve`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${srv.apiKey}` },
      },
    );
    assert.equal(approveExpired.status, 410);
    const expiredBody = (await approveExpired.json()) as { code: string };
    assert.equal(expiredBody.code, 'EXPIRED');
  } finally {
    await srv.close();
  }
});

test('MCP security: MCP_STATIC_TOKEN_SCOPES limits static fallback token permissions (fail-closed)', () => {
  const rawToken = 'meta_mcp_static_scoped_test_token_1234567890';
  const store = new McpStore({ inMemory: true });
  const service = new McpTokenService(store, {
    MCP_STATIC_TOKEN_HASH: hashMcpToken(rawToken),
    MCP_STATIC_TOKEN_SCOPES: 'routine:read,calendar:read',
  });

  const allowed = service.verifyToken(rawToken, 'routine:read');
  assert.equal(allowed.ok, true);

  const denied = service.verifyToken(rawToken, 'calendar:write');
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.code, 'INSUFFICIENT_SCOPE');
  }

  const invalidOnly = new McpTokenService(store, {
    MCP_STATIC_TOKEN_HASH: hashMcpToken(rawToken),
    MCP_STATIC_TOKEN_SCOPES: 'invalid:only',
  });
  const blocked = invalidOnly.verifyToken(rawToken, 'routine:read');
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.code, 'INSUFFICIENT_SCOPE');
  }

  for (const configuredScopes of [undefined, '', '  ', 'routine:read,invalid:scope', 'routine:read,']) {
    const misconfigured = new McpTokenService(store, {
      MCP_STATIC_TOKEN_HASH: hashMcpToken(rawToken),
      MCP_STATIC_TOKEN_SCOPES: configuredScopes,
    });
    for (const requiredScope of [undefined, 'routine:read'] as const) {
      const result = misconfigured.verifyToken(rawToken, requiredScope);
      assert.equal(result.ok, false, `accepted scopes ${JSON.stringify(configuredScopes)}`);
      if (!result.ok) assert.equal(result.code, 'INSUFFICIENT_SCOPE');
    }
  }
  assert.equal(service.verifyToken(rawToken).ok, true);
});
