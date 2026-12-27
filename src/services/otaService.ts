import { Capacitor } from '@capacitor/core';
import { META_APP_VERSION } from '../constants/release';
import { apiFetch, getServerConnectionConfig, isCapacitorNativeRuntime } from './apiClient';

export type OtaChannel = 'production' | 'preview';

export interface OtaManifest {
  schemaVersion: number;
  channel: OtaChannel;
  appVersion: string;
  minNativeVersion: string;
  bundleId: string;
  commitSha?: string;
  message?: string;
  assetName: string;
  downloadUrl: string;
  sha256: string;
  sizeBytes?: number;
  publishedAt?: string;
  previousBundleId?: string | null;
  history?: Array<Record<string, unknown>>;
  sequence: number;
  issuedAt: number;
  expiresAt: number;
  rollbackOf?: string | null;
  signing: { algorithm: 'ES256'; keyId: string; payload: string; signature: string };
}

export interface OtaLocalState {
  nativeVersion: string;
  currentBundleId: string | null;
  previousBundleId: string | null;
  channel: OtaChannel;
}

const DEFAULT_GITHUB_OTA_REPO = 'Guuh-dev/MetaFocoAppPessoal';
export const OTA_FETCH_TIMEOUT_MS = 10_000;

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = globalThis.setTimeout(() => {
          reject(new Error(timeoutMessage));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
    }
  }
}

async function fetchWithTimeout(
  runFetch: (signal: AbortSignal) => Promise<Response>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await runFetch(controller.signal);
  } catch (err) {
    if (
      controller.signal.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new Error(timeoutMessage);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function parseSemverTuple(raw: string): [number, number, number] | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  return [major, minor, patch];
}

export function compareOtaSemver(a: string, b: string): number | null {
  const tupleA = parseSemverTuple(a);
  const tupleB = parseSemverTuple(b);
  if (!tupleA || !tupleB) return null;
  if (tupleA[0] !== tupleB[0]) return tupleA[0] - tupleB[0];
  if (tupleA[1] !== tupleB[1]) return tupleA[1] - tupleB[1];
  return tupleA[2] - tupleB[2];
}

export function isOtaUpdateAvailable(
  manifest: Pick<OtaManifest, 'appVersion'> & { bundleId?: string | null },
  currentBundleId: string | null,
  currentWebVersion: string,
): boolean {
  const versionComparison = compareOtaSemver(manifest.appVersion, currentWebVersion);
  if (versionComparison !== null && versionComparison < 0) return false;
  if (manifest.bundleId) {
    return currentBundleId !== manifest.bundleId;
  }
  return versionComparison !== null && versionComparison > 0;
}

export function isMinNativeVersionSatisfied(
  minNativeVersion: string,
  currentNativeVersion: string = META_APP_VERSION,
): boolean {
  const cmp = compareOtaSemver(currentNativeVersion, minNativeVersion);
  return cmp !== null && cmp >= 0;
}

export function validateOtaManifest(
  input: unknown,
  currentNativeVersion: string = META_APP_VERSION,
): OtaManifest | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const envelope = input as Partial<OtaManifest>;
  const signing = envelope.signing;
  if (
    !signing || signing.algorithm !== 'ES256' || signing.keyId !== 'meta-ota-p256-v1' ||
    typeof signing.payload !== 'string' || typeof signing.signature !== 'string' ||
    !/^[A-Za-z0-9_-]+$/.test(signing.payload) || !/^[A-Za-z0-9_-]+$/.test(signing.signature)
  ) return null;
  let manifest: Partial<OtaManifest>;
  try {
    const normalized = signing.payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    manifest = JSON.parse(atob(padded)) as Partial<OtaManifest>;
  } catch {
    return null;
  }
  if (manifest.schemaVersion !== 1) return null;
  if (manifest.channel !== 'production' && manifest.channel !== 'preview') return null;
  if (typeof manifest.appVersion !== 'string' || !parseSemverTuple(manifest.appVersion)) return null;
  if (typeof manifest.minNativeVersion !== 'string' || !parseSemverTuple(manifest.minNativeVersion)) {
    return null;
  }
  if (!isMinNativeVersionSatisfied(manifest.minNativeVersion, currentNativeVersion)) {
    return null;
  }
  if (
    typeof manifest.bundleId !== 'string' ||
    !manifest.bundleId ||
    !/^[a-zA-Z0-9._-]+$/.test(manifest.bundleId)
  ) {
    return null;
  }
  if (
    typeof manifest.assetName !== 'string' ||
    !/^meta-ota-[a-z0-9._-]+\.zip$/.test(manifest.assetName)
  ) {
    return null;
  }
  if (typeof manifest.downloadUrl !== 'string' || !/^https:\/\//.test(manifest.downloadUrl)) {
    return null;
  }
  if (typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(manifest.sha256)) {
    return null;
  }
  if (!Number.isSafeInteger(manifest.sequence) || (manifest.sequence as number) <= 0) return null;
  if (!Number.isSafeInteger(manifest.issuedAt) || !Number.isSafeInteger(manifest.expiresAt)) return null;
  const now = Date.now();
  if ((manifest.issuedAt as number) < now - 7 * 24 * 60 * 60 * 1000 || (manifest.issuedAt as number) > now + 5 * 60 * 1000) return null;
  if ((manifest.expiresAt as number) <= now || (manifest.expiresAt as number) <= (manifest.issuedAt as number)) return null;
  if (manifest.sizeBytes !== undefined && (!Number.isSafeInteger(manifest.sizeBytes) || manifest.sizeBytes <= 0 || manifest.sizeBytes > 25 * 1024 * 1024)) return null;
  if (manifest.rollbackOf !== undefined && manifest.rollbackOf !== null && (typeof manifest.rollbackOf !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(manifest.rollbackOf))) return null;
  if (manifest.history !== undefined) {
    if (!Array.isArray(manifest.history) || manifest.history.length > 10) {
      return null;
    }
  }
  return {
    ...manifest,
    sha256: manifest.sha256.toLowerCase(),
    signing,
  } as OtaManifest;
}

export const parseOtaManifest = validateOtaManifest;

export function isValidOtaManifest(
  input: unknown,
  currentNativeVersion: string = META_APP_VERSION,
): boolean {
  return validateOtaManifest(input, currentNativeVersion) !== null;
}

export function buildDirectGitHubManifestUrl(
  channel: OtaChannel,
  repo: string = DEFAULT_GITHUB_OTA_REPO,
): string {
  const safeChannel: OtaChannel = channel === 'preview' ? 'preview' : 'production';
  return `https://github.com/${repo}/releases/download/ota-${safeChannel}/ota-manifest.json`;
}

export function buildDirectGitHubAssetUrl(
  channel: OtaChannel,
  assetName: string,
  repo: string = DEFAULT_GITHUB_OTA_REPO,
): string {
  const safeChannel: OtaChannel = channel === 'preview' ? 'preview' : 'production';
  return `https://github.com/${repo}/releases/download/ota-${safeChannel}/${encodeURIComponent(assetName)}`;
}

export function formatOtaErrorMessage(
  prefix: string,
  err: unknown,
  fallback: string,
): string {
  const raw = err instanceof Error ? err.message : '';
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const deduped = trimmed.replace(new RegExp(`^(?:${escaped}:\\s*)+`, 'i'), '').trim();
  return deduped ? `${prefix}: ${deduped}` : fallback;
}

function isSameBackendOrigin(targetUrl: string, backendUrl: string): boolean {
  if (!targetUrl || !backendUrl) return false;
  try {
    return new URL(targetUrl).origin === new URL(backendUrl).origin;
  } catch {
    return false;
  }
}

export const OTA_RETRY_BACKOFF_MS = 1_500;

function isTransientOtaFetchError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (!msg) return true;
  if (/404|incompatível|inválido|exige atualizar|requer nova versão|Configure a URL/i.test(msg)) {
    return false;
  }
  return /tempo esgotado|timeout|network|failed to fetch|fetch|50[0-4]|503|502|504|econn/i.test(msg);
}

export async function fetchOtaManifest(
  channel?: OtaChannel,
  timeoutMs: number = OTA_FETCH_TIMEOUT_MS,
  retryBackoffMs: number = OTA_RETRY_BACKOFF_MS,
): Promise<OtaManifest> {
  try {
    return await fetchOtaManifestOnce(channel, timeoutMs);
  } catch (firstErr) {
    if (!isTransientOtaFetchError(firstErr) || retryBackoffMs < 0) {
      throw firstErr;
    }
    if (retryBackoffMs > 0) {
      await new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, retryBackoffMs);
      });
    }
    return await fetchOtaManifestOnce(channel, timeoutMs);
  }
}

async function fetchOtaManifestOnce(
  channel?: OtaChannel,
  timeoutMs: number = OTA_FETCH_TIMEOUT_MS,
): Promise<OtaManifest> {
  const cfg = getServerConnectionConfig();
  const activeChannel: OtaChannel =
    channel ?? (cfg.otaChannel === 'preview' ? 'preview' : 'production');
  const isNative = Capacitor.isNativePlatform() || isCapacitorNativeRuntime();
  const hasBackendUrl = Boolean(cfg.backendUrl);

  let proxyError: Error | null = null;
  if (!isNative || hasBackendUrl) {
    try {
      const response = await fetchWithTimeout(
        (signal) =>
          apiFetch(
            `/api/ota/manifest?channel=${encodeURIComponent(activeChannel)}`,
            { cache: 'no-store', signal },
          ),
        timeoutMs,
        'Tempo esgotado ao consultar o servidor OTA.',
      );
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const rawText = await response.text().catch(() => '');
      let payload: unknown = null;
      if (rawText.trim()) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = null;
        }
      }
      const looksLikeHtml = contentType.includes('text/html') || /^\s*</.test(rawText);

      if (response.ok && payload && !looksLikeHtml) {
        const validated = validateOtaManifest(payload, META_APP_VERSION);
        if (validated) return validated;
        throw new Error('Manifesto OTA incompatível ou inválido.');
      }

      if (looksLikeHtml) {
        proxyError = new Error(
          'O servidor configurado retornou HTML em /api/ota/manifest em vez de JSON. Verifique se o Render usa Docker (Web Service).',
        );
      } else {
        proxyError = new Error(
          (payload as { error?: string } | null)?.error ||
            `Proxy OTA retornou HTTP ${response.status}.`,
        );
      }
    } catch (err) {
      proxyError =
        err instanceof Error ? err : new Error('Não foi possível consultar o proxy OTA.');
    }
  }

  // Fallback direto ao GitHub Releases (via plugin nativo Android sem CORS ou via fetch)
  const directUrl = cfg.otaManifestUrl || buildDirectGitHubManifestUrl(activeChannel);
  const directUrlWithCacheBust = `${directUrl}${directUrl.includes('?') ? '&' : '?'}ts=${Date.now()}`;

  if (isNative) {
    const metaOta = (
      globalThis as unknown as {
        Capacitor?: {
          Plugins?: {
            MetaOta?: {
              fetchManifest?: (options: { url: string }) => Promise<{ body?: string }>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.MetaOta;

    if (metaOta?.fetchManifest) {
      try {
        const res = await withTimeout(
          metaOta.fetchManifest({ url: directUrlWithCacheBust }),
          timeoutMs,
          'Tempo esgotado ao consultar o manifesto OTA no GitHub.',
        );
        const parsed = res?.body ? (JSON.parse(res.body) as unknown) : null;
        const manifest = validateOtaManifest(parsed, META_APP_VERSION);
        if (!manifest) {
          throw new Error('Manifesto OTA inválido ou exige atualizar o APK nativo.');
        }
        return manifest;
      } catch (nativeErr) {
        if (!hasBackendUrl) {
          throw nativeErr instanceof Error
            ? nativeErr
            : new Error('Falha ao consultar manifesto OTA direto no GitHub.');
        }
      }
    }
  }

  try {
    const directRes = await fetchWithTimeout(
      (signal) => fetch(directUrlWithCacheBust, { cache: 'no-store', signal }),
      timeoutMs,
      'Tempo esgotado ao consultar atualizações OTA.',
    );
    const directPayload = await directRes.json().catch(() => null);
    if (!directRes.ok) {
      if (directRes.status === 404 && !proxyError) {
        throw new Error('Nenhuma atualização OTA publicada neste canal ainda.');
      }
      throw new Error(
        proxyError?.message || `Não foi possível consultar atualizações OTA (HTTP ${directRes.status}).`,
      );
    }
    const manifest = validateOtaManifest(directPayload, META_APP_VERSION);
    if (!manifest) {
      throw new Error('Manifesto OTA inválido ou requer nova versão do APK nativo.');
    }
    return manifest;
  } catch (fallbackErr) {
    if (isNative && !hasBackendUrl) {
      if (fallbackErr instanceof Error && /Tempo esgotado/i.test(fallbackErr.message)) {
        throw fallbackErr;
      }
      throw new Error(
        'Configure a URL HTTPS do seu servidor Render em "Servidor META" acima e toque em "Salvar e testar conexão" (ou baixe o APK v2.0.0 atualizado no GitHub Releases).',
      );
    }
    throw proxyError ||
      (fallbackErr instanceof Error
        ? fallbackErr
        : new Error('Não foi possível consultar atualizações OTA.'));
  }
}

export async function getOtaCurrentState(): Promise<OtaLocalState> {
  const cfg = getServerConnectionConfig();
  const channel: OtaChannel = cfg.otaChannel === 'preview' ? 'preview' : 'production';
  if (!Capacitor.isNativePlatform() && !isCapacitorNativeRuntime()) {
    return {
      nativeVersion: META_APP_VERSION,
      currentBundleId: null,
      previousBundleId: null,
      channel,
    };
  }
  const metaOta = (
    globalThis as unknown as {
      Capacitor?: {
        Plugins?: {
          MetaOta?: {
            getCurrentBundle?: () => Promise<{
              bundleId?: string | null;
              previousBundleId?: string | null;
              nativeVersion?: string;
            }>;
            getStatus?: () => Promise<{
              activeBundleId?: string | null;
            }>;
          };
        };
      };
    }
  ).Capacitor?.Plugins?.MetaOta;

  try {
    if (metaOta?.getCurrentBundle) {
      const res = await metaOta.getCurrentBundle();
      return {
        nativeVersion: res?.nativeVersion || META_APP_VERSION,
        currentBundleId: res?.bundleId ?? null,
        previousBundleId: res?.previousBundleId ?? null,
        channel,
      };
    }
    const statusRes = await metaOta?.getStatus?.();
    const active = statusRes?.activeBundleId;
    return {
      nativeVersion: META_APP_VERSION,
      currentBundleId: active && active !== 'native' ? active : null,
      previousBundleId: null,
      channel,
    };
  } catch {
    return {
      nativeVersion: META_APP_VERSION,
      currentBundleId: null,
      previousBundleId: null,
      channel,
    };
  }
}

export async function applyOtaUpdate(
  manifest: OtaManifest,
  currentNativeVersion: string = META_APP_VERSION,
): Promise<void> {
  const validated = validateOtaManifest(manifest, currentNativeVersion);
  if (!validated) {
    throw new Error(
      'Este pacote OTA é inválido ou exige atualizar o APK nativo primeiro (minNativeVersion).',
    );
  }
  if (!Capacitor.isNativePlatform() && !isCapacitorNativeRuntime()) {
    throw new Error('Atualizações OTA estão disponíveis apenas no aplicativo Android.');
  }
  const metaOta = (
    globalThis as unknown as {
      Capacitor?: {
        Plugins?: {
          MetaOta?: {
            downloadAndApply?: (options: { manifest: string; authToken?: string }) => Promise<unknown>;
            applyUpdate?: (options: { manifest: string; authToken?: string }) => Promise<unknown>;
          };
        };
      };
    }
  ).Capacitor?.Plugins?.MetaOta;
  const applyFn = metaOta?.downloadAndApply ?? metaOta?.applyUpdate;
  if (!applyFn) {
    throw new Error('O módulo OTA nativo não está instalado nesta versão do aplicativo.');
  }

  const cfg = getServerConnectionConfig();
  const sameOriginToken =
    cfg.apiKey && isSameBackendOrigin(validated.downloadUrl, cfg.backendUrl)
      ? cfg.apiKey
      : undefined;

  try {
    await applyFn.call(metaOta, {
      manifest: JSON.stringify(validated),
      ...(sameOriginToken ? { authToken: sameOriginToken } : {}),
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err ?? '');
    const isAuthFailure = /\b401\b|não autorizado/i.test(errMsg);
    const directAssetUrl = buildDirectGitHubAssetUrl(validated.channel, validated.assetName);

    if (isAuthFailure && validated.downloadUrl !== directAssetUrl) {
      const fallbackManifest: OtaManifest = {
        ...validated,
        downloadUrl: directAssetUrl,
      };
      await applyFn.call(metaOta, {
        manifest: JSON.stringify(fallbackManifest),
      });
      return;
    }
    throw err;
  }
}

export async function notifyOtaAppReady(): Promise<void> {
  if (!Capacitor.isNativePlatform() && !isCapacitorNativeRuntime()) return;
  const metaOta = (
    globalThis as unknown as {
      Capacitor?: {
        Plugins?: { MetaOta?: { notifyAppReady?: () => Promise<unknown> } };
      };
    }
  ).Capacitor?.Plugins?.MetaOta;
  await metaOta?.notifyAppReady?.().catch(() => undefined);
}

export async function rollbackOta(): Promise<void> {
  if (!Capacitor.isNativePlatform() && !isCapacitorNativeRuntime()) {
    throw new Error('Rollback OTA disponível apenas no Android.');
  }
  const metaOta = (
    globalThis as unknown as {
      Capacitor?: {
        Plugins?: { MetaOta?: { rollback?: () => Promise<unknown> } };
      };
    }
  ).Capacitor?.Plugins?.MetaOta;
  if (!metaOta?.rollback) {
    throw new Error('Módulo OTA nativo não encontrado.');
  }
  await metaOta.rollback();
}
