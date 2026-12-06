import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleCalendarTemplateUrl,
  buildGoogleEventPayload,
  buildLocalDateTimeString,
  detectCalendarDeduplicateIntent,
  detectCalendarDeleteIntent,
  detectCalendarIntentInPrompt,
  detectCalendarReadOnlyIntent,
  detectCalendarReplaceIntent,
  detectCalendarWriteIntent,
  generateCustomICS,
  GOOGLE_CALENDAR_COLORS,
  isBrokenCalendarMetadataTitle,
  isReadOnlyGoogleEventType,
  isValidGoogleColorId,
  normalizeGoogleCalendarItem,
  resolveColorIdForCategory,
  resolveMissionColorId,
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

test('buildGoogleEventPayload creates valid Google Calendar v3 event with timezone, reminder, and colorId', () => {
  const payload = buildGoogleEventPayload(sampleMission, 'Saúde', 'America/Sao_Paulo');
  assert.equal(payload.summary, '[META] Treino de força + mobilidade');
  assert.equal(payload.start.dateTime, '2026-12-03T19:30:00');
  assert.equal(payload.end.dateTime, '2026-12-03T20:15:00');
  assert.equal(payload.start.timeZone, 'America/Sao_Paulo');
  assert.equal(payload.reminders?.overrides?.[0]?.minutes, 15);
  assert.equal(payload.extendedProperties?.private?.metaMissionId, 'm-cal-1');
  // sampleMission has priority: true -> Tomato ('11')
  assert.equal(payload.colorId, '11');

  const regularStudyMission: Mission = { ...sampleMission, priority: false, title: 'Estudar TypeScript' };
  const studyPayload = buildGoogleEventPayload(regularStudyMission, 'Estudos', 'America/Sao_Paulo');
  assert.equal(studyPayload.colorId, '7');
});

test('GOOGLE_CALENDAR_COLORS and isValidGoogleColorId cover all 11 official Google Calendar colorIds', () => {
  assert.equal(Object.keys(GOOGLE_CALENDAR_COLORS).length, 11);
  for (let i = 1; i <= 11; i += 1) {
    const id = String(i);
    assert.equal(isValidGoogleColorId(id), true);
    const info = GOOGLE_CALENDAR_COLORS[id as keyof typeof GOOGLE_CALENDAR_COLORS];
    assert.ok(info.name.length > 0);
    assert.match(info.hex, /^#[0-9A-F]{6}$/i);
    assert.ok(info.category.length > 0);
  }
  assert.equal(isValidGoogleColorId('0'), false);
  assert.equal(isValidGoogleColorId('12'), false);
  assert.equal(isValidGoogleColorId(''), false);
  assert.equal(isValidGoogleColorId(undefined), false);
  assert.equal(isValidGoogleColorId(null), false);
});

test('resolveColorIdForCategory and resolveMissionColorId map categories accurately', () => {
  assert.equal(resolveColorIdForCategory('Daily Standup Trabalho'), '9');
  assert.equal(resolveColorIdForCategory('Deep Work Projeto Orion'), '3');
  assert.equal(resolveColorIdForCategory('Estudar Inglês e Leitura'), '7');
  assert.equal(resolveColorIdForCategory('Treino de Academia Saúde'), '10');
  assert.equal(resolveColorIdForCategory('Almoço em Família Pessoal'), '2');
  assert.equal(resolveColorIdForCategory('Descanso e Filme Lazer'), '5');
  assert.equal(resolveColorIdForCategory('Pagar Contas Financeiro'), '6');
  assert.equal(resolveColorIdForCategory('Entrega Final Urgente Prazo'), '11');
  assert.equal(resolveColorIdForCategory('Consulta Dentista'), '4');
  assert.equal(resolveColorIdForCategory('Rotina Semanal Manutenção'), '1');
  assert.equal(resolveColorIdForCategory('Logística Administrativo'), '8');

  assert.equal(resolveMissionColorId('Custom', 'sage'), '10');
  assert.equal(resolveMissionColorId('Saúde', 'lavender'), '10');
  assert.equal(resolveMissionColorId('Código', 'amber'), '3');
  assert.equal(resolveMissionColorId('Programação', 'amber'), '3');
});

test('normalizeGoogleCalendarItem handles timed and all-day events and preserves colorId, description, location', () => {
  const timed = normalizeGoogleCalendarItem({
    id: 'evt-1',
    summary: '💼 Reunião de alinhamento',
    description: 'Alinhar roadmap da semana',
    location: 'Google Meet',
    colorId: '9',
    start: { dateTime: '2026-12-03T14:00:00-03:00' },
    end: { dateTime: '2026-12-03T15:00:00-03:00' },
  });
  assert.ok(timed);
  assert.equal(timed.id, 'evt-1');
  assert.equal(timed.allDay, false);
  assert.equal(timed.fromMeta, false);
  assert.equal(timed.colorId, '9');
  assert.equal(timed.description, 'Alinhar roadmap da semana');
  assert.equal(timed.location, 'Google Meet');

  const allDay = normalizeGoogleCalendarItem({
    id: 'evt-2',
    summary: 'Feriado local',
    colorId: '99', // invalid colorId should be dropped
    start: { date: '2026-12-04' },
    end: { date: '2026-12-05' },
  });
  assert.ok(allDay);
  assert.equal(allDay.date, '2026-12-04');
  assert.equal(allDay.allDay, true);
  assert.equal(allDay.colorId, undefined);

  assert.equal(
    normalizeGoogleCalendarItem({
      id: 'bad-date',
      start: { date: 'invalid-date' },
    }),
    null,
  );
});

test('normalizeGoogleCalendarItem attaches secondary calendar metadata and ignores cancelled/self-declined events', () => {
  const secondary = normalizeGoogleCalendarItem(
    {
      id: 'evt-sec-1',
      summary: 'PROSPECÇÃO: verificar leads da semana',
      start: { dateTime: '2026-12-05T10:00:00-03:00' },
      end: { dateTime: '2026-12-05T11:00:00-03:00' },
    },
    {
      calendarId: 'work_team@group.calendar.google.com',
      calendarName: 'Prospecção & Leads',
      calendarPrimary: false,
      canEdit: true,
    },
  );
  assert.ok(secondary);
  assert.equal(secondary.calendarId, 'work_team@group.calendar.google.com');
  assert.equal(secondary.calendarName, 'Prospecção & Leads');
  assert.equal(secondary.calendarPrimary, false);
  assert.equal(secondary.canEdit, true);

  const cancelled = normalizeGoogleCalendarItem({
    id: 'evt-cancelled',
    status: 'cancelled',
    summary: 'Evento cancelado',
    start: { date: '2026-12-05' },
  });
  assert.equal(cancelled, null);

  const declined = normalizeGoogleCalendarItem({
    id: 'evt-declined',
    summary: 'Convite recusado',
    attendees: [{ self: true, responseStatus: 'declined' }],
    start: { date: '2026-12-05' },
  });
  assert.equal(declined, null);
});

test('detectCalendarIntentInPrompt identifies Portuguese calendar requests accurately', () => {
  assert.equal(detectCalendarIntentInPrompt('Organize meus estudos e adicione no Google Calendar'), true);
  assert.equal(detectCalendarIntentInPrompt('Coloca na minha agenda da semana'), true);
  assert.equal(detectCalendarIntentInPrompt('Quero vincular no calendário do celular'), true);
  assert.equal(detectCalendarIntentInPrompt('Quero estudar inglês 3x na semana'), false);
});

test('Read-only vs Delete vs Write Google Calendar intent detectors distinguish prompts cleanly', () => {
  assert.equal(detectCalendarReadOnlyIntent('Olhe meu google calendar atual inteiro'), true);
  assert.equal(detectCalendarDeleteIntent('Olhe meu google calendar atual inteiro'), false);
  assert.equal(detectCalendarWriteIntent('Olhe meu google calendar atual inteiro'), false);

  assert.equal(detectCalendarDeleteIntent('Exclua tudo do meu Google Calendar'), true);
  assert.equal(detectCalendarReadOnlyIntent('Exclua tudo do meu Google Calendar'), false);

  assert.equal(detectCalendarWriteIntent('Adicione Deep Work amanhã às 14:00 no Google Calendar'), true);
  assert.equal(detectCalendarReadOnlyIntent('Adicione Deep Work amanhã às 14:00 no Google Calendar'), false);

  assert.equal(detectCalendarReadOnlyIntent('Leia meu Google Calendar e veja se precisa mudar algo'), true);

  assert.equal(detectCalendarDeduplicateIntent('Exclua os eventos duplicados de hoje no Google Calendar'), true);
  assert.equal(detectCalendarDeleteIntent('Exclua os eventos duplicados de hoje no Google Calendar'), true);
  assert.equal(detectCalendarDeduplicateIntent('Adicione Deep Work hoje às 14:00'), false);

  assert.equal(detectCalendarReplaceIntent('Substitua a grade de hoje por esses blocos'), true);
  assert.equal(detectCalendarWriteIntent('Substitua a grade de hoje no Google Calendar'), true);
  assert.equal(detectCalendarReplaceIntent('Remova apenas os duplicados de hoje'), false);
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

test('isBrokenCalendarMetadataTitle detects empty metadata label titles and normalizeGoogleCalendarItem preserves accountEmail', () => {
  assert.equal(isBrokenCalendarMetadataTitle('Data:'), true);
  assert.equal(isBrokenCalendarMetadataTitle('Horário:'), true);
  assert.equal(isBrokenCalendarMetadataTitle('Cor:'), true);
  assert.equal(isBrokenCalendarMetadataTitle('PROSPECÇÃO: 100 novos'), false);
  assert.equal(isBrokenCalendarMetadataTitle('Escola'), false);

  const item = normalizeGoogleCalendarItem(
    {
      id: 'evt-acc-1',
      summary: 'Escola',
      start: { dateTime: '2026-12-04T07:00:00-03:00' },
      end: { dateTime: '2026-12-04T12:20:00-03:00' },
    },
    {
      calendarId: 'primary',
      calendarName: 'hackluan45@gmail.com',
      calendarPrimary: true,
      canEdit: true,
      accountEmail: 'hackluan45@gmail.com',
    },
  );
  assert.ok(item);
  assert.equal(item.accountEmail, 'hackluan45@gmail.com');
});

test('birthday and fromGmail eventTypes are marked non-editable (canEdit=false) even on owner calendars', () => {
  assert.equal(isReadOnlyGoogleEventType('birthday'), true);
  assert.equal(isReadOnlyGoogleEventType('fromGmail'), true);
  assert.equal(isReadOnlyGoogleEventType('default'), false);

  const birthday = normalizeGoogleCalendarItem(
    {
      id: 'evt-bday',
      eventType: 'birthday',
      summary: 'Happy birthday!',
      start: { date: '2026-12-28' },
      end: { date: '2026-12-29' },
    },
    {
      calendarId: 'primary',
      calendarName: 'hackluan45@gmail.com',
      calendarPrimary: true,
      canEdit: true,
      accountEmail: 'hackluan45@gmail.com',
    },
  );
  assert.ok(birthday);
  assert.equal(birthday.eventType, 'birthday');
  assert.equal(birthday.canEdit, false);
});




