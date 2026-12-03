import type { ResolvedThemeId, ThemeId } from '../types/meta';

export const RESOLVED_THEME_IDS: readonly ResolvedThemeId[] = [
  'obsidian',
  'sage',
  'claude',
  'terracotta',
] as const;

export const THEME_META_COLORS: Record<ResolvedThemeId, string> = {
  obsidian: '#111312',
  sage: '#FAF8F5',
  claude: '#141413',
  terracotta: '#FAF4EC',
};

export function isResolvedThemeId(value: unknown): value is ResolvedThemeId {
  return (
    value === 'obsidian' ||
    value === 'sage' ||
    value === 'claude' ||
    value === 'terracotta'
  );
}

export function isThemeId(value: unknown): value is ThemeId {
  return value === 'system' || isResolvedThemeId(value);
}

export function getSystemPrefersLight(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches === true;
  } catch {
    return false;
  }
}

export function resolveTheme(
  theme: ThemeId | string | null | undefined,
  prefersLight?: boolean,
): ResolvedThemeId {
  if (isResolvedThemeId(theme)) {
    return theme;
  }
  const light = typeof prefersLight === 'boolean' ? prefersLight : getSystemPrefersLight();
  return light ? 'sage' : 'obsidian';
}

export function isDarkResolvedTheme(resolved: ResolvedThemeId): boolean {
  return resolved === 'obsidian' || resolved === 'claude';
}

export function getThemeMetaColor(resolved: ResolvedThemeId): string {
  return isResolvedThemeId(resolved) ? THEME_META_COLORS[resolved] : THEME_META_COLORS.obsidian;
}

export function applyResolvedThemeToDocument(resolved: ResolvedThemeId): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', resolved);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', getThemeMetaColor(resolved));
  }
}

export function subscribeSystemThemeChange(cb: (prefersLight: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  try {
    const mql = window.matchMedia('(prefers-color-scheme: light)');
    const handler = (event: MediaQueryListEvent) => {
      cb(Boolean(event.matches));
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
    if (typeof mql.addListener === 'function') {
      mql.addListener(handler);
      return () => mql.removeListener(handler);
    }
    return () => {};
  } catch {
    return () => {};
  }
}
