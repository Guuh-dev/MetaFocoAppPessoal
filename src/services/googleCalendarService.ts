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
import { buildGoogleEventPayload, normalizeGoogleCalendarItem } from '../utils/calendarHelpers';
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
  daysAhead = 14,
): Promise<GoogleCalendarEvent[]> {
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
  const start = new Date(y, (m || 1) - 1, d || 1, hh || 9, mm || 0, 0);
  const end = new Date(start.getTime() + Math.max(15, Math.min(360, durationMin || 30)) * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:00`;
  return { startDateTime: fmt(start), endDateTime: fmt(end) };
}

export async function createDirectGoogleCalendarEvent(
  accessToken: string,
  item: GoogleCalendarCreateItem,
): Promise<{ eventId: string; htmlLink?: string }> {
  const timeZone = getBrowserTimeZone();
  const { startDateTime, endDateTime } = addMinutesToDateTimeLocal(
    item.data,
    item.horario,
    item.duracaoMin,
  );

  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        summary: item.titulo,
        description: item.descricao || 'Criado pelo Orion (META — Rotina & Disciplina)',
        start: { dateTime: startDateTime, timeZone },
        end: { dateTime: endDateTime, timeZone },
        reminders: {
          useDefault: false,
          overrides: [{ method: 'popup', minutes: 15 }],
        },
      }),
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
  if (item.novaData || item.novoHorario || item.novaDuracaoMin) {
    const targetDate = item.novaData || fallbackDate;
    const targetTime = item.novoHorario || '09:00';
    const { startDateTime, endDateTime } = addMinutesToDateTimeLocal(
      targetDate,
      targetTime,
      item.novaDuracaoMin || 45,
    );
    patchBody.start = { dateTime: startDateTime, timeZone };
    patchBody.end = { dateTime: endDateTime, timeZone };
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
