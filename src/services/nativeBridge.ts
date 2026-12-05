import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { ResolvedThemeId } from '../types/meta';
import { isDarkResolvedTheme, THEME_META_COLORS } from '../utils/themeHelpers';

export type MetaDeepLink =
  | { kind: 'focus'; missionId?: string }
  | { kind: 'home' }
  | { kind: 'insights'; section?: string };

/** Parses metafoco://focus|home|insights links. Returns null for anything else. */
export function parseMetaDeepLink(url: string | null | undefined): MetaDeepLink | null {
  if (!url || typeof url !== 'string') return null;
  const match = /^metafoco:\/\/([a-z-]+)\/?(?:\?([^#]*))?(?:#.*)?$/i.exec(url.trim());
  if (!match) return null;
  const params = new URLSearchParams(match[2] || '');
  switch (match[1].toLowerCase()) {
    case 'focus': {
      const missionId = params.get('missionId');
      return missionId ? { kind: 'focus', missionId } : { kind: 'focus' };
    }
    case 'home':
      return { kind: 'home' };
    case 'insights': {
      const section = params.get('section');
      return section ? { kind: 'insights', section } : { kind: 'insights' };
    }
    default:
      return null;
  }
}

/** Syncs status bar colours (#111312 dark / #FAF8F5 light family) with the app theme. */
export async function syncNativeTheme(resolved: ResolvedThemeId): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setBackgroundColor({ color: THEME_META_COLORS[resolved] });
    await StatusBar.setStyle({ style: isDarkResolvedTheme(resolved) ? Style.Dark : Style.Light });
  } catch {
    /* status bar unavailable */
  }
}

export async function hideNativeSplash(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SplashScreen.hide({ fadeOutDuration: 150 });
  } catch {
    /* ignore */
  }
}

export interface NativeBridgeHandlers {
  onDeepLink: (link: MetaDeepLink) => void;
  /** Return true if the back press was consumed (e.g. a modal closed). */
  onBack: () => boolean;
}

/** Registers deep-link and hardware back listeners. Returns a cleanup function. */
export function setupNativeBridge(handlers: NativeBridgeHandlers): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  const cleanups: Array<() => void> = [];
  void CapacitorApp.addListener('appUrlOpen', ({ url }) => {
    const link = parseMetaDeepLink(url);
    if (link) handlers.onDeepLink(link);
  }).then((h) => cleanups.push(() => void h.remove()));
  void CapacitorApp.addListener('backButton', () => {
    if (!handlers.onBack()) void CapacitorApp.minimizeApp();
  }).then((h) => cleanups.push(() => void h.remove()));
  void CapacitorApp.getLaunchUrl().then((res) => {
    const link = parseMetaDeepLink(res?.url);
    if (link) handlers.onDeepLink(link);
  }).catch(() => {});
  return () => cleanups.forEach((fn) => fn());
}

/** One-time native boot hook: confirms the (possibly OTA-updated) bundle booted fine. */
export async function initNativeBridge(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { notifyOtaAppReady } = await import('./otaService');
    await notifyOtaAppReady();
  } catch {
    /* OTA plugin unavailable */
  }
}
