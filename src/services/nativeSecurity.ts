import { Capacitor } from '@capacitor/core';

export interface BiometricStatus { available: boolean; status: string; appLockEnabled: boolean }

function nativeSecurityPlugin() {
  return (globalThis as unknown as { Capacitor?: { Plugins?: { MetaSecurity?: {
    biometricStatus?: () => Promise<BiometricStatus>;
    setAppLockEnabled?: (options: { enabled: boolean }) => Promise<{ enabled: boolean }>;
    authenticateAppUnlock?: () => Promise<{ unlocked: boolean }>;
  } } } }).Capacitor?.Plugins?.MetaSecurity;
}

export async function getNativeBiometricStatus(): Promise<BiometricStatus> {
  if (!Capacitor.isNativePlatform()) return { available: false, status: 'web', appLockEnabled: false };
  try { return await nativeSecurityPlugin()?.biometricStatus?.() ?? { available: false, status: 'unavailable', appLockEnabled: false }; }
  catch { return { available: false, status: 'unavailable', appLockEnabled: false }; }
}

export async function setNativeAppLockEnabled(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) throw new Error('Bloqueio biométrico disponível somente no Android.');
  const result = await nativeSecurityPlugin()?.setAppLockEnabled?.({ enabled });
  if (!result) throw new Error('Segurança nativa indisponível nesta versão do app.');
}

export async function authenticateNativeAppUnlock(): Promise<void> {
  if (!Capacitor.isNativePlatform()) throw new Error('Biometria disponível somente no Android.');
  const result = await nativeSecurityPlugin()?.authenticateAppUnlock?.();
  if (!result?.unlocked) throw new Error('Autenticação biométrica não concluída.');
}
