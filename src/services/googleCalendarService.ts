import {
  GoogleAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  type AuthCredential,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import type {
  GoogleCalendarCreateItem,
  GoogleCalendarEvent,
  GoogleCalendarSyncDiagnostics,
  GoogleCalendarUpdateItem,
  Mission,
} from '../types/meta';
import {
  buildGoogleEventPayload,
  isValidGoogleColorId,
  normalizeGoogleCalendarItem,
} from '../utils/calendarHelpers';
import { selectGoogleAccount } from '../utils/googleAccountSelection';
import firebaseConfig from '../../firebase-applet-config.json';
import { apiFetch } from './apiClient';
import { auth } from './firebaseClient';

export const GOOGLE_NATIVE_CALLBACK_SCHEME = 'app.metafoco.android';
export const GOOGLE_NATIVE_CALLBACK_HOST = 'auth';
export const GOOGLE_NATIVE_CALLBACK_PATH = '/callback';
export const NATIVE_GOOGLE_SESSION_STORAGE_KEY = 'meta_google_oauth_session_v1';

export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
];

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({ prompt: 'select_account consent' });

export interface ExtraGoogleAccount {
  email: string;
  displayName: string | null;
  accessToken: string;
  sessionHandle?: string;
}

interface PersistedNativeGoogleAccount {
  sessionHandle: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  uid?: string;
}

interface PersistedNativeGoogleSessions {
  primary?: PersistedNativeGoogleAccount;
  extras?: PersistedNativeGoogleAccount[];
}

// Keep access tokens strictly in memory — never in localStorage or sessionStorage.
// On native Android, only the server-sealed opaque sessionHandle + public profile are stored in SharedPreferences.
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedPrimaryEmail: string | null = null;
let cachedPrimaryUser: GoogleCalendarUser | null = null;
let cachedPrimarySessionHandle: string | null = null;
let extraGoogleAccounts: ExtraGoogleAccount[] = [];
let lastSyncDiagnostics: GoogleCalendarSyncDiagnostics | null = null;
let inFlightPrimaryRefresh: Promise<string | null> | null = null;

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleOAuth2Namespace {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => { requestAccessToken: (overrideConfig?: { prompt?: string }) => void };
}

function getGoogleOAuth2(): GoogleOAuth2Namespace | null {
  const g = (window as unknown as { google?: { accounts?: { oauth2?: GoogleOAuth2Namespace } } })
    .google;
  return g?.accounts?.oauth2 || null;
}

function loadGoogleIdentityServices(timeoutMs = 8000): Promise<GoogleOAuth2Namespace> {
  const existing = getGoogleOAuth2();
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    const timer = window.setTimeout(() => {
      reject(new Error('GIS_LOAD_TIMEOUT'));
    }, timeoutMs);

    const handleReady = () => {
      const oauth2 = getGoogleOAuth2();
      if (oauth2) {
        window.clearTimeout(timer);
        resolve(oauth2);
      } else {
        window.clearTimeout(timer);
        reject(new Error('GIS_UNAVAILABLE'));
      }
    };

    if (existingScript) {
      existingScript.addEventListener('load', handleReady, { once: true });
      existingScript.addEventListener(
        'error',
        () => {
          window.clearTimeout(timer);
          reject(new Error('GIS_LOAD_ERROR'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = handleReady;
    script.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('GIS_LOAD_ERROR'));
    };
    document.head.appendChild(script);
  });
}

async function requestCalendarTokenViaGIS(
  clientId: string,
  prompt = 'consent',
): Promise<string> {
  const oauth2 = await loadGoogleIdentityServices();
  return new Promise((resolve, reject) => {
    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES.join(' '),
        callback: (resp) => {
          if (resp.access_token) {
            resolve(resp.access_token);
          } else {
            reject(new Error(resp.error_description || resp.error || 'GIS_NO_TOKEN'));
          }
        },
        error_callback: (err) => {
          reject(new Error(err?.message || err?.type || 'GIS_POPUP_ERROR'));
        },
      });
      client.requestAccessToken({ prompt });
    } catch (err) {
      reject(err);
    }
  });
}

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

interface CodedAuthError extends Error {
  code?: string;
}

function createCodedAuthError(code: string, message: string): CodedAuthError {
  const err = new Error(message) as CodedAuthError;
  err.code = code;
  return err;
}

export function isNativeGoogleAuthPlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function parseGoogleOAuthCallbackUrl(rawUrl: string): {
  matched: boolean;
  handoff?: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { matched: false };
  }
  try {
    const parsed = new URL(rawUrl.trim());
    const expectedProtocol = `${GOOGLE_NATIVE_CALLBACK_SCHEME}:`;
    if (
      parsed.protocol.toLowerCase() !== expectedProtocol ||
      parsed.hostname.toLowerCase() !== GOOGLE_NATIVE_CALLBACK_HOST ||
      (parsed.pathname !== GOOGLE_NATIVE_CALLBACK_PATH &&
        parsed.pathname !== `${GOOGLE_NATIVE_CALLBACK_PATH}/`)
    ) {
      return { matched: false };
    }

    const rawHandoff = parsed.searchParams.get('handoff')?.trim() || '';
    const handoff = /^[A-Za-z0-9_-]{16,256}$/.test(rawHandoff) ? rawHandoff : undefined;

    const rawError = parsed.searchParams.get('error')?.trim() || '';
    const error = /^[A-Za-z0-9_.-]{1,120}$/.test(rawError) ? rawError : undefined;

    return { matched: true, handoff, error };
  } catch {
    return { matched: false };
  }
}

export function formatGoogleAuthErrorMessage(
  err: unknown,
  options?: { isNative?: boolean },
): string {
  const isNative = options?.isNative ?? isNativeGoogleAuthPlatform();
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : '';

  if (isNative) {
    if (code === 'GOOGLE_OAUTH_NOT_CONFIGURED') {
      return 'O login Google nativo ainda não está configurado no servidor. Configure GOOGLE_OAUTH_CLIENT_SECRET e APP_URL no backend do META, ou use o link direto do Google Calendar, exportação .ics ou token externo abaixo.';
    }
    if (code === 'OAUTH_CANCELLED' || code === 'auth/popup-closed-by-user') {
      return 'Login Google cancelado no navegador. Tente novamente ou use o botão direto do Google Calendar ou a exportação .ics abaixo.';
    }
    if (code === 'OAUTH_TIMEOUT') {
      return 'Tempo esgotado aguardando o retorno do Google. Após concluir no navegador, volte ao META ou tente novamente.';
    }
    if (
      code === 'BACKEND_UNREACHABLE' ||
      /failed to fetch|networkerror|load failed|network request failed/i.test(msg)
    ) {
      return 'Não foi possível alcançar o servidor do META para iniciar o login Google. Verifique a URL do backend em Configurações ou use a exportação .ics / link direto do Google Calendar abaixo.';
    }
    if (
      code === 'auth/internal-error' ||
      code === 'auth/popup-blocked' ||
      code === 'auth/unauthorized-domain'
    ) {
      return 'No app Android, o login Google usa o navegador seguro (Chrome Custom Tabs) via servidor do META. Configure o backend ou use o link direto do Google Calendar, exportação .ics ou token externo abaixo.';
    }
    if (code === 'access_denied' || msg.includes('access_denied') || msg.includes('403')) {
      return 'Acesso bloqueado (Erro 403): este app está em modo de teste no Google Cloud. Entre com a conta principal ou adicione seu e-mail em Usuários de teste no Google Cloud Console.';
    }
    if (
      msg &&
      !msg.includes('↗') &&
      !/preview/i.test(msg) &&
      !/painel lateral/i.test(msg)
    ) {
      return msg;
    }
    return 'Não foi possível conectar com o Google Calendar no Android agora. Tente novamente ou use a exportação .ics abaixo.';
  }

  if (code === 'auth/internal-error') {
    return 'O login do Google foi bloqueado dentro do painel lateral (iframe). Toque no ícone ↗ no canto superior direito do Preview para abrir em nova aba e clique em Conectar.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Login cancelado ou bloqueado (Erro 403). Se aparecer "acesso bloqueado", escolha a conta Google dona do projeto ou use o botão direto do calendário abaixo.';
  }
  if (code === 'auth/popup-blocked') {
    return 'O navegador bloqueou a janela do Google. Permita pop-ups, abra o Preview em nova aba (↗) ou use a exportação direta abaixo.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Este domínio ainda não está autorizado no login Google. Use o botão "Calendário do celular (.ics)" ou "Abrir no Google Calendar" abaixo.';
  }
  if (code === 'access_denied' || msg.includes('access_denied') || msg.includes('403')) {
    return 'Acesso bloqueado (Erro 403): este app está em modo de teste no Google Cloud. Entre com a conta principal ou adicione seu e-mail em Usuários de teste no Google Cloud Console.';
  }
  return msg || 'Não foi possível conectar com o Google Calendar agora.';
}

export async function openExternalUrl(
  url: string,
  deps?: {
    isNative?: boolean;
    browserOpen?: (options: { url: string }) => Promise<void>;
    windowOpen?: (url: string, target?: string, features?: string) => unknown;
  },
): Promise<boolean> {
  if (typeof url !== 'string' || !url.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  const isNative = deps?.isNative ?? isNativeGoogleAuthPlatform();
  if (isNative) {
    const opener = deps?.browserOpen ?? ((opts: { url: string }) => Browser.open(opts));
    await opener({ url: parsed.toString() });
    return true;
  }

  const opener =
    deps?.windowOpen ??
    (typeof window !== 'undefined' && typeof window.open === 'function'
      ? window.open.bind(window)
      : undefined);
  opener?.(parsed.toString(), '_blank', 'noopener,noreferrer');
  return true;
}

export async function connectWithExternalGoogleToken(
  rawToken: string,
  deps?: { fetchFn?: typeof fetch },
): Promise<{ user: GoogleCalendarUser; accessToken: string }> {
  const token = String(rawToken || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .trim();

  if (token.length < 20 || /\s/.test(token)) {
    throw new Error('Cole um token OAuth do Google válido para conectar.');
  }

  const fetchFn = deps?.fetchFn ?? fetch;
  let res: Response;
  try {
    res = await fetchFn('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error('Não foi possível validar o token do Google agora. Verifique sua conexão.');
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error('Token do Google inválido ou expirado. Gere um novo token e tente novamente.');
  }
  if (!res.ok) {
    throw new Error('Não foi possível validar o token do Google agora. Tente novamente.');
  }

  const info = (await res.json().catch(() => ({}))) as {
    name?: string;
    email?: string;
    picture?: string;
  };

  cachedAccessToken = token;
  const user: GoogleCalendarUser = {
    uid: auth.currentUser?.uid || 'google-calendar-oauth',
    displayName: info.name?.trim() || 'Google Calendar',
    email: info.email?.trim() || null,
    photoURL: info.picture?.trim() || null,
  };

  cachedPrimaryEmail = user.email;
  cachedPrimarySessionHandle = null;
  cachedPrimaryUser = user;
  return { user, accessToken: token };
}

let inFlightRedirectRecovery: Promise<{ user: GoogleCalendarUser; accessToken: string } | null> | null =
  null;

export async function consumeGoogleRedirectResult(deps?: {
  getRedirectResultFn?: () => Promise<UserCredential | null>;
  extractAccessToken?: (result: UserCredential) => string | undefined;
}): Promise<{ user: GoogleCalendarUser; accessToken: string } | null> {
  const run = async (): Promise<{ user: GoogleCalendarUser; accessToken: string } | null> => {
    try {
      const result = deps?.getRedirectResultFn
        ? await deps.getRedirectResultFn()
        : await getRedirectResult(auth);
      if (!result) return null;
      const accessToken = deps?.extractAccessToken
        ? deps.extractAccessToken(result)
        : GoogleAuthProvider.credentialFromResult(result)?.accessToken;
      if (!accessToken) return null;
      cachedAccessToken = accessToken;
      return {
        user: toPublicUser(result.user),
        accessToken,
      };
    } catch {
      return null;
    }
  };

  if (deps) {
    return run();
  }

  if (!inFlightRedirectRecovery) {
    inFlightRedirectRecovery = run().finally(() => {
      inFlightRedirectRecovery = null;
    });
  }
  return inFlightRedirectRecovery;
}

async function loadPersistedNativeGoogleSessions(): Promise<PersistedNativeGoogleSessions | null> {
  if (!isNativeGoogleAuthPlatform()) return null;
  try {
    const { value } = await Preferences.get({ key: NATIVE_GOOGLE_SESSION_STORAGE_KEY });
    if (!value) return null;
    const parsed = JSON.parse(value) as PersistedNativeGoogleSessions | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function persistNativeGoogleSessions(): Promise<void> {
  if (!isNativeGoogleAuthPlatform()) return;
  try {
    const hasPrimary = Boolean(cachedPrimarySessionHandle);
    const persistedExtras: PersistedNativeGoogleAccount[] = extraGoogleAccounts
      .filter((acc) => typeof acc.sessionHandle === 'string' && acc.sessionHandle.length > 0)
      .map((acc) => ({
        sessionHandle: acc.sessionHandle!,
        email: acc.email,
        displayName: acc.displayName,
        photoURL: null,
      }));

    if (!hasPrimary && persistedExtras.length === 0) {
      await Preferences.remove({ key: NATIVE_GOOGLE_SESSION_STORAGE_KEY });
      return;
    }

    const payload: PersistedNativeGoogleSessions = {
      ...(hasPrimary
        ? {
            primary: {
              sessionHandle: cachedPrimarySessionHandle!,
              email: cachedPrimaryUser?.email ?? cachedPrimaryEmail,
              displayName: cachedPrimaryUser?.displayName ?? null,
              photoURL: cachedPrimaryUser?.photoURL ?? null,
              uid: cachedPrimaryUser?.uid,
            },
          }
        : {}),
      ...(persistedExtras.length > 0 ? { extras: persistedExtras } : {}),
    };
    await Preferences.set({
      key: NATIVE_GOOGLE_SESSION_STORAGE_KEY,
      value: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal: Preferences unavailable
  }
}

async function clearPersistedNativeGoogleSessions(): Promise<void> {
  if (!isNativeGoogleAuthPlatform()) return;
  try {
    await Preferences.remove({ key: NATIVE_GOOGLE_SESSION_STORAGE_KEY });
  } catch {
    // Non-fatal
  }
}

interface GoogleSessionRefreshResult {
  status: 'ok' | 'revoked' | 'transient_error';
  accessToken?: string;
  sessionHandle?: string;
  user?: { email?: string; name?: string; picture?: string };
}

async function requestSessionRefresh(
  sessionHandle: string,
  fetchApi: typeof apiFetch = apiFetch,
): Promise<GoogleSessionRefreshResult> {
  try {
    const res = await fetchApi('/api/auth/google/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionHandle }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      accessToken?: string;
      sessionHandle?: string;
      user?: { email?: string; name?: string; picture?: string };
    };
    if (res.ok && typeof data.accessToken === 'string' && data.accessToken) {
      return {
        status: 'ok',
        accessToken: data.accessToken,
        sessionHandle: data.sessionHandle || sessionHandle,
        user: data.user,
      };
    }
    if (res.status === 401) {
      return { status: 'revoked' };
    }
    return { status: 'transient_error' };
  } catch {
    return { status: 'transient_error' };
  }
}

async function restoreExtraNativeAccounts(
  extras: PersistedNativeGoogleAccount[] | undefined,
): Promise<void> {
  if (!Array.isArray(extras) || extras.length === 0) return;
  const restored: ExtraGoogleAccount[] = [];
  for (const item of extras) {
    if (!item?.sessionHandle || !item.email) continue;
    const refresh = await requestSessionRefresh(item.sessionHandle);
    if (refresh.status === 'ok' && refresh.accessToken) {
      restored.push({
        email: refresh.user?.email || item.email,
        displayName: refresh.user?.name || item.displayName,
        accessToken: refresh.accessToken,
        sessionHandle: refresh.sessionHandle || item.sessionHandle,
      });
    } else if (refresh.status === 'transient_error') {
      // Preserve handle for future retry while skipping offline token
      restored.push({
        email: item.email,
        displayName: item.displayName,
        accessToken: '',
        sessionHandle: item.sessionHandle,
      });
    }
  }
  const cleanActive = restored.filter((a) => a.accessToken.length > 0);
  if (cleanActive.length > 0) {
    extraGoogleAccounts = cleanActive;
  } else if (restored.length > 0) {
    extraGoogleAccounts = restored;
  }
}

export async function restoreNativeGoogleSession(): Promise<{
  user: GoogleCalendarUser;
  accessToken: string;
} | null> {
  const saved = await loadPersistedNativeGoogleSessions();
  if (!saved?.primary?.sessionHandle) return null;

  const refreshed = await requestSessionRefresh(saved.primary.sessionHandle);
  if (refreshed.status === 'revoked') {
    cachedAccessToken = null;
    cachedPrimarySessionHandle = null;
    cachedPrimaryUser = null;
    await clearPersistedNativeGoogleSessions();
    return null;
  }

  if (refreshed.status !== 'ok' || !refreshed.accessToken) {
    // Keep saved session handle on transient/network failure so next attempt works
    return null;
  }

  const restoredUser: GoogleCalendarUser = {
    uid: auth.currentUser?.uid || saved.primary.uid || 'google-calendar-oauth',
    displayName:
      refreshed.user?.name ||
      saved.primary.displayName ||
      auth.currentUser?.displayName ||
      'Google Calendar',
    email: refreshed.user?.email || saved.primary.email || auth.currentUser?.email || null,
    photoURL: refreshed.user?.picture || saved.primary.photoURL || auth.currentUser?.photoURL || null,
  };

  cachedAccessToken = refreshed.accessToken;
  cachedPrimarySessionHandle = refreshed.sessionHandle || saved.primary.sessionHandle;
  cachedPrimaryUser = restoredUser;
  if (restoredUser.email) {
    cachedPrimaryEmail = restoredUser.email;
  }

  await restoreExtraNativeAccounts(saved.extras);
  await persistNativeGoogleSessions();

  return { user: restoredUser, accessToken: refreshed.accessToken };
}

export async function tryRefreshGoogleAccessToken(accountEmail?: string): Promise<string | null> {
  if (accountEmail) {
    const norm = accountEmail.trim().toLowerCase();
    const extraIdx = extraGoogleAccounts.findIndex((a) => a.email.toLowerCase() === norm);
    if (extraIdx >= 0) {
      const target = extraGoogleAccounts[extraIdx];
      if (!target.sessionHandle) return null;
      const res = await requestSessionRefresh(target.sessionHandle);
      if (res.status === 'ok' && res.accessToken) {
        if (res.user?.email && res.user.email.trim().toLowerCase() !== norm) return null;
        extraGoogleAccounts[extraIdx] = {
          ...target,
          accessToken: res.accessToken,
          sessionHandle: res.sessionHandle || target.sessionHandle,
        };
        await persistNativeGoogleSessions();
        return res.accessToken;
      }
      if (res.status === 'revoked') {
        removeExtraGoogleAccount(target.email);
      }
      return null;
    }
    // An explicitly selected account may only refresh its own session.
    if (!cachedPrimaryEmail || cachedPrimaryEmail.trim().toLowerCase() !== norm) return null;
  }

  if (inFlightPrimaryRefresh) {
    return inFlightPrimaryRefresh;
  }

  inFlightPrimaryRefresh = (async () => {
    let handle = cachedPrimarySessionHandle;
    let savedPrimary: PersistedNativeGoogleAccount | undefined;
    if (!handle) {
      const saved = await loadPersistedNativeGoogleSessions();
      savedPrimary = saved?.primary;
      handle = savedPrimary?.sessionHandle || null;
    }
    if (!handle) return null;

    const refreshed = await requestSessionRefresh(handle);
    if (refreshed.status === 'ok' && refreshed.accessToken) {
      const expectedEmail = cachedPrimaryEmail || cachedPrimaryUser?.email || savedPrimary?.email;
      if (expectedEmail && refreshed.user?.email &&
          refreshed.user.email.trim().toLowerCase() !== expectedEmail.trim().toLowerCase()) return null;
      cachedAccessToken = refreshed.accessToken;
      cachedPrimarySessionHandle = refreshed.sessionHandle || handle;
      cachedPrimaryUser = {
        uid: cachedPrimaryUser?.uid || savedPrimary?.uid || auth.currentUser?.uid || 'google-calendar-oauth',
        displayName:
          refreshed.user?.name ||
          cachedPrimaryUser?.displayName ||
          savedPrimary?.displayName ||
          'Google Calendar',
        email:
          refreshed.user?.email ||
          cachedPrimaryUser?.email ||
          savedPrimary?.email ||
          cachedPrimaryEmail,
        photoURL:
          refreshed.user?.picture ||
          cachedPrimaryUser?.photoURL ||
          savedPrimary?.photoURL ||
          null,
      };
      if (cachedPrimaryUser.email) {
        cachedPrimaryEmail = cachedPrimaryUser.email;
      }
      await persistNativeGoogleSessions();
      return refreshed.accessToken;
    }
    if (refreshed.status === 'revoked') {
      cachedAccessToken = null;
      cachedPrimarySessionHandle = null;
      cachedPrimaryUser = null;
      await clearPersistedNativeGoogleSessions();
    }
    return null;
  })().finally(() => {
    inFlightPrimaryRefresh = null;
  });

  return inFlightPrimaryRefresh;
}

export function initGoogleCalendarAuth(
  onAuthSuccess?: (user: GoogleCalendarUser, token: string) => void,
  onAuthDisconnected?: () => void,
): () => void {
  let disposed = false;
  let checkingBoot = true;

  const unsubscribe = onAuthStateChanged(auth, (user) => {
    if (disposed) return;
    if (user && cachedAccessToken) {
      onAuthSuccess?.(toPublicUser(user), cachedAccessToken);
    } else if (
      !user &&
      !cachedAccessToken &&
      !cachedPrimarySessionHandle &&
      !isSigningIn &&
      !checkingBoot
    ) {
      onAuthDisconnected?.();
    }
  });

  void (async () => {
    const recovered = await consumeGoogleRedirectResult();
    if (disposed) return;
    if (recovered) {
      checkingBoot = false;
      cachedPrimaryUser = recovered.user;
      if (recovered.user.email) cachedPrimaryEmail = recovered.user.email;
      onAuthSuccess?.(recovered.user, recovered.accessToken);
      return;
    }

    if (!cachedAccessToken && !isSigningIn && isNativeGoogleAuthPlatform()) {
      const restored = await restoreNativeGoogleSession();
      if (disposed) return;
      checkingBoot = false;
      if (restored) {
        onAuthSuccess?.(restored.user, restored.accessToken);
        return;
      }
    }

    checkingBoot = false;
    if (!disposed && !cachedAccessToken && !isSigningIn) {
      onAuthDisconnected?.();
    }
  })();

  return () => {
    disposed = true;
    unsubscribe();
  };
}

export function subscribeFirebaseUser(
  onUserChange: (user: GoogleCalendarUser | null) => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    onUserChange(user ? toPublicUser(user) : null);
  });
}

export interface NativeGoogleSignInDeps {
  apiFetchFn?: typeof apiFetch;
  browserOpen?: (options: { url: string }) => Promise<void>;
  browserClose?: () => Promise<void>;
  addAppUrlListener?: (
    cb: (event: { url: string }) => void,
  ) => Promise<PluginListenerHandle>;
  addBrowserFinishedListener?: (cb: () => void) => Promise<PluginListenerHandle>;
  signInWithCredentialFn?: (
    authInstance: typeof auth,
    credential: AuthCredential,
  ) => Promise<UserCredential>;
  timeoutMs?: number;
  browserFinishGraceMs?: number;
}

interface NativeOAuthExchangeResult {
  accessToken: string;
  idToken?: string;
  sessionHandle?: string;
  user?: { email?: string; name?: string; picture?: string };
}

async function runNativeGoogleOAuthExchange(
  deps: NativeGoogleSignInDeps = {},
): Promise<NativeOAuthExchangeResult> {
  const fetchApi = deps.apiFetchFn ?? apiFetch;
  const browserOpen = deps.browserOpen ?? ((opts: { url: string }) => Browser.open(opts));
  const browserClose = deps.browserClose ?? (() => Browser.close());
  const addAppUrlListener =
    deps.addAppUrlListener ??
    ((cb: (event: { url: string }) => void) => CapacitorApp.addListener('appUrlOpen', cb));
  const addBrowserFinishedListener =
    deps.addBrowserFinishedListener ??
    ((cb: () => void) => Browser.addListener('browserFinished', cb));
  const timeoutMs = deps.timeoutMs ?? 180_000;
  const browserFinishGraceMs = deps.browserFinishGraceMs ?? 1_500;

  let startRes: Response;
  try {
    startRes = await fetchApi('/api/auth/google/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch {
    throw createCodedAuthError(
      'BACKEND_UNREACHABLE',
      'Não foi possível alcançar o servidor do META.',
    );
  }

  const startData = (await startRes.json().catch(() => ({}))) as {
    authUrl?: string;
    state?: string;
    code?: string;
    error?: string;
  };

  if (startRes.status === 503 || startData.code === 'GOOGLE_OAUTH_NOT_CONFIGURED') {
    throw createCodedAuthError(
      'GOOGLE_OAUTH_NOT_CONFIGURED',
      startData.error || 'Login Google nativo não configurado no servidor.',
    );
  }

  if (!startRes.ok || typeof startData.authUrl !== 'string' || !startData.authUrl) {
    throw new Error(
      startData.error || `Falha ao iniciar login Google no servidor (${startRes.status}).`,
    );
  }

  const handoff = await new Promise<string>((resolve, reject) => {
    let settled = false;
    let urlListener: PluginListenerHandle | null = null;
    let finishListener: PluginListenerHandle | null = null;
    let finishGraceTimer: ReturnType<typeof setTimeout> | null = null;
    let overallTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (finishGraceTimer !== null) {
        globalThis.clearTimeout(finishGraceTimer);
        finishGraceTimer = null;
      }
      if (overallTimer !== null) {
        globalThis.clearTimeout(overallTimer);
        overallTimer = null;
      }
      void urlListener?.remove().catch(() => {});
      void finishListener?.remove().catch(() => {});
      urlListener = null;
      finishListener = null;
      void browserClose().catch(() => {});
    };

    const settleResolve = (value: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    overallTimer = globalThis.setTimeout(() => {
      settleReject(
        createCodedAuthError('OAUTH_TIMEOUT', 'Tempo esgotado aguardando o retorno do Google.'),
      );
    }, timeoutMs);

    void (async () => {
      try {
        urlListener = await addAppUrlListener((event) => {
          const parsed = parseGoogleOAuthCallbackUrl(event?.url || '');
          if (!parsed.matched) return;
          if (parsed.error) {
            settleReject(
              createCodedAuthError(
                parsed.error,
                `O Google retornou o erro: ${parsed.error}.`,
              ),
            );
            return;
          }
          if (!parsed.handoff) {
            settleReject(
              new Error('Retorno do login Google incompleto. Tente novamente.'),
            );
            return;
          }
          settleResolve(parsed.handoff);
        });

        finishListener = await addBrowserFinishedListener(() => {
          if (settled || finishGraceTimer !== null) return;
          finishGraceTimer = globalThis.setTimeout(() => {
            settleReject(
              createCodedAuthError('OAUTH_CANCELLED', 'Login Google cancelado no navegador.'),
            );
          }, browserFinishGraceMs);
        });

        await browserOpen({ url: startData.authUrl! });
      } catch (err) {
        settleReject(err);
      }
    })();
  });

  let exchangeRes: Response;
  try {
    exchangeRes = await fetchApi('/api/auth/google/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handoff }),
    });
  } catch {
    throw createCodedAuthError(
      'BACKEND_UNREACHABLE',
      'Não foi possível concluir a troca de autenticação com o servidor do META.',
    );
  }

  const exchangeData = (await exchangeRes.json().catch(() => ({}))) as {
    accessToken?: string;
    idToken?: string;
    sessionHandle?: string;
    expiresIn?: number;
    user?: { email?: string; name?: string; picture?: string };
    error?: string;
  };

  if (!exchangeRes.ok || typeof exchangeData.accessToken !== 'string' || !exchangeData.accessToken) {
    throw new Error(
      exchangeData.error ||
        `Não foi possível finalizar o login Google (${exchangeRes.status}).`,
    );
  }

  return {
    accessToken: exchangeData.accessToken,
    idToken: exchangeData.idToken,
    sessionHandle: exchangeData.sessionHandle,
    user: exchangeData.user,
  };
}

export async function signInWithGoogleCalendarNative(
  deps: NativeGoogleSignInDeps = {},
): Promise<{
  user: GoogleCalendarUser;
  accessToken: string;
}> {
  const signInWithCred =
    deps.signInWithCredentialFn ??
    ((authInstance: typeof auth, cred: AuthCredential) => signInWithCredential(authInstance, cred));

  const exchangeData = await runNativeGoogleOAuthExchange(deps);

  cachedAccessToken = exchangeData.accessToken;
  if (exchangeData.sessionHandle) {
    cachedPrimarySessionHandle = exchangeData.sessionHandle;
  }
  if (exchangeData.user?.email) {
    cachedPrimaryEmail = exchangeData.user.email;
  }

  if (exchangeData.idToken) {
    try {
      const fbCred = GoogleAuthProvider.credential(
        exchangeData.idToken,
        exchangeData.accessToken,
      );
      const fbRes = await signInWithCred(auth, fbCred);
      const pub = toPublicUser(fbRes.user);
      if (pub.email) cachedPrimaryEmail = pub.email;
      cachedPrimaryUser = pub;
      await persistNativeGoogleSessions();
      return {
        user: pub,
        accessToken: cachedAccessToken,
      };
    } catch {
      // Fall back to OAuth user profile claims when Firebase credential sign-in is unavailable
    }
  }

  const fallbackUser: GoogleCalendarUser = {
    uid: auth.currentUser?.uid || 'google-calendar-oauth',
    displayName: exchangeData.user?.name || auth.currentUser?.displayName || 'Google Calendar',
    email: exchangeData.user?.email || auth.currentUser?.email || null,
    photoURL: exchangeData.user?.picture || auth.currentUser?.photoURL || null,
  };
  if (fallbackUser.email) cachedPrimaryEmail = fallbackUser.email;
  cachedPrimaryUser = fallbackUser;
  await persistNativeGoogleSessions();

  return {
    user: fallbackUser,
    accessToken: cachedAccessToken,
  };
}

export async function signInWithGoogleCalendar(): Promise<{
  user: GoogleCalendarUser;
  accessToken: string;
}> {
  try {
    isSigningIn = true;

    if (isNativeGoogleAuthPlatform()) {
      try {
        return await signInWithGoogleCalendarNative();
      } catch (err) {
        throw new Error(formatGoogleAuthErrorMessage(err, { isNative: true }));
      }
    }

    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter permissão do Google Calendar. Tente novamente.');
    }
    cachedAccessToken = credential.accessToken;
    const pub = toPublicUser(result.user);
    cachedPrimaryEmail = pub.email;
    cachedPrimarySessionHandle = null;
    cachedPrimaryUser = pub;
    return {
      user: pub,
      accessToken: cachedAccessToken,
    };
  } catch (err: unknown) {
    if (isNativeGoogleAuthPlatform()) {
      throw err instanceof Error
        ? err
        : new Error(formatGoogleAuthErrorMessage(err, { isNative: true }));
    }

    const code = (err as { code?: string })?.code || '';

    // Fallback via Google Identity Services when Firebase popup fails inside embedded iframes
    if (
      (code === 'auth/internal-error' || code === 'auth/popup-blocked') &&
      firebaseConfig.oAuthClientId
    ) {
      try {
        const gisToken = await requestCalendarTokenViaGIS(firebaseConfig.oAuthClientId);
        // The GIS account picker can choose a different account from Firebase Auth.
        // Resolve the identity from this token, never from the existing Firebase user.
        return await connectWithExternalGoogleToken(gisToken);
      } catch {
        // Fall through to friendly iframe/popup guidance below
      }
    }

    throw new Error(formatGoogleAuthErrorMessage(err, { isNative: false }));
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleCalendar(): Promise<void> {
  cachedAccessToken = null;
  cachedPrimaryEmail = null;
  cachedPrimaryUser = null;
  cachedPrimarySessionHandle = null;
  extraGoogleAccounts = [];
  lastSyncDiagnostics = null;
  await clearPersistedNativeGoogleSessions();
  await auth.signOut().catch(() => {});
}

export function getCalendarAccessToken(): string | null {
  return cachedAccessToken;
}

export function getPrimaryGoogleAccountEmail(): string | null {
  return cachedPrimaryEmail;
}

export function getPrimaryGoogleSessionHandle(): string | null {
  return cachedPrimarySessionHandle;
}

export function getExtraGoogleAccounts(): Array<{ email: string; displayName: string | null }> {
  return extraGoogleAccounts.map(({ email, displayName }) => ({ email, displayName }));
}

export function removeExtraGoogleAccount(email: string): void {
  const norm = email.trim().toLowerCase();
  extraGoogleAccounts = extraGoogleAccounts.filter((acc) => acc.email.toLowerCase() !== norm);
  void persistNativeGoogleSessions();
}

export function getAccessTokenForGoogleAccount(accountEmail?: string): string | null {
  const primary = cachedAccessToken
    ? { email: cachedPrimaryEmail || '', accessToken: cachedAccessToken }
    : null;
  return selectGoogleAccount(accountEmail, cachedPrimaryEmail, primary, extraGoogleAccounts)?.accessToken || null;
}

export function getLastCalendarSyncDiagnostics(): GoogleCalendarSyncDiagnostics | null {
  return lastSyncDiagnostics;
}

export async function addExtraGoogleAccount(): Promise<{
  email: string;
  displayName: string | null;
}> {
  let token = '';
  let sessionHandle: string | undefined;
  let email: string | null = null;
  let displayName: string | null = null;

  if (isNativeGoogleAuthPlatform()) {
    try {
      const res = await runNativeGoogleOAuthExchange();
      token = res.accessToken;
      sessionHandle = res.sessionHandle;
      email = res.user?.email?.trim() || null;
      displayName = res.user?.name?.trim() || null;
    } catch (err) {
      throw new Error(formatGoogleAuthErrorMessage(err, { isNative: true }));
    }
  } else if (firebaseConfig.oAuthClientId) {
    token = await requestCalendarTokenViaGIS(
      firebaseConfig.oAuthClientId,
      'select_account consent',
    );
  } else {
    throw new Error(
      'Adicione o token OAuth ou conecte uma conta secundária pelo app Android / GIS.',
    );
  }

  if (!email) {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => null);
    if (infoRes?.ok) {
      const info = (await infoRes.json().catch(() => ({}))) as {
        email?: string;
        name?: string;
      };
      email = info.email?.trim() || null;
      displayName = info.name?.trim() || displayName;
    }
  }

  if (!email) {
    throw new Error('Não foi possível verificar a identidade da conta Google selecionada.');
  }
  const resolvedEmail = email;
  if (cachedPrimaryEmail && resolvedEmail.toLowerCase() === cachedPrimaryEmail.toLowerCase()) {
    // Refresh primary token cleanly in place
    cachedAccessToken = token;
    if (sessionHandle) cachedPrimarySessionHandle = sessionHandle;
    await persistNativeGoogleSessions();
    return { email: resolvedEmail, displayName };
  }

  const existingIdx = extraGoogleAccounts.findIndex(
    (a) => a.email.toLowerCase() === resolvedEmail.toLowerCase(),
  );
  const entry: ExtraGoogleAccount = {
    email: resolvedEmail,
    displayName,
    accessToken: token,
    ...(sessionHandle ? { sessionHandle } : {}),
  };
  if (existingIdx >= 0) {
    extraGoogleAccounts[existingIdx] = entry;
  } else {
    extraGoogleAccounts = [...extraGoogleAccounts, entry];
  }
  await persistNativeGoogleSessions();
  return { email: resolvedEmail, displayName };
}

function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

export interface GoogleCalendarListEntry {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole?: string;
  selected?: boolean;
  hidden?: boolean;
}

async function tryRefreshForUsedToken(usedToken: string, accountEmail?: string): Promise<string | null> {
  if (accountEmail) {
    return tryRefreshGoogleAccessToken(accountEmail);
  }
  const matchedExtra = extraGoogleAccounts.find((a) => a.accessToken === usedToken);
  if (matchedExtra) {
    return tryRefreshGoogleAccessToken(matchedExtra.email);
  }
  if (!cachedAccessToken || usedToken === cachedAccessToken) {
    return tryRefreshGoogleAccessToken();
  }
  return null;
}

async function listGoogleCalendarsWithStatus(
  accessToken: string,
  accountEmail?: string,
  retried = false,
): Promise<{
  calendars: GoogleCalendarListEntry[];
  missingScope403: boolean;
  activeToken: string;
}> {
  const calendars: GoogleCalendarListEntry[] = [];
  let pageToken: string | undefined;
  let missingScope403 = false;

  for (let page = 0; page < 5; page += 1) {
    const params = new URLSearchParams({
      maxResults: '250',
      showHidden: 'true',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/users/me/calendarList?${params.toString()}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );

    if (res.status === 401) {
      if (!retried) {
        const refreshed = await tryRefreshForUsedToken(accessToken, accountEmail);
        if (refreshed && refreshed !== accessToken) {
          return listGoogleCalendarsWithStatus(refreshed, accountEmail, true);
        }
      }
      if (!accountEmail && accessToken === cachedAccessToken) {
        cachedAccessToken = null;
      }
      throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
    }

    if (res.status === 403 || res.status === 404) {
      missingScope403 = res.status === 403;
      return {
        calendars: [
          {
            id: 'primary',
            summary: 'Agenda Principal',
            primary: true,
            accessRole: 'owner',
            selected: true,
          },
        ],
        missingScope403,
        activeToken: accessToken,
      };
    }

    if (!res.ok) {
      return {
        calendars: [
          {
            id: 'primary',
            summary: 'Agenda Principal',
            primary: true,
            accessRole: 'owner',
            selected: true,
          },
        ],
        missingScope403: false,
        activeToken: accessToken,
      };
    }

    const data = (await res.json().catch(() => ({}))) as {
      items?: Array<{
        id?: string;
        summary?: string;
        summaryOverride?: string;
        primary?: boolean;
        accessRole?: string;
        selected?: boolean;
        hidden?: boolean;
        deleted?: boolean;
      }>;
      nextPageToken?: string;
    };

    const items = Array.isArray(data.items) ? data.items : [];
    for (const cal of items) {
      if (!cal.id || cal.deleted) continue;
      calendars.push({
        id: cal.id,
        summary: cal.summaryOverride || cal.summary || (cal.primary ? 'Agenda Principal' : cal.id),
        primary: Boolean(cal.primary),
        accessRole: cal.accessRole,
        selected: cal.selected !== false,
        hidden: Boolean(cal.hidden),
      });
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  if (calendars.length === 0) {
    return {
      calendars: [
        {
          id: 'primary',
          summary: 'Agenda Principal',
          primary: true,
          accessRole: 'owner',
          selected: true,
        },
      ],
      missingScope403: false,
      activeToken: accessToken,
    };
  }

  // Primary calendar first
  calendars.sort((a, b) => (a.primary ? -1 : b.primary ? 1 : a.summary.localeCompare(b.summary)));
  return { calendars, missingScope403, activeToken: accessToken };
}

export async function listGoogleCalendars(
  accessToken: string,
): Promise<GoogleCalendarListEntry[]> {
  const { calendars } = await listGoogleCalendarsWithStatus(accessToken);
  return calendars;
}

export const DEFAULT_CALENDAR_LOOKBACK_DAYS = 30;
export const DEFAULT_CALENDAR_LOOKAHEAD_DAYS = 30;

export async function listUpcomingGoogleEventsWithDiagnostics(
  accessToken: string,
  options: number | { daysAhead?: number; daysBack?: number; query?: string; primaryAccountEmail?: string | null } = {
    daysBack: DEFAULT_CALENDAR_LOOKBACK_DAYS,
    daysAhead: DEFAULT_CALENDAR_LOOKAHEAD_DAYS,
  },
): Promise<{
  events: GoogleCalendarEvent[];
  diagnostics: GoogleCalendarSyncDiagnostics;
}> {
  const daysAhead = typeof options === 'number' ? options : options.daysAhead ?? DEFAULT_CALENDAR_LOOKAHEAD_DAYS;
  const daysBack =
    typeof options === 'number' ? DEFAULT_CALENDAR_LOOKBACK_DAYS : options.daysBack ?? DEFAULT_CALENDAR_LOOKBACK_DAYS;
  const query = typeof options === 'object' ? options.query?.trim() : undefined;
  const primaryAccountEmail =
    (typeof options === 'object' ? options.primaryAccountEmail : undefined) ||
    cachedPrimaryEmail ||
    undefined;

  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (daysBack > 0) {
    start.setDate(start.getDate() - daysBack);
  }
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  if (daysAhead !== 0) {
    end.setDate(end.getDate() + daysAhead);
  }

  const timeZone = getBrowserTimeZone();

  const accounts: Array<{ email?: string; token: string; isPrimaryAccount: boolean }> = [
    { email: primaryAccountEmail, token: accessToken, isPrimaryAccount: true },
    ...extraGoogleAccounts.map((acc) => ({
      email: acc.email,
      token: acc.accessToken,
      isPrimaryAccount: false,
    })),
  ];

  const allEvents: GoogleCalendarEvent[] = [];
  const diagCalendars: GoogleCalendarSyncDiagnostics['calendars'] = [];
  let missingScope403Any = false;

  for (const account of accounts) {
    let calendars: GoogleCalendarListEntry[] = [];
    let missingScope403 = false;
    try {
      const res = await listGoogleCalendarsWithStatus(
        account.token,
        account.isPrimaryAccount ? undefined : account.email,
      );
      calendars = res.calendars;
      missingScope403 = res.missingScope403;
      account.token = res.activeToken;
      if (missingScope403 && account.isPrimaryAccount) {
        missingScope403Any = true;
      }
    } catch (err) {
      if (account.isPrimaryAccount) throw err;
      // Extra account expired and could not refresh: drop it gracefully so primary account continues working
      if (account.email) removeExtraGoogleAccount(account.email);
      continue;
    }

    const fetchCalendarEvents = async (
      cal: GoogleCalendarListEntry,
    ): Promise<{
      events: GoogleCalendarEvent[];
      error?: string;
    }> => {
      const collected: GoogleCalendarEvent[] = [];
      let pageToken: string | undefined;
      let retriedAuth = false;
      const canEdit = cal.accessRole === 'owner' || cal.accessRole === 'writer' || !cal.accessRole;

      for (let page = 0; page < 10; page += 1) {
        const params = new URLSearchParams({
          timeMin: start.toISOString(),
          timeMax: end.toISOString(),
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '2500',
          timeZone,
        });
        if (query) {
          params.set('q', query);
        }
        if (pageToken) {
          params.set('pageToken', pageToken);
        }

        const calId = cal.primary ? 'primary' : cal.id;
        const res = await fetch(
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events?${params.toString()}`,
          {
            headers: {
              Authorization: `Bearer ${account.token}`,
            },
          },
        );

        if (res.status === 401) {
          if (!retriedAuth) {
            retriedAuth = true;
            const refreshed = await tryRefreshGoogleAccessToken(
              account.isPrimaryAccount ? undefined : account.email,
            );
            if (refreshed && refreshed !== account.token) {
              account.token = refreshed;
              page -= 1;
              continue;
            }
          }
          if (account.isPrimaryAccount) {
            cachedAccessToken = null;
            throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
          }
          if (account.email) removeExtraGoogleAccount(account.email);
          return { events: collected, error: 'Sessão expirada' };
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = data?.error?.message || `HTTP ${res.status}`;
          if (account.isPrimaryAccount && (cal.primary || calendars.length === 1)) {
            throw new Error(
              data?.error?.message || 'Não foi possível carregar seus eventos do Google Calendar.',
            );
          }
          return { events: collected, error: msg };
        }

        const items = Array.isArray(data.items) ? data.items : [];
        for (const rawItem of items) {
          const normalized = normalizeGoogleCalendarItem(rawItem, {
            calendarId: calId,
            calendarName: cal.summary,
            calendarPrimary: Boolean(cal.primary),
            canEdit,
            accountEmail: account.email,
          });
          if (normalized) {
            collected.push(normalized);
          }
        }

        if (!data.nextPageToken) break;
        pageToken = String(data.nextPageToken);
      }

      return { events: collected };
    };

    const perCalendar = await Promise.all(
      calendars.map(async (cal) => {
        const res = await fetchCalendarEvents(cal);
        return { cal, ...res };
      }),
    );

    for (const item of perCalendar) {
      allEvents.push(...item.events);
      diagCalendars.push({
        id: item.cal.primary ? 'primary' : item.cal.id,
        summary: item.cal.summary,
        primary: Boolean(item.cal.primary),
        accountEmail: account.email,
        accessRole: item.cal.accessRole,
        eventCount: item.events.length,
        error: item.error,
      });
    }
  }

  const deduped = new Map<string, GoogleCalendarEvent>();
  for (const evt of allEvents) {
    const key = `${evt.accountEmail || 'main'}::${evt.calendarId || 'primary'}::${evt.id}`;
    if (!deduped.has(key)) {
      deduped.set(key, evt);
    }
  }

  const sortedEvents = Array.from(deduped.values()).sort((a, b) =>
    `${a.date} ${a.startTime || '00:00'}`.localeCompare(`${b.date} ${b.startTime || '00:00'}`),
  );

  const diagnostics: GoogleCalendarSyncDiagnostics = {
    calendars: diagCalendars,
    calendarListMissingScope403: missingScope403Any,
    extraAccountEmails: extraGoogleAccounts.map((a) => a.email),
  };
  lastSyncDiagnostics = diagnostics;

  return {
    events: sortedEvents,
    diagnostics,
  };
}

export async function listUpcomingGoogleEvents(
  accessToken: string,
  options: number | { daysAhead?: number; daysBack?: number; query?: string } = {
    daysBack: DEFAULT_CALENDAR_LOOKBACK_DAYS,
    daysAhead: DEFAULT_CALENDAR_LOOKAHEAD_DAYS,
  },
): Promise<GoogleCalendarEvent[]> {
  const { events } = await listUpcomingGoogleEventsWithDiagnostics(accessToken, options);
  return events;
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
  calendarId = 'primary',
  retried = false,
): Promise<RawGoogleCalendarEvent> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId || 'primary')}/events/${encodeURIComponent(googleEventId)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (res.status === 401) {
    if (!retried) {
      const refreshed = await tryRefreshForUsedToken(accessToken);
      if (refreshed && refreshed !== accessToken) {
        return getGoogleCalendarEvent(refreshed, googleEventId, calendarId, true);
      }
    }
    if (accessToken === cachedAccessToken) {
      cachedAccessToken = null;
    }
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
  retried = false,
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
    if (!retried) {
      const refreshed = await tryRefreshForUsedToken(accessToken);
      if (refreshed && refreshed !== accessToken) {
        return syncMissionToGoogleCalendar(refreshed, mission, attributeName, true);
      }
    }
    cachedAccessToken = null;
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  // If an existing linked event was manually deleted in Google Calendar (404/410), recreate it cleanly
  if (isUpdate && (res.status === 404 || res.status === 410)) {
    return syncMissionToGoogleCalendar(
      accessToken,
      { ...mission, googleEventId: undefined },
      attributeName,
      retried,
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

export function isUnmodifiableGoogleEventErrorMessage(message?: string | null): boolean {
  if (!message) return false;
  return /(not valid for this event type|cannot delete.*birthday|modify ['"]?birthday['"]?|fromgmail|cannot change.*event type)/i.test(
    message,
  );
}

export async function deleteMissionFromGoogleCalendar(
  accessToken: string,
  googleEventId: string,
  calendarId = 'primary',
  retried = false,
): Promise<{ deleted: boolean; skippedReason?: string }> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId || 'primary')}/events/${encodeURIComponent(googleEventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (res.status === 401) {
    if (!retried) {
      const refreshed = await tryRefreshForUsedToken(accessToken);
      if (refreshed && refreshed !== accessToken) {
        return deleteMissionFromGoogleCalendar(refreshed, googleEventId, calendarId, true);
      }
    }
    if (accessToken === cachedAccessToken) {
      cachedAccessToken = null;
    }
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  if (res.status === 404 || res.status === 410) {
    return { deleted: true };
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const rawMsg = typeof data?.error?.message === 'string' ? data.error.message : '';
    if ((res.status === 400 || res.status === 403) && isUnmodifiableGoogleEventErrorMessage(rawMsg)) {
      return { deleted: false, skippedReason: rawMsg };
    }
    throw new Error(
      rawMsg || 'Não foi possível excluir o evento do Google Calendar.',
    );
  }

  return { deleted: true };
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
  retried = false,
): Promise<{ eventId: string; htmlLink?: string }> {
  if (item.accountEmail && getAccessTokenForGoogleAccount(item.accountEmail) !== accessToken) {
    throw new Error('Conta Google selecionada indisponível. Conecte-a novamente.');
  }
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

  const targetCalendarId = item.calendarId?.trim() || 'primary';
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(targetCalendarId)}/events`,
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
    const refreshedToken = retried ? null : await tryRefreshForUsedToken(accessToken, item.accountEmail);
    if (refreshedToken && refreshedToken !== accessToken) {
      return createDirectGoogleCalendarEvent(refreshedToken, item, true);
    }
    if (accessToken === cachedAccessToken) cachedAccessToken = null;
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
  retried = false,
): Promise<void> {
  if (item.accountEmail && getAccessTokenForGoogleAccount(item.accountEmail) !== accessToken) {
    throw new Error('Conta Google selecionada indisponível. Conecte-a novamente.');
  }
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

  const targetCalendarId = item.calendarId || 'primary';

  if (item.novaData || item.novoHorario || item.novaDuracaoMin) {
    let existingParts: ReturnType<typeof extractExistingDateTimeParts> = {};
    if (!item.novaData || !item.novoHorario || !item.novaDuracaoMin) {
      try {
        const existing = await getGoogleCalendarEvent(accessToken, item.googleEventId, targetCalendarId);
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
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(targetCalendarId)}/events/${encodeURIComponent(item.googleEventId)}`,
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
    if (!retried) {
      const refreshed = await tryRefreshForUsedToken(accessToken, item.accountEmail);
      if (refreshed && refreshed !== accessToken) {
        return updateDirectGoogleCalendarEvent(refreshed, item, fallbackDate, true);
      }
    }
    if (!item.accountEmail && accessToken === cachedAccessToken) {
      cachedAccessToken = null;
    }
    throw new Error('Sua sessão do Google Calendar expirou. Conecte-se novamente.');
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(
      data?.error?.message || `Não foi possível atualizar "${item.tituloAtual}" no Google Calendar.`,
    );
  }
}
