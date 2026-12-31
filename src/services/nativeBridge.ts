import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { StatusBar } from '@capacitor/status-bar';
import { App as CapacitorApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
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

/** Syncs system bars with the resolved META theme (#111312 dark / #FAF8F5 light family), edge-to-edge safe. */
export async function syncNativeTheme(resolved: ResolvedThemeId): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SystemBars.setStyle({
      style: isDarkResolvedTheme(resolved) ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    });
    // Android 14 and older are not edge-to-edge: the WebView starts below the
    // status bar, so setting only the icon style leaves light icons over the
    // default white window background in dark themes. Match the bar background
    // to the active theme; on Android 15+ edge-to-edge this call is a no-op.
    try {
      await StatusBar.setBackgroundColor({ color: THEME_META_COLORS[resolved] });
    } catch {
      /* status bar background unavailable (edge-to-edge / unsupported) */
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_META_COLORS[resolved]);
  } catch {
    /* system bars unavailable */
  }
}

/** Light selection haptic for dock transitions (no-op on web / unsupported devices). */
export async function triggerDockHaptic(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
    await Haptics.impact({ style: ImpactStyle.Light });
  } catch {
    /* haptics unavailable */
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
