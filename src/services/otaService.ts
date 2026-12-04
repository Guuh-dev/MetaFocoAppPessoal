import { Capacitor } from '@capacitor/core';
import { apiFetch } from './apiClient';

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

export function validateOtaManifest(input: unknown): OtaManifest | null {
  if (!input || typeof input !== 'object') return null;
  const manifest = input as Partial<OtaManifest>;
  if (manifest.schemaVersion !== 1) return null;
  if (manifest.channel !== 'production' && manifest.channel !== 'preview') return null;
  if (typeof manifest.appVersion !== 'string' || !manifest.appVersion) return null;
  if (typeof manifest.minNativeVersion !== 'string' || !manifest.minNativeVersion) return null;
  if (typeof manifest.bundleId !== 'string' || !manifest.bundleId) return null;
  if (typeof manifest.assetName !== 'string' || !/^meta-ota-[a-z0-9._-]+\.zip$/.test(manifest.assetName)) return null;
  if (typeof manifest.downloadUrl !== 'string' || !/^https:\/\//.test(manifest.downloadUrl)) return null;
  if (typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256)) return null;
  return manifest as OtaManifest;
}

export async function fetchOtaManifest(channel: OtaChannel = 'production'): Promise<OtaManifest> {
  const response = await apiFetch(`/api/ota/manifest?channel=${encodeURIComponent(channel)}`, { cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error((payload as { error?: string } | null)?.error || 'Não foi possível consultar atualizações OTA.');
  const manifest = validateOtaManifest(payload);
  if (!manifest) throw new Error('Manifesto OTA inválido.');
  return manifest;
}

export async function applyOtaUpdate(manifest: OtaManifest): Promise<void> {
  if (!Capacitor.isNativePlatform()) throw new Error('Atualizações OTA estão disponíveis apenas no aplicativo Android.');
  const metaOta = (window as unknown as {
    Capacitor?: { Plugins?: { MetaOta?: { downloadAndApply: (options: { manifest: string }) => Promise<unknown> } } };
  }).Capacitor?.Plugins?.MetaOta;
  if (!metaOta?.downloadAndApply) throw new Error('O módulo OTA nativo não está instalado nesta versão do aplicativo.');
  await metaOta.downloadAndApply({ manifest: JSON.stringify(manifest) });
}

export async function notifyOtaAppReady(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const metaOta = (window as unknown as {
    Capacitor?: { Plugins?: { MetaOta?: { notifyAppReady: () => Promise<unknown> } } };
  }).Capacitor?.Plugins?.MetaOta;
  await metaOta?.notifyAppReady?.().catch(() => undefined);
}

export async function rollbackOta(): Promise<void> {
  if (!Capacitor.isNativePlatform()) throw new Error('Rollback OTA disponível apenas no Android.');
  const metaOta = (window as unknown as {
    Capacitor?: { Plugins?: { MetaOta?: { rollback: () => Promise<unknown> } } };
  }).Capacitor?.Plugins?.MetaOta;
  if (!metaOta?.rollback) throw new Error('Módulo OTA nativo não encontrado.');
  await metaOta.rollback();
}
