import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDown,
  ArrowLeft,
  BookOpen,
  Brain,
  CalendarPlus,
  Compass,
  Copy,
  FolderKanban,
  Info,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  X,
} from 'lucide-react';
import {
  META_EASE,
  ORION_FAST_TRANSITION,
  ORION_REVEAL_RESTRAINED,
  ORION_SHEET_DRAWER,
  ORION_SPRING_BUBBLE,
  ORION_SPRING_GHOST,
  ORION_TOKEN_RISE,
} from './MotionPrimitives';
import type {
  AppMutationOperation,
  AppState,
  ChatActionPayload,
  ChatMessage,
  ChatMode,
  ChatThread,
  FreeWindow,
  GmailActionPayload,
  GmailMessageSummary,
  GoogleCalendarEvent,
  GoogleCalendarSyncDiagnostics,
  MemoryCategory,
  OrionMemory,
  OrionTraceStep,
  SuggestedMission,
  TabId,
  ThemeId,
  UserProfile,
  WhatsAppActionPayload,
} from '../types/meta';
import { detectCalendarIntentInPrompt } from '../utils/calendarHelpers';
import {
  isBulkDeleteIntent,
  isUniversalCalendarDeleteIntent,
  resolveOrionDateScope,
} from '../utils/orionIntentHelpers';
import {
  buildCalendarPermissionDescriptor,
  buildCalendarReverseDeleteAction,
  extractImplicitUserMemories,
  resolveCalendarActionWithFallback,
  sanitizeQuickReplies,
} from '../utils/orionMemoryHelpers';
import {
  forceScrollElementToBottom,
  parseInlineMarkdownTokens,
  parseMarkdownMessageBlocks,
  scrollElementToBottom,
  shouldShowScrollToBottomButton,
} from '../utils/textHelpers';
import {
  type AppMutationResult,
  buildAppPermissionDescriptor,
  buildAppReadSummary,
  buildLiveThinkingSteps,
  buildUndoAppOperations,
  classifyOrionIntent,
  enforceCanonicalTodayDateInProse,
  enforceOrionResponseTruthContract,
  extractSuggestedMissionsFromReply,
  proposedBlocksToSuggestedMissions,
  resolveAppOperationsWithFallback,
} from '../utils/orionAppActions';
import { getProfessionById } from '../utils/professionsData';
import { requestOrionChat } from '../services/aiService';
import {
  getCalendarAccessToken,
  getLastCalendarSyncDiagnostics,
  tryRefreshGoogleAccessToken,
} from '../services/googleCalendarService';
import {
  GmailAuthError,
  fetchRecentGmailMessages,
  modifyGmailMessage,
  sendGmailMessage,
} from '../services/gmailService';
import { canAutoAccessProtectedBackend } from '../services/apiClient';
import {
  fetchWhatsAppStatus,
  sendWhatsAppMessage,
} from '../services/whatsappService';
import { ChatSidebarDrawer, CLAUDE_PINNED_CHATS_STORAGE_KEY } from './ChatSidebarDrawer';
import { ChatActionCards } from './ChatActionCards';
import { OrionPermissionModal } from './OrionPermissionModal';
const WhatsAppConnectModal = lazy(() =>
  import('./WhatsAppConnectModal').then((m) => ({ default: m.WhatsAppConnectModal })),
);
import {
  OrionCalendarConnectCard,
  OrionGmailConnectCard,
  OrionInlineActionCard,
  OrionTraceBar,
  OrionTraceSummarySheet,
  OrionWhatsAppConnectCard,
} from './OrionActivityTrace';
import {
  ClaudeFlyingGhostOverlay,
  ClaudeGhostIcon,
  ClaudeHamburgerIcon,
  ClaudeStarburstMark,
} from './claude/ClaudeBrandIcons';
import {
  ClaudeComposer,
  type ClaudeComposerAttachment,
} from './claude/ClaudeComposer';
import {
  ClaudeMoreBottomSheet,
  ClaudePlusPopover,
  type ClaudeAttachmentPayload,
} from './claude/ClaudeAttachmentMenus';
import { ClaudeSearchOverlay } from './claude/ClaudeSearchOverlay';
import {
  ClaudeBottomTabs,
  type ClaudeSubTabId,
} from './claude/ClaudeBottomTabs';
import {
  ClaudeProjectsView,
  loadClaudeProjects,
  type ClaudeProject,
} from './claude/ClaudeProjectsView';
import { ClaudeCodeView } from './claude/ClaudeCodeView';
import { ClaudeArtifactsView } from './claude/ClaudeArtifactsView';
import { ClaudeConnectorsSheet } from './claude/ClaudeConnectorsSheet';
import {
  ClaudeSettingsSheet,
  readClaudeSettingsPreferences,
} from './claude/ClaudeSettingsSheet';
import {
  createAnonymousSessionId,
  extractFirstName,
  shouldPersistMemoriesForTurn,
  togglePinnedThreadId,
} from '../utils/claudeChatHelpers';

interface ChatViewProps {
  state: AppState;
  todayStr: string;
  threads: ChatThread[];
  activeThread: ChatThread;
  memories: OrionMemory[];
  cloudSynced: boolean;
  cloudUserEmail?: string | null;
  googleCalendarConnected: boolean;
  googleEvents: GoogleCalendarEvent[];
  googleCalendarDiagnostics?: GoogleCalendarSyncDiagnostics | null;
  alwaysAllowCalendarWrites: boolean;
  alwaysAllowAppEdits: boolean;
  isDarkMode: boolean;
  isKeyboardOpen?: boolean;
  onToggleDarkMode: () => void;
  onSelectTheme?: (theme: ThemeId) => void;
  onUpdateProfile?: (patch: Partial<UserProfile>) => void;
  onSelectThread: (chatId: string) => void;
  onCreateNewChat: (mode?: ChatMode) => void;
  onDeleteThread: (chatId: string) => void;
  onUpdateActiveThreadMessages: (
    updater: (prev: ChatMessage[]) => ChatMessage[],
    modeHint?: ChatMode,
    newAppendedMessages?: ChatMessage[],
  ) => void;
  onSaveMemories: (
    items: { content: string; category: MemoryCategory; source?: 'orion' | 'usuario' }[],
  ) => OrionMemory[];
  onDeleteMemory: (memoryId: string) => void;
  onApplyChatMissions: (
    missions: SuggestedMission[],
    options?: { syncToGoogleCalendar?: boolean },
  ) => void;
  onApplyFreeWindows: (windows: FreeWindow[]) => void;
  onApplyOrionAppMutations: (
    operations: AppMutationOperation[],
    options?: { suppressToast?: boolean },
  ) => AppMutationResult;
  onExportSuggestedICS: (missions: SuggestedMission[]) => void;
  onExecuteGoogleCalendarAction: (action: ChatActionPayload) => Promise<void>;
  onConnectGoogleCalendarFromChat: () => Promise<GoogleCalendarEvent[]>;
  onRefreshGoogleEvents?: () => Promise<GoogleCalendarEvent[]>;
  onEnableAlwaysAllowCalendar: () => void;
  onEnableAlwaysAllowAppEdits: () => void;
  onRevokeAlwaysAllowCalendar: () => void;
  onOpenCalendarConnect: () => void;
  onOpenProfile?: () => void;
  onNavigateTab?: (tab: TabId) => void;
  onOpenSpaces?: () => void;
  onOrionBack?: () => void;
  onConsumePendingOrionPrompt?: () => void;
  pendingMcpApprovals?: number;
}

const STARTER_PROMPTS: {
  title: string;
  prompt: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  colorBg: string;
  colorFg: string;
}[] = [
  {
    title: 'Montar minha rotina perfeita',
    prompt:
      'Quero organizar e montar minha rotina perfeita passo a passo. Pode começar com as primeiras perguntas sobre meus horários e responsabilidades.',
    icon: Compass,
    colorBg: 'var(--pastel-sage-bg)',
    colorFg: 'var(--pastel-sage-fg)',
  },
  {
    title: 'Estudar ou revisar um assunto',
    prompt:
      'Quero aprender ou revisar um assunto com você de forma prática. Me pergunte qual tema quero explorar.',
    icon: BookOpen,
    colorBg: 'var(--pastel-amber-bg)',
    colorFg: 'var(--pastel-amber-fg)',
  },
  {
    title: 'Gerenciar meu Google Calendar',
    prompt:
      'Olhe minha agenda atual do Google Calendar e me ajude a consultar, criar, reorganizar ou excluir horários com minha permissão.',
    icon: CalendarPlus,
    colorBg: 'var(--pastel-lavender-bg)',
    colorFg: 'var(--pastel-lavender-fg)',
  },
  {
    title: 'Ler meu app e reorganizar minha rotina',
    prompt:
      'Leia como está meu app META hoje (missões, atrasadas, hábitos e horários livres) e me diga o que devemos reorganizar.',
    icon: SlidersHorizontal,
    colorBg: 'var(--pastel-slate-bg)',
    colorFg: 'var(--pastel-slate-fg)',
  },
];

/**
 * Lightweight safe text renderer for `inline code`, **bold**, and *italic* segments (no raw HTML injection).
 */
function renderFormattedLine(line: string, lineIdx: number): React.ReactNode {
  const tokens = parseInlineMarkdownTokens(line);
  return (
    <React.Fragment key={lineIdx}>
      {tokens.map((token, idx) => {
        if (token.type === 'code') {
          return (
            <code
              key={idx}
              className="px-1.5 py-0.5 rounded-[6px] font-mono text-[12.5px] border"
              style={{
                backgroundColor: 'var(--bg-card-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent)',
              }}
            >
              {token.content}
            </code>
          );
        }
        if (token.type === 'bold') {
          return (
            <strong key={idx} className="font-semibold">
              {token.content}
            </strong>
          );
        }
        if (token.type === 'italic') {
          return (
            <em key={idx} className="italic">
              {token.content}
            </em>
          );
        }
        return <React.Fragment key={idx}>{token.content}</React.Fragment>;
      })}
    </React.Fragment>
  );
}

function getEditorialGreeting(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function createChatDraft() {
  let text = '';
  const listeners = new Set<() => void>();
  return {
    getText: () => text,
    setText(next: string) {
      if (next === text) return;
      text = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

type DraftComposerProps = Omit<React.ComponentProps<typeof ClaudeComposer>, 'value' | 'onChange'> & {
  draft: ReturnType<typeof createChatDraft>;
};

function DraftComposer({ draft, ...props }: DraftComposerProps) {
  const text = useSyncExternalStore(draft.subscribe, draft.getText, draft.getText);
  return <ClaudeComposer {...props} value={text} onChange={draft.setText} />;
}

const MessageBody = React.memo(function MessageBody({ content }: { content: string }) {
  const blocks = parseMarkdownMessageBlocks(content);
  return (
    <div className="space-y-1.5">
      {blocks.map((block, idx) => {
        if (block.type === 'spacer') return <div key={idx} className="h-1" />;
        if (block.type === 'hr') {
          return (
            <hr
              key={idx}
              className="my-2 border-0 h-px"
              style={{ backgroundColor: 'var(--border-subtle)' }}
            />
          );
        }
        if (block.type === 'heading') {
          const headingClass =
            block.level <= 2
              ? 'text-[16px] font-bold leading-snug pt-1.5 pb-0.5'
              : block.level === 3
                ? 'text-[15px] font-semibold leading-snug pt-1 pb-0.5'
                : 'text-[14px] font-semibold leading-snug pt-0.5';
          const Tag = block.level === 1 ? 'h1' : block.level === 2 ? 'h2' : block.level === 3 ? 'h3' : 'h4';
          return (
            <Tag key={idx} className={headingClass} style={{ color: 'var(--text-primary)' }}>
              {renderFormattedLine(block.content, idx)}
            </Tag>
          );
        }
        if (block.type === 'bullet') {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span
                className="mt-2 w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: 'var(--accent)' }}
                aria-hidden="true"
              />
              <span className="flex-1">{renderFormattedLine(block.content, idx)}</span>
            </div>
          );
        }
        if (block.type === 'ordered') {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span
                className="font-semibold tabular-nums shrink-0"
                style={{ color: 'var(--accent)' }}
              >
                {block.marker}
              </span>
              <span className="flex-1">{renderFormattedLine(block.content, idx)}</span>
            </div>
          );
        }
        return <p key={idx}>{renderFormattedLine(block.content, idx)}</p>;
      })}
    </div>
  );
});

const OrionMark: React.FC<{ size?: number; active?: boolean }> = ({
  size = 16,
  active = false,
}) => {
  const prefersReducedMotion = useReducedMotion();
  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
      animate={
        active && !prefersReducedMotion
          ? { rotate: [0, 18, -12, 0], scale: [1, 1.14, 0.96, 1] }
          : { rotate: 0, scale: 1 }
      }
      transition={
        active && !prefersReducedMotion
          ? { duration: 3.2, repeat: Infinity, ease: 'easeInOut' }
          : { duration: 0.25 }
      }
    >
      <path
        d="M12 2.5L14.4 9.6L21.5 12L14.4 14.4L12 21.5L9.6 14.4L2.5 12L9.6 9.6L12 2.5Z"
        fill="currentColor"
      />
    </motion.svg>
  );
};

export const ChatView: React.FC<ChatViewProps> = ({
  state,
  todayStr,
  threads,
  activeThread,
  memories,
  cloudSynced,
  cloudUserEmail,
  googleCalendarConnected,
  googleEvents,
  googleCalendarDiagnostics,
  alwaysAllowCalendarWrites,
  alwaysAllowAppEdits,
  isDarkMode,
  isKeyboardOpen = false,
  onToggleDarkMode,
  onSelectTheme,
  onUpdateProfile,
  onSelectThread,
  onCreateNewChat,
  onDeleteThread,
  onUpdateActiveThreadMessages,
  onSaveMemories,
  onDeleteMemory,
  onApplyChatMissions,
  onApplyFreeWindows,
  onApplyOrionAppMutations,
  onExportSuggestedICS,
  onExecuteGoogleCalendarAction,
  onConnectGoogleCalendarFromChat,
  onRefreshGoogleEvents,
  onEnableAlwaysAllowCalendar,
  onEnableAlwaysAllowAppEdits,
  onRevokeAlwaysAllowCalendar,
  onOpenCalendarConnect,
  onOpenProfile,
  onNavigateTab,
  onOpenSpaces,
  onOrionBack,
  onConsumePendingOrionPrompt,
  pendingMcpApprovals = 0,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [activeSubTab, setActiveSubTab] = useState<ClaudeSubTabId>('chat');
  const [isAnonymousMode, setIsAnonymousMode] = useState(false);
  const [ghostFlightKey, setGhostFlightKey] = useState(0);
  const [anonymousSessionId, setAnonymousSessionId] = useState(() => createAnonymousSessionId());
  const [anonymousMessages, setAnonymousMessages] = useState<ChatMessage[]>([]);
  const [showAnonymousInfoSheet, setShowAnonymousInfoSheet] = useState(false);

  const messages = isAnonymousMode ? anonymousMessages : activeThread.messages || [];
  const [draft] = useState(createChatDraft);
  const [selectedChatMode, setSelectedChatMode] = useState<ChatMode>(activeThread.mode || 'geral');
  const [attachments, setAttachments] = useState<ClaudeComposerAttachment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [showQuickMenu, setShowQuickMenu] = useState(false);
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [showStarterSuggestions, setShowStarterSuggestions] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [activeProject, setActiveProject] = useState<ClaudeProject | null>(null);
  const [fullscreenChatsEnabled, setFullscreenChatsEnabled] = useState<boolean>(() => {
    try {
      return readClaudeSettingsPreferences().fullscreenChats;
    } catch {
      return false;
    }
  });
  const [customInstructions, setCustomInstructions] = useState<string>(() => {
    try {
      return readClaudeSettingsPreferences().customInstructions;
    } catch {
      return '';
    }
  });
  const [pinnedChatIds, setPinnedChatIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(CLAUDE_PINNED_CHATS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
    } catch {
      return [];
    }
  });
  const plusButtonRef = useRef<HTMLButtonElement | null>(null);

  const updateDisplayedMessages = useCallback(
    (
      updater: (prev: ChatMessage[]) => ChatMessage[],
      modeHint?: ChatMode,
      newAppendedMessages?: ChatMessage[],
    ) => {
      if (isAnonymousMode) {
        setAnonymousMessages((prev) => updater(prev));
        return;
      }
      onUpdateActiveThreadMessages(updater, modeHint, newAppendedMessages);
    },
    [isAnonymousMode, onUpdateActiveThreadMessages],
  );

  const handleTogglePinThread = useCallback((chatId: string) => {
    setPinnedChatIds((prev) => {
      const next = togglePinnedThreadId(prev, chatId);
      try {
        window.localStorage.setItem(CLAUDE_PINNED_CHATS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const exitAnonymousMode = useCallback(() => {
    setIsAnonymousMode(false);
    setAnonymousMessages([]);
    setShowAnonymousInfoSheet(false);
  }, []);

  const handleToggleAnonymousMode = useCallback(() => {
    setShowQuickMenu(false);
    setShowMoreSheet(false);
    setShowStarterSuggestions(false);
    setError(null);
    setErrorCode(null);
    setGhostFlightKey((k) => k + 1);
    setIsAnonymousMode((prev) => {
      const next = !prev;
      if (next) {
        setAnonymousSessionId(createAnonymousSessionId());
        setAnonymousMessages([]);
      } else {
        setAnonymousMessages([]);
        setShowAnonymousInfoSheet(false);
      }
      return next;
    });
  }, []);

  const handleAddComposerAttachments = useCallback((items: ClaudeAttachmentPayload[]) => {
    if (!items.length) return;
    setAttachments((prev) => [...prev, ...items].slice(0, 6));
  }, []);

  const handleRemoveComposerAttachment = useCallback((attachmentId: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== attachmentId));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncPrefs = () => {
      try {
        const prefs = readClaudeSettingsPreferences();
        setFullscreenChatsEnabled(prefs.fullscreenChats);
        setCustomInstructions(prefs.customInstructions);
      } catch {
        // Ignore storage errors
      }
    };
    window.addEventListener('meta-claude-settings-changed', syncPrefs);
    return () => window.removeEventListener('meta-claude-settings-changed', syncPrefs);
  }, []);

  // Claude-style live activity trace & "Resumo" bottom sheet state
  const [liveTraceSteps, setLiveTraceSteps] = useState<OrionTraceStep[]>([]);
  const [liveStepIndex, setLiveStepIndex] = useState(0);
  const [traceSheetState, setTraceSheetState] = useState<{
    open: boolean;
    steps: OrionTraceStep[];
    isRunning: boolean;
  }>({ open: false, steps: [], isRunning: false });

  // Inline Google Calendar, Gmail & WhatsApp connect card state (Claude-style)
  const [connectingCalendarInline, setConnectingCalendarInline] = useState(false);
  const [inlineCalendarError, setInlineCalendarError] = useState<string | null>(null);
  const [gmailMessages, setGmailMessages] = useState<GmailMessageSummary[]>([]);
  const [gmailAuthNeeded, setGmailAuthNeeded] = useState(false);
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);

  // Claude Desktop-style permission popup state (Calendar, META App, Gmail, WhatsApp)
  const [pendingPermission, setPendingPermission] = useState<
    | {
        kind: 'calendar';
        messageId: string;
        action: ChatActionPayload;
        followUpGmail?: GmailActionPayload;
        followUpWhatsApp?: WhatsAppActionPayload;
      }
    | {
        kind: 'gmail';
        messageId: string;
        gmailAction: GmailActionPayload;
        followUpWhatsApp?: WhatsAppActionPayload;
      }
    | { kind: 'whatsapp'; messageId: string; whatsappAction: WhatsAppActionPayload }
    | {
        kind: 'app';
        messageId: string;
        operations: AppMutationOperation[];
        stagedMessage?: ChatMessage;
        resolvedMode?: ChatMode;
      }
    | null
  >(null);
  const [permissionQueueMeta, setPermissionQueueMeta] = useState<{
    step: number;
    total: number;
  } | null>(null);
  const [executingPermission, setExecutingPermission] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const chatRootRef = useRef<HTMLDivElement | null>(null);
  const chatContentRef = useRef<HTMLDivElement | null>(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollFrame = useRef<number | null>(null);
  const isPinnedToBottomRef = useRef(true);
  const isScrollingToBottomRef = useRef(false);
  const userScrollIntentRef = useRef(false);
  const userScrollDirectionRef = useRef<'up' | 'down' | null>(null);
  const lastScrollTopRef = useRef<number | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const sendingLockRef = useRef(false);
  const chatAbortControllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const consumedPromptKeyRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      chatAbortControllerRef.current?.abort();
      chatAbortControllerRef.current = null;
    };
  }, []);
  const findRealScrollRoot = useCallback((): HTMLElement | null => {
    const inner = chatContentRef.current;
    if (inner) {
      const { overflowY } = window.getComputedStyle(inner);
      const isScrollableStyle =
        overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
      if (isScrollableStyle && inner.scrollHeight > inner.clientHeight + 4) {
        return inner;
      }
    }
    let candidate: HTMLElement | null = chatRootRef.current;
    while (candidate && candidate !== document.body && candidate !== document.documentElement) {
      const { overflowY } = window.getComputedStyle(candidate);
      const isScrollableStyle =
        overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
      if (isScrollableStyle && candidate.scrollHeight > candidate.clientHeight + 4) {
        return candidate;
      }
      candidate = candidate.parentElement;
    }
    return null;
  }, []);
  const getScrollTarget = useCallback((): HTMLElement =>
    findRealScrollRoot() ?? (document.scrollingElement || document.documentElement) as HTMLElement,
  [findRealScrollRoot]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'auto') => {
      if (pendingScrollFrame.current !== null || !isPinnedToBottomRef.current) return;
      pendingScrollFrame.current = window.requestAnimationFrame(() => {
        pendingScrollFrame.current = null;
        if (!chatContentRef.current || !isPinnedToBottomRef.current || userScrollIntentRef.current) return;
        scrollElementToBottom(getScrollTarget(), behavior);
      });
    },
    [getScrollTarget],
  );

  useEffect(() => () => {
    if (pendingScrollFrame.current !== null) {
      window.cancelAnimationFrame(pendingScrollFrame.current);
      pendingScrollFrame.current = null;
    }
  }, []);

  const forceScrollToBottomNow = useCallback(() => {
    isPinnedToBottomRef.current = true;
    userScrollIntentRef.current = false;
    userScrollDirectionRef.current = null;
    isScrollingToBottomRef.current = true;
    setShowScrollToBottom(false);

    forceScrollElementToBottom(
      getScrollTarget,
      (callback) => window.requestAnimationFrame(callback),
      () => {
        isScrollingToBottomRef.current = false;
        isPinnedToBottomRef.current = true;
        userScrollIntentRef.current = false;
        userScrollDirectionRef.current = null;
        setShowScrollToBottom(false);
      },
    );
  }, [getScrollTarget]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!(await canAutoAccessProtectedBackend()) || cancelled) return;
      try {
        const s = await fetchWhatsAppStatus();
        if (!cancelled) {
          setWhatsappConnected(s.status === 'connected');
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!googleCalendarConnected) {
      setGmailAuthNeeded(false);
      setGmailMessages([]);
    }
  }, [googleCalendarConnected]);

  useEffect(() => {
    setError(null);
  }, [activeThread.id]);

  // Consume pendingOrionPrompt triggered from Home welcome banner, Settings > Profissões, or Onboarding
  useEffect(() => {
    const pending = state.pendingOrionPrompt;
    if (!pending || !pending.text.trim() || loading) return;
    const key = `${pending.mode || 'geral'}::${pending.text}::${Boolean(pending.autoSend)}`;
    if (consumedPromptKeyRef.current === key) return;
    consumedPromptKeyRef.current = key;

    onConsumePendingOrionPrompt?.();

    if (pending.autoSend) {
      void sendMessage(pending.text);
    } else {
      draft.setText(pending.text);
      window.setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [state.pendingOrionPrompt, loading]);

  // Smoothly advance visible Claude-style live step label while Orion is working
  useEffect(() => {
    if (!loading || liveTraceSteps.length === 0) return;
    setLiveStepIndex(0);
    const timer = window.setInterval(() => {
      setLiveStepIndex((prev) =>
        prev < liveTraceSteps.length - 1 ? prev + 1 : prev,
      );
    }, 1300);
    return () => window.clearInterval(timer);
  }, [loading, liveTraceSteps]);

  const latestAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const grillProgress =
    typeof latestAssistant?.grillMeProgresso === 'number' && latestAssistant.grillMeProgresso > 0
      ? Math.min(100, Math.max(0, latestAssistant.grillMeProgresso))
      : null;

  useEffect(() => {
    if (activeSubTab !== 'chat') return;
    isPinnedToBottomRef.current = true;
    userScrollIntentRef.current = false;
    userScrollDirectionRef.current = null;
    scrollToBottom('auto');
  }, [activeThread.id, isAnonymousMode, activeSubTab, scrollToBottom]);

  useLayoutEffect(() => {
    scrollToBottom('auto');
  }, [messages.length, loading, activeThread.id, scrollToBottom]);

  useEffect(() => {
    if (activeSubTab !== 'chat') return;
    let observedScrollRoot: HTMLElement | null = null;
    let pendingPinFrame: number | null = null;
    const updatePinnedState = () => {
      const scrollRoot = getScrollTarget();
      if (scrollRoot !== observedScrollRoot) {
        observedScrollRoot = scrollRoot;
        lastScrollTopRef.current = scrollRoot.scrollTop;
      }
      const previousScrollTop = lastScrollTopRef.current;
      if (userScrollIntentRef.current && previousScrollTop !== null) {
        if (scrollRoot.scrollTop < previousScrollTop) userScrollDirectionRef.current = 'up';
        else if (scrollRoot.scrollTop > previousScrollTop) userScrollDirectionRef.current = 'down';
      }
      lastScrollTopRef.current = scrollRoot.scrollTop;
      const distanceFromBottom =
        scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight;
      if (distanceFromBottom <= 16) {
        isPinnedToBottomRef.current = true;
        userScrollIntentRef.current = false;
        userScrollDirectionRef.current = null;
      } else if (userScrollIntentRef.current) {
        isPinnedToBottomRef.current = false;
      }
      if (isScrollingToBottomRef.current) {
        if (distanceFromBottom <= 16) isScrollingToBottomRef.current = false;
        setShowScrollToBottom(false);
        return;
      }
      setShowScrollToBottom(
        userScrollIntentRef.current &&
          userScrollDirectionRef.current === 'up' &&
          shouldShowScrollToBottomButton(distanceFromBottom),
      );
    };

    const markUserScrollIntent = (event: WheelEvent | TouchEvent) => {
      userScrollIntentRef.current = true;
      if (typeof WheelEvent !== 'undefined' && event instanceof WheelEvent) {
        userScrollDirectionRef.current = event.deltaY < 0 ? 'up' : 'down';
      }
    };
    const markKeyboardScrollIntent = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) {
        userScrollIntentRef.current = true;
        userScrollDirectionRef.current =
          ['ArrowUp', 'PageUp', 'Home'].includes(event.key) ? 'up' : 'down';
      }
    };

    const schedulePinnedCheck = () => {
      if (pendingPinFrame !== null) return;
      pendingPinFrame = window.requestAnimationFrame(() => {
        pendingPinFrame = null;
        updatePinnedState();
      });
    };
    window.addEventListener('scroll', schedulePinnedCheck, { passive: true });
    document.addEventListener('scroll', schedulePinnedCheck, { passive: true, capture: true });
    document.addEventListener('wheel', markUserScrollIntent, { passive: true });
    document.addEventListener('touchmove', markUserScrollIntent, { passive: true });
    document.addEventListener('keydown', markKeyboardScrollIntent);
    schedulePinnedCheck();

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            scrollToBottom();
            schedulePinnedCheck();
          });
    [chatRootRef.current, chatContentRef.current, messageListRef.current].forEach((element) => {
      if (element) observer?.observe(element);
    });
    return () => {
      observer?.disconnect();
      if (pendingPinFrame !== null) window.cancelAnimationFrame(pendingPinFrame);
      window.removeEventListener('scroll', schedulePinnedCheck);
      document.removeEventListener('scroll', schedulePinnedCheck, true);
      document.removeEventListener('wheel', markUserScrollIntent);
      document.removeEventListener('touchmove', markUserScrollIntent);
      document.removeEventListener('keydown', markKeyboardScrollIntent);
    };
  }, [activeThread.id, activeSubTab, isAnonymousMode, getScrollTarget, scrollToBottom]);

  useEffect(() => {
    if (!isKeyboardOpen || activeSubTab !== 'chat' || messages.length === 0) return;
    const onViewportResize = () => scrollToBottom();
    onViewportResize();
    window.visualViewport?.addEventListener('resize', onViewportResize);
    return () => window.visualViewport?.removeEventListener('resize', onViewportResize);
  }, [isKeyboardOpen, activeSubTab, messages.length, scrollToBottom]);

  const markActionState = (messageId: string, patch: { aplicado?: boolean; recusado?: boolean }) => {
    updateDisplayedMessages((prev) =>
      prev.map((m) => (m.id === messageId && m.acao ? { ...m, acao: { ...m.acao, ...patch } } : m)),
    );
  };

  const advancePermissionQueueStep = () => {
    setPermissionQueueMeta((prev) =>
      prev && prev.total > 1
        ? { step: Math.min(prev.total, prev.step + 1), total: prev.total }
        : prev,
    );
  };

  const clearPendingPermission = () => {
    setPendingPermission(null);
    setPermissionQueueMeta(null);
  };

  const openPermissionPopup = (
    messageId: string,
    action: ChatActionPayload,
    initialError: string | null = null,
    followUpGmail?: GmailActionPayload,
    followUpWhatsApp?: WhatsAppActionPayload,
    advanceQueue = false,
  ) => {
    setPermissionError(initialError);
    if (advanceQueue) {
      advancePermissionQueueStep();
    } else {
      const followUpCount =
        (followUpGmail && followUpGmail.tipo !== 'nenhuma' ? 1 : 0) +
        (followUpWhatsApp && followUpWhatsApp.tipo === 'enviar_mensagem' ? 1 : 0);
      setPermissionQueueMeta({ step: 1, total: 1 + followUpCount });
    }
    setPendingPermission({
      kind: 'calendar',
      messageId,
      action,
      ...(followUpGmail ? { followUpGmail } : {}),
      ...(followUpWhatsApp ? { followUpWhatsApp } : {}),
    });
  };

  const openAppPermissionPopup = (
    messageId: string,
    operations: AppMutationOperation[],
    stagedMessage?: ChatMessage,
    resolvedMode?: ChatMode,
    queueTotal = 1,
  ) => {
    setPermissionError(null);
    setPermissionQueueMeta({ step: 1, total: Math.max(1, queueTotal) });
    setPendingPermission({ kind: 'app', messageId, operations, stagedMessage, resolvedMode });
  };

  const executeApprovedPermission = async (enableAlwaysAllow: boolean) => {
    if (!pendingPermission || executingPermission) return;

    if (pendingPermission.kind === 'app') {
      const { messageId, operations, stagedMessage, resolvedMode } = pendingPermission;
      setExecutingPermission(true);
      setPermissionError(null);
      try {
        const queuedCalendarAction = stagedMessage?.acao;
        const queuedCalendarDescriptor =
          googleCalendarConnected &&
          queuedCalendarAction &&
          (queuedCalendarAction.tipo === 'gerenciar_google_calendar' ||
            (queuedCalendarAction.tipo === 'adicionar_missoes' &&
              queuedCalendarAction.adicionarAoCalendario))
            ? buildCalendarPermissionDescriptor(queuedCalendarAction)
            : null;
        const queuedGmailAction =
          googleCalendarConnected && !gmailAuthNeeded ? stagedMessage?.acaoGmail : undefined;
        const queuedWhatsAppAction = whatsappConnected ? stagedMessage?.acaoWhatsApp : undefined;
        const hasFollowUpPermission = Boolean(
          (queuedCalendarDescriptor &&
            !(alwaysAllowCalendarWrites && queuedCalendarDescriptor.canAlwaysAllow)) ||
            (queuedGmailAction && queuedGmailAction.tipo !== 'nenhuma') ||
            (queuedWhatsAppAction && queuedWhatsAppAction.tipo === 'enviar_mensagem'),
        );
        const preMutationMissions = state.missions;
        const res = onApplyOrionAppMutations(operations, {
          suppressToast: hasFollowUpPermission,
        });
        if (enableAlwaysAllow) {
          onEnableAlwaysAllowAppEdits();
        }
        const appliedSteps: OrionTraceStep[] =
          res.traceSteps.length > 0
            ? res.traceSteps
            : [
                {
                  id: `app-applied-${Date.now().toString(36)}`,
                  kind: 'tool',
                  title: 'Alterações aplicadas no app META',
                  status: 'done',
                },
              ];
        const appliedSummary =
          res.summaryLines.length > 0
            ? res.summaryLines
            : ['Alterações aplicadas no app META'];

        if (stagedMessage) {
          const prevSteps = (stagedMessage.etapasPensamento || []).filter(
            (s) => !s.id.startsWith('app-perm-'),
          );
          const committedMsg: ChatMessage = {
            ...stagedMessage,
            operacoesAppStatus: 'aplicado',
            missionsUndoSnapshot: preMutationMissions,
            resumoExecucaoApp: appliedSummary,
            lastCreatedItems: (stagedMessage.lastSuggestedItems || []).flatMap((suggestion) => {
              const created = res.nextState.missions.find(
                (mission) =>
                  mission.title === suggestion.titulo &&
                  mission.date === suggestion.data &&
                  mission.time === suggestion.horario,
              );
              return created
                ? [
                    {
                      missionId: created.id,
                      title: created.title,
                      date: created.date,
                      time: created.time,
                    },
                  ]
                : [];
            }),
            etapasPensamento: [...prevSteps, ...appliedSteps],
          };
          updateDisplayedMessages(
            (prev) => [...prev, committedMsg],
            resolvedMode || 'geral',
            [committedMsg],
          );

          const queuedCalAction = committedMsg.acao;
          const queuedGmail =
            googleCalendarConnected && !gmailAuthNeeded ? committedMsg.acaoGmail : undefined;
          const queuedWhatsApp = whatsappConnected ? committedMsg.acaoWhatsApp : undefined;

          if (
            googleCalendarConnected &&
            queuedCalAction &&
            (queuedCalAction.tipo === 'gerenciar_google_calendar' ||
              (queuedCalAction.tipo === 'adicionar_missoes' && queuedCalAction.adicionarAoCalendario))
          ) {
            const calDesc = buildCalendarPermissionDescriptor(queuedCalAction);
            if (calDesc) {
              if (alwaysAllowCalendarWrites && calDesc.canAlwaysAllow) {
                try {
                  await onExecuteGoogleCalendarAction(queuedCalAction);
                  markActionState(committedMsg.id, { aplicado: true, recusado: false });
                } catch (calErr) {
                  const calErrMsg =
                    calErr instanceof Error
                      ? calErr.message
                      : 'Não foi possível concluir a alteração automática no Google Calendar. Confirme abaixo.';
                  openPermissionPopup(
                    committedMsg.id,
                    queuedCalAction,
                    calErrMsg,
                    queuedGmail,
                    queuedWhatsApp,
                    true,
                  );
                  return;
                }
              } else {
                openPermissionPopup(
                  committedMsg.id,
                  queuedCalAction,
                  null,
                  queuedGmail,
                  queuedWhatsApp,
                  true,
                );
                return;
              }
            } else {
              setError(
                'Não foi possível preparar nenhuma alteração válida no Google Calendar (verifique se o evento existe e pode ser editado).',
              );
            }
          }

          if (queuedGmail && queuedGmail.tipo !== 'nenhuma') {
            advancePermissionQueueStep();
            setPendingPermission({
              kind: 'gmail',
              messageId: committedMsg.id,
              gmailAction: queuedGmail,
              followUpWhatsApp: queuedWhatsApp,
            });
            return;
          }
          if (queuedWhatsApp && queuedWhatsApp.tipo === 'enviar_mensagem') {
            advancePermissionQueueStep();
            setPendingPermission({
              kind: 'whatsapp',
              messageId: committedMsg.id,
              whatsappAction: queuedWhatsApp,
            });
            return;
          }
        } else {
          updateDisplayedMessages((prev) =>
            prev.map((m) => {
              if (m.id !== messageId) return m;
              const prevSteps = (m.etapasPensamento || []).filter(
                (s) => !s.id.startsWith('app-perm-'),
              );
              return {
                ...m,
                operacoesAppStatus: 'aplicado',
                missionsUndoSnapshot: preMutationMissions,
                resumoExecucaoApp: appliedSummary,
                etapasPensamento: [...prevSteps, ...appliedSteps],
              };
            }),
          );
        }
        clearPendingPermission();
      } catch (err) {
        setPermissionError(
          err instanceof Error
            ? err.message
            : 'Não foi possível aplicar estas alterações no app META.',
        );
      } finally {
        setExecutingPermission(false);
      }
      return;
    }

    if (pendingPermission.kind === 'gmail') {
      const { messageId, gmailAction, followUpWhatsApp } = pendingPermission;
      setExecutingPermission(true);
      setPermissionError(null);
      const runGmailWithToken = async (tok: string) => {
        if (gmailAction.tipo === 'enviar_email') {
          if (!gmailAction.para || !gmailAction.corpo) {
            throw new Error('Destinatário ou conteúdo do e-mail ausente.');
          }
          await sendGmailMessage(tok, {
            to: gmailAction.para,
            subject: gmailAction.assunto || '(Sem assunto)',
            body: gmailAction.corpo,
          });
        } else if (gmailAction.tipo === 'arquivar_email' && gmailAction.messageId) {
          await modifyGmailMessage(tok, gmailAction.messageId, 'archive');
        } else if (gmailAction.tipo === 'marcar_lido' && gmailAction.messageId) {
          await modifyGmailMessage(tok, gmailAction.messageId, 'mark_read');
        }
      };

      try {
        let token = getCalendarAccessToken() || (await tryRefreshGoogleAccessToken());
        if (!token) {
          throw new Error('Sessão do Gmail expirada. Reconecte sua conta Google.');
        }
        try {
          await runGmailWithToken(token);
        } catch (firstErr) {
          if (firstErr instanceof GmailAuthError) {
            const refreshed = await tryRefreshGoogleAccessToken();
            if (refreshed && refreshed !== token) {
              token = refreshed;
              await runGmailWithToken(token);
            } else {
              throw firstErr;
            }
          } else {
            throw firstErr;
          }
        }
        updateDisplayedMessages((prev) =>
          prev.map((m) =>
            m.id === messageId && m.acaoGmail
              ? { ...m, acaoGmail: { ...m.acaoGmail, aplicado: true, recusado: false } }
              : m,
          ),
        );
        if (followUpWhatsApp && followUpWhatsApp.tipo === 'enviar_mensagem' && whatsappConnected) {
          advancePermissionQueueStep();
          setPendingPermission({
            kind: 'whatsapp',
            messageId,
            whatsappAction: followUpWhatsApp,
          });
          return;
        }
        clearPendingPermission();
      } catch (err) {
        setPermissionError(
          err instanceof Error ? err.message : 'Não foi possível concluir esta ação no Gmail.',
        );
      } finally {
        setExecutingPermission(false);
      }
      return;
    }

    if (pendingPermission.kind === 'whatsapp') {
      const { messageId, whatsappAction } = pendingPermission;
      setExecutingPermission(true);
      setPermissionError(null);
      try {
        if (!whatsappAction.para || !whatsappAction.mensagem) {
          throw new Error('Contato ou mensagem do WhatsApp ausente.');
        }
        await sendWhatsAppMessage(whatsappAction.para, whatsappAction.mensagem);
        updateDisplayedMessages((prev) =>
          prev.map((m) =>
            m.id === messageId && m.acaoWhatsApp
              ? { ...m, acaoWhatsApp: { ...m.acaoWhatsApp, aplicado: true, recusado: false } }
              : m,
          ),
        );
        clearPendingPermission();
      } catch (err) {
        setPermissionError(
          err instanceof Error ? err.message : 'Não foi possível enviar a mensagem no WhatsApp.',
        );
      } finally {
        setExecutingPermission(false);
      }
      return;
    }

    const { messageId, action, followUpGmail, followUpWhatsApp } = pendingPermission;
    setExecutingPermission(true);
    setPermissionError(null);
    try {
      await onExecuteGoogleCalendarAction(action);
      if (enableAlwaysAllow) {
        onEnableAlwaysAllowCalendar();
      }
      markActionState(messageId, { aplicado: true, recusado: false });
      if (followUpGmail && followUpGmail.tipo !== 'nenhuma' && googleCalendarConnected && !gmailAuthNeeded) {
        advancePermissionQueueStep();
        setPendingPermission({
          kind: 'gmail',
          messageId,
          gmailAction: followUpGmail,
          followUpWhatsApp,
        });
        return;
      }
      if (followUpWhatsApp && followUpWhatsApp.tipo === 'enviar_mensagem' && whatsappConnected) {
        advancePermissionQueueStep();
        setPendingPermission({
          kind: 'whatsapp',
          messageId,
          whatsappAction: followUpWhatsApp,
        });
        return;
      }
      clearPendingPermission();
    } catch (err) {
      setPermissionError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir esta ação no Google Calendar.',
      );
    } finally {
      setExecutingPermission(false);
    }
  };

  const handleDeclinePermission = () => {
    if (pendingPermission) {
      if (pendingPermission.kind === 'app') {
        const { messageId, stagedMessage, resolvedMode } = pendingPermission;
        if (stagedMessage) {
          const updatedSteps = (stagedMessage.etapasPensamento || []).map((s) =>
            s.id.startsWith('app-perm-')
              ? {
                  ...s,
                  title: 'Alterações no META recusadas pelo usuário',
                  detail: 'Nenhuma mudança foi feita na sua rotina.',
                  status: 'done' as const,
                }
              : s,
          );
          const declinedMsg: ChatMessage = {
            ...stagedMessage,
            operacoesAppStatus: 'recusado',
            etapasPensamento: updatedSteps,
          };
          updateDisplayedMessages(
            (prev) => [...prev, declinedMsg],
            resolvedMode || 'geral',
            [declinedMsg],
          );

          const queuedCalAction = googleCalendarConnected ? declinedMsg.acao : undefined;
          const queuedGmail =
            googleCalendarConnected && !gmailAuthNeeded ? declinedMsg.acaoGmail : undefined;
          const queuedWhatsApp = whatsappConnected ? declinedMsg.acaoWhatsApp : undefined;

          if (
            googleCalendarConnected &&
            queuedCalAction &&
            (queuedCalAction.tipo === 'gerenciar_google_calendar' ||
              (queuedCalAction.tipo === 'adicionar_missoes' && queuedCalAction.adicionarAoCalendario))
          ) {
            const calDesc = buildCalendarPermissionDescriptor(queuedCalAction);
            if (calDesc) {
              openPermissionPopup(
                declinedMsg.id,
                queuedCalAction,
                null,
                queuedGmail,
                queuedWhatsApp,
                true,
              );
              return;
            }
          }
          if (queuedGmail && queuedGmail.tipo !== 'nenhuma') {
            advancePermissionQueueStep();
            setPendingPermission({
              kind: 'gmail',
              messageId: declinedMsg.id,
              gmailAction: queuedGmail,
              followUpWhatsApp: queuedWhatsApp,
            });
            return;
          }
          if (queuedWhatsApp && queuedWhatsApp.tipo === 'enviar_mensagem') {
            advancePermissionQueueStep();
            setPendingPermission({
              kind: 'whatsapp',
              messageId: declinedMsg.id,
              whatsappAction: queuedWhatsApp,
            });
            return;
          }
        } else {
          updateDisplayedMessages((prev) =>
            prev.map((m) => {
              if (m.id !== messageId) return m;
              const updatedSteps = (m.etapasPensamento || []).map((s) =>
                s.id.startsWith('app-perm-')
                  ? {
                      ...s,
                      title: 'Alterações no META recusadas pelo usuário',
                      detail: 'Nenhuma mudança foi feita na sua rotina.',
                      status: 'done' as const,
                    }
                  : s,
              );
              return {
                ...m,
                operacoesAppStatus: 'recusado',
                etapasPensamento: updatedSteps,
              };
            }),
          );
        }
      } else if (pendingPermission.kind === 'gmail') {
        updateDisplayedMessages((prev) =>
          prev.map((m) =>
            m.id === pendingPermission.messageId && m.acaoGmail
              ? { ...m, acaoGmail: { ...m.acaoGmail, recusado: true } }
              : m,
          ),
        );
      } else if (pendingPermission.kind === 'whatsapp') {
        updateDisplayedMessages((prev) =>
          prev.map((m) =>
            m.id === pendingPermission.messageId && m.acaoWhatsApp
              ? { ...m, acaoWhatsApp: { ...m.acaoWhatsApp, recusado: true } }
              : m,
          ),
        );
      } else {
        markActionState(pendingPermission.messageId, { recusado: true });
      }
    }
    setPermissionError(null);
    clearPendingPermission();
  };

  const handleInlineGoogleCalendarConnect = async (
    source: 'calendar' | 'gmail' = 'calendar',
  ) => {
    if (connectingCalendarInline) return;
    setConnectingCalendarInline(true);
    setInlineCalendarError(null);
    try {
      const freshEvents = await onConnectGoogleCalendarFromChat();
      setGmailAuthNeeded(false);
      // Automatically continue the conversation with the newly connected Google account!
      if (!loading) {
        if (source === 'gmail') {
          void sendMessage(
            'Acabei de conectar minha conta Google com acesso ao Gmail. Pode ler meus e-mails e continuar!',
            'geral',
            {
              googleConnectedOverride: true,
              calendarEventsOverride: freshEvents,
              gmailReadyOverride: true,
            },
          );
        } else {
          void sendMessage(
            'Acabei de conectar o Google Calendar. Pode continuar!',
            'geral',
            { googleConnectedOverride: true, calendarEventsOverride: freshEvents },
          );
        }
      }
    } catch (err) {
      setInlineCalendarError(
        err instanceof Error
          ? err.message
          : source === 'gmail'
            ? 'Não foi possível conectar ao Gmail agora. Tente novamente.'
            : 'Não foi possível conectar ao Google Calendar agora. Tente novamente.',
      );
    } finally {
      setConnectingCalendarInline(false);
    }
  };

  const sendMessage = async (
    textOverride?: string,
    _modeOverride?: ChatMode,
    runtimeOverrides?: {
      googleConnectedOverride?: boolean;
      calendarEventsOverride?: GoogleCalendarEvent[];
      gmailReadyOverride?: boolean;
      whatsappConnectedOverride?: boolean;
    },
  ) => {
    const rawText = (textOverride ?? draft.getText()).trim();
    const activeAttachments = attachments;
    const hasActiveAttachments = activeAttachments.length > 0;
    if ((!rawText && !hasActiveAttachments) || loading || sendingLockRef.current) return;
    sendingLockRef.current = true;

    const turnRequestId = ++requestIdRef.current;
    chatAbortControllerRef.current?.abort();
    const abortController = new AbortController();
    chatAbortControllerRef.current = abortController;
    const isTurnStale = () =>
      abortController.signal.aborted || requestIdRef.current !== turnRequestId;

    const text =
      rawText ||
      `[Anexo(s): ${activeAttachments.map((a) => a.name).join(', ')}]`;
    const targetMode: ChatMode = _modeOverride ?? selectedChatMode ?? 'geral';
    const isGoogleConnectedNow =
      runtimeOverrides?.googleConnectedOverride ?? googleCalendarConnected;
    const currentCalendarEvents = runtimeOverrides?.calendarEventsOverride ?? googleEvents;

    draft.setText('');
    setAttachments([]);
    setError(null);
    setErrorCode(null);
    setInlineCalendarError(null);
    setShowQuickMenu(false);
    setShowMoreSheet(false);
    setShowStarterSuggestions(false);

    const attachmentContext =
      activeAttachments.length > 0
        ? `\n\n[Anexos: ${activeAttachments
            .map((a) => (a.textContent ? `${a.name}: ${a.textContent.slice(0, 600)}` : a.name))
            .join(' | ')}]`
        : '';
    const projectContext =
      !isAnonymousMode && activeProject
        ? `[Projeto ativo: ${activeProject.name}${activeProject.description ? ` — ${activeProject.description}` : ''}]\n`
        : '';
    const instructionsContext = customInstructions.trim()
      ? `[Instruções do usuário: ${customInstructions.trim()}]\n`
      : '';
    const outboundContent = `${projectContext}${instructionsContext}${text}${attachmentContext}`;

    const userMsg: ChatMessage = {
      id: `chat-u-${Date.now().toString(36)}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      mode: targetMode,
    };

    const nextHistory = [...messages, userMsg];
    const requestHistory =
      outboundContent === text
        ? nextHistory
        : [...messages, { ...userMsg, content: outboundContent }];
    isPinnedToBottomRef.current = true;
    updateDisplayedMessages(() => nextHistory, targetMode, [userMsg]);
    scrollToBottom('auto');

    const initialLiveSteps = buildLiveThinkingSteps(text, targetMode, isGoogleConnectedNow);
    setLiveTraceSteps(initialLiveSteps);
    setLoading(true);

    try {
      const mentionsCalendarOrAgenda =
        detectCalendarIntentInPrompt(text) ||
        /\b(google\s*calendar|calend[aá]rio|agenda|evento|compromisso|ontem|hoje|amanh[aã]|semana|hor[aá]rio|rotina|reuni[aã]o|lembrete|30\s*dias|m[eê]s|tudo|todos|exclua|apague|limpe|duplicad\w*|substitu\w*|grade|dia|reconhe\w*)\b/i.test(
          text,
        );

      let activeCalendarEvents = currentCalendarEvents;
      if (
        isGoogleConnectedNow &&
        !runtimeOverrides?.calendarEventsOverride &&
        onRefreshGoogleEvents &&
        (mentionsCalendarOrAgenda || activeCalendarEvents.length === 0)
      ) {
        try {
          const fresh = await onRefreshGoogleEvents();
          if (
            Array.isArray(fresh) &&
            (fresh.length > 0 || getLastCalendarSyncDiagnostics() !== null || activeCalendarEvents.length === 0)
          ) {
            activeCalendarEvents = fresh;
          }
        } catch {
          // Non-fatal: keep existing cached Calendar events
        }
      }
      const activeCalendarDiagnostics =
        googleCalendarDiagnostics || getLastCalendarSyncDiagnostics();

      let activeGmailMessages = gmailMessages;
      let isGmailConnectedNow = runtimeOverrides?.gmailReadyOverride
        ? true
        : isGoogleConnectedNow && !gmailAuthNeeded;
      const googleToken = isGoogleConnectedNow
        ? getCalendarAccessToken() || (await tryRefreshGoogleAccessToken())
        : null;
      const mentionsGmail = /\bgmail\b|e-?mail|caixa de entrada|correio/i.test(text);
      if (
        isGoogleConnectedNow &&
        googleToken &&
        (mentionsGmail || activeGmailMessages.length === 0)
      ) {
        try {
          const fetched = await fetchRecentGmailMessages(googleToken, 15);
          activeGmailMessages = fetched;
          setGmailMessages(fetched);
          setGmailAuthNeeded(false);
          isGmailConnectedNow = true;
        } catch (err) {
          if (err instanceof GmailAuthError) {
            const refreshed = await tryRefreshGoogleAccessToken();
            if (refreshed && refreshed !== googleToken) {
              try {
                const retryFetched = await fetchRecentGmailMessages(refreshed, 15);
                activeGmailMessages = retryFetched;
                setGmailMessages(retryFetched);
                setGmailAuthNeeded(false);
                isGmailConnectedNow = true;
              } catch {
                isGmailConnectedNow = false;
                setGmailAuthNeeded(true);
                setGmailMessages([]);
                activeGmailMessages = [];
              }
            } else {
              isGmailConnectedNow = false;
              setGmailAuthNeeded(true);
              setGmailMessages([]);
              activeGmailMessages = [];
            }
          }
          // Otherwise keep existing cached Gmail messages
        }
      }

      let isWhatsAppConnectedNow =
        runtimeOverrides?.whatsappConnectedOverride ?? whatsappConnected;
      const mentionsWhatsApp =
        /\bwhatsapp\b|\bwpp\b|\bzap\b|\bmensagem\b|\benviar para\b|\bmandar para\b/i.test(text);
      if (mentionsWhatsApp || !isWhatsAppConnectedNow) {
        try {
          if (await canAutoAccessProtectedBackend()) {
            const waStatus = await fetchWhatsAppStatus();
            isWhatsAppConnectedNow = waStatus.status === 'connected';
            setWhatsappConnected(isWhatsAppConnectedNow);
          }
        } catch {
          // Non-fatal
        }
      }

      if (isTurnStale()) return;

      const requestState = isAnonymousMode ? { ...state, orionMemories: [] } : state;
      const response = await requestOrionChat({
        conversationId: isAnonymousMode ? anonymousSessionId : activeThread.id,
        messages: requestHistory,
        preferredMode: targetMode,
        state: requestState,
        todayStr,
        calendarEvents: activeCalendarEvents,
        calendarDiagnostics: activeCalendarDiagnostics,
        googleConnected: isGoogleConnectedNow,
        gmailConnected: isGmailConnectedNow,
        gmailMessages: activeGmailMessages,
        signal: abortController.signal,
      });

      if (isTurnStale()) return;

      const resolvedMode: ChatMode = 'geral';

      // 1. Evaluate proposed META app operations (with alias normalization, anaphora memory & symbol fallbacks)
      const nowForOps = new Date();
      const currentTimeStr = `${String(nowForOps.getHours()).padStart(2, '0')}:${String(nowForOps.getMinutes()).padStart(2, '0')}`;
      const responseEngine =
        response.executionAudit?.engine || response.orionTelemetry?.engine;
      const proposedAppOps = resolveAppOperationsWithFallback(
        response.operacoesApp,
        text,
        response.resposta || '',
        state,
        todayStr,
        {
          legacyAction: response.acao,
          conversationHistory: messages,
          currentTime: currentTimeStr,
          engine: responseEngine,
        },
      );
      const appPermDescriptor =
        proposedAppOps.length > 0
          ? buildAppPermissionDescriptor(proposedAppOps, state, todayStr)
          : null;
      const shouldAutoApplyAppOps = Boolean(
        appPermDescriptor && (!appPermDescriptor.isDestructive || alwaysAllowAppEdits),
      );

      let appMutationResult: AppMutationResult = {
        nextState: state,
        traceSteps: [],
        summaryLines: [],
        changedCount: 0,
      };
      if (shouldAutoApplyAppOps && proposedAppOps.length > 0) {
        appMutationResult = onApplyOrionAppMutations(proposedAppOps);
      }

      // 2. Persist newly learned durable facts (LLM + deterministic user routine facts) into Orion memory
      const implicitMemories = extractImplicitUserMemories(text).map((m) => ({
        content: m.content,
        category: m.category,
        source: 'usuario' as const,
      }));
      const llmMemories = Array.isArray(response.memoriasParaSalvar)
        ? response.memoriasParaSalvar.map((m) => ({
            content: m.content,
            category: m.category,
            source: 'orion' as const,
          }))
        : [];
      const combinedMemories = [...llmMemories, ...implicitMemories];
      let savedMemoryTexts: string[] | undefined;
      if (
        combinedMemories.length > 0 &&
        shouldPersistMemoriesForTurn({ isAnonymousMode, memoryEnabled })
      ) {
        const added = onSaveMemories(combinedMemories);
        if (added.length > 0) {
          savedMemoryTexts = added.map((a) => a.content);
        }
      }

      const resolvedCalendarAction = resolveCalendarActionWithFallback({
        rawAction: response.acao,
        userPrompt: text,
        aiResponseText: response.resposta || '',
        todayStr,
        googleConnected: isGoogleConnectedNow,
        calendarEvents: activeCalendarEvents,
        conversationHistory: messages,
        stateMissions: state.missions,
        attributes: state.attributes,
        currentAppOps: proposedAppOps,
      });

      const appHandlesMissionCreateOnly =
        proposedAppOps.some((op) => op.tipo === 'adicionar_missoes') &&
        !resolvedCalendarAction?.adicionarAoCalendario;

      const needsGoogleConnect =
        !isGoogleConnectedNow &&
        (Boolean(response.precisaConectarGoogleCalendar) ||
          (response.acao?.tipo === 'gerenciar_google_calendar' && !isGoogleConnectedNow) ||
          (/google\s*calendar/i.test(text) && !isGoogleConnectedNow) ||
          isUniversalCalendarDeleteIntent(text));

      const needsGmailConnect =
        !isGmailConnectedNow &&
        (Boolean(response.precisaConectarGmail) ||
          /\bgmail\b|e-?mail|caixa de entrada|correio/i.test(text));

      const needsWhatsAppConnect =
        !isWhatsAppConnectedNow &&
        (Boolean(response.precisaConectarWhatsApp) ||
          /\bwhatsapp\b|\bwpp\b|\bzap\b/i.test(text));

      const validAction: ChatActionPayload | undefined = appHandlesMissionCreateOnly
        ? undefined
        : resolvedCalendarAction;

      const validGmailAction: GmailActionPayload | undefined =
        response.acaoGmail && response.acaoGmail.tipo !== 'nenhuma'
          ? { ...response.acaoGmail, aplicado: false, recusado: false }
          : undefined;

      const validWhatsAppAction: WhatsAppActionPayload | undefined =
        response.acaoWhatsApp && response.acaoWhatsApp.tipo === 'enviar_mensagem'
          ? { ...response.acaoWhatsApp, aplicado: false, recusado: false }
          : undefined;

      // 3. Build rich Claude-style trace steps for the "Resumo" bottom sheet
      const appReadItems = buildAppReadSummary(state, todayStr);
      const finalTraceSteps: OrionTraceStep[] = [
        {
          id: `thought-${Date.now().toString(36)}`,
          kind: 'thought',
          title:
            response.pensamentoCurto?.trim() ||
            (appPermDescriptor && !shouldAutoApplyAppOps
              ? 'Li o estado atual do app META e solicitei sua permissão antes de alterar.'
              : appMutationResult.traceSteps.length > 0
                ? 'Li os itens atuais do META e apliquei as alterações autorizadas.'
                : needsGoogleConnect
                  ? 'Verifiquei o acesso ao Google Calendar para consultar sua agenda.'
                  : 'Li sua rotina atual, hábitos, foco e memórias salvas no META.'),
          status: 'done',
        },
        {
          id: `read-app-${Date.now().toString(36)}`,
          kind: 'tool',
          title: 'Leu o estado atual do app META',
          detail: `${state.missions.length} missões, ${state.habits.length} hábitos e ${memories.length} memórias verificados.`,
          items: appReadItems,
          status: 'done',
        },
        ...(isGoogleConnectedNow && mentionsCalendarOrAgenda
          ? [
              {
                id: `read-cal-${Date.now().toString(36)}`,
                kind: 'calendar' as const,
                title: `Leu ${activeCalendarEvents.length} ${activeCalendarEvents.length === 1 ? 'evento' : 'eventos'} do Google Calendar`,
                detail: activeCalendarDiagnostics?.calendars.length
                  ? `Agendas: ${activeCalendarDiagnostics.calendars
                      .map((c) => `${c.summary} (${c.eventCount})`)
                      .join(' · ')}`
                  : undefined,
                items: activeCalendarEvents
                  .slice(0, 12)
                  .map(
                    (ev) =>
                      `${ev.date} ${ev.allDay ? '(dia todo)' : ev.startTime || ''} · ${ev.summary}`,
                  ),
                status: 'done' as const,
              },
            ]
          : []),
        ...appMutationResult.traceSteps,
      ];

      if (response.pesquisaWebRealizada || (response.webSearchResults && response.webSearchResults.length > 0)) {
        const qLabel = response.pesquisaWebRealizada || text.slice(0, 70);
        finalTraceSteps.push({
          id: `web-${Date.now().toString(36)}`,
          kind: 'web',
          title: `Pesquisou “${qLabel}”`,
          detail: qLabel,
          sources: response.webSearchResults,
          status: 'done',
        });
      }

      if (appPermDescriptor && !shouldAutoApplyAppOps) {
        finalTraceSteps.push({
          id: `app-perm-${Date.now().toString(36)}`,
          kind: 'tool',
          title: 'Solicitou permissão para alterar o META',
          detail: appPermDescriptor.headline,
          items: appPermDescriptor.details.map((d) => `${d.actionLabel}: ${d.title}`),
          status: 'needs_auth',
        });
      }

      const calendarDescriptor =
        validAction &&
        (validAction.tipo === 'gerenciar_google_calendar' ||
          (validAction.tipo === 'adicionar_missoes' && validAction.adicionarAoCalendario))
          ? buildCalendarPermissionDescriptor(validAction)
          : null;

      const calendarValidationWarning =
        isGoogleConnectedNow &&
        !needsGoogleConnect &&
        !calendarDescriptor &&
        (response.acao?.tipo === 'gerenciar_google_calendar' ||
          (validAction &&
            (validAction.tipo === 'gerenciar_google_calendar' ||
              (validAction.tipo === 'adicionar_missoes' && validAction.adicionarAoCalendario))))
          ? 'Não foi possível preparar nenhuma alteração válida no Google Calendar (verifique se o evento existe e pode ser editado).'
          : null;

      if (needsGoogleConnect) {
        finalTraceSteps.push({
          id: `cal-auth-${Date.now().toString(36)}`,
          kind: 'calendar',
          title: 'Solicitou acesso ao Google Calendar',
          detail: 'O Orion precisa que você toque em Conectar para ler ou alterar eventos da sua conta Google.',
          status: 'needs_auth',
        });
      } else if (calendarDescriptor && validAction) {
        finalTraceSteps.push({
          id: `cal-action-${Date.now().toString(36)}`,
          kind: 'calendar',
          title: validAction.tituloCard || 'Preparou alteração no Google Calendar',
          detail: 'Aguardando sua confirmação no pop-up de permissão.',
          status: 'done',
        });
      } else if (calendarValidationWarning) {
        finalTraceSteps.push({
          id: `cal-warn-${Date.now().toString(36)}`,
          kind: 'calendar',
          title: 'Alteração no Google Calendar não pôde ser montada',
          detail: calendarValidationWarning,
          status: 'needs_auth',
        });
      }

      if (needsGmailConnect) {
        finalTraceSteps.push({
          id: `gmail-auth-${Date.now().toString(36)}`,
          kind: 'gmail',
          title: 'Solicitou acesso ao Gmail',
          detail: 'Toque em Conectar para o Orion ler ou organizar seus e-mails.',
          status: 'needs_auth',
        });
      } else if (validGmailAction) {
        finalTraceSteps.push({
          id: `gmail-action-${Date.now().toString(36)}`,
          kind: 'gmail',
          title: 'Preparou ação no Gmail',
          detail: validGmailAction.motivo || 'Aguardando confirmação para executar no Gmail.',
          status: 'done',
        });
      }

      if (needsWhatsAppConnect) {
        finalTraceSteps.push({
          id: `wa-auth-${Date.now().toString(36)}`,
          kind: 'whatsapp',
          title: 'Solicitou conexão do WhatsApp (QR Code)',
          detail: 'Toque em Conectar para parear seu WhatsApp gratuitamente.',
          status: 'needs_auth',
        });
      } else if (validWhatsAppAction) {
        finalTraceSteps.push({
          id: `wa-action-${Date.now().toString(36)}`,
          kind: 'whatsapp',
          title: 'Preparou envio no WhatsApp',
          detail: `Mensagem para ${validWhatsAppAction.nomeContato || validWhatsAppAction.para}`,
          status: 'done',
        });
      }

      if (savedMemoryTexts && savedMemoryTexts.length > 0) {
        finalTraceSteps.push({
          id: `mem-${Date.now().toString(36)}`,
          kind: 'memory',
          title: `Salvou ${savedMemoryTexts.length} ${savedMemoryTexts.length === 1 ? 'memória permanente' : 'memórias permanentes'}`,
          items: savedMemoryTexts,
          status: 'done',
        });
      }

      if (response.orionTelemetry) {
        const t = response.orionTelemetry;
        const engineLabel = t.engine || response.executionAudit?.engine || 'v2';
        const modeLabel = t.route === 'thinking' ? 'Thinking' : 'Fast';
        const fallbackSuffix = t.fallbackUsed
          ? ` · fallback${t.fallbackReason ? `: ${t.fallbackReason}` : ''}`
          : '';
        finalTraceSteps.push({
          id: `telemetry-${Date.now().toString(36)}`,
          kind: 'thought',
          title: `Engine: ${engineLabel} · Modelo: ${t.modelUsed} (${modeLabel}${fallbackSuffix}) · ${t.latencyMs}ms`,
          detail: `${t.lane ? `Lane: ${t.lane} · ` : ''}Busca: ${t.searchProvider}${t.fallbackReason ? ` · ${t.fallbackReason}` : ''}`,
          status: 'done',
        });
      }

      const hasPendingAppPopup = Boolean(appPermDescriptor && !shouldAutoApplyAppOps);
      const hasAppliedAppOps = Boolean(
        shouldAutoApplyAppOps && appMutationResult.changedCount > 0,
      );
      const hasAnyConnectCard = Boolean(needsGoogleConnect || needsGmailConnect || needsWhatsAppConnect);

      const rawReplyText = response.resposta || 'Pronto! Como posso ajudar na sua rotina agora?';
      const queuedModals: { kind: string; details: readonly unknown[] }[] = [];
      if (hasPendingAppPopup && appPermDescriptor) {
        queuedModals.push({ kind: 'app', details: appPermDescriptor.details });
      }
      if (
        calendarDescriptor &&
        validAction &&
        !(isGoogleConnectedNow && alwaysAllowCalendarWrites && calendarDescriptor.canAlwaysAllow)
      ) {
        queuedModals.push({ kind: 'calendar', details: calendarDescriptor.details });
      }
      if (validGmailAction && isGmailConnectedNow) {
        queuedModals.push({ kind: 'gmail', details: [validGmailAction] });
      }
      if (validWhatsAppAction && isWhatsAppConnectedNow) {
        queuedModals.push({ kind: 'whatsapp', details: [validWhatsAppAction] });
      }
      const bulkScope = resolveOrionDateScope(text, todayStr);
      const targetCalendarEvents =
        bulkScope?.kind === 'date' || bulkScope?.kind === 'range'
          ? activeCalendarEvents.filter(
              (event) =>
                event.date >= (bulkScope.startDate || event.date) &&
                event.date <= (bulkScope.endDate || event.date),
            )
          : activeCalendarEvents;
      const readonlyCalendarEvents = targetCalendarEvents.filter(
        (event) =>
          event.canEdit === false ||
          event.eventType === 'birthday' ||
          event.eventType === 'fromGmail',
      );
      const requestsCalendarDeletion = isUniversalCalendarDeleteIntent(text);
      const isPastRangeScope =
        bulkScope?.kind === 'range' && (bulkScope.isPastScope || !bulkScope.startDate);
      const noActionResponse =
        isBulkDeleteIntent(text) &&
        proposedAppOps.length === 0 &&
        !calendarDescriptor &&
        (isGoogleConnectedNow || !isUniversalCalendarDeleteIntent(text))
          ? requestsCalendarDeletion && readonlyCalendarEvents.length > 0
            ? `Não há missões nem eventos removíveis${bulkScope?.startDate ? ` para ${bulkScope.startDate}` : isPastRangeScope ? ' de dias passados' : ''}; encontrei ${readonlyCalendarEvents.length} evento(s) somente leitura no Google Calendar.`
            : requestsCalendarDeletion
              ? bulkScope?.kind === 'date'
                ? `Não há missões nem eventos agendados para ${bulkScope.startDate}.`
                : isPastRangeScope
                  ? 'Não há missões nem eventos agendados de dias passados.'
                  : bulkScope?.kind === 'range'
                    ? `Não há missões nem eventos agendados entre ${bulkScope.startDate} e ${bulkScope.endDate}.`
                    : 'Não há missões nem eventos agendados para remover.'
              : bulkScope?.kind === 'date'
                ? `Não há missões agendadas para ${bulkScope.startDate}.`
                : isPastRangeScope
                  ? 'Não há missões agendadas de dias passados.'
                  : bulkScope?.kind === 'range'
                    ? `Não há missões agendadas entre ${bulkScope.startDate} e ${bulkScope.endDate}.`
                    : 'Não há missões agendadas para remover.'
          : undefined;
      const orionIntent = classifyOrionIntent(text);
      const cleanReplyText = enforceCanonicalTodayDateInProse(
        enforceOrionResponseTruthContract({
          rawResponseText: rawReplyText,
          appliedActions: hasAppliedAppOps ? appMutationResult.summaryLines : [],
          queuedModals,
          hasConnectCard: hasAnyConnectCard,
          noActionResponse,
          intent: orionIntent,
          ledgerOperations: proposedAppOps,
        }),
        todayStr,
      );

      const structuredProposedMissions =
        Array.isArray(response.proposedBlocks) && response.proposedBlocks.length > 0
          ? proposedBlocksToSuggestedMissions(
              response.proposedBlocks,
              state.attributes,
              todayStr,
            )
          : [];
      const advisorySuggestedItems =
        orionIntent === 'ADVISORY_SUGGESTION' && !hasAppliedAppOps
          ? structuredProposedMissions.length > 0
            ? structuredProposedMissions
            : extractSuggestedMissionsFromReply(
                cleanReplyText,
                state.attributes,
                todayStr,
                undefined,
                text,
              )
          : [];
      const lastSuggestedItems =
        proposedAppOps.find((op) => op.tipo === 'adicionar_missoes')?.missoes ||
        (response.acao?.tipo === 'adicionar_missoes'
          ? response.acao.missoesParaAdicionar
          : undefined) ||
        (advisorySuggestedItems.length > 0 ? advisorySuggestedItems : undefined);
      const lastCreatedItems = hasAppliedAppOps
        ? (lastSuggestedItems || []).flatMap((suggestion) => {
            const created = appMutationResult.nextState.missions.find(
              (mission) =>
                mission.title === suggestion.titulo &&
                mission.date === suggestion.data &&
                mission.time === suggestion.horario,
            );
            return created
              ? [
                  {
                    missionId: created.id,
                    title: created.title,
                    date: created.date,
                    time: created.time,
                  },
                ]
              : [];
          })
        : [];
      const lastTargetDate =
        bulkScope?.startDate ||
        lastSuggestedItems?.[0]?.data ||
        proposedAppOps.flatMap((op) => op.edicoesMissoes || []).find((edit) => edit.novaData)?.novaData ||
        [...messages].reverse().find((message) => message.lastTargetDate)?.lastTargetDate;
      const lastTargetPlatform = calendarDescriptor
        ? 'google_calendar'
        : validGmailAction
          ? 'gmail'
          : validWhatsAppAction
            ? 'whatsapp'
            : proposedAppOps.length > 0
              ? 'meta'
              : undefined;

      const hasAnyConcreteClientAction =
        hasAppliedAppOps ||
        proposedAppOps.length > 0 ||
        Boolean(calendarDescriptor) ||
        Boolean(validGmailAction && validGmailAction.tipo !== 'nenhuma') ||
        Boolean(validWhatsAppAction && validWhatsAppAction.tipo === 'enviar_mensagem') ||
        hasAnyConnectCard;
      const reconciledRenderReceipt =
        response.renderReceipt &&
        hasAnyConcreteClientAction &&
        response.renderReceipt.statusBadge === 'Nenhuma Alteração'
          ? {
              visible: false,
              statusBadge: 'Concluído' as const,
              headline: 'Ações executadas com sucesso',
              bullets:
                appMutationResult.summaryLines.length > 0
                  ? appMutationResult.summaryLines
                  : calendarDescriptor
                    ? [`${calendarDescriptor.operationCount} ação(ões) preparada(s) para o Google Calendar`]
                    : ['Ação preparada com sucesso'],
              warnings: [],
            }
          : response.renderReceipt;

      const assistantMsg: ChatMessage = {
        id: `chat-a-${Date.now().toString(36)}`,
        role: 'assistant',
        content: cleanReplyText,
        createdAt: new Date().toISOString(),
        mode: resolvedMode,
        grillMeProgresso: response.grillMeProgresso,
        sugestoesRapidas: sanitizeQuickReplies(response.sugestoesRapidas),
        acao: validAction,
        acaoGmail: validGmailAction,
        acaoWhatsApp: validWhatsAppAction,
        memoriasSalvas: savedMemoryTexts,
        etapasPensamento: finalTraceSteps,
        precisaConectarGoogleCalendar: needsGoogleConnect,
        precisaConectarGmail: needsGmailConnect,
        precisaConectarWhatsApp: needsWhatsAppConnect,
        pesquisaWebRealizada: response.pesquisaWebRealizada,
        webSearchResults: response.webSearchResults,
        resumoExecucaoApp:
          appMutationResult.summaryLines.length > 0 ? appMutationResult.summaryLines : undefined,
        operacoesAppPropostas: appPermDescriptor ? proposedAppOps : undefined,
        operacoesAppStatus: appPermDescriptor
          ? shouldAutoApplyAppOps
            ? 'aplicado'
            : 'pendente'
          : undefined,
        missionsUndoSnapshot: shouldAutoApplyAppOps ? state.missions : undefined,
        proposedBlocks:
          Array.isArray(response.proposedBlocks) && response.proposedBlocks.length > 0
            ? response.proposedBlocks
            : undefined,
        renderReceipt: reconciledRenderReceipt,
        executionAudit: response.executionAudit,
        lastSuggestedItems,
        lastCreatedItems,
        lastTargetDate,
        lastTargetPlatform,
      };

      // Claude-exact flow: pause the assistant's final message behind the permission popup
      // so the popup appears immediately when the AI detects a delete/edit tool call!
      const calendarNeedsPrompt = Boolean(
        calendarDescriptor &&
          validAction &&
          !(
            isGoogleConnectedNow &&
            alwaysAllowCalendarWrites &&
            calendarDescriptor.canAlwaysAllow
          ),
      );
      const gmailNeedsPrompt = Boolean(validGmailAction && isGmailConnectedNow);
      const whatsappNeedsPrompt = Boolean(validWhatsAppAction && isWhatsAppConnectedNow);
      const appNeedsPrompt = Boolean(appPermDescriptor && !shouldAutoApplyAppOps);
      const plannedQueueTotal =
        (appNeedsPrompt ? 1 : 0) +
        (calendarNeedsPrompt ? 1 : 0) +
        (gmailNeedsPrompt ? 1 : 0) +
        (whatsappNeedsPrompt ? 1 : 0);

      if (appNeedsPrompt) {
        setTraceSheetState((prev) =>
          prev.open && prev.isRunning
            ? { open: true, steps: finalTraceSteps, isRunning: false }
            : prev,
        );
        openAppPermissionPopup(
          assistantMsg.id,
          proposedAppOps,
          assistantMsg,
          resolvedMode,
          plannedQueueTotal,
        );
      } else {
        updateDisplayedMessages(
          (prev) => [...prev, assistantMsg],
          resolvedMode,
          [assistantMsg],
        );

        setTraceSheetState((prev) =>
          prev.open && prev.isRunning
            ? { open: true, steps: finalTraceSteps, isRunning: false }
            : prev,
        );

        if (calendarValidationWarning) {
          setError(calendarValidationWarning);
        }

        if (calendarDescriptor && validAction) {
          if (
            isGoogleConnectedNow &&
            alwaysAllowCalendarWrites &&
            calendarDescriptor.canAlwaysAllow
          ) {
            try {
              await onExecuteGoogleCalendarAction(validAction);
              markActionState(assistantMsg.id, { aplicado: true });
              if (validGmailAction && isGmailConnectedNow) {
                setPermissionError(null);
                setPermissionQueueMeta({
                  step: 1,
                  total: 1 + (whatsappNeedsPrompt ? 1 : 0),
                });
                setPendingPermission({
                  kind: 'gmail',
                  messageId: assistantMsg.id,
                  gmailAction: validGmailAction,
                  followUpWhatsApp: isWhatsAppConnectedNow ? validWhatsAppAction : undefined,
                });
              } else if (validWhatsAppAction && isWhatsAppConnectedNow) {
                setPermissionError(null);
                setPermissionQueueMeta({ step: 1, total: 1 });
                setPendingPermission({
                  kind: 'whatsapp',
                  messageId: assistantMsg.id,
                  whatsappAction: validWhatsAppAction,
                });
              }
            } catch (calErr) {
              const calErrMsg =
                calErr instanceof Error
                  ? calErr.message
                  : 'Não foi possível concluir a alteração automática no Google Calendar. Confirme abaixo.';
              openPermissionPopup(
                assistantMsg.id,
                validAction,
                calErrMsg,
                isGmailConnectedNow ? validGmailAction : undefined,
                isWhatsAppConnectedNow ? validWhatsAppAction : undefined,
              );
            }
          } else {
            openPermissionPopup(
              assistantMsg.id,
              validAction,
              null,
              isGmailConnectedNow ? validGmailAction : undefined,
              isWhatsAppConnectedNow ? validWhatsAppAction : undefined,
            );
          }
        } else if (validGmailAction && isGmailConnectedNow) {
          setPermissionError(null);
          setPermissionQueueMeta({
            step: 1,
            total: 1 + (whatsappNeedsPrompt ? 1 : 0),
          });
          setPendingPermission({
            kind: 'gmail',
            messageId: assistantMsg.id,
            gmailAction: validGmailAction,
            followUpWhatsApp: isWhatsAppConnectedNow ? validWhatsAppAction : undefined,
          });
        } else if (validWhatsAppAction && isWhatsAppConnectedNow) {
          setPermissionError(null);
          setPermissionQueueMeta({ step: 1, total: 1 });
          setPendingPermission({
            kind: 'whatsapp',
            messageId: assistantMsg.id,
            whatsappAction: validWhatsAppAction,
          });
        }
      }
    } catch (err) {
      if (
        isTurnStale() ||
        ((err instanceof DOMException || err instanceof Error) && err.name === 'AbortError')
      ) {
        setTraceSheetState((prev) =>
          prev.isRunning ? { ...prev, open: false, isRunning: false } : prev,
        );
        return;
      }
      const typedErr = err as (Error & { errorCode?: string; httpStatus?: number }) | undefined;
      setError(
        err instanceof Error
          ? err.message
          : 'O Orion oscilou neste instante. Tente enviar novamente.',
      );
      setErrorCode(
        typedErr?.errorCode ||
          (err instanceof Error && err.name ? `CLIENT_${err.name.toUpperCase()}` : 'UNKNOWN_ERROR'),
      );
      setTraceSheetState((prev) => (prev.isRunning ? { ...prev, open: false, isRunning: false } : prev));
    } finally {
      if (chatAbortControllerRef.current === abortController) {
        chatAbortControllerRef.current = null;
      }
      if (requestIdRef.current === turnRequestId) {
        sendingLockRef.current = false;
        setLoading(false);
      }
    }
  };

  const handleNewChatClick = (mode: ChatMode = 'geral') => {
    if (isAnonymousMode) {
      exitAnonymousMode();
    }
    setActiveSubTab('chat');
    setSelectedChatMode(mode);
    onCreateNewChat(mode);
    draft.setText('');
    setAttachments([]);
    setError(null);
    setErrorCode(null);
    setShowQuickMenu(false);
    setShowMoreSheet(false);
    setShowStarterSuggestions(false);
  };

  const userName = extractFirstName(state.profile.name, 'Gustavo');
  const isNativeApp = Capacitor.isNativePlatform();
  const hideBottomTabs =
    isKeyboardOpen || (fullscreenChatsEnabled && activeSubTab === 'chat' && messages.length > 0);
  const userProfession = getProfessionById(state.profile.profession);

  return (
    <div
      ref={chatRootRef}
      className={
        isNativeApp
          ? 'relative flex h-dvh w-full flex-col overflow-hidden'
          : 'relative flex h-dvh w-full flex-col overflow-hidden md:h-[calc(100dvh-2rem)] md:rounded-[36px]'
      }
      style={{
        backgroundColor: 'var(--claude-shell-outer, #000000)',
        color: 'var(--text-primary)',
      }}
    >
      {activeSubTab === 'chat' && (
        <div className="relative flex flex-1 min-h-0 w-full flex-col">
          {/* Native Claude Mobile Top Chrome on Outer #000000 Shell (00:00, 00:08-00:10) */}
          <header className="shrink-0 flex items-center justify-between gap-2.5 px-3.5 pt-[calc(var(--sat)+0.65rem)] pb-2.5">
            <div className="flex shrink-0 items-center gap-1.5">
              {hideBottomTabs && onOrionBack && (
                <button
                  type="button"
                  onClick={onOrionBack}
                  aria-label="Voltar para a tela anterior"
                  className="meta-glass-pill meta-press-tactile flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                    borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                    color: 'var(--text-primary)',
                  }}
                >
                  <ArrowLeft size={17} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Abrir barra de chats e memória do Orion"
                className="meta-glass-pill meta-press-tactile flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                style={{
                  backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                  borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                  color: 'var(--text-primary)',
                }}
              >
                <ClaudeHamburgerIcon size={18} />
              </button>
            </div>

            {messages.length > 0 && !isAnonymousMode ? (
              <span
                className="flex-1 min-w-0 px-1 text-center text-[14.5px] font-medium truncate"
                style={{ color: 'var(--text-primary)' }}
                title={activeThread.title}
              >
                {activeThread.title || 'Nova conversa'}
              </span>
            ) : (
              <span className="flex-1" aria-hidden="true" />
            )}

            {/* Merged Top-Right Pill: [ 🔍 | 👻 ] expanding to [ 🔍 | 👻 | ✕ ] in Anonymous Mode (zero layout thrash) */}
            <div
              className="meta-glass-pill flex shrink-0 items-center rounded-full overflow-hidden"
              style={{
                backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
              }}
            >
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Pesquisar conversas"
                title="Pesquisar conversas"
                className="flex h-10 w-10 items-center justify-center transition-opacity active:opacity-70"
                style={{ color: 'var(--text-primary)' }}
              >
                <Search size={17} strokeWidth={1.85} />
              </button>

              <span
                className="h-4 w-px"
                style={{ backgroundColor: 'var(--claude-border, rgba(255,255,255,0.08))' }}
                aria-hidden="true"
              />

              <button
                type="button"
                onClick={handleToggleAnonymousMode}
                aria-label={isAnonymousMode ? 'Sair do modo anônimo' : 'Ativar modo anônimo'}
                aria-pressed={isAnonymousMode}
                title={isAnonymousMode ? 'Modo anônimo ativo' : 'Modo anônimo'}
                className="flex h-10 w-10 items-center justify-center transition-opacity active:opacity-70"
                style={{
                  color: isAnonymousMode
                    ? 'var(--claude-coral, #D97757)'
                    : 'var(--text-primary)',
                }}
              >
                <ClaudeGhostIcon size={18} active={isAnonymousMode} />
              </button>

              <AnimatePresence initial={false}>
                {isAnonymousMode && (
                  <motion.div
                    key="anon-close-slot"
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                    transition={prefersReducedMotion ? { duration: 0.08 } : ORION_FAST_TRANSITION}
                    style={{ willChange: 'transform, opacity' }}
                    className="flex items-center"
                  >
                    <span
                      className="h-4 w-px"
                      style={{ backgroundColor: 'var(--claude-border, rgba(255,255,255,0.08))' }}
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={handleToggleAnonymousMode}
                      aria-label="Fechar conversa anônima"
                      className="flex h-10 w-10 items-center justify-center transition-opacity active:opacity-70"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <X size={16} strokeWidth={2} />
                    </button>
                  </motion.div>
                )}
                {!isAnonymousMode && messages.length > 0 && (
                  <motion.div
                    key="new-chat-slot"
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                    animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                    transition={prefersReducedMotion ? { duration: 0.08 } : ORION_FAST_TRANSITION}
                    style={{ willChange: 'transform, opacity' }}
                    className="flex items-center"
                  >
                    <span
                      className="h-4 w-px"
                      style={{ backgroundColor: 'var(--claude-border, rgba(255,255,255,0.08))' }}
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={() => handleNewChatClick('geral')}
                      aria-label="Nova conversa"
                      title="Nova conversa"
                      className="flex h-10 w-10 items-center justify-center transition-opacity active:opacity-70"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <SquarePen size={16} strokeWidth={1.85} />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </header>

          {/* Inset Rounded-28px Card Stage (5-theme concentric glass surface) */}
          <div
            className="meta-glass-surface relative mx-1.5 flex flex-1 min-h-0 flex-col overflow-hidden rounded-[28px]"
            style={{
              backgroundColor: 'var(--claude-card-inset, #141413)',
              borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.07)))',
            }}
          >
            {/* Flying Ghost Flight Animation Overlay (00:08 & 00:10) */}
            <ClaudeFlyingGhostOverlay triggerKey={ghostFlightKey} active={isAnonymousMode} />

            {/* Subtle Routine Progress Bar when conducting a step-by-step plan */}
            {grillProgress !== null && messages.length > 0 && (
              <div
                className="mx-3.5 mt-3 shrink-0 rounded-[16px] px-3.5 py-2 border flex items-center gap-3"
                style={{
                  backgroundColor: 'var(--claude-composer-bg, #222220)',
                  borderColor: 'var(--claude-border, rgba(255,255,255,0.08))',
                }}
              >
                <span
                  className="text-[11.5px] font-semibold whitespace-nowrap"
                  style={{ color: 'var(--claude-coral, #D97757)' }}
                >
                  Mapeamento de rotina
                </span>
                <div
                  className="flex-1 h-1.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-card-soft)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.max(12, grillProgress)}%`,
                      backgroundColor: 'var(--claude-coral, #D97757)',
                    }}
                  />
                </div>
                <span
                  className="text-[11.5px] font-bold tabular-nums"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {grillProgress}%
                </span>
              </div>
            )}

            {/* Main Conversational Scroll Canvas */}
            <div
              ref={chatContentRef}
              className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-2 flex flex-col"
            >
              {messages.length === 0 ? (
                isAnonymousMode ? (
                  /* Native Orion Anonymous Mode Empty State (740ms ghost flight sync) */
                  <motion.div
                    key="claude-anonymous-empty"
                    initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.94, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={prefersReducedMotion ? { duration: 0.1 } : ORION_SPRING_GHOST}
                    style={{ willChange: 'transform, opacity' }}
                    className="flex-1 flex flex-col items-center justify-center text-center px-4 pb-8"
                  >
                    <div
                      className="mb-3 flex h-12 w-12 items-center justify-center"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <ClaudeGhostIcon size={34} active={true} />
                    </div>
                    <h1
                      className="text-[19px] font-semibold tracking-[-0.015em]"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      Anônimo
                    </h1>
                    <p
                      className="mt-2 max-w-[292px] text-[13.5px] leading-[1.48]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      As conversas anônimas ficam fora do seu histórico e da pesquisa do Orion e não são usadas para salvar memórias.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowAnonymousInfoSheet(true)}
                      className="mt-4 text-[13px] font-medium underline underline-offset-4 transition-opacity active:opacity-70"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Saiba mais
                    </button>
                  </motion.div>
                ) : (
                  /* Native Claude Mobile Empty State (00:00) */
                  <div className="flex-1 flex flex-col items-center justify-center text-center px-2 pb-6">
                    <div className="flex flex-col items-center gap-3.5">
                      <ClaudeStarburstMark size={36} animate={true} thinking={loading} />
                      <h1
                        className="font-serif-editorial text-[30px] font-normal leading-[1.18] tracking-[-0.02em] text-balance"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {getEditorialGreeting(new Date())}, {userName}
                      </h1>

                      {activeProject ? (
                        <div
                          className="inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium"
                          style={{
                            backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                            borderColor: 'var(--claude-border, rgba(255,255,255,0.08))',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <FolderKanban size={13} style={{ color: 'var(--claude-blue-focus, #3B82F6)' }} />
                          <span className="max-w-[190px] truncate">{activeProject.name}</span>
                          <button
                            type="button"
                            onClick={() => setActiveProject(null)}
                            aria-label="Remover projeto ativo"
                            className="ml-0.5 opacity-70 hover:opacity-100"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowStarterSuggestions((v) => !v)}
                          aria-expanded={showStarterSuggestions}
                          aria-label="Orion v2 · Conectores — O que vamos pensar juntos?"
                          className="meta-glass-pill meta-press-tactile inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[12.5px] transition-opacity active:opacity-80"
                          style={{
                            backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                            borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <span>Orion v2</span>
                          <span aria-hidden="true" className="opacity-45">·</span>
                          <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                            Conectores
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Optional Expandable Routine & Profession Starters (keeps 00:00 pure by default) */}
                    <AnimatePresence>
                      {showStarterSuggestions && (
                        <motion.div
                          initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={prefersReducedMotion ? undefined : { opacity: 0, y: 8 }}
                          transition={prefersReducedMotion ? { duration: 0.1 } : ORION_REVEAL_RESTRAINED}
                          style={{ willChange: 'transform, opacity' }}
                          className="mt-6 w-full max-w-[340px] space-y-2 text-left"
                        >
                          {userProfession && (
                            <div className="space-y-1" data-testid="chat-profession-suggestions">
                              <p
                                className="px-2 text-[11px] font-semibold uppercase tracking-[0.06em]"
                                style={{ color: 'var(--claude-coral, #D97757)' }}
                              >
                                Para {userProfession.label}
                              </p>
                              {userProfession.suggestions.map((item) => (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => void sendMessage(item.prompt)}
                                  className="w-full min-h-[42px] px-3 py-2 rounded-[14px] border flex items-center gap-2.5 text-left text-[13.5px] font-medium transition-opacity active:opacity-75"
                                  style={{
                                    backgroundColor: 'var(--claude-composer-bg, #222220)',
                                    borderColor: 'var(--claude-border, rgba(255,255,255,0.08))',
                                    color: 'var(--text-primary)',
                                  }}
                                >
                                  <Sparkles
                                    size={14}
                                    className="shrink-0"
                                    style={{ color: 'var(--claude-coral, #D97757)' }}
                                  />
                                  <span className="truncate">{item.label}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="space-y-1">
                            {STARTER_PROMPTS.map((item) => {
                              const Icon = item.icon;
                              return (
                                <button
                                  key={item.title}
                                  type="button"
                                  onClick={() => void sendMessage(item.prompt)}
                                  className="w-full min-h-[42px] px-3 py-2 rounded-[14px] border flex items-center gap-2.5 text-left text-[13.5px] font-medium transition-opacity active:opacity-75"
                                  style={{
                                    backgroundColor: 'var(--claude-composer-bg, #222220)',
                                    borderColor: 'var(--claude-border, rgba(255,255,255,0.08))',
                                    color: 'var(--text-primary)',
                                  }}
                                >
                                  <Icon size={15} strokeWidth={1.9} />
                                  <span className="truncate">{item.title}</span>
                                </button>
                              );
                            })}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )
              ) : (
                /* Active Conversation Stream (100% Preserving Orion v2 Receipts, Undo, HITL & Trace) */
                <div ref={messageListRef} className="flex-1 space-y-5 pb-3 pt-1">
                  {isAnonymousMode && (
                    <div className="flex justify-center">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium"
                        style={{
                          backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                          borderColor: 'var(--claude-border, rgba(255,255,255,0.08))',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <ClaudeGhostIcon size={13} active={true} />
                        Sessão anônima · fora do histórico
                      </span>
                    </div>
                  )}

                  <AnimatePresence key={isAnonymousMode ? 'anonymous' : activeThread.id} initial={false}>
                  {messages.map((msg, msgIdx) => {
                    const isUser = msg.role === 'user';
                    const isLastAssistant = !isUser && msgIdx === messages.length - 1;
                    const hasCompoundDeleteUpdate =
                      Array.isArray(msg.operacoesAppPropostas) &&
                      msg.operacoesAppPropostas.some((op) =>
                        ['limpar_missoes', 'excluir_missoes', 'deduplicar_missoes'].includes(op.tipo),
                      ) &&
                      msg.operacoesAppPropostas.some((op) =>
                        ['adicionar_missoes', 'editar_missoes'].includes(op.tipo),
                      );
                    const descriptorState = Array.isArray(msg.missionsUndoSnapshot)
                      ? { ...state, missions: msg.missionsUndoSnapshot }
                      : state;
                    const appDescriptor =
                      Array.isArray(msg.operacoesAppPropostas) &&
                      msg.operacoesAppPropostas.length > 0
                        ? buildAppPermissionDescriptor(
                            msg.operacoesAppPropostas,
                            descriptorState,
                            todayStr,
                          )
                        : null;

                    return (
                      <motion.div
                        key={msg.id}
                        initial={
                          prefersReducedMotion
                            ? false
                            : isUser
                              ? { opacity: 0, y: 10, scale: 0.96 }
                              : { opacity: 0, y: 8 }
                        }
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={
                          prefersReducedMotion
                            ? { duration: 0.1 }
                            : isUser
                              ? ORION_SPRING_BUBBLE
                              : ORION_TOKEN_RISE
                        }
                        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-2`}
                      >
                        {isUser ? (
                          <div
                            className="meta-glass-surface max-w-[85%] rounded-[20px] px-4 py-2.5 text-[15px] leading-[1.45] whitespace-pre-wrap break-words"
                            style={{
                              backgroundColor: 'var(--claude-composer-bg, #222220)',
                              borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                              color: 'var(--text-primary)',
                            }}
                          >
                            {msg.content}
                          </div>
                        ) : (
                          <div className="w-full space-y-2.5">
                            {/* Claude-style expandable activity trace row (tap > to open Resumo sheet) */}
                            {Array.isArray(msg.etapasPensamento) &&
                              msg.etapasPensamento.length > 0 && (
                                <div className="pl-0.5">
                                  <OrionTraceBar
                                    label={
                                      msg.operacoesAppStatus === 'pendente'
                                        ? 'Aguardando permissão para alterar o META'
                                        : msg.resumoExecucaoApp && msg.resumoExecucaoApp.length > 0
                                          ? msg.resumoExecucaoApp[0]
                                          : msg.precisaConectarGoogleCalendar
                                            ? 'Verificando acesso ao Google Calendar'
                                            : msg.etapasPensamento[0].title
                                    }
                                    isRunning={false}
                                    stepCount={msg.etapasPensamento.length}
                                    onOpenSummary={() =>
                                      setTraceSheetState({
                                        open: true,
                                        steps: msg.etapasPensamento!,
                                        isRunning: false,
                                      })
                                    }
                                  />
                                </div>
                              )}

                            {/* Inline Google Calendar Connect Card */}
                            {msg.precisaConectarGoogleCalendar && (
                              <OrionCalendarConnectCard
                                connected={googleCalendarConnected}
                                connecting={connectingCalendarInline}
                                isDarkMode={isDarkMode}
                                errorMessage={inlineCalendarError}
                                onConnect={() => void handleInlineGoogleCalendarConnect()}
                              />
                            )}

                            {/* Inline Gmail Connect Card */}
                            {msg.precisaConectarGmail && (
                              <OrionGmailConnectCard
                                connected={googleCalendarConnected && !gmailAuthNeeded}
                                connecting={connectingCalendarInline}
                                isDarkMode={isDarkMode}
                                errorMessage={inlineCalendarError}
                                onConnect={() => void handleInlineGoogleCalendarConnect('gmail')}
                              />
                            )}

                            {/* Inline WhatsApp QR Connect Card */}
                            {msg.precisaConectarWhatsApp && (
                              <OrionWhatsAppConnectCard
                                connected={whatsappConnected}
                                isDarkMode={isDarkMode}
                                onConnect={() => setWhatsappModalOpen(true)}
                              />
                            )}

                            {/* Inline Card for META App actions with Undo (Desfazer) */}
                            {Array.isArray(msg.operacoesAppPropostas) &&
                              msg.operacoesAppPropostas.length > 0 &&
                              (appDescriptor ||
                                msg.operacoesAppStatus === 'aplicado' ||
                                msg.operacoesAppStatus === 'desfeito') && (
                                <OrionInlineActionCard
                                  title={
                                    msg.operacoesAppStatus === 'aplicado' && hasCompoundDeleteUpdate
                                      ? 'App META · Rotina atualizada'
                                      : appDescriptor?.isDestructive
                                        ? 'App META · Excluir itens'
                                        : msg.operacoesAppStatus === 'desfeito'
                                          ? 'App META · Ação desfeita'
                                          : msg.operacoesAppStatus === 'aplicado'
                                            ? 'App META · Rotina atualizada'
                                            : 'App META · Alterar rotina'
                                  }
                                  subtitle={
                                    msg.operacoesAppStatus === 'desfeito'
                                      ? 'Missões restauradas para o estado anterior.'
                                      : msg.operacoesAppStatus === 'aplicado'
                                        ? msg.resumoExecucaoApp?.[0] || 'Alterações aplicadas no META.'
                                        : msg.operacoesAppStatus === 'recusado'
                                          ? 'Permissão recusada. Toque para revisar.'
                                          : 'O Orion precisa de permissão para continuar.'
                                  }
                                  status={
                                    msg.operacoesAppStatus === 'desfeito'
                                      ? 'undone'
                                      : msg.operacoesAppStatus === 'aplicado'
                                        ? 'applied'
                                        : msg.operacoesAppStatus === 'recusado'
                                          ? 'declined'
                                          : 'pending'
                                  }
                                  isDestructive={Boolean(appDescriptor?.isDestructive)}
                                  isDarkMode={isDarkMode}
                                  details={appDescriptor?.details}
                                  onAction={() =>
                                    openAppPermissionPopup(msg.id, msg.operacoesAppPropostas!)
                                  }
                                  onUndo={
                                    msg.operacoesAppStatus === 'aplicado' &&
                                    Array.isArray(msg.missionsUndoSnapshot)
                                      ? () => {
                                          const undoOps = buildUndoAppOperations(
                                            msg.missionsUndoSnapshot!,
                                            state.missions,
                                            state.attributes,
                                          );
                                          if (undoOps.length > 0) {
                                            onApplyOrionAppMutations(undoOps);
                                          }
                                          const reverseCalAction = buildCalendarReverseDeleteAction({
                                            message: msg,
                                            previousMissions: msg.missionsUndoSnapshot!,
                                            currentMissions: state.missions,
                                            calendarEvents: googleEvents,
                                          });
                                          if (reverseCalAction && googleCalendarConnected) {
                                            openPermissionPopup(msg.id, reverseCalAction);
                                          }
                                          const undoSummary = reverseCalAction
                                            ? 'Ação desfeita no App META. Confirme no pop-up para remover também do Google Calendar.'
                                            : msg.acao?.aplicado
                                              ? 'Ação desfeita no App META. Remova o evento externo no Google Calendar se necessário.'
                                              : 'Ação desfeita pelo usuário.';
                                          updateDisplayedMessages((prev) =>
                                            prev.map((m) =>
                                              m.id === msg.id
                                                ? {
                                                    ...m,
                                                    operacoesAppStatus: 'desfeito',
                                                    resumoExecucaoApp: [undoSummary],
                                                  }
                                                : m,
                                            ),
                                          );
                                        }
                                      : undefined
                                  }
                                />
                              )}

                            {/* Memory Saved Pill */}
                            {Array.isArray(msg.memoriasSalvas) &&
                              msg.memoriasSalvas.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setSettingsOpen(true)}
                                  className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1 rounded-full border"
                                  style={{
                                    backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                                    borderColor: 'var(--claude-border, rgba(255,255,255,0.08))',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  <Brain size={12} style={{ color: 'var(--claude-coral, #D97757)' }} />
                                  Memória permanente atualizada ({msg.memoriasSalvas.length})
                                </button>
                              )}

                            <div
                              className={`w-full text-[15.5px] leading-[1.65] ${
                                state.profile.chatResponseFont === 'serif' ? 'font-serif-editorial' : ''
                              }`}
                              style={{ color: 'var(--text-primary)' }}
                            >
                              <MessageBody content={msg.content} />
                            </div>

                            <ChatActionCards
                              messageId={msg.id}
                              acao={msg.acao}
                              acaoGmail={msg.acaoGmail}
                              acaoWhatsApp={msg.acaoWhatsApp}
                              renderReceipt={msg.renderReceipt}
                              hasAppOperations={Boolean(
                                (msg.operacoesAppPropostas &&
                                  msg.operacoesAppPropostas.length > 0) ||
                                  (msg.resumoExecucaoApp && msg.resumoExecucaoApp.length > 0),
                              )}
                              suppressLegacyMissionCards={
                                Array.isArray(msg.operacoesAppPropostas) &&
                                msg.operacoesAppPropostas.length > 0 &&
                                (msg.operacoesAppStatus === 'aplicado' ||
                                  msg.operacoesAppStatus === 'desfeito')
                              }
                              onOpenCalendarPermission={openPermissionPopup}
                              onOpenGmailPermission={(msgId, gmailAction) => {
                                setPermissionError(null);
                                setPendingPermission({
                                  kind: 'gmail',
                                  messageId: msgId,
                                  gmailAction,
                                });
                              }}
                              onOpenWhatsAppPermission={(msgId, whatsappAction) => {
                                setPermissionError(null);
                                setPendingPermission({
                                  kind: 'whatsapp',
                                  messageId: msgId,
                                  whatsappAction,
                                });
                              }}
                              onApplyMissions={onApplyChatMissions}
                              onApplyFreeWindows={onApplyFreeWindows}
                              onExportSuggestedICS={onExportSuggestedICS}
                              onMarkActionApplied={(msgId) =>
                                markActionState(msgId, { aplicado: true })
                              }
                            />

                            {isLastAssistant && !loading && msg.content.trim() && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <span className="mr-1 inline-flex items-center">
                                  <ClaudeStarburstMark size={15} animate={false} />
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!navigator.clipboard?.writeText) {
                                      setError(
                                        'A área de transferência não está disponível neste dispositivo.',
                                      );
                                      return;
                                    }
                                    void navigator.clipboard.writeText(msg.content).catch(() => {
                                      setError(
                                        'Não foi possível copiar a resposta. Verifique a permissão da área de transferência.',
                                      );
                                    });
                                  }}
                                  aria-label="Copiar resposta do Orion"
                                  className="w-8 h-8 rounded-full flex items-center justify-center transition-opacity active:opacity-70"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  <Copy size={15} strokeWidth={1.8} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const previousPrompt = messages
                                      .slice(0, msgIdx)
                                      .reverse()
                                      .find((message) => message.role === 'user')?.content;
                                    if (previousPrompt) void sendMessage(previousPrompt);
                                  }}
                                  aria-label="Gerar resposta novamente"
                                  className="w-8 h-8 rounded-full flex items-center justify-center transition-opacity active:opacity-70"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  <RefreshCw size={15} strokeWidth={1.8} />
                                </button>
                                <p
                                  className="basis-full pt-0.5 text-[11px]"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  O Orion pode cometer erros. Confira ações importantes.
                                </p>
                              </div>
                            )}

                            {/* Quick reply suggestions (only on latest assistant message) */}
                            {isLastAssistant &&
                              !loading &&
                              Array.isArray(msg.sugestoesRapidas) &&
                              msg.sugestoesRapidas.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  {msg.sugestoesRapidas.map((suggestion, idx) => (
                                    <motion.button
                                      key={suggestion}
                                      type="button"
                                      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      transition={{
                                        duration: prefersReducedMotion ? 0.1 : 0.22,
                                        delay: prefersReducedMotion ? 0 : idx * 0.045,
                                        ease: META_EASE,
                                      }}
                                      whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                                      onClick={() => void sendMessage(suggestion)}
                                      className="min-h-[34px] px-3.5 py-1.5 rounded-full border text-[12px] font-medium text-left transition-colors"
                                      style={{
                                        backgroundColor: 'var(--claude-composer-bg, #222220)',
                                        borderColor: 'var(--claude-border, rgba(255,255,255,0.08))',
                                        color: 'var(--text-primary)',
                                      }}
                                    >
                                      {suggestion}
                                    </motion.button>
                                  ))}
                                </div>
                              )}
                          </div>
                        )}
                      </motion.div>
                    );
                  })}
                  </AnimatePresence>

                  {(loading ||
                    (pendingPermission?.kind === 'app' && pendingPermission.stagedMessage)) &&
                    (() => {
                      const stagedAppDesc =
                        pendingPermission?.kind === 'app' &&
                        pendingPermission.operations.length > 0
                          ? buildAppPermissionDescriptor(
                              pendingPermission.operations,
                              state,
                              todayStr,
                            )
                          : null;
                      const lastUserText =
                        [...messages].reverse().find((m) => m.role === 'user')?.content || '';
                      const liveMentionsCalendar =
                        loading &&
                        !googleCalendarConnected &&
                        (/google\s*calendar|calend[aá]rio/i.test(lastUserText) ||
                          detectCalendarIntentInPrompt(lastUserText));
                      const liveMentionsGmail =
                        loading &&
                        !googleCalendarConnected &&
                        /\bgmail\b|e-?mail|caixa de entrada/i.test(lastUserText);
                      const liveMentionsWhatsApp =
                        loading &&
                        !whatsappConnected &&
                        /\bwhatsapp\b|\bwpp\b|\bzap\b/i.test(lastUserText);

                      const liveIsWebResearch =
                        loading &&
                        (classifyOrionIntent(lastUserText) === 'ADVISORY_SUGGESTION' ||
                          /\b(pesquis\w*|busqu\w*|procur\w*|estud\w*|roteir\w*|boas\s+pr[aá]ticas|melhores\s+pr[aá]ticas|roadmap)\b/i.test(
                            lastUserText,
                          ));

                      return (
                        <div className="pl-0.5 py-1 space-y-2.5 animate-fade-up">
                          <div
                            className={`${
                              loading ? 'orion-thinking-sheen' : ''
                            } meta-glass-pill flex items-center gap-2 rounded-full px-3 py-1.5`}
                            style={{
                              backgroundColor: 'var(--glass-surface, var(--claude-pill-surface, #1E1E1D))',
                              borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                            }}
                          >
                            <ClaudeStarburstMark size={16} animate={false} thinking={true} />
                            <div className="flex-1 min-w-0">
                              <OrionTraceBar
                                label={
                                  pendingPermission?.kind === 'app' &&
                                  pendingPermission.stagedMessage
                                    ? 'Aguardando sua permissão para continuar...'
                                    : liveIsWebResearch
                                      ? 'Pesquisando fontes na web...'
                                      : liveTraceSteps[liveStepIndex]?.title ||
                                        'Analisando ferramentas e rotina do META...'
                                }
                                isRunning={true}
                                onOpenSummary={() =>
                                  setTraceSheetState({
                                    open: true,
                                    steps:
                                      pendingPermission?.kind === 'app' &&
                                      pendingPermission.stagedMessage?.etapasPensamento
                                        ? pendingPermission.stagedMessage.etapasPensamento
                                        : liveTraceSteps,
                                    isRunning: true,
                                  })
                                }
                              />
                            </div>
                          </div>

                          {liveMentionsCalendar && (
                            <OrionCalendarConnectCard
                              connected={googleCalendarConnected}
                              connecting={connectingCalendarInline}
                              isDarkMode={isDarkMode}
                              errorMessage={inlineCalendarError}
                              onConnect={() => void handleInlineGoogleCalendarConnect()}
                            />
                          )}

                          {liveMentionsGmail && (
                            <OrionGmailConnectCard
                              connected={googleCalendarConnected && !gmailAuthNeeded}
                              connecting={connectingCalendarInline}
                              isDarkMode={isDarkMode}
                              errorMessage={inlineCalendarError}
                              onConnect={() => void handleInlineGoogleCalendarConnect('gmail')}
                            />
                          )}

                          {liveMentionsWhatsApp && (
                            <OrionWhatsAppConnectCard
                              connected={whatsappConnected}
                              isDarkMode={isDarkMode}
                              onConnect={() => setWhatsappModalOpen(true)}
                            />
                          )}

                          {pendingPermission?.kind === 'app' &&
                            pendingPermission.stagedMessage && (
                              <OrionInlineActionCard
                                title={
                                  stagedAppDesc?.isDestructive
                                    ? 'App META · Excluir itens'
                                    : 'App META · Alterar rotina'
                                }
                                subtitle="O Orion precisa de permissão para continuar."
                                status="pending"
                                isDestructive={Boolean(stagedAppDesc?.isDestructive)}
                                isDarkMode={isDarkMode}
                                onAction={() =>
                                  openAppPermissionPopup(
                                    pendingPermission.messageId,
                                    pendingPermission.operations,
                                    pendingPermission.stagedMessage,
                                    pendingPermission.resolvedMode,
                                  )
                                }
                              />
                            )}
                        </div>
                      );
                    })()}

                  {error && (
                    <div
                      role="alert"
                      className="rounded-[16px] p-3 text-[12.5px] space-y-2"
                      style={{
                        backgroundColor: 'var(--pastel-rose-bg)',
                        color: 'var(--pastel-rose-fg)',
                      }}
                    >
                      <p>{error}</p>
                      {errorCode && (
                        <p className="text-[11px] opacity-75 font-mono">Código: {errorCode}</p>
                      )}
                      {onOpenProfile &&
                        (isNativeApp ||
                          /servidor meta|render|gemini_api_key|api\/health|html/i.test(error)) && (
                          <button
                            type="button"
                            onClick={onOpenProfile}
                            className="min-h-[34px] px-3 rounded-full border text-[12px] font-semibold"
                            style={{
                              backgroundColor: 'var(--glass-surface-strong, var(--bg-card))',
                              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                              color: 'var(--text-primary)',
                            }}
                          >
                            Abrir Perfil &amp; Servidor META
                          </button>
                        )}
                    </div>
                  )}

                  <div
                    ref={scrollEndRef}
                    className={isKeyboardOpen ? 'h-8' : 'h-12'}
                    aria-hidden="true"
                  />
                </div>
              )}
            </div>

            {/* Bottom Morphing Claude Composer + Floating Scroll-to-Bottom + Plus Popover */}
            <div className="relative shrink-0 px-3 pb-3 pt-1">
              {messages.length > 0 && (
                <div
                  className={`absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 z-30 pointer-events-none transition-all duration-200 ${
                    showScrollToBottom
                      ? 'opacity-100 translate-y-0'
                      : 'opacity-0 translate-y-2'
                  }`}
                  aria-hidden={!showScrollToBottom}
                >
                  <button
                    type="button"
                    aria-label="Voltar para o fim da conversa"
                    tabIndex={showScrollToBottom ? 0 : -1}
                    onPointerDown={(event) => {
                      // Keep the composer and scroll button in place until the click lands.
                      event.preventDefault();
                    }}
                    onClick={forceScrollToBottomNow}
                    className={`${
                      showScrollToBottom ? 'pointer-events-auto' : 'pointer-events-none'
                    } meta-glass-pill w-9 h-9 rounded-full border shadow-lg flex items-center justify-center transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2`}
                    style={{
                      backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                      borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.12)))',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <ArrowDown size={16} />
                  </button>
                </div>
              )}

              <ClaudePlusPopover
                open={showQuickMenu}
                onClose={() => setShowQuickMenu(false)}
                onAddAttachments={handleAddComposerAttachments}
                onSelectProject={() => {
                  setShowQuickMenu(false);
                  const existing = loadClaudeProjects().filter((p) => !p.archived);
                  if (existing.length > 0 && !activeProject) {
                    setActiveProject(existing[0]);
                  } else {
                    setActiveSubTab('projects');
                  }
                }}
                onOpenConnectors={() => {
                  setShowQuickMenu(false);
                  setConnectorsOpen(true);
                }}
                onOpenMore={() => {
                  setShowQuickMenu(false);
                  setShowMoreSheet(true);
                }}
                anchorRef={plusButtonRef}
              />

              <DraftComposer
                draft={draft}
                onSubmit={() => void sendMessage()}
                onStop={() => {
                  requestIdRef.current += 1;
                  chatAbortControllerRef.current?.abort();
                  chatAbortControllerRef.current = null;
                  sendingLockRef.current = false;
                  setLoading(false);
                  setTraceSheetState((prev) =>
                    prev.isRunning ? { ...prev, open: false, isRunning: false } : prev,
                  );
                }}
                isLoading={loading}
                mode={selectedChatMode}
                onModeChange={setSelectedChatMode}
                placeholder={isAnonymousMode ? 'Pergunte anonimamente ao Orion' : 'Pergunte ao Orion'}
                attachments={attachments}
                onRemoveAttachment={handleRemoveComposerAttachment}
                isPlusMenuOpen={showQuickMenu}
                onTogglePlusMenu={() => setShowQuickMenu((v) => !v)}
                plusButtonRef={plusButtonRef}
                onVoiceModeClick={() => setSettingsOpen(true)}
                onFocusChange={(focused) => {
                  if (focused && messages.length > 0) scrollToBottom();
                }}
              />
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'projects' && (
        <ClaudeProjectsView
          onOpenDrawer={() => setSidebarOpen(true)}
          threads={threads}
          activeProjectId={activeProject?.id ?? null}
          onSelectProject={(project) => setActiveProject(project)}
          onStartProjectChat={(project) => {
            setActiveProject(project);
            setActiveSubTab('chat');
            handleNewChatClick('geral');
          }}
          onOpenThread={(threadId) => {
            exitAnonymousMode();
            onSelectThread(threadId);
            setActiveSubTab('chat');
          }}
        />
      )}

      {activeSubTab === 'code' && (
        <ClaudeCodeView
          onOpenDrawer={() => setSidebarOpen(true)}
          onOpenMcpTab={() => onNavigateTab?.('mcp')}
          onStartCodeChat={() => {
            setActiveSubTab('chat');
            setSelectedChatMode('geral');
            handleNewChatClick('geral');
          }}
          pendingMcpApprovals={pendingMcpApprovals}
        />
      )}

      {activeSubTab === 'artifacts' && (
        <ClaudeArtifactsView
          onOpenDrawer={() => setSidebarOpen(true)}
          threads={threads}
          onSendArtifactPrompt={(prompt) => {
            setActiveSubTab('chat');
            void sendMessage(prompt);
          }}
          onOpenSourceThread={(threadId) => {
            exitAnonymousMode();
            onSelectThread(threadId);
            setActiveSubTab('chat');
          }}
          onTriggerVoiceMode={() => setSettingsOpen(true)}
        />
      )}

      {/* Native Claude Mobile 4-Tab Bottom Bar on Outer #000000 Shell (00:00, 00:19, 00:31, 00:35) */}
      <ClaudeBottomTabs
        activeSubTab={activeSubTab}
        onBack={onOrionBack}
        onSelectSubTab={(nextSubTab) => {
          setShowQuickMenu(false);
          setActiveSubTab(nextSubTab);
        }}
        hidden={hideBottomTabs}
        badges={pendingMcpApprovals > 0 ? { code: pendingMcpApprovals } : undefined}
      />

      {/* Native Claude "Mais" Bottom Sheet (00:05) */}
      <ClaudeMoreBottomSheet
        open={showMoreSheet}
        onClose={() => setShowMoreSheet(false)}
        webSearchEnabled={webSearchEnabled}
        onToggleWebSearch={setWebSearchEnabled}
        memoryEnabled={memoryEnabled}
        onToggleMemory={setMemoryEnabled}
        onAddAttachments={handleAddComposerAttachments}
      />

      {/* Native Claude "Pesquisar conversas" Full-Screen Overlay (00:12-00:15) */}
      <ClaudeSearchOverlay
        open={searchOpen}
        threads={threads}
        activeChatId={activeThread.id}
        pinnedChatIds={pinnedChatIds}
        onClose={() => setSearchOpen(false)}
        onSelectThread={(chatId) => {
          exitAnonymousMode();
          onSelectThread(chatId);
          setActiveSubTab('chat');
        }}
        onNewChat={() => handleNewChatClick('geral')}
      />

      {/* Native Claude Left Sidebar Drawer (00:44 & 00:49) */}
      <ChatSidebarDrawer
        open={sidebarOpen}
        userName={userName}
        threads={threads}
        activeChatId={activeThread.id}
        memories={memories}
        cloudSynced={cloudSynced}
        cloudUserEmail={cloudUserEmail}
        googleCalendarConnected={googleCalendarConnected}
        alwaysAllowCalendarWrites={alwaysAllowCalendarWrites}
        isDarkMode={isDarkMode}
        pinnedChatIds={pinnedChatIds}
        onTogglePinThread={handleTogglePinThread}
        onToggleDarkMode={onToggleDarkMode}
        onClose={() => setSidebarOpen(false)}
        onSelectThread={(chatId) => {
          exitAnonymousMode();
          onSelectThread(chatId);
          setActiveSubTab('chat');
        }}
        onNewChat={(mode) => handleNewChatClick(mode)}
        onDeleteThread={onDeleteThread}
        onAddMemory={(content, category) => {
          onSaveMemories([{ content, category, source: 'usuario' }]);
        }}
        onDeleteMemory={onDeleteMemory}
        onOpenCalendarConnect={onOpenCalendarConnect}
        onOpenProfile={onOpenProfile}
        onNavigateTab={onNavigateTab}
        onOpenSpaces={onOpenSpaces}
        onRevokeAlwaysAllow={onRevokeAlwaysAllowCalendar}
        onOpenSearchAll={() => {
          setSidebarOpen(false);
          setSearchOpen(true);
        }}
        onOpenConnectors={() => {
          setSidebarOpen(false);
          setConnectorsOpen(true);
        }}
        onOpenSettings={() => {
          setSidebarOpen(false);
          setSettingsOpen(true);
        }}
        pendingMcpApprovals={pendingMcpApprovals}
      />

      {/* Native Claude "Conectores" Full-Screen Sheet (00:45-00:47, 01:11) */}
      <ClaudeConnectorsSheet
        open={connectorsOpen}
        isDarkMode={isDarkMode}
        googleCalendarConnected={googleCalendarConnected}
        googleEventsCount={googleEvents.length}
        gmailConnected={googleCalendarConnected && !gmailAuthNeeded}
        whatsappConnected={whatsappConnected}
        pendingMcpApprovals={pendingMcpApprovals}
        onClose={() => setConnectorsOpen(false)}
        onOpenCalendarConnect={() => {
          setConnectorsOpen(false);
          onOpenCalendarConnect();
        }}
        onOpenGmailConnect={() => {
          setConnectorsOpen(false);
          void handleInlineGoogleCalendarConnect('gmail');
        }}
        onOpenWhatsAppConnect={() => {
          setConnectorsOpen(false);
          setWhatsappModalOpen(true);
        }}
        onOpenMcpTab={() => {
          setConnectorsOpen(false);
          onNavigateTab?.('mcp');
        }}
      />

      {/* Native Claude "Configurações" Full-Screen Drill-Down Sheet (00:51-01:19) */}
      <ClaudeSettingsSheet
        open={settingsOpen}
        userName={state.profile.name?.trim() || 'Gustavo'}
        cloudSynced={cloudSynced}
        cloudUserEmail={cloudUserEmail}
        theme={state.profile.theme}
        isDarkMode={isDarkMode}
        notificationsEnabled={state.profile.notificationsEnabled}
        googleCalendarConnected={googleCalendarConnected}
        alwaysAllowCalendarWrites={alwaysAllowCalendarWrites}
        memories={memories}
        onClose={() => setSettingsOpen(false)}
        onSelectTheme={onSelectTheme}
        onToggleDarkMode={onToggleDarkMode}
        onUpdateProfile={onUpdateProfile}
        onAddMemory={(content, category) => {
          onSaveMemories([{ content, category, source: 'usuario' }]);
        }}
        onDeleteMemory={onDeleteMemory}
        onRevokeAlwaysAllow={onRevokeAlwaysAllowCalendar}
        onOpenCalendarConnect={() => {
          setSettingsOpen(false);
          onOpenCalendarConnect();
        }}
        onOpenConnectors={() => {
          setSettingsOpen(false);
          setConnectorsOpen(true);
        }}
        onOpenFullProfile={() => {
          setSettingsOpen(false);
          onOpenProfile?.();
        }}
        onNavigateTab={(tab) => {
          setSettingsOpen(false);
          onNavigateTab?.(tab);
        }}
        onReturnToMetaRoutine={() => {
          setSettingsOpen(false);
          onNavigateTab?.('home');
        }}
        onChangeFullscreenChats={setFullscreenChatsEnabled}
        onChangeCustomInstructions={setCustomInstructions}
      />

      {/* Anonymous "Saiba mais" Info Sheet (00:09) */}
      <AnimatePresence>
        {showAnonymousInfoSheet && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Sobre o modo anônimo"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.18 }}
            className="fixed inset-0 z-[70] flex items-end justify-center"
          >
            <button
              type="button"
              aria-label="Fechar informações do modo anônimo"
              onClick={() => setShowAnonymousInfoSheet(false)}
              className="absolute inset-0"
              style={{ backgroundColor: 'rgba(0, 0, 0, 0.62)' }}
            />
            <motion.div
              initial={prefersReducedMotion ? false : { y: 32, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { y: 28, opacity: 0 }}
              transition={prefersReducedMotion ? { duration: 0.08 } : ORION_SHEET_DRAWER}
              className="meta-glass-surface relative w-full md:max-w-[430px] rounded-t-[24px] border-t px-5 pt-4 pb-[calc(var(--sab)+1.5rem)] space-y-3"
              style={{
                backgroundColor: 'var(--claude-sheet-bg, #171716)',
                borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                color: 'var(--text-primary)',
                willChange: 'transform, opacity',
              }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Info size={17} style={{ color: 'var(--claude-coral, #D97757)' }} />
                  <h2 className="text-[16px] font-semibold">Sobre o modo anônimo</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAnonymousInfoSheet(false)}
                  aria-label="Fechar"
                  className="flex h-8 w-8 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <X size={15} />
                </button>
              </div>
              <p className="text-[13.5px] leading-[1.55]" style={{ color: 'var(--text-secondary)' }}>
                Mensagens enviadas no modo anônimo vivem apenas nesta sessão temporária: não entram no histórico lateral, não aparecem na pesquisa de conversas e pausam o salvamento automático de memórias do Orion.
              </p>
              <button
                type="button"
                onClick={() => setShowAnonymousInfoSheet(false)}
                className="w-full h-11 rounded-full text-[14.5px] font-medium"
                style={{
                  backgroundColor: 'var(--claude-cta-bg, #F2F0EA)',
                  color: 'var(--claude-cta-fg, #141413)',
                }}
              >
                Entendi
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Claude Desktop-style Tool Permission Popup (META App, Calendar, Gmail & WhatsApp) */}
      <OrionPermissionModal
        open={Boolean(pendingPermission)}
        action={pendingPermission?.kind === 'calendar' ? pendingPermission.action : null}
        appOperations={pendingPermission?.kind === 'app' ? pendingPermission.operations : null}
        gmailAction={pendingPermission?.kind === 'gmail' ? pendingPermission.gmailAction : null}
        whatsappAction={
          pendingPermission?.kind === 'whatsapp' ? pendingPermission.whatsappAction : null
        }
        appState={state}
        todayStr={todayStr}
        googleConnected={googleCalendarConnected}
        isDarkMode={isDarkMode}
        executing={executingPermission}
        errorMessage={permissionError}
        queueStep={permissionQueueMeta?.step}
        queueTotal={permissionQueueMeta?.total}
        stepKey={
          pendingPermission
            ? `${pendingPermission.kind}-${pendingPermission.messageId}-${permissionQueueMeta?.step ?? 1}`
            : undefined
        }
        onAllowOnce={() => void executeApprovedPermission(false)}
        onAlwaysAllow={() => void executeApprovedPermission(true)}
        onDecline={handleDeclinePermission}
      />

      {/* WhatsApp QR Code Connection Modal (Free Baileys Bridge) */}
      <Suspense fallback={null}>
        <WhatsAppConnectModal
          open={whatsappModalOpen}
          onClose={() => setWhatsappModalOpen(false)}
          onConnected={() => {
            setWhatsappConnected(true);
          }}
          onDisconnected={() => {
            setWhatsappConnected(false);
          }}
        />
      </Suspense>

      {/* Claude-style "Resumo" Activity Timeline Sheet (Light & Dark UI) */}
      <OrionTraceSummarySheet
        open={traceSheetState.open}
        steps={traceSheetState.steps}
        isRunning={traceSheetState.isRunning}
        onClose={() => setTraceSheetState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};
