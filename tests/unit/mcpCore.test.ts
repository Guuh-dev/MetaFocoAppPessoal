import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpStore } from '../../server/mcp/store';
import {
  MCP_TOKEN_PREFIX,
  McpTokenService,
  extractBearerTokenFromHeader,
  hashMcpToken,
  timingSafeHashEquals,
} from '../../server/mcp/tokenService';
import { McpPolicyEngine } from '../../server/mcp/policyEngine';
import { McpApprovalQueue } from '../../server/mcp/approvalQueue';
import { DEFAULT_MCP_POLICIES } from '../../server/mcp/types';

test('McpTokenService stores only SHA-256 hash, validates with timingSafeEqual, and revokes cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-mcp-test-'));
  try {
    let now = Date.parse('2026-12-11T12:00:00.000Z');
    const store = new McpStore({ dataDir: tmpDir, nowFn: () => now });
    const tokens = new McpTokenService(store, {});

    const created = tokens.createToken({
      label: 'Muse AI Desktop',
      scopes: ['routine:read', 'routine:write'],
      expiresInDays: 7,
    });

    assert.ok(created.token.startsWith(MCP_TOKEN_PREFIX));
    assert.equal(created.record.label, 'Muse AI Desktop');
    assert.equal(created.record.active, true);
    assert.deepEqual(created.record.scopes, ['routine:read', 'routine:write']);

    // Persisted store file must NEVER contain the raw Bearer token
    const rawFile = fs.readFileSync(store.getFilePath()!, 'utf8');
    assert.equal(rawFile.includes(created.token), false);
    assert.equal(rawFile.includes(hashMcpToken(created.token)), true);

    // Public listing must never expose tokenHash
    const listed = tokens.listTokens();
    assert.equal(listed.length, 1);
    assert.equal('tokenHash' in listed[0], false);

    // Valid token + granted scope succeeds
    const verified = tokens.verifyToken(created.token, 'routine:read');
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.label, 'Muse AI Desktop');
      assert.equal(verified.tokenId, created.record.id);
    }

    // Missing scope fails
    const deniedScope = tokens.verifyToken(created.token, 'calendar:write');
    assert.equal(deniedScope.ok, false);
    if (!deniedScope.ok) {
      assert.equal(deniedScope.code, 'INSUFFICIENT_SCOPE');
    }

    // Wrong token fails
    const wrong = tokens.verifyToken(`${MCP_TOKEN_PREFIX}invalid_token_value_1234567890`);
    assert.equal(wrong.ok, false);
    if (!wrong.ok) {
      assert.equal(wrong.code, 'INVALID_TOKEN');
    }

    // Revocation invalidates immediately
    const revoked = tokens.revokeToken(created.record.id);
    assert.ok(revoked?.revokedAt);
    assert.equal(revoked?.active, false);

    const afterRevoke = tokens.verifyToken(created.token, 'routine:read');
    assert.equal(afterRevoke.ok, false);
    if (!afterRevoke.ok) {
      assert.equal(afterRevoke.code, 'REVOKED_TOKEN');
    }

    // Expiration rejects expired tokens
    const expiring = tokens.createToken({ label: 'Short Lived', scopes: ['routine:read'], expiresInDays: 1 });
    now += 2 * 24 * 60 * 60 * 1000;
    const afterExpiry = tokens.verifyToken(expiring.token);
    assert.equal(afterExpiry.ok, false);
    if (!afterExpiry.ok) {
      assert.equal(afterExpiry.code, 'EXPIRED_TOKEN');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('McpTokenService supports static Render env token hash fallback and Bearer header parsing', () => {
  const store = new McpStore({ inMemory: true });
  const rawStatic = `${MCP_TOKEN_PREFIX}render_static_fallback_token_9876543210`;
  const staticHash = hashMcpToken(rawStatic);
  const service = new McpTokenService(store, {
    MCP_STATIC_TOKEN_HASH: staticHash,
    MCP_STATIC_TOKEN_LABEL: 'Render Static Client',
    MCP_STATIC_TOKEN_SCOPES: 'calendar:read',
  });

  const extracted = extractBearerTokenFromHeader(`Bearer ${rawStatic}`);
  assert.equal(extracted, rawStatic);
  assert.equal(timingSafeHashEquals(staticHash, hashMcpToken(rawStatic)), true);
  assert.equal(timingSafeHashEquals(staticHash, 'not-a-hex-hash'), false);

  const verified = service.verifyToken(rawStatic, 'calendar:read');
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.isStatic, true);
    assert.equal(verified.label, 'Render Static Client');
  }
});

test('McpPolicyEngine defaults writes to ask, reads to allow, and honors domain/tool overrides', () => {
  const store = new McpStore({ inMemory: true });
  const engine = new McpPolicyEngine(store);

  assert.equal(engine.resolveEffectiveMode('routine_read'), DEFAULT_MCP_POLICIES.routine_read);
  assert.equal(engine.resolveEffectiveMode('routine_read'), 'allow');
  assert.equal(engine.resolveEffectiveMode('routine_write'), 'ask');
  assert.equal(engine.resolveEffectiveMode('calendar_write'), 'ask');

  engine.updatePolicies({
    policies: {
      routine_write: 'allow',
      calendar_write: 'deny',
      invalid_domain: 'allow',
    },
    toolOverrides: {
      meta_delete_missions: 'ask',
    },
  });

  assert.equal(engine.resolveEffectiveMode('routine_write', 'meta_create_missions'), 'allow');
  assert.equal(engine.resolveEffectiveMode('routine_write', 'meta_delete_missions'), 'ask');
  assert.equal(engine.resolveEffectiveMode('calendar_write'), 'deny');

  // Clearing tool override restores domain policy
  engine.updatePolicies({ toolOverrides: { meta_delete_missions: null } });
  assert.equal(engine.resolveEffectiveMode('routine_write', 'meta_delete_missions'), 'allow');
});

test('McpApprovalQueue enforces atomic single-claim execution, rejection, and automatic TTL expiration', () => {
  let now = Date.parse('2026-12-11T15:00:00.000Z');
  const store = new McpStore({ inMemory: true, nowFn: () => now });
  const queue = new McpApprovalQueue(store, { defaultTtlMs: 30 * 60 * 1000 });

  const first = queue.enqueue({
    toolName: 'meta_create_missions',
    domain: 'routine_write',
    requiredScope: 'routine:write',
    tokenId: 'tok_1',
    tokenLabel: 'Muse AI',
    args: { items: [{ title: 'Revisar PR', startTime: '19:00' }] },
    preview: {
      summary: 'Criar 1 missão às 19:00',
      domain: 'routine_write',
      toolName: 'meta_create_missions',
      added: ['Revisar PR · 19:00'],
    },
  });

  assert.equal(first.status, 'pending');
  assert.equal(queue.countPending(), 1);

  // First claim succeeds atomically; replay claim fails with ALREADY_RESOLVED
  const claim1 = queue.claimForApproval(first.id);
  assert.equal(claim1.ok, true);
  const claim2 = queue.claimForApproval(first.id);
  assert.equal(claim2.ok, false);
  if (!claim2.ok) {
    assert.equal(claim2.code, 'ALREADY_RESOLVED');
  }

  queue.markExecuted(first.id, { auditLogId: 'log_1' });
  assert.equal(queue.getById(first.id)?.status, 'executed');

  // Expired approval cannot be claimed or rejected
  const second = queue.enqueue({
    toolName: 'meta_calendar_create_events',
    domain: 'calendar_write',
    requiredScope: 'calendar:write',
    tokenId: 'tok_1',
    tokenLabel: 'Muse AI',
    args: {},
    preview: {
      summary: 'Criar evento no Google Calendar',
      domain: 'calendar_write',
      toolName: 'meta_calendar_create_events',
    },
    ttlMs: 60_000,
  });

  now += 61_000;
  const expiredClaim = queue.claimForApproval(second.id);
  assert.equal(expiredClaim.ok, false);
  if (!expiredClaim.ok) {
    assert.equal(expiredClaim.code, 'EXPIRED');
  }
  assert.equal(queue.getById(second.id)?.status, 'expired');
  assert.equal(queue.countPending(), 0);
});

test('McpStore persists atomically to disk and preserves pending MCP mutations during client sync', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-mcp-store-'));
  try {
    const store1 = new McpStore({ dataDir: tmpDir });
    store1.syncWorkspaceFromClient({
      missions: [
        {
          id: 'm-1',
          title: 'Deep Work',
          attributeId: 'attr-foco',
          date: '2026-12-11',
          time: '19:00',
          durationMin: 60,
          difficulty: 'G',
          xp: 70,
          coins: 40,
          completed: false,
        },
      ],
      totalXp: 120,
      coins: 55,
      timezone: 'America/Sao_Paulo',
    });

    const op = store1.enqueueClientOp({
      auditLogId: 'log-mcp-1',
      summary: 'Criou missão via MCP',
      kind: 'workspace_patch',
      workspacePatch: { totalXp: 190 },
    });

    // Reload from disk in a fresh store instance
    const store2 = new McpStore({ dataDir: tmpDir });
    assert.equal(store2.getWorkspace().missions.length, 1);
    assert.equal(store2.getPendingClientOps().length, 1);

    // Client sync without ack must NOT overwrite workspace while pendingClientOps exist
    store2.mutateWorkspace((ws) => {
      ws.totalXp = 190;
    });
    const unackedSync = store2.syncWorkspaceFromClient({ totalXp: 120 }, []);
    assert.equal(unackedSync.workspace.totalXp, 190);
    assert.equal(unackedSync.pendingClientOps.length, 1);

    // Client sync WITH ack clears pending op and accepts fresh state
    const ackedSync = store2.syncWorkspaceFromClient({ totalXp: 195 }, [op.id]);
    assert.equal(ackedSync.ackedCount, 1);
    assert.equal(ackedSync.pendingClientOps.length, 0);
    assert.equal(ackedSync.workspace.totalXp, 195);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
