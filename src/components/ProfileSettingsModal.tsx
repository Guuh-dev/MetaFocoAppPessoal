import React, { useRef, useState } from 'react';
import {
  Bell,
  Brain,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  Download,
  Mail,
  MessageCircle,
  Monitor,
  Moon,
  Plug,
  RefreshCw,
  RotateCcw,
  Server,
  Share,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppState,
  ChatMode,
  FreeWindow,
  OrionMemory,
  ProfessionId,
  ThemeId,
} from '../types/meta';
import { DAY_NAMES_FULL, calculateLevelProgress } from '../utils/metaEngine';
import { MEMORY_CATEGORY_LABELS } from '../utils/orionMemoryHelpers';
import {
  getRememberedThemeVariant,
  getSystemPrefersLight,
  isDarkResolvedTheme,
  resolveTheme,
  resolveToggledThemeVariant,
} from '../utils/themeHelpers';
import type { ProfessionEntry, ProfessionSuggestion } from '../utils/professionsData';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { META_APP_VERSION, META_WEB_VERSION } from '../constants/release';
import {
  type OtaChannel,
  coerceBackendUrlInput,
  getServerConnectionConfig,
  saveServerConnectionConfig,
  testServerConnection,
} from '../services/apiClient';
import {
  type OtaManifest,
  applyOtaUpdate,
  fetchOtaManifest,
  formatOtaErrorMessage,
  getOtaCurrentState,
  isOtaUpdateAvailable,
  rollbackOta,
} from '../services/otaService';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { initNativeNotifications, sendTestNotification } from '../services/nativeNotifications';
import { ORION_FAST_TRANSITION, ORION_SHEET_TRANSITION } from './MotionPrimitives';
import { ProfessionSelector } from './ProfessionSelector';
import { PrivacySessionSection } from './PrivacySessionSection';
import { ProactivitySection } from './ProactivitySection';
import { BackupRecoverySection } from './BackupRecoverySection';
import { OrionIntelligenceSection } from './OrionIntelligenceSection';
import type { DurablePersistenceHealth } from '../services/persistence/appPersistenceBridge';

const GLASS_THEME_ID = 'glass' as ThemeId;
const CLEAR_GLASS_TOGGLE_SPRING = {
  type: 'spring' as const,
  stiffness: 310,
  damping: 27,
  mass: 1,
};
const SEGMENTED_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 32,
  mass: 1,
};

export interface ProfessionPromptLaunchPayload {
  profession: ProfessionId;
  customTopic?: string;
  prompt: string;
  mode: ChatMode;
  suggestedGoal?: string;
}

interface ProfileSettingsModalProps {
  open: boolean;
  initialSection?: 'general' | 'professions' | 'windows';
  state: AppState;
  orionMemories?: OrionMemory[];
  systemPrefersLight?: boolean;
  googleConnected: boolean;
  googleUserEmail?: string | null;
  whatsappConnectedLabel?: string | null;
  pendingMcpApprovals?: number;
  persistenceHealth?: DurablePersistenceHealth | null;
  onSyncOutboxNow?: () => Promise<void> | void;
  onRetryDeadLetters?: () => Promise<void> | void;
  onClose: () => void;
  onOpenCalendarSync: () => void;
  onOpenWhatsApp?: () => void;
  onOpenMcp?: () => void;
  onUpdateProfile: (patch: Partial<AppState['profile']>) => void;
  onUpdateFreeWindows: (windows: FreeWindow[]) => void;
  onLaunchProfessionPrompt: (payload: ProfessionPromptLaunchPayload) => void;
  onDeleteOrionMemory?: (memoryId: string) => void;
  onClearOrionMemories?: () => void;
  onReplayOnboarding: () => void;
  accountId?: string;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => boolean | void;
  onApplyRestoredState?: (result: {
    nextState: AppState;
    nextMemories?: OrionMemory[];
  }) => Promise<void> | void;
  onResetApp: (keepStructure: boolean) => void;
}

const THEMES: {
  id: ThemeId;
  name: string;
  subtitle: string;
  swatchBg: string;
  swatchAccent: string;
  isSystem?: boolean;
  isGlass?: boolean;
}[] = [
  {
    id: 'system',
    name: 'Automático (Sistema)',
    subtitle: 'Segue o modo escuro/claro do aparelho (padrão escuro)',
    swatchBg: '#111312',
    swatchAccent: '#5EEAD4',
    isSystem: true,
  },
  {
    id: 'obsidian',
    name: 'Obsidian',
    subtitle: 'Obsidiana & Esmeralda · Escuro padrão',
    swatchBg: '#111312',
    swatchAccent: '#5EEAD4',
  },
  {
    id: 'claude',
    name: 'Orion Dark',
    subtitle: 'Carvão escuro e terracota',
    swatchBg: '#141413',
    swatchAccent: '#D97757',
  },
  {
    id: 'sage',
    name: 'Sage',
    subtitle: 'Sálvia & Creme · Claro editorial',
    swatchBg: '#FAF8F5',
    swatchAccent: '#1B6B52',
  },
  {
    id: 'terracotta',
    name: 'Terracotta',
    subtitle: 'Terracota & Areia · Claro quente',
    swatchBg: '#FAF4EC',
    swatchAccent: '#B84A2C',
  },
  {
    id: GLASS_THEME_ID,
    name: 'Glass',
    subtitle: 'Liquid Glass · Transparente',
    swatchBg:
      'linear-gradient(135deg, rgba(125,211,252,0.34) 0%, rgba(15,23,42,0.88) 55%, rgba(56,189,248,0.28) 100%)',
    swatchAccent: '#7DD3FC',
    isGlass: true,
  },
];

const ClearGlassToggle: React.FC<{
  checked: boolean;
  ariaLabel: string;
  onToggle: () => void;
  reducedMotion?: boolean;
}> = ({ checked, ariaLabel, onToggle, reducedMotion = false }) => (
  <button
    type="button"
    role="switch"
    aria-label={ariaLabel}
    aria-checked={checked}
    onClick={onToggle}
    className="w-[54px] h-[32px] rounded-full p-[3px] border flex items-center shrink-0 transition-colors meta-press-tactile"
    style={{
      backgroundColor: checked
        ? 'var(--glass-accent, var(--accent))'
        : 'var(--glass-surface, var(--border-strong))',
      borderColor: checked
        ? 'var(--glass-accent, var(--accent))'
        : 'var(--glass-rim-side, var(--border-subtle))',
      justifyContent: checked ? 'flex-end' : 'flex-start',
      boxShadow:
        'inset 0 1px 1px var(--glass-specular, rgba(255,255,255,0.24)), inset 0 -1px 0 rgba(0,0,0,0.12), 0 2px 6px rgba(0,0,0,0.14)',
    }}
  >
    <motion.span
      layout
      transition={reducedMotion ? { duration: 0.1 } : CLEAR_GLASS_TOGGLE_SPRING}
      className="w-[26px] h-[26px] rounded-full block"
      style={{
        background: 'linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(241,245,249,0.88) 100%)',
        boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.95), 0 2px 6px rgba(0,0,0,0.22)',
      }}
    />
  </button>
);

const InsetGroup: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => (
  <div
    className={`rounded-[20px] border overflow-hidden meta-glass-surface ${className}`}
    style={{
      backgroundColor: 'var(--glass-surface, var(--bg-card))',
      borderColor: 'var(--glass-rim-side, var(--border-subtle))',
      boxShadow:
        'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.16)), var(--glass-shadow, 0 2px 10px rgba(0,0,0,0.04))',
    }}
  >
    {children}
  </div>
);

const InsetDivider: React.FC = () => (
  <div className="h-px w-full" style={{ backgroundColor: 'var(--border-subtle)' }} aria-hidden="true" />
);

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  open,
  initialSection = 'general',
  state,
  orionMemories,
  systemPrefersLight,
  googleConnected,
  googleUserEmail,
  whatsappConnectedLabel,
  pendingMcpApprovals = 0,
  persistenceHealth,
  onSyncOutboxNow,
  onRetryDeadLetters,
  onClose,
  onOpenCalendarSync,
  onOpenWhatsApp,
  onOpenMcp,
  onUpdateProfile,
  onUpdateFreeWindows,
  onLaunchProfessionPrompt,
  onDeleteOrionMemory,
  onClearOrionMemories,
  onReplayOnboarding,
  accountId,
  onExportBackup,
  onImportBackup,
  onApplyRestoredState,
  onResetApp,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [activeTab, setActiveTab] = useState<'general' | 'professions' | 'windows'>(initialSection);
  const [fontStyle, setFontStyle] = useState<'default' | 'editorial' | 'compact'>(() => {
    try {
      const saved = localStorage.getItem('meta_font_style_v1');
      return saved === 'editorial' || saved === 'compact' ? saved : 'default';
    } catch {
      return 'default';
    }
  });
  const [confirmReset, setConfirmReset] = useState(false);
  const [showAllThemes, setShowAllThemes] = useState(false);
  const [memoriesExpanded, setMemoriesExpanded] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showExactAlarmHelp, setShowExactAlarmHelp] = useState(false);
  const [notifStatus, setNotifStatus] = useState<string>('');
  const savedMemories = orionMemories ?? state.orionMemories ?? [];

  // Server connection state (isolated in apiClient storage, never in AppState)
  const [backendUrlInput, setBackendUrlInput] = useState<string>('');
  const [apiKeyInput, setApiKeyInput] = useState<string>('');
  const [serverTestBusy, setServerTestBusy] = useState(false);
  const [serverTestStatus, setServerTestStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // OTA management state
  const [otaChannel, setOtaChannel] = useState<OtaChannel>('production');
  const [otaBusy, setOtaBusy] = useState(false);
  const [otaManifest, setOtaManifest] = useState<OtaManifest | null>(null);
  const [otaActiveBundleId, setOtaActiveBundleId] = useState<string | null>(null);
  const [otaStatus, setOtaStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [otaLastCheckedAt, setOtaLastCheckedAt] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  React.useEffect(() => {
    document.documentElement.dataset.fontStyle = fontStyle;
    localStorage.setItem('meta_font_style_v1', fontStyle);
  }, [fontStyle]);

  React.useEffect(() => {
    if (open) {
      setActiveTab(initialSection);
      setConfirmReset(false);
      setNotifStatus('');
      setServerTestStatus(null);
      setOtaStatus(null);
      setOtaManifest(null);

      try {
        setOtaLastCheckedAt(localStorage.getItem('meta_ota_last_check_v1'));
      } catch {
        setOtaLastCheckedAt(null);
      }

      const savedConn = getServerConnectionConfig();
      setBackendUrlInput(savedConn.backendUrl || '');
      setApiKeyInput(savedConn.apiKey || '');
      setOtaChannel(savedConn.otaChannel === 'preview' ? 'preview' : 'production');

      void getOtaCurrentState()
        .then((info) => {
          setOtaActiveBundleId(info.currentBundleId);
        })
        .catch(() => {
          setOtaActiveBundleId(null);
        });
    }
  }, [open, initialSection]);

  const levelInfo = calculateLevelProgress(state.totalXp);
  const effectivePrefersLight =
    typeof systemPrefersLight === 'boolean' ? systemPrefersLight : getSystemPrefersLight();
  const isGlassTheme = state.profile.theme === GLASS_THEME_ID;
  const resolvedTheme = resolveTheme(state.profile.theme, effectivePrefersLight);
  const isDark = isGlassTheme || isDarkResolvedTheme(resolvedTheme);
  const rememberedDarkTheme = getRememberedThemeVariant('dark') ?? 'obsidian';
  const rememberedLightTheme = getRememberedThemeVariant('light') ?? 'sage';
  const isAutoTheme = state.profile.theme === 'system';
  const darkPreviewTheme: ThemeId =
    !isAutoTheme && !isGlassTheme && isDark ? state.profile.theme : rememberedDarkTheme;
  const lightPreviewTheme: ThemeId =
    !isAutoTheme && !isDark ? state.profile.theme : rememberedLightTheme;
  const responseFont = state.profile.chatResponseFont ?? 'sans';

  const toggleWindow = (dayOfWeek: number) => {
    const updated = state.freeWindows.map((w) =>
      w.dayOfWeek === dayOfWeek ? { ...w, enabled: !w.enabled } : w,
    );
    onUpdateFreeWindows(updated);
  };

  const changeWindowTime = (dayOfWeek: number, field: 'start' | 'end', value: string) => {
    const updated = state.freeWindows.map((w) =>
      w.dayOfWeek === dayOfWeek ? { ...w, [field]: value } : w,
    );
    onUpdateFreeWindows(updated);
  };

  const handleToggleNotifications = async () => {
    if (state.profile.notificationsEnabled) {
      onUpdateProfile({ notificationsEnabled: false });
      setNotifStatus('Lembretes desativados.');
      return;
    }
    await initNativeNotifications().catch(() => undefined);
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          onUpdateProfile({
            notificationsEnabled: true,
            ...(state.profile.missionReminderLeadMinutes === undefined
              ? { missionReminderLeadMinutes: 10 }
              : {}),
          });
          setNotifStatus('Notificações ativadas com lembrete automático.');
          return;
        }
      } catch {
        // Fallback to in-app / native reminders
      }
    }
    onUpdateProfile({
      notificationsEnabled: true,
      ...(state.profile.missionReminderLeadMinutes === undefined
        ? { missionReminderLeadMinutes: 10 }
        : {}),
    });
    setNotifStatus('Notificações locais ativadas para sua rotina do dia.');
  };

  const handleToggleSundayReviewReminder = () => {
    const nextValue = !state.profile.weeklyReviewReminderEnabled;
    onUpdateProfile({ weeklyReviewReminderEnabled: nextValue });
    setNotifStatus(
      nextValue
        ? 'Lembrete semanal da Revisão de Domingo (18:00) ativado.'
        : 'Lembrete da Revisão de Domingo desativado.',
    );
  };

  const handleToggleFocusEndAlert = () => {
    const nextValue = state.profile.focusEndAlertEnabled === false;
    onUpdateProfile({ focusEndAlertEnabled: nextValue });
    setNotifStatus(
      nextValue
        ? 'Alerta de fim do Modo Foco ativado.'
        : 'Alerta de fim do Modo Foco desativado.',
    );
  };

  const handleTestNotification = async () => {
    const result = await sendTestNotification();
    if (result.sent) {
      setNotifStatus(
        result.channel === 'native'
          ? 'Notificação de teste disparada no aparelho.'
          : 'Notificação de teste enviada no navegador.',
      );
    } else {
      setNotifStatus('Permita notificações nas configurações do aparelho ou navegador para testar.');
    }
  };

  const handleSaveAndTestBackend = async () => {
    const trimmedUrl = backendUrlInput.trim();
    const coercedUrl = trimmedUrl ? coerceBackendUrlInput(trimmedUrl) : '';
    if (trimmedUrl && !coercedUrl) {
      setServerTestStatus({
        ok: false,
        message: 'Erro: URL inválida. Informe um endereço HTTP ou HTTPS válido para o servidor.',
      });
      return;
    }

    const saved = saveServerConnectionConfig({
      backendUrl: coercedUrl,
      apiKey: apiKeyInput.trim(),
      otaChannel,
    });
    setBackendUrlInput(saved.backendUrl);
    setServerTestBusy(true);
    setServerTestStatus(null);

    try {
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const probe = await testServerConnection({
        backendUrl: saved.backendUrl,
        apiKey: saved.apiKey,
      });
      const elapsedMs = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
      );
      if (probe.ok) {
        const verTag = probe.version ? `v${probe.version}` : 'online';
        if (!probe.aiConfigured) {
          setServerTestStatus({
            ok: false,
            message: `Conectado • ${elapsedMs}ms (${verTag}), mas GEMINI_API_KEY não está configurada no Render. Adicione GEMINI_API_KEY nas Environment Variables e redeploye para ativar a Orion IA.`,
          });
        } else {
          setServerTestStatus({
            ok: true,
            message: `Conectado • ${elapsedMs}ms (${verTag} · Orion IA ativo).`,
          });
        }
      } else {
        setServerTestStatus({
          ok: false,
          message: probe.error || 'Falha ao validar conexão com o servidor META.',
        });
      }
    } catch (err) {
      setServerTestStatus({
        ok: false,
        message:
          err instanceof Error
            ? `Erro ao testar servidor: ${err.message}`
            : 'Falha inesperada ao testar conexão com o servidor.',
      });
    } finally {
      setServerTestBusy(false);
    }
  };

  const handleChangeOtaChannel = (nextChannel: OtaChannel) => {
    setOtaChannel(nextChannel);
    saveServerConnectionConfig({ otaChannel: nextChannel });
    setOtaManifest(null);
    setOtaStatus(null);
  };

  const formatOtaLastCheckLabel = (iso: string | null): string => {
    if (!iso) return 'Última verificação: ainda não realizada';
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return 'Última verificação: ainda não realizada';
    const now = new Date();
    const isSameDay =
      parsed.getFullYear() === now.getFullYear() &&
      parsed.getMonth() === now.getMonth() &&
      parsed.getDate() === now.getDate();
    const timeStr = parsed.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (isSameDay) return `Última verificação: hoje às ${timeStr}`;
    const dateStr = parsed.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    return `Última verificação: ${dateStr} às ${timeStr}`;
  };

  const handleCheckOtaUpdate = async () => {
    if (otaBusy) return;
    setOtaBusy(true);
    setOtaStatus(null);
    try {
      const manifest = await fetchOtaManifest(otaChannel);
      const checkedIso = new Date().toISOString();
      setOtaLastCheckedAt(checkedIso);
      try {
        localStorage.setItem('meta_ota_last_check_v1', checkedIso);
      } catch {
        // Ignore storage quota errors
      }
      const hasUpdate = isOtaUpdateAvailable(
        manifest,
        otaActiveBundleId,
        META_WEB_VERSION,
      );
      setOtaManifest(hasUpdate ? manifest : null);
      setOtaStatus({
        ok: true,
        message: hasUpdate
          ? `Atualização OTA encontrada: ${manifest.bundleId} (v${manifest.appVersion}).`
          : `Você já está na versão mais recente (v${manifest.appVersion} · ${manifest.bundleId}).`,
      });
    } catch (err) {
      setOtaManifest(null);
      setOtaStatus({
        ok: false,
        message: formatOtaErrorMessage('Falha ao verificar OTA', err, 'Erro ao consultar manifesto OTA.'),
      });
    } finally {
      setOtaBusy(false);
    }
  };

  const handleApplyOtaUpdate = async () => {
    if (!otaManifest) return;
    setOtaBusy(true);
    setOtaStatus(null);
    try {
      await applyOtaUpdate(otaManifest);
      setOtaActiveBundleId(otaManifest.bundleId);
      setOtaManifest(null);
      setOtaStatus({
        ok: true,
        message: `Pacote OTA ${otaManifest.bundleId} aplicado com sucesso. Recarregando...`,
      });
      globalThis.setTimeout(() => {
        globalThis.location?.reload();
      }, 450);
    } catch (err) {
      setOtaStatus({
        ok: false,
        message: formatOtaErrorMessage('Falha ao aplicar OTA', err, 'Erro ao aplicar atualização OTA.'),
      });
    } finally {
      setOtaBusy(false);
    }
  };

  const handleRollbackOta = async () => {
    setOtaBusy(true);
    setOtaStatus(null);
    try {
      await rollbackOta();
      const info = await getOtaCurrentState();
      setOtaActiveBundleId(info.currentBundleId);
      setOtaStatus({
        ok: true,
        message: 'Rollback OTA concluído. Versão anterior restaurada.',
      });
    } catch (err) {
      setOtaStatus({
        ok: false,
        message: formatOtaErrorMessage('Falha no rollback OTA', err, 'Erro ao executar rollback OTA.'),
      });
    } finally {
      setOtaBusy(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportBackup(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Order Mon..Sun for cleaner UX
  const orderedWindows = [1, 2, 3, 4, 5, 6, 0]
    .map((dow) => state.freeWindows.find((w) => w.dayOfWeek === dow))
    .filter((w): w is FreeWindow => Boolean(w));

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Perfil e Configurações"
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 28 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 24 }}
          transition={prefersReducedMotion ? { duration: 0 } : ORION_SHEET_TRANSITION}
          className="fixed inset-0 z-50 flex flex-col items-center overflow-hidden"
          style={{
            backgroundColor: isGlassTheme ? '#050811' : 'var(--bg-app)',
            backgroundImage: isGlassTheme
              ? 'radial-gradient(62% 46% at 14% 10%, rgba(56, 189, 248, 0.24) 0%, transparent 66%), radial-gradient(54% 44% at 86% 18%, rgba(99, 102, 241, 0.24) 0%, transparent 64%), radial-gradient(52% 48% at 78% 84%, rgba(20, 184, 166, 0.20) 0%, transparent 64%), radial-gradient(46% 38% at 18% 82%, rgba(217, 119, 87, 0.15) 0%, transparent 66%)'
              : undefined,
            color: 'var(--text-primary)',
          }}
        >
          {/* Clean full-viewport header so underlying chat never bleeds through */}
          <div
            className="w-full md:max-w-[430px] shrink-0 flex items-center justify-between gap-2 px-5 pt-[max(1rem,var(--safe-area-inset-top,0px),env(safe-area-inset-top,0px))] pb-3 border-b"
            style={{
              backgroundColor: isGlassTheme ? 'transparent' : 'var(--bg-app)',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
            }}
          >
            <div>
              <h2 className="font-serif-editorial text-[24px] font-medium leading-tight">
                Configurações
              </h2>
              <p className="text-[12.5px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                Nível {levelInfo.level} · Rank {levelInfo.rank} · {state.totalXp.toLocaleString('pt-BR')} XP
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar configurações"
              className="w-10 h-10 rounded-full flex items-center justify-center border transition-transform active:scale-[0.97] meta-glass-pill meta-press-tactile"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                borderColor: 'var(--glass-rim-side, transparent)',
                color: 'var(--text-secondary)',
                boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
              }}
            >
              <X size={18} />
            </button>
          </div>

          <div className="w-full md:max-w-[430px] flex-1 overflow-y-auto px-5 py-4 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-5">

        {/* Sub-tabs — Segmented Control Sliding Pill (420ms) */}
        <div
          className="grid grid-cols-3 rounded-full p-[3px] border meta-glass-surface"
          style={{
            backgroundColor: 'var(--glass-surface, var(--bg-card))',
            borderColor: 'var(--glass-rim-side, var(--border-strong))',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18)), 0 6px 18px rgba(0,0,0,0.08)',
          }}
        >
          {([
            { id: 'general', label: 'Perfil & Temas' },
            { id: 'professions', label: 'Profissões' },
            { id: 'windows', label: 'Janelas Livres' },
          ] as const).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className="relative min-h-[38px] px-1.5 rounded-full text-[12px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors duration-200 meta-press-tactile"
                style={{
                  color: active ? 'var(--glass-accent, var(--accent))' : 'var(--text-secondary)',
                }}
              >
                {active && (
                  <motion.span
                    layoutId="profile-subtab-pill"
                    transition={prefersReducedMotion ? { duration: 0.1 } : SEGMENTED_PILL_SPRING}
                    className="absolute inset-0 rounded-full"
                    style={{
                      backgroundColor: 'var(--glass-surface-strong, var(--bg-hero))',
                      boxShadow:
                        'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.28)), 0 2px 8px rgba(0,0,0,0.12)',
                    }}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait" initial={false}>
        {activeTab === 'general' && (
          <motion.div
            key="profile-general"
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 8, transition: { duration: prefersReducedMotion ? 0 : 0.08 } }}
            transition={prefersReducedMotion ? { duration: 0 } : ORION_FAST_TRANSITION}
            className="space-y-5"
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em]" style={{ color: 'var(--text-muted)' }}>
              Conta
            </p>

            <InsetGroup>
              <label className="flex items-center gap-3 px-4 py-3">
                <span
                  className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
                  aria-hidden="true"
                >
                  <Sparkles size={16} />
                </span>
                <span className="flex-1 min-w-0">
                  <span
                    className="block text-[12.5px] font-semibold"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Seu nome
                  </span>
                  <input
                    type="text"
                    value={state.profile.name}
                    onChange={(e) => onUpdateProfile({ name: e.target.value })}
                    placeholder="Como prefere ser chamado?"
                    className="w-full min-h-[30px] rounded-[8px] bg-transparent text-[14.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                    style={{ color: 'var(--text-primary)' }}
                  />
                </span>
              </label>
            </InsetGroup>

            <p className="pt-1 text-[11px] font-semibold uppercase tracking-[0.1em]" style={{ color: 'var(--text-muted)' }}>
              Aparência
            </p>

            <InsetGroup>
              {/* Quick Dark Mode Toggle */}
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {isDark ? (
                    <Moon size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  ) : (
                    <Sun size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold">Modo escuro</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      {state.profile.theme === 'system'
                        ? `Automático do sistema (${isDark ? 'Obsidian ativo' : 'Sage ativo'})`
                        : isGlassTheme
                          ? 'Liquid Glass · Transparente ativo'
                          : state.profile.theme === 'claude'
                            ? 'Orion Dark ativo'
                            : state.profile.theme === 'terracotta'
                              ? 'Terracotta ativo'
                              : isDark
                                ? 'Obsidian ativo'
                                : 'Sage ativo'}
                    </p>
                  </div>
                </div>
                <ClearGlassToggle
                  checked={isDark}
                  ariaLabel="Alternar modo escuro"
                  onToggle={() => onUpdateProfile({ theme: resolveToggledThemeVariant(resolvedTheme) })}
                  reducedMotion={prefersReducedMotion}
                />
              </div>

              <InsetDivider />

              {/* Response font preference */}
              <div className="px-4 py-3 space-y-2.5">
                <div>
                  <p className="text-[14px] font-semibold">Fonte das respostas</p>
                  <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    Escolha como o Orion escreve no chat
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { id: 'sans', label: 'Sans', description: 'Inter' },
                    { id: 'serif', label: 'Serif', description: 'Newsreader' },
                  ] as const).map((option) => {
                    const active = responseFont === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onUpdateProfile({ chatResponseFont: option.id })}
                        className="min-h-[56px] rounded-[14px] border px-2 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                        }}
                      >
                        <span
                          className={`text-[18px] leading-none ${
                            option.id === 'serif' ? 'font-serif-editorial' : ''
                          }`}
                        >
                          Aa
                        </span>
                        <span className="text-[11.5px] font-semibold">{option.label}</span>
                        <span className="text-[10px] opacity-75">{option.description}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <InsetDivider />

              {/* Theme mini-previews */}
              <div className="px-4 py-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold">Tema visual</span>
                  <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    {THEMES.find((t) => t.id === state.profile.theme)?.name ?? 'Automático (Sistema)'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={isAutoTheme}
                    onClick={() => onUpdateProfile({ theme: 'system' })}
                    className="rounded-[16px] border p-1.5 text-left transition-transform active:scale-[0.97] meta-press-tactile"
                    style={{
                      borderColor: isAutoTheme
                        ? 'var(--glass-accent, var(--accent))'
                        : 'var(--glass-rim-side, var(--border-subtle))',
                      backgroundColor: isAutoTheme
                        ? 'var(--glass-accent-soft, var(--bg-hero))'
                        : 'var(--glass-surface, var(--bg-card-soft))',
                    }}
                  >
                    <span
                      className="block h-16 rounded-[10px] border"
                      style={{
                        background: 'linear-gradient(135deg, #141413 50%, #FAF8F5 50%)',
                        borderColor: 'rgba(128,128,128,0.22)',
                      }}
                      aria-hidden="true"
                    />
                    <span className="mt-1.5 flex items-center gap-1 text-[11.5px] font-semibold">
                      <Monitor size={11} />
                      Automático
                    </span>
                    <span className="block text-[10px] leading-tight" style={{ color: 'var(--text-secondary)' }}>
                      {effectivePrefersLight ? 'Claro' : 'Escuro'} do sistema
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={!isAutoTheme && !isGlassTheme && isDark}
                    onClick={() => onUpdateProfile({ theme: darkPreviewTheme })}
                    className="rounded-[16px] border p-1.5 text-left transition-transform active:scale-[0.97] meta-press-tactile"
                    style={{
                      borderColor:
                        !isAutoTheme && !isGlassTheme && isDark
                          ? 'var(--glass-accent, var(--accent))'
                          : 'var(--glass-rim-side, var(--border-subtle))',
                      backgroundColor:
                        !isAutoTheme && !isGlassTheme && isDark
                          ? 'var(--glass-accent-soft, var(--bg-hero))'
                          : 'var(--glass-surface, var(--bg-card-soft))',
                    }}
                  >
                    <span
                      className="block h-16 rounded-[10px] border relative overflow-hidden"
                      style={{
                        background: 'linear-gradient(160deg, #141413 0%, #1F1F1D 100%)',
                        borderColor: 'rgba(128,128,128,0.22)',
                      }}
                      aria-hidden="true"
                    >
                      <span
                        className="absolute left-2 top-2 w-2 h-2 rounded-full"
                        style={{ backgroundColor: '#D97757' }}
                      />
                      <span
                        className="absolute left-2 top-6 right-3 h-1.5 rounded-full"
                        style={{ backgroundColor: '#3A3A37' }}
                      />
                      <span
                        className="absolute left-2 top-9 right-6 h-1.5 rounded-full"
                        style={{ backgroundColor: '#2B2B28' }}
                      />
                    </span>
                    <span className="mt-1.5 flex items-center gap-1 text-[11.5px] font-semibold">
                      <Moon size={11} />
                      Escuro
                    </span>
                    <span className="block text-[10px] leading-tight" style={{ color: 'var(--text-secondary)' }}>
                      {THEMES.find((t) => t.id === darkPreviewTheme)?.name.replace(' (Sistema)', '') ??
                        'Obsidian'}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={!isAutoTheme && !isDark}
                    onClick={() => onUpdateProfile({ theme: lightPreviewTheme })}
                    className="rounded-[16px] border p-1.5 text-left transition-transform active:scale-[0.97] meta-press-tactile"
                    style={{
                      borderColor:
                        !isAutoTheme && !isDark
                          ? 'var(--glass-accent, var(--accent))'
                          : 'var(--glass-rim-side, var(--border-subtle))',
                      backgroundColor:
                        !isAutoTheme && !isDark
                          ? 'var(--glass-accent-soft, var(--bg-hero))'
                          : 'var(--glass-surface, var(--bg-card-soft))',
                    }}
                  >
                    <span
                      className="block h-16 rounded-[10px] border relative overflow-hidden"
                      style={{
                        background: 'linear-gradient(160deg, #FAF8F5 0%, #F4F1EB 100%)',
                        borderColor: 'rgba(128,128,128,0.22)',
                      }}
                      aria-hidden="true"
                    >
                      <span
                        className="absolute left-2 top-2 w-2 h-2 rounded-full"
                        style={{ backgroundColor: '#B84A2C' }}
                      />
                      <span
                        className="absolute left-2 top-6 right-3 h-1.5 rounded-full"
                        style={{ backgroundColor: '#E4DED3' }}
                      />
                      <span
                        className="absolute left-2 top-9 right-6 h-1.5 rounded-full"
                        style={{ backgroundColor: '#EDE8DE' }}
                      />
                    </span>
                    <span className="mt-1.5 flex items-center gap-1 text-[11.5px] font-semibold">
                      <Sun size={11} />
                      Claro
                    </span>
                    <span className="block text-[10px] leading-tight" style={{ color: 'var(--text-secondary)' }}>
                      {THEMES.find((t) => t.id === lightPreviewTheme)?.name.replace(' (Sistema)', '') ??
                        'Sage'}
                    </span>
                  </button>

                  {/* 5th Real Theme: Glass (Liquid Glass · Transparente) Crystal Miniature Preview */}
                  <button
                    type="button"
                    aria-pressed={isGlassTheme}
                    onClick={() => onUpdateProfile({ theme: GLASS_THEME_ID })}
                    className="rounded-[16px] border p-1.5 text-left transition-transform active:scale-[0.97] meta-press-tactile"
                    style={{
                      borderColor: isGlassTheme
                        ? 'var(--glass-accent, #7DD3FC)'
                        : 'var(--glass-rim-side, var(--border-subtle))',
                      backgroundColor: isGlassTheme
                        ? 'var(--glass-accent-soft, rgba(125,211,252,0.14))'
                        : 'var(--glass-surface, var(--bg-card-soft))',
                    }}
                  >
                    <span
                      className="block h-16 rounded-[10px] border relative overflow-hidden"
                      style={{
                        background:
                          'radial-gradient(circle at 20% 20%, rgba(56,189,248,0.45) 0%, transparent 55%), radial-gradient(circle at 82% 78%, rgba(45,212,191,0.38) 0%, transparent 55%), linear-gradient(155deg, #050811 0%, #0F172A 100%)',
                        borderColor: 'rgba(255,255,255,0.28)',
                      }}
                      aria-hidden="true"
                    >
                      <span
                        className="absolute inset-x-2 top-2 bottom-2 rounded-[7px] border"
                        style={{
                          background: 'rgba(255,255,255,0.10)',
                          borderColor: 'rgba(255,255,255,0.26)',
                          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.42)',
                        }}
                      >
                        <span
                          className="absolute left-1.5 top-1.5 w-2 h-2 rounded-full"
                          style={{ backgroundColor: '#7DD3FC' }}
                        />
                        <span
                          className="absolute left-1.5 top-5 right-2 h-1.5 rounded-full"
                          style={{ backgroundColor: 'rgba(248,250,252,0.34)' }}
                        />
                        <span
                          className="absolute left-1.5 top-8 right-5 h-1.5 rounded-full"
                          style={{ backgroundColor: 'rgba(248,250,252,0.20)' }}
                        />
                      </span>
                    </span>
                    <span className="mt-1.5 flex items-center gap-1 text-[11.5px] font-semibold">
                      <Sparkles size={11} style={{ color: '#7DD3FC' }} />
                      Glass
                    </span>
                    <span className="block text-[10px] leading-tight" style={{ color: 'var(--text-secondary)' }}>
                      Liquid Glass · Transparente
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAllThemes((v) => !v)}
                  aria-expanded={showAllThemes}
                  className="w-full min-h-[34px] rounded-[12px] text-[12px] font-semibold flex items-center justify-center gap-1.5"
                  style={{ color: 'var(--accent)' }}
                >
                  {showAllThemes ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {showAllThemes ? 'Ocultar temas' : 'Mais temas'}
                </button>

                {showAllThemes && (
                  <div className="space-y-1.5">
                    {THEMES.map((t) => {
                      const active = state.profile.theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onUpdateProfile({ theme: t.id })}
                          aria-pressed={active}
                          className="w-full min-h-[46px] rounded-[14px] px-3 py-1.5 border flex items-center justify-between transition-colors text-left gap-2"
                          style={{
                            backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                          }}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-6 h-6 rounded-full border flex items-center justify-center shrink-0"
                              style={{
                                background: t.isSystem
                                  ? 'linear-gradient(135deg, #111312 50%, #FAF8F5 50%)'
                                  : t.swatchBg,
                                borderColor: 'rgba(128,128,128,0.28)',
                              }}
                              aria-hidden="true"
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full"
                                style={{ backgroundColor: t.swatchAccent }}
                              />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-[13px] font-semibold leading-tight">
                                {t.name}
                              </span>
                              <span className="block text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                                {t.subtitle}
                              </span>
                            </span>
                          </span>
                          {active && (
                            <Check size={16} style={{ color: 'var(--accent)' }} className="shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <InsetDivider />

              {/* Interface font style */}
              <div className="px-4 py-3 space-y-2">
                <span className="text-[14px] font-semibold">Estilo de fonte</span>
                <div
                  className="grid grid-cols-3 gap-1 rounded-2xl border p-1"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {([
                    { id: 'default', label: 'Padrão', sample: 'Aa' },
                    { id: 'editorial', label: 'Editorial', sample: 'Aa' },
                    { id: 'compact', label: 'Compacto', sample: 'Aa' },
                  ] as const).map((option) => {
                    const active = fontStyle === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFontStyle(option.id)}
                        className="min-h-[60px] rounded-xl px-2 py-2 flex flex-col items-center justify-center gap-0.5 border transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--bg-hero)' : 'transparent',
                          borderColor: active ? 'var(--accent)' : 'transparent',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                        }}
                      >
                        <span
                          className={option.id === 'editorial' ? 'font-serif-editorial' : ''}
                          style={{
                            fontSize: option.id === 'compact' ? '15px' : '19px',
                            fontWeight: option.id === 'compact' ? 600 : 400,
                          }}
                        >
                          {option.sample}
                        </span>
                        <span className="text-[11px] font-medium">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </InsetGroup>

            <p className="pt-1 text-[11px] font-semibold uppercase tracking-[0.1em]" style={{ color: 'var(--text-muted)' }}>
              App
            </p>

            {/* Reminders & Notifications Card */}
            <div
              className="rounded-[18px] p-4 border space-y-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Bell size={18} style={{ color: 'var(--accent)' }} />
                  <div>
                    <p className="text-[14px] font-semibold">Lembretes diários</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      Avisa antes ou no horário das missões do dia
                    </p>
                  </div>
                </div>
                <ClearGlassToggle
                  checked={state.profile.notificationsEnabled}
                  ariaLabel="Alternar lembretes diários"
                  onToggle={() => {
                    void handleToggleNotifications();
                  }}
                  reducedMotion={prefersReducedMotion}
                />
              </div>

              {state.profile.notificationsEnabled && (
                <div
                  className="pt-2.5 border-t space-y-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12.5px] font-semibold">Antecedência</p>
                    <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {(state.profile.missionReminderLeadMinutes ?? 0) === 0
                        ? 'No horário exato'
                        : `${state.profile.missionReminderLeadMinutes} min antes`}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([0, 5, 10, 15] as const).map((mins) => {
                      const active = (state.profile.missionReminderLeadMinutes ?? 0) === mins;
                      return (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => {
                            onUpdateProfile({ missionReminderLeadMinutes: mins });
                            setNotifStatus(
                              mins === 0
                                ? 'Lembrete ajustado para o horário exato do bloco.'
                                : `Lembrete ajustado para ${mins} min antes do bloco.`,
                            );
                          }}
                          className="min-h-[34px] rounded-[11px] text-[12px] font-semibold border transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            color: active ? 'var(--accent)' : 'var(--text-secondary)',
                          }}
                        >
                          {mins === 0 ? 'Na hora' : `${mins} min`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div
                className="pt-2.5 border-t flex items-center justify-between gap-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <p className="text-[13.5px] font-semibold">Fim do Modo Foco</p>
                  <p className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                    Alerta quando o timer de foco concluir
                  </p>
                </div>
                <ClearGlassToggle
                  checked={state.profile.focusEndAlertEnabled !== false}
                  ariaLabel="Alternar alerta de fim do Modo Foco"
                  onToggle={handleToggleFocusEndAlert}
                  reducedMotion={prefersReducedMotion}
                />
              </div>

              <div
                className="pt-2.5 border-t flex items-center justify-between gap-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <p className="text-[13.5px] font-semibold">Revisão de Domingo</p>
                  <p className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                    Lembrete semanal todo domingo às 18:00
                  </p>
                </div>
                <ClearGlassToggle
                  checked={Boolean(state.profile.weeklyReviewReminderEnabled)}
                  ariaLabel="Alternar lembrete da Revisão de Domingo"
                  onToggle={handleToggleSundayReviewReminder}
                  reducedMotion={prefersReducedMotion}
                />
              </div>

              <div
                className="pt-2.5 border-t flex items-center justify-between gap-2 flex-wrap"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => void handleTestNotification()}
                  className="min-h-[34px] px-3 rounded-full text-[12px] font-semibold border inline-flex items-center gap-1.5 transition-transform active:scale-95"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Bell size={13} style={{ color: 'var(--accent)' }} />
                  Testar notificação
                </button>
                <button
                  type="button"
                  onClick={() => setShowExactAlarmHelp((v) => !v)}
                  className="text-[11.5px] font-semibold underline"
                  style={{ color: 'var(--accent)' }}
                >
                  {showExactAlarmHelp ? 'Ocultar ajuda Android' : 'Não toca no Android?'}
                </button>
              </div>

              {showExactAlarmHelp && (
                <p
                  className="text-[11.5px] leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  No Android 12+, abra <strong>Configurações &gt; Apps &gt; META</strong>, permita{' '}
                  <strong>Notificações</strong> e ative <strong>Alarmes e lembretes (alarmes exatos)</strong>{' '}
                  para que os avisos de missão e fim do Modo Foco disparem com a tela bloqueada.
                </p>
              )}

              {notifStatus && (
                <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  {notifStatus}
                </p>
              )}
            </div>

            {/* Calendar & Gmail Integration Card */}
            <div
              className="rounded-[18px] p-4 border space-y-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Calendar size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold">Google Calendar & Gmail</p>
                    <p className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      {googleConnected
                        ? `Conectado: ${googleUserEmail || 'Conta Google'}`
                        : 'Sincronize todas as agendas e leia/envie e-mails com o Orion'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCalendarSync();
                  }}
                  className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-hero)',
                    color: 'var(--accent)',
                  }}
                >
                  {googleConnected ? 'Gerenciar' : 'Conectar'}
                </button>
              </div>
              <div
                className="flex items-center gap-2 pt-2 border-t text-[12px]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                <Mail size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
                <span>
                  {googleConnected
                    ? 'Gmail habilitado na mesma conta Google para leitura, arquivo e envio autorizado.'
                    : 'Ao conectar o Google, o Calendar e o Gmail ficam disponíveis no Orion.'}
                </span>
              </div>
            </div>

            {/* WhatsApp Integration Card */}
            {onOpenWhatsApp && (
              <div
                className="rounded-[18px] p-4 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <MessageCircle size={18} style={{ color: '#25D366' }} className="shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold">WhatsApp · Orion</p>
                      <p className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                        {whatsappConnectedLabel
                          ? `Conectado: ${whatsappConnectedLabel}`
                          : 'Pareie via número ou QR Code para ler e enviar mensagens'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenWhatsApp();
                    }}
                    className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-hero)',
                      color: 'var(--accent)',
                    }}
                  >
                    {whatsappConnectedLabel ? 'Gerenciar' : 'Conectar'}
                  </button>
                </div>
              </div>
            )}

            {/* Remote MCP Server Integration Card */}
            {onOpenMcp && (
              <div
                className="rounded-[18px] p-4 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Plug size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold">Servidor MCP (Muse AI & Clientes)</p>
                      <p className="text-[12px] truncate tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {pendingMcpApprovals > 0
                          ? `${pendingMcpApprovals} ${pendingMcpApprovals === 1 ? 'aprovação pendente' : 'aprovações pendentes'} na fila HITL`
                          : 'Tokens Bearer, permissões por domínio e aprovações HITL'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenMcp();
                    }}
                    className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-hero)',
                      color: 'var(--accent)',
                    }}
                  >
                    Abrir
                  </button>
                </div>
              </div>
            )}

            {/* Backend Server Connection Card */}
            <div
              className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              }}
            >
              <div className="flex items-center gap-2.5">
                <Server size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                <div>
                  <p className="text-[14px] font-semibold">Servidor META (Backend & Orion IA)</p>
                  <p className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                    No navegador, o padrão é a sessão HttpOnly (owner_session). Configure URL HTTPS e chave apenas para modo nativo, legado ou M2M.
                  </p>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  URL HTTPS do servidor (Render / Railway — vazio = web local)
                </span>
                <input
                  type="url"
                  value={backendUrlInput}
                  onChange={(e) => setBackendUrlInput(e.target.value)}
                  placeholder="https://seu-app.onrender.com"
                  className="w-full min-h-[40px] rounded-[12px] px-3 text-[13px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                  style={{
                    backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                    borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                    color: 'var(--text-primary)',
                  }}
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Chave pessoal da API (META_API_KEY — opcional no navegador)
                </span>
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="Opcional (legado, nativo ou M2M)"
                  autoComplete="off"
                  className="w-full min-h-[40px] rounded-[12px] px-3 text-[13px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                  style={{
                    backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                    borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                    color: 'var(--text-primary)',
                  }}
                />
                <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Com sessão HttpOnly ativa no navegador, o cookie seguro tem prioridade e esta chave não é enviada automaticamente.
                </span>
              </label>

              <button
                type="button"
                disabled={serverTestBusy}
                onClick={() => {
                  void handleSaveAndTestBackend();
                }}
                className="w-full min-h-[40px] rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-2"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  color: 'var(--accent)',
                  opacity: serverTestBusy ? 0.65 : 1,
                }}
              >
                <RefreshCw size={14} className={serverTestBusy ? 'animate-spin' : ''} />
                {serverTestBusy ? 'Testando /api/health...' : 'Salvar e testar conexão'}
              </button>

              {serverTestStatus && (
                <p
                  className="text-[12px]"
                  style={{
                    color: serverTestStatus.ok ? 'var(--accent)' : 'var(--pastel-rose-fg)',
                  }}
                >
                  {serverTestStatus.message}
                </p>
              )}
            </div>

            <PrivacySessionSection
              googleConnected={googleConnected}
              googleUserEmail={googleUserEmail}
              persistenceHealth={persistenceHealth}
              onSyncOutboxNow={onSyncOutboxNow}
              onRetryDeadLetters={onRetryDeadLetters}
              onExportBackup={onExportBackup}
            />

            <ProactivitySection />

            <OrionIntelligenceSection
              localMemories={orionMemories}
              onDeleteMemory={onDeleteOrionMemory}
            />

            <p className="pt-1 text-[11px] font-semibold uppercase tracking-[0.1em]" style={{ color: 'var(--text-muted)' }}>
              Atualizações OTA
            </p>

            {/* Native OTA Update & Version Card */}
            <div
              className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CloudDownload size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  <div>
                    <p className="text-[14px] font-semibold">Atualizações OTA & Versão</p>
                    <p className="text-[11.5px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      Nativo v{META_APP_VERSION} · Web v{META_WEB_VERSION} · Bundle:{' '}
                      {otaActiveBundleId || 'integrado (baseline)'}
                    </p>
                    <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {formatOtaLastCheckLabel(otaLastCheckedAt)}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['production', 'preview'] as const).map((ch) => {
                  const active = otaChannel === ch;
                  return (
                      <button
                        key={ch}
                        type="button"
                        data-ota-channel={ch}
                        aria-label={`Canal ${ch}`}
                        onClick={() => handleChangeOtaChannel(ch)}
                        aria-pressed={active}
                        className="min-h-[38px] px-2 rounded-full text-[12px] font-semibold border transition-colors whitespace-nowrap"
                        style={{
                          backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                        }}
                      >
                        Canal: {ch === 'production' ? 'Produção' : 'Preview'}
                      </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={otaBusy}
                  aria-label="Forçar verificação de atualização OTA agora"
                  onClick={() => {
                    void handleCheckOtaUpdate();
                  }}
                  className="flex-1 min-h-[38px] px-3 rounded-full text-[12.5px] font-semibold border focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {otaBusy ? 'Consultando...' : 'Forçar verificação agora'}
                </button>

                {otaManifest && (
                  <button
                    type="button"
                    disabled={otaBusy}
                    aria-label="Aplicar atualização OTA encontrada"
                    onClick={() => {
                      void handleApplyOtaUpdate();
                    }}
                    className="flex-1 min-h-[38px] px-3 rounded-full text-[12.5px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-fg)',
                    }}
                  >
                    Aplicar OTA
                  </button>
                )}

                <button
                  type="button"
                  disabled={otaBusy}
                  aria-label="Executar rollback da atualização OTA"
                  onClick={() => {
                    void handleRollbackOta();
                  }}
                  className="min-h-[38px] px-3 rounded-full text-[12px] font-semibold border focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Rollback
                </button>
              </div>

              {otaStatus && (
                <p
                  className="text-[12px]"
                  style={{
                    color: otaStatus.ok ? 'var(--accent)' : 'var(--pastel-rose-fg)',
                  }}
                >
                  {otaStatus.message}
                </p>
              )}
            </div>

            {/* PWA Install Section */}
            {!isInstalled && (
              <div
                className="rounded-[18px] p-4 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-2.5">
                  <Smartphone size={18} style={{ color: 'var(--accent)' }} />
                  <div>
                    <p className="text-[14px] font-semibold">Instalar no celular (App PWA)</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      Abre em tela cheia na tela inicial, mesmo offline.
                    </p>
                  </div>
                </div>
                {isInstallable ? (
                  <button
                    type="button"
                    onClick={() => {
                      void install();
                    }}
                    className="w-full min-h-[42px] rounded-full text-[13.5px] font-semibold"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Instalar META agora
                  </button>
                ) : isIOS ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowIOSGuide((v) => !v)}
                      className="w-full min-h-[40px] rounded-full text-[13px] font-semibold flex items-center justify-center gap-1.5"
                      style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
                    >
                      <Share size={14} />
                      Como instalar no iPhone / iPad
                    </button>
                    {showIOSGuide && (
                      <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        1. Toque no botão <strong>Compartilhar</strong> na barra do Safari.
                        <br />
                        2. Role para baixo e toque em <strong>Adicionar à Tela de Início</strong>.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    No menu do navegador do celular, toque em &ldquo;Adicionar à tela inicial&rdquo; para usar como app nativo.
                  </p>
                )}
              </div>
            )}

            {/* Discreet Orion Memory Management Card */}
            <div
              className="rounded-[18px] p-4 border space-y-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Brain size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold">Memória do Orion</p>
                    <p className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      {savedMemories.length === 0
                        ? 'Nenhuma preferência salva ainda'
                        : `${savedMemories.length} ${savedMemories.length === 1 ? 'preferência aprendida' : 'preferências aprendidas'}`}
                    </p>
                  </div>
                </div>
                {savedMemories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMemoriesExpanded((v) => !v)}
                    aria-expanded={memoriesExpanded}
                    className="min-h-[34px] px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-hero)',
                      color: 'var(--accent)',
                    }}
                  >
                    {memoriesExpanded ? 'Ocultar' : 'Ver'}
                    {memoriesExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                )}
              </div>

              {memoriesExpanded && savedMemories.length > 0 && (
                <div
                  className="pt-2.5 border-t space-y-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="max-h-[210px] overflow-y-auto space-y-1.5 pr-0.5">
                    {savedMemories.map((mem) => (
                      <div
                        key={mem.id}
                        className="rounded-[12px] px-3 py-2 flex items-start justify-between gap-2 border"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <span
                            className="inline-block text-[10px] font-bold uppercase tracking-[0.05em]"
                            style={{ color: 'var(--accent)' }}
                          >
                            {MEMORY_CATEGORY_LABELS[mem.category] || mem.category}
                          </span>
                          <p
                            className="text-[12.5px] leading-snug break-words"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {mem.content}
                          </p>
                        </div>
                        {onDeleteOrionMemory && (
                          <button
                            type="button"
                            onClick={() => onDeleteOrionMemory(mem.id)}
                            aria-label={`Remover memória: ${mem.content}`}
                            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-opacity hover:opacity-80"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {onClearOrionMemories && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearOrionMemories();
                        setMemoriesExpanded(false);
                      }}
                      className="w-full min-h-[36px] rounded-full text-[12px] font-semibold flex items-center justify-center gap-1.5"
                      style={{
                        backgroundColor: 'var(--pastel-rose-bg)',
                        color: 'var(--pastel-rose-fg)',
                      }}
                    >
                      <Trash2 size={13} />
                      Limpar memórias do Orion
                    </button>
                  )}
                </div>
              )}
            </div>

            <BackupRecoverySection
              accountId={accountId || googleUserEmail || 'local'}
              state={state}
              orionMemories={savedMemories}
              onApplyRestoredState={
                onApplyRestoredState ??
                (({ nextState }) => {
                  onImportBackup(JSON.stringify(nextState));
                })
              }
            />

            {/* Backup JSON (compatibilidade legada rápida) */}
            <div className="space-y-2">
              <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Exportação / Importação JSON rápida (legado)
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onExportBackup}
                  className="min-h-[44px] rounded-[16px] px-3 border text-[13px] font-semibold flex items-center justify-center gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <Download size={15} />
                  Exportar JSON
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] rounded-[16px] px-3 border text-[13px] font-semibold flex items-center justify-center gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <Upload size={15} />
                  Importar JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
            </div>

            {/* Replay Onboarding (no data loss) */}
            <div className="pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReplayOnboarding();
                }}
                className="w-full min-h-[42px] rounded-full border text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Sparkles size={14} style={{ color: 'var(--accent)' }} />
                Rever tela de boas-vindas
              </button>
            </div>

            {/* Start from zero */}
            <div className="pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="w-full min-h-[44px] rounded-full text-[13.5px] font-semibold flex items-center justify-center gap-2"
                  style={{
                    backgroundColor: 'var(--pastel-rose-bg)',
                    color: 'var(--pastel-rose-fg)',
                  }}
                >
                  <RotateCcw size={15} />
                  Começar do zero
                </button>
              ) : (
                <div
                  className="rounded-[18px] p-4 space-y-3"
                  style={{ backgroundColor: 'var(--pastel-rose-bg)' }}
                >
                  <p className="text-[13px] font-semibold" style={{ color: 'var(--pastel-rose-fg)' }}>
                    Escolha como deseja reiniciar seus dados:
                  </p>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        onResetApp(true);
                        setConfirmReset(false);
                        onClose();
                      }}
                      className="w-full min-h-[40px] rounded-full text-[13px] font-semibold"
                      style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                    >
                      Limpar exemplos (manter atributos e janelas)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetApp(false);
                        setConfirmReset(false);
                        onClose();
                      }}
                      className="w-full min-h-[40px] rounded-full text-[13px] font-semibold"
                      style={{ backgroundColor: 'var(--pastel-rose-fg)', color: '#FFFFFF' }}
                    >
                      Zerar absolutamente tudo
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="w-full min-h-[36px] text-[12.5px] font-medium"
                      style={{ color: 'var(--pastel-rose-fg)' }}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}

        {activeTab === 'professions' && (
          <motion.div
            key="profile-professions"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={prefersReducedMotion ? { duration: 0 } : ORION_FAST_TRANSITION}
            className="min-h-[370px] pt-2 pb-6"
          >
            <ProfessionSelector
              variant="settings"
              selectedProfession={state.profile.profession}
              customTopic={state.profile.professionCustomTopic}
              showHeader={true}
              customTopicSubmitLabel="Conversar com Orion"
              onSelectProfession={(prof: ProfessionEntry) =>
                onUpdateProfile({
                  profession: prof.id,
                  ...(prof.id !== state.profile.profession
                    ? { professionCustomTopic: undefined }
                    : {}),
                })
              }
              onSelectSuggestion={(suggestion: ProfessionSuggestion, prof: ProfessionEntry) => {
                onLaunchProfessionPrompt({
                  profession: prof.id,
                  prompt: suggestion.prompt,
                  mode: suggestion.mode,
                  suggestedGoal: suggestion.suggestedGoal,
                });
                onClose();
              }}
              onSubmitCustomTopic={(topic: string, prof?: ProfessionEntry) => {
                const trimmed = topic.trim();
                if (!trimmed) return;
                onLaunchProfessionPrompt({
                  profession: prof?.id ?? state.profile.profession ?? 'other',
                  customTopic: trimmed,
                  prompt: `Quero ajuda personalizada com este assunto: ${trimmed}`,
                  mode: 'geral',
                  suggestedGoal: trimmed,
                });
                onClose();
              }}
            />
          </motion.div>
        )}

        {activeTab === 'windows' && (
          <motion.div
            key="profile-windows"
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -8, transition: { duration: prefersReducedMotion ? 0 : 0.08 } }}
            transition={prefersReducedMotion ? { duration: 0 } : ORION_FAST_TRANSITION}
            className="space-y-3"
          >
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Defina os blocos reais em que você consegue focar na semana. O Planejador IA usa essas janelas automaticamente.
            </p>

            <div className="space-y-2">
              {orderedWindows.map((win) => (
                <div
                  key={win.dayOfWeek}
                  className="rounded-[16px] p-3 border flex items-center justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    opacity: win.enabled ? 1 : 0.6,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => toggleWindow(win.dayOfWeek)}
                    aria-pressed={win.enabled}
                    className="flex items-center gap-2.5 min-h-[36px] text-left"
                  >
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center border shrink-0"
                      style={{
                        backgroundColor: win.enabled ? 'var(--accent)' : 'transparent',
                        borderColor: win.enabled ? 'var(--accent)' : 'var(--border-strong)',
                        color: 'var(--accent-fg)',
                      }}
                    >
                      {win.enabled && <Check size={12} strokeWidth={3} />}
                    </span>
                    <span className="text-[13.5px] font-semibold w-[74px]">
                      {DAY_NAMES_FULL[win.dayOfWeek]}
                    </span>
                  </button>

                  {win.enabled ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="time"
                        value={win.start}
                        aria-label={`Início em ${DAY_NAMES_FULL[win.dayOfWeek]}`}
                        onChange={(e) => changeWindowTime(win.dayOfWeek, 'start', e.target.value)}
                        className="rounded-[10px] px-2 py-1 text-[12.5px] tabular-nums border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      />
                      <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                        às
                      </span>
                      <input
                        type="time"
                        value={win.end}
                        aria-label={`Fim em ${DAY_NAMES_FULL[win.dayOfWeek]}`}
                        onChange={(e) => changeWindowTime(win.dayOfWeek, 'end', e.target.value)}
                        className="rounded-[10px] px-2 py-1 text-[12.5px] tabular-nums border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </div>
                  ) : (
                    <span className="text-[12px] pr-2" style={{ color: 'var(--text-muted)' }}>
                      Dia livre / pausa
                    </span>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
        </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
