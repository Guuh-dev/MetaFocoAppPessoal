import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Brain,
  CalendarPlus,
  Compass,
  Copy,
  Loader2,
  Mail,
  MessageCircle,
  MoreVertical,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  X,
} from 'lucide-react';
import { META_EASE } from './MotionPrimitives';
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
import { ChatSidebarDrawer } from './ChatSidebarDrawer';
import { ChatActionCards } from './ChatActionCards';
import { OrionPermissionModal } from './OrionPermissionModal';
import { WhatsAppConnectModal } from './WhatsAppConnectModal';
import {
  OrionCalendarConnectCard,
  OrionGmailConnectCard,
  OrionInlineActionCard,
  OrionTraceBar,
  OrionTraceSummarySheet,
  OrionWhatsAppConnectCard,
} from './OrionActivityTrace';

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

function renderMessageBody(content: string): React.ReactNode {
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
}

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
  onConsumePendingOrionPrompt,
  pendingMcpApprovals = 0,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const messages = activeThread.messages || [];
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [showQuickMenu, setShowQuickMenu] = useState(false);
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);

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
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const isPinnedToBottomRef = useRef(true);
  const isScrollingToBottomRef = useRef(false);
  const userScrollIntentRef = useRef(false);
  const userScrollDirectionRef = useRef<'up' | 'down' | null>(null);
  const lastScrollTopRef = useRef<number | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const sendingLockRef = useRef(false);
  const consumedPromptKeyRef = useRef<string | null>(null);
  const findRealScrollRoot = useCallback((): HTMLElement | null => {
    let candidate: HTMLElement | null = chatRootRef.current;
    while (candidate && candidate !== document.body && candidate !== document.documentElement) {
      const { overflowY } = window.getComputedStyle(candidate);
      const isScrollableStyle =
        overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
      if (isScrollableStyle && candidate.scrollHeight > candidate.clientHeight + 4) {
        scrollContainerRef.current = candidate;
        return candidate;
      }
      candidate = candidate.parentElement;
    }
    scrollContainerRef.current = null;
    return null;
  }, []);
  const getScrollTarget = useCallback((): HTMLElement => {
    const root = findRealScrollRoot();
    scrollContainerRef.current =
      root || (document.scrollingElement || document.documentElement) as HTMLElement;
    return scrollContainerRef.current;
  }, [findRealScrollRoot]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      if (!isPinnedToBottomRef.current) return;
      const scrollAtLayoutEnd = () => {
        if (!isPinnedToBottomRef.current) return;
        scrollElementToBottom(getScrollTarget(), behavior);
      };

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(scrollAtLayoutEnd);
        });
      });
    },
    [getScrollTarget],
  );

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
      setInput(pending.text);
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
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxHeight = 180;
    const scrollH = el.scrollHeight;
    const clamped = Math.min(scrollH, maxHeight);
    el.style.height = `${clamped}px`;
    el.style.overflowY = scrollH > maxHeight ? 'auto' : 'hidden';

    if (!input) {
      if (isComposerExpanded) setIsComposerExpanded(false);
    } else if (!isComposerExpanded && (input.includes('\n') || scrollH > 46)) {
      setIsComposerExpanded(true);
    }
  }, [input, isComposerExpanded]);

  useEffect(() => {
    isPinnedToBottomRef.current = true;
    scrollToBottom('auto');
  }, [activeThread.id, scrollToBottom]);

  useLayoutEffect(() => {
    scrollToBottom('auto');
    const frameId = window.requestAnimationFrame(() => scrollToBottom('auto'));
    return () => window.cancelAnimationFrame(frameId);
  }, [messages.length, loading, activeThread.id, scrollToBottom]);

  useEffect(() => {
    let observedScrollRoot: HTMLElement | null = null;
    const updatePinnedState = () => {
      const scrollRoot = getScrollTarget();
      if (scrollRoot !== observedScrollRoot) {
        observedScrollRoot?.removeEventListener('scroll', updatePinnedState);
        observedScrollRoot = scrollRoot;
        observedScrollRoot.addEventListener('scroll', updatePinnedState, { passive: true });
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

    window.addEventListener('scroll', updatePinnedState, { passive: true });
    document.addEventListener('scroll', updatePinnedState, { passive: true, capture: true });
    document.addEventListener('wheel', markUserScrollIntent, { passive: true });
    document.addEventListener('touchmove', markUserScrollIntent, { passive: true });
    document.addEventListener('keydown', markKeyboardScrollIntent);
    updatePinnedState();

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (isPinnedToBottomRef.current && !userScrollIntentRef.current) {
              scrollToBottom('auto');
            }
            updatePinnedState();
          });
    [chatRootRef.current, chatContentRef.current, messageListRef.current].forEach((element) => {
      if (element) observer?.observe(element);
    });
    return () => {
      observer?.disconnect();
      observedScrollRoot?.removeEventListener('scroll', updatePinnedState);
      window.removeEventListener('scroll', updatePinnedState);
      document.removeEventListener('scroll', updatePinnedState, true);
      document.removeEventListener('wheel', markUserScrollIntent);
      document.removeEventListener('touchmove', markUserScrollIntent);
      document.removeEventListener('keydown', markKeyboardScrollIntent);
    };
  }, [activeThread.id, getScrollTarget, scrollToBottom]);

  useEffect(() => {
    if (!isKeyboardOpen || messages.length === 0) return;
    const scrollToBottomAfterKeyboard = () => {
      if (userScrollIntentRef.current && !isPinnedToBottomRef.current) return;
      isPinnedToBottomRef.current = true;
      scrollElementToBottom(getScrollTarget(), 'auto');
      scrollEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    };
    scrollToBottomAfterKeyboard();
    const t1 = window.setTimeout(scrollToBottomAfterKeyboard, 80);
    const t2 = window.setTimeout(scrollToBottomAfterKeyboard, 220);
    const t3 = window.setTimeout(scrollToBottomAfterKeyboard, 380);
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    vv?.addEventListener('resize', scrollToBottomAfterKeyboard);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      vv?.removeEventListener('resize', scrollToBottomAfterKeyboard);
    };
  }, [isKeyboardOpen, messages.length, getScrollTarget]);

  const markActionState = (messageId: string, patch: { aplicado?: boolean; recusado?: boolean }) => {
    onUpdateActiveThreadMessages((prev) =>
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
            missionsUndoSnapshot: state.missions,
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
          onUpdateActiveThreadMessages(
            (prev) => [...prev, committedMsg].slice(-60),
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
          onUpdateActiveThreadMessages((prev) =>
            prev.map((m) => {
              if (m.id !== messageId) return m;
              const prevSteps = (m.etapasPensamento || []).filter(
                (s) => !s.id.startsWith('app-perm-'),
              );
              return {
                ...m,
                operacoesAppStatus: 'aplicado',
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
        onUpdateActiveThreadMessages((prev) =>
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
        onUpdateActiveThreadMessages((prev) =>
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
          onUpdateActiveThreadMessages(
            (prev) => [...prev, declinedMsg].slice(-60),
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
          onUpdateActiveThreadMessages((prev) =>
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
        onUpdateActiveThreadMessages((prev) =>
          prev.map((m) =>
            m.id === pendingPermission.messageId && m.acaoGmail
              ? { ...m, acaoGmail: { ...m.acaoGmail, recusado: true } }
              : m,
          ),
        );
      } else if (pendingPermission.kind === 'whatsapp') {
        onUpdateActiveThreadMessages((prev) =>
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
    const text = (textOverride ?? input).trim();
    if (!text || loading || sendingLockRef.current) return;
    sendingLockRef.current = true;

    const targetMode: ChatMode = 'geral';
    const isGoogleConnectedNow =
      runtimeOverrides?.googleConnectedOverride ?? googleCalendarConnected;
    const currentCalendarEvents = runtimeOverrides?.calendarEventsOverride ?? googleEvents;

    setInput('');
    setIsComposerExpanded(false);
    setError(null);
    setErrorCode(null);
    setInlineCalendarError(null);
    setShowQuickMenu(false);
    setShowMoreSheet(false);

    const userMsg: ChatMessage = {
      id: `chat-u-${Date.now().toString(36)}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      mode: targetMode,
    };

    const nextHistory = [...messages, userMsg];
    isPinnedToBottomRef.current = true;
    onUpdateActiveThreadMessages(() => nextHistory.slice(-60), targetMode, [userMsg]);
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

      const response = await requestOrionChat({
        conversationId: activeThread.id,
        messages: nextHistory,
        preferredMode: targetMode,
        state,
        todayStr,
        calendarEvents: activeCalendarEvents,
        calendarDiagnostics: activeCalendarDiagnostics,
        googleConnected: isGoogleConnectedNow,
        gmailConnected: isGmailConnectedNow,
        gmailMessages: activeGmailMessages,
      });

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
      if (combinedMemories.length > 0) {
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
        onUpdateActiveThreadMessages(
          (prev) => [...prev, assistantMsg].slice(-60),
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
      sendingLockRef.current = false;
      setLoading(false);
    }
  };

  const handleNewChatClick = (mode: ChatMode = 'geral') => {
    onCreateNewChat(mode);
    setInput('');
    setIsComposerExpanded(false);
    setError(null);
    setErrorCode(null);
    setShowQuickMenu(false);
    setShowMoreSheet(false);
  };

  const userName = state.profile.name?.trim() || 'Gustavo';
  const isNativeApp = Capacitor.isNativePlatform();

  return (
    <div
      ref={chatRootRef}
      className={`flex flex-col ${
        isKeyboardOpen
          ? 'min-h-[100dvh] pb-3'
          : 'min-h-[calc(100dvh-5.4rem)] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]'
      }`}
      style={{
        paddingTop:
          'max(4.75rem, calc(max(var(--safe-area-inset-top, 0px), env(safe-area-inset-top, 0px)) + 4.25rem))',
      }}
    >
      {/* Claude-style Minimalist Top Bar: Menu (=) | Title | Grouped [New Chat | Menu] Pill */}
      <header className="fixed top-0 left-0 right-0 z-40 flex justify-center pointer-events-none">
        <div
          className={`relative w-full pointer-events-auto flex items-center justify-between gap-2.5 px-4 pt-[max(0.75rem,var(--safe-area-inset-top,0px),env(safe-area-inset-top,0px))] pb-3 ${
            isNativeApp ? '' : 'md:max-w-[430px] md:mt-4 md:rounded-t-[36px]'
          }`}
          style={{
            backgroundColor: 'var(--bg-app)',
          }}
        >
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir barra de chats e memória do Orion"
            className="pointer-events-auto relative w-10 h-10 rounded-full flex items-center justify-center border shrink-0 transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3.5 6.5H14.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M3.5 11.5H10.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <span
            className="pointer-events-auto flex-1 min-w-0 px-1 text-[15.5px] font-medium truncate"
            style={{ color: 'var(--text-primary)' }}
            title={activeThread.title}
          >
            {activeThread.title || 'Nova conversa'}
          </span>

          <div
            className="pointer-events-auto relative flex items-center rounded-full border shrink-0 overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setShowHeaderMenu(false);
                handleNewChatClick('geral');
              }}
              aria-label="Novo chat com Orion"
              title="Novo chat"
              className="w-10 h-10 flex items-center justify-center transition-colors active:opacity-75"
              style={{ color: 'var(--text-primary)' }}
            >
              <SquarePen size={17} strokeWidth={1.8} />
            </button>
            <span
              className="w-px h-5"
              style={{ backgroundColor: 'var(--border-subtle)' }}
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={() => setShowHeaderMenu((v) => !v)}
              aria-label="Opções da conversa"
              aria-expanded={showHeaderMenu}
              className="w-10 h-10 flex items-center justify-center transition-colors active:opacity-75"
              style={{ color: 'var(--text-primary)' }}
            >
              <MoreVertical size={17} strokeWidth={1.8} />
            </button>
          </div>

          {showHeaderMenu && (
            <div
              className="pointer-events-auto absolute right-4 top-full mt-1 w-52 rounded-[18px] border p-1.5 shadow-xl z-40 space-y-0.5"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  handleNewChatClick('geral');
                }}
                className="w-full min-h-[40px] px-3 rounded-[12px] text-left text-[13.5px] font-medium flex items-center gap-2.5 transition-colors hover:opacity-85"
                style={{ color: 'var(--text-primary)' }}
              >
                <SquarePen size={15} />
                Nova conversa
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  setSidebarOpen(true);
                }}
                className="w-full min-h-[40px] px-3 rounded-[12px] text-left text-[13.5px] font-medium flex items-center gap-2.5 transition-colors hover:opacity-85"
                style={{ color: 'var(--text-primary)' }}
              >
                <Brain size={15} />
                Memória ({memories.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowHeaderMenu(false);
                  onOpenCalendarConnect();
                }}
                className="w-full min-h-[40px] px-3 rounded-[12px] text-left text-[13.5px] font-medium flex items-center gap-2.5 transition-colors hover:opacity-85"
                style={{ color: 'var(--text-primary)' }}
              >
                <CalendarPlus size={15} />
                Google Calendar
              </button>
              {onOpenProfile && (
                <button
                  type="button"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    onOpenProfile();
                  }}
                  className="w-full min-h-[40px] px-3 rounded-[12px] text-left text-[13.5px] font-medium flex items-center gap-2.5 transition-colors hover:opacity-85"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <SlidersHorizontal size={15} />
                  Configurações
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Subtle Routine Progress Bar when conducting a step-by-step plan */}
      {grillProgress !== null && messages.length > 0 && (
        <div
          className="mb-3 rounded-[16px] px-3.5 py-2.5 border flex items-center gap-3"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <span className="text-[11.5px] font-semibold whitespace-nowrap" style={{ color: 'var(--accent)' }}>
            Mapeamento de rotina
          </span>
          <div
            className="flex-1 h-1.5 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-card-soft)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{ width: `${Math.max(12, grillProgress)}%`, backgroundColor: 'var(--accent)' }}
            />
          </div>
          <span className="text-[11.5px] font-bold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {grillProgress}%
          </span>
        </div>
      )}

      {/* Main Conversational Body — seamless Claude canvas */}
      <div
        ref={chatContentRef}
        className="mt-1 flex-1 flex flex-col px-4 pt-2"
        style={{ backgroundColor: 'var(--bg-app)' }}
      >
        {messages.length === 0 ? (
          <div className="flex-1 flex flex-col justify-center pb-6 space-y-6 animate-fade-up">
            <div className="flex flex-col items-center text-center gap-3 pt-8">
              <div
                className="w-12 h-12 flex items-center justify-center"
                style={{ color: 'var(--accent)' }}
                aria-hidden="true"
              >
                <OrionMark size={34} active={loading} />
              </div>
              <h1
                className="font-serif-editorial text-[29px] font-normal leading-[1.2] text-balance"
                style={{ color: 'var(--text-primary)' }}
              >
                {getEditorialGreeting(new Date())}, {userName}
              </h1>
              <p className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                O que vamos pensar juntos?
              </p>
            </div>

            {(() => {
              const userProfession = getProfessionById(state.profile.profession);
              if (!userProfession) return null;
              return (
                <div className="space-y-1.5" data-testid="chat-profession-suggestions">
                  <p
                    className="text-[11px] font-semibold uppercase tracking-[0.06em] px-2"
                    style={{ color: 'var(--accent)' }}
                  >
                    Para {userProfession.label}
                  </p>
                  <div className="space-y-1">
                    {userProfession.suggestions.map((item, idx) => (
                      <motion.button
                        key={item.id}
                        type="button"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: prefersReducedMotion ? 0.1 : 0.24,
                          delay: prefersReducedMotion ? 0 : idx * 0.04,
                          ease: META_EASE,
                        }}
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                        onClick={() => void sendMessage(item.prompt)}
                        className="w-full min-h-[46px] px-3 py-2.5 rounded-[16px] border flex items-center gap-3 text-left transition-colors active:opacity-75"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <span
                          className="w-7 h-7 rounded-[9px] flex items-center justify-center shrink-0"
                          style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
                          aria-hidden="true"
                        >
                          <Sparkles size={14} strokeWidth={2} />
                        </span>
                        <span className="text-[14px] font-medium leading-snug">{item.label}</span>
                      </motion.button>
                    ))}
                  </div>
                </div>
              );
            })()}

            <div className="space-y-1">
              {STARTER_PROMPTS.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <motion.button
                    key={item.title}
                    type="button"
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: prefersReducedMotion ? 0.1 : 0.24,
                      delay: prefersReducedMotion ? 0 : 0.08 + idx * 0.04,
                      ease: META_EASE,
                    }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                    onClick={() => void sendMessage(item.prompt)}
                    className="w-full min-h-[48px] px-2 py-2.5 rounded-[16px] flex items-center gap-3 text-left transition-colors active:opacity-75"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <span
                      className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
                      style={{ backgroundColor: item.colorBg, color: item.colorFg }}
                      aria-hidden="true"
                    >
                      <Icon size={16} strokeWidth={2} />
                    </span>
                    <span className="text-[14.5px] font-medium leading-snug">{item.title}</span>
                  </motion.button>
                );
              })}
            </div>
          </div>
        ) : (
          <div ref={messageListRef} className="flex-1 space-y-4 pb-4">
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
                Array.isArray(msg.operacoesAppPropostas) && msg.operacoesAppPropostas.length > 0
                  ? buildAppPermissionDescriptor(
                      msg.operacoesAppPropostas,
                      descriptorState,
                      todayStr,
                    )
                  : null;

              return (
                <motion.div
                  key={msg.id}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0.1 : 0.24, ease: META_EASE }}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-2`}
                >
                  {isUser ? (
                    <div
                      className="max-w-[85%] rounded-[20px] px-4 py-3 text-[15px] leading-[1.45] whitespace-pre-wrap break-words"
                      style={{
                        backgroundColor: 'var(--bg-user-message)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full space-y-2.5">
                      {/* Claude-style expandable activity trace row (tap > to open Resumo sheet) */}
                      {Array.isArray(msg.etapasPensamento) && msg.etapasPensamento.length > 0 && (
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

                      {/* Claude-style Inline Google Calendar Connect Card */}
                      {msg.precisaConectarGoogleCalendar && (
                        <OrionCalendarConnectCard
                          connected={googleCalendarConnected}
                          connecting={connectingCalendarInline}
                          isDarkMode={isDarkMode}
                          errorMessage={inlineCalendarError}
                          onConnect={() => void handleInlineGoogleCalendarConnect()}
                        />
                      )}

                      {/* Claude-style Inline Gmail Connect Card */}
                      {msg.precisaConectarGmail && (
                        <OrionGmailConnectCard
                          connected={googleCalendarConnected && !gmailAuthNeeded}
                          connecting={connectingCalendarInline}
                          isDarkMode={isDarkMode}
                          errorMessage={inlineCalendarError}
                          onConnect={() => void handleInlineGoogleCalendarConnect('gmail')}
                        />
                      )}

                      {/* Claude-style Inline WhatsApp QR Connect Card */}
                      {msg.precisaConectarWhatsApp && (
                        <OrionWhatsAppConnectCard
                          connected={whatsappConnected}
                          isDarkMode={isDarkMode}
                          onConnect={() => setWhatsappModalOpen(true)}
                        />
                      )}

                      {/* Claude-style Inline Card for META App actions (applied immediately or awaiting permission) */}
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
                                    onUpdateActiveThreadMessages((prev) =>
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
                      {Array.isArray(msg.memoriasSalvas) && msg.memoriasSalvas.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSidebarOpen(true)}
                          className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1 rounded-full border"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Brain size={12} style={{ color: 'var(--accent)' }} />
                          Memória permanente atualizada ({msg.memoriasSalvas.length})
                        </button>
                      )}

                      <div
                        className={`w-full text-[15.5px] leading-[1.65] ${
                          state.profile.chatResponseFont === 'serif' ? 'font-serif-editorial' : ''
                        }`}
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {renderMessageBody(msg.content)}
                      </div>

                      <ChatActionCards
                        messageId={msg.id}
                        acao={msg.acao}
                        acaoGmail={msg.acaoGmail}
                        acaoWhatsApp={msg.acaoWhatsApp}
                        renderReceipt={msg.renderReceipt}
                        hasAppOperations={Boolean(
                          (msg.operacoesAppPropostas && msg.operacoesAppPropostas.length > 0) ||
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
                          setPendingPermission({ kind: 'gmail', messageId: msgId, gmailAction });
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
                        onMarkActionApplied={(msgId) => markActionState(msgId, { aplicado: true })}
                      />

                      {isLastAssistant && !loading && msg.content.trim() && (
                        <div className="ml-1 flex flex-wrap items-center gap-1 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (!navigator.clipboard?.writeText) {
                                setError('A área de transferência não está disponível neste dispositivo.');
                                return;
                              }
                              void navigator.clipboard.writeText(msg.content).catch(() => {
                                setError('Não foi possível copiar a resposta. Verifique a permissão da área de transferência.');
                              });
                            }}
                            aria-label="Copiar resposta do Orion"
                            className="w-9 h-9 rounded-full flex items-center justify-center transition-colors"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <Copy size={16} strokeWidth={1.8} />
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
                            className="w-9 h-9 rounded-full flex items-center justify-center transition-colors"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <RefreshCw size={16} strokeWidth={1.8} />
                          </button>
                          <p className="basis-full pt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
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
                                className="min-h-[36px] px-3.5 py-1.5 rounded-full border text-[12px] font-medium text-left transition-colors"
                                style={{
                                  backgroundColor: 'var(--bg-card)',
                                  borderColor: 'var(--border-strong)',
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

            {(loading || (pendingPermission?.kind === 'app' && pendingPermission.stagedMessage)) && (() => {
              const stagedAppDesc =
                pendingPermission?.kind === 'app' && pendingPermission.operations.length > 0
                  ? buildAppPermissionDescriptor(pendingPermission.operations, state, todayStr)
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
                  <OrionTraceBar
                    label={
                      pendingPermission?.kind === 'app' && pendingPermission.stagedMessage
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

                  {pendingPermission?.kind === 'app' && pendingPermission.stagedMessage && (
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
                  <p className="text-[11px] opacity-75 font-mono">
                    Código: {errorCode}
                  </p>
                )}
                {onOpenProfile &&
                  (isNativeApp ||
                    /servidor meta|render|gemini_api_key|api\/health|html/i.test(error)) && (
                    <button
                      type="button"
                      onClick={onOpenProfile}
                      className="min-h-[34px] px-3 rounded-full text-[12px] font-semibold"
                      style={{
                        backgroundColor: 'var(--bg-app)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      Abrir Perfil & Servidor META
                    </button>
                  )}
              </div>
            )}

            <div
              ref={scrollEndRef}
              className={isKeyboardOpen ? 'h-20' : 'h-36'}
              aria-hidden="true"
            />
          </div>
        )}
      </div>

      {/* ChatGPT-inspired Auto-Expanding Multiline Composer */}
      <div
        className={`sticky z-20 pt-2 bottom-0 relative ${
          isKeyboardOpen
            ? 'pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]'
            : 'pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]'
        }`}
        style={{ backgroundColor: 'var(--bg-app)' }}
      >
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
              onClick={forceScrollToBottomNow}
              className={`${
                showScrollToBottom ? 'pointer-events-auto' : 'pointer-events-none'
              } w-9 h-9 rounded-full border shadow-lg flex items-center justify-center transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2`}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <ArrowDown size={16} />
            </button>
          </div>
        )}

        {showQuickMenu && (
          <div
            className="absolute bottom-full left-0 mb-3 z-30 w-60 rounded-[20px] border p-1.5 shadow-xl"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setShowQuickMenu(false);
                void sendMessage('Me ajude a organizar minha rotina passo a passo com base no meu app atual.');
              }}
              className="w-full min-h-[44px] px-3 rounded-[13px] flex items-center gap-2.5 text-left text-[13.5px] font-medium transition-colors hover:opacity-80"
              style={{ color: 'var(--text-primary)' }}
            >
              <Compass size={16} style={{ color: 'var(--text-secondary)' }} />
              Organizar rotina
            </button>
            <button
              type="button"
              onClick={() => {
                setShowQuickMenu(false);
                void sendMessage('Leia minha agenda atual do Google Calendar e resuma meus compromissos.');
              }}
              className="w-full min-h-[44px] px-3 rounded-[13px] flex items-center gap-2.5 text-left text-[13.5px] font-medium transition-colors hover:opacity-80"
              style={{ color: 'var(--text-primary)' }}
            >
              <CalendarPlus size={16} style={{ color: 'var(--text-secondary)' }} />
              Google Calendar
            </button>
            <button
              type="button"
              onClick={() => {
                setShowQuickMenu(false);
                void sendMessage('Leia meus e-mails recentes do Gmail e resuma o que precisa de atenção.');
              }}
              className="w-full min-h-[44px] px-3 rounded-[13px] flex items-center gap-2.5 text-left text-[13.5px] font-medium transition-colors hover:opacity-80"
              style={{ color: 'var(--text-primary)' }}
            >
              <Mail size={16} style={{ color: 'var(--text-secondary)' }} />
              Ler Gmail
            </button>
            <div className="mt-1 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => {
                  setShowQuickMenu(false);
                  setShowMoreSheet(true);
                }}
                className="w-full min-h-[44px] px-3 rounded-[13px] flex items-center gap-2.5 text-left text-[13.5px] font-medium transition-colors hover:opacity-80"
                style={{ color: 'var(--text-primary)' }}
              >
                <MoreVertical size={16} style={{ color: 'var(--text-secondary)' }} />
                Mais
              </button>
            </div>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="border shadow-sm grid grid-cols-[38px_minmax(0,1fr)_38px] items-center rounded-[28px] px-2 py-1.5 gap-2 transition-all duration-150"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => setShowQuickMenu((v) => !v)}
            aria-label="Atalhos do Orion"
            aria-expanded={showQuickMenu}
            className="w-[38px] h-[38px] rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 col-start-1 self-end"
            style={{
              backgroundColor: showQuickMenu ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
              color: showQuickMenu ? 'var(--accent)' : 'var(--text-primary)',
            }}
          >
            <Plus size={19} strokeWidth={1.9} />
          </button>

          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={() => {
              window.setTimeout(() => scrollToBottom('smooth'), 100);
              window.setTimeout(() => scrollToBottom('smooth'), 260);
              window.setTimeout(() => scrollToBottom('smooth'), 420);
            }}
            onKeyDown={(e) => {
              const isFinePointer =
                typeof window !== 'undefined' &&
                window.matchMedia?.('(pointer: fine)').matches;
              const isShortcutSubmit = (e.ctrlKey || e.metaKey) && e.key === 'Enter';
              if (
                ((e.key === 'Enter' && !e.shiftKey && isFinePointer) || isShortcutSubmit) &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void sendMessage();
                if (isFinePointer) {
                  window.requestAnimationFrame(() => inputRef.current?.focus());
                }
              }
            }}
            placeholder="Pergunte ao Orion"
            aria-label="Mensagem para o Orion"
            className="w-full min-w-0 bg-transparent text-[15.5px] leading-[1.45] outline-none resize-none col-start-2 py-1.5"
            style={{
              color: 'var(--text-primary)',
              maxHeight: '180px',
            }}
          />

          <button
            type="submit"
            disabled={!input.trim() || loading}
            aria-label={loading ? 'Orion está respondendo' : 'Enviar mensagem ao Orion'}
            className="w-[38px] h-[38px] rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95 disabled:opacity-45 col-start-3 self-end"
            style={{
              backgroundColor: input.trim() && !loading ? '#F2F0EA' : 'var(--bg-card-soft)',
              color: input.trim() && !loading ? '#141413' : 'var(--text-secondary)',
            }}
          >
            {loading ? <Square size={12} fill="currentColor" /> : <ArrowUp size={18} strokeWidth={2.2} />}
          </button>
        </form>
      </div>

      {/* Claude-style "Mais" bottom sheet for secondary composer actions */}
      <AnimatePresence>
        {showMoreSheet && (
          <motion.div
            className="fixed inset-0 z-[60] flex items-end justify-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.18 }}
          >
            <button
              type="button"
              aria-label="Fechar menu Mais"
              onClick={() => setShowMoreSheet(false)}
              className="absolute inset-0"
              style={{ backgroundColor: 'rgba(11, 11, 10, 0.4)' }}
            />
            <motion.div
              initial={prefersReducedMotion ? false : { y: 28, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { y: 24, opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.08 : 0.24, ease: META_EASE }}
              className="relative w-full md:max-w-[430px] rounded-t-[28px] border-t px-4 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))]"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <div className="flex justify-center pb-2" aria-hidden="true">
                <span
                  className="w-10 h-1 rounded-full"
                  style={{ backgroundColor: 'var(--border-strong)' }}
                />
              </div>
              <div className="flex items-center justify-between px-1 pb-1.5">
                <p className="text-[15px] font-semibold">Mais</p>
                <button
                  type="button"
                  onClick={() => setShowMoreSheet(false)}
                  aria-label="Fechar menu Mais"
                  className="w-9 h-9 rounded-full flex items-center justify-center"
                  style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreSheet(false);
                    setWhatsappModalOpen(true);
                  }}
                  className="w-full min-h-[48px] px-3 rounded-[14px] flex items-center gap-3 text-left text-[14px] font-medium transition-colors hover:opacity-80"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <MessageCircle size={17} style={{ color: 'var(--text-secondary)' }} />
                  {whatsappConnected ? 'WhatsApp conectado' : 'Conectar WhatsApp'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreSheet(false);
                    setSidebarOpen(true);
                  }}
                  className="w-full min-h-[48px] px-3 rounded-[14px] flex items-center gap-3 text-left text-[14px] font-medium transition-colors hover:opacity-80"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <Brain size={17} style={{ color: 'var(--text-secondary)' }} />
                  Memória ({memories.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreSheet(false);
                    handleNewChatClick('geral');
                  }}
                  className="w-full min-h-[48px] px-3 rounded-[14px] flex items-center gap-3 text-left text-[14px] font-medium transition-colors hover:opacity-80"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <SquarePen size={17} style={{ color: 'var(--text-secondary)' }} />
                  Nova conversa
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreSheet(false);
                    onOpenCalendarConnect();
                  }}
                  className="w-full min-h-[48px] px-3 rounded-[14px] flex items-center gap-3 text-left text-[14px] font-medium transition-colors hover:opacity-80"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <CalendarPlus size={17} style={{ color: 'var(--text-secondary)' }} />
                  Gerenciar Google Calendar
                </button>
                {onOpenProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreSheet(false);
                      onOpenProfile();
                    }}
                    className="w-full min-h-[48px] px-3 rounded-[14px] flex items-center gap-3 text-left text-[14px] font-medium transition-colors hover:opacity-80"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <SlidersHorizontal size={17} style={{ color: 'var(--text-secondary)' }} />
                    Configurações
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ChatGPT-style Slide-Out Chat Sidebar + Memory Manager */}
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
        onToggleDarkMode={onToggleDarkMode}
        onClose={() => setSidebarOpen(false)}
        onSelectThread={onSelectThread}
        onNewChat={(mode) => handleNewChatClick(mode)}
        onDeleteThread={onDeleteThread}
        onAddMemory={(content, category) => {
          onSaveMemories([{ content, category, source: 'usuario' }]);
        }}
        onDeleteMemory={onDeleteMemory}
        onOpenCalendarConnect={onOpenCalendarConnect}
        onOpenProfile={onOpenProfile}
        onNavigateTab={onNavigateTab}
        onRevokeAlwaysAllow={onRevokeAlwaysAllowCalendar}
        pendingMcpApprovals={pendingMcpApprovals}
      />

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
