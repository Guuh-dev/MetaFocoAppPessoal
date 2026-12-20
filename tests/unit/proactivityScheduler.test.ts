import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutomationIdempotencyKey,
  computeDueAutomations,
  isHourInQuietHours,
  type AutomationRule,
  type AutomationRunRecord,
} from '../../server/proactivity/scheduler';

test('isHourInQuietHours supports both daytime and overnight windows', () => {
  assert.equal(isHourInQuietHours(23, { startHour: 23, endHour: 7 }), true);
  assert.equal(isHourInQuietHours(3, { startHour: 23, endHour: 7 }), true);
  assert.equal(isHourInQuietHours(7, { startHour: 23, endHour: 7 }), false);
  assert.equal(isHourInQuietHours(14, { startHour: 13, endHour: 15 }), true);
  assert.equal(isHourInQuietHours(16, { startHour: 13, endHour: 15 }), false);
});

test('computeDueAutomations respects catch-up window, idempotency, pause, and quiet hours', () => {
  const rules: AutomationRule[] = [
    {
      id: 'morning',
      name: 'Morning Briefing',
      kind: 'morning_briefing',
      enabled: true,
      timezone: 'America/Sao_Paulo',
      hour: 8,
      minute: 0,
      catchUpMinutes: 120,
      quietHours: { startHour: 23, endHour: 7 },
    },
    {
      id: 'paused-rule',
      name: 'Paused Weekly Review',
      kind: 'weekly_review',
      enabled: true,
      paused: true,
      timezone: 'America/Sao_Paulo',
      hour: 9,
      minute: 0,
      catchUpMinutes: 120,
    },
    {
      id: 'night-rule',
      name: 'Night Nudge',
      kind: 'custom_routine',
      enabled: true,
      timezone: 'America/Sao_Paulo',
      hour: 9,
      minute: 10,
      catchUpMinutes: 120,
      quietHours: { startHour: 8, endHour: 12 },
    },
  ];

  // 2026-12-20T12:30:00Z == 09:30 in America/Sao_Paulo (UTC-3)
  const now = new Date('2026-12-20T12:30:00.000Z');
  const firstPass = computeDueAutomations(rules, [], now);
  assert.equal(firstPass.length, 3);
  assert.equal(firstPass[0].rule.id, 'morning');
  assert.equal(firstPass[0].skippedReason, undefined);
  assert.equal(firstPass[1].skippedReason, 'paused');
  assert.equal(firstPass[2].skippedReason, 'quiet_hours');

  // Once 'morning' succeeds, repeated ticks must NOT return it again
  const runs: AutomationRunRecord[] = [
    {
      idempotencyKey: buildAutomationIdempotencyKey('morning', '2026-12-20', '0800'),
      ruleId: 'morning',
      status: 'succeeded',
      executedAtIso: now.toISOString(),
    },
  ];
  const secondPass = computeDueAutomations(rules, runs, now);
  assert.equal(secondPass.some((c) => c.rule.id === 'morning'), false);
});
