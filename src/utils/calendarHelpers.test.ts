import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleCalendarTemplateUrl,
  buildGoogleEventPayload,
  buildLocalDateTimeString,
  detectCalendarIntentInPrompt,
  generateCustomICS,
  normalizeGoogleCalendarItem,
} from './calendarHelpers';
import type { Mission } from '../types/meta';

const sampleMission: Mission = {
  id: 'm-cal-1',
  title: 'Treino de força + mobilidade',
  attributeId: 'attr-saude',
  date: '2026-12-03',
  time: '19:30',
  durationMin: 45,
  difficulty: 'G',
  xp: 70,
  coins: 40,
  completed: false,
  priority: true,
  reminder: true,
  notes: 'Focar em postura',
};

test('buildGoogleEventPayload creates valid Google Calendar v3 event with timezone and reminder', () => {
  const payload = buildGoogleEventPayload(sampleMission, 'Saúde', 'America/Sao_Paulo');
  assert.equal(payload.summary, '[META] Treino de força + mobilidade');
  assert.equal(payload.start.dateTime, '2026-12-03T19:30:00');
  assert.equal(payload.end.dateTime, '2026-12-03T20:15:00');
  assert.equal(payload.start.timeZone, 'America/Sao_Paulo');
  assert.equal(payload.reminders?.overrides?.[0]?.minutes, 15);
  assert.equal(payload.extendedProperties?.private?.metaMissionId, 'm-cal-1');
});

test('normalizeGoogleCalendarItem handles timed and all-day events cleanly', () => {
  const timed = normalizeGoogleCalendarItem({
    id: 'evt-1',
    summary: 'Reunião de alinhamento',
    start: { dateTime: '2026-12-03T14:00:00-03:00' },
    end: { dateTime: '2026-12-03T15:00:00-03:00' },
  });
  assert.ok(timed);
  assert.equal(timed.id, 'evt-1');
  assert.equal(timed.allDay, false);
  assert.equal(timed.fromMeta, false);

  const allDay = normalizeGoogleCalendarItem({
    id: 'evt-2',
    summary: 'Feriado local',
    start: { date: '2026-12-04' },
    end: { date: '2026-12-05' },
  });
  assert.ok(allDay);
  assert.equal(allDay.date, '2026-12-04');
  assert.equal(allDay.allDay, true);
});

test('detectCalendarIntentInPrompt identifies Portuguese calendar requests accurately', () => {
  assert.equal(detectCalendarIntentInPrompt('Organize meus estudos e adicione no Google Calendar'), true);
  assert.equal(detectCalendarIntentInPrompt('Coloca na minha agenda da semana'), true);
  assert.equal(detectCalendarIntentInPrompt('Quero vincular no calendário do celular'), true);
  assert.equal(detectCalendarIntentInPrompt('Quero estudar inglês 3x na semana'), false);
});

test('generateCustomICS exports single mission with VCALENDAR and VALARM', () => {
  const ics = generateCustomICS([sampleMission], [
    { id: 'attr-saude', name: 'Saúde', color: 'sage', icon: 'heart', xp: 0 },
  ]);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:\[META\] Treino de força \+ mobilidade/);
  assert.match(ics, /DTSTART:20261203T193000/);
  assert.match(ics, /DTEND:20261203T201500/);
  assert.match(ics, /BEGIN:VALARM/);
});

test('buildGoogleCalendarTemplateUrl builds direct Google Calendar template deep-link without OAuth', () => {
  const url = buildGoogleCalendarTemplateUrl(sampleMission, 'Saúde');
  assert.ok(url.startsWith('https://calendar.google.com/calendar/render?'));
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('action'), 'TEMPLATE');
  assert.equal(parsed.searchParams.get('text'), '[META] Treino de força + mobilidade');
  assert.equal(parsed.searchParams.get('dates'), '20261203T193000/20261203T201500');
  assert.equal(parsed.searchParams.get('ctz'), 'America/Sao_Paulo');
  assert.match(parsed.searchParams.get('details') || '', /Atributo: Saúde/);
});

test('midnight 00:XX times do not shift to 09:00 or 19:00 across calendar helpers', () => {
  assert.equal(buildLocalDateTimeString('2026-12-03', '00:30', 0), '2026-12-03T00:30:00');
  assert.equal(buildLocalDateTimeString('2026-12-03', '00:30', 45), '2026-12-03T01:15:00');

  const midnightMission: Mission = { ...sampleMission, time: '00:15', durationMin: 30 };
  const ics = generateCustomICS([midnightMission], [
    { id: 'attr-saude', name: 'Saúde', color: 'sage', icon: 'heart', xp: 0 },
  ]);
  assert.match(ics, /DTSTART:20261203T001500/);
  assert.match(ics, /DTEND:20261203T004500/);

  const templateUrl = new URL(buildGoogleCalendarTemplateUrl(midnightMission, 'Saúde'));
  assert.equal(templateUrl.searchParams.get('dates'), '20261203T001500/20261203T004500');
});


