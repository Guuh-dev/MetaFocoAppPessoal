import type { ResolvedThemeId, ThemeId } from '../types/meta';

export const RESOLVED_THEME_IDS: readonly ResolvedThemeId[] = [
  'obsidian',
  'sage',
  'claude',
  'terracotta',
  'glass',
] as const;

export const THEME_META_COLORS: Record<ResolvedThemeId, string> = {
  obsidian: '#111312',
  sage: '#FAF8F5',
  claude: '#0B0B0A',
  terracotta: '#FAF4EC',
  glass: '#050811',
};

export function isResolvedThemeId(value: unknown): value is ResolvedThemeId {
  return (
    value === 'obsidian' ||
    value === 'sage' ||
    value === 'claude' ||
    value === 'terracotta' ||
    value === 'glass'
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
  return resolved === 'obsidian' || resolved === 'claude' || resolved === 'glass';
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

const LAST_DARK_THEME_KEY = 'meta_last_dark_theme_v1';
const LAST_LIGHT_THEME_KEY = 'meta_last_light_theme_v1';

export function rememberThemeVariantPreference(resolved: ResolvedThemeId): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (isDarkResolvedTheme(resolved)) {
      localStorage.setItem(LAST_DARK_THEME_KEY, resolved);
    } else {
      localStorage.setItem(LAST_LIGHT_THEME_KEY, resolved);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getRememberedThemeVariant(mode: 'dark' | 'light'): ResolvedThemeId | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(mode === 'dark' ? LAST_DARK_THEME_KEY : LAST_LIGHT_THEME_KEY);
    if (!isResolvedThemeId(raw)) return null;
    if (mode === 'dark' && isDarkResolvedTheme(raw)) return raw;
    if (mode === 'light' && !isDarkResolvedTheme(raw)) return raw;
    return null;
  } catch {
    return null;
  }
}

export function resolveToggledThemeVariant(
  currentResolved: ResolvedThemeId,
  rememberedDark: ResolvedThemeId | null = getRememberedThemeVariant('dark'),
  rememberedLight: ResolvedThemeId | null = getRememberedThemeVariant('light'),
): ResolvedThemeId {
  if (isDarkResolvedTheme(currentResolved)) {
    rememberThemeVariantPreference(currentResolved);
    if (rememberedLight && !isDarkResolvedTheme(rememberedLight)) {
      return rememberedLight;
    }
    return currentResolved === 'claude' ? 'terracotta' : 'sage';
  }
  rememberThemeVariantPreference(currentResolved);
  if (rememberedDark && isDarkResolvedTheme(rememberedDark)) {
    return rememberedDark;
  }
  return currentResolved === 'terracotta' ? 'claude' : 'obsidian';
}
