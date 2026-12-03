import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import type {
  GoogleCalendarCreateItem,
  GoogleCalendarEvent,
  GoogleCalendarUpdateItem,
  Mission,
} from '../types/meta';
import {
  buildGoogleEventPayload,
  isValidGoogleColorId,
  normalizeGoogleCalendarItem,
} from '../utils/calendarHelpers';
import { auth } from './firebaseClient';

export const SCOPES = ['https://www.googleapis.com/auth/calendar.events'];

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({ prompt: 'select_account consent' });

// Keep access token strictly in memory — never in localStorage or sessionStorage.
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface GoogleCalendarUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

function toPublicUser(user: User): GoogleCalendarUser {
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    photoURL: user.photoURL,
  };
}

export function initGoogleCalendarAuth(
  onAuthSuccess?: (user: GoogleCalendarUser, token: string) => void,
  onAuthDisconnected?: () => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(toPublicUser(user), cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthDisconnected?.();
    }
  });
}

export function subscribeFirebaseUser(
  onUserChange: (user: GoogleCalendarUser | null) => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    onUserChange(user ? toPublicUser(user) : null);
  });
}

export async function signInWithGoogleCalendar(): Promise<{
  user: GoogleCalendarUser;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter permissão do Google Calendar. Tente novamente.');
    }
    cachedAccessToken = credential.accessToken;
    return {
      user: toPublicUser(result.user),
      accessToken: cachedAccessToken,
    };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : '';
    if (code === 'auth/popup-closed-by-user') {
      throw new Error(
        'Login cancelado ou bloqueado (Erro 403). Se aparecer "acesso bloqueado", escolha a conta Google dona do projeto ou use o botão direto do calendário abaixo.',
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error(
        'O navegador bloqueou a janela do Google. Permita pop-ups ou use a exportação direta para o calendário abaixo.',
      );
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error(
        'Este domínio ainda não está autorizado no login Google. Use o botão "Calendário do celular (.ics)" ou "Abrir no Google Calendar" abaixo.',
      );
    }
    if (msg.includes('access_denied') || msg.includes('403')) {
      throw new Error(
        'Acesso bloqueado (Erro 403): este app está em modo de teste no Google Cloud. Entre com a conta principal ou adicione seu e-mail em Usuários de teste no Google Cloud Console.',
      );
    }
    throw err instanceof Error
      ? err
      : new Error('Não foi possível conectar com o Google Calendar agora.');
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleCalendar(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export function getCalendarAccessToken(): string | null {
  return cachedAccessToken;
}

function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

export async function listUpcomingGoogleEvents(
  accessToken: string,
  options: number | { daysAhead?: number; query?: string } = 14,
): Promise<GoogleCalendarEvent[]> {
  const daysAhead = typeof options === 'number' ? options : options.daysAhead ?? 14;
  const query = typeof options === 'object' ? options.query?.trim() : undefined;

  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + daysAhead);

  const params = new URLSearchParams({
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '50',
  });
  if (query) {
    params.set('q', query);
  }

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.error?.message || 'Não foi possível carregar seus eventos do Google Calendar.',
    );
  }

  const items = Array.isArray(data.items) ? data.items : [];
  return items
    .map(normalizeGoogleCalendarItem)
    .filter((evt: GoogleCalendarEvent | null): evt is GoogleCalendarEvent => Boolean(evt));
}

export interface RawGoogleCalendarEvent {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  colorId?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
}

export async function getGoogleCalendarEvent(
  accessToken: string,
  googleEventId: string,
): Promise<RawGoogleCalendarEvent> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(googleEventId)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.error?.message || 'Não foi possível carregar os detalhes do evento no Google Calendar.',
    );
  }

  return data as RawGoogleCalendarEvent;
}

export async function syncMissionToGoogleCalendar(
  accessToken: string,
  mission: Mission,
  attributeName: string,
): Promise<{ eventId: string; htmlLink?: string; updated: boolean }> {
  const timeZone = getBrowserTimeZone();
  const payload = buildGoogleEventPayload(mission, attributeName, timeZone);

  const isUpdate = Boolean(mission.googleEventId);
  const url = isUpdate
    ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(mission.googleEventId!)}`
    : 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

  const res = await fetch(url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  // If an existing linked event was manually deleted in Google Calendar (404/410), recreate it cleanly
  if (isUpdate && (res.status === 404 || res.status === 410)) {
    return syncMissionToGoogleCalendar(
      accessToken,
      { ...mission, googleEventId: undefined },
      attributeName,
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.error?.message || `Não foi possível enviar "${mission.title}" para o Google Calendar.`,
    );
  }

  return {
    eventId: String(data.id),
    htmlLink: typeof data.htmlLink === 'string' ? data.htmlLink : undefined,
    updated: isUpdate,
  };
}

export async function deleteMissionFromGoogleCalendar(
  accessToken: string,
  googleEventId: string,
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(googleEventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const data = await res.json().catch(() => ({}));
    throw new Error(
      data?.error?.message || 'Não foi possível excluir o evento do Google Calendar.',
    );
  }
}

function addMinutesToDateTimeLocal(dateStr: string, timeStr: string, durationMin: number): {
  startDateTime: string;
  endDateTime: string;
} {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '09:00').split(':').map(Number);
  const start = new Date(
    y,
    (m || 1) - 1,
    d || 1,
    Number.isFinite(hh) ? hh : 9,
    Number.isFinite(mm) ? mm : 0,
    0,
  );
  const end = new Date(start.getTime() + Math.max(15, Math.min(360, durationMin || 30)) * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:00`;
  return { startDateTime: fmt(start), endDateTime: fmt(end) };
}

function addOneDayDateString(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

function extractExistingDateTimeParts(existing: RawGoogleCalendarEvent): {
  date?: string;
  time?: string;
  durationMin?: number;
  allDay?: boolean;
} {
  if (existing.start?.date) {
    return {
      date: existing.start.date.slice(0, 10),
      allDay: true,
    };
  }
  if (existing.start?.dateTime) {
    const startDt = new Date(existing.start.dateTime);
    if (!Number.isNaN(startDt.getTime())) {
      const pad = (n: number) => String(n).padStart(2, '0');
      const date = `${startDt.getFullYear()}-${pad(startDt.getMonth() + 1)}-${pad(startDt.getDate())}`;
      const time = `${pad(startDt.getHours())}:${pad(startDt.getMinutes())}`;
      let durationMin: number | undefined;
      if (existing.end?.dateTime) {
        const endDt = new Date(existing.end.dateTime);
        if (!Number.isNaN(endDt.getTime())) {
          const diffMin = Math.round((endDt.getTime() - startDt.getTime()) / 60_000);
          if (diffMin > 0) durationMin = diffMin;
        }
      }
      return { date, time, durationMin, allDay: false };
    }
  }
  return {};
}

export async function createDirectGoogleCalendarEvent(
  accessToken: string,
  item: GoogleCalendarCreateItem,
): Promise<{ eventId: string; htmlLink?: string }> {
  const timeZone = getBrowserTimeZone();
  const reminderMinutes =
    typeof item.lembreteMinutos === 'number' &&
    Number.isFinite(item.lembreteMinutos) &&
    item.lembreteMinutos >= 0
      ? Math.min(40320, Math.round(item.lembreteMinutos))
      : 15;

  const body: Record<string, unknown> = {
    summary: item.titulo,
    description: item.descricao || 'Criado pelo Orion (META — Rotina & Disciplina)',
    reminders: {
      useDefault: false,
      overrides: [{ method: 'popup', minutes: reminderMinutes }],
    },
  };

  if (item.diaTodo) {
    body.start = { date: item.data };
    body.end = { date: addOneDayDateString(item.data) };
  } else {
    const { startDateTime, endDateTime } = addMinutesToDateTimeLocal(
      item.data,
      item.horario,
      item.duracaoMin,
    );
    body.start = { dateTime: startDateTime, timeZone };
    body.end = { dateTime: endDateTime, timeZone };
  }

  if (isValidGoogleColorId(item.colorId)) {
    body.colorId = item.colorId;
  }
  if (item.local?.trim()) {
    body.location = item.local.trim();
  }
  if (Array.isArray(item.recorrencia) && item.recorrencia.length > 0) {
    body.recurrence = item.recorrencia.filter((r) => typeof r === 'string' && r.trim().length > 0);
  }

  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.error?.message || `Não foi possível criar "${item.titulo}" no Google Calendar.`,
    );
  }

  return {
    eventId: String(data.id),
    htmlLink: typeof data.htmlLink === 'string' ? data.htmlLink : undefined,
  };
}

export async function updateDirectGoogleCalendarEvent(
  accessToken: string,
  item: GoogleCalendarUpdateItem,
  fallbackDate: string,
): Promise<void> {
  const timeZone = getBrowserTimeZone();
  const patchBody: Record<string, unknown> = {};
  if (item.novoTitulo) {
    patchBody.summary = item.novoTitulo;
  }
  if (typeof item.novaDescricao === 'string' && item.novaDescricao.trim()) {
    patchBody.description = item.novaDescricao;
  }
  if (isValidGoogleColorId(item.colorId)) {
    patchBody.colorId = item.colorId;
  }
  if (typeof item.novoLocal === 'string' && item.novoLocal.trim()) {
    patchBody.location = item.novoLocal.trim();
  }
  if (
    typeof item.lembreteMinutos === 'number' &&
    Number.isFinite(item.lembreteMinutos) &&
    item.lembreteMinutos >= 0
  ) {
    patchBody.reminders = {
      useDefault: false,
      overrides: [{ method: 'popup', minutes: Math.min(40320, Math.round(item.lembreteMinutos)) }],
    };
  }

  if (item.novaData || item.novoHorario || item.novaDuracaoMin) {
    let existingParts: ReturnType<typeof extractExistingDateTimeParts> = {};
    if (!item.novaData || !item.novoHorario || !item.novaDuracaoMin) {
      try {
        const existing = await getGoogleCalendarEvent(accessToken, item.googleEventId);
        existingParts = extractExistingDateTimeParts(existing);
      } catch (err) {
        // Re-throw 401 expiration immediately; otherwise fall back gracefully.
        if (err instanceof Error && err.message.includes('expirou')) {
          throw err;
        }
      }
    }

    const targetDate = item.novaData || existingParts.date || fallbackDate;
    if (existingParts.allDay && !item.novoHorario && !item.novaDuracaoMin) {
      patchBody.start = { date: targetDate };
      patchBody.end = { date: addOneDayDateString(targetDate) };
    } else {
      const targetTime = item.novoHorario || existingParts.time || '09:00';
      const targetDuration = item.novaDuracaoMin || existingParts.durationMin || 45;
      const { startDateTime, endDateTime } = addMinutesToDateTimeLocal(
        targetDate,
        targetTime,
        targetDuration,
      );
      patchBody.start = { dateTime: startDateTime, timeZone };
      patchBody.end = { dateTime: endDateTime, timeZone };
    }
  }

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(item.googleEventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(patchBody),
    },
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(
      data?.error?.message || `Não foi possível atualizar "${item.tituloAtual}" no Google Calendar.`,
    );
  }
}
