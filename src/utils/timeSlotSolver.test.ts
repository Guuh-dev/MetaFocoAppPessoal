import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAvailableTimeSlots,
  formatTimeSlotPlanForPrompt,
  resolveEffectiveMissionDateForTime,
} from './timeSlotSolver';

test('v2.1.0: buildAvailableTimeSlots slices 22:33 -> 02:00 across midnight into 3 continuous 50/10 blocks without gaps', () => {
  const solution = buildAvailableTimeSlots({
    userText: 'Agora são 22:33 e vou dormir umas 02:00, monta meus blocos com hidratação nas pausas.',
    todayDate: '2026-12-07',
    currentTime: '22:33',
  });

  assert.equal(solution.detected, true);
  assert.equal(solution.crossesMidnight, true);
  assert.equal(solution.windowStart, '22:40');
  assert.equal(solution.windowEnd, '02:00');
  assert.equal(solution.windowEndDate, '2026-12-08');
  assert.equal(solution.totalFreeMinutes, 200);
  assert.equal(solution.slots.length, 3);

  assert.deepEqual(
    solution.slots.map((s) => ({ date: s.date, start: s.start, end: s.end })),
    [
      { date: '2026-12-07', start: '22:40', end: '23:30' },
      { date: '2026-12-07', start: '23:40', end: '00:30' },
      { date: '2026-12-08', start: '00:40', end: '01:30' },
    ],
  );
  assert.match(solution.slots[0].breakAfter?.label || '', /hidratação/i);
  assert.match(solution.windDownNote || '', /01:40–02:00.*dormir/i);

  const formatted = formatTimeSlotPlanForPrompt(solution);
  assert.match(formatted, /GRADE MATEMÁTICA CALCULADA/);
  assert.match(formatted, /Bloco 3 \[2026-12-08\]: 00:40–01:30/);
});

test('v2.1.0: buildAvailableTimeSlots respects existing busy missions and calendar events', () => {
  const solution = buildAvailableTimeSlots({
    userText: 'Planeja minha tarde das 14h às 18h',
    todayDate: '2026-12-07',
    currentTime: '13:50',
    existingMissions: [
      { date: '2026-12-07', startTime: '15:00', durationMin: 60, title: 'Daily Sync' },
    ],
  });

  assert.equal(solution.detected, true);
  assert.equal(solution.crossesMidnight, false);
  // 14:00-15:00 (1 block) + 16:00-18:00 (2 blocks) = 3 blocks, none overlapping 15:00-16:00
  assert.equal(solution.slots.length, 3);
  assert.ok(solution.slots.every((s) => s.start !== '15:00'));
  assert.equal(solution.slots[0].start, '14:00');
  assert.equal(solution.slots[1].start, '16:00');
  assert.equal(solution.slots[2].start, '17:00');
});

test('v2.1.0: resolveEffectiveMissionDateForTime rolls 00:00-05:59 to tomorrowIso when local time >= 20:00', () => {
  assert.equal(
    resolveEffectiveMissionDateForTime({
      targetTime: '01:30',
      todayDate: '2026-12-07',
      currentTime: '23:04',
    }),
    '2026-12-08',
  );
  assert.equal(
    resolveEffectiveMissionDateForTime({
      targetTime: '23:30',
      todayDate: '2026-12-07',
      currentTime: '23:04',
    }),
    '2026-12-07',
  );
  assert.equal(
    resolveEffectiveMissionDateForTime({
      targetTime: '01:30',
      todayDate: '2026-12-07',
      currentTime: '14:00',
    }),
    '2026-12-07',
  );
  assert.equal(
    resolveEffectiveMissionDateForTime({
      targetTime: '01:30',
      todayDate: '2026-12-07',
      currentTime: '23:04',
      explicitDate: '2026-12-10',
    }),
    '2026-12-10',
  );
});

test('v2.1.0: buildAvailableTimeSlots caps 5h window (15:50-21:00) to 3 focus blocks by default and honors explicit counts', () => {
  const capped = buildAvailableTimeSlots({
    userText: 'Quero codar das 15:50 até 21:00',
    todayDate: '2026-12-08',
    currentTime: '15:49',
  });
  assert.equal(capped.detected, true);
  assert.equal(capped.slots.length, 3);
  assert.equal(capped.slots[0].start, '15:50');

  const explicit = buildAvailableTimeSlots({
    userText: 'Monta 5 blocos das 15:50 até 21:00',
    todayDate: '2026-12-08',
    currentTime: '15:49',
  });
  assert.equal(explicit.detected, true);
  assert.equal(explicit.slots.length, 5);
});

