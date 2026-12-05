import { Capacitor } from '@capacitor/core';
import { META_APP_VERSION } from '../constants/release';
import { apiFetch, getServerConnectionConfig } from './apiClient';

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
}

export interface OtaLocalState {
  nativeVersion: string;
  currentBundleId: string | null;
  previousBundleId: string | null;
  channel: OtaChannel;
}

const DEFAULT_GITHUB_OTA_REPO = 'Guuh-dev/MetaFocoAppPessoal';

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
  const manifest = input as Partial<OtaManifest>;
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
  if (manifest.history !== undefined) {
    if (!Array.isArray(manifest.history) || manifest.history.length > 10) {
      return null;
    }
  }
  return {
    ...manifest,
    sha256: manifest.sha256.toLowerCase(),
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

export async function fetchOtaManifest(channel?: OtaChannel): Promise<OtaManifest> {
  const cfg = getServerConnectionConfig();
  const activeChannel: OtaChannel =
    channel ?? (cfg.otaChannel === 'preview' ? 'preview' : 'production');

  let proxyError: Error | null = null;
  try {
    const response = await apiFetch(
      `/api/ota/manifest?channel=${encodeURIComponent(activeChannel)}`,
      { cache: 'no-store' },
    );
    const payload = await response.json().catch(() => null);
    if (response.ok && payload) {
      const validated = validateOtaManifest(payload, META_APP_VERSION);
      if (validated) return validated;
      throw new Error('Manifesto OTA incompatível ou inválido.');
    }
    proxyError = new Error(
      (payload as { error?: string } | null)?.error ||
        `Proxy OTA retornou HTTP ${response.status}.`,
    );
  } catch (err) {
    proxyError =
      err instanceof Error ? err : new Error('Não foi possível consultar o proxy OTA.');
  }

  // Fallback direto ao GitHub Releases (ou otaManifestUrl customizado) se o proxy falhar
  const directUrl = cfg.otaManifestUrl || buildDirectGitHubManifestUrl(activeChannel);
  try {
    const directRes = await fetch(directUrl, { cache: 'no-store' });
    const directPayload = await directRes.json().catch(() => null);
    if (!directRes.ok) {
      throw new Error(
        proxyError?.message || 'Não foi possível consultar atualizações OTA.',
      );
    }
    const manifest = validateOtaManifest(directPayload, META_APP_VERSION);
    if (!manifest) {
      throw new Error('Manifesto OTA inválido ou requer nova versão do APK nativo.');
    }
    return manifest;
  } catch (fallbackErr) {
    throw proxyError ||
      (fallbackErr instanceof Error
        ? fallbackErr
        : new Error('Não foi possível consultar atualizações OTA.'));
  }
}

export async function getOtaCurrentState(): Promise<OtaLocalState> {
  const cfg = getServerConnectionConfig();
  const channel: OtaChannel = cfg.otaChannel === 'preview' ? 'preview' : 'production';
  if (!Capacitor.isNativePlatform()) {
    return {
      nativeVersion: META_APP_VERSION,
      currentBundleId: null,
      previousBundleId: null,
      channel,
    };
  }
  const metaOta = (
    window as unknown as {
      Capacitor?: {
        Plugins?: {
          MetaOta?: {
            getCurrentBundle?: () => Promise<{
              bundleId?: string | null;
              previousBundleId?: string | null;
              nativeVersion?: string;
            }>;
          };
        };
      };
    }
  ).Capacitor?.Plugins?.MetaOta;

  try {
    const res = await metaOta?.getCurrentBundle?.();
    return {
      nativeVersion: res?.nativeVersion || META_APP_VERSION,
      currentBundleId: res?.bundleId ?? null,
      previousBundleId: res?.previousBundleId ?? null,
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
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Atualizações OTA estão disponíveis apenas no aplicativo Android.');
  }
  const metaOta = (
    window as unknown as {
      Capacitor?: {
        Plugins?: {
          MetaOta?: {
            downloadAndApply?: (options: { manifest: string }) => Promise<unknown>;
            applyUpdate?: (options: { manifest: string }) => Promise<unknown>;
          };
        };
      };
    }
  ).Capacitor?.Plugins?.MetaOta;
  const applyFn = metaOta?.downloadAndApply ?? metaOta?.applyUpdate;
  if (!applyFn) {
    throw new Error('O módulo OTA nativo não está instalado nesta versão do aplicativo.');
  }
  await applyFn.call(metaOta, { manifest: JSON.stringify(validated) });
}

export async function notifyOtaAppReady(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const metaOta = (
    window as unknown as {
      Capacitor?: {
        Plugins?: { MetaOta?: { notifyAppReady?: () => Promise<unknown> } };
      };
    }
  ).Capacitor?.Plugins?.MetaOta;
  await metaOta?.notifyAppReady?.().catch(() => undefined);
}

export async function rollbackOta(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Rollback OTA disponível apenas no Android.');
  }
  const metaOta = (
    window as unknown as {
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
