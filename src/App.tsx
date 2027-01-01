/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { Activity, type ReactNode, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { createChatThreadSyncQueue, mergeLoadedChatMessages } from './utils/chatThreadSyncQueue';
import { AnimatePresence, LayoutGroup, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { Crown, Plug, WifiOff } from 'lucide-react';
import {
  META_EASE,
  ORION_STATUS_PILL,
  SPRING_SNAPPY,
} from './components/MotionPrimitives';
import {
  type TabDirection,
  buildTabTransitionMotionProps,
  resolveTabDirection,
} from './utils/tabNavigationHelpers';
import {
  canAutoAccessProtectedBackend,
  resetProtectedBackendAuthCache,
} from './services/apiClient';
import type {
  AppMutationOperation,
  AppState,
  Attribute,
  ChatActionPayload,
  ChatMessage,
  ChatMode,
  ChatThread,
  ColorToken,
  Difficulty,
  FreeWindow,
  GoogleCalendarEvent,
  GoogleCalendarSyncDiagnostics,
  Habit,
  IconKey,
  MemoryCategory,
  Mission,
  OrionMemory,
  Reward,
  SuggestedMission,
  SundayReview,
  TabId,
  ThemeId,
} from './types/meta';
import {
  FOCUS_BONUS_REWARD,
  HABIT_REWARD,
  calculateLevelProgress,
  formatDateISO,
  toggleHabitForDateInState,
  toggleMissionCompletionInState,
  validateBackupState,
} from './utils/metaEngine';
import { getRankSummary } from './utils/rankHelpers';
import { readInitialState, type InitialStateResult } from './utils/localStateRecovery';
import { reportCloudSyncFailures } from './utils/cloudSyncStatus';
import { executeCalendarActionOnce } from './utils/calendarActionExecution';
import {
  generateCustomICS,
  isBrokenCalendarMetadataTitle,
  isReadOnlyGoogleEventType,
} from './utils/calendarHelpers';
import {
  deriveChatTitle,
  mergeUniqueMemories,
  sanitizeFirestoreId,
} from './utils/orionMemoryHelpers';
import {
  type AppMutationResult,
  executeAppMutationsInState,
  upsertMissionsIdempotent,
} from './utils/orionAppActions';
import { buildScheduleDedupKey } from './utils/textHelpers';
import {
  STORAGE_KEY,
  buildOnboardingAttributes,
  buildOnboardingFreeWindows,
  createCleanSlateState,
  createNewUserInitialState,
} from './utils/seedData';
import {
  applyResolvedThemeToDocument,
  getSystemPrefersLight,
  isDarkResolvedTheme,
  rememberThemeVariantPreference,
  resolveTheme,
  resolveToggledThemeVariant,
  subscribeSystemThemeChange,
} from './utils/themeHelpers';
import { getProfessionById } from './utils/professionsData';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { useKeyboardOpen } from './hooks/useKeyboardOpen';
import type { PlannerMode } from './services/aiService';
import {
  type GoogleCalendarUser,
  addExtraGoogleAccount,
  connectWithExternalGoogleToken,
  createDirectGoogleCalendarEvent,
  deleteMissionFromGoogleCalendar,
  getAccessTokenForGoogleAccount,
  getPrimaryGoogleAccountEmail,
  getCalendarAccessToken,
  getPrimaryGoogleSessionHandle,
  initGoogleCalendarAuth,
  listUpcomingGoogleEventsWithDiagnostics,
  removeExtraGoogleAccount,
  signInWithGoogleCalendar,
  signOutGoogleCalendar,
  subscribeFirebaseUser,
  syncMissionToGoogleCalendar,
  tryRefreshGoogleAccessToken,
  updateDirectGoogleCalendarEvent,
} from './services/googleCalendarService';
import {
  appendChatMessageToCloud,
  deleteChatThreadFromCloud,
  deleteOrionMemoryFromCloud,
  loadChatMessagesFromCloud,
  saveOrionMemoryToCloud,
  subscribeOrionChatThreads,
  subscribeOrionMemories,
  updateChatThreadMetaInCloud,
} from './services/orionCloudService';
import { BottomNav, type BottomNavTarget } from './components/BottomNav';
import { HomeView } from './components/HomeView';
import { MissionModal } from './components/MissionModal';
import { hideNativeSplash, setupNativeBridge, syncNativeTheme, triggerDockHaptic } from './services/nativeBridge';
import { syncWidgetSnapshot } from './services/widgetSync';
import { syncNativeNotifications } from './services/nativeNotifications';
import {
  getSharedAppPersistenceBridge,
  type CloudOutboxDispatcher,
  type DurableCloudOutboxInput,
  type DurablePersistenceHealth,
} from './services/persistence/appPersistenceBridge';
import type { ProfessionPromptLaunchPayload } from './components/ProfileSettingsModal';
import type { OnboardingCompletionPayload } from './components/OnboardingFlow';
import { AttributeModal, HabitModal, RewardModal } from './components/EntityModals';

const ProfileSettingsModal = lazy(() =>
  import('./components/ProfileSettingsModal').then((m) => ({ default: m.ProfileSettingsModal })),
);
const ChatView = lazy(() =>
  import('./components/ChatView').then((m) => ({ default: m.ChatView })),
);

const RpgShopView = lazy(() =>
  import('./components/RpgShopView').then((m) => ({ default: m.RpgShopView })),
);
const WeekView = lazy(() =>
  import('./components/WeekView').then((m) => ({ default: m.WeekView })),
);
const InsightsView = lazy(() =>
  import('./components/InsightsView').then((m) => ({ default: m.InsightsView })),
);
const McpView = lazy(() =>
  import('./components/McpView').then((m) => ({ default: m.McpView })),
);
const V3ModulesHub = lazy(() =>
  import('./components/V3ModulesHub').then((m) => ({ default: m.V3ModulesHub })),
);
const IntegrationsWorkspace = lazy(() =>
  import('./components/spaces/IntegrationsWorkspace').then((m) => ({
    default: m.IntegrationsWorkspace,
  })),
);
const V3CommandOverlay = lazy(() =>
  import('./components/V3CommandOverlay').then((m) => ({ default: m.V3CommandOverlay })),
);
const CommandCenterView = lazy(() =>
  import('./components/CommandCenterView').then((m) => ({ default: m.CommandCenterView })),
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })),
);
const SpacesLauncher = lazy(() =>
  import('./components/spaces/SpacesLauncher').then((m) => ({ default: m.SpacesLauncher })),
);
const FinanceWorkspace = lazy(() =>
  import('./components/spaces/FinanceWorkspace').then((m) => ({ default: m.FinanceWorkspace })),
);
const StudyWorkspace = lazy(() =>
  import('./components/spaces/StudyWorkspace').then((m) => ({ default: m.StudyWorkspace })),
);
const DevWorkspace = lazy(() =>
  import('./components/spaces/DevWorkspace').then((m) => ({ default: m.DevWorkspace })),
);
const BusinessWorkspace = lazy(() =>
  import('./components/spaces/BusinessWorkspace').then((m) => ({ default: m.BusinessWorkspace })),
);
const HealthWorkspace = lazy(() =>
  import('./components/spaces/HealthWorkspace').then((m) => ({ default: m.HealthWorkspace })),
);
const ObjectivesWorkspace = lazy(() =>
  import('./components/spaces/ObjectivesWorkspace').then((m) => ({ default: m.ObjectivesWorkspace })),
);
const OrionDiscoveryView = lazy(() =>
  import('./components/spaces/OrionDiscoveryView').then((m) => ({ default: m.OrionDiscoveryView })),
);
import {
  DEFAULT_FAVORITE_SPACES,
  type SpaceId,
} from './components/spaces/WorkspaceShell';
const OnboardingFlow = lazy(() =>
  import('./components/OnboardingFlow').then((m) => ({ default: m.OnboardingFlow })),
);
const AIPlannerModal = lazy(() =>
  import('./components/AIPlannerModal').then((m) => ({ default: m.AIPlannerModal })),
);
const CalendarSyncModal = lazy(() =>
  import('./components/CalendarSyncModal').then((m) => ({ default: m.CalendarSyncModal })),
);
const FocusModeModal = lazy(() =>
  import('./components/FocusModeModal').then((m) => ({ default: m.FocusModeModal })),
);
const WhatsAppConnectModal = lazy(() =>
  import('./components/WhatsAppConnectModal').then((m) => ({ default: m.WhatsAppConnectModal })),
);
import { fetchWhatsAppStatus } from './services/whatsappService';
import { getCalendarAgenda } from './services/integrationsApi';
import {
  McpApiError,
  type McpClientPendingOp,
  buildMcpWorkspacePayload,
  reconcileMcpPendingOps,
  syncMcpWorkspace,
} from './services/mcpService';

function makeId(prefix: string): string {
  return sanitizeFirestoreId(
    `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    prefix,
  );
}

type ExportDeliveryMethod = 'native-share' | 'web-share' | 'download' | 'cancelled';

interface MetaNativeSharePlugin {
  shareTextFile?: (options: {
    filename: string;
    mimeType: string;
    content: string;
    title?: string;
  }) => Promise<unknown>;
}

function triggerBlobDownload(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function exportTextFile(params: {
  filename: string;
  mimeType: string;
  content: string;
  title: string;
}): Promise<ExportDeliveryMethod> {
  const { filename, mimeType, content, title } = params;

  // Keep web/desktop/Playwright Blob <a download> 100% synchronous and identical
  if (!Capacitor.isNativePlatform()) {
    triggerBlobDownload(filename, mimeType, content);
    return 'download';
  }

  // 1. Forward-compatible M2 Kotlin plugin hook (MetaNativePlugin.shareTextFile)
  try {
    const capGlobal = (
      globalThis as unknown as {
        Capacitor?: { Plugins?: { MetaNative?: MetaNativeSharePlugin } };
      }
    ).Capacitor;
    const nativeShare = capGlobal?.Plugins?.MetaNative?.shareTextFile;
    if (typeof nativeShare === 'function') {
      await nativeShare({ filename, mimeType, content, title });
      return 'native-share';
    }
  } catch (err) {
    if (err instanceof Error && /cancel/i.test(err.message)) {
      return 'cancelled';
    }
    // Fall through to Web Share API / Blob fallback
  }

  // 2. Web Share API fallback inside Android WebView
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      if (typeof File !== 'undefined') {
        const file = new File([content], filename, { type: mimeType });
        const canShareFiles =
          typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
        if (canShareFiles) {
          await navigator.share({ title, files: [file] });
          return 'web-share';
        }
      }
      await navigator.share({ title, text: content });
      return 'web-share';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to Blob download fallback
    }
  }

  // 3. Final fallback
  triggerBlobDownload(filename, mimeType, content);
  return 'download';
}

function normalizeMemoryContent(content: string): string {
  return content
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function createEmptyThread(initialMessages: ChatMessage[] = []): ChatThread {
  const nowISO = new Date().toISOString();
  return {
    id: makeId('chat'),
    title: deriveChatTitle(initialMessages, 'Nova conversa'),
    mode: initialMessages[initialMessages.length - 1]?.mode || 'geral',
    messages: initialMessages,
    createdAt: nowISO,
    updatedAt: nowISO,
  };
}

function normalizeStateWithThreads(raw: AppState): AppState {
  if (Array.isArray(raw.chatThreads) && raw.chatThreads.length > 0) {
    const activeExists = raw.chatThreads.some((t) => t.id === raw.activeChatId);
    return {
      ...raw,
      activeChatId: activeExists ? raw.activeChatId : raw.chatThreads[0].id,
      orionMemories: Array.isArray(raw.orionMemories) ? raw.orionMemories : [],
    };
  }
  const initialThread = createEmptyThread(raw.chatMessages || []);
  return {
    ...raw,
    chatThreads: [initialThread],
    activeChatId: initialThread.id,
    orionMemories: Array.isArray(raw.orionMemories) ? raw.orionMemories : [],
  };
}

function RetainedTab({
  visible,
  direction,
  prewarm = false,
  children,
}: {
  visible: boolean;
  direction: TabDirection;
  prewarm?: boolean;
  children: ReactNode;
}) {
  // Use refs instead of calling setState during render (avoids an extra synchronous
  // re-render on the critical frame of every tab switch).
  const visitedRef = useRef(visible || prewarm);
  const hasBeenHiddenRef = useRef(!visible);
  if (visible || prewarm) visitedRef.current = true;
  if (!visible) hasBeenHiddenRef.current = true;
  if (!visitedRef.current) return null;

  // Activity preserves the view state and DOM while cleaning up effects when hidden.
  return (
    <Activity mode={visible ? 'visible' : 'hidden'}>
      <div
        className={visible && hasBeenHiddenRef.current ? 'meta-tab-entrance' : undefined}
        data-tab-direction={visible ? direction : undefined}
      >
        {children}
      </div>
    </Activity>
  );
}

export default function App() {
  const [initial, setInitial] = useState<InitialStateResult>(() => {
    try {
      return readInitialState(window.localStorage);
    } catch {
      return { status: 'recovery', raw: null, reason: 'unavailable' };
    }
  });

  if (initial.status === 'recovery') {
    return (
      <main style={{ maxWidth: 600, margin: '4rem auto', padding: '1.5rem', fontFamily: 'sans-serif' }}>
        <h1>Não foi possível abrir seus dados</h1>
        <p role="alert">
          {initial.reason === 'legacy'
            ? 'Encontramos dados de uma versão anterior. Eles foram preservados e precisam de uma migração segura.'
            : initial.reason === 'invalid'
              ? 'Os dados locais estão inválidos ou incompletos. O original foi preservado e não será substituído.'
              : 'O armazenamento local está indisponível. Verifique as permissões e tente novamente.'}
        </p>
        {initial.raw !== null && (
          <button type="button" onClick={() => triggerBlobDownload('meta-dados-recuperacao.json', 'application/json', initial.raw!)}>
            Baixar dados originais
          </button>
        )}{' '}
        <button type="button" onClick={() => {
          try { setInitial(readInitialState(window.localStorage)); }
          catch { setInitial({ status: 'recovery', raw: null, reason: 'unavailable' }); }
        }}>
          Tentar novamente
        </button>
      </main>
    );
  }
  return <MetaApp initialState={initial.state} />;
}

function MetaApp({ initialState }: { initialState: AppState }) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [state, setState] = useState<AppState>(() => normalizeStateWithThreads(initialState));
  const [storageWriteFailed, setStorageWriteFailed] = useState(false);
  const [cloudSyncFailed, setCloudSyncFailed] = useState(false);
  const [persistenceHealth, setPersistenceHealth] = useState<DurablePersistenceHealth | null>(null);
  const [durableHydrated, setDurableHydrated] = useState(false);
  const hadLocalStorageOnBootRef = useRef<boolean>(
    (() => {
      try {
        return typeof window !== 'undefined' && Boolean(window.localStorage.getItem(STORAGE_KEY));
      } catch {
        return false;
      }
    })(),
  );
  const persistenceBridgeRef = useRef(getSharedAppPersistenceBridge());
  const stagedOutboxOpsRef = useRef<DurableCloudOutboxInput[]>([]);
  const latestCloudUidRef = useRef<string | null>(null);
  const [threadSyncRevision, setThreadSyncRevision] = useState(0);
  const threadSyncQueue = useRef<ReturnType<typeof createChatThreadSyncQueue> | null>(null);
  if (!threadSyncQueue.current) {
    threadSyncQueue.current = createChatThreadSyncQueue({
      updateMeta: updateChatThreadMetaInCloud,
      appendMessage: appendChatMessageToCloud,
      onFailure: () => setCloudSyncFailed(true),
    });
  }
  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [chatVisited, setChatVisited] = useState(false);
  const [v3HubOpen, setV3HubOpen] = useState(false);
  const [v3HubTab, setV3HubTab] = useState<'finance' | 'study' | 'dev' | 'business' | 'health' | 'objectives' | 'integrations'>('integrations');
  const [v3OverlayOpen, setV3OverlayOpen] = useState(false);
  const [v3OverlayTab, setV3OverlayTab] = useState<'discovery' | 'rpg' | 'command'>('rpg');
  const [commandCenterOpen, setCommandCenterOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [spacesLauncherOpen, setSpacesLauncherOpen] = useState(false);
  const [activeSpace, setActiveSpace] = useState<SpaceId | null>(null);
  const [discoveryInitialTab, setDiscoveryInitialTab] = useState<'guided' | 'library' | 'research'>('guided');
  const orionReturnTabRef = useRef<TabId>('home');
  const [favoriteSpaces, setFavoriteSpaces] = useState<SpaceId[]>(() => {
    try {
      const raw = window.localStorage.getItem('meta_favorite_spaces_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as SpaceId[];
        }
      }
    } catch {
      // ignore invalid UI preference
    }
    return DEFAULT_FAVORITE_SPACES;
  });

  const handleToggleFavoriteSpace = useCallback((space: SpaceId) => {
    setFavoriteSpaces((prev) => {
      const next = prev.includes(space) ? prev.filter((id) => id !== space) : [...prev, space];
      try {
        window.localStorage.setItem('meta_favorite_spaces_v1', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const clearV3Hash = useCallback(() => {
    if (window.location.hash.startsWith('#v3-')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const closeAllV3Surfaces = useCallback(() => {
    setCommandCenterOpen(false);
    setSpacesLauncherOpen(false);
    setActiveSpace(null);
    setV3HubOpen(false);
    setV3OverlayOpen(false);
  }, []);

  const navigateToSpace = useCallback((space: SpaceId) => {
    window.location.hash = `#v3-${space}`;
  }, []);

  const openSpacesLauncher = useCallback(() => {
    closeAllV3Surfaces();
    clearV3Hash();
    setSpacesLauncherOpen(true);
  }, [closeAllV3Surfaces, clearV3Hash]);

  const handleOrionBack = useCallback(() => {
    const target = orionReturnTabRef.current || 'home';
    orionReturnTabRef.current = 'home';
    void triggerDockHaptic();
    setTabDirection(resolveTabDirection('chat', target));
    setActiveTab(target);
  }, []);

  useEffect(() => {
    if (activeTab === 'chat') setChatVisited(true);
  }, [activeTab]);

  // Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    const syncHash = () => {
      // OAuth callbacks append query params to the hash (#v3-integrations?oauth=...);
      // route on the path portion and let the Integration Hub read the result.
      const hash = window.location.hash.split('?')[0].toLowerCase();
      const spaceMap: Record<string, SpaceId> = {
        '#v3-finance': 'finance',
        '#v3-study': 'study',
        '#v3-dev': 'dev',
        '#v3-business': 'business',
        '#v3-health': 'health',
        '#v3-objectives': 'objectives',
        '#v3-discovery': 'discovery',
      };

      if (hash === '#v3-command') {
        closeAllV3Surfaces();
        setCommandCenterOpen(true);
      } else if (hash === '#v3-spaces' || hash === '#v3-hub') {
        closeAllV3Surfaces();
        setSpacesLauncherOpen(true);
      } else if (hash === '#v3-library') {
        closeAllV3Surfaces();
        setDiscoveryInitialTab('library');
        setActiveSpace('discovery');
      } else if (spaceMap[hash]) {
        closeAllV3Surfaces();
        if (spaceMap[hash] === 'discovery') setDiscoveryInitialTab('guided');
        setActiveSpace(spaceMap[hash]);
      } else if (hash === '#v3-rpg') {
        closeAllV3Surfaces();
        setV3OverlayTab('rpg');
        setV3OverlayOpen(true);
      } else if (hash === '#v3-integrations') {
        closeAllV3Surfaces();
        setV3HubTab('integrations');
        setV3HubOpen(true);
      } else if (!hash.startsWith('#v3-')) {
        closeAllV3Surfaces();
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, [closeAllV3Surfaces]);
  const pendingShopScroll = useRef(false);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [tabDirection, setTabDirection] = useState<TabDirection>(0);
  const [tabsPrewarmed, setTabsPrewarmed] = useState(false);

  // Pre-warm lightweight dock tabs during idle time after first paint so the
  // very first tap on RPG / Semana / Insights never pays a synchronous mount spike.
  useEffect(() => {
    if (tabsPrewarmed || typeof window === 'undefined') return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => setTabsPrewarmed(true), { timeout: 1200 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => setTabsPrewarmed(true), 450);
    return () => window.clearTimeout(timer);
  }, [tabsPrewarmed]);
  const [now, setNow] = useState<Date>(() => new Date());
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [levelUpBanner, setLevelUpBanner] = useState<{
    level: number;
    rankName: string;
    rankColor: string;
    isRankUp: boolean;
  } | null>(null);
  const levelUpTimerRef = useRef<number | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const isOnline = useOnlineStatus();
  const isKeyboardOpen = useKeyboardOpen();
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() =>
    getSystemPrefersLight(),
  );
  const [replayOnboardingOpen, setReplayOnboardingOpen] = useState(false);
  const [onboardingPreviewTheme, setOnboardingPreviewTheme] = useState<ThemeId | null>(null);

  // Modals state
  const [missionModalOpen, setMissionModalOpen] = useState(false);
  const [editingMission, setEditingMission] = useState<Mission | null>(null);
  const [missionDefaultDate, setMissionDefaultDate] = useState<string>(() =>
    formatDateISO(new Date()),
  );

  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiInitialMode, setAiInitialMode] = useState<PlannerMode>('goal');

  const [focusModalOpen, setFocusModalOpen] = useState(false);
  const [focusInitialMission, setFocusInitialMission] = useState<Mission | undefined>(undefined);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileSection, setProfileSection] = useState<'general' | 'professions' | 'windows'>(
    'general',
  );

  const [attrModalOpen, setAttrModalOpen] = useState(false);
  const [editingAttr, setEditingAttr] = useState<Attribute | null>(null);

  const [rewardModalOpen, setRewardModalOpen] = useState(false);
  const [habitModalOpen, setHabitModalOpen] = useState(false);

  // Google Calendar + Firebase Cloud state (OAuth token kept strictly in memory)
  const [calendarModalOpen, setCalendarModalOpen] = useState(false);
  const [googleUser, setGoogleUser] = useState<GoogleCalendarUser | null>(null);
  const [cloudUser, setCloudUser] = useState<GoogleCalendarUser | null>(null);
  latestCloudUidRef.current = cloudUser?.uid || null;

  const cloudOutboxDispatcherRef = useRef<CloudOutboxDispatcher>({
    updateChatThreadMeta: updateChatThreadMetaInCloud,
    appendChatMessage: appendChatMessageToCloud,
    deleteChatThread: deleteChatThreadFromCloud,
    saveOrionMemory: saveOrionMemoryToCloud,
    deleteOrionMemory: deleteOrionMemoryFromCloud,
  });

  const drainDurableOutboxForActiveAccount = async (explicitUid?: string | null) => {
    const uid = explicitUid ?? latestCloudUidRef.current;
    if (!uid) {
      const health = await persistenceBridgeRef.current.getHealth(null, storageWriteFailed);
      setPersistenceHealth(health);
      return;
    }
    const { result, health } = await persistenceBridgeRef.current.drainCloudOutbox({
      accountId: uid,
      getActiveAccountId: () => latestCloudUidRef.current,
      dispatcher: cloudOutboxDispatcherRef.current,
    });
    setPersistenceHealth(health);
    if (result.failed > 0 || health.deadLetterCount > 0) {
      setCloudSyncFailed(true);
    } else if (health.pendingOutboxCount === 0 && health.deadLetterCount === 0) {
      setCloudSyncFailed(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const hydrated = await persistenceBridgeRef.current.hydrateForAccount({
        accountId: cloudUser?.uid || null,
      });
      if (cancelled) return;
      if (hydrated.snapshotState && !hadLocalStorageOnBootRef.current) {
        hadLocalStorageOnBootRef.current = true;
        setState(normalizeStateWithThreads(hydrated.snapshotState));
      }
      setPersistenceHealth(hydrated.health);
      if (hydrated.health.quotaExceeded) {
        setStorageWriteFailed(true);
      }
      setDurableHydrated(true);
      if (cloudUser?.uid && hydrated.health.pendingOutboxCount > 0) {
        await drainDurableOutboxForActiveAccount(cloudUser.uid);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cloudUser?.uid]);

  useEffect(() => {
    const queue = threadSyncQueue.current;
    queue?.setActiveUser(cloudUser?.uid || null);
    return () => queue?.setActiveUser(null);
  }, [cloudUser?.uid]);
  useEffect(() => {
    if (cloudUser?.uid) void threadSyncQueue.current?.drain(state.chatThreads || []);
  }, [cloudUser?.uid, state.chatThreads, threadSyncRevision]);
  useEffect(() => {
    const retry = () => {
      if (cloudUser?.uid) {
        setThreadSyncRevision((value) => value + 1);
        void drainDurableOutboxForActiveAccount(cloudUser.uid);
      }
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [cloudUser?.uid]);
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);
  const [integrationCalendarEvents, setIntegrationCalendarEvents] = useState<GoogleCalendarEvent[]>([]);
  const [googleCalendarDiagnostics, setGoogleCalendarDiagnostics] =
    useState<GoogleCalendarSyncDiagnostics | null>(null);
  const [loadingGoogleEvents, setLoadingGoogleEvents] = useState(false);
  const [syncingCalendar, setSyncingCalendar] = useState(false);
  const [calendarAuthError, setCalendarAuthError] = useState<string | null>(null);
  const [pendingSyncMissions, setPendingSyncMissions] = useState<Mission[] | null>(null);
  const [alwaysAllowCalendarWrites, setAlwaysAllowCalendarWrites] = useState(false);
  const [alwaysAllowAppEdits, setAlwaysAllowAppEdits] = useState(false);
  const loadedGoogleTokenRef = useRef<string | null>(null);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);
  const [whatsappConnectedLabel, setWhatsappConnectedLabel] = useState<string | null>(null);
  const [pendingMcpApprovals, setPendingMcpApprovals] = useState<number>(0);
  const mcpSyncInFlightRef = useRef(false);
  const mcpAuthBlockedRef = useRef(false);
  const pendingMcpAckIdsRef = useRef<Set<string>>(new Set());
  // Server-synced Google Calendar agenda (Integration Engine) feeds Home + Week without duplicating
  // the legacy client-side sync flow. Content is displayed as external data only.
  useEffect(() => {
    let cancelled = false;
    const partsInZone = (iso: string, timeZone: string) => {
      try {
        const dtf = new Intl.DateTimeFormat('en-CA', {
          timeZone: timeZone || 'America/Sao_Paulo',
          year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        });
        const p: Record<string, string> = {};
        for (const part of dtf.formatToParts(new Date(iso))) if (part.type !== 'literal') p[part.type] = part.value;
        return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
      } catch {
        return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
      }
    };
    void getCalendarAgenda(30)
      .then((res) => {
        if (cancelled || !res.connected) return;
        const tz = res.timeZone || 'America/Sao_Paulo';
        const mapped: GoogleCalendarEvent[] = res.events
          .filter((ev) => ev.status !== 'cancelled')
          .map((ev) => {
            const start = partsInZone(ev.startIso, ev.timeZone || tz);
            const end = partsInZone(ev.endIso, ev.timeZone || tz);
            return {
              id: `int_${ev.calendarId}_${ev.eventId}`,
              summary: ev.summary,
              date: ev.allDay ? ev.startIso.slice(0, 10) : start.date,
              startTime: ev.allDay ? undefined : start.time,
              endTime: ev.allDay ? undefined : end.time,
              allDay: ev.allDay,
              htmlLink: ev.htmlLink,
              description: ev.description,
              location: ev.location,
              calendarId: ev.calendarId,
              calendarName: 'Google Calendar (Integração)',
              calendarPrimary: false,
              fromMeta: false,
              canEdit: false,
              eventType: ev.recurringEventId ? 'recurring' : 'default',
            };
          })
          .slice(0, 80);
        setIntegrationCalendarEvents(mapped);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const latestGoogleEventsRef = useRef<GoogleCalendarEvent[]>(googleEvents);
  latestGoogleEventsRef.current = googleEvents;
  const latestGoogleUserRef = useRef<GoogleCalendarUser | null>(googleUser);
  latestGoogleUserRef.current = googleUser;

  useEffect(() => {
    if (!profileModalOpen) return;
    let cancelled = false;
    void (async () => {
      if (!(await canAutoAccessProtectedBackend()) || cancelled) return;
      try {
        const s = await fetchWhatsAppStatus();
        if (cancelled) return;
        if (s.status === 'connected') {
          setWhatsappConnectedLabel(s.name || s.phoneNumber || 'Ativo');
        } else {
          setWhatsappConnectedLabel(null);
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileModalOpen]);

  const todayStr = formatDateISO(now);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  };

  const checkAndTriggerLevelUp = (prevXp: number, nextXp: number) => {
    const prevLvl = calculateLevelProgress(prevXp).level;
    const nextLvl = calculateLevelProgress(nextXp).level;
    if (nextLvl <= prevLvl) return;
    const prevRank = getRankSummary(prevLvl).current;
    const nextRank = getRankSummary(nextLvl).current;
    setLevelUpBanner({
      level: nextLvl,
      rankName: nextRank.name,
      rankColor: nextRank.primary,
      isRankUp: nextRank.id !== prevRank.id,
    });
    if (levelUpTimerRef.current) window.clearTimeout(levelUpTimerRef.current);
    levelUpTimerRef.current = window.setTimeout(() => setLevelUpBanner(null), 4200);
  };

  // Persist state transactionally to IndexedDB (+ staged durable outbox) and best-effort localStorage mirror
  useEffect(() => {
    if (!durableHydrated) return;
    const outboxBatch = stagedOutboxOpsRef.current.splice(0, stagedOutboxOpsRef.current.length);
    const activeUid = latestCloudUidRef.current;
    let cancelled = false;

    void (async () => {
      const committed = await persistenceBridgeRef.current.commitStateAndOutbox({
        accountId: activeUid,
        state,
        outboxOps: outboxBatch,
      });
      if (cancelled) return;
      setPersistenceHealth(committed.health);
      if (!committed.ok) {
        setStorageWriteFailed(true);
      } else {
        setStorageWriteFailed(false);
        if (activeUid && outboxBatch.length > 0) {
          await drainDurableOutboxForActiveAccount(activeUid);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state, durableHydrated]);

  const showOnboarding = state.onboardingCompleted === false || replayOnboardingOpen;
  const effectiveTheme = showOnboarding
    ? (onboardingPreviewTheme ?? state.profile.theme)
    : state.profile.theme;
  const resolvedTheme = resolveTheme(effectiveTheme, systemPrefersLight);
  const isDarkMode = isDarkResolvedTheme(resolvedTheme);

  useEffect(() => {
    if (state.profile.theme && state.profile.theme !== 'system') {
      rememberThemeVariantPreference(resolvedTheme);
    }
  }, [state.profile.theme, resolvedTheme]);

  // Listen live to OS prefers-color-scheme changes
  useEffect(() => {
    return subscribeSystemThemeChange((prefersLight) => {
      setSystemPrefersLight(prefersLight);
    });
  }, []);

  // Sync theme attribute & theme-color meta tag
  useEffect(() => {
    applyResolvedThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  // Native (Capacitor) status bar sync, splash hide, widget snapshot, deep links & back button
  useEffect(() => {
    void syncNativeTheme(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    void hideNativeSplash();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void syncWidgetSnapshot(state, { focusActive: focusModalOpen, focusLabel: focusInitialMission?.title });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [state, focusModalOpen, focusInitialMission]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void syncNativeNotifications(state);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    state.missions,
    state.profile.notificationsEnabled,
    state.profile.missionReminderLeadMinutes,
    state.profile.weeklyReviewReminderEnabled,
  ]);

  useEffect(() => {
    const root = document.documentElement;
    const blockingModalOpen =
      focusModalOpen ||
      aiModalOpen ||
      missionModalOpen ||
      profileModalOpen ||
      attrModalOpen ||
      rewardModalOpen ||
      habitModalOpen ||
      calendarModalOpen ||
      whatsappModalOpen ||
      commandPaletteOpen ||
      replayOnboardingOpen;
    root.dataset.metaModalOpen = blockingModalOpen ? 'true' : 'false';
    return () => {
      delete root.dataset.metaModalOpen;
    };
  }, [
    focusModalOpen,
    aiModalOpen,
    missionModalOpen,
    profileModalOpen,
    attrModalOpen,
    rewardModalOpen,
    habitModalOpen,
    calendarModalOpen,
    whatsappModalOpen,
    commandPaletteOpen,
    replayOnboardingOpen,
  ]);

  const nativeBackRef = useRef<() => boolean>(() => false);
  nativeBackRef.current = () => {
    const closers: Array<[boolean, () => void]> = [
      [commandPaletteOpen, () => setCommandPaletteOpen(false)],
      [focusModalOpen, () => setFocusModalOpen(false)],
      [aiModalOpen, () => setAiModalOpen(false)],
      [missionModalOpen, () => setMissionModalOpen(false)],
      [profileModalOpen, () => setProfileModalOpen(false)],
      [attrModalOpen, () => setAttrModalOpen(false)],
      [rewardModalOpen, () => setRewardModalOpen(false)],
      [habitModalOpen, () => setHabitModalOpen(false)],
      [whatsappModalOpen, () => setWhatsappModalOpen(false)],
      [calendarModalOpen, () => setCalendarModalOpen(false)],
    ];
    const open = closers.find(([isOpen]) => isOpen);
    if (open) {
      open[1]();
      return true;
    }
    if (typeof document !== 'undefined' && document.documentElement.dataset.metaSheetOpen === 'true') {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return true;
    }
    if (activeTab === 'chat') {
      handleOrionBack();
      return true;
    }
    if (commandCenterOpen) {
      setCommandCenterOpen(false);
      clearV3Hash();
      return true;
    }
    if (activeSpace) {
      openSpacesLauncher();
      return true;
    }
    if (spacesLauncherOpen) {
      setSpacesLauncherOpen(false);
      clearV3Hash();
      return true;
    }
    if (v3HubOpen) {
      setV3HubOpen(false);
      clearV3Hash();
      return true;
    }
    if (v3OverlayOpen) {
      setV3OverlayOpen(false);
      clearV3Hash();
      return true;
    }
    if (activeTab !== 'home') {
      setActiveTab('home');
      return true;
    }
    return false;
  };
  const nativeStateRef = useRef(state);
  nativeStateRef.current = state;
  const redeemGuardRef = useRef<{ coinsSnapshot: number; spentInTick: number }>({
    coinsSnapshot: state.coins,
    spentInTick: 0,
  });
  redeemGuardRef.current.coinsSnapshot = state.coins;
  redeemGuardRef.current.spentInTick = 0;
  const refreshGoogleEventsRef = useRef<() => Promise<unknown>>(async () => []);

  useEffect(() => {
    return setupNativeBridge({
      onBack: () => nativeBackRef.current(),
      onDeepLink: (link) => {
        if (link.kind === 'focus') {
          setFocusInitialMission(
            link.missionId ? nativeStateRef.current.missions.find((m) => m.id === link.missionId) : undefined,
          );
          setFocusModalOpen(true);
        } else if (link.kind === 'insights') {
          setActiveTab('insights');
        } else {
          setActiveTab('home');
        }
      },
    });
  }, []);

  const applyMcpPendingOps = useCallback((ops: McpClientPendingOp[]) => {
    if (!Array.isArray(ops) || ops.length === 0) return;
    const preview = reconcileMcpPendingOps(nativeStateRef.current, ops);
    for (const id of preview.appliedOpIds) {
      pendingMcpAckIdsRef.current.add(id);
    }
    if (preview.changed) {
      setState((prev) => reconcileMcpPendingOps(prev, ops).nextState);
    }
    if (preview.calendarRefreshNeeded && (latestGoogleUserRef.current || getCalendarAccessToken())) {
      void refreshGoogleEventsRef.current();
    }
  }, []);

  const syncWorkspaceWithMcp = useCallback(async (options?: { force?: boolean }) => {
    if (!isOnline || mcpSyncInFlightRef.current) return;
    if (options?.force) {
      resetProtectedBackendAuthCache();
      mcpAuthBlockedRef.current = false;
    } else if (mcpAuthBlockedRef.current) {
      return;
    }
    mcpSyncInFlightRef.current = true;
    try {
      const canAccess = await canAutoAccessProtectedBackend();
      if (!canAccess) {
        mcpAuthBlockedRef.current = true;
        return;
      }
      const ackIds = Array.from(pendingMcpAckIdsRef.current);
      const payload = buildMcpWorkspacePayload(nativeStateRef.current, {
        calendarEvents: latestGoogleEventsRef.current,
        googleConnected: Boolean(latestGoogleUserRef.current),
        googleUserEmail: latestGoogleUserRef.current?.email,
        googleSessionHandle: getPrimaryGoogleSessionHandle(),
      });
      const res = await syncMcpWorkspace(payload, ackIds);
      mcpAuthBlockedRef.current = false;
      for (const id of ackIds) {
        pendingMcpAckIdsRef.current.delete(id);
      }
      setPendingMcpApprovals(res.pendingApprovalsCount);
      if (Array.isArray(res.pendingClientOps) && res.pendingClientOps.length > 0) {
        applyMcpPendingOps(res.pendingClientOps);
      }
    } catch (err) {
      if (err instanceof McpApiError && (err.status === 401 || err.status === 403)) {
        mcpAuthBlockedRef.current = true;
      }
      // Silent background sync failure when backend is unreachable or requires API key
    } finally {
      mcpSyncInFlightRef.current = false;
    }
  }, [applyMcpPendingOps, isOnline]);

  // Debounced sync to Remote MCP Server whenever workspace or Google events change
  useEffect(() => {
    if (!isOnline || showOnboarding) return;
    const timer = window.setTimeout(() => {
      void syncWorkspaceWithMcp();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [state, googleEvents, googleUser, isOnline, showOnboarding, syncWorkspaceWithMcp]);

  // Periodic background poll for incoming MCP HITL approval requests while visible
  useEffect(() => {
    if (!isOnline || showOnboarding) return;
    const handleFocus = () => {
      void syncWorkspaceWithMcp();
    };
    window.addEventListener('focus', handleFocus);
    const intervalId = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void syncWorkspaceWithMcp();
      }
    }, 15_000);
    return () => {
      window.removeEventListener('focus', handleFocus);
      window.clearInterval(intervalId);
    };
  }, [isOnline, showOnboarding, syncWorkspaceWithMcp]);

  // Listen for Google Calendar token state + Firebase Auth user (for Firestore cloud memory & chats)
  useEffect(() => {
    const unsubCal = initGoogleCalendarAuth(
      (user, token) => {
        setGoogleUser(user);
        setCalendarAuthError(null);
        if (token && loadedGoogleTokenRef.current !== token) {
          loadedGoogleTokenRef.current = token;
          void listUpcomingGoogleEventsWithDiagnostics(token, {
            daysBack: 30,
            daysAhead: 30,
            primaryAccountEmail: user.email,
          })
            .then(({ events, diagnostics }) => {
              setGoogleEvents(events);
              setGoogleCalendarDiagnostics(diagnostics);
            })
            .catch(() => {
              // Keep connected user state; user can refresh manually in CalendarSyncModal
            });
        }
      },
      () => {
        loadedGoogleTokenRef.current = null;
        setGoogleUser(null);
        setGoogleEvents([]);
        setGoogleCalendarDiagnostics(null);
        setAlwaysAllowCalendarWrites(false);
      },
    );
    const unsubUser = subscribeFirebaseUser((user) => {
      setCloudUser(user);
    });
    return () => {
      unsubCal();
      unsubUser();
    };
  }, []);

  // Subscribe to Firestore real-time Orion memories & chat threads when authenticated
  useEffect(() => {
    if (!cloudUser?.uid) return;
    const uid = cloudUser.uid;
    let unsubMemories: (() => void) | undefined;
    let unsubThreads: (() => void) | undefined;

    try {
      unsubMemories = subscribeOrionMemories(uid, (cloudMemories) => {
        setState((prev) => {
          if (cloudMemories.length === 0 && (prev.orionMemories || []).length > 0) {
            return prev;
          }
          const byId = new Map<string, OrionMemory>();
          cloudMemories.forEach((m) => byId.set(m.id, m));
          (prev.orionMemories || []).forEach((m) => {
            if (!byId.has(m.id)) byId.set(m.id, m);
          });
          return {
            ...prev,
            orionMemories: Array.from(byId.values())
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
          };
        });
      }, () => setCloudSyncFailed(true));

      unsubThreads = subscribeOrionChatThreads(uid, (cloudThreads) => {
        if (cloudThreads.length === 0) return;
        setState((prev) => {
          const existingMap = new Map((prev.chatThreads || []).map((t) => [t.id, t]));
          const merged: ChatThread[] = cloudThreads.map((ct) => {
            const local = existingMap.get(ct.id);
            return {
              id: ct.id,
              title: ct.title,
              mode: ct.mode,
              messages: local?.messages || [],
              createdAt: ct.createdAt,
              updatedAt: ct.updatedAt,
            };
          });
          // Keep any local unsynced threads too
          (prev.chatThreads || []).forEach((lt) => {
            if (!merged.some((m) => m.id === lt.id)) {
              merged.push(lt);
            }
          });
          merged.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          return {
            ...prev,
            chatThreads: merged,
            activeChatId: prev.activeChatId || merged[0]?.id,
          };
        });
      }, () => setCloudSyncFailed(true));
    } catch {
      setCloudSyncFailed(true);
    }

    return () => {
      unsubMemories?.();
      unsubThreads?.();
    };
  }, [cloudUser?.uid]);

  // Live clock + scheduled reminder checker (every 60s)
  useEffect(() => {
    const checkReminders = () => {
      const current = new Date();
      setNow(current);
      if (!state.profile.notificationsEnabled) return;
      const leadMin = state.profile.missionReminderLeadMinutes ?? 0;
      const targetTime = new Date(current.getTime() + leadMin * 60_000);
      const targetDate = formatDateISO(targetTime);
      const targetHHMM = `${String(targetTime.getHours()).padStart(2, '0')}:${String(targetTime.getMinutes()).padStart(2, '0')}`;
      state.missions.forEach((m) => {
        if (
          !m.completed &&
          m.reminder &&
          m.date === targetDate &&
          m.time === targetHHMM &&
          !notifiedIdsRef.current.has(m.id)
        ) {
          notifiedIdsRef.current.add(m.id);
          const cleanTitle =
            leadMin > 0 ? `${m.title} começa em ${leadMin} min` : `Lembrete agora: ${m.title}`;
          showToast(cleanTitle);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(leadMin > 0 ? cleanTitle : 'META · Hora da missão', {
              body: leadMin > 0 ? `Bloco às ${m.time}` : m.title,
            });
          }
        }
      });
    };

    const id = window.setInterval(checkReminders, 60_000);
    return () => window.clearInterval(id);
  }, [state.missions, state.profile.notificationsEnabled]);

  // Handlers
  const handleToggleMission = (missionId: string) => {
    const { nextState, deltaXp, deltaCoins, completedNow } = toggleMissionCompletionInState(
      state,
      missionId,
      new Date().toISOString(),
    );
    setState(nextState);
    if (completedNow) {
      showToast(`+${deltaXp} XP · +${deltaCoins} moedas`);
      checkAndTriggerLevelUp(state.totalXp, nextState.totalXp);
    } else {
      showToast('Missão marcada como pendente');
    }
  };

  const handleSaveMission = (
    data: Omit<Mission, 'id' | 'completed' | 'completedAt'>,
    existingId?: string,
    options?: { syncToGoogleCalendar?: boolean },
  ) => {
    if (existingId) {
      setState((prev) => ({
        ...prev,
        missions: prev.missions.map((m) => (m.id === existingId ? { ...m, ...data } : m)),
      }));
      showToast('Missão atualizada');
    } else {
      const created: Mission = {
        ...data,
        id: makeId('m'),
        completed: false,
      };
      setState((prev) => ({
        ...prev,
        missions: [created, ...prev.missions],
      }));
      showToast('Nova missão adicionada');
      if (options?.syncToGoogleCalendar) {
        setCalendarAuthError(null);
        setPendingSyncMissions([created]);
        setCalendarModalOpen(true);
      }
    }
  };

  const handleDeleteMission = (missionId: string) => {
    setState((prev) => ({
      ...prev,
      missions: prev.missions.filter((m) => m.id !== missionId),
    }));
    showToast('Missão excluída');
  };

  const handleMoveMissionToDate = (missionId: string, newDate: string) => {
    setState((prev) => ({
      ...prev,
      missions: prev.missions.map((m) => (m.id === missionId ? { ...m, date: newDate } : m)),
    }));
    showToast('Missão movida para hoje');
  };

  const handleToggleHabit = (habitId: string) => {
    const { nextState, completedNow } = toggleHabitForDateInState(state, habitId, todayStr);
    setState(nextState);
    if (completedNow) {
      showToast(`Hábito feito · +${HABIT_REWARD.xp} XP · +${HABIT_REWARD.coins} moedas`);
      checkAndTriggerLevelUp(state.totalXp, nextState.totalXp);
    }
  };

  const handleAddHabit = (habit: Omit<Habit, 'id' | 'completedDates'>) => {
    setState((prev) => ({
      ...prev,
      habits: [...prev.habits, { ...habit, id: makeId('hab'), completedDates: [] }],
    }));
    showToast('Hábito adicionado');
  };

  const handleDeleteHabit = (habitId: string) => {
    setState((prev) => ({
      ...prev,
      habits: prev.habits.filter((h) => h.id !== habitId),
    }));
    showToast('Hábito removido');
  };

  const handleSaveAttribute = (
    data: { name: string; color: ColorToken; icon: IconKey },
    existingId?: string,
  ) => {
    if (existingId) {
      setState((prev) => ({
        ...prev,
        attributes: prev.attributes.map((a) => (a.id === existingId ? { ...a, ...data } : a)),
      }));
      showToast('Atributo atualizado');
    } else {
      setState((prev) => ({
        ...prev,
        attributes: [...prev.attributes, { ...data, id: makeId('attr'), xp: 0 }],
      }));
      showToast(`Atributo "${data.name}" criado`);
    }
  };

  const handleDeleteAttribute = (attrId: string) => {
    if (state.attributes.length <= 1) return;
    setState((prev) => {
      if (prev.attributes.length <= 1) return prev;
      const fallback = prev.attributes.find((a) => a.id !== attrId);
      if (!fallback) return prev;
      return {
        ...prev,
        attributes: prev.attributes.filter((a) => a.id !== attrId),
        missions: prev.missions.map((m) =>
          m.attributeId === attrId ? { ...m, attributeId: fallback.id } : m,
        ),
        habits: prev.habits.map((h) =>
          h.attributeId === attrId ? { ...h, attributeId: fallback.id } : h,
        ),
      };
    });
    showToast('Atributo removido');
  };

  const handleAddReward = (reward: Omit<Reward, 'id'>) => {
    setState((prev) => ({
      ...prev,
      rewards: [...prev.rewards, { ...reward, id: makeId('rew') }],
    }));
    showToast('Recompensa adicionada à loja');
  };

  const handleDeleteReward = (rewardId: string) => {
    setState((prev) => ({
      ...prev,
      rewards: prev.rewards.filter((r) => r.id !== rewardId),
    }));
  };

  const handleRedeemReward = (reward: Reward) => {
    const available = redeemGuardRef.current.coinsSnapshot - redeemGuardRef.current.spentInTick;
    if (available < reward.cost) return;
    redeemGuardRef.current.spentInTick += reward.cost;
    setState((prev) => {
      if (prev.coins < reward.cost) return prev;
      return {
        ...prev,
        coins: prev.coins - reward.cost,
        redemptions: [
          {
            id: makeId('red'),
            rewardId: reward.id,
            rewardTitle: reward.title,
            cost: reward.cost,
            redeemedAt: new Date().toISOString(),
          },
          ...prev.redemptions,
        ],
      };
    });
    showToast(`Resgatado: ${reward.title} (−${reward.cost} moedas)`);
  };

  const mapSuggestedToMissions = (suggested: SuggestedMission[]): Mission[] =>
    suggested.map((item) => {
      const matchedAttr =
        state.attributes.find(
          (a) => a.name.toLowerCase() === item.atributo.trim().toLowerCase(),
        ) || state.attributes[0];
      const dur = Math.max(15, Math.min(240, item.duracaoMin || 30));
      const diff: Difficulty = dur <= 20 ? 'P' : dur <= 40 ? 'M' : 'G';
      return {
        id: makeId('ai'),
        title: item.titulo,
        attributeId: matchedAttr?.id || 'attr-negocio',
        date: /^\d{4}-\d{2}-\d{2}$/.test(item.data) ? item.data : todayStr,
        time: /^\d{2}:\d{2}$/.test(item.horario) ? item.horario : '19:00',
        durationMin: dur,
        difficulty: diff,
        xp: item.xp || 45,
        coins: item.moedas || 25,
        completed: false,
        priority: Boolean(item.prioridade),
        reminder: true,
      };
    });

  const handleApplyAIMissions = (
    suggested: SuggestedMission[],
    options?: { syncToGoogleCalendar?: boolean },
  ) => {
    const newMissions = mapSuggestedToMissions(suggested);
    let appliedMissions: Mission[] = [];

    setState((prev) => {
      const result = upsertMissionsIdempotent(prev.missions, newMissions);
      appliedMissions = [...result.created, ...result.updated];
      return {
        ...prev,
        missions: result.missions,
        aiDeviationDismissedDate: todayStr,
      };
    });
    const changedCount = appliedMissions.length > 0 ? appliedMissions.length : newMissions.length;
    showToast(
      `${changedCount} ${changedCount === 1 ? 'missão aplicada' : 'missões aplicadas'} na semana`,
    );

    if (options?.syncToGoogleCalendar && newMissions.length > 0) {
      setCalendarAuthError(null);
      setPendingSyncMissions(appliedMissions.length > 0 ? appliedMissions : newMissions);
      setCalendarModalOpen(true);
    }
  };

  const chatThreads: ChatThread[] =
    Array.isArray(state.chatThreads) && state.chatThreads.length > 0
      ? state.chatThreads
      : [createEmptyThread(state.chatMessages || [])];

  const activeChatThread: ChatThread =
    chatThreads.find((t) => t.id === state.activeChatId) || chatThreads[0];

  const handleSelectChatThread = (chatId: string) => {
    setState((prev) => ({
      ...prev,
      activeChatId: chatId,
    }));

    const selected = chatThreads.find((t) => t.id === chatId);
    if (cloudUser?.uid && selected && selected.messages.length === 0) {
      void loadChatMessagesFromCloud(cloudUser.uid, chatId)
        .then((cloudMsgs) => {
          if (cloudMsgs.length === 0) return;
          setState((prev) => ({
            ...prev,
            chatThreads: mergeLoadedChatMessages(prev.chatThreads || [], chatId, cloudMsgs),
          }));
        })
        .catch(() => setCloudSyncFailed(true));
    }
  };

  const handleCreateNewChat = (mode: ChatMode = 'geral') => {
    // Reuse an already-empty top thread instead of creating duplicate blank chats
    const emptyExisting = chatThreads.find((t) => t.messages.length === 0);
    if (emptyExisting) {
      setState((prev) => ({
        ...prev,
        activeChatId: emptyExisting.id,
        chatThreads: (prev.chatThreads || []).map((t) =>
          t.id === emptyExisting.id ? { ...t, mode } : t,
        ),
      }));
      return;
    }

    const fresh = { ...createEmptyThread(), mode };
    setState((prev) => ({
      ...prev,
      chatThreads: [fresh, ...(prev.chatThreads || [])],
      activeChatId: fresh.id,
      chatMessages: [],
    }));
  };

  const handleDeleteChatThread = (chatId: string) => {
    if (cloudUser?.uid) {
      stagedOutboxOpsRef.current.push({
        entityType: 'chat_thread',
        entityId: chatId,
        action: 'delete',
        payload: { chatId },
      });
    }
    setState((prev) => {
      const remaining = (prev.chatThreads || []).filter((t) => t.id !== chatId);
      const nextThreads = remaining.length > 0 ? remaining : [createEmptyThread()];
      const nextActive =
        prev.activeChatId === chatId ? nextThreads[0].id : prev.activeChatId || nextThreads[0].id;
      return {
        ...prev,
        chatThreads: nextThreads,
        activeChatId: nextActive,
      };
    });

    showToast('Conversa removida');
  };

  const handleUpdateActiveThreadMessages = (
    updater: (prev: ChatMessage[]) => ChatMessage[],
    modeHint?: ChatMode,
    newAppendedMessages?: ChatMessage[],
  ) => {
    const targetId = activeChatThread.id;
    const syncRevision = cloudUser?.uid
      ? threadSyncQueue.current!.enqueue(cloudUser.uid, targetId, newAppendedMessages)
      : null;
    if (cloudUser?.uid && Array.isArray(newAppendedMessages) && newAppendedMessages.length > 0 && !isOnline) {
      for (const message of newAppendedMessages) {
        stagedOutboxOpsRef.current.push({
          entityType: 'chat_message',
          entityId: message.id,
          action: 'upsert',
          payload: { chatId: targetId, message },
        });
      }
    }
    setState((prev) => {
      const list =
        Array.isArray(prev.chatThreads) && prev.chatThreads.length > 0
          ? prev.chatThreads
          : [activeChatThread];
      const nextList = list.map((t) => {
        if (t.id !== targetId) return t;
        const nextMessages = updater(t.messages || []);
        const nextThread: ChatThread = {
          ...t,
          title: deriveChatTitle(nextMessages, t.title || 'Nova conversa'),
          mode: modeHint || t.mode,
          messages: nextMessages,
          updatedAt: new Date().toISOString(),
        };
        return syncRevision === null ? nextThread : threadSyncQueue.current!.markCommitted(nextThread, syncRevision);
      });

      nextList.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return {
        ...prev,
        chatThreads: nextList,
        activeChatId: targetId,
        chatMessages: nextList.find((thread) => thread.id === targetId)?.messages || prev.chatMessages,
      };
    });

    if (syncRevision !== null) setThreadSyncRevision((revision) => revision + 1);
  };

  const handleSaveOrionMemories = (
    items: { content: string; category: MemoryCategory; source?: 'orion' | 'usuario' }[],
  ): OrionMemory[] => {
    const { nextMemories, added } = mergeUniqueMemories(state.orionMemories || [], items);
    if (added.length === 0) return [];

    if (cloudUser?.uid) {
      for (const mem of added) {
        stagedOutboxOpsRef.current.push({
          entityType: 'memory',
          entityId: mem.id,
          action: 'upsert',
          payload: { memory: mem },
        });
      }
    }

    setState((prev) => ({
      ...prev,
      orionMemories: nextMemories,
    }));

    if (items.some((i) => i.source === 'usuario')) {
      showToast('Memória salva no Orion');
    }
    return added;
  };

  const handleDeleteOrionMemory = (memoryId: string) => {
    if (cloudUser?.uid) {
      stagedOutboxOpsRef.current.push({
        entityType: 'memory',
        entityId: memoryId,
        action: 'delete',
        payload: { memoryId },
      });
    }
    setState((prev) => ({
      ...prev,
      orionMemories: (prev.orionMemories || []).filter((m) => m.id !== memoryId),
    }));
    showToast('Memória removida');
  };

  const handleClearOrionMemories = () => {
    const currentIds = (state.orionMemories || []).map((m) => m.id);
    if (cloudUser?.uid && currentIds.length > 0) {
      for (const id of currentIds) {
        stagedOutboxOpsRef.current.push({
          entityType: 'memory',
          entityId: id,
          action: 'delete',
          payload: { memoryId: id },
        });
      }
    }
    setState((prev) => ({
      ...prev,
      orionMemories: [],
    }));
    showToast('Memórias do Orion limpas');
  };

  const handleDeleteChatMissions = (missionIds: string[]) => {
    if (!missionIds.length) return;
    const idSet = new Set(missionIds);
    const toRemove = state.missions.filter((m) => idSet.has(m.id));
    if (toRemove.length === 0) {
      showToast('Esses horários já foram removidos');
      return;
    }

    setState((prev) => ({
      ...prev,
      missions: prev.missions.filter((m) => !idSet.has(m.id)),
    }));
    showToast(
      `${toRemove.length} ${toRemove.length === 1 ? 'horário removido' : 'horários removidos'} da agenda`,
    );

    const token = getCalendarAccessToken();
    const linkedEvents = toRemove.filter((m) => Boolean(m.googleEventId));
    if (token && linkedEvents.length > 0) {
      void Promise.allSettled(
        linkedEvents.map((m) => deleteMissionFromGoogleCalendar(token, m.googleEventId!)),
      ).then(() => {
        if (getCalendarAccessToken()) {
          void handleRefreshGoogleEvents(token);
        }
      });
    }
  };

  const handleExecuteGoogleCalendarAction = async (action: ChatActionPayload): Promise<void> => {
    // Handle META mission deletions (plus linked Google Calendar events if present)
    if (action.tipo === 'excluir_missoes' && action.missoesParaExcluir?.length) {
      handleDeleteChatMissions(action.missoesParaExcluir.map((m) => m.missionId));
      return;
    }

    const executeWithToken = async (token: string): Promise<void> => {
      if (action.tipo === 'adicionar_missoes' && action.missoesParaAdicionar?.length) {
        const candidateMissions = mapSuggestedToMissions(action.missoesParaAdicionar);
        const existingMissionsByKey = new Map<string, Mission>();
        for (const m of state.missions) {
          const key = buildScheduleDedupKey({ date: m.date, title: m.title, startTime: m.time });
          if (key && !existingMissionsByKey.has(key)) {
            existingMissionsByKey.set(key, m);
          }
        }
        const existingPrimaryEventsByKey = new Map<string, GoogleCalendarEvent>();
        for (const ev of googleEvents) {
          if (ev.canEdit === false || isReadOnlyGoogleEventType(ev.eventType)) continue;
          if (ev.calendarId && ev.calendarId !== 'primary') continue;
          const key = buildScheduleDedupKey({
            date: ev.date,
            title: ev.summary,
            startTime: ev.startTime,
            allDay: ev.allDay,
          });
          if (key && !existingPrimaryEventsByKey.has(key)) {
            existingPrimaryEventsByKey.set(key, ev);
          }
        }

        const dedupedBatch = new Map<string, Mission>();
        const unkeyedBatch: Mission[] = [];
        for (const candidate of candidateMissions) {
          const key = buildScheduleDedupKey({
            date: candidate.date,
            title: candidate.title,
            startTime: candidate.time,
          });
          const existingMission = key ? existingMissionsByKey.get(key) : undefined;
          const existingEvent = key ? existingPrimaryEventsByKey.get(key) : undefined;
          const prepared: Mission = {
            ...candidate,
            ...(existingMission ? { id: existingMission.id, completed: existingMission.completed } : {}),
            ...(existingMission?.googleEventId
              ? {
                  googleEventId: existingMission.googleEventId,
                  googleEventLink: existingMission.googleEventLink,
                }
              : existingEvent
                ? {
                    googleEventId: existingEvent.id,
                    googleEventLink: existingEvent.htmlLink,
                  }
                : {}),
          };
          if (key) {
            dedupedBatch.set(key, prepared);
          } else {
            unkeyedBatch.push(prepared);
          }
        }

        const newMissions = [...dedupedBatch.values(), ...unkeyedBatch];
        const attrMap = new Map(state.attributes.map((a) => [a.id, a.name]));
        const linkedResults = new Map<string, { eventId: string; htmlLink?: string }>();

        for (const mission of newMissions) {
          const res = await syncMissionToGoogleCalendar(
            token,
            mission,
            attrMap.get(mission.attributeId) || 'META',
          );
          linkedResults.set(mission.id, { eventId: res.eventId, htmlLink: res.htmlLink });
        }

        const missionsWithLinks = newMissions.map((m) => {
          const linked = linkedResults.get(m.id);
          return linked ? { ...m, googleEventId: linked.eventId, googleEventLink: linked.htmlLink } : m;
        });

        let appliedCount = 0;
        setState((prev) => {
          const upserted = upsertMissionsIdempotent(prev.missions, missionsWithLinks);
          appliedCount = upserted.created.length + upserted.updated.length;
          return {
            ...prev,
            missions: upserted.missions,
            aiDeviationDismissedDate: todayStr,
          };
        });
        const shownCount = appliedCount > 0 ? appliedCount : missionsWithLinks.length;
        showToast(
          `${shownCount} ${shownCount === 1 ? 'bloco salvo' : 'blocos salvos'} na rotina e no Google Calendar`,
        );
        await handleRefreshGoogleEvents(token).catch(() => {});
        return;
      }

      if (action.tipo === 'gerenciar_google_calendar') {
        const createList = action.eventosGoogleParaCriar || [];
        const editList = action.eventosGoogleParaEditar || [];
        const deleteList = action.eventosGoogleParaExcluir || [];

        if (createList.length === 0 && editList.length === 0 && deleteList.length === 0) {
          throw new Error(
            'Nenhuma alteração válida para o Google Calendar foi encontrada nesta solicitação.',
          );
        }

        let createdCount = 0;
        let updatedCount = 0;
        let deletedCount = 0;
        let skippedSystemCount = 0;
        const deletedEventIds = new Set<string>();
        const itemErrors: string[] = [];

        // 1. Delete first (supports replace flows and deduplication cleanly before creates/edits)
        for (const item of deleteList) {
          if (!item.googleEventId?.trim()) {
            itemErrors.push(`Excluir "${item.titulo}": ID do evento ausente.`);
            continue;
          }
          try {
            const itemToken = getAccessTokenForGoogleAccount(item.accountEmail);
            if (!itemToken) throw new Error('Conta Google selecionada indisponível. Conecte-a novamente.');
            const delRes = await deleteMissionFromGoogleCalendar(
              itemToken,
              item.googleEventId,
              item.calendarId || 'primary',
            );
            if (delRes.deleted) {
              deletedEventIds.add(item.googleEventId);
              deletedCount += 1;
            } else {
              skippedSystemCount += 1;
            }
          } catch (itemErr) {
            if (itemErr instanceof Error && /expirou|autentic|401/i.test(itemErr.message)) {
              throw itemErr;
            }
            const reason = itemErr instanceof Error ? itemErr.message : 'erro ao excluir evento';
            itemErrors.push(`Excluir "${item.titulo}": ${reason}`);
          }
        }

        if (deletedEventIds.size > 0) {
          setGoogleEvents((prev) => prev.filter((ev) => !deletedEventIds.has(ev.id)));
          setState((prev) => ({
            ...prev,
            missions: prev.missions.map((m) =>
              m.googleEventId && deletedEventIds.has(m.googleEventId)
                ? { ...m, googleEventId: undefined, googleEventLink: undefined }
                : m,
            ),
          }));
        }

        // 2. Edit existing events
        for (const item of editList) {
          if (!item.googleEventId?.trim()) {
            itemErrors.push(
              `Editar "${item.tituloAtual}": ID do evento no Google Calendar não encontrado.`,
            );
            continue;
          }
          try {
            const itemToken = getAccessTokenForGoogleAccount(item.accountEmail);
            if (!itemToken) throw new Error('Conta Google selecionada indisponível. Conecte-a novamente.');
            await updateDirectGoogleCalendarEvent(itemToken, item, todayStr);
            updatedCount += 1;
          } catch (itemErr) {
            if (itemErr instanceof Error && /expirou|autentic|401/i.test(itemErr.message)) {
              throw itemErr;
            }
            const reason = itemErr instanceof Error ? itemErr.message : 'erro ao atualizar evento';
            itemErrors.push(`Editar "${item.tituloAtual}": ${reason}`);
          }
        }

        // 3. Create new events idempotently (update instead of duplicating if same date + title + startTime)
        const existingEditableByKey = new Map<string, GoogleCalendarEvent>();
        const primaryEmail = getPrimaryGoogleAccountEmail()?.trim().toLowerCase() || '';
        const scopedKey = (key: string | null, accountEmail?: string, calendarId?: string) =>
          `${(accountEmail?.trim().toLowerCase() || primaryEmail)}::${calendarId || 'primary'}::${key}`;
        for (const ev of googleEvents) {
          if (deletedEventIds.has(ev.id)) continue;
          if (ev.canEdit === false || isReadOnlyGoogleEventType(ev.eventType)) continue;
          const key = buildScheduleDedupKey({
            date: ev.date,
            title: ev.summary,
            startTime: ev.startTime,
            allDay: ev.allDay,
          });
          const scoped = scopedKey(key, ev.accountEmail, ev.calendarId);
          if (key && !existingEditableByKey.has(scoped)) {
            existingEditableByKey.set(scoped, ev);
          }
        }
        const seenCreateKeys = new Set<string>();

        for (const item of createList) {
          const itemDate = item.data || todayStr;
          const key = buildScheduleDedupKey({
            date: itemDate,
            title: item.titulo,
            startTime: item.horario,
            allDay: item.diaTodo,
          });
          const scoped = scopedKey(key, item.accountEmail, item.calendarId);
          if (key && seenCreateKeys.has(scoped)) {
            continue;
          }

          const existingMatch = key ? existingEditableByKey.get(scoped) : undefined;
          if (
            existingMatch &&
            (!item.calendarId || !existingMatch.calendarId || existingMatch.calendarId === item.calendarId)
          ) {
            try {
              const itemToken = getAccessTokenForGoogleAccount(existingMatch.accountEmail);
              if (!itemToken) throw new Error('Conta Google selecionada indisponível. Conecte-a novamente.');
              await updateDirectGoogleCalendarEvent(
                itemToken,
                {
                  googleEventId: existingMatch.id,
                  calendarId: existingMatch.calendarId || item.calendarId,
                  accountEmail: existingMatch.accountEmail,
                  tituloAtual: existingMatch.summary,
                  novoTitulo: item.titulo,
                  novaData: itemDate,
                  novoHorario: item.diaTodo ? undefined : item.horario,
                  novaDuracaoMin: item.diaTodo ? undefined : item.duracaoMin,
                  novaDescricao: item.descricao,
                  colorId: item.colorId,
                  novoLocal: item.local,
                  lembreteMinutos: item.lembreteMinutos,
                },
                todayStr,
              );
              updatedCount += 1;
              if (key) seenCreateKeys.add(scoped);
            } catch (itemErr) {
              if (itemErr instanceof Error && /expirou|autentic|401/i.test(itemErr.message)) {
                throw itemErr;
              }
              const reason = itemErr instanceof Error ? itemErr.message : 'erro ao atualizar evento';
              itemErrors.push(`Atualizar "${item.titulo}": ${reason}`);
            }
            continue;
          }

          try {
            const itemToken = getAccessTokenForGoogleAccount(item.accountEmail);
            if (!itemToken) throw new Error('Conta Google selecionada indisponível. Conecte-a novamente.');
            await createDirectGoogleCalendarEvent(itemToken, item);
            createdCount += 1;
            if (key) seenCreateKeys.add(scoped);
          } catch (itemErr) {
            if (itemErr instanceof Error && /expirou|autentic|401/i.test(itemErr.message)) {
              throw itemErr;
            }
            const reason = itemErr instanceof Error ? itemErr.message : 'erro ao criar evento';
            itemErrors.push(`Criar "${item.titulo}": ${reason}`);
          }
        }

        if (createdCount + updatedCount + deletedCount > 0) {
          await handleRefreshGoogleEvents(token).catch(() => {});
        }

        if (itemErrors.length > 0) {
          const appliedCount = createdCount + updatedCount + deletedCount;
          const prefix =
            appliedCount > 0
              ? `${appliedCount} ${appliedCount === 1 ? 'alteração aplicada' : 'alterações aplicadas'}, mas falhou em ${itemErrors.length}: `
              : 'Falha no Google Calendar: ';
          throw new Error(`${prefix}${itemErrors.slice(0, 2).join(' | ')}`);
        }

        const summaryParts: string[] = [];
        if (createdCount > 0) summaryParts.push(`${createdCount} criado${createdCount > 1 ? 's' : ''}`);
        if (updatedCount > 0) summaryParts.push(`${updatedCount} atualizado${updatedCount > 1 ? 's' : ''}`);
        if (deletedCount > 0) summaryParts.push(`${deletedCount} excluído${deletedCount > 1 ? 's' : ''}`);
        if (skippedSystemCount > 0) {
          summaryParts.push(
            `${skippedSystemCount} automático${skippedSystemCount > 1 ? 's' : ''} protegido${skippedSystemCount > 1 ? 's' : ''} pelo Google`,
          );
        }
        showToast(
          summaryParts.length > 0
            ? `Google Calendar: ${summaryParts.join(', ')}`
            : 'Google Calendar sincronizado',
        );
      }
    };

    // Ensure Google Calendar OAuth token (try silent native refresh first before interactive sign-in)
    let token = getCalendarAccessToken() || (await tryRefreshGoogleAccessToken());
    if (!token) {
      const authRes = await signInWithGoogleCalendar();
      loadedGoogleTokenRef.current = authRes.accessToken;
      setGoogleUser(authRes.user);
      token = authRes.accessToken;
    }

    try {
      await executeCalendarActionOnce(() => executeWithToken(token));
    } catch (err) {
      if (!getCalendarAccessToken()) {
        loadedGoogleTokenRef.current = null;
        setGoogleUser(null);
      }
      throw err;
    }
  };

  const handleApplyChatFreeWindows = (windows: FreeWindow[]) => {
    const valid = windows.filter(
      (w) =>
        typeof w.dayOfWeek === 'number' &&
        w.dayOfWeek >= 0 &&
        w.dayOfWeek <= 6 &&
        /^\d{2}:\d{2}$/.test(w.start) &&
        /^\d{2}:\d{2}$/.test(w.end),
    );
    if (valid.length === 0) return;

    setState((prev) => {
      const byDay = new Map(prev.freeWindows.map((w) => [w.dayOfWeek, w]));
      valid.forEach((w) => {
        byDay.set(w.dayOfWeek, {
          dayOfWeek: w.dayOfWeek,
          start: w.start,
          end: w.end,
          enabled: Boolean(w.enabled),
        });
      });
      return {
        ...prev,
        freeWindows: Array.from(byDay.values()).sort((a, b) => a.dayOfWeek - b.dayOfWeek),
      };
    });
    showToast('Horários livres atualizados pelo Orion');
  };

  const handleApplyOrionAppMutations = (
    operations: AppMutationOperation[],
    options?: { suppressToast?: boolean },
  ): AppMutationResult => {
    const preview = executeAppMutationsInState(state, operations, todayStr);
    if (preview.changedCount > 0 || preview.traceSteps.length > 0) {
      setState((prev) => executeAppMutationsInState(prev, operations, todayStr).nextState);
      if (preview.summaryLines.length > 0 && !options?.suppressToast) {
        showToast(
          preview.summaryLines.length === 1
            ? `Orion: ${preview.summaryLines[0]}`
            : `Orion executou ${preview.summaryLines.length} ações no app`,
        );
      }
    }
    return preview;
  };

  const handleConnectGoogleCalendarFromChat = async (): Promise<GoogleCalendarEvent[]> => {
    setCalendarAuthError(null);
    const { user, accessToken } = await signInWithGoogleCalendar();
    loadedGoogleTokenRef.current = accessToken;
    setGoogleUser(user);
    showToast('Google Calendar conectado');
    setLoadingGoogleEvents(true);
    try {
      const { events, diagnostics } = await listUpcomingGoogleEventsWithDiagnostics(accessToken, {
        daysBack: 30,
        daysAhead: 30,
        primaryAccountEmail: user.email,
      });
      setGoogleEvents(events);
      setGoogleCalendarDiagnostics(diagnostics);
      return events;
    } finally {
      setLoadingGoogleEvents(false);
    }
  };
  refreshGoogleEventsRef.current = () => handleRefreshGoogleEvents();

  const handleCompleteFocusSession = (payload: {
    missionId?: string;
    missionTitle: string;
    durationMin: number;
    distractionsBlocked: number;
    markMissionCompleted: boolean;
  }) => {
    const nowISO = new Date().toISOString();
    const prevXp = state.totalXp;
    const completedMissionXp =
      payload.markMissionCompleted && payload.missionId
        ? state.missions.find((m) => m.id === payload.missionId && !m.completed)?.xp ?? 0
        : 0;
    const nextExpectedXp = prevXp + FOCUS_BONUS_REWARD.xp + completedMissionXp;

    setState((prev) => {
      let next: AppState = {
        ...prev,
        totalXp: prev.totalXp + FOCUS_BONUS_REWARD.xp,
        coins: prev.coins + FOCUS_BONUS_REWARD.coins,
        focusSessions: [
          {
            id: makeId('foc'),
            missionId: payload.missionId,
            missionTitle: payload.missionTitle,
            durationMin: payload.durationMin,
            distractionsBlocked: payload.distractionsBlocked,
            completedAt: nowISO,
          },
          ...prev.focusSessions,
        ],
      };

      if (payload.markMissionCompleted && payload.missionId) {
        const target = next.missions.find((m) => m.id === payload.missionId);
        if (target && !target.completed) {
          next = toggleMissionCompletionInState(next, target.id, nowISO).nextState;
        }
      }
      return next;
    });

    showToast(
      `Foco concluído · +${FOCUS_BONUS_REWARD.xp} XP · +${FOCUS_BONUS_REWARD.coins} moedas`,
    );
    checkAndTriggerLevelUp(prevXp, nextExpectedXp);
  };

  const handleSaveSundayReview = (review: Omit<SundayReview, 'id' | 'createdAt'>) => {
    setState((prev) => {
      const filtered = prev.sundayReviews.filter((r) => r.weekStart !== review.weekStart);
      return {
        ...prev,
        sundayReviews: [
          {
            ...review,
            id: makeId('rev'),
            createdAt: new Date().toISOString(),
          },
          ...filtered,
        ],
      };
    });
    showToast('Revisão de domingo salva no histórico');
  };

  const handleExportMissionsICS = (missionsToExport: Mission[], filenameLabel = 'meta-agenda') => {
    const valid = missionsToExport.filter((m) => !m.completed);
    const list = valid.length > 0 ? valid : missionsToExport;
    if (list.length === 0) {
      showToast('Nenhuma missão pendente para exportar');
      return;
    }
    const ics = generateCustomICS(list, state.attributes);
    const filename = `${filenameLabel}-${todayStr}.ics`;
    void exportTextFile({
      filename,
      mimeType: 'text/calendar;charset=utf-8',
      content: ics,
      title: 'Agenda META (.ics)',
    }).then((method) => {
      if (method === 'cancelled') return;
      showToast(
        method === 'download'
          ? 'Arquivo .ics baixado — abra para salvar no calendário do celular'
          : 'Agenda .ics pronta para abrir no calendário',
      );
    });
  };

  const handleExportSuggestedICS = (suggested: SuggestedMission[]) => {
    handleExportMissionsICS(mapSuggestedToMissions(suggested), 'plano-ia-meta');
  };

  const handleRefreshGoogleEvents = async (
    tokenOverride?: string,
  ): Promise<GoogleCalendarEvent[]> => {
    const token = tokenOverride || getCalendarAccessToken() || (await tryRefreshGoogleAccessToken());
    if (!token) {
      setGoogleUser(null);
      setGoogleCalendarDiagnostics(null);
      setCalendarAuthError('Conecte sua conta Google para carregar eventos.');
      return [];
    }
    setLoadingGoogleEvents(true);
    setCalendarAuthError(null);
    try {
      const { events, diagnostics } = await listUpcomingGoogleEventsWithDiagnostics(token, {
        daysBack: 30,
        daysAhead: 30,
        primaryAccountEmail: googleUser?.email,
      });
      setGoogleEvents(events);
      setGoogleCalendarDiagnostics(diagnostics);
      return events;
    } catch (err) {
      setCalendarAuthError(
        err instanceof Error ? err.message : 'Erro ao atualizar eventos do Google Calendar.',
      );
      if (!getCalendarAccessToken()) {
        setGoogleUser(null);
        setGoogleCalendarDiagnostics(null);
      }
      return [];
    } finally {
      setLoadingGoogleEvents(false);
    }
  };
  refreshGoogleEventsRef.current = () => handleRefreshGoogleEvents();

  const handleGoogleSignIn = async () => {
    setCalendarAuthError(null);
    try {
      const { user, accessToken } = await signInWithGoogleCalendar();
      loadedGoogleTokenRef.current = accessToken;
      setGoogleUser(user);
      showToast('Google Calendar conectado');
      await handleRefreshGoogleEvents(accessToken);
    } catch (err) {
      setCalendarAuthError(
        err instanceof Error ? err.message : 'Não foi possível entrar com o Google.',
      );
    }
  };

  const handleConnectExternalGoogleToken = async (rawToken: string) => {
    setCalendarAuthError(null);
    try {
      const { user, accessToken } = await connectWithExternalGoogleToken(rawToken);
      loadedGoogleTokenRef.current = accessToken;
      setGoogleUser(user);
      showToast('Google Calendar conectado');
      await handleRefreshGoogleEvents(accessToken);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Não foi possível validar o token do Google.';
      setCalendarAuthError(message);
      throw err;
    }
  };

  const handleAddExtraGoogleAccount = async () => {
    setCalendarAuthError(null);
    try {
      const added = await addExtraGoogleAccount();
      showToast(`Conta adicional conectada (${added.email})`);
      await handleRefreshGoogleEvents();
    } catch (err) {
      setCalendarAuthError(
        err instanceof Error ? err.message : 'Não foi possível adicionar a outra conta Google.',
      );
    }
  };

  const handleRemoveExtraGoogleAccount = async (email: string) => {
    removeExtraGoogleAccount(email);
    showToast(`Conta removida (${email})`);
    await handleRefreshGoogleEvents();
  };

  const handleDeleteBrokenGoogleEvents = async () => {
    const broken = googleEvents.filter(
      (ev) =>
        ev.canEdit !== false &&
        !isReadOnlyGoogleEventType(ev.eventType) &&
        isBrokenCalendarMetadataTitle(ev.summary),
    );
    if (broken.length === 0) return;
    const primaryToken = getCalendarAccessToken();
    if (!primaryToken) return;
    setSyncingCalendar(true);
    try {
      for (const ev of broken) {
        const itemToken = getAccessTokenForGoogleAccount(ev.accountEmail);
        if (!itemToken) throw new Error('Conta Google selecionada indisponível. Conecte-a novamente.');
        await deleteMissionFromGoogleCalendar(itemToken, ev.id, ev.calendarId || 'primary');
      }
      showToast(`${broken.length} ${broken.length === 1 ? 'evento vazio removido' : 'eventos vazios removidos'}`);
      await handleRefreshGoogleEvents(primaryToken);
    } catch (err) {
      setCalendarAuthError(
        err instanceof Error ? err.message : 'Não foi possível remover os eventos vazios.',
      );
    } finally {
      setSyncingCalendar(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleCalendar();
    loadedGoogleTokenRef.current = null;
    setGoogleUser(null);
    setGoogleEvents([]);
    setGoogleCalendarDiagnostics(null);
    setCalendarAuthError(null);
    showToast('Google Calendar desconectado');
  };

  const handleRequestSyncMissions = (missionsToSync: Mission[]) => {
    if (missionsToSync.length === 0) return;
    setCalendarAuthError(null);
    setPendingSyncMissions(missionsToSync);
    setCalendarModalOpen(true);
  };

  const handleConfirmSyncMissions = async (missionsToSync: Mission[]) => {
    const token = getCalendarAccessToken() || (await tryRefreshGoogleAccessToken());
    if (!token) {
      setGoogleUser(null);
      setCalendarAuthError('Sua sessão expirou. Clique em "Entrar com Google" para continuar.');
      return;
    }

    setSyncingCalendar(true);
    setCalendarAuthError(null);
    const attrMap = new Map(state.attributes.map((a) => [a.id, a.name]));
    const syncedMap = new Map<string, { eventId: string; htmlLink?: string }>();
    let syncedCount = 0;

    try {
      for (const mission of missionsToSync) {
        const attrName = attrMap.get(mission.attributeId) || 'META';
        const res = await syncMissionToGoogleCalendar(token, mission, attrName);
        syncedMap.set(mission.id, { eventId: res.eventId, htmlLink: res.htmlLink });
        syncedCount += 1;
      }

      setState((prev) => ({
        ...prev,
        missions: prev.missions.map((m) => {
          const linked = syncedMap.get(m.id);
          return linked
            ? { ...m, googleEventId: linked.eventId, googleEventLink: linked.htmlLink }
            : m;
        }),
      }));

      setPendingSyncMissions(null);
      setCalendarModalOpen(false);
      showToast(
        `${syncedCount} ${syncedCount === 1 ? 'evento vinculado' : 'eventos vinculados'} no Google Calendar`,
      );
      void handleRefreshGoogleEvents(token);
    } catch (err) {
      setCalendarAuthError(
        err instanceof Error ? err.message : 'Erro ao enviar eventos para o Google Calendar.',
      );
      if (!getCalendarAccessToken()) {
        setGoogleUser(null);
      }
    } finally {
      setSyncingCalendar(false);
    }
  };

  const handleExportBackup = () => {
    const json = JSON.stringify(state, null, 2);
    const filename = `meta-backup-${todayStr}.json`;
    void exportTextFile({
      filename,
      mimeType: 'application/json',
      content: json,
      title: 'Backup META (.json)',
    }).then((method) => {
      if (method === 'cancelled') return;
      showToast(
        method === 'download' ? 'Backup JSON exportado' : 'Backup JSON pronto para compartilhar',
      );
    });
  };

  const handleImportBackup = (jsonText: string): boolean => {
    try {
      const parsed = validateBackupState(JSON.parse(jsonText));
      if (!parsed) {
        showToast('Arquivo inválido — use um backup exportado pelo META');
        return false;
      }
      setState(
        normalizeStateWithThreads({
          ...parsed,
          onboardingCompleted: true,
        }),
      );
      setWorkspaceRevision((revision) => revision + 1);
      setReplayOnboardingOpen(false);
      setOnboardingPreviewTheme(null);
      setActiveTab('home');
      showToast('Backup restaurado com sucesso');
      return true;
    } catch {
      showToast('Não foi possível ler o arquivo JSON');
      return false;
    }
  };

  const handleResetApp = (keepStructure: boolean) => {
    notifiedIdsRef.current.clear();
    setWorkspaceRevision((revision) => revision + 1);
    if (keepStructure) {
      setState((prev) => ({
        ...createCleanSlateState(prev),
        onboardingCompleted: prev.onboardingCompleted ?? true,
        welcomeGoalDismissed: false,
        pendingOrionPrompt: null,
      }));
      showToast('Exemplos limpos — pronto para começar');
      return;
    }
    setState(normalizeStateWithThreads(createNewUserInitialState(new Date())));
    setOnboardingPreviewTheme(null);
    setReplayOnboardingOpen(false);
    setActiveTab('home');
    showToast('App zerado com sucesso');
  };

  const handleCompleteOnboarding = (payload: OnboardingCompletionPayload) => {
    const isReplayFlow = replayOnboardingOpen && state.onboardingCompleted !== false;
    const cleanName = payload.name.trim();
    const cleanTopic = payload.professionCustomTopic?.trim() || undefined;
    const cleanGoal = payload.primaryGoal.trim() || undefined;
    const profEntry = getProfessionById(payload.profession);

    const memoryItems: { content: string; category: MemoryCategory; source: 'usuario' }[] = [];
    if (profEntry) {
      memoryItems.push({
        content: cleanTopic
          ? `Profissão: ${profEntry.label} (${cleanTopic})`
          : `Profissão: ${profEntry.label}`,
        category: 'preferencia',
        source: 'usuario',
      });
    } else if (cleanTopic) {
      memoryItems.push({
        content: `Profissão: ${cleanTopic}`,
        category: 'preferencia',
        source: 'usuario',
      });
    }
    if (cleanGoal) {
      memoryItems.push({
        content: `Meta 30 dias: ${cleanGoal}`,
        category: 'objetivo',
        source: 'usuario',
      });
    }

    // Compute memory additions outside setState updater for StrictMode-safe Firestore sync
    const { added } = mergeUniqueMemories(state.orionMemories || [], memoryItems);

    setState((prev) => {
      const nextAttributes = buildOnboardingAttributes(
        payload.selectedAttributeIds,
        prev.attributes,
      );
      const nextFreeWindows =
        !isReplayFlow || payload.freeWindowsEdited
          ? buildOnboardingFreeWindows(
              payload.freeWindowDays,
              payload.freeWindowDurationMinutes,
              payload.freeWindowPeriod,
            )
          : prev.freeWindows;
      const existingMemories = prev.orionMemories || [];
      const existingIds = new Set(existingMemories.map((m) => m.id));
      const existingContents = new Set(
        existingMemories.map((m) => normalizeMemoryContent(m.content)),
      );
      const uniqueAdded = added.filter((mem) => {
        if (existingIds.has(mem.id)) return false;
        const normKey = normalizeMemoryContent(mem.content);
        if (existingContents.has(normKey)) return false;
        existingIds.add(mem.id);
        existingContents.add(normKey);
        return true;
      });
      const nextMemories =
        uniqueAdded.length > 0
          ? [...uniqueAdded, ...existingMemories]
          : existingMemories;
      const goalChanged = (cleanGoal || '') !== (prev.profile.primaryGoal || '').trim();

      return {
        ...prev,
        profile: {
          ...prev.profile,
          name: cleanName || prev.profile.name,
          theme: payload.theme,
          profession: payload.profession,
          professionCustomTopic: cleanTopic,
          primaryGoal: cleanGoal,
          weeklyReviewReminderEnabled: payload.weeklyReviewReminderEnabled,
        },
        attributes: nextAttributes,
        freeWindows: nextFreeWindows,
        orionMemories: nextMemories,
        onboardingCompleted: true,
        welcomeGoalDismissed: goalChanged ? false : prev.welcomeGoalDismissed,
        pendingOrionPrompt: payload.selectedSuggestion
          ? {
              text: payload.selectedSuggestion.prompt,
              mode: payload.selectedSuggestion.mode,
              autoSend: false,
            }
          : (prev.pendingOrionPrompt ?? null),
      };
    });

    if (cloudUser?.uid && added.length > 0) {
      void reportCloudSyncFailures(added.map((mem) => saveOrionMemoryToCloud(cloudUser.uid, mem)), () => setCloudSyncFailed(true));
    }

    setOnboardingPreviewTheme(null);
    setReplayOnboardingOpen(false);
    setActiveTab('home');
    showToast(
      isReplayFlow
        ? 'Preferências atualizadas'
        : cleanName
          ? `Bem-vindo ao META, ${cleanName}!`
          : 'META configurado com sucesso',
    );
  };

  const handleOnboardingGoogleSignIn = async (): Promise<{ ok: boolean; error?: string }> => {
    setCalendarAuthError(null);
    try {
      const { user, accessToken } = await signInWithGoogleCalendar();
      loadedGoogleTokenRef.current = accessToken;
      setGoogleUser(user);
      // Do NOT manually force setCloudUser for synthetic GIS fallback ('google-calendar-oauth');
      // subscribeFirebaseUser handles real Firebase auth & Firestore restore.
      const genuineDisplayName =
        user.uid !== 'google-calendar-oauth' &&
        user.displayName &&
        user.displayName.trim() !== 'Google Calendar'
          ? user.displayName.trim()
          : '';
      setState((prev) => ({
        ...prev,
        profile: {
          ...prev.profile,
          name: prev.profile.name.trim() ? prev.profile.name : genuineDisplayName,
        },
        onboardingCompleted: true,
      }));
      setOnboardingPreviewTheme(null);
      setReplayOnboardingOpen(false);
      setActiveTab('home');
      showToast(`Conta Google conectada${user.email ? ` (${user.email})` : ''}`);
      void handleRefreshGoogleEvents(accessToken);
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Não foi possível entrar com o Google.';
      setCalendarAuthError(error);
      return { ok: false, error };
    }
  };

  const handleSkipOnboarding = () => {
    setState((prev) => ({
      ...prev,
      onboardingCompleted: true,
    }));
    setOnboardingPreviewTheme(null);
    setReplayOnboardingOpen(false);
    setActiveTab('home');
  };

  const handleLaunchProfessionPrompt = (payload: ProfessionPromptLaunchPayload) => {
    setState((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        profession: payload.profession,
        professionCustomTopic: payload.customTopic?.trim() || undefined,
      },
      pendingOrionPrompt: {
        text: payload.prompt,
        mode: payload.mode,
        autoSend: true,
      },
    }));
    setProfileModalOpen(false);
    handleSelectTab('chat');
  };

  const handleSelectTab = (nextTab: TabId | 'spaces', skipScroll = false) => {
    if (nextTab === 'spaces') {
      openSpacesLauncher();
      return;
    }
    if (nextTab === activeTab) return;
    if (nextTab === 'chat') {
      if (activeTab !== 'chat') {
        orionReturnTabRef.current = activeTab;
      }
      setTabDirection(resolveTabDirection(activeTab, nextTab));
      setActiveTab(nextTab);
      if (!skipScroll && typeof window !== 'undefined' && window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      return;
    }
    // Leaving Orion via another global destination ends its contextual return stack.
    if (activeTab === 'chat') {
      orionReturnTabRef.current = 'home';
    }
    // Other global destinations always bring the base tab forward; V3 surfaces close.
    if (
      activeSpace ||
      spacesLauncherOpen ||
      commandCenterOpen ||
      v3HubOpen ||
      v3OverlayOpen
    ) {
      closeAllV3Surfaces();
      clearV3Hash();
    }
    setTabDirection(resolveTabDirection(activeTab, nextTab));
    setActiveTab(nextTab);
    if (!skipScroll && typeof window !== 'undefined' && window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  };

  const openShopFromHome = () => {
    pendingShopScroll.current = true;
    handleSelectTab('rpg', true);
  };

  useEffect(() => {
    if (!pendingShopScroll.current) return;
    pendingShopScroll.current = false;
    if (activeTab === 'rpg') {
      document.getElementById('loja-section')?.scrollIntoView({
        behavior: prefersReducedMotion ? 'instant' : 'smooth',
      });
    }
  }, [activeTab, prefersReducedMotion]);

  const pendingMissionsForFocus = useMemo(
    () => state.missions.filter((m) => !m.completed),
    [state.missions],
  );
  const tabMotionProps = buildTabTransitionMotionProps({
    direction: tabDirection,
    isChat: activeTab === 'chat',
    prefersReducedMotion,
  });

  const handleToggleDarkMode = () => {
    const nextTheme: ThemeId = resolveToggledThemeVariant(resolvedTheme);
    setState((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        theme: nextTheme,
      },
    }));
    showToast(isDarkResolvedTheme(nextTheme) ? 'Modo escuro ativado' : 'Modo claro ativado');
  };

  const isNativeApp = Capacitor.isNativePlatform();
  const isGlassTheme = resolvedTheme === 'glass';
  const hasV3Surface = Boolean(
    activeSpace || spacesLauncherOpen || commandCenterOpen || v3HubOpen || v3OverlayOpen,
  );
  const dockActiveTarget: BottomNavTarget = hasV3Surface ? 'spaces' : activeTab;
  const hideV3SurfacesForChat = activeTab === 'chat' && hasV3Surface;

  return (
    <MotionConfig reducedMotion="user">
    <LayoutGroup id="meta-primary-dock">
    {cloudSyncFailed && (
      <div
        role="alert"
        className="fixed bottom-0 left-0 right-0 z-[9998] px-4 py-3 text-[13px] flex flex-wrap items-center justify-between gap-2"
        style={{ background: '#7c2d12', color: '#fff' }}
      >
        <span>
          Uma operação de sincronização com a nuvem falhou. Os dados locais foram preservados na fila offline.
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {cloudUser?.uid && (
            <button
              type="button"
              onClick={() => {
                setThreadSyncRevision((value) => value + 1);
                void drainDurableOutboxForActiveAccount(cloudUser.uid);
              }}
              className="rounded-full px-3 py-1 text-[12px] font-semibold bg-white/15 hover:bg-white/25"
            >
              Tentar sincronizar
            </button>
          )}
          <button
            type="button"
            onClick={() => setCloudSyncFailed(false)}
            className="rounded-full px-2.5 py-1 text-[12px] font-medium bg-black/20 hover:bg-black/30"
          >
            Fechar
          </button>
        </div>
      </div>
    )}
    {storageWriteFailed && (
      <div
        role="alert"
        className="fixed top-0 left-0 right-0 z-[9999] px-4 py-3 text-[13px] flex flex-wrap items-center justify-between gap-2"
        style={{ background: '#7f1d1d', color: '#fff' }}
      >
        <span>
          Não foi possível salvar os dados neste dispositivo. Libere espaço ou exporte um backup agora para evitar perdas.
        </span>
        <button
          type="button"
          onClick={handleExportBackup}
          className="rounded-full px-3 py-1 text-[12px] font-semibold bg-white/20 hover:bg-white/30 shrink-0"
        >
          Exportar backup
        </button>
      </div>
    )}
    <div
      className={`relative min-h-dvh w-full flex justify-center transition-colors duration-500 ${
        isGlassTheme
          ? isNativeApp
            ? 'bg-transparent'
            : 'bg-transparent md:py-4'
          : isNativeApp
            ? 'bg-[var(--bg-app)]'
            : 'bg-[var(--bg-app)] md:bg-[var(--bg-outer)] md:py-4'
      }`}
    >
      {/* Fixed Real Liquid Glass Atmospheric Depth Backdrop (zero animated blur) */}
      {isGlassTheme && (
        <div
          data-testid="glass-atmospheric-backdrop"
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
          style={{
            backgroundColor: '#050811',
            backgroundImage:
              'radial-gradient(62% 46% at 14% 10%, rgba(56, 189, 248, 0.26) 0%, transparent 66%), radial-gradient(54% 44% at 86% 18%, rgba(99, 102, 241, 0.26) 0%, transparent 64%), radial-gradient(52% 48% at 78% 84%, rgba(20, 184, 166, 0.22) 0%, transparent 64%), radial-gradient(46% 38% at 18% 82%, rgba(217, 119, 87, 0.16) 0%, transparent 66%)',
          }}
        />
      )}

      <div
        className={`relative z-10 w-full min-h-dvh overflow-x-clip transition-colors duration-500 ${
          isNativeApp
            ? ''
            : 'md:max-w-[430px] md:min-h-[calc(100dvh-2rem)] md:rounded-[36px] md:border md:shadow-[0_18px_50px_rgba(28,25,23,0.08)]'
        }`}
        style={{
          backgroundColor: isGlassTheme
            ? 'transparent'
            : activeTab === 'chat'
              ? 'var(--claude-shell-outer, #000000)'
              : 'var(--bg-app)',
          borderColor: isGlassTheme ? 'var(--glass-rim-side)' : 'var(--border-subtle)',
        }}
      >
        {/* Offline banner (only when offline) */}
        <AnimatePresence>
          {!isOnline && (
            <motion.div
              role="status"
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.36, ease: META_EASE }}
              className={`mx-5 mt-[max(0.75rem,var(--sat))] rounded-full px-3.5 py-2 text-[12px] font-semibold flex items-center justify-center gap-2 ${
                isGlassTheme ? 'meta-glass-pill border' : ''
              }`}
              style={{
                backgroundColor: isGlassTheme
                  ? 'var(--glass-surface-strong, var(--pastel-amber-bg))'
                  : 'var(--pastel-amber-bg)',
                borderColor: isGlassTheme ? 'var(--glass-rim-side)' : undefined,
                color: 'var(--pastel-amber-fg)',
              }}
            >
              <WifiOff size={14} />
              Modo offline · Seus dados continuam salvos localmente
            </motion.div>
          )}
        </AnimatePresence>

        {showOnboarding ? (
          <Suspense fallback={null}>
            <OnboardingFlow
            initialProfile={state.profile}
            initialAttributes={state.attributes}
            initialFreeWindows={state.freeWindows}
            isReplay={replayOnboardingOpen && state.onboardingCompleted !== false}
            resolvedTheme={resolvedTheme}
            systemPrefersLight={systemPrefersLight}
            onPreviewTheme={(theme) => setOnboardingPreviewTheme(theme)}
            onComplete={handleCompleteOnboarding}
            onCancelReplay={() => {
              setOnboardingPreviewTheme(null);
              setReplayOnboardingOpen(false);
            }}
            onImportBackup={handleImportBackup}
            onGoogleSignIn={handleOnboardingGoogleSignIn}
            onSkipToApp={handleSkipOnboarding}
          />
          </Suspense>
        ) : (
          <>
            {pendingMcpApprovals > 0 && activeTab !== 'mcp' && (
              <div
                role="status"
                className={`mx-5 mt-[max(0.75rem,var(--sat))] rounded-[16px] px-3.5 py-2.5 border flex items-center justify-between gap-3 ${
                  isGlassTheme ? 'meta-glass-surface' : ''
                }`}
                style={{
                  backgroundColor: isGlassTheme
                    ? 'var(--glass-surface-strong, var(--bg-hero))'
                    : 'var(--bg-hero)',
                  borderColor: isGlassTheme ? 'var(--glass-accent, var(--accent))' : 'var(--accent)',
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Plug size={16} style={{ color: 'var(--accent)' }} className="shrink-0" aria-hidden="true" />
                  <p className="text-[12.5px] font-semibold truncate tabular-nums" style={{ color: 'var(--text-primary)' }}>
                    {pendingMcpApprovals}{' '}
                    {pendingMcpApprovals === 1 ? 'ação MCP aguardando aprovação' : 'ações MCP aguardando aprovação'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectTab('mcp')}
                  className="min-h-[34px] px-3 rounded-full text-[12px] font-semibold shrink-0 whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-fg)',
                  }}
                >
                  Revisar
                </button>
              </div>
            )}

            <main
              className={
                activeTab === 'chat'
                  ? 'p-0'
                  : isOnline && !(pendingMcpApprovals > 0 && activeTab !== 'mcp')
                    ? 'px-5 pt-[max(1rem,var(--sat))]'
                    : 'px-5 pt-[max(0.75rem,var(--sat))]'
              }
            >
              <RetainedTab key={`home-${workspaceRevision}`} visible={activeTab === 'home'} direction={tabDirection}>
                <HomeView
                  state={state}
                  upcomingCalendarEvents={integrationCalendarEvents}
                  todayStr={todayStr}
                  now={now}
                  isDarkMode={isDarkMode}
                  onToggleDarkMode={handleToggleDarkMode}
                  onOpenProfile={() => {
                    setProfileSection('general');
                    setProfileModalOpen(true);
                  }}
                  onOpenNewMission={(dateStr) => {
                    setEditingMission(null);
                    setMissionDefaultDate(dateStr || todayStr);
                    setMissionModalOpen(true);
                  }}
                  onOpenAIPlanner={(mode = 'goal') => {
                    setAiInitialMode(mode);
                    setAiModalOpen(true);
                  }}
                  onOpenFocus={(mission) => {
                    setFocusInitialMission(mission);
                    setFocusModalOpen(true);
                  }}
                  onGoToShop={openShopFromHome}
                  onGoToWeek={() => handleSelectTab('week')}
                  onOpenSpaces={openSpacesLauncher}
                  onToggleMission={handleToggleMission}
                  onSelectMission={(mission) => {
                    setEditingMission(mission);
                    setMissionDefaultDate(mission.date);
                    setMissionModalOpen(true);
                  }}
                  onToggleHabit={handleToggleHabit}
                  onOpenNewHabit={() => setHabitModalOpen(true)}
                  onDismissDeviationAlert={() =>
                    setState((prev) => ({ ...prev, aiDeviationDismissedDate: todayStr }))
                  }
                  onOpenOrionChatWithGoal={(goalText) => {
                    setState((prev) => ({
                      ...prev,
                      pendingOrionPrompt: {
                        text: `Quero transformar minha meta de 30 dias "${goalText}" nas missões desta semana de forma realista dentro das minhas janelas livres.`,
                        mode: 'grill_me',
                        autoSend: true,
                      },
                    }));
                    handleSelectTab('chat');
                  }}
                  onDismissWelcomeGoal={() =>
                    setState((prev) => ({ ...prev, welcomeGoalDismissed: true }))
                  }
                />
              </RetainedTab>

              <RetainedTab key={`rpg-${workspaceRevision}`} visible={activeTab === 'rpg'} direction={tabDirection} prewarm={tabsPrewarmed}>
                <Suspense fallback={null}>
                  <RpgShopView
                  state={state}
                  onOpenNewAttribute={() => {
                    setEditingAttr(null);
                    setAttrModalOpen(true);
                  }}
                  onEditAttribute={(attr) => {
                    setEditingAttr(attr);
                    setAttrModalOpen(true);
                  }}
                  onOpenNewReward={() => setRewardModalOpen(true)}
                  onRedeemReward={handleRedeemReward}
                  onDeleteReward={handleDeleteReward}
                />
                </Suspense>
              </RetainedTab>

              <RetainedTab key={`week-${workspaceRevision}`} visible={activeTab === 'week'} direction={tabDirection} prewarm={tabsPrewarmed}>
                <Suspense fallback={null}>
                  <WeekView
                  state={state}
                  todayStr={todayStr}
                  googleConnected={Boolean(googleUser) || integrationCalendarEvents.length > 0}
                  googleEvents={integrationCalendarEvents.length > 0 ? [...googleEvents, ...integrationCalendarEvents] : googleEvents}
                  onOpenFreeWindows={() => {
                    setProfileSection('windows');
                    setProfileModalOpen(true);
                  }}
                  onOpenCalendarSync={() => {
                    setCalendarAuthError(null);
                    setPendingSyncMissions(null);
                    setCalendarModalOpen(true);
                  }}
                  onOpenNewMission={(dateStr) => {
                    setEditingMission(null);
                    setMissionDefaultDate(dateStr);
                    setMissionModalOpen(true);
                  }}
                  onToggleMission={handleToggleMission}
                  onSelectMission={(mission) => {
                    setEditingMission(mission);
                    setMissionDefaultDate(mission.date);
                    setMissionModalOpen(true);
                  }}
                  onMoveMissionToDate={handleMoveMissionToDate}
                  onOpenAIReplan={() => {
                    setAiInitialMode('replan');
                    setAiModalOpen(true);
                  }}
                  onExportWeekICS={(weekMissions) =>
                    handleExportMissionsICS(weekMissions, 'semana-meta')
                  }
                />
                </Suspense>
              </RetainedTab>

              <RetainedTab key={`insights-${workspaceRevision}`} visible={activeTab === 'insights'} direction={tabDirection} prewarm={tabsPrewarmed}>
                <Suspense fallback={null}>
                  <InsightsView
                  state={state}
                  todayStr={todayStr}
                  onSaveSundayReview={handleSaveSundayReview}
                />
                </Suspense>
              </RetainedTab>

              {chatVisited && (
                <div style={{ display: activeTab === 'chat' ? undefined : 'none' }}>
                <motion.div
                  initial={tabMotionProps.initial}
                  animate={tabMotionProps.animate}
                  transition={tabMotionProps.transition}
                >
                    <Suspense fallback={<div className="min-h-[45vh] flex items-center justify-center text-sm" style={{ color: 'var(--text-secondary)' }} role="status">Abrindo Orion…</div>}>
                    <ChatView
                      state={state}
                      todayStr={todayStr}
                      threads={chatThreads}
                      activeThread={activeChatThread}
                      memories={state.orionMemories || []}
                      cloudSynced={Boolean(cloudUser)}
                      cloudUserEmail={cloudUser?.email}
                      googleCalendarConnected={Boolean(googleUser)}
                      googleEvents={googleEvents}
                      googleCalendarDiagnostics={googleCalendarDiagnostics}
                      alwaysAllowCalendarWrites={alwaysAllowCalendarWrites}
                      alwaysAllowAppEdits={alwaysAllowAppEdits}
                      isDarkMode={isDarkMode}
                      isKeyboardOpen={activeTab === 'chat' && isKeyboardOpen}
                      onToggleDarkMode={handleToggleDarkMode}
                      onSelectTheme={(nextTheme) =>
                        setState((prev) => ({
                          ...prev,
                          profile: { ...prev.profile, theme: nextTheme },
                        }))
                      }
                      onUpdateProfile={(patch) =>
                        setState((prev) => ({
                          ...prev,
                          profile: { ...prev.profile, ...patch },
                        }))
                      }
                      onSelectThread={handleSelectChatThread}
                      onCreateNewChat={handleCreateNewChat}
                      onDeleteThread={handleDeleteChatThread}
                      onUpdateActiveThreadMessages={handleUpdateActiveThreadMessages}
                      onSaveMemories={handleSaveOrionMemories}
                      onDeleteMemory={handleDeleteOrionMemory}
                      onApplyChatMissions={handleApplyAIMissions}
                      onApplyFreeWindows={handleApplyChatFreeWindows}
                      onApplyOrionAppMutations={handleApplyOrionAppMutations}
                      onExportSuggestedICS={handleExportSuggestedICS}
                      onExecuteGoogleCalendarAction={handleExecuteGoogleCalendarAction}
                      onConnectGoogleCalendarFromChat={handleConnectGoogleCalendarFromChat}
                      onRefreshGoogleEvents={() => handleRefreshGoogleEvents()}
                      onEnableAlwaysAllowCalendar={() => {
                        setAlwaysAllowCalendarWrites(true);
                        showToast('Sempre permitir ativado para criar/editar no Calendar');
                      }}
                      onEnableAlwaysAllowAppEdits={() => {
                        setAlwaysAllowAppEdits(true);
                        showToast('Sempre permitir ativado para edições no META nesta sessão');
                      }}
                      onRevokeAlwaysAllowCalendar={() => {
                        setAlwaysAllowCalendarWrites(false);
                        setAlwaysAllowAppEdits(false);
                        showToast('Permissões automáticas revogadas');
                      }}
                      onOpenCalendarConnect={() => {
                        setCalendarAuthError(null);
                        setPendingSyncMissions(null);
                        setCalendarModalOpen(true);
                      }}
                      onOpenProfile={() => {
                        setProfileSection('general');
                        setProfileModalOpen(true);
                      }}
                      onNavigateTab={handleSelectTab}
                      onOpenSpaces={openSpacesLauncher}
                      onOrionBack={handleOrionBack}
                      onConsumePendingOrionPrompt={() =>
                        setState((prev) => ({ ...prev, pendingOrionPrompt: null }))
                      }
                      pendingMcpApprovals={pendingMcpApprovals}
                    />
                    </Suspense>
                </motion.div>
                </div>
              )}
              {activeTab === 'mcp' && (
                <motion.div
                  key="mcp"
                  initial={tabMotionProps.initial}
                  animate={tabMotionProps.animate}
                  transition={tabMotionProps.transition}
                >
                  <Suspense fallback={null}>
                    <McpView
                      onBack={() => handleSelectTab('home')}
                      onSyncNow={syncWorkspaceWithMcp}
                      onApplyPendingOps={applyMcpPendingOps}
                      onPendingCountChange={setPendingMcpApprovals}
                      onOpenSettings={() => {
                        setProfileSection('general');
                        setProfileModalOpen(true);
                      }}
                      onNotify={showToast}
                    />
                  </Suspense>
                </motion.div>
              )}
            </main>

          </>
        )}

        {/* Discreet Editorial Level-Up / Rank-Up Celebration Banner */}
        <AnimatePresence>
          {levelUpBanner && (
            <motion.button
              type="button"
              key={`lvl-up-${levelUpBanner.level}`}
              onClick={() => setLevelUpBanner(null)}
              initial={{ opacity: 0, y: -18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -14, scale: 0.96 }}
              transition={SPRING_SNAPPY}
              aria-live="polite"
              className="fixed top-[max(1rem,var(--sat))] left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-2.5rem)] max-w-[390px] rounded-[20px] px-4 py-3 border shadow-xl flex items-center gap-3 text-left meta-glass-surface"
              style={{
                backgroundColor: 'var(--glass-dock-bg, var(--bg-card))',
                borderColor: levelUpBanner.rankColor,
              }}
            >
              <span
                className="w-10 h-10 rounded-[13px] flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  color: levelUpBanner.rankColor,
                }}
                aria-hidden="true"
              >
                <Crown size={19} strokeWidth={2.2} />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className="block font-serif-editorial text-[16px] font-semibold leading-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Nível {levelUpBanner.level} alcançado
                </span>
                <span
                  className="block text-[12px] mt-0.5 truncate"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {levelUpBanner.isRankUp
                    ? `Novo Rank desbloqueado: ${levelUpBanner.rankName}`
                    : `Rank ${levelUpBanner.rankName} · Constância recompensada`}
                </span>
              </span>
            </motion.button>
          )}
        </AnimatePresence>

        {/* Dynamic Island Glass Status Pill Toast (520ms GPU transform + opacity) */}
        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast}
              role="status"
              aria-live="polite"
              initial={{ opacity: 0, y: 14, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={prefersReducedMotion ? { duration: 0.08 } : ORION_STATUS_PILL}
              className={`fixed ${activeTab === 'chat' ? 'bottom-36' : 'bottom-24'} left-1/2 -translate-x-1/2 z-[60] meta-glass-pill max-w-[calc(100%-2rem)] sm:max-w-[380px] min-h-[37px] px-4 py-1.5 rounded-full text-[13px] font-semibold inline-flex items-center gap-2`}
              style={{
                backgroundColor: 'var(--glass-dock-bg, var(--text-primary))',
                borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                color: isGlassTheme ? 'var(--text-primary)' : 'var(--bg-app)',
                willChange: 'transform, opacity',
              }}
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: 'var(--glass-accent, var(--accent))' }}
              />
              <span className="leading-snug text-center">{toast}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Modals */}
      <MissionModal
        open={missionModalOpen}
        initialMission={editingMission}
        defaultDate={missionDefaultDate}
        todayStr={todayStr}
        attributes={state.attributes}
        onClose={() => setMissionModalOpen(false)}
        onSave={handleSaveMission}
        onDelete={handleDeleteMission}
        onStartFocus={(mission) => {
          setFocusInitialMission(mission);
          setFocusModalOpen(true);
        }}
        onSyncMissionToGoogle={(mission) => handleRequestSyncMissions([mission])}
        onExportMissionICS={(mission) => handleExportMissionsICS([mission], 'missao-meta')}
      />

      <Suspense fallback={null}>
      <AIPlannerModal
        open={aiModalOpen}
        initialMode={aiInitialMode}
        state={state}
        todayStr={todayStr}
        googleConnected={Boolean(googleUser)}
        googleEvents={googleEvents}
        onClose={() => setAiModalOpen(false)}
        onApplyMissions={handleApplyAIMissions}
        onExportSuggestedICS={handleExportSuggestedICS}
      />

      <CalendarSyncModal
        open={calendarModalOpen}
        googleUser={googleUser}
        googleEvents={googleEvents}
        diagnostics={googleCalendarDiagnostics}
        loadingEvents={loadingGoogleEvents}
        syncing={syncingCalendar}
        authError={calendarAuthError}
        pendingSyncMissions={pendingSyncMissions}
        weekPendingMissions={pendingMissionsForFocus}
        onClose={() => setCalendarModalOpen(false)}
        onClearPendingSync={() => setPendingSyncMissions(null)}
        onGoogleSignIn={handleGoogleSignIn}
        onGoogleSignOut={handleGoogleSignOut}
        onAddExtraAccount={handleAddExtraGoogleAccount}
        onRemoveExtraAccount={handleRemoveExtraGoogleAccount}
        onDeleteBrokenEvents={handleDeleteBrokenGoogleEvents}
        onRefreshEvents={async () => {
          await handleRefreshGoogleEvents();
        }}
        onRequestSyncMissions={handleRequestSyncMissions}
        onConfirmSyncMissions={handleConfirmSyncMissions}
        onExportMissionsICS={handleExportMissionsICS}
        onConnectExternalToken={handleConnectExternalGoogleToken}
      />

      <FocusModeModal
        open={focusModalOpen}
        initialMission={focusInitialMission}
        availableMissions={pendingMissionsForFocus}
        blockedDistractions={state.blockedDistractions}
        focusEndAlertEnabled={state.profile.focusEndAlertEnabled !== false}
        onUpdateBlockedDistractions={(list) =>
          setState((prev) => ({ ...prev, blockedDistractions: list }))
        }
        onCompleteSession={handleCompleteFocusSession}
        onClose={() => setFocusModalOpen(false)}
      />

      <ProfileSettingsModal
        open={profileModalOpen}
        initialSection={profileSection}
        state={state}
        orionMemories={state.orionMemories}
        systemPrefersLight={systemPrefersLight}
        googleConnected={Boolean(googleUser)}
        googleUserEmail={googleUser?.email}
        whatsappConnectedLabel={whatsappConnectedLabel}
        pendingMcpApprovals={pendingMcpApprovals}
        persistenceHealth={persistenceHealth}
        onSyncOutboxNow={async () => {
          if (cloudUser?.uid) {
            setThreadSyncRevision((value) => value + 1);
            await drainDurableOutboxForActiveAccount(cloudUser.uid);
            showToast('Fila de sincronização verificada');
          } else {
            const health = await persistenceBridgeRef.current.getHealth(null, storageWriteFailed);
            setPersistenceHealth(health);
            showToast('Dados locais salvos em IndexedDB');
          }
        }}
        onRetryDeadLetters={async () => {
          if (!cloudUser?.uid) return;
          const { resetCount, health } = await persistenceBridgeRef.current.retryDeadLetters(
            cloudUser.uid,
          );
          setPersistenceHealth(health);
          if (resetCount > 0) {
            await drainDurableOutboxForActiveAccount(cloudUser.uid);
            showToast(`${resetCount} operação(ões) reenviada(s) para sincronização`);
          }
        }}
        onClose={() => {
          setProfileModalOpen(false);
          resetProtectedBackendAuthCache();
          mcpAuthBlockedRef.current = false;
        }}
        onOpenCalendarSync={() => {
          setCalendarAuthError(null);
          setPendingSyncMissions(null);
          setCalendarModalOpen(true);
        }}
        onOpenWhatsApp={() => setWhatsappModalOpen(true)}
        onOpenMcp={() => handleSelectTab('mcp')}
        onUpdateProfile={(patch) =>
          setState((prev) => ({ ...prev, profile: { ...prev.profile, ...patch } }))
        }
        onUpdateFreeWindows={(windows: FreeWindow[]) =>
          setState((prev) => ({ ...prev, freeWindows: windows }))
        }
        onLaunchProfessionPrompt={handleLaunchProfessionPrompt}
        onDeleteOrionMemory={handleDeleteOrionMemory}
        onClearOrionMemories={handleClearOrionMemories}
        onReplayOnboarding={() => {
          setOnboardingPreviewTheme(null);
          setReplayOnboardingOpen(true);
        }}
        accountId={cloudUser?.uid || googleUser?.email || 'local'}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onApplyRestoredState={async ({ nextState, nextMemories }) => {
          const merged = normalizeStateWithThreads({
            ...nextState,
            ...(nextMemories ? { orionMemories: nextMemories } : {}),
            onboardingCompleted: true,
          });
          const committed = await persistenceBridgeRef.current.commitStateAndOutbox({
            accountId: cloudUser?.uid ?? null,
            state: merged,
            outboxOps: [],
          });
          if (!committed.ok) {
            throw new Error('Falha ao gravar estado restaurado no IndexedDB.');
          }
          setPersistenceHealth(committed.health);
          setState(merged);
          setWorkspaceRevision((revision) => revision + 1);
          setReplayOnboardingOpen(false);
          setOnboardingPreviewTheme(null);
          showToast('Restauração criptografada aplicada com backup preventivo');
        }}
        onResetApp={handleResetApp}
      />

      <WhatsAppConnectModal
        open={whatsappModalOpen}
        onClose={() => setWhatsappModalOpen(false)}
        onConnected={(status) =>
          setWhatsappConnectedLabel(status.name || status.phoneNumber || 'Ativo')
        }
        onDisconnected={() => setWhatsappConnectedLabel(null)}
      />

      <div style={{ display: hideV3SurfacesForChat ? 'none' : 'contents' }}>
      <SpacesLauncher
        open={spacesLauncherOpen}
        favoriteSpaces={favoriteSpaces}
        onToggleFavorite={handleToggleFavoriteSpace}
        onSelectSpace={navigateToSpace}
        onNavigateHash={(hash) => {
          window.location.hash = hash;
        }}
        onClose={() => {
          setSpacesLauncherOpen(false);
          clearV3Hash();
        }}
      />

      {activeSpace === 'finance' && (
        <FinanceWorkspace
          onBack={() => {
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setActiveSpace(null);
            clearV3Hash();
          }}
          onSelectSpace={navigateToSpace}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}
      {activeSpace === 'study' && (
        <StudyWorkspace
          onBack={() => {
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setActiveSpace(null);
            clearV3Hash();
          }}
          onSelectSpace={navigateToSpace}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}
      {activeSpace === 'dev' && (
        <DevWorkspace
          onBack={() => {
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setActiveSpace(null);
            clearV3Hash();
          }}
          onSelectSpace={navigateToSpace}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}
      {activeSpace === 'business' && (
        <BusinessWorkspace
          onBack={() => {
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setActiveSpace(null);
            clearV3Hash();
          }}
          onSelectSpace={navigateToSpace}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}
      {activeSpace === 'health' && (
        <HealthWorkspace
          onBack={() => {
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setActiveSpace(null);
            clearV3Hash();
          }}
          onSelectSpace={navigateToSpace}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}
      {activeSpace === 'objectives' && (
        <ObjectivesWorkspace
          onBack={() => {
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setActiveSpace(null);
            clearV3Hash();
          }}
          onSelectSpace={navigateToSpace}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}
      {activeSpace === 'discovery' && (
        <OrionDiscoveryView
          initialTab={discoveryInitialTab}
          onBack={() => {
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setActiveSpace(null);
            clearV3Hash();
          }}
          onSelectSpace={navigateToSpace}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}

      {v3HubOpen && v3HubTab === 'integrations' && (
        <IntegrationsWorkspace
          onBack={() => {
            setV3HubOpen(false);
            window.location.hash = '#v3-spaces';
          }}
          onClose={() => {
            setV3HubOpen(false);
            clearV3Hash();
          }}
          onSelectSpace={(space) => {
            setV3HubOpen(false);
            navigateToSpace(space);
          }}
          favoriteSpaces={favoriteSpaces}
          onToggleFavorite={handleToggleFavoriteSpace}
        />
      )}

      {v3HubOpen && v3HubTab !== 'integrations' && (
        <V3ModulesHub
          open={v3HubOpen}
          initialTab={v3HubTab}
          onClose={() => {
            setV3HubOpen(false);
            clearV3Hash();
          }}
        />
      )}

      {v3OverlayOpen && (
        <V3CommandOverlay
          open={v3OverlayOpen}
          initialTab={v3OverlayTab}
          onClose={() => {
            setV3OverlayOpen(false);
            clearV3Hash();
          }}
        />
      )}

      <CommandCenterView
        open={commandCenterOpen}
        userName={state.profile?.name || ''}
        onClose={() => {
          setCommandCenterOpen(false);
          clearV3Hash();
        }}
        onOpenPalette={() => setCommandPaletteOpen(true)}
        onNavigateHash={(hash) => {
          window.location.hash = hash;
        }}
        onAskOrion={() => {
          closeAllV3Surfaces();
          clearV3Hash();
          handleSelectTab('chat');
        }}
      />
      </div>

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectTarget={(hashTarget) => {
          if (hashTarget === '#chat') {
            closeAllV3Surfaces();
            clearV3Hash();
            handleSelectTab('chat');
          } else {
            window.location.hash = hashTarget;
          }
        }}
      />
      </Suspense>

      {!showOnboarding && (
        <BottomNav
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          hidden={activeTab === 'chat'}
          activeTarget={dockActiveTarget}
        />
      )}

      <AttributeModal
        open={attrModalOpen}
        initial={editingAttr}
        canDelete={state.attributes.length > 1}
        onClose={() => setAttrModalOpen(false)}
        onSave={handleSaveAttribute}
        onDelete={handleDeleteAttribute}
      />

      <RewardModal
        open={rewardModalOpen}
        onClose={() => setRewardModalOpen(false)}
        onSave={handleAddReward}
      />

      <HabitModal
        open={habitModalOpen}
        habits={state.habits}
        attributes={state.attributes}
        onClose={() => setHabitModalOpen(false)}
        onAddHabit={handleAddHabit}
        onDeleteHabit={handleDeleteHabit}
      />
    </div>
    </LayoutGroup>
    </MotionConfig>
  );
}
