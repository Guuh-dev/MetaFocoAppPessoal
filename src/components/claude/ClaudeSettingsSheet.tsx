import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  AudioLines,
  Bell,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Clock,
  Cloud,
  Contrast,
  CreditCard,
  Heart,
  HelpCircle,
  Inbox,
  Info,
  Layers,
  Lock,
  LogOut,
  MessageSquareReply,
  Plus,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { META_APP_VERSION, META_WEB_VERSION } from '../../constants/release';
import type { MemoryCategory, OrionMemory, TabId, ThemeId, UserProfile } from '../../types/meta';
import { MEMORY_CATEGORY_LABELS } from '../../utils/orionMemoryHelpers';
import {
  applyResolvedThemeToDocument,
  getSystemPrefersLight,
  rememberThemeVariantPreference,
  resolveTheme,
} from '../../utils/themeHelpers';
import { ClaudeConnectorsGlyph } from '../ChatSidebarDrawer';

const IOS_SHEET_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const IOS26_TOGGLE_SPRING = {
  type: 'spring' as const,
  stiffness: 310,
  damping: 27,
  mass: 1,
};
const ELASTIC_UNDERLINE_SPRING = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 29,
  mass: 1,
};

export const CLAUDE_SETTINGS_STORAGE_KEYS = {
  customInstructions: 'meta_claude_custom_instructions_v1',
  autoMemory: 'meta_claude_auto_memory_v1',
  sensitiveMemory: 'meta_claude_sensitive_memory_v1',
  uiFontStyle: 'meta_claude_ui_font_style_v1',
  responseFont: 'meta_claude_response_font_v1',
  defaultTab: 'meta_claude_default_tab_v1',
  hapticFeedback: 'meta_claude_haptics_v1',
  fullscreenChats: 'meta_claude_fullscreen_chats_v1',
  appLock: 'meta_claude_app_lock_v1',
  voicePreset: 'meta_claude_voice_preset_v1',
  voiceLanguage: 'meta_claude_voice_lang_v1',
  voiceSpeed: 'meta_claude_voice_speed_v1',
  liveTranscript: 'meta_claude_live_transcript_v1',
  notifReplies: 'meta_claude_notif_replies_v1',
  notifPermissions: 'meta_claude_notif_permissions_v1',
  privacyLocationMeta: 'meta_claude_privacy_location_v1',
  privacyVoiceLocal: 'meta_claude_privacy_voice_v1',
  wellbeingFocusBreaks: 'meta_claude_wellbeing_breaks_v1',
  wellbeingReflection: 'meta_claude_wellbeing_reflection_v1',
} as const;

export type ClaudeUiFontStyle = 'default' | 'editorial' | 'mono';
export type ClaudeResponseFontMode = 'interface' | 'serif' | 'sans';
export type ClaudeVoicePreset = 'Clara' | 'Suave';
export type ClaudeColorModeChoice =
  | 'sage'
  | 'terracotta'
  | 'obsidian'
  | 'claude'
  | 'glass'
  | 'system';

export interface ClaudeSettingsPreferencesSnapshot {
  customInstructions: string;
  autoMemory: boolean;
  sensitiveMemory: boolean;
  uiFontStyle: ClaudeUiFontStyle;
  responseFont: ClaudeResponseFontMode;
  defaultTab: 'chat' | 'home';
  hapticFeedback: boolean;
  fullscreenChats: boolean;
  appLock: boolean;
  voicePreset: ClaudeVoicePreset;
  voiceLanguage: string;
  voiceSpeed: string;
  liveTranscript: boolean;
}

function readBoolStorage(key: string, fallback: boolean): boolean {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function readStringStorage(key: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw !== null ? raw : fallback;
  } catch {
    return fallback;
  }
}

function writeStorageAndNotify(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
    window.dispatchEvent(new CustomEvent('meta-claude-settings-changed', { detail: { key, value } }));
  } catch {
    // Ignore storage quota errors
  }
}

export function readClaudeSettingsPreferences(): ClaudeSettingsPreferencesSnapshot {
  const rawUiFont = readStringStorage(CLAUDE_SETTINGS_STORAGE_KEYS.uiFontStyle, 'default');
  const uiFontStyle: ClaudeUiFontStyle =
    rawUiFont === 'editorial' || rawUiFont === 'mono' ? rawUiFont : 'default';

  const rawRespFont = readStringStorage(CLAUDE_SETTINGS_STORAGE_KEYS.responseFont, 'interface');
  const responseFont: ClaudeResponseFontMode =
    rawRespFont === 'serif' || rawRespFont === 'sans' ? rawRespFont : 'interface';

  const rawTab = readStringStorage(CLAUDE_SETTINGS_STORAGE_KEYS.defaultTab, 'chat');
  const defaultTab: 'chat' | 'home' = rawTab === 'home' ? 'home' : 'chat';

  const rawVoice = readStringStorage(CLAUDE_SETTINGS_STORAGE_KEYS.voicePreset, 'Clara');
  const voicePreset: ClaudeVoicePreset = rawVoice === 'Suave' ? 'Suave' : 'Clara';

  return {
    customInstructions: readStringStorage(CLAUDE_SETTINGS_STORAGE_KEYS.customInstructions, ''),
    autoMemory: readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.autoMemory, true),
    sensitiveMemory: readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.sensitiveMemory, false),
    uiFontStyle,
    responseFont,
    defaultTab,
    hapticFeedback: readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.hapticFeedback, true),
    fullscreenChats: readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.fullscreenChats, false),
    appLock: readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.appLock, false),
    voicePreset,
    voiceLanguage: readStringStorage(
      CLAUDE_SETTINGS_STORAGE_KEYS.voiceLanguage,
      'Português (Brasil)',
    ),
    voiceSpeed: readStringStorage(CLAUDE_SETTINGS_STORAGE_KEYS.voiceSpeed, 'Normal'),
    liveTranscript: readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.liveTranscript, true),
  };
}

export type ClaudeSettingsSubScreen =
  | 'root'
  | 'account'
  | 'cloud'
  | 'appearance'
  | 'assistant'
  | 'memory'
  | 'features'
  | 'notifications'
  | 'privacy'
  | 'wellbeing'
  | 'app'
  | 'voice';

export interface ClaudeSettingsSheetProps {
  open: boolean;
  initialScreen?: ClaudeSettingsSubScreen;
  userName: string;
  cloudSynced: boolean;
  cloudUserEmail?: string | null;
  theme?: ThemeId;
  isDarkMode: boolean;
  notificationsEnabled?: boolean;
  googleCalendarConnected: boolean;
  alwaysAllowCalendarWrites: boolean;
  memories: OrionMemory[];
  onClose: () => void;
  onSelectTheme?: (theme: ThemeId) => void;
  onToggleDarkMode: () => void;
  onUpdateProfile?: (patch: Partial<UserProfile>) => void;
  onAddMemory: (content: string, category: MemoryCategory) => void;
  onDeleteMemory: (memoryId: string) => void;
  onRevokeAlwaysAllow: () => void;
  onOpenCalendarConnect: () => void;
  onOpenConnectors?: () => void;
  onOpenFullProfile?: () => void;
  onNavigateTab?: (tab: TabId) => void;
  onReturnToMetaRoutine?: () => void;
  onChangeFullscreenChats?: (enabled: boolean) => void;
  onChangeCustomInstructions?: (instructions: string) => void;
}

const CATEGORIES: MemoryCategory[] = ['rotina', 'objetivo', 'estudo', 'preferencia', 'restricao'];

function getUserInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'G';
  return trimmed[0].toUpperCase();
}

const ClaudeToggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}> = ({ checked, onChange, ariaLabel }) => {
  const prefersReducedMotion = useReducedMotion();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className="relative w-[52px] h-[30px] p-[3px] rounded-full shrink-0 flex items-center transition-colors active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{
        backgroundColor: checked
          ? 'var(--glass-accent, #3B82F6)'
          : 'var(--glass-surface, rgba(130, 128, 122, 0.34))',
        border: '1px solid var(--glass-rim-side, rgba(255, 255, 255, 0.14))',
        boxShadow:
          'inset 0 1px 1px var(--glass-specular, rgba(255, 255, 255, 0.22)), inset 0 -1px 0 rgba(0, 0, 0, 0.14)',
      }}
    >
      <motion.span
        animate={{ x: checked ? 22 : 0 }}
        transition={prefersReducedMotion ? { duration: 0.04 } : IOS26_TOGGLE_SPRING}
        className="block w-[22px] h-[22px] rounded-full bg-white/95"
        style={{
          boxShadow:
            'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 2px 6px rgba(0, 0, 0, 0.24)',
          willChange: 'transform',
        }}
      />
    </button>
  );
};

/**
 * Miniature UI preview cards for all 5 real META themes + System auto:
 * Sage (Claro), Terracotta, Obsidian, Orion Dark, Liquid Glass (transparente), and Sistema.
 */
const ColorModePreviewCard: React.FC<{
  mode: ClaudeColorModeChoice;
  selected: boolean;
  label: string;
  onSelect: () => void;
}> = ({ mode, selected, label, onSelect }) => (
  <button
    type="button"
    onClick={onSelect}
    aria-pressed={selected}
    aria-label={`Modo de cor: ${label}`}
    title={label}
    className="group flex flex-col items-center gap-1.5 transition-transform active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2"
  >
    <span
      className="relative w-full aspect-[52/36] rounded-[11px] overflow-hidden block"
      style={{
        border: selected
          ? '2px solid var(--glass-accent, #3B82F6)'
          : '1.5px solid var(--glass-rim-side, rgba(145, 142, 136, 0.28))',
        boxShadow: selected
          ? '0 0 0 2px var(--glass-accent-soft, rgba(59, 130, 246, 0.18))'
          : 'none',
      }}
    >
      {mode === 'sage' && (
        <svg width="100%" height="100%" viewBox="0 0 52 36" fill="none" aria-hidden="true">
          <rect width="52" height="36" fill="#FAF8F5" />
          <rect x="7" y="7.5" width="22" height="4.5" rx="2.25" fill="#D5D2C9" />
          <rect x="7" y="15" width="15" height="3.8" rx="1.9" fill="#E4E0D8" />
          <circle cx="40" cy="26" r="3" fill="#1B6B52" />
        </svg>
      )}
      {mode === 'terracotta' && (
        <svg width="100%" height="100%" viewBox="0 0 52 36" fill="none" aria-hidden="true">
          <rect width="52" height="36" fill="#FAF4EC" />
          <rect x="7" y="7.5" width="22" height="4.5" rx="2.25" fill="#DFCBB9" />
          <rect x="7" y="15" width="15" height="3.8" rx="1.9" fill="#ECDCC9" />
          <circle cx="40" cy="26" r="3" fill="#B84A2C" />
        </svg>
      )}
      {mode === 'obsidian' && (
        <svg width="100%" height="100%" viewBox="0 0 52 36" fill="none" aria-hidden="true">
          <rect width="52" height="36" fill="#111312" />
          <rect x="7" y="7.5" width="22" height="4.5" rx="2.25" fill="#232B27" />
          <rect x="7" y="15" width="15" height="3.8" rx="1.9" fill="#1B221F" />
          <circle cx="40" cy="26" r="3" fill="#5EEAD4" />
        </svg>
      )}
      {mode === 'claude' && (
        <svg width="100%" height="100%" viewBox="0 0 52 36" fill="none" aria-hidden="true">
          <rect width="52" height="36" fill="#141413" />
          <rect x="7" y="7.5" width="22" height="4.5" rx="2.25" fill="#323230" />
          <rect x="7" y="15" width="15" height="3.8" rx="1.9" fill="#262624" />
          <circle cx="40" cy="26" r="3" fill="#D97757" />
        </svg>
      )}
      {mode === 'glass' && (
        <svg width="100%" height="100%" viewBox="0 0 52 36" fill="none" aria-hidden="true">
          <rect width="52" height="36" fill="#050811" />
          <circle cx="11" cy="8" r="13" fill="#2563EB" fillOpacity="0.45" />
          <circle cx="43" cy="29" r="12" fill="#0EA5E9" fillOpacity="0.42" />
          <circle cx="38" cy="7" r="9" fill="#D97757" fillOpacity="0.32" />
          <rect
            x="5.5"
            y="5.5"
            width="41"
            height="25"
            rx="7"
            fill="rgba(255,255,255,0.12)"
            stroke="rgba(255,255,255,0.42)"
            strokeWidth="0.9"
          />
          <line
            x1="10"
            y1="6.4"
            x2="42"
            y2="6.4"
            stroke="rgba(255,255,255,0.72)"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
          <rect x="10" y="11" width="19" height="3.6" rx="1.8" fill="rgba(255,255,255,0.48)" />
          <rect x="10" y="17.2" width="12" height="3.2" rx="1.6" fill="rgba(255,255,255,0.26)" />
          <circle cx="38.5" cy="23.5" r="2.7" fill="#7DD3FC" />
        </svg>
      )}
      {mode === 'system' && (
        <svg width="100%" height="100%" viewBox="0 0 52 36" fill="none" aria-hidden="true">
          <polygon points="0,0 52,0 0,36" fill="#FAF8F5" />
          <rect x="6" y="7" width="18" height="4" rx="2" fill="#D5D2C9" />
          <polygon points="52,0 52,36 0,36" fill="#141413" />
          <rect x="24" y="18" width="17" height="3.8" rx="1.9" fill="#323230" />
          <circle cx="41" cy="26.5" r="2.6" fill="#D97757" />
          <line
            x1="0"
            y1="36"
            x2="52"
            y2="0"
            stroke="rgba(130, 128, 122, 0.38)"
            strokeWidth="1"
          />
        </svg>
      )}
    </span>
    <span
      className="text-[11.5px] font-medium leading-none truncate max-w-full"
      style={{
        color: selected ? 'var(--glass-accent, #3B82F6)' : 'var(--text-secondary, #9E9A92)',
      }}
    >
      {label}
    </span>
  </button>
);

/**
 * Elastic Sliding Underline Glide (480ms, spring 320/29/1) using pure GPU translateX.
 */
function ElasticUnderlineTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  primaryText,
  secondaryText,
  borderCol,
}: {
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  primaryText: string;
  secondaryText: string;
  borderCol: string;
}) {
  const prefersReducedMotion = useReducedMotion();
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  );
  const count = Math.max(1, options.length);

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="relative grid border-b"
      style={{
        gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
        borderColor: borderCol,
      }}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className="py-2.5 px-2 text-center text-[13px] font-medium transition-colors active:scale-[0.97] truncate"
            style={{ color: active ? primaryText : secondaryText }}
          >
            {opt.label}
          </button>
        );
      })}
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 h-[2.5px] rounded-full"
        style={{
          width: `${100 / count}%`,
          backgroundColor: 'var(--glass-accent, #3B82F6)',
          willChange: 'transform',
        }}
        animate={{ x: `${activeIdx * 100}%` }}
        transition={prefersReducedMotion ? { duration: 0.04 } : ELASTIC_UNDERLINE_SPRING}
      />
    </div>
  );
}

const UI_FONT_LABELS: Record<ClaudeUiFontStyle, string> = {
  default: 'Padrão',
  editorial: 'Editorial',
  mono: 'Mono',
};

const RESPONSE_FONT_LABELS: Record<ClaudeResponseFontMode, string> = {
  interface: 'Seguir a interface',
  serif: 'Serifada',
  sans: 'Sans',
};

const VOICE_SPEEDS = ['0.9x', 'Normal', '1.15x', '1.25x'] as const;

const ClaudeSettingsSheetComponent: React.FC<ClaudeSettingsSheetProps> = ({
  open,
  initialScreen = 'root',
  userName,
  cloudSynced,
  cloudUserEmail,
  theme,
  isDarkMode,
  notificationsEnabled = false,
  googleCalendarConnected,
  alwaysAllowCalendarWrites,
  memories,
  onClose,
  onSelectTheme,
  onToggleDarkMode,
  onUpdateProfile,
  onAddMemory,
  onDeleteMemory,
  onRevokeAlwaysAllow,
  onOpenCalendarConnect,
  onOpenConnectors,
  onOpenFullProfile,
  onNavigateTab,
  onReturnToMetaRoutine,
  onChangeFullscreenChats,
  onChangeCustomInstructions,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [navState, setNavState] = useState<{
    screen: ClaudeSettingsSubScreen;
    dir: 1 | -1;
  }>({ screen: initialScreen, dir: 1 });
  const [versionInfoOpen, setVersionInfoOpen] = useState(false);

  const [prefs, setPrefs] = useState<ClaudeSettingsPreferencesSnapshot>(() =>
    readClaudeSettingsPreferences(),
  );
  const [notifReplies, setNotifReplies] = useState(() =>
    readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.notifReplies, false),
  );
  const [notifPermissions, setNotifPermissions] = useState(() =>
    readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.notifPermissions, true),
  );
  const [privacyLocation, setPrivacyLocation] = useState(() =>
    readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.privacyLocationMeta, true),
  );
  const [privacyVoice, setPrivacyVoice] = useState(() =>
    readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.privacyVoiceLocal, false),
  );
  const [wellbeingBreaks, setWellbeingBreaks] = useState(() =>
    readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.wellbeingFocusBreaks, true),
  );
  const [wellbeingReflection, setWellbeingReflection] = useState(() =>
    readBoolStorage(CLAUDE_SETTINGS_STORAGE_KEYS.wellbeingReflection, true),
  );

  const [expandedFontRow, setExpandedFontRow] = useState<'ui' | 'response' | null>(null);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] = useState<MemoryCategory>('rotina');
  const [memorySearch, setMemorySearch] = useState('');
  const [editNameValue, setEditNameValue] = useState(userName);

  useEffect(() => {
    if (open) {
      setNavState({ screen: initialScreen, dir: 1 });
      setVersionInfoOpen(false);
      setExpandedFontRow(null);
      setPrefs(readClaudeSettingsPreferences());
      setEditNameValue(userName);
    }
  }, [open, initialScreen, userName]);

  const navigateTo = (next: ClaudeSettingsSubScreen, dir: 1 | -1 = 1) => {
    if (prefs.hapticFeedback && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(8);
      } catch {
        // Ignore vibration failures
      }
    }
    setNavState({ screen: next, dir });
  };

  const handleBack = () => {
    if (navState.screen === 'memory') {
      navigateTo('assistant', -1);
      return;
    }
    if (navState.screen !== 'root') {
      navigateTo('root', -1);
      return;
    }
    onClose();
  };

  const activeColorChoice: ClaudeColorModeChoice = useMemo(() => {
    const rawTheme = theme as string | undefined;
    if (rawTheme === 'system') return 'system';
    if (rawTheme === 'glass') return 'glass';
    if (rawTheme === 'sage') return 'sage';
    if (rawTheme === 'terracotta') return 'terracotta';
    if (rawTheme === 'obsidian') return 'obsidian';
    if (rawTheme === 'claude') return 'claude';
    return isDarkMode ? 'claude' : 'sage';
  }, [theme, isDarkMode]);

  const handleSelectColorMode = (choice: ClaudeColorModeChoice) => {
    const targetTheme = choice as ThemeId;

    if (onSelectTheme) {
      onSelectTheme(targetTheme);
    } else if (onUpdateProfile) {
      onUpdateProfile({ theme: targetTheme });
    } else if (choice === 'glass') {
      if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-theme', 'glass');
      }
      if (!isDarkMode) {
        onToggleDarkMode();
      }
    } else {
      const resolved = resolveTheme(targetTheme, getSystemPrefersLight());
      applyResolvedThemeToDocument(resolved);
      if (targetTheme !== 'system') {
        rememberThemeVariantPreference(resolved);
      }
      const wantsDark = choice === 'claude' || choice === 'obsidian';
      const wantsLight = choice === 'sage' || choice === 'terracotta';
      if ((wantsDark && !isDarkMode) || (wantsLight && isDarkMode)) {
        onToggleDarkMode();
      }
    }
  };

  const handleSelectUiFont = (style: ClaudeUiFontStyle) => {
    setPrefs((prev) => ({ ...prev, uiFontStyle: style }));
    writeStorageAndNotify(CLAUDE_SETTINGS_STORAGE_KEYS.uiFontStyle, style);
    if (typeof document !== 'undefined') {
      if (style === 'default') {
        document.documentElement.removeAttribute('data-font-style');
      } else {
        document.documentElement.setAttribute('data-font-style', style);
      }
    }
    setExpandedFontRow(null);
  };

  const handleSelectResponseFont = (mode: ClaudeResponseFontMode) => {
    setPrefs((prev) => ({ ...prev, responseFont: mode }));
    writeStorageAndNotify(CLAUDE_SETTINGS_STORAGE_KEYS.responseFont, mode);
    if (onUpdateProfile) {
      onUpdateProfile({
        chatResponseFont: mode === 'serif' ? 'serif' : 'sans',
      });
    }
    setExpandedFontRow(null);
  };

  const handleSaveMemory = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMemoryText.trim();
    if (trimmed.length < 3) return;
    onAddMemory(trimmed, newMemoryCategory);
    setNewMemoryText('');
  };

  const filteredMemories = useMemo(() => {
    const q = memorySearch.trim().toLowerCase();
    if (!q) return memories;
    return memories.filter((m) => m.content.toLowerCase().includes(q));
  }, [memories, memorySearch]);

  const sheetBg = 'var(--claude-sheet-bg, var(--bg-app))';
  const cardBg = isDarkMode
    ? 'var(--glass-surface, var(--claude-settings-card, #1C1C1A))'
    : 'var(--glass-surface, var(--claude-settings-card, #FFFFFF))';
  const softBg = isDarkMode
    ? 'var(--glass-surface, #262624)'
    : 'var(--glass-surface, #ECE8E0)';
  const borderCol = isDarkMode
    ? 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.08)))'
    : 'var(--glass-rim-side, var(--claude-border, rgba(28, 25, 23, 0.08)))';
  const circleBtnBg = isDarkMode
    ? 'var(--glass-surface, #1E1E1C)'
    : 'var(--glass-surface, #E9E6DF)';
  const primaryText = isDarkMode ? 'var(--text-primary, #F2F0EA)' : 'var(--text-primary, #1C1917)';
  const secondaryText = isDarkMode
    ? 'var(--text-secondary, #9E9A92)'
    : 'var(--text-secondary, #6B655E)';

  const screenTitleMap: Record<ClaudeSettingsSubScreen, string> = {
    root: 'Configurações',
    account: 'Conta',
    cloud: 'Sincronização & Cloud',
    appearance: 'Aparência',
    assistant: 'Seu Orion',
    memory: 'Memória do Orion',
    features: 'Recursos',
    notifications: 'Notificações',
    privacy: 'Privacidade',
    wellbeing: 'Bem-estar',
    app: 'App',
    voice: 'Voz e ditado',
  };

  const slideVariants = {
    enter: (dir: 1 | -1) =>
      prefersReducedMotion
        ? { opacity: 0 }
        : { opacity: 0, x: dir > 0 ? '100%' : '-28%' },
    center: prefersReducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 },
    exit: (dir: 1 | -1) =>
      prefersReducedMotion
        ? { opacity: 0 }
        : { opacity: 0, x: dir > 0 ? '-24%' : '100%' },
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Configurações"
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 28 }}
          animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 }}
          transition={
            prefersReducedMotion ? { duration: 0.05 } : { duration: 0.66, ease: IOS_SHEET_EASE }
          }
          className="fixed inset-0 z-50 flex flex-col overflow-hidden meta-glass-surface"
          style={{
            backgroundColor: sheetBg,
            color: primaryText,
            willChange: 'transform, opacity',
          }}
        >
          {/* Top Navigation Bar (00:51-01:19) */}
          <header className="px-4 pt-[max(0.9rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3.5 min-w-0">
              <button
                type="button"
                onClick={handleBack}
                aria-label={navState.screen === 'root' ? 'Fechar configurações' : 'Voltar'}
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95"
                style={{ backgroundColor: circleBtnBg, color: primaryText }}
              >
                {navState.screen === 'root' ? (
                  <X size={19} strokeWidth={1.9} />
                ) : (
                  <ArrowLeft size={19} strokeWidth={1.9} />
                )}
              </button>
              <h1 className="text-[19px] font-semibold tracking-[-0.015em] truncate">
                {screenTitleMap[navState.screen]}
              </h1>
            </div>

            {navState.screen === 'root' && (
              <button
                type="button"
                onClick={() => setVersionInfoOpen((v) => !v)}
                aria-label="Informações da versão do app"
                aria-expanded={versionInfoOpen}
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95"
                style={{
                  backgroundColor: versionInfoOpen
                    ? 'var(--glass-accent-soft, rgba(59, 130, 246, 0.18))'
                    : circleBtnBg,
                  color: versionInfoOpen ? 'var(--glass-accent, #3B82F6)' : primaryText,
                }}
              >
                <Info size={19} strokeWidth={1.85} />
              </button>
            )}
          </header>

          {/* Animated Sub-Screen Stage (pure GPU transform + opacity, zero layout measurement) */}
          <div className="flex-1 relative overflow-hidden">
            <AnimatePresence mode="sync" initial={false} custom={navState.dir}>
              <motion.div
                key={navState.screen}
                custom={navState.dir}
                variants={slideVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={
                  prefersReducedMotion
                    ? { duration: 0.05 }
                    : { duration: 0.52, ease: IOS_SHEET_EASE }
                }
                className="absolute inset-0 overflow-y-auto no-scrollbar px-4 pb-[max(2rem,env(safe-area-inset-bottom))]"
                style={{ willChange: 'transform, opacity' }}
              >
                <div className="max-w-[640px] w-full mx-auto space-y-3.5">
                  {/* ================= ROOT SCREEN (00:51-00:52) ================= */}
                  {navState.screen === 'root' && (
                    <>
                      {versionInfoOpen && (
                        <div
                          className="rounded-[18px] p-4 border text-[13.5px] space-y-1"
                          style={{ backgroundColor: cardBg, borderColor: borderCol }}
                        >
                          <p className="font-semibold">
                            META · Web v{META_WEB_VERSION} (App v{META_APP_VERSION})
                          </p>
                          <p style={{ color: secondaryText }}>
                            Orion Engine v2 · Recibos factuais, Undo instantâneo e Google Calendar
                            com aprovação HITL.
                          </p>
                        </div>
                      )}

                      {/* Profile Card (00:51) */}
                      <button
                        type="button"
                        onClick={() => navigateTo('account', 1)}
                        className="w-full rounded-[18px] p-4 border flex items-center gap-3.5 text-left transition-colors active:opacity-85"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <span
                          className="w-11 h-11 rounded-full flex items-center justify-center text-[16px] font-semibold shrink-0"
                          style={{ backgroundColor: softBg, color: primaryText }}
                        >
                          {getUserInitial(userName)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[16px] font-semibold truncate leading-snug">
                            {userName || 'Gustavo'}
                          </p>
                          <p className="text-[13.5px] truncate" style={{ color: secondaryText }}>
                            {cloudUserEmail
                              ? `${cloudUserEmail} · META`
                              : cloudSynced
                                ? 'Nuvem sincronizada · META'
                                : 'Sincronização local · META'}
                          </p>
                        </div>
                      </button>

                      {/* Group 1: Conta, Sincronização & Cloud */}
                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <button
                          type="button"
                          onClick={() => navigateTo('account', 1)}
                          className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-normal transition-colors active:opacity-80"
                        >
                          <User size={19} strokeWidth={1.75} style={{ color: secondaryText }} />
                          <span>Conta</span>
                        </button>
                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />
                        <button
                          type="button"
                          onClick={() => navigateTo('cloud', 1)}
                          className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-normal transition-colors active:opacity-80"
                        >
                          <CreditCard
                            size={19}
                            strokeWidth={1.75}
                            style={{ color: secondaryText }}
                          />
                          <span>Sincronização & Cloud</span>
                        </button>
                      </div>

                      {/* Group 2: Aparência, Seu Orion, Recursos, Notificações, Privacidade, Bem-estar */}
                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        {(
                          [
                            { id: 'appearance', label: 'Aparência', icon: Contrast },
                            { id: 'assistant', label: 'Seu Orion', icon: Inbox },
                            { id: 'features', label: 'Recursos', icon: Layers },
                            { id: 'notifications', label: 'Notificações', icon: Bell },
                            { id: 'privacy', label: 'Privacidade', icon: Lock },
                            { id: 'wellbeing', label: 'Bem-estar', icon: Heart },
                          ] as const
                        ).map((row, idx) => {
                          const Icon = row.icon;
                          return (
                            <React.Fragment key={row.id}>
                              {idx > 0 && (
                                <div
                                  className="h-px w-full"
                                  style={{ backgroundColor: borderCol }}
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => navigateTo(row.id, 1)}
                                className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-normal transition-colors active:opacity-80"
                              >
                                <Icon
                                  size={19}
                                  strokeWidth={1.75}
                                  style={{ color: secondaryText }}
                                />
                                <span>{row.label}</span>
                              </button>
                            </React.Fragment>
                          );
                        })}
                      </div>

                      {/* Group 3: Conectores */}
                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenConnectors) {
                              onClose();
                              onOpenConnectors();
                            } else {
                              onClose();
                              onOpenCalendarConnect();
                            }
                          }}
                          className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-normal transition-colors active:opacity-80"
                        >
                          <span style={{ color: secondaryText }}>
                            <ClaudeConnectorsGlyph size={19} />
                          </span>
                          <span>Conectores</span>
                        </button>
                      </div>

                      {/* Group 4: App, Voz e ditado */}
                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <button
                          type="button"
                          onClick={() => navigateTo('app', 1)}
                          className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-normal transition-colors active:opacity-80"
                        >
                          <Smartphone
                            size={19}
                            strokeWidth={1.75}
                            style={{ color: secondaryText }}
                          />
                          <span>App</span>
                        </button>
                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />
                        <button
                          type="button"
                          onClick={() => navigateTo('voice', 1)}
                          className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-normal transition-colors active:opacity-80"
                        >
                          <AudioLines
                            size={19}
                            strokeWidth={1.75}
                            style={{ color: secondaryText }}
                          />
                          <span>Voz e ditado</span>
                        </button>
                      </div>

                      {/* Group 5: Perfil completo & Voltar à Rotina META */}
                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        {onOpenFullProfile && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenFullProfile();
                              }}
                              className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-normal transition-colors active:opacity-80"
                            >
                              <Settings2
                                size={19}
                                strokeWidth={1.75}
                                style={{ color: secondaryText }}
                              />
                              <span>Perfil completo</span>
                            </button>
                            <div className="h-px w-full" style={{ backgroundColor: borderCol }} />
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            if (onReturnToMetaRoutine) {
                              onReturnToMetaRoutine();
                            } else {
                              onNavigateTab?.('home');
                            }
                          }}
                          className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15.5px] font-medium transition-colors active:opacity-80"
                          style={{ color: '#E2695D' }}
                        >
                          <LogOut size={19} strokeWidth={1.85} />
                          <span>Voltar à Rotina META</span>
                        </button>
                      </div>
                    </>
                  )}

                  {/* ================= APARÊNCIA (5 Real Themes + Liquid Glass + Sistema) ================= */}
                  {navState.screen === 'appearance' && (
                    <div
                      className="rounded-[18px] border overflow-hidden meta-glass-surface"
                      style={{
                        backgroundColor: cardBg,
                        borderColor: borderCol,
                        boxShadow:
                          'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.10))',
                      }}
                    >
                      {/* Row 1: 5 Real META Themes + Sistema miniature preview cards */}
                      <div className="p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[15.5px] font-medium">Tema e modo de cor</span>
                          <span className="text-[12.5px]" style={{ color: secondaryText }}>
                            5 temas + Sistema
                          </span>
                        </div>
                        <div
                          role="group"
                          aria-label="Escolher tema e modo de cor"
                          className="grid grid-cols-3 gap-2.5"
                        >
                          <ColorModePreviewCard
                            mode="sage"
                            label="Sage"
                            selected={activeColorChoice === 'sage'}
                            onSelect={() => handleSelectColorMode('sage')}
                          />
                          <ColorModePreviewCard
                            mode="terracotta"
                            label="Terracotta"
                            selected={activeColorChoice === 'terracotta'}
                            onSelect={() => handleSelectColorMode('terracotta')}
                          />
                          <ColorModePreviewCard
                            mode="obsidian"
                            label="Obsidian"
                            selected={activeColorChoice === 'obsidian'}
                            onSelect={() => handleSelectColorMode('obsidian')}
                          />
                          <ColorModePreviewCard
                            mode="claude"
                            label="Orion Dark"
                            selected={activeColorChoice === 'claude'}
                            onSelect={() => handleSelectColorMode('claude')}
                          />
                          <ColorModePreviewCard
                            mode="glass"
                            label="Glass"
                            selected={activeColorChoice === 'glass'}
                            onSelect={() => handleSelectColorMode('glass')}
                          />
                          <ColorModePreviewCard
                            mode="system"
                            label="Sistema"
                            selected={activeColorChoice === 'system'}
                            onSelect={() => handleSelectColorMode('system')}
                          />
                        </div>
                      </div>

                      <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                      {/* Row 2: Estilo de fonte with Elastic Sliding Underline Glide */}
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFontRow((prev) => (prev === 'ui' ? null : 'ui'))
                          }
                          className="w-full p-4 flex items-center justify-between gap-3 text-left transition-colors active:opacity-85"
                        >
                          <div className="space-y-0.5">
                            <p className="text-[15.5px] font-medium">Estilo de fonte</p>
                            <p className="text-[13.5px]" style={{ color: secondaryText }}>
                              {UI_FONT_LABELS[prefs.uiFontStyle]}
                            </p>
                          </div>
                          <ChevronRight
                            size={17}
                            className="transition-transform"
                            style={{
                              color: secondaryText,
                              transform:
                                expandedFontRow === 'ui' ? 'rotate(90deg)' : 'rotate(0deg)',
                            }}
                          />
                        </button>

                        {expandedFontRow === 'ui' && (
                          <div className="px-4 pb-3.5">
                            <ElasticUnderlineTabs
                              ariaLabel="Estilo de fonte da interface"
                              value={prefs.uiFontStyle}
                              onChange={handleSelectUiFont}
                              primaryText={primaryText}
                              secondaryText={secondaryText}
                              borderCol={borderCol}
                              options={[
                                { id: 'default', label: 'Padrão' },
                                { id: 'editorial', label: 'Editorial' },
                                { id: 'mono', label: 'Mono' },
                              ]}
                            />
                          </div>
                        )}
                      </div>

                      <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                      {/* Row 3: Fonte das respostas with Elastic Sliding Underline Glide */}
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFontRow((prev) =>
                              prev === 'response' ? null : 'response',
                            )
                          }
                          className="w-full p-4 flex items-center justify-between gap-3 text-left transition-colors active:opacity-85"
                        >
                          <div className="space-y-0.5">
                            <p className="text-[15.5px] font-medium">Fonte das respostas</p>
                            <p className="text-[13.5px]" style={{ color: secondaryText }}>
                              {RESPONSE_FONT_LABELS[prefs.responseFont]}
                            </p>
                          </div>
                          <ChevronRight
                            size={17}
                            className="transition-transform"
                            style={{
                              color: secondaryText,
                              transform:
                                expandedFontRow === 'response' ? 'rotate(90deg)' : 'rotate(0deg)',
                            }}
                          />
                        </button>

                        {expandedFontRow === 'response' && (
                          <div className="px-4 pb-3.5">
                            <ElasticUnderlineTabs
                              ariaLabel="Fonte das respostas do Orion"
                              value={prefs.responseFont}
                              onChange={handleSelectResponseFont}
                              primaryText={primaryText}
                              secondaryText={secondaryText}
                              borderCol={borderCol}
                              options={[
                                { id: 'interface', label: 'Interface' },
                                { id: 'serif', label: 'Serifada' },
                                { id: 'sans', label: 'Sans' },
                              ]}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ================= SEU ORION (01:02) ================= */}
                  {navState.screen === 'assistant' && (
                    <div className="space-y-5">
                      <section className="space-y-2">
                        <h2
                          className="px-1 text-[13.5px] font-medium"
                          style={{ color: secondaryText }}
                        >
                          Instruções
                        </h2>
                        <div
                          className="rounded-[18px] p-3.5 border"
                          style={{ backgroundColor: cardBg, borderColor: borderCol }}
                        >
                          <textarea
                            rows={3}
                            value={prefs.customInstructions}
                            onChange={(e) => {
                              const val = e.target.value;
                              setPrefs((prev) => ({ ...prev, customInstructions: val }));
                              writeStorageAndNotify(
                                CLAUDE_SETTINGS_STORAGE_KEYS.customInstructions,
                                val,
                              );
                              onChangeCustomInstructions?.(val);
                            }}
                            placeholder="Como você quer que o assistente responda"
                            aria-label="Instruções personalizadas para o assistente"
                            className="w-full bg-transparent text-[14.5px] leading-relaxed outline-none resize-none"
                            style={{ color: primaryText }}
                          />
                        </div>
                        <p className="px-1 text-[13px]" style={{ color: secondaryText }}>
                          Suas preferências serão aplicadas a todas as conversas.
                        </p>
                      </section>

                      <section className="space-y-2">
                        <h2
                          className="px-1 text-[13.5px] font-medium"
                          style={{ color: secondaryText }}
                        >
                          Memória
                        </h2>
                        <div
                          className="rounded-[18px] border overflow-hidden"
                          style={{ backgroundColor: cardBg, borderColor: borderCol }}
                        >
                          <div className="p-4 flex items-start justify-between gap-3">
                            <div className="space-y-1 pr-2">
                              <p className="text-[15.5px] font-medium">
                                Gerar memória a partir das conversas
                              </p>
                              <p
                                className="text-[13px] leading-snug"
                                style={{ color: secondaryText }}
                              >
                                Permita que o Orion gere memória a partir das suas conversas.
                              </p>
                            </div>
                            <ClaudeToggle
                              checked={prefs.autoMemory}
                              onChange={(next) => {
                                setPrefs((prev) => ({ ...prev, autoMemory: next }));
                                writeStorageAndNotify(
                                  CLAUDE_SETTINGS_STORAGE_KEYS.autoMemory,
                                  String(next),
                                );
                              }}
                              ariaLabel="Gerar memória a partir das conversas"
                            />
                          </div>

                          <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                          <div className="p-4 flex items-start justify-between gap-3">
                            <div className="space-y-1 pr-2">
                              <p className="text-[15.5px] font-medium">
                                Incluir tópicos sensíveis na memória
                              </p>
                              <p
                                className="text-[13px] leading-snug"
                                style={{ color: secondaryText }}
                              >
                                Permita salvar na memória detalhes sobre restrições pessoais ou
                                cuidados de rotina.
                              </p>
                            </div>
                            <ClaudeToggle
                              checked={prefs.sensitiveMemory}
                              onChange={(next) => {
                                setPrefs((prev) => ({ ...prev, sensitiveMemory: next }));
                                writeStorageAndNotify(
                                  CLAUDE_SETTINGS_STORAGE_KEYS.sensitiveMemory,
                                  String(next),
                                );
                              }}
                              ariaLabel="Incluir tópicos sensíveis na memória"
                            />
                          </div>

                          <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                          <button
                            type="button"
                            onClick={() => navigateTo('memory', 1)}
                            className="w-full p-4 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <p className="text-[15.5px] font-medium">Memória do Orion</p>
                              <p className="text-[13px]" style={{ color: secondaryText }}>
                                Veja, adicione ou exclua o que está na memória ({memories.length})
                              </p>
                            </div>
                            <ChevronRight
                              size={18}
                              className="shrink-0"
                              style={{ color: secondaryText }}
                            />
                          </button>
                        </div>
                      </section>
                    </div>
                  )}

                  {/* ================= MEMÓRIA SUB-SCREEN ================= */}
                  {navState.screen === 'memory' && (
                    <div className="space-y-3.5">
                      <form
                        onSubmit={handleSaveMemory}
                        className="rounded-[18px] p-4 border space-y-3"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <input
                          type="text"
                          value={newMemoryText}
                          onChange={(e) => setNewMemoryText(e.target.value)}
                          maxLength={240}
                          placeholder="Adicionar nova memória (ex.: Dormir às 23:00)"
                          aria-label="Adicionar nova memória"
                          className="w-full min-h-[42px] rounded-[12px] px-3.5 text-[14px] border outline-none"
                          style={{
                            backgroundColor: sheetBg,
                            borderColor: borderCol,
                            color: primaryText,
                          }}
                        />
                        <div className="flex items-center justify-between gap-2">
                          <select
                            value={newMemoryCategory}
                            onChange={(e) =>
                              setNewMemoryCategory(e.target.value as MemoryCategory)
                            }
                            aria-label="Categoria da memória"
                            className="min-h-[36px] rounded-full px-3 text-[13px] font-medium border outline-none"
                            style={{
                              backgroundColor: softBg,
                              borderColor: borderCol,
                              color: primaryText,
                            }}
                          >
                            {CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {MEMORY_CATEGORY_LABELS[cat]}
                              </option>
                            ))}
                          </select>

                          <button
                            type="submit"
                            disabled={newMemoryText.trim().length < 3}
                            className="min-h-[36px] px-4 rounded-full text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-40 transition-opacity"
                            style={{
                              backgroundColor: 'var(--glass-accent, #3B82F6)',
                              color: 'var(--glass-accent-fg, #FFFFFF)',
                            }}
                          >
                            <Plus size={15} />
                            <span>Salvar</span>
                          </button>
                        </div>
                      </form>

                      {memories.length > 3 && (
                        <input
                          type="search"
                          value={memorySearch}
                          onChange={(e) => setMemorySearch(e.target.value)}
                          placeholder="Filtrar memórias..."
                          aria-label="Filtrar memórias"
                          className="w-full min-h-[42px] rounded-[14px] px-3.5 text-[14px] border outline-none"
                          style={{
                            backgroundColor: cardBg,
                            borderColor: borderCol,
                            color: primaryText,
                          }}
                        />
                      )}

                      {filteredMemories.length === 0 ? (
                        <div
                          className="rounded-[18px] p-5 border text-center text-[13.5px]"
                          style={{
                            backgroundColor: cardBg,
                            borderColor: borderCol,
                            color: secondaryText,
                          }}
                        >
                          {memorySearch.trim()
                            ? 'Nenhuma memória encontrada para esta busca.'
                            : 'Nenhuma memória salva ainda. Adicione acima ou converse normalmente.'}
                        </div>
                      ) : (
                        <div
                          className="rounded-[18px] border overflow-hidden"
                          style={{ backgroundColor: cardBg, borderColor: borderCol }}
                        >
                          {filteredMemories.map((mem, idx) => (
                            <React.Fragment key={mem.id}>
                              {idx > 0 && (
                                <div
                                  className="h-px w-full"
                                  style={{ backgroundColor: borderCol }}
                                />
                              )}
                              <div className="p-4 flex items-start justify-between gap-3">
                                <div className="space-y-1 min-w-0 flex-1">
                                  <p
                                    className="text-[12.5px] font-medium"
                                    style={{ color: '#D97757' }}
                                  >
                                    {MEMORY_CATEGORY_LABELS[mem.category] || 'Rotina'}
                                  </p>
                                  <p className="text-[14px] leading-snug break-words">
                                    {mem.content}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onDeleteMemory(mem.id)}
                                  aria-label={`Excluir memória "${mem.content}"`}
                                  className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 opacity-75 hover:opacity-100 transition-opacity"
                                  style={{ color: secondaryText }}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* ================= CONTA ================= */}
                  {navState.screen === 'account' && (
                    <div
                      className="rounded-[18px] border overflow-hidden"
                      style={{ backgroundColor: cardBg, borderColor: borderCol }}
                    >
                      <div className="p-4 space-y-2">
                        <label
                          htmlFor="orion-settings-name-input"
                          className="block text-[13px] font-medium"
                          style={{ color: secondaryText }}
                        >
                          Nome
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="orion-settings-name-input"
                            type="text"
                            value={editNameValue}
                            onChange={(e) => setEditNameValue(e.target.value)}
                            disabled={!onUpdateProfile}
                            className="flex-1 min-h-[40px] rounded-[11px] px-3 text-[15px] border outline-none"
                            style={{
                              backgroundColor: sheetBg,
                              borderColor: borderCol,
                              color: primaryText,
                            }}
                          />
                          {onUpdateProfile && editNameValue.trim() !== userName && (
                            <button
                              type="button"
                              onClick={() => {
                                const trimmed = editNameValue.trim();
                                if (trimmed) onUpdateProfile({ name: trimmed });
                              }}
                              className="min-h-[40px] px-3.5 rounded-[11px] text-[13.5px] font-semibold"
                              style={{
                                backgroundColor: 'var(--glass-accent, #3B82F6)',
                                color: 'var(--glass-accent-fg, #FFFFFF)',
                              }}
                            >
                              Salvar
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                      <div className="p-4 flex items-center justify-between gap-3">
                        <span className="text-[15px]">Conta Google vinculada</span>
                        <span className="text-[13.5px] truncate" style={{ color: secondaryText }}>
                          {cloudUserEmail || 'Não vinculada'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* ================= SINCRONIZAÇÃO & CLOUD (00:57) ================= */}
                  {navState.screen === 'cloud' && (
                    <div className="space-y-3.5">
                      <div
                        className="rounded-[18px] p-4 border flex items-center justify-between"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <span className="text-[15.5px] font-medium">Motor do assistente</span>
                        <span className="text-[14px]" style={{ color: secondaryText }}>
                          Orion v2 · META
                        </span>
                      </div>

                      <div
                        className="rounded-[18px] p-4 border space-y-3"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <div className="flex items-center gap-2.5">
                          <Cloud size={18} style={{ color: 'var(--glass-accent, #3B82F6)' }} />
                          <p className="text-[15.5px] font-semibold">
                            {cloudSynced
                              ? 'Sincronização em nuvem ativa'
                              : 'Armazenamento local ativo'}
                          </p>
                        </div>
                        <p className="text-[13.5px] leading-snug" style={{ color: secondaryText }}>
                          {cloudSynced
                            ? `Conversas, rotina e memórias sincronizadas com ${cloudUserEmail || 'sua conta Google'}.`
                            : 'Conecte sua conta Google para sincronizar conversas, memórias e agenda entre dispositivos.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            onOpenCalendarConnect();
                          }}
                          className="min-h-[38px] px-4 rounded-full text-[13.5px] font-semibold transition-transform active:scale-95"
                          style={{
                            backgroundColor: isDarkMode ? '#F2F0EA' : '#1C1917',
                            color: isDarkMode ? '#141413' : '#FAF8F5',
                          }}
                        >
                          {googleCalendarConnected
                            ? 'Gerenciar Google & Cloud'
                            : 'Conectar conta Google'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ================= RECURSOS ================= */}
                  {navState.screen === 'features' && (
                    <div
                      className="rounded-[18px] border overflow-hidden"
                      style={{ backgroundColor: cardBg, borderColor: borderCol }}
                    >
                      {(
                        [
                          {
                            title: 'Recibos factuais (ExecutionReceipts)',
                            desc: 'Confirmação auditável de cada alteração aplicada na sua rotina.',
                          },
                          {
                            title: 'Desfazer instantâneo (Undo)',
                            desc: 'Restauração imediata de snapshots em operações em lote.',
                          },
                          {
                            title: 'Google Calendar com aprovação HITL',
                            desc: 'Toda criação, edição ou exclusão na agenda exige sua confirmação.',
                          },
                          {
                            title: 'Servidor MCP & Conectores',
                            desc: 'Integração segura com Gmail, WhatsApp e agentes externos.',
                          },
                        ] as const
                      ).map((feat, idx) => (
                        <React.Fragment key={feat.title}>
                          {idx > 0 && (
                            <div className="h-px w-full" style={{ backgroundColor: borderCol }} />
                          )}
                          <div className="p-4 flex items-start justify-between gap-3">
                            <div className="space-y-0.5">
                              <p className="text-[15px] font-medium">{feat.title}</p>
                              <p
                                className="text-[13px] leading-snug"
                                style={{ color: secondaryText }}
                              >
                                {feat.desc}
                              </p>
                            </div>
                            <Check
                              size={17}
                              className="shrink-0 mt-1"
                              style={{ color: 'var(--glass-accent, #3B82F6)' }}
                            />
                          </div>
                        </React.Fragment>
                      ))}
                    </div>
                  )}

                  {/* ================= NOTIFICAÇÕES (01:04-01:05) ================= */}
                  {navState.screen === 'notifications' && (
                    <div className="space-y-3.5">
                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <div className="p-4 space-y-1">
                          <p className="text-[15.5px] font-medium">
                            {notificationsEnabled
                              ? 'As notificações estão ativadas neste dispositivo'
                              : 'As notificações estão desativadas neste dispositivo'}
                          </p>
                          <p className="text-[13px] leading-snug" style={{ color: secondaryText }}>
                            {notificationsEnabled
                              ? 'Você receberá alertas de missões, foco e solicitações de permissão.'
                              : 'Você não vai receber essas notificações até permitir o envio.'}
                          </p>
                        </div>
                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />
                        <button
                          type="button"
                          onClick={async () => {
                            if (
                              !notificationsEnabled &&
                              typeof Notification !== 'undefined' &&
                              Notification.permission === 'default'
                            ) {
                              try {
                                await Notification.requestPermission();
                              } catch {
                                // Ignore permission prompt errors
                              }
                            }
                            onUpdateProfile?.({ notificationsEnabled: !notificationsEnabled });
                          }}
                          className="w-full px-4 py-3.5 text-left text-[15px] font-medium transition-opacity active:opacity-80"
                          style={{ color: 'var(--glass-accent, #3B82F6)' }}
                        >
                          {notificationsEnabled
                            ? 'Desativar notificações gerais'
                            : 'Permitir notificações'}
                        </button>
                      </div>

                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <div className="p-4 flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3.5">
                            <MessageSquareReply
                              size={19}
                              className="mt-0.5 shrink-0"
                              style={{ color: secondaryText }}
                            />
                            <div className="space-y-0.5">
                              <p className="text-[15.5px] font-medium">Respostas</p>
                              <p
                                className="text-[13px] leading-snug"
                                style={{ color: secondaryText }}
                              >
                                Receba uma notificação quando o assistente terminar uma resposta.
                              </p>
                            </div>
                          </div>
                          <ClaudeToggle
                            checked={notifReplies}
                            onChange={(next) => {
                              setNotifReplies(next);
                              writeStorageAndNotify(
                                CLAUDE_SETTINGS_STORAGE_KEYS.notifReplies,
                                String(next),
                              );
                            }}
                            ariaLabel="Notificar respostas"
                          />
                        </div>

                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                        <div className="p-4 flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3.5">
                            <HelpCircle
                              size={19}
                              className="mt-0.5 shrink-0"
                              style={{ color: secondaryText }}
                            />
                            <div className="space-y-0.5">
                              <p className="text-[15.5px] font-medium">
                                Perguntas e solicitações de permissão
                              </p>
                              <p
                                className="text-[13px] leading-snug"
                                style={{ color: secondaryText }}
                              >
                                Receba uma notificação quando sua aprovação HITL for necessária em
                                uma conversa.
                              </p>
                            </div>
                          </div>
                          <ClaudeToggle
                            checked={notifPermissions}
                            onChange={(next) => {
                              setNotifPermissions(next);
                              writeStorageAndNotify(
                                CLAUDE_SETTINGS_STORAGE_KEYS.notifPermissions,
                                String(next),
                              );
                            }}
                            ariaLabel="Perguntas e solicitações de permissão"
                          />
                        </div>

                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                        <div className="p-4 flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3.5">
                            <Sparkles
                              size={19}
                              className="mt-0.5 shrink-0"
                              style={{ color: secondaryText }}
                            />
                            <div className="space-y-0.5">
                              <p className="text-[15.5px] font-medium">
                                Lembretes de rotina e foco
                              </p>
                              <p
                                className="text-[13px] leading-snug"
                                style={{ color: secondaryText }}
                              >
                                Receba avisos de missões do dia, fim do Modo Foco e revisão de
                                domingo.
                              </p>
                            </div>
                          </div>
                          <ClaudeToggle
                            checked={notificationsEnabled}
                            onChange={(next) => onUpdateProfile?.({ notificationsEnabled: next })}
                            ariaLabel="Lembretes de rotina e foco"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ================= PRIVACIDADE (01:07) ================= */}
                  {navState.screen === 'privacy' && (
                    <div className="space-y-3.5">
                      <div
                        className="rounded-[18px] p-4 border space-y-1.5"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <p className="text-[15.5px] font-semibold">Privacidade do Orion</p>
                        <p className="text-[13.5px] leading-snug" style={{ color: secondaryText }}>
                          Manter seus dados seguros é prioridade. Suas missões, conversas e
                          memórias permanecem sob seu controle local e na sua conta privada, com
                          confirmação explícita HITL para ações sensíveis.
                        </p>
                      </div>

                      <div
                        className="rounded-[18px] border overflow-hidden"
                        style={{ backgroundColor: cardBg, borderColor: borderCol }}
                      >
                        <div className="p-4 flex items-start justify-between gap-3">
                          <div className="space-y-0.5 pr-2">
                            <p className="text-[15.5px] font-medium">Metadados de localização</p>
                            <p
                              className="text-[13px] leading-snug"
                              style={{ color: secondaryText }}
                            >
                              Usa seu fuso horário e região local para contextualizar horários da
                              agenda.
                            </p>
                          </div>
                          <ClaudeToggle
                            checked={privacyLocation}
                            onChange={(next) => {
                              setPrivacyLocation(next);
                              writeStorageAndNotify(
                                CLAUDE_SETTINGS_STORAGE_KEYS.privacyLocationMeta,
                                String(next),
                              );
                            }}
                            ariaLabel="Metadados de localização"
                          />
                        </div>

                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                        {/* Calendar alwaysAllowCalendarWrites revoke */}
                        <div className="p-4 flex items-start justify-between gap-3">
                          <div className="space-y-0.5 pr-2">
                            <p className="text-[15.5px] font-medium flex items-center gap-2">
                              <ShieldCheck size={17} style={{ color: '#D97757' }} />
                              <span>Permissão sempre ativa (Calendar)</span>
                            </p>
                            <p
                              className="text-[13px] leading-snug"
                              style={{ color: secondaryText }}
                            >
                              {alwaysAllowCalendarWrites
                                ? 'Criações e edições no Google Calendar estão autorizadas sem pop-up.'
                                : 'Toda alteração no Google Calendar solicita sua aprovação HITL.'}
                            </p>
                          </div>
                          {alwaysAllowCalendarWrites ? (
                            <button
                              type="button"
                              onClick={onRevokeAlwaysAllow}
                              className="min-h-[34px] px-3 rounded-full text-[13px] font-semibold shrink-0 transition-opacity active:opacity-80"
                              style={{
                                backgroundColor: 'rgba(226, 105, 93, 0.16)',
                                color: '#E2695D',
                              }}
                            >
                              Revogar
                            </button>
                          ) : (
                            <span
                              className="text-[13px] font-medium shrink-0 pt-1"
                              style={{ color: 'var(--glass-accent, #3B82F6)' }}
                            >
                              Protegido
                            </span>
                          )}
                        </div>

                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                        <div className="p-4 flex items-start justify-between gap-3">
                          <div className="space-y-0.5 pr-2">
                            <p className="text-[15.5px] font-medium">
                              Processamento local de ditado por voz
                            </p>
                            <p
                              className="text-[13px] leading-snug"
                              style={{ color: secondaryText }}
                            >
                              Transcreve sua fala localmente via navegador apenas quando você ativa
                              o microfone.
                            </p>
                          </div>
                          <ClaudeToggle
                            checked={privacyVoice}
                            onChange={(next) => {
                              setPrivacyVoice(next);
                              writeStorageAndNotify(
                                CLAUDE_SETTINGS_STORAGE_KEYS.privacyVoiceLocal,
                                String(next),
                              );
                            }}
                            ariaLabel="Processamento local de ditado por voz"
                          />
                        </div>

                        <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                        <div className="p-4 flex items-center justify-between gap-3">
                          <span className="text-[15.5px] font-medium">
                            Compartilhamento por conversa
                          </span>
                          <span
                            className="flex items-center gap-1 text-[13.5px]"
                            style={{ color: secondaryText }}
                          >
                            <span>Perguntar sempre</span>
                            <ChevronsUpDown size={14} />
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ================= BEM-ESTAR (01:10) ================= */}
                  {navState.screen === 'wellbeing' && (
                    <div
                      className="rounded-[18px] border overflow-hidden"
                      style={{ backgroundColor: cardBg, borderColor: borderCol }}
                    >
                      <div className="p-4 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3.5">
                          <Clock
                            size={19}
                            className="mt-0.5 shrink-0"
                            style={{ color: secondaryText }}
                          />
                          <div className="space-y-0.5">
                            <p className="text-[15.5px] font-medium">Tempo e foco</p>
                            <p
                              className="text-[13px] leading-snug"
                              style={{ color: secondaryText }}
                            >
                              Sugerir pausas conscientes de descanso após blocos intensos de foco.
                            </p>
                          </div>
                        </div>
                        <ClaudeToggle
                          checked={wellbeingBreaks}
                          onChange={(next) => {
                            setWellbeingBreaks(next);
                            writeStorageAndNotify(
                              CLAUDE_SETTINGS_STORAGE_KEYS.wellbeingFocusBreaks,
                              String(next),
                            );
                          }}
                          ariaLabel="Tempo e foco"
                        />
                      </div>

                      <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                      <div className="p-4 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3.5">
                          <Sparkles
                            size={19}
                            className="mt-0.5 shrink-0"
                            style={{ color: secondaryText }}
                          />
                          <div className="space-y-0.5">
                            <p className="text-[15.5px] font-medium">Reflexão</p>
                            <p
                              className="text-[13px] leading-snug"
                              style={{ color: secondaryText }}
                            >
                              Incentivar revisão equilibrada do dia sem sobrecarga de metas.
                            </p>
                          </div>
                        </div>
                        <ClaudeToggle
                          checked={wellbeingReflection}
                          onChange={(next) => {
                            setWellbeingReflection(next);
                            writeStorageAndNotify(
                              CLAUDE_SETTINGS_STORAGE_KEYS.wellbeingReflection,
                              String(next),
                            );
                          }}
                          ariaLabel="Reflexão"
                        />
                      </div>
                    </div>
                  )}

                  {/* ================= APP (01:12-01:13) ================= */}
                  {navState.screen === 'app' && (
                    <div
                      className="rounded-[18px] border overflow-hidden"
                      style={{ backgroundColor: cardBg, borderColor: borderCol }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const nextTab = prefs.defaultTab === 'chat' ? 'home' : 'chat';
                          setPrefs((prev) => ({ ...prev, defaultTab: nextTab }));
                          writeStorageAndNotify(CLAUDE_SETTINGS_STORAGE_KEYS.defaultTab, nextTab);
                        }}
                        className="w-full p-4 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                      >
                        <div className="space-y-0.5">
                          <p className="text-[15.5px] font-medium">Aba padrão</p>
                          <p className="text-[13.5px]" style={{ color: secondaryText }}>
                            {prefs.defaultTab === 'chat' ? 'Chat' : 'Hoje (META)'}
                          </p>
                        </div>
                        <ChevronsUpDown size={16} style={{ color: secondaryText }} />
                      </button>

                      <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                      <div className="p-4 flex items-center justify-between gap-3">
                        <span className="text-[15.5px] font-medium">Feedback tátil</span>
                        <ClaudeToggle
                          checked={prefs.hapticFeedback}
                          onChange={(next) => {
                            setPrefs((prev) => ({ ...prev, hapticFeedback: next }));
                            writeStorageAndNotify(
                              CLAUDE_SETTINGS_STORAGE_KEYS.hapticFeedback,
                              String(next),
                            );
                            if (
                              next &&
                              typeof navigator !== 'undefined' &&
                              'vibrate' in navigator
                            ) {
                              try {
                                navigator.vibrate(12);
                              } catch {
                                // Ignore vibration errors
                              }
                            }
                          }}
                          ariaLabel="Feedback tátil"
                        />
                      </div>

                      <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                      <div className="p-4 flex items-start justify-between gap-3">
                        <div className="space-y-1 pr-2">
                          <p className="text-[15.5px] font-medium">
                            Sempre em tela cheia em conversas e sessões
                          </p>
                          <p className="text-[13px] leading-snug" style={{ color: secondaryText }}>
                            Oculta a barra de abas nas conversas e sessões. O menu lateral continua
                            abrindo todas as seções.
                          </p>
                        </div>
                        <ClaudeToggle
                          checked={prefs.fullscreenChats}
                          onChange={(next) => {
                            setPrefs((prev) => ({ ...prev, fullscreenChats: next }));
                            writeStorageAndNotify(
                              CLAUDE_SETTINGS_STORAGE_KEYS.fullscreenChats,
                              String(next),
                            );
                            onChangeFullscreenChats?.(next);
                          }}
                          ariaLabel="Sempre em tela cheia em conversas e sessões"
                        />
                      </div>

                      <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                      <div className="p-4 flex items-start justify-between gap-3">
                        <div className="space-y-1 pr-2">
                          <p className="text-[15.5px] font-medium">Bloqueio do app</p>
                          <p className="text-[13px] leading-snug" style={{ color: secondaryText }}>
                            Proteja seu conteúdo exigindo confirmação ao abrir o assistente.
                          </p>
                        </div>
                        <ClaudeToggle
                          checked={prefs.appLock}
                          onChange={(next) => {
                            setPrefs((prev) => ({ ...prev, appLock: next }));
                            writeStorageAndNotify(
                              CLAUDE_SETTINGS_STORAGE_KEYS.appLock,
                              String(next),
                            );
                          }}
                          ariaLabel="Bloqueio do app"
                        />
                      </div>
                    </div>
                  )}

                  {/* ================= VOZ E DITADO (01:14-01:16) ================= */}
                  {navState.screen === 'voice' && (
                    <div className="space-y-4">
                      <section className="space-y-3">
                        <h2
                          className="px-1 text-[13.5px] font-medium"
                          style={{ color: secondaryText }}
                        >
                          Modo de voz
                        </h2>

                        {/* Square Voice Cards Carousel (Clara & Suave, 01:14-01:16) */}
                        <div className="py-2 flex flex-col items-center gap-3">
                          <div
                            role="radiogroup"
                            aria-label="Escolher timbre de voz"
                            className="flex items-center justify-center gap-3.5"
                          >
                            {(['Clara', 'Suave'] as const).map((voice) => {
                              const selected = prefs.voicePreset === voice;
                              return (
                                <button
                                  key={voice}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  onClick={() => {
                                    setPrefs((prev) => ({ ...prev, voicePreset: voice }));
                                    writeStorageAndNotify(
                                      CLAUDE_SETTINGS_STORAGE_KEYS.voicePreset,
                                      voice,
                                    );
                                  }}
                                  className="w-[132px] h-[132px] rounded-[24px] border flex items-center justify-center text-[16px] font-semibold transition-transform active:scale-95"
                                  style={{
                                    backgroundColor: cardBg,
                                    borderColor: selected ? 'var(--glass-accent, #3B82F6)' : borderCol,
                                    color: primaryText,
                                    transform: selected
                                      ? 'scale(1) translateZ(0)'
                                      : 'scale(0.82) translateZ(0)',
                                    willChange: 'transform',
                                  }}
                                >
                                  {voice}
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex items-center gap-1.5" aria-hidden="true">
                            {(['Clara', 'Suave'] as const).map((voice) => (
                              <span
                                key={voice}
                                className="w-1.5 h-1.5 rounded-full transition-opacity"
                                style={{
                                  backgroundColor: primaryText,
                                  opacity: prefs.voicePreset === voice ? 0.9 : 0.25,
                                }}
                              />
                            ))}
                          </div>
                        </div>

                        <div
                          className="rounded-[18px] border overflow-hidden"
                          style={{ backgroundColor: cardBg, borderColor: borderCol }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const nextLang =
                                prefs.voiceLanguage === 'Português (Brasil)'
                                  ? 'English (US)'
                                  : 'Português (Brasil)';
                              setPrefs((prev) => ({ ...prev, voiceLanguage: nextLang }));
                              writeStorageAndNotify(
                                CLAUDE_SETTINGS_STORAGE_KEYS.voiceLanguage,
                                nextLang,
                              );
                            }}
                            className="w-full p-4 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                          >
                            <span className="flex items-center gap-2 text-[15.5px] font-medium">
                              <span>Idioma</span>
                              <span className="text-[12px] font-normal" style={{ color: secondaryText }}>
                                Beta
                              </span>
                            </span>
                            <span
                              className="flex items-center gap-1 text-[14px]"
                              style={{ color: secondaryText }}
                            >
                              <span>{prefs.voiceLanguage}</span>
                              <ChevronRight size={16} />
                            </span>
                          </button>

                          <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                          <button
                            type="button"
                            onClick={() => {
                              const idx = VOICE_SPEEDS.indexOf(
                                prefs.voiceSpeed as (typeof VOICE_SPEEDS)[number],
                              );
                              const nextSpeed = VOICE_SPEEDS[(idx + 1) % VOICE_SPEEDS.length];
                              setPrefs((prev) => ({ ...prev, voiceSpeed: nextSpeed }));
                              writeStorageAndNotify(
                                CLAUDE_SETTINGS_STORAGE_KEYS.voiceSpeed,
                                nextSpeed,
                              );
                            }}
                            className="w-full p-4 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                          >
                            <span className="text-[15.5px] font-medium">Velocidade</span>
                            <span
                              className="flex items-center gap-1 text-[14px]"
                              style={{ color: secondaryText }}
                            >
                              <span>{prefs.voiceSpeed}</span>
                              <ChevronsUpDown size={15} />
                            </span>
                          </button>
                        </div>
                      </section>

                      <section className="space-y-2">
                        <h2
                          className="px-1 text-[13.5px] font-medium"
                          style={{ color: secondaryText }}
                        >
                          Ditado
                        </h2>

                        <div
                          className="rounded-[18px] border overflow-hidden"
                          style={{ backgroundColor: cardBg, borderColor: borderCol }}
                        >
                          <div className="p-4 flex items-center justify-between gap-3">
                            <span className="text-[15.5px] font-medium">Idioma</span>
                            <span
                              className="flex items-center gap-1 text-[14px]"
                              style={{ color: secondaryText }}
                            >
                              <span>Automático</span>
                              <ChevronRight size={16} />
                            </span>
                          </div>

                          <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                          <div className="p-4 flex items-start justify-between gap-3">
                            <div className="space-y-1 pr-2">
                              <p className="text-[15.5px] font-medium">
                                Mostrar transcrição em tempo real
                              </p>
                              <p
                                className="text-[13px] leading-snug"
                                style={{ color: secondaryText }}
                              >
                                Veja suas palavras enquanto fala no modo de voz e no ditado.
                              </p>
                            </div>
                            <ClaudeToggle
                              checked={prefs.liveTranscript}
                              onChange={(next) => {
                                setPrefs((prev) => ({ ...prev, liveTranscript: next }));
                                writeStorageAndNotify(
                                  CLAUDE_SETTINGS_STORAGE_KEYS.liveTranscript,
                                  String(next),
                                );
                              }}
                              ariaLabel="Mostrar transcrição em tempo real"
                            />
                          </div>

                          <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                          <button
                            type="button"
                            onClick={() => navigateTo('privacy', 1)}
                            className="w-full p-4 flex items-center gap-3 text-left text-[15.5px] font-medium transition-colors active:opacity-80"
                          >
                            <ShieldCheck size={19} style={{ color: secondaryText }} />
                            <span>Configurações de privacidade</span>
                          </button>
                        </div>
                      </section>
                    </div>
                  )}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const ClaudeSettingsSheet = React.memo(ClaudeSettingsSheetComponent);
ClaudeSettingsSheet.displayName = 'ClaudeSettingsSheet';
