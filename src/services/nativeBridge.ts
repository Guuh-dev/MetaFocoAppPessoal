import { App as CapacitorApp, type URLOpenListenerEvent } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

export type MetaDeepLinkTarget = 'home' | 'focus' | 'insights' | 'unknown';

export interface MetaDeepLinkResult {
  target: MetaDeepLinkTarget;
  missionId?: string;
  section?: string;
}

export function parseMetaDeepLink(rawUrl: string): MetaDeepLinkResult | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'metafoco:' && parsed.protocol !== 'app.metafoco.android:') {
      return null;
    }

    if (parsed.protocol === 'app.metafoco.android:' && parsed.hostname === 'auth') {
      return { target: 'unknown' };
    }

    const host = parsed.hostname;
    const target: MetaDeepLinkTarget =
      host === 'focus' ? 'focus' :
      host === 'home' ? 'home' :
      host === 'insights' ? 'insights' :
      'unknown';

    if (target === 'unknown') return null;

    const missionId = parsed.searchParams.get('missionId')?.trim();
    const section = parsed.searchParams.get('section')?.trim();

    return {
      target,
      ...(missionId ? { missionId } : {}),
      ...(section ? { section } : {}),
    };
  } catch {
    return null;
  }
}

export async function syncNativeTheme(theme: 'obsidian' | 'sage' | 'claude' | 'terracotta' | 'system'): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  const dark = theme === 'obsidian' || theme === 'claude';
  const surface = dark ? '#111312' : '#FAF8F5';

  await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => undefined);
  await StatusBar.setBackgroundColor({ color: surface }).catch(() => undefined);
  await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => undefined);
}

export async function hideNativeSplash(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await SplashScreen.hide({ fadeOutDuration: 180 }).catch(() => undefined);
}

export async function initNativeBridge(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  await syncNativeTheme('obsidian');
  await hideNativeSplash();

  await CapacitorApp.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) {
      window.history.back();
    } else {
      void CapacitorApp.minimizeApp().catch(() => undefined);
    }
  }).catch(() => undefined);

  await CapacitorApp.addListener('appUrlOpen', (event: URLOpenListenerEvent) => {
    const result = parseMetaDeepLink(event.url);
    if (!result) return;

    window.dispatchEvent(new CustomEvent('meta:deep-link', { detail: result }));
  }).catch(() => undefined);
}
