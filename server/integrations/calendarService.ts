import crypto from 'node:crypto';
import { DateTime } from 'luxon';
import {
  CALENDAR_READ_SCOPES,
  CALENDAR_WRITE_SCOPES,
  INTEGRATION_LIMITS,
  envValue,
} from './catalog.ts';
import type {
  IntegrationAction,
  IntegrationConnection,
  IntegrationItem,
  IntegrationOverview,
} from './engineTypes.ts';
import { IntegrationHttpError } from './httpClient.ts';
import type { IntegrationRuntime } from './integrationContext.ts';

const GOOGLE_HOSTS = ['www.googleapis.com'];

function isoOrUndefined(value: unknown): string | undefined {
  if (!value) return undefined;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function safeText(value: unknown, max = 400): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
}

export function isValidIanaTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function hasAnyScope(connection: IntegrationConnection, scopes: string[]): boolean {
  return scopes.some((scope) => connection.scopes.includes(scope));
}

export interface NormalizedCalendarEvent {
  calendarId: string;
  calendarSummary: string;
  eventId: string;
  status: string;
  summary: string;
  description: string;
  location: string;
  htmlLink: string;
  allDay: boolean;
  startDate?: string;
  endDate?: string;
  startIso: string;
  endIso: string;
  timeZone?: string;
  recurringEventId?: string;
  originalStartTime?: string;
  recurrence?: string[];
  organizerEmail?: string;
  attendeesCount: number;
  updatedAt?: string;
  createdAt?: string;
  missionId?: string;
  untrustedExternalContent: true;
}

interface RawGoogleEvent {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  recurringEventId?: string;
  originalStartTime?: { dateTime?: string; date?: string; timeZone?: string };
  recurrence?: string[];
  organizer?: { email?: string };
  attendees?: unknown[];
  updated?: string;
  created?: string;
  extendedProperties?: { private?: Record<string, string> };
}

export function normalizeGoogleCalendarEvent(
  calendarId: string,
  calendarSummary: string,
  raw: RawGoogleEvent,
  calendarTimeZone?: string,
): NormalizedCalendarEvent | null {
  const eventId = safeText(raw.id, 1024);
  if (!eventId) return null;
  const start = raw.start || {};
  const end = raw.end || {};
  const allDay = Boolean(start.date && !start.dateTime);
  let startIso = '';
  let endIso = '';
  let startDate: string | undefined;
  let endDate: string | undefined;
  if (allDay) {
    startDate = safeText(start.date, 10);
    endDate = safeText(end.date || start.date, 10);
    startIso = startDate;
    endIso = endDate;
  } else {
    const s = isoOrUndefined(start.dateTime);
    const e = isoOrUndefined(end.dateTime);
    if (!s || !e) return null;
    startIso = s;
    endIso = e;
  }
  const original = raw.originalStartTime?.dateTime
    ? isoOrUndefined(raw.originalStartTime.dateTime)
    : raw.originalStartTime?.date;
  const missionTag = raw.extendedProperties?.private?.metaMissionId;
  return {
    calendarId,
    calendarSummary,
    eventId,
    status: safeText(raw.status || 'confirmed', 20),
    summary: safeText(raw.summary || '(Sem título)', 240),
    description: safeText(raw.description, 4000),
    location: safeText(raw.location, 300),
    htmlLink: safeText(raw.htmlLink, 400),
    allDay,
    startDate,
    endDate,
    startIso,
    endIso,
    timeZone: raw.start?.timeZone || raw.end?.timeZone || calendarTimeZone,
    recurringEventId: raw.recurringEventId ? safeText(raw.recurringEventId, 1024) : undefined,
    originalStartTime: original,
    recurrence: Array.isArray(raw.recurrence) ? raw.recurrence.map((r) => safeText(r, 300)).slice(0, 20) : undefined,
    organizerEmail: raw.organizer?.email ? safeText(raw.organizer.email, 200) : undefined,
    attendeesCount: Array.isArray(raw.attendees) ? raw.attendees.length : 0,
    updatedAt: isoOrUndefined(raw.updated),
    createdAt: isoOrUndefined(raw.created),
    missionId: missionTag ? safeText(missionTag, 200) : undefined,
    untrustedExternalContent: true,
  };
}

export function toCalendarItem(accountId: string, event: NormalizedCalendarEvent, fetchedAt: string): IntegrationItem {
  return {
    accountId,
    provider: 'google_calendar',
    itemType: 'calendar_event',
    externalId: `${event.calendarId}::${event.eventId}`,
    payload: { ...event },
    sourceUpdatedAt: event.updatedAt || fetchedAt,
    fetchedAt,
  };
}

export function calendarEventsOverlap(
  a: { allDay: boolean; startIso: string; endIso: string },
  b: { allDay: boolean; startIso: string; endIso: string },
): boolean {
  if (a.allDay || b.allDay) {
    if (a.allDay && b.allDay) return a.startIso < b.endIso && a.endIso > b.startIso;
    // Timed event overlaps an all-day block if its date falls inside the all-day range.
    const date = (a.allDay ? b.startIso : a.startIso).slice(0, 10);
    const block = a.allDay ? a : b;
    return date >= block.startIso.slice(0, 10) && date < block.endIso.slice(0, 10);
  }
  return a.startIso < b.endIso && a.endIso > b.startIso;
}

export class GoogleCalendarIntegrationService {
  constructor(private readonly rt: IntegrationRuntime) {}

  private async token(accountId: string, requiredScopes?: string[]) {
    return this.rt.getGoogleAccessToken(accountId, 'google_calendar', requiredScopes);
  }

  private async api<T>(
    accountId: string,
    path: string,
    options: { method?: string; body?: unknown; acceptedStatuses?: number[] } = {},
  ) {
    const { token } = await this.token(accountId);
    try {
      return await this.rt.http.request<T>({
        accountId,
        provider: 'google_calendar',
        url: `https://www.googleapis.com/calendar/v3${path}`,
        init: {
          method: options.method || 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        },
        allowedHosts: GOOGLE_HOSTS,
        acceptedStatuses: options.acceptedStatuses,
        timeoutMs: 15_000,
      });
    } catch (err) {
      if (err instanceof IntegrationHttpError && (err.upstreamStatus === 401 || err.upstreamStatus === 403)) {
        throw new IntegrationHttpError({
          message: 'Permissão do Google Calendar ausente ou expirada. Reconecte o Calendar com o nível necessário.',
          status: 403,
          code: 'CALENDAR_SCOPE_OR_AUTH_REQUIRED',
        });
      }
      throw err;
    }
  }

  async getOverview(accountId: string): Promise<Partial<IntegrationOverview>> {
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    const items = await this.rt.store.listItems(accountId, 'google_calendar', { limit: 500 });
    const calendars = items.filter((i) => i.itemType === 'calendar_list');
    const selected = Array.isArray(conn?.settings?.selectedCalendarIds)
      ? (conn.settings.selectedCalendarIds as string[])
      : calendars.filter((c) => c.payload.primary === true).map((c) => String(c.payload.id || c.externalId));
    const events = items.filter((i) => i.itemType === 'calendar_event' && i.payload.status !== 'cancelled');
    const now = this.rt.nowFn();
    const next7 = events.filter((e) => {
      const t = Date.parse(String(e.payload.startIso));
      return Number.isFinite(t) && t >= now - 12 * 3600_000 && t <= now + 7 * 24 * 3600_000;
    }).length;
    const missing = envValue(this.rt.env, 'GOOGLE_OAUTH_CLIENT_ID') || envValue(this.rt.env, 'GOOGLE_CLIENT_ID')
      ? envValue(this.rt.env, 'GOOGLE_OAUTH_CLIENT_SECRET')
        ? []
        : ['GOOGLE_OAUTH_CLIENT_SECRET']
      : ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'];
    const hasWrite = Boolean(conn && conn.scopes.includes(CALENDAR_WRITE_SCOPES[1]));
    const pending = await this.rt.store.listActions(accountId, { provider: 'google_calendar', status: 'pending_approval', limit: 50 });
    return {
      configured: missing.length === 0,
      connected: conn?.status === 'connected',
      status: conn?.status === 'error' ? 'error' : conn?.status === 'connected' ? 'connected' : missing.length > 0 ? 'blocked' : 'needs_auth',
      missingConfig: missing,
      externalAccountLabel: conn?.externalAccountLabel,
      scopes: hasWrite ? CALENDAR_WRITE_SCOPES : CALENDAR_READ_SCOPES,
      lastSyncAt: conn?.lastSyncAt,
      lastError: conn?.lastError,
      lastErrorCode: conn?.lastErrorCode,
      pendingActions: pending.length,
      counts: {
        calendars: calendars.length,
        selectedCalendars: selected.length,
        events: events.length,
        upcoming7d: next7,
        writeEnabled: hasWrite ? 1 : 0,
      },
      settingsSummary: {
        selectedCalendarIds: selected,
        timeZone: (conn?.settings?.timeZone as string | undefined) || 'America/Sao_Paulo',
        writeEnabled: hasWrite,
        recurringInstances: events.filter((e) => Boolean(e.payload.recurringEventId)).length,
      },
    };
  }

  private async syncCalendarList(accountId: string): Promise<IntegrationItem[]> {
    const fetchedAt = new Date(this.rt.nowFn()).toISOString();
    const items: IntegrationItem[] = [];
    let pageToken: string | undefined;
    let guard = 0;
    do {
      const qs = new URLSearchParams({ maxResults: '250', minAccessRole: 'reader' });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await this.api<{
        items?: Array<Record<string, unknown>>;
        nextPageToken?: string;
      }>(accountId, `/users/me/calendarList?${qs.toString()}`);
      for (const raw of res.data?.items || []) {
        const id = safeText(raw.id, 300);
        if (!id) continue;
        items.push({
          accountId,
          provider: 'google_calendar',
          itemType: 'calendar_list',
          externalId: id,
          payload: {
            id,
            summary: safeText(raw.summaryOverride || raw.summary || id, 200),
            description: safeText(raw.description, 500),
            primary: Boolean(raw.primary),
            accessRole: safeText(raw.accessRole, 40),
            timeZone: raw.timeZone ? safeText(raw.timeZone, 64) : undefined,
            backgroundColor: raw.backgroundColor ? safeText(raw.backgroundColor, 20) : undefined,
            selected: Boolean(raw.selected),
            untrustedExternalContent: true,
          },
          fetchedAt,
        });
      }
      pageToken = res.data?.nextPageToken;
      guard += 1;
    } while (pageToken && guard < 10);
    await this.rt.store.upsertItems(items);
    return items;
  }

  async getCalendars(accountId: string) {
    const items = await this.rt.store.listItems(accountId, 'google_calendar', { types: ['calendar_list'], limit: 250 });
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    const settingsSelected = Array.isArray(conn?.settings?.selectedCalendarIds)
      ? new Set((conn.settings.selectedCalendarIds as unknown[]).map(String))
      : null;
    return {
      ok: true,
      calendars: items.map((i) => ({
        id: String(i.payload.id || i.externalId),
        summary: String(i.payload.summary || i.externalId),
        primary: Boolean(i.payload.primary),
        accessRole: i.payload.accessRole,
        timeZone: i.payload.timeZone,
        selected: settingsSelected
          ? settingsSelected.has(String(i.payload.id || i.externalId))
          : Boolean(i.payload.primary),
      })),
      timeZone: (conn?.settings?.timeZone as string | undefined) || 'America/Sao_Paulo',
    };
  }

  async saveCalendars(accountId: string, calendarIdsInput: unknown): Promise<{ ok: true; selectedCalendarIds: string[] }> {
    if (!Array.isArray(calendarIdsInput) || calendarIdsInput.length === 0) {
      throw new IntegrationHttpError({ message: 'Selecione ao menos um calendário autorizado.', status: 400, code: 'CALENDAR_REQUIRED' });
    }
    const wanted = Array.from(new Set(calendarIdsInput.map((v) => String(v))));
    if (wanted.length > 15) {
      throw new IntegrationHttpError({ message: 'Máximo de 15 calendários por conta.', status: 400, code: 'TOO_MANY_CALENDARS' });
    }
    const known = await this.rt.store.listItems(accountId, 'google_calendar', { types: ['calendar_list'], limit: 250 });
    const knownIds = new Set(known.map((i) => i.externalId));
    if (knownIds.size === 0) {
      throw new IntegrationHttpError({ message: 'Sincronize o Calendar antes de selecionar calendários.', status: 400, code: 'CALENDARS_NOT_SYNCED' });
    }
    if (wanted.some((id) => !knownIds.has(id))) {
      throw new IntegrationHttpError({ message: 'Calendário não autorizado ou não encontrado na sua lista.', status: 403, code: 'CALENDAR_NOT_AUTHORIZED' });
    }
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    if (!conn) throw new IntegrationHttpError({ message: 'Conecte o Google Calendar primeiro.', status: 401, code: 'CALENDAR_NOT_CONNECTED' });
    const now = new Date(this.rt.nowFn()).toISOString();
    await this.rt.store.saveConnection({
      ...conn,
      settings: { ...conn.settings, selectedCalendarIds: wanted },
      updatedAt: now,
    });
    await this.rt.audit(accountId, 'google_calendar', 'calendars_selected', 'ok', `${wanted.length} calendário(s)`);
    return { ok: true, selectedCalendarIds: wanted };
  }

  async saveTimeZone(accountId: string, timeZoneInput: unknown) {
    if (!isValidIanaTimeZone(timeZoneInput)) {
      throw new IntegrationHttpError({ message: 'Timezone IANA inválido.', status: 400, code: 'INVALID_TIMEZONE' });
    }
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    if (!conn) throw new IntegrationHttpError({ message: 'Conecte o Google Calendar primeiro.', status: 401, code: 'CALENDAR_NOT_CONNECTED' });
    await this.rt.store.saveConnection({
      ...conn,
      settings: { ...conn.settings, timeZone: timeZoneInput },
      updatedAt: new Date(this.rt.nowFn()).toISOString(),
    });
    return { ok: true, timeZone: timeZoneInput };
  }

  private async clearCalendarEvents(accountId: string, calendarId: string): Promise<void> {
    const items = await this.rt.store.listItems(accountId, 'google_calendar', { types: ['calendar_event'], limit: 500 });
    for (const item of items) {
      if (String(item.payload.calendarId) === calendarId) {
        await this.rt.store.deleteItem(accountId, 'google_calendar', 'calendar_event', item.externalId);
      }
    }
  }

  private async fetchCalendarEvents(
    accountId: string,
    calendarId: string,
    calendarSummary: string,
    options: { syncToken?: string; forceFull?: boolean },
  ): Promise<{ notModified?: boolean; events: RawGoogleEvent[]; nextSyncToken?: string; full: boolean }> {
    let pageToken: string | undefined;
    let syncToken = options.forceFull ? undefined : options.syncToken;
    let usingSyncToken = Boolean(syncToken);
    let full = !syncToken;
    const events: RawGoogleEvent[] = [];
    let nextSyncToken: string | undefined;
    let pages = 0;
    let restartedAfter410 = false;

    while (pages < INTEGRATION_LIMITS.CALENDAR_MAX_PAGES) {
      const qs = new URLSearchParams({ maxResults: '2500', singleEvents: 'true' });
      if (usingSyncToken) qs.set('syncToken', syncToken as string);
      if (pageToken) qs.set('pageToken', pageToken);
      const path = `/calendars/${encodeURIComponent(calendarId)}/events?${qs.toString()}`;
      try {
        const res = await this.api<{ items?: RawGoogleEvent[]; nextPageToken?: string; nextSyncToken?: string }>(accountId, path, { acceptedStatuses: [410] });
        if (res.status === 410) {
          if (!restartedAfter410) {
            restartedAfter410 = true;
            await this.clearCalendarEvents(accountId, calendarId);
            await this.rt.store.saveSyncState({
              accountId,
              provider: 'google_calendar',
              resourceKey: `calendar:events:${calendarId}`,
              cursor: undefined,
              metadata: { resetReason: '410_gone' },
              lastSyncedAt: undefined,
              updatedAt: new Date(this.rt.nowFn()).toISOString(),
            });
            syncToken = undefined;
            usingSyncToken = false;
            full = true;
            pageToken = undefined;
            pages = 0;
            continue;
          }
          throw new IntegrationHttpError({ message: 'Sincronização incremental do Calendar expirou novamente (410).', status: 502, code: 'CALENDAR_SYNC_410' });
        }
        for (const event of res.data?.items || []) events.push(event);
        if (res.data?.nextPageToken) {
          if (usingSyncToken) {
            // Incremental paging uses pageToken while preserving the original syncToken.
          }
          pageToken = res.data.nextPageToken;
          pages += 1;
          continue;
        }
        nextSyncToken = res.data?.nextSyncToken;
        break;
      } catch (err) {
        if (err instanceof IntegrationHttpError && err.code === 'CALENDAR_SYNC_410') throw err;
        throw err;
      }
    }
    if (pageToken) {
      throw new IntegrationHttpError({
        message: 'Sincronização do Calendar excedeu o limite de páginas; nenhum cursor parcial foi salvo.',
        status: 502,
        code: 'CALENDAR_SYNC_TRUNCATED',
      });
    }
    return { events, nextSyncToken, full };
  }

  async sync(accountId: string, options: { forceFull?: boolean } = {}) {
    const nowIso = new Date(this.rt.nowFn()).toISOString();
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    if (!conn || conn.status !== 'connected') {
      throw new IntegrationHttpError({ message: 'Conecte o Google Calendar antes de sincronizar.', status: 401, code: 'CALENDAR_NOT_CONNECTED' });
    }
    if (!hasAnyScope(conn, [...CALENDAR_READ_SCOPES, CALENDAR_WRITE_SCOPES[1]])) {
      throw new IntegrationHttpError({ message: 'Escopo de leitura do Calendar não concedido.', status: 403, code: 'CALENDAR_SCOPE_REQUIRED' });
    }
    try {
      const calendars = await this.syncCalendarList(accountId);
      const selectedSetting = Array.isArray(conn.settings.selectedCalendarIds)
        ? (conn.settings.selectedCalendarIds as unknown[]).map(String)
        : null;
      const knownIds = new Set(calendars.map((c) => c.externalId));
      const selected = (selectedSetting && selectedSetting.length > 0 ? selectedSetting : calendars.filter((c) => c.payload.primary === true).map((c) => c.externalId))
        .filter((id) => knownIds.has(id));
      if (selected.length === 0 && calendars[0]) selected.push(calendars[0].externalId);
      if (!selectedSetting || selectedSetting.some((id) => !knownIds.has(id))) {
        await this.rt.store.saveConnection({
          ...conn,
          settings: { ...conn.settings, selectedCalendarIds: selected },
          updatedAt: nowIso,
        });
      }

      const fetchedAt = new Date(this.rt.nowFn()).toISOString();
      let totalUpserted = 0;
      let totalDeleted = 0;
      const perCalendar: Array<{ calendarId: string; full: boolean; upserted: number; deleted: number; incremental: boolean; syncTokenStored: boolean }> = [];

      for (const calendarId of selected) {
        const calSummary = String(calendars.find((c) => c.externalId === calendarId)?.payload.summary || calendarId);
        const stateKey = `calendar:events:${calendarId}`;
        const state = await this.rt.store.getSyncState(accountId, 'google_calendar', stateKey);
        const fetched = await this.fetchCalendarEvents(accountId, calendarId, calSummary, {
          syncToken: state?.cursor,
          forceFull: options.forceFull,
        });
        let upserted = 0;
        let deleted = 0;
        const items: IntegrationItem[] = [];
        for (const raw of fetched.events) {
          const rawId = safeText(raw.id, 1024);
          if (!rawId) continue;
          const externalId = `${calendarId}::${rawId}`;
          if (raw.status === 'cancelled') {
            await this.rt.store.deleteItem(accountId, 'google_calendar', 'calendar_event', externalId);
            deleted += 1;
            continue;
          }
          const normalized = normalizeGoogleCalendarEvent(calendarId, calSummary, raw, calSummary);
          if (!normalized) continue;
          const existing = (await this.rt.store.listItems(accountId, 'google_calendar', { types: ['calendar_event'], externalIds: [externalId], limit: 1 }))[0];
          if (existing?.payload.missionId && !normalized.missionId) normalized.missionId = String(existing.payload.missionId);
          items.push(toCalendarItem(accountId, normalized, fetchedAt));
        }
        if (items.length > 0) {
          await this.rt.store.upsertItems(items);
          upserted = items.length;
        }
        totalUpserted += upserted;
        totalDeleted += deleted;
        const cursor = fetched.nextSyncToken || (fetched.full ? undefined : state?.cursor);
        await this.rt.store.saveSyncState({
          accountId,
          provider: 'google_calendar',
          resourceKey: stateKey,
          cursor,
          metadata: { calendarId, calendarSummary: calSummary, incremental: !fetched.full, lastPageCount: fetched.events.length },
          lastSyncedAt: fetchedAt,
          updatedAt: fetchedAt,
        });
        perCalendar.push({
          calendarId,
          full: fetched.full,
          upserted,
          deleted,
          incremental: !fetched.full,
          syncTokenStored: Boolean(cursor),
        });
      }

      const latest = await this.rt.store.getConnection(accountId, 'google_calendar');
      await this.rt.store.saveConnection({
        ...(latest || conn),
        status: 'connected',
        lastSyncAt: fetchedAt,
        lastError: undefined,
        lastErrorCode: undefined,
        settings: {
          ...(latest?.settings || conn.settings),
          selectedCalendarIds: selected,
          timeZone: (latest?.settings?.timeZone as string | undefined) || (conn.settings.timeZone as string | undefined) || 'America/Sao_Paulo',
        },
        updatedAt: fetchedAt,
      });
      await this.rt.audit(accountId, 'google_calendar', 'sync', 'ok', `${selected.length} calendário(s); ${totalUpserted} evento(s); ${totalDeleted} remoção(ões)`);
      return {
        ok: true,
        provider: 'google_calendar' as const,
        syncedAt: fetchedAt,
        calendars: perCalendar,
        upserted: totalUpserted,
        deleted: totalDeleted,
        note: 'Sincronização incremental usa nextSyncToken; 410 Gone limpa o cache local e refaz a sincronização completa.',
      };
    } catch (err) {
      const code = err instanceof IntegrationHttpError ? err.code : 'CALENDAR_SYNC_FAILED';
      const message = err instanceof Error ? err.message : 'Falha ao sincronizar Google Calendar.';
      const latest = await this.rt.store.getConnection(accountId, 'google_calendar');
      if (latest) {
        await this.rt.store.saveConnection({
          ...latest,
          status: 'error',
          lastError: message.slice(0, 300),
          lastErrorCode: code,
          updatedAt: nowIso,
        });
      }
      await this.rt.audit(accountId, 'google_calendar', 'sync', 'error', code);
      throw err;
    }
  }

  async listEvents(accountId: string, filter: { fromIso?: string; toIso?: string; calendarId?: string; limit?: number; includeCancelled?: boolean } = {}) {
    const items = await this.rt.store.listItems(accountId, 'google_calendar', { types: ['calendar_event'], limit: 500 });
    const fromMs = filter.fromIso ? Date.parse(filter.fromIso) : -Infinity;
    const toMs = filter.toIso ? Date.parse(filter.toIso) : Infinity;
    const rows = items
      .filter((i) => filter.includeCancelled || i.payload.status !== 'cancelled')
      .filter((i) => !filter.calendarId || i.payload.calendarId === filter.calendarId)
      .filter((i) => {
        if (i.payload.allDay) {
          const start = Date.parse(`${String(i.payload.startDate || i.payload.startIso)}T00:00:00.000Z`);
          const end = Date.parse(`${String(i.payload.endDate || i.payload.endIso)}T00:00:00.000Z`);
          return end >= fromMs && start <= toMs;
        }
        const start = Date.parse(String(i.payload.startIso));
        const end = Date.parse(String(i.payload.endIso));
        return Number.isFinite(start) && Number.isFinite(end) && end >= fromMs && start <= toMs;
      })
      .sort((a, b) => String(a.payload.startIso).localeCompare(String(b.payload.startIso)))
      .slice(0, Math.min(500, filter.limit ?? 200));
    return rows;
  }

  async agenda(accountId: string, options: { fromIso?: string; toIso?: string; days?: number } = {}) {
    const now = this.rt.nowFn();
    const fromIso = options.fromIso || new Date(now - 12 * 3600_000).toISOString();
    const days = Math.min(31, Math.max(1, options.days ?? 7));
    const toIso = options.toIso || new Date(now + days * 24 * 3600_000).toISOString();
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    const items = await this.listEvents(accountId, { fromIso, toIso, limit: 300 });
    return {
      ok: true,
      connected: conn?.status === 'connected',
      lastSyncAt: conn?.lastSyncAt,
      timeZone: (conn?.settings?.timeZone as string | undefined) || 'America/Sao_Paulo',
      fromIso,
      toIso,
      events: items.map((i) => ({
        externalId: i.externalId,
        ...i.payload,
        untrustedExternalContent: true,
      })),
    };
  }

  findConflicts(
    accountId: string,
    candidate: { allDay: boolean; startIso: string; endIso: string; calendarId?: string; excludeExternalId?: string },
    existingItems: IntegrationItem[],
  ) {
    return existingItems
      .filter((i) => i.itemType === 'calendar_event' && i.payload.status !== 'cancelled')
      .filter((i) => i.externalId !== candidate.excludeExternalId)
      .filter((i) => calendarEventsOverlap(
        { allDay: Boolean(i.payload.allDay), startIso: String(i.payload.startIso), endIso: String(i.payload.endIso) },
        candidate,
      ))
      .map((i) => ({
        externalId: i.externalId,
        calendarId: i.payload.calendarId,
        eventId: i.payload.eventId,
        summary: i.payload.summary,
        allDay: Boolean(i.payload.allDay),
        startIso: i.payload.startIso,
        endIso: i.payload.endIso,
        htmlLink: i.payload.htmlLink,
      }));
  }

  async previewTimeBlocks(accountId: string, body: Record<string, unknown>) {
    const date = String(body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new IntegrationHttpError({ message: 'date deve estar em YYYY-MM-DD.', status: 400, code: 'INVALID_DATE' });
    }
    const durationMinutes = Number(body.durationMinutes ?? 60);
    if (!Number.isFinite(durationMinutes) || durationMinutes < 15 || durationMinutes > 480) {
      throw new IntegrationHttpError({ message: 'durationMinutes deve estar entre 15 e 480.', status: 400, code: 'INVALID_DURATION' });
    }
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    const timeZone = isValidIanaTimeZone(body.timeZone)
      ? body.timeZone
      : (conn?.settings?.timeZone as string | undefined) || 'America/Sao_Paulo';
    const preferredStart = /^\d{2}:\d{2}$/.test(String(body.preferredStart || '')) ? String(body.preferredStart) : '08:00';
    const preferredEnd = /^\d{2}:\d{2}$/.test(String(body.preferredEnd || '')) ? String(body.preferredEnd) : '22:00';
    const dayStart = DateTime.fromISO(`${date}T${preferredStart}:00`, { zone: timeZone });
    const dayEnd = DateTime.fromISO(`${date}T${preferredEnd}:00`, { zone: timeZone });
    if (!dayStart.isValid || !dayEnd.isValid || dayEnd.toMillis() <= dayStart.toMillis()) {
      throw new IntegrationHttpError({ message: 'Janela preferida inválida.', status: 400, code: 'INVALID_WINDOW' });
    }
    const events = await this.listEvents(accountId, {
      fromIso: dayStart.toUTC().toISO() || undefined,
      toIso: dayEnd.toUTC().toISO() || undefined,
      calendarId: typeof body.calendarId === 'string' && body.calendarId.trim() ? body.calendarId.trim() : undefined,
      limit: 200,
    });
    const busy = events
      .map((i) => {
        let startMs: number;
        let endMs: number;
        if (i.payload.allDay) {
          const startDate = String(i.payload.startDate || i.payload.startIso);
          const endDate = String(i.payload.endDate || i.payload.endIso);
          const s = DateTime.fromISO(`${startDate}T00:00:00`, { zone: timeZone });
          const e = DateTime.fromISO(`${endDate}T00:00:00`, { zone: timeZone });
          startMs = s.toMillis();
          endMs = e.toMillis();
        } else {
          startMs = Date.parse(String(i.payload.startIso));
          endMs = Date.parse(String(i.payload.endIso));
        }
        return { startMs, endMs, summary: String(i.payload.summary || ''), eventId: i.payload.eventId };
      })
      .filter((b) => Number.isFinite(b.startMs) && Number.isFinite(b.endMs) && b.endMs > dayStart.toMillis() && b.startMs < dayEnd.toMillis())
      .sort((a, b) => a.startMs - b.startMs);

    const durationMs = Math.round(durationMinutes * 60_000);
    const slots: Array<{ startIso: string; endIso: string; startTime: string; endTime: string; timeZone: string }> = [];
    let cursor = dayStart.toMillis();
    const endLimit = dayEnd.toMillis();
    const pushSlot = (startMs: number) => {
      const s = DateTime.fromMillis(startMs, { zone: timeZone });
      const e = DateTime.fromMillis(startMs + durationMs, { zone: timeZone });
      slots.push({
        startIso: s.toUTC().toISO() as string,
        endIso: e.toUTC().toISO() as string,
        startTime: s.toFormat('HH:mm'),
        endTime: e.toFormat('HH:mm'),
        timeZone,
      });
    };
    for (const block of busy) {
      if (block.startMs > cursor && block.startMs - cursor >= durationMs) {
        pushSlot(cursor);
        if (slots.length >= 3) break;
      }
      cursor = Math.max(cursor, block.endMs);
      if (cursor + durationMs > endLimit) break;
    }
    if (slots.length < 3 && endLimit - cursor >= durationMs) pushSlot(cursor);
    return {
      ok: true,
      date,
      timeZone,
      durationMinutes,
      window: { start: dayStart.toUTC().toISO(), end: dayEnd.toUTC().toISO() },
      busy: busy.map((b) => ({
        startIso: new Date(b.startMs).toISOString(),
        endIso: new Date(b.endMs).toISOString(),
        summary: b.summary,
        eventId: b.eventId,
      })),
      proposals: slots.slice(0, 3),
      source: events.length > 0 ? 'synced_calendar_cache' : 'empty_cache',
      note: 'Propostas calculadas sobre eventos sincronizados; nenhum evento foi criado.',
    };
  }

  async createAction(accountId: string, body: Record<string, unknown>): Promise<{ ok: true; action: IntegrationAction; deduplicated: boolean }> {
    const conn = await this.rt.store.getConnection(accountId, 'google_calendar');
    if (!conn || conn.status !== 'connected') {
      throw new IntegrationHttpError({ message: 'Conecte o Google Calendar antes de propor ações.', status: 401, code: 'CALENDAR_NOT_CONNECTED' });
    }
    if (!hasAnyScope(conn, CALENDAR_WRITE_SCOPES)) {
      throw new IntegrationHttpError({
        message: 'A conexão atual do Calendar é somente leitura. Reconecte concedendo calendar.events para propor escritas.',
        status: 403,
        code: 'CALENDAR_WRITE_SCOPE_REQUIRED',
      });
    }
    const actionType = String(body.type || '');
    const payload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? (body.payload as Record<string, unknown>)
      : {};
    const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 160)
      : `gcal_${crypto.randomBytes(12).toString('hex')}`;
    const now = this.rt.nowFn();
    const nowIso = new Date(now).toISOString();
    const existingItems = await this.rt.store.listItems(accountId, 'google_calendar', { types: ['calendar_event'], limit: 500 });
    const selected = Array.isArray(conn.settings.selectedCalendarIds) ? (conn.settings.selectedCalendarIds as string[]) : [];
    const defaultCalendarId = selected[0] || 'primary';

    let preview: Record<string, unknown>;
    let targetKey: string | undefined;
    const request: Record<string, unknown> = { ...payload };

    if (actionType === 'create_event') {
      const title = safeText(payload.title, 200).trim();
      if (!title) throw new IntegrationHttpError({ message: 'title é obrigatório.', status: 400, code: 'EVENT_TITLE_REQUIRED' });
      const calendarId = typeof payload.calendarId === 'string' && payload.calendarId.trim() ? payload.calendarId.trim() : defaultCalendarId;
      if (selected.length > 0 && !selected.includes(calendarId)) {
        throw new IntegrationHttpError({ message: 'Calendário não selecionado para escrita.', status: 403, code: 'CALENDAR_NOT_SELECTED' });
      }
      const startIsoRaw = isoOrUndefined(payload.startIso);
      const endIsoRaw = isoOrUndefined(payload.endIso);
      if (!startIsoRaw || !endIsoRaw) {
        throw new IntegrationHttpError({ message: 'startIso e endIso (ISO 8601) são obrigatórios.', status: 400, code: 'EVENT_TIME_REQUIRED' });
      }
      const startMs = Date.parse(startIsoRaw);
      const endMs = Date.parse(endIsoRaw);
      if (!(endMs > startMs)) {
        throw new IntegrationHttpError({ message: 'endIso deve ser posterior a startIso.', status: 400, code: 'EVENT_TIME_INVALID' });
      }
      if (endMs - startMs > 31 * 24 * 3600_000) {
        throw new IntegrationHttpError({ message: 'Evento excede duração máxima de 31 dias.', status: 400, code: 'EVENT_TOO_LONG' });
      }
      const timeZone = isValidIanaTimeZone(payload.timeZone)
        ? payload.timeZone
        : (conn.settings.timeZone as string | undefined) || 'America/Sao_Paulo';
      const conflicts = this.findConflicts(
        accountId,
        { allDay: false, startIso: startIsoRaw, endIso: endIsoRaw, calendarId },
        existingItems,
      );
      request.calendarId = calendarId;
      request.title = title;
      request.startIso = startIsoRaw;
      request.endIso = endIsoRaw;
      request.timeZone = timeZone;
      request.description = safeText(payload.description, 2000);
      request.location = safeText(payload.location, 300);
      request.missionId = typeof payload.missionId === 'string' && payload.missionId.trim() ? payload.missionId.trim().slice(0, 200) : undefined;
      targetKey = calendarId;
      preview = {
        action: 'Criar evento (requer aprovação)',
        summary: `${title} — ${startIsoRaw} → ${endIsoRaw} (${timeZone})`,
        calendarId,
        conflicts,
        requiresConfirmation: conflicts.length > 0,
        confirmationHint: conflicts.length > 0 ? 'Há conflito de horário; aprove com confirmConflicts=true após revisar.' : 'Nenhum conflito detectado no cache sincronizado.',
        externalEffect: 'google_calendar.events.insert',
        missionId: request.missionId || null,
      };
    } else if (actionType === 'update_event' || actionType === 'delete_event') {
      const calendarId = typeof payload.calendarId === 'string' && payload.calendarId.trim() ? payload.calendarId.trim() : defaultCalendarId;
      const eventId = safeText(payload.eventId, 1024).trim();
      if (!eventId) throw new IntegrationHttpError({ message: 'eventId é obrigatório.', status: 400, code: 'EVENT_ID_REQUIRED' });
      if (selected.length > 0 && !selected.includes(calendarId)) {
        throw new IntegrationHttpError({ message: 'Calendário não selecionado.', status: 403, code: 'CALENDAR_NOT_SELECTED' });
      }
      const local = existingItems.find((i) => i.payload.calendarId === calendarId && i.payload.eventId === eventId);
      if (!local) {
        throw new IntegrationHttpError({ message: 'Evento não encontrado no cache sincronizado. Sincronize novamente.', status: 404, code: 'EVENT_NOT_FOUND' });
      }
      const scope = payload.scope === 'series' ? 'series' : 'instance';
      const recurringEventId = local.payload.recurringEventId ? String(local.payload.recurringEventId) : undefined;
      if (scope === 'series' && !recurringEventId && !Array.isArray(local.payload.recurrence)) {
        throw new IntegrationHttpError({ message: 'Este evento não pertence a uma série recorrente.', status: 400, code: 'EVENT_NOT_RECURRING' });
      }
      const targetEventId = scope === 'series' ? (recurringEventId || eventId) : eventId;
      request.calendarId = calendarId;
      request.eventId = eventId;
      request.targetEventId = targetEventId;
      request.scope = scope;
      request.timeZone = isValidIanaTimeZone(payload.timeZone)
        ? payload.timeZone
        : (local.payload.timeZone as string | undefined) || (conn.settings.timeZone as string | undefined) || 'America/Sao_Paulo';
      targetKey = `${calendarId}::${targetEventId}`;
      if (actionType === 'update_event') {
        const startIso = payload.startIso ? isoOrUndefined(payload.startIso) : String(local.payload.startIso);
        const endIso = payload.endIso ? isoOrUndefined(payload.endIso) : String(local.payload.endIso);
        if (!startIso || !endIso || !(Date.parse(endIso) > Date.parse(startIso))) {
          throw new IntegrationHttpError({ message: 'Intervalo startIso/endIso inválido.', status: 400, code: 'EVENT_TIME_INVALID' });
        }
        if (scope === 'series' && (payload.startIso || payload.endIso)) {
          throw new IntegrationHttpError({
            message: 'Alteração de horário de série recorrente não é suportada com segurança; edite uma ocorrência individual ou Title/descrição/local da série.',
            status: 400,
            code: 'SERIES_TIME_EDIT_UNSUPPORTED',
          });
        }
        const allDay = Boolean(local.payload.allDay);
        request.title = payload.title !== undefined ? safeText(payload.title, 200).trim() : String(local.payload.summary || '');
        if (!request.title) throw new IntegrationHttpError({ message: 'title não pode ficar vazio.', status: 400, code: 'EVENT_TITLE_REQUIRED' });
        request.startIso = startIso;
        request.endIso = endIso;
        request.description = payload.description !== undefined ? safeText(payload.description, 2000) : String(local.payload.description || '');
        request.location = payload.location !== undefined ? safeText(payload.location, 300) : String(local.payload.location || '');
        const conflicts = scope === 'series'
          ? []
          : this.findConflicts(
              accountId,
              { allDay, startIso, endIso, calendarId, excludeExternalId: local.externalId },
              existingItems,
            );
        preview = {
          action: scope === 'series' ? 'Editar série recorrente (requer aprovação)' : 'Editar evento (requer aprovação)',
          summary: `${request.title} — ${startIso} → ${endIso}`,
          calendarId,
          eventId,
          targetEventId,
          scope,
          before: {
            summary: local.payload.summary,
            startIso: local.payload.startIso,
            endIso: local.payload.endIso,
          },
          conflicts,
          requiresConfirmation: conflicts.length > 0,
          confirmationHint: conflicts.length > 0 ? 'Há conflito de horário; aprove com confirmConflicts=true.' : 'Nenhum conflito detectado.',
          externalEffect: 'google_calendar.events.patch',
        };
      } else {
        preview = {
          action: scope === 'series' ? 'Excluir série recorrente (requer aprovação)' : 'Excluir evento (requer aprovação)',
          summary: `${local.payload.summary} — ${local.payload.startIso}`,
          calendarId,
          eventId,
          targetEventId,
          scope,
          conflicts: [],
          requiresConfirmation: false,
          externalEffect: 'google_calendar.events.delete',
        };
      }
    } else {
      throw new IntegrationHttpError({ message: 'type deve ser create_event, update_event ou delete_event.', status: 400, code: 'INVALID_ACTION_TYPE' });
    }

    const action: IntegrationAction = {
      id: `gcalact_${crypto.randomBytes(9).toString('hex')}`,
      accountId,
      provider: 'google_calendar',
      actionType,
      targetKey,
      idempotencyKey,
      status: 'pending_approval',
      request,
      preview,
      createdAt: nowIso,
      expiresAt: new Date(now + 7 * 24 * 3600_000).toISOString(),
    };
    const stored = await this.rt.store.createAction(action);
    await this.rt.audit(accountId, 'google_calendar', `action_proposed:${actionType}`, stored.deduplicated ? 'deduplicated' : 'ok', stored.action.id);
    return { ok: true, action: stored.action, deduplicated: stored.deduplicated };
  }

  private buildGoogleEventBody(request: Record<string, unknown>, includeId?: string): Record<string, unknown> {
    const timeZone = String(request.timeZone || 'America/Sao_Paulo');
    const description = [String(request.description || '').trim(), request.missionId ? `[META mission:${request.missionId}]` : '']
      .filter(Boolean)
      .join('\n\n');
    const body: Record<string, unknown> = {
      summary: String(request.title || ''),
      ...(description ? { description } : {}),
      ...(request.location ? { location: String(request.location) } : {}),
      start: { dateTime: String(request.startIso), timeZone },
      end: { dateTime: String(request.endIso), timeZone },
      extendedProperties: {
        private: {
          ...(request.missionId ? { metaMissionId: String(request.missionId) } : {}),
          metaSource: 'meta_v3_integration',
        },
      },
    };
    if (includeId) body.id = includeId;
    return body;
  }

  async approveAction(action: IntegrationAction, decision: { confirmConflicts?: boolean } = {}): Promise<IntegrationAction> {
    const now = this.rt.nowFn();
    const nowIso = new Date(now).toISOString();
    if (action.status !== 'pending_approval') {
      throw new IntegrationHttpError({ message: `Ação já está em estado ${action.status}.`, status: 409, code: 'ACTION_NOT_PENDING' });
    }
    if (action.expiresAt && Date.parse(action.expiresAt) <= now) {
      await this.rt.store.updateAction({ ...action, status: 'expired', decidedAt: nowIso });
      throw new IntegrationHttpError({ message: 'Ação expirada. Crie uma nova proposta.', status: 410, code: 'ACTION_EXPIRED' });
    }
    const previewConflicts = Array.isArray(action.preview.conflicts) ? action.preview.conflicts : [];
    if (previewConflicts.length > 0 && decision.confirmConflicts !== true) {
      throw new IntegrationHttpError({
        message: 'Há conflito de horário. Reenvie a aprovação com confirmConflicts=true após revisar os conflitos.',
        status: 409,
        code: 'CONFLICTS_REQUIRE_CONFIRMATION',
      });
    }
    await this.rt.store.updateAction({ ...action, status: 'approved', decidedAt: nowIso });
    try {
      const { connection } = await this.token(action.accountId, CALENDAR_WRITE_SCOPES);
      if (!connection) throw new Error('missing connection');
      const req = action.request;
      const calendarId = String(req.calendarId || 'primary');
      const timeZone = String(req.timeZone || 'America/Sao_Paulo');
      let result: Record<string, unknown>;

      if (action.actionType === 'create_event') {
        const eventId = `m${crypto.createHash('sha256').update(`${action.accountId}:${action.idempotencyKey}`).digest('hex').slice(0, 24)}`;
        let res;
        try {
          res = await this.api<RawGoogleEvent>(action.accountId, `/calendars/${encodeURIComponent(calendarId)}/events`, {
            method: 'POST',
            body: this.buildGoogleEventBody(req, eventId),
          });
        } catch (err) {
          if (err instanceof IntegrationHttpError && err.upstreamStatus === 409) {
            res = await this.api<RawGoogleEvent>(action.accountId, `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`);
          } else {
            throw err;
          }
        }
        const normalized = normalizeGoogleCalendarEvent(calendarId, calendarId, res.data, timeZone);
        if (normalized) {
          await this.rt.store.upsertItems([toCalendarItem(action.accountId, normalized, nowIso)]);
          if (req.missionId) {
            const mission = (await this.rt.store.listItems(action.accountId, 'google_calendar', { types: ['mission'], externalIds: [String(req.missionId)], limit: 1 }))[0]
              || (await this.rt.store.listItems(action.accountId, 'github', { types: ['mission'], externalIds: [String(req.missionId)], limit: 1 }))[0]
              || (await this.rt.store.listItems(action.accountId, 'gmail', { types: ['mission'], externalIds: [String(req.missionId)], limit: 1 }))[0]
              || (await this.rt.store.listItems(action.accountId, 'whatsapp', { types: ['mission'], externalIds: [String(req.missionId)], limit: 1 }))[0];
            if (mission) {
              await this.rt.store.upsertItems([{
                ...mission,
                payload: {
                  ...mission.payload,
                  calendarEventId: normalized.eventId,
                  calendarId,
                  calendarHtmlLink: normalized.htmlLink,
                  updatedAt: nowIso,
                },
                fetchedAt: nowIso,
              }]);
            }
          }
        }
        result = {
          eventId: normalized?.eventId || eventId,
          calendarId,
          htmlLink: normalized?.htmlLink || '',
          startIso: normalized?.startIso || req.startIso,
          endIso: normalized?.endIso || req.endIso,
          summary: normalized?.summary || req.title,
          idempotentEventId: eventId,
        };
      } else if (action.actionType === 'update_event') {
        const targetEventId = String(req.targetEventId || req.eventId);
        const body: Record<string, unknown> = {
          summary: String(req.title || ''),
          description: String(req.description || ''),
          ...(req.location ? { location: String(req.location) } : {}),
        };
        if (req.scope !== 'series') {
          body.start = { dateTime: String(req.startIso), timeZone };
          body.end = { dateTime: String(req.endIso), timeZone };
        }
        const res = await this.api<RawGoogleEvent>(
          action.accountId,
          `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(targetEventId)}`,
          { method: 'PATCH', body },
        );
        if (req.scope !== 'series') {
          const normalized = normalizeGoogleCalendarEvent(calendarId, calendarId, res.data, timeZone);
          if (normalized) await this.rt.store.upsertItems([toCalendarItem(action.accountId, normalized, nowIso)]);
        }
        result = {
          eventId: targetEventId,
          calendarId,
          scope: req.scope,
          summary: res.data?.summary || req.title,
          htmlLink: res.data?.htmlLink || '',
          updatedAt: isoOrUndefined(res.data?.updated) || nowIso,
        };
      } else if (action.actionType === 'delete_event') {
        const targetEventId = String(req.targetEventId || req.eventId);
        const res = await this.api<unknown>(
          action.accountId,
          `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(targetEventId)}`,
          { method: 'DELETE', acceptedStatuses: [404, 410] },
        );
        if (res.status < 300 || res.status === 404 || res.status === 410) {
          if (req.scope === 'series') {
            const items = await this.rt.store.listItems(action.accountId, 'google_calendar', { types: ['calendar_event'], limit: 500 });
            for (const item of items) {
              if (item.payload.calendarId === calendarId && (item.payload.eventId === targetEventId || item.payload.recurringEventId === targetEventId)) {
                await this.rt.store.deleteItem(action.accountId, 'google_calendar', 'calendar_event', item.externalId);
              }
            }
          } else {
            await this.rt.store.deleteItem(action.accountId, 'google_calendar', 'calendar_event', `${calendarId}::${req.eventId}`);
          }
        }
        result = { eventId: targetEventId, calendarId, scope: req.scope, deleted: true, upstreamStatus: res.status };
      } else {
        throw new IntegrationHttpError({ message: 'Tipo de ação desconhecido.', status: 400, code: 'INVALID_ACTION_TYPE' });
      }

      const executed: IntegrationAction = {
        ...action,
        status: 'executed',
        decidedAt: nowIso,
        executedAt: new Date(this.rt.nowFn()).toISOString(),
        result,
      };
      await this.rt.store.updateAction(executed);
      await this.rt.audit(action.accountId, 'google_calendar', `action_executed:${action.actionType}`, 'ok', String(result.eventId || action.id));
      return executed;
    } catch (err) {
      const code = err instanceof IntegrationHttpError ? err.code : 'ACTION_EXECUTION_FAILED';
      const message = err instanceof Error ? err.message : 'Falha ao executar ação no Google Calendar.';
      const failed: IntegrationAction = {
        ...action,
        status: 'failed',
        decidedAt: nowIso,
        executedAt: new Date(this.rt.nowFn()).toISOString(),
        error: `${code}: ${message}`.slice(0, 400),
      };
      await this.rt.store.updateAction(failed);
      await this.rt.audit(action.accountId, 'google_calendar', `action_failed:${action.actionType}`, 'error', code);
      throw err;
    }
  }
}
