import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentActionDeduplicator,
  buildAgentActionKey,
} from '../../server/mcp/dedup';
import {
  evaluateOutboundWhatsAppGuard,
  WHATSAPP_MAX_OUTBOUND_PER_HOUR,
} from '../../server/integrations/whatsappSafety';

test('buildAgentActionKey ignores object key order and honors explicit idempotencyKey', () => {
  const k1 = buildAgentActionKey({
    toolName: 'meta_create_missions',
    args: { a: 1, b: { y: 2, x: 3 } },
  });
  const k2 = buildAgentActionKey({
    toolName: 'meta_create_missions',
    args: { b: { x: 3, y: 2 }, a: 1 },
  });
  assert.equal(k1, k2);

  const explicit = buildAgentActionKey({
    toolName: 'meta_create_missions',
    args: { title: 'x' },
    explicitIdempotencyKey: 'req-42',
  });
  assert.equal(explicit, 'idem:meta_create_missions:req-42');
});

test('AgentActionDeduplicator prevents duplicate cross-agent execution until TTL expires', () => {
  let now = Date.parse('2026-12-20T20:00:00.000Z');
  const dedup = new AgentActionDeduplicator({ ttlMs: 60_000, nowFn: () => now });

  const first = dedup.check({
    toolName: 'meta_create_missions',
    args: { title: 'Revisar PR' },
  });
  assert.equal(first.duplicate, false);

  dedup.record({
    agentId: 'muse-ai',
    toolName: 'meta_create_missions',
    args: { title: 'Revisar PR' },
    result: { created: 1 },
  });

  // ChatGPT sending identical payload within TTL is flagged as duplicate
  const dup = dedup.check({
    toolName: 'meta_create_missions',
    args: { title: 'Revisar PR' },
  });
  assert.equal(dup.duplicate, true);
  if (dup.duplicate) {
    assert.equal(dup.originalAgentId, 'muse-ai');
    assert.deepEqual(dup.cachedResult, { created: 1 });
  }

  // After TTL expires, action can run again
  now += 61_000;
  const afterTtl = dedup.check({
    toolName: 'meta_create_missions',
    args: { title: 'Revisar PR' },
  });
  assert.equal(afterTtl.duplicate, false);
});

test('evaluateOutboundWhatsAppGuard enforces opt-in, validation, and hourly rate limit', () => {
  assert.equal(
    evaluateOutboundWhatsAppGuard({
      recipient: '+55 (11) 99999-0000',
      text: 'Oi',
      recentCountLastHour: 0,
      optInConfirmed: false,
    }).allowed,
    false,
  );
  assert.equal(
    evaluateOutboundWhatsAppGuard({
      recipient: '123',
      text: 'Oi',
      recentCountLastHour: 0,
      optInConfirmed: true,
    }).allowed,
    false,
  );
  assert.equal(
    evaluateOutboundWhatsAppGuard({
      recipient: '+5511999990000',
      text: 'Oi',
      recentCountLastHour: WHATSAPP_MAX_OUTBOUND_PER_HOUR,
      optInConfirmed: true,
    }).allowed,
    false,
  );
  const ok = evaluateOutboundWhatsAppGuard({
    recipient: '+55 (11) 99999-0000',
    text: 'Lembrete do briefing',
    recentCountLastHour: 2,
    optInConfirmed: true,
  });
  assert.equal(ok.allowed, true);
  if (ok.allowed) {
    assert.equal(ok.normalizedRecipient, '5511999990000');
  }
});
