import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowUp,
  BookOpen,
  Brain,
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Compass,
  Download,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  Trash2,
  XCircle,
} from 'lucide-react';
import { META_EASE, SPRING_SNAPPY } from './MotionPrimitives';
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
  WhatsAppActionPayload,
  WhatsAppMessageSummary,
} from '../types/meta';
import { DAY_NAMES_SHORT } from '../utils/metaEngine';
import { detectCalendarIntentInPrompt } from '../utils/calendarHelpers';
import {
  buildCalendarPermissionDescriptor,
  resolveCalendarActionWithFallback,
} from '../utils/orionMemoryHelpers';
import {
  type AppMutationResult,
  buildAppPermissionDescriptor,
  buildAppReadSummary,
  buildLiveThinkingSteps,
  resolveAppOperationsWithFallback,
} from '../utils/orionAppActions';
import { getProfessionById } from '../utils/professionsData';
import { requestOrionChat } from '../services/aiService';
import {
  getCalendarAccessToken,
  getLastCalendarSyncDiagnostics,
} from '../services/googleCalendarService';
import {
  GmailAuthError,
  fetchRecentGmailMessages,
  modifyGmailMessage,
  sendGmailMessage,
} from '../services/gmailService';
import {
  fetchWhatsAppMessages,
  fetchWhatsAppStatus,
  sendWhatsAppMessage,
} from '../services/whatsappService';
import { ChatSidebarDrawer } from './ChatSidebarDrawer';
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
  onDeleteChatMissions: (missionIds: string[]) => void;
  onApplyFreeWindows: (windows: FreeWindow[]) => void;
  onApplyOrionAppMutations: (operations: AppMutationOperation[]) => AppMutationResult;
  onExportSuggestedICS: (missions: SuggestedMission[]) => void;
  onExecuteGoogleCalendarAction: (action: ChatActionPayload) => Promise<void>;
  onConnectGoogleCalendarFromChat: () => Promise<GoogleCalendarEvent[]>;
  onRefreshGoogleEvents?: () => Promise<GoogleCalendarEvent[]>;
  onEnableAlwaysAllowCalendar: () => void;
  onEnableAlwaysAllowAppEdits: () => void;
  onRevokeAlwaysAllowCalendar: () => void;
  onOpenCalendarConnect: () => void;
  onOpenProfile?: () => void;
  onConsumePendingOrionPrompt?: () => void;
}

const STARTER_PROMPTS: {
  title: string;
  prompt: string;
  mode: ChatMode;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  colorBg: string;
  colorFg: string;
}[] = [
  {
    title: 'Montar minha rotina perfeita (Grill-Me)',
    prompt:
      'Quero começar uma entrevista Grill-Me para montar minha rotina perfeita. Pode começar com as primeiras perguntas sobre meus horários e responsabilidades.',
    mode: 'grill_me',
    icon: Compass,
    colorBg: 'var(--pastel-sage-bg)',
    colorFg: 'var(--pastel-sage-fg)',
  },
  {
    title: 'Estudar um assunto (Mini Professor)',
    prompt:
      'Quero que você seja meu mini professor hoje. Me pergunte qual assunto quero aprender e me ensine de forma prática.',
    mode: 'professor',
    icon: BookOpen,
    colorBg: 'var(--pastel-amber-bg)',
    colorFg: 'var(--pastel-amber-fg)',
  },
  {
    title: 'Gerenciar meu Google Calendar',
    prompt:
      'Olhe minha agenda atual do Google Calendar e me ajude a criar, reorganizar ou excluir horários com minha permissão.',
    mode: 'agenda',
    icon: CalendarPlus,
    colorBg: 'var(--pastel-lavender-bg)',
    colorFg: 'var(--pastel-lavender-fg)',
  },
  {
    title: 'Ler meu app e reorganizar minha rotina',
    prompt:
      'Leia como está meu app META hoje (missões, atrasadas, hábitos e horários livres) e me diga o que devemos reorganizar.',
    mode: 'geral',
    icon: SlidersHorizontal,
    colorBg: 'var(--pastel-slate-bg)',
    colorFg: 'var(--pastel-slate-fg)',
  },
];

const MODE_LABELS: Record<ChatMode, string> = {
  geral: 'Orion · Mentor',
  grill_me: 'Orion · Grill-Me',
  professor: 'Orion · Professor',
  agenda: 'Orion · Agenda',
};

/**
 * Lightweight safe text renderer for **bold** and *italic* segments (no raw HTML injection).
 */
function renderFormattedLine(line: string, lineIdx: number): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
  return (
    <React.Fragment key={lineIdx}>
      {parts.map((part, idx) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return (
            <strong key={idx} className="font-semibold">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <em key={idx} className="italic">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </React.Fragment>
  );
}

function renderMessageBody(content: string): React.ReactNode {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        const isBullet = line.startsWith('- ') || line.startsWith('• ');
        if (isBullet) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span
                className="mt-2 w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: 'var(--accent)' }}
                aria-hidden="true"
              />
              <span className="flex-1">{renderFormattedLine(line.slice(2), idx)}</span>
            </div>
          );
        }
        return <p key={idx}>{renderFormattedLine(line, idx)}</p>;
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
  onDeleteChatMissions,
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
  onConsumePendingOrionPrompt,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const messages = activeThread.messages || [];
  const [input, setInput] = useState('');
  const [activeMode, setActiveMode] = useState<ChatMode>(activeThread.mode || 'geral');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showQuickMenu, setShowQuickMenu] = useState(false);
  const [showModePicker, setShowModePicker] = useState(false);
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
  const [whatsappMessages, setWhatsappMessages] = useState<WhatsAppMessageSummary[]>([]);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);

  // Claude Desktop-style permission popup state (Calendar, META App, Gmail, WhatsApp)
  const [pendingPermission, setPendingPermission] = useState<
    | { kind: 'calendar'; messageId: string; action: ChatActionPayload }
    | { kind: 'gmail'; messageId: string; gmailAction: GmailActionPayload }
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
  const [executingPermission, setExecutingPermission] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const consumedPromptKeyRef = useRef<string | null>(null);

  useEffect(() => {
    void fetchWhatsAppStatus()
      .then((s) => {
        setWhatsappConnected(s.status === 'connected');
        if (Array.isArray(s.recentMessages)) {
          setWhatsappMessages(s.recentMessages);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!googleCalendarConnected) {
      setGmailAuthNeeded(false);
      setGmailMessages([]);
    }
  }, [googleCalendarConnected]);

  useEffect(() => {
    setActiveMode(activeThread.mode || 'geral');
    setError(null);
  }, [activeThread.id]);

  // Consume pendingOrionPrompt triggered from Home welcome banner, Settings > Profissões, or Onboarding
  useEffect(() => {
    const pending = state.pendingOrionPrompt;
    if (!pending || !pending.text.trim() || loading) return;
    const key = `${pending.mode || 'geral'}::${pending.text}::${Boolean(pending.autoSend)}`;
    if (consumedPromptKeyRef.current === key) return;
    consumedPromptKeyRef.current = key;

    const targetMode = pending.mode || 'geral';
    setActiveMode(targetMode);
    onConsumePendingOrionPrompt?.();

    if (pending.autoSend) {
      void sendMessage(pending.text, targetMode);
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
    activeMode === 'grill_me' && typeof latestAssistant?.grillMeProgresso === 'number'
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
    if (messages.length > 0) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, loading]);

  useEffect(() => {
    if (!isKeyboardOpen || messages.length === 0) return;
    const timer = window.setTimeout(() => {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isKeyboardOpen, messages.length]);

  const markActionState = (messageId: string, patch: { aplicado?: boolean; recusado?: boolean }) => {
    onUpdateActiveThreadMessages((prev) =>
      prev.map((m) => (m.id === messageId && m.acao ? { ...m, acao: { ...m.acao, ...patch } } : m)),
    );
  };

  const openPermissionPopup = (messageId: string, action: ChatActionPayload) => {
    setPermissionError(null);
    setPendingPermission({ kind: 'calendar', messageId, action });
  };

  const openAppPermissionPopup = (
    messageId: string,
    operations: AppMutationOperation[],
    stagedMessage?: ChatMessage,
    resolvedMode?: ChatMode,
  ) => {
    setPermissionError(null);
    setPendingPermission({ kind: 'app', messageId, operations, stagedMessage, resolvedMode });
  };

  const executeApprovedPermission = async (enableAlwaysAllow: boolean) => {
    if (!pendingPermission || executingPermission) return;

    if (pendingPermission.kind === 'app') {
      const { messageId, operations, stagedMessage, resolvedMode } = pendingPermission;
      setExecutingPermission(true);
      setPermissionError(null);
      try {
        const res = onApplyOrionAppMutations(operations);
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
            resumoExecucaoApp: appliedSummary,
            etapasPensamento: [...prevSteps, ...appliedSteps],
          };
          onUpdateActiveThreadMessages(
            (prev) => [...prev, committedMsg].slice(-60),
            resolvedMode || activeMode,
            [committedMsg],
          );

          const queuedCalAction = committedMsg.acao;
          if (
            googleCalendarConnected &&
            queuedCalAction &&
            (queuedCalAction.tipo === 'gerenciar_google_calendar' ||
              (queuedCalAction.tipo === 'adicionar_missoes' && queuedCalAction.adicionarAoCalendario))
          ) {
            const calDesc = buildCalendarPermissionDescriptor(queuedCalAction);
            if (calDesc) {
              setPendingPermission({ kind: 'calendar', messageId: committedMsg.id, action: queuedCalAction });
              return;
            }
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
        setPendingPermission(null);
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
      const { messageId, gmailAction } = pendingPermission;
      setExecutingPermission(true);
      setPermissionError(null);
      try {
        const token = getCalendarAccessToken();
        if (!token) {
          throw new Error('Sessão do Gmail expirada. Reconecte sua conta Google.');
        }
        if (gmailAction.tipo === 'enviar_email') {
          if (!gmailAction.para || !gmailAction.corpo) {
            throw new Error('Destinatário ou conteúdo do e-mail ausente.');
          }
          await sendGmailMessage(token, {
            to: gmailAction.para,
            subject: gmailAction.assunto || '(Sem assunto)',
            body: gmailAction.corpo,
          });
        } else if (gmailAction.tipo === 'arquivar_email' && gmailAction.messageId) {
          await modifyGmailMessage(token, gmailAction.messageId, 'archive');
        } else if (gmailAction.tipo === 'marcar_lido' && gmailAction.messageId) {
          await modifyGmailMessage(token, gmailAction.messageId, 'mark_read');
        }
        onUpdateActiveThreadMessages((prev) =>
          prev.map((m) =>
            m.id === messageId && m.acaoGmail
              ? { ...m, acaoGmail: { ...m.acaoGmail, aplicado: true, recusado: false } }
              : m,
          ),
        );
        setPendingPermission(null);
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
        setPendingPermission(null);
      } catch (err) {
        setPermissionError(
          err instanceof Error ? err.message : 'Não foi possível enviar a mensagem no WhatsApp.',
        );
      } finally {
        setExecutingPermission(false);
      }
      return;
    }

    const { messageId, action } = pendingPermission;
    setExecutingPermission(true);
    setPermissionError(null);
    try {
      await onExecuteGoogleCalendarAction(action);
      if (enableAlwaysAllow) {
        onEnableAlwaysAllowCalendar();
      }
      markActionState(messageId, { aplicado: true, recusado: false });
      setPendingPermission(null);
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
            resolvedMode || activeMode,
            [declinedMsg],
          );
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
    setPendingPermission(null);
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
            'Acabei de conectar o Google Calendar. Pode olhar minha agenda agora e continuar!',
            'agenda',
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
    modeOverride?: ChatMode,
    runtimeOverrides?: {
      googleConnectedOverride?: boolean;
      calendarEventsOverride?: GoogleCalendarEvent[];
      gmailReadyOverride?: boolean;
      whatsappConnectedOverride?: boolean;
    },
  ) => {
    const text = (textOverride ?? input).trim();
    if (!text || loading) return;

    const targetMode = modeOverride ?? activeMode;
    const isGoogleConnectedNow =
      runtimeOverrides?.googleConnectedOverride ?? googleCalendarConnected;
    const currentCalendarEvents = runtimeOverrides?.calendarEventsOverride ?? googleEvents;

    if (modeOverride) setActiveMode(modeOverride);
    setInput('');
    setIsComposerExpanded(false);
    setError(null);
    setInlineCalendarError(null);
    setShowQuickMenu(false);
    setShowModePicker(false);

    const userMsg: ChatMessage = {
      id: `chat-u-${Date.now().toString(36)}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      mode: targetMode,
    };

    const nextHistory = [...messages, userMsg];
    onUpdateActiveThreadMessages(() => nextHistory.slice(-60), targetMode, [userMsg]);

    const initialLiveSteps = buildLiveThinkingSteps(text, targetMode, isGoogleConnectedNow);
    setLiveTraceSteps(initialLiveSteps);
    setLoading(true);

    try {
      const mentionsCalendarOrAgenda =
        targetMode === 'agenda' ||
        detectCalendarIntentInPrompt(text) ||
        /\b(google\s*calendar|calend[aá]rio|agenda|evento|compromisso|ontem|hoje|amanh[aã]|semana|hor[aá]rio|rotina|reuni[aã]o|lembrete|30\s*dias|m[eê]s|tudo|todos|exclua|apague|limpe|reconhe\w*)\b/i.test(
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
      const googleToken = isGoogleConnectedNow ? getCalendarAccessToken() : null;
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
            isGmailConnectedNow = false;
            setGmailAuthNeeded(true);
            setGmailMessages([]);
            activeGmailMessages = [];
          }
          // Otherwise keep existing cached Gmail messages
        }
      }

      let isWhatsAppConnectedNow =
        runtimeOverrides?.whatsappConnectedOverride ?? whatsappConnected;
      let activeWhatsAppMessages = whatsappMessages;
      const mentionsWhatsApp =
        /\bwhatsapp\b|\bwpp\b|\bzap\b|\bmensagem\b|\benviar para\b|\bmandar para\b/i.test(text);
      if (mentionsWhatsApp || !isWhatsAppConnectedNow) {
        try {
          const waStatus = await fetchWhatsAppStatus();
          isWhatsAppConnectedNow = waStatus.status === 'connected';
          setWhatsappConnected(isWhatsAppConnectedNow);
          if (isWhatsAppConnectedNow) {
            if (Array.isArray(waStatus.recentMessages) && waStatus.recentMessages.length > 0) {
              activeWhatsAppMessages = waStatus.recentMessages;
              setWhatsappMessages(waStatus.recentMessages);
            } else if (mentionsWhatsApp) {
              const msgs = await fetchWhatsAppMessages();
              activeWhatsAppMessages = msgs;
              setWhatsappMessages(msgs);
            }
          }
        } catch {
          // Non-fatal
        }
      }

      const response = await requestOrionChat({
        messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        preferredMode: targetMode,
        state,
        todayStr,
        calendarEvents: activeCalendarEvents,
        calendarDiagnostics: activeCalendarDiagnostics,
        googleConnected: isGoogleConnectedNow,
        gmailConnected: isGmailConnectedNow,
        gmailMessages: activeGmailMessages,
      });

      const resolvedMode: ChatMode =
        response.modoAtual === 'grill_me' ||
        response.modoAtual === 'professor' ||
        response.modoAtual === 'agenda'
          ? response.modoAtual
          : 'geral';
      setActiveMode(resolvedMode);

      // 1. Evaluate proposed META app operations (with alias normalization, legacy action & markdown fallback!)
      const proposedAppOps = resolveAppOperationsWithFallback(
        response.operacoesApp,
        text,
        response.resposta || '',
        state,
        todayStr,
        {
          legacyAction: response.acao,
          conversationHistory: messages,
        },
      );
      const appPermDescriptor =
        proposedAppOps.length > 0
          ? buildAppPermissionDescriptor(proposedAppOps, state, todayStr)
          : null;
      const shouldAutoApplyAppOps = Boolean(
        appPermDescriptor && alwaysAllowAppEdits && appPermDescriptor.canAlwaysAllow,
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

      // 2. Persist any newly learned durable facts into Orion's long-term memory
      let savedMemoryTexts: string[] | undefined;
      if (Array.isArray(response.memoriasParaSalvar) && response.memoriasParaSalvar.length > 0) {
        const added = onSaveMemories(
          response.memoriasParaSalvar.map((m) => ({
            content: m.content,
            category: m.category,
            source: 'orion' as const,
          })),
        );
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
      });

      const appHandlesMissionCreateOnly =
        proposedAppOps.some((op) => op.tipo === 'adicionar_missoes') &&
        !resolvedCalendarAction?.adicionarAoCalendario;

      const needsGoogleConnect =
        !isGoogleConnectedNow &&
        (Boolean(response.precisaConectarGoogleCalendar) ||
          (response.acao?.tipo === 'gerenciar_google_calendar' && !isGoogleConnectedNow) ||
          (/google\s*calendar/i.test(text) && !isGoogleConnectedNow));

      const needsGmailConnect =
        !isGmailConnectedNow &&
        (Boolean(response.precisaConectarGmail) ||
          /\bgmail\b|e-?mail|caixa de entrada|correio/i.test(text));

      const needsWhatsAppConnect =
        !isWhatsAppConnectedNow &&
        (Boolean(response.precisaConectarWhatsApp) ||
          /\bwhatsapp\b|\bwpp\b|\bzap\b/i.test(text));

      // Keep local reference to activeWhatsAppMessages so linters stay clean
      void activeWhatsAppMessages;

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

      if (needsGoogleConnect) {
        finalTraceSteps.push({
          id: `cal-auth-${Date.now().toString(36)}`,
          kind: 'calendar',
          title: 'Solicitou acesso ao Google Calendar',
          detail: 'O Orion precisa que você toque em Conectar para ler ou alterar eventos da sua conta Google.',
          status: 'needs_auth',
        });
      } else if (
        validAction &&
        (validAction.tipo === 'gerenciar_google_calendar' ||
          (validAction.tipo === 'adicionar_missoes' && validAction.adicionarAoCalendario))
      ) {
        finalTraceSteps.push({
          id: `cal-action-${Date.now().toString(36)}`,
          kind: 'calendar',
          title: validAction.tituloCard || 'Preparou alteração no Google Calendar',
          detail: 'Aguardando sua confirmação no pop-up de permissão.',
          status: 'done',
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

      const assistantMsg: ChatMessage = {
        id: `chat-a-${Date.now().toString(36)}`,
        role: 'assistant',
        content: response.resposta || 'Pronto! Como posso ajudar na sua rotina agora?',
        createdAt: new Date().toISOString(),
        mode: resolvedMode,
        grillMeProgresso: response.grillMeProgresso,
        sugestoesRapidas: Array.isArray(response.sugestoesRapidas)
          ? response.sugestoesRapidas.slice(0, 3)
          : undefined,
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
      };

      // Claude-exact flow: pause the assistant's final message behind the permission popup
      // so the popup appears immediately when the AI detects a delete/edit tool call!
      if (appPermDescriptor && !shouldAutoApplyAppOps) {
        setTraceSheetState((prev) =>
          prev.open && prev.isRunning
            ? { open: true, steps: finalTraceSteps, isRunning: false }
            : prev,
        );
        openAppPermissionPopup(assistantMsg.id, proposedAppOps, assistantMsg, resolvedMode);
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

        if (
          validAction &&
          isGoogleConnectedNow &&
          (validAction.tipo === 'gerenciar_google_calendar' ||
            (validAction.tipo === 'adicionar_missoes' && validAction.adicionarAoCalendario))
        ) {
          const desc = buildCalendarPermissionDescriptor(validAction);
          if (desc) {
            if (alwaysAllowCalendarWrites && desc.canAlwaysAllow) {
              try {
                await onExecuteGoogleCalendarAction(validAction);
                markActionState(assistantMsg.id, { aplicado: true });
              } catch {
                openPermissionPopup(assistantMsg.id, validAction);
              }
            } else {
              openPermissionPopup(assistantMsg.id, validAction);
            }
          }
        } else if (validGmailAction && isGmailConnectedNow) {
          setPermissionError(null);
          setPendingPermission({
            kind: 'gmail',
            messageId: assistantMsg.id,
            gmailAction: validGmailAction,
          });
        } else if (validWhatsAppAction && isWhatsAppConnectedNow) {
          setPermissionError(null);
          setPendingPermission({
            kind: 'whatsapp',
            messageId: assistantMsg.id,
            whatsappAction: validWhatsAppAction,
          });
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'O Orion oscilou neste instante. Tente enviar novamente.',
      );
      setTraceSheetState((prev) => (prev.isRunning ? { ...prev, open: false, isRunning: false } : prev));
    } finally {
      setLoading(false);
    }
  };

  const handleNewChatClick = (mode: ChatMode = 'geral') => {
    onCreateNewChat(mode);
    setActiveMode(mode);
    setInput('');
    setIsComposerExpanded(false);
    setError(null);
    setShowQuickMenu(false);
    setShowModePicker(false);
  };

  const userName = state.profile.name?.trim() || 'Gustavo';
  const isNativeApp = Capacitor.isNativePlatform();

  return (
    <div
      className={`flex flex-col pt-[56px] ${
        isKeyboardOpen ? 'min-h-[100dvh] pb-3' : 'min-h-[calc(100dvh-5.4rem)] pb-[96px]'
      }`}
    >
      {/* ChatGPT-style Permanently Fixed Top Bar: [Two-Line Menu + Mode Pill] on left | [Novo chat] on right */}
      <header className="fixed top-0 left-0 right-0 z-30 flex justify-center pointer-events-none">
        <div
          className={`w-full pointer-events-auto flex items-center justify-between gap-2 px-4 pt-[max(0.75rem,var(--safe-area-inset-top,0px),env(safe-area-inset-top,0px))] pb-2.5 border-b ${
            isNativeApp
              ? ''
              : 'md:max-w-[430px] md:mt-4 md:rounded-t-[36px] md:border-x md:border-t'
          }`}
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-app) 96%, transparent)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {/* Left cluster: ChatGPT two-bar menu + Mode Pill */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir barra de chats e memória do Orion"
              className="relative w-10 h-10 rounded-full flex items-center justify-center border shrink-0 transition-transform active:scale-95"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {/* ChatGPT signature two staggered horizontal lines */}
              <svg
                width="18"
                height="18"
                viewBox="0 0 18 18"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M3 6.25H15"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M3 11.75H10.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              {memories.length > 0 && (
                <span
                  className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2"
                  style={{
                    backgroundColor: 'var(--accent)',
                    borderColor: 'var(--bg-app)',
                  }}
                  aria-hidden="true"
                />
              )}
            </button>

            <div className="relative min-w-0">
              <button
                type="button"
                onClick={() => setShowModePicker((v) => !v)}
                aria-label="Escolher modo do Orion"
                aria-expanded={showModePicker}
                className="min-h-[40px] px-3.5 rounded-full border flex items-center gap-2 text-[13px] font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: activeMode === 'grill_me' ? 'var(--bg-hero)' : 'var(--bg-card)',
                  borderColor: activeMode === 'grill_me' ? 'var(--accent)' : 'var(--border-subtle)',
                  color: activeMode === 'grill_me' ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <OrionMark size={13} active={loading || activeMode === 'grill_me'} />
                <span>{MODE_LABELS[activeMode]}</span>
              </button>

              {showModePicker && (
                <div
                  className="absolute left-0 mt-2 w-64 rounded-[20px] p-1.5 border shadow-lg z-40 space-y-0.5"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {(
                    [
                      { id: 'grill_me', label: 'Grill-Me de Rotina', desc: 'Entrevista guiada passo a passo' },
                      { id: 'professor', label: 'Mini Professor', desc: 'Aulas e revisão de assuntos' },
                      { id: 'agenda', label: 'Gestor de Google Calendar', desc: 'Criar, editar ou excluir eventos' },
                      { id: 'geral', label: 'Mentor Geral', desc: 'Dicas de foco e disciplina' },
                    ] as { id: ChatMode; label: string; desc: string }[]
                  ).map((item) => {
                    const selected = activeMode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveMode(item.id);
                          setShowModePicker(false);
                        }}
                        className="w-full rounded-[14px] px-3 py-2 text-left transition-colors"
                        style={{
                          backgroundColor: selected ? 'var(--bg-hero)' : 'transparent',
                        }}
                      >
                        <p
                          className="text-[13px] font-semibold"
                          style={{ color: selected ? 'var(--accent)' : 'var(--text-primary)' }}
                        >
                          {item.label}
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          {item.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right corner: Permanently fixed New Chat button */}
          <button
            type="button"
            onClick={() => handleNewChatClick('geral')}
            aria-label="Novo chat com Orion"
            title="Novo chat"
            className="w-10 h-10 rounded-full flex items-center justify-center border shrink-0 transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <SquarePen size={17} strokeWidth={1.9} />
          </button>
        </div>
      </header>

      {/* Subtle Grill-Me Progress Bar */}
      {grillProgress !== null && messages.length > 0 && (
        <div
          className="mb-3 rounded-[16px] px-3.5 py-2.5 border flex items-center gap-3"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <span className="text-[11.5px] font-semibold whitespace-nowrap" style={{ color: 'var(--accent)' }}>
            Entrevista Grill-Me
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

      {/* Main Conversational Body */}
      <div className="flex-1 flex flex-col">
        {messages.length === 0 ? (
          <div className="flex-1 flex flex-col justify-end pb-4 space-y-6 animate-fade-up">
            <div className="space-y-1.5 pt-8">
              <div
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                <OrionMark size={13} active={loading || activeMode === 'grill_me'} />
                <span>
                  Orion · Memória ativa ({memories.length})
                </span>
              </div>
              <h1
                className="font-serif-editorial text-[29px] font-semibold leading-[1.18] text-balance"
                style={{ color: 'var(--text-primary)' }}
              >
                Bom ter você de volta,{' '}
                <span style={{ color: 'var(--accent)' }}>{userName}.</span>
              </h1>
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
                        onClick={() => void sendMessage(item.prompt, item.mode)}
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
                    onClick={() => void sendMessage(item.prompt, item.mode)}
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
          <div className="flex-1 space-y-4 pb-4">
            {messages.map((msg, msgIdx) => {
              const isUser = msg.role === 'user';
              const isLastAssistant = !isUser && msgIdx === messages.length - 1;
              const acao = msg.acao;
              const calDescriptor =
                acao?.tipo === 'gerenciar_google_calendar'
                  ? buildCalendarPermissionDescriptor(acao)
                  : null;
              const appDescriptor =
                Array.isArray(msg.operacoesAppPropostas) && msg.operacoesAppPropostas.length > 0
                  ? buildAppPermissionDescriptor(msg.operacoesAppPropostas, state, todayStr)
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
                      className="max-w-[85%] rounded-[22px] rounded-br-[6px] px-4 py-2.5 text-[14.5px] leading-relaxed whitespace-pre-wrap break-words"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        color: 'var(--text-primary)',
                        border: '1px solid var(--border-subtle)',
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

                      {/* Claude-style Inline Mini-Popup Card for META App actions (delete/edit) */}
                      {Array.isArray(msg.operacoesAppPropostas) &&
                        msg.operacoesAppPropostas.length > 0 &&
                        (appDescriptor || msg.operacoesAppStatus === 'aplicado') && (
                          <OrionInlineActionCard
                            title={
                              appDescriptor?.isDestructive
                                ? 'App META · Excluir itens'
                                : 'App META · Alterar rotina'
                            }
                            subtitle={
                              msg.operacoesAppStatus === 'aplicado'
                                ? msg.resumoExecucaoApp?.[0] || 'Alterações aplicadas no META.'
                                : msg.operacoesAppStatus === 'recusado'
                                  ? 'Permissão recusada. Toque para revisar.'
                                  : 'O Orion precisa de permissão para continuar.'
                            }
                            status={
                              msg.operacoesAppStatus === 'aplicado'
                                ? 'applied'
                                : msg.operacoesAppStatus === 'recusado'
                                  ? 'declined'
                                  : 'pending'
                            }
                            isDestructive={Boolean(appDescriptor?.isDestructive)}
                            isDarkMode={isDarkMode}
                            onAction={() =>
                              openAppPermissionPopup(msg.id, msg.operacoesAppPropostas!)
                            }
                          />
                        )}

                      {/* Memory Saved Pill (ChatGPT-style subtle notification) */}
                      {Array.isArray(msg.memoriasSalvas) && msg.memoriasSalvas.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSidebarOpen(true)}
                          className="ml-9 inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2.5 py-1 rounded-full border"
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

                      <div className="flex items-start gap-2.5">
                        <span
                          className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5"
                          style={{
                            backgroundColor: 'var(--bg-hero)',
                            color: 'var(--accent)',
                          }}
                          aria-hidden="true"
                        >
                          <OrionMark size={13} active={loading && isLastAssistant} />
                        </span>
                        <div
                          className="flex-1 min-w-0 text-[14.5px] leading-[1.6]"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {renderMessageBody(msg.content)}
                        </div>
                      </div>

                      {/* Structured Action Card: Direct Google Calendar Create / Edit / Delete */}
                      {acao?.tipo === 'gerenciar_google_calendar' && calDescriptor && (
                        <div
                          className="ml-9 rounded-[20px] p-3.5 border space-y-3"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: calDescriptor.isDestructive
                              ? 'var(--pastel-rose-fg)'
                              : 'var(--border-strong)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[13px] font-semibold flex items-center gap-1.5">
                              <Calendar size={14} style={{ color: 'var(--accent)' }} />
                              {acao.tituloCard || 'Alteração no Google Calendar'}
                            </p>
                            <span
                              className="text-[11px] font-semibold tabular-nums"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {calDescriptor.operationCount}{' '}
                              {calDescriptor.operationCount === 1 ? 'ação' : 'ações'}
                            </span>
                          </div>

                          <div className="space-y-1.5">
                            {calDescriptor.details.map((d, idx) => (
                              <div
                                key={`${d.title}-${idx}`}
                                className="rounded-[12px] px-3 py-2 text-[12.5px] flex items-center justify-between gap-2"
                                style={{
                                  backgroundColor: d.isDelete
                                    ? 'var(--pastel-rose-bg)'
                                    : 'var(--bg-card-soft)',
                                }}
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold truncate">{d.title}</p>
                                  <p
                                    className="text-[11px] truncate"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {d.subtitle}
                                  </p>
                                </div>
                                <span
                                  className="text-[10.5px] font-bold px-2 py-0.5 rounded-full shrink-0"
                                  style={{
                                    backgroundColor: d.isDelete
                                      ? 'var(--pastel-rose-bg)'
                                      : 'var(--bg-hero)',
                                    color: d.isDelete ? 'var(--pastel-rose-fg)' : 'var(--accent)',
                                  }}
                                >
                                  {d.actionLabel}
                                </span>
                              </div>
                            ))}
                          </div>

                          {acao.aplicado ? (
                            <div
                              className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                              style={{ color: 'var(--accent)' }}
                            >
                              <ShieldCheck size={15} />
                              Aplicado no Google Calendar
                            </div>
                          ) : acao.recusado ? (
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="flex items-center gap-1.5 text-[12px] font-semibold"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                <XCircle size={14} />
                                Permissão recusada
                              </span>
                              <button
                                type="button"
                                onClick={() => openPermissionPopup(msg.id, acao)}
                                className="text-[12px] font-semibold underline"
                                style={{ color: 'var(--accent)' }}
                              >
                                Revisar novamente
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openPermissionPopup(msg.id, acao)}
                              className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                              style={{
                                backgroundColor: calDescriptor.isDestructive
                                  ? 'var(--pastel-rose-bg)'
                                  : 'var(--accent)',
                                color: calDescriptor.isDestructive
                                  ? 'var(--pastel-rose-fg)'
                                  : 'var(--accent-fg)',
                              }}
                            >
                              <ShieldCheck size={14} />
                              Abrir permissão do Google Calendar
                            </button>
                          )}
                        </div>
                      )}

                      {/* Structured Action Card: Gmail */}
                      {msg.acaoGmail && msg.acaoGmail.tipo !== 'nenhuma' && (
                        <div
                          className="ml-9 rounded-[20px] p-3.5 border space-y-2.5"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[13px] font-semibold flex items-center gap-1.5">
                              <Mail size={14} style={{ color: 'var(--accent)' }} />
                              {msg.acaoGmail.tipo === 'enviar_email'
                                ? 'Enviar e-mail no Gmail'
                                : msg.acaoGmail.tipo === 'arquivar_email'
                                  ? 'Arquivar e-mail no Gmail'
                                  : 'Marcar como lido no Gmail'}
                            </p>
                          </div>
                          <div
                            className="rounded-[12px] px-3 py-2 text-[12.5px] space-y-0.5"
                            style={{ backgroundColor: 'var(--bg-card-soft)' }}
                          >
                            <p className="font-semibold truncate">
                              {msg.acaoGmail.tipo === 'enviar_email'
                                ? `${msg.acaoGmail.assunto || 'E-mail'} → ${msg.acaoGmail.para || ''}`
                                : msg.acaoGmail.motivo || 'Atualizar mensagem no Gmail'}
                            </p>
                            {msg.acaoGmail.corpo && (
                              <p
                                className="text-[11.5px] line-clamp-2"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                {msg.acaoGmail.corpo}
                              </p>
                            )}
                          </div>
                          {msg.acaoGmail.aplicado ? (
                            <div
                              className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                              style={{ color: 'var(--accent)' }}
                            >
                              <ShieldCheck size={15} />
                              Aplicado no Gmail
                            </div>
                          ) : msg.acaoGmail.recusado ? (
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="flex items-center gap-1.5 text-[12px] font-semibold"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                <XCircle size={14} />
                                Permissão recusada
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setPermissionError(null);
                                  setPendingPermission({
                                    kind: 'gmail',
                                    messageId: msg.id,
                                    gmailAction: msg.acaoGmail!,
                                  });
                                }}
                                className="text-[12px] font-semibold underline"
                                style={{ color: 'var(--accent)' }}
                              >
                                Revisar novamente
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setPermissionError(null);
                                setPendingPermission({
                                  kind: 'gmail',
                                  messageId: msg.id,
                                  gmailAction: msg.acaoGmail!,
                                });
                              }}
                              className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                              style={{
                                backgroundColor: 'var(--accent)',
                                color: 'var(--accent-fg)',
                              }}
                            >
                              <ShieldCheck size={14} />
                              Abrir permissão do Gmail
                            </button>
                          )}
                        </div>
                      )}

                      {/* Structured Action Card: WhatsApp */}
                      {msg.acaoWhatsApp && msg.acaoWhatsApp.tipo === 'enviar_mensagem' && (
                        <div
                          className="ml-9 rounded-[20px] p-3.5 border space-y-2.5"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[13px] font-semibold flex items-center gap-1.5">
                              <MessageCircle size={14} style={{ color: '#25D366' }} />
                              Enviar mensagem no WhatsApp
                            </p>
                          </div>
                          <div
                            className="rounded-[12px] px-3 py-2 text-[12.5px] space-y-0.5"
                            style={{ backgroundColor: 'var(--bg-card-soft)' }}
                          >
                            <p className="font-semibold truncate">
                              {msg.acaoWhatsApp.nomeContato || msg.acaoWhatsApp.para || 'Contato'}
                            </p>
                            {msg.acaoWhatsApp.mensagem && (
                              <p
                                className="text-[11.5px] line-clamp-2"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                {msg.acaoWhatsApp.mensagem}
                              </p>
                            )}
                          </div>
                          {msg.acaoWhatsApp.aplicado ? (
                            <div
                              className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                              style={{ color: 'var(--accent)' }}
                            >
                              <ShieldCheck size={15} />
                              Enviado pelo WhatsApp
                            </div>
                          ) : msg.acaoWhatsApp.recusado ? (
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="flex items-center gap-1.5 text-[12px] font-semibold"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                <XCircle size={14} />
                                Permissão recusada
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setPermissionError(null);
                                  setPendingPermission({
                                    kind: 'whatsapp',
                                    messageId: msg.id,
                                    whatsappAction: msg.acaoWhatsApp!,
                                  });
                                }}
                                className="text-[12px] font-semibold underline"
                                style={{ color: 'var(--accent)' }}
                              >
                                Revisar novamente
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setPermissionError(null);
                                setPendingPermission({
                                  kind: 'whatsapp',
                                  messageId: msg.id,
                                  whatsappAction: msg.acaoWhatsApp!,
                                });
                              }}
                              className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                              style={{
                                backgroundColor: 'var(--accent)',
                                color: 'var(--accent-fg)',
                              }}
                            >
                              <ShieldCheck size={14} />
                              Abrir permissão do WhatsApp
                            </button>
                          )}
                        </div>
                      )}

                      {/* Structured Action Card: Add Missions */}
                      {acao?.tipo === 'adicionar_missoes' &&
                        Array.isArray(acao.missoesParaAdicionar) &&
                        acao.missoesParaAdicionar.length > 0 && (
                          <div
                            className="ml-9 rounded-[20px] p-3.5 border space-y-3"
                            style={{
                              backgroundColor: 'var(--bg-card)',
                              borderColor: 'var(--border-strong)',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {acao.tituloCard || 'Blocos prontos para sua agenda'}
                              </p>
                              <span
                                className="text-[11.5px] font-semibold tabular-nums"
                                style={{ color: 'var(--accent)' }}
                              >
                                {acao.missoesParaAdicionar.length}{' '}
                                {acao.missoesParaAdicionar.length === 1 ? 'item' : 'itens'}
                              </span>
                            </div>

                            <div className="space-y-1.5">
                              {acao.missoesParaAdicionar.map((item, idx) => (
                                <div
                                  key={`${item.titulo}-${idx}`}
                                  className="rounded-[14px] px-3 py-2 text-[12.5px]"
                                  style={{ backgroundColor: 'var(--bg-card-soft)' }}
                                >
                                  <p className="font-semibold leading-snug">{item.titulo}</p>
                                  <p
                                    className="text-[11.5px] tabular-nums mt-0.5"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {item.atributo} · {item.data} às {item.horario} · {item.duracaoMin} min
                                  </p>
                                </div>
                              ))}
                            </div>

                            {acao.aplicado ? (
                              <div
                                className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                                style={{ color: 'var(--accent)' }}
                              >
                                <Check size={15} strokeWidth={2.5} />
                                Aplicado na sua rotina
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (acao.adicionarAoCalendario) {
                                      openPermissionPopup(msg.id, acao);
                                    } else {
                                      onApplyChatMissions(acao.missoesParaAdicionar!, {
                                        syncToGoogleCalendar: false,
                                      });
                                      markActionState(msg.id, { aplicado: true });
                                    }
                                  }}
                                  className="flex-1 min-h-[40px] px-3.5 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                                  style={{
                                    backgroundColor: 'var(--accent)',
                                    color: 'var(--accent-fg)',
                                  }}
                                >
                                  <CalendarPlus size={14} />
                                  {acao.adicionarAoCalendario
                                    ? 'Aplicar + Google Calendar'
                                    : 'Aplicar na rotina'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onExportSuggestedICS(acao.missoesParaAdicionar!)}
                                  aria-label="Baixar arquivo para calendário do celular"
                                  className="min-h-[40px] px-3 rounded-full border text-[12px] font-semibold flex items-center gap-1.5"
                                  style={{
                                    backgroundColor: 'var(--bg-card-soft)',
                                    borderColor: 'var(--border-subtle)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  <Download size={13} />
                                  .ics
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                      {/* Structured Action Card: Delete Missions (uses Claude-style permission modal!) */}
                      {acao?.tipo === 'excluir_missoes' &&
                        Array.isArray(acao.missoesParaExcluir) &&
                        acao.missoesParaExcluir.length > 0 && (
                          <div
                            className="ml-9 rounded-[20px] p-3.5 border space-y-3"
                            style={{
                              backgroundColor: 'var(--bg-card)',
                              borderColor: 'var(--pastel-rose-fg)',
                            }}
                          >
                            <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                              {acao.tituloCard || 'Confirmar exclusão de horários'}
                            </p>
                            <div className="space-y-1.5">
                              {acao.missoesParaExcluir.map((item) => (
                                <div
                                  key={item.missionId}
                                  className="rounded-[12px] px-3 py-2 text-[12.5px]"
                                  style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
                                >
                                  <p className="font-semibold">{item.titulo}</p>
                                  {item.motivo && <p className="text-[11.5px] opacity-90">{item.motivo}</p>}
                                </div>
                              ))}
                            </div>

                            {acao.aplicado ? (
                              <div
                                className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                <Check size={15} strokeWidth={2.5} />
                                Horários removidos
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openPermissionPopup(msg.id, acao)}
                                className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                                style={{
                                  backgroundColor: 'var(--pastel-rose-fg)',
                                  color: '#FFFFFF',
                                }}
                              >
                                <Trash2 size={14} />
                                Permitir exclusão ({acao.missoesParaExcluir.length})
                              </button>
                            )}
                          </div>
                        )}

                      {/* Structured Action Card: Recommend Free Windows */}
                      {acao?.tipo === 'recomendar_horarios' &&
                        Array.isArray(acao.janelasSugeridas) &&
                        acao.janelasSugeridas.length > 0 && (
                          <div
                            className="ml-9 rounded-[20px] p-3.5 border space-y-3"
                            style={{
                              backgroundColor: 'var(--bg-card)',
                              borderColor: 'var(--border-strong)',
                            }}
                          >
                            <p className="text-[13px] font-semibold">
                              {acao.tituloCard || 'Janelas livres recomendadas'}
                            </p>
                            <div className="grid grid-cols-2 gap-1.5 text-[12px] tabular-nums">
                              {acao.janelasSugeridas.map((w) => (
                                <div
                                  key={w.dayOfWeek}
                                  className="rounded-[12px] px-2.5 py-1.5 flex items-center justify-between"
                                  style={{ backgroundColor: 'var(--bg-card-soft)' }}
                                >
                                  <span className="font-semibold">
                                    {DAY_NAMES_SHORT[w.dayOfWeek] || 'Dia'}
                                  </span>
                                  <span style={{ color: 'var(--text-secondary)' }}>
                                    {w.enabled ? `${w.start}–${w.end}` : 'Folga'}
                                  </span>
                                </div>
                              ))}
                            </div>
                            {acao.aplicado ? (
                              <div
                                className="flex items-center gap-1.5 text-[12.5px] font-semibold"
                                style={{ color: 'var(--accent)' }}
                              >
                                <Check size={15} strokeWidth={2.5} />
                                Janelas atualizadas
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  onApplyFreeWindows(acao.janelasSugeridas!);
                                  markActionState(msg.id, { aplicado: true });
                                }}
                                className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                                style={{
                                  backgroundColor: 'var(--accent)',
                                  color: 'var(--accent-fg)',
                                }}
                              >
                                <Clock size={14} />
                                Aplicar novos horários livres
                              </button>
                            )}
                          </div>
                        )}

                      {/* Quick reply suggestions (only on latest assistant message) */}
                      {isLastAssistant &&
                        !loading &&
                        Array.isArray(msg.sugestoesRapidas) &&
                        msg.sugestoesRapidas.length > 0 && (
                          <div className="ml-9 flex flex-wrap gap-1.5 pt-1">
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

              return (
                <div className="pl-0.5 py-1 space-y-2.5 animate-fade-up">
                  <OrionTraceBar
                    label={
                      pendingPermission?.kind === 'app' && pendingPermission.stagedMessage
                        ? 'Aguardando sua permissão para continuar...'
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

            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* ChatGPT-inspired Auto-Expanding Multiline Composer */}
      <div
        className={`sticky z-20 pt-2 ${
          isKeyboardOpen
            ? 'bottom-0 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]'
            : 'bottom-[82px] pb-1.5'
        }`}
        style={{ backgroundColor: 'var(--bg-app)' }}
      >
        {showQuickMenu && (
          <div
            className="mb-2 rounded-[20px] p-2 border flex flex-wrap gap-1.5 shadow-md"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <button
              type="button"
              onClick={() =>
                void sendMessage(
                  'Quero começar um Grill-Me rápido sobre minha rotina atual.',
                  'grill_me',
                )
              }
              className="min-h-[36px] px-3 rounded-full text-[12px] font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
            >
              <Compass size={13} />
              Iniciar Grill-Me
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveMode('professor');
                setShowQuickMenu(false);
                inputRef.current?.focus();
              }}
              className="min-h-[36px] px-3 rounded-full text-[12px] font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
            >
              <BookOpen size={13} />
              Modo Professor
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveMode('agenda');
                setShowQuickMenu(false);
                inputRef.current?.focus();
              }}
              className="min-h-[36px] px-3 rounded-full text-[12px] font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' }}
            >
              <Sparkles size={13} />
              Google Calendar
            </button>
            <button
              type="button"
              onClick={() => {
                setShowQuickMenu(false);
                void sendMessage('Leia meus e-mails recentes do Gmail e resuma o que precisa de atenção.', 'geral');
              }}
              className="min-h-[36px] px-3 rounded-full text-[12px] font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
            >
              <Mail size={13} />
              Ler Gmail
            </button>
            <button
              type="button"
              onClick={() => {
                setShowQuickMenu(false);
                setWhatsappModalOpen(true);
              }}
              className="min-h-[36px] px-3 rounded-full text-[12px] font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}
            >
              <MessageCircle size={13} />
              {whatsappConnected ? 'WhatsApp ativo' : 'Conectar WhatsApp'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowQuickMenu(false);
                setSidebarOpen(true);
              }}
              className="min-h-[36px] px-3 rounded-full text-[12px] font-semibold flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--pastel-slate-bg)', color: 'var(--pastel-slate-fg)' }}
            >
              <Brain size={13} />
              Memória ({memories.length})
            </button>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className={`border shadow-sm grid grid-cols-[40px_1fr_40px] items-end transition-[border-radius] duration-150 ${
            isComposerExpanded
              ? 'rounded-[24px] px-3 pt-3 pb-2 gap-x-2 gap-y-2'
              : 'rounded-[28px] px-2 py-1.5 gap-x-1.5'
          }`}
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={() => {
              window.setTimeout(() => {
                scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
              }, 140);
            }}
            onKeyDown={(e) => {
              const isFinePointer =
                typeof window !== 'undefined' &&
                window.matchMedia?.('(pointer: fine)').matches;
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                isFinePointer
              ) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder={
              activeMode === 'grill_me'
                ? 'Responder ao Grill-Me do Orion...'
                : activeMode === 'professor'
                  ? 'Qual assunto quer estudar hoje?'
                  : activeMode === 'agenda'
                    ? 'Criar, mudar ou excluir evento no Calendar...'
                    : 'Perguntar ao Orion...'
            }
            aria-label="Mensagem para o Orion"
            className={`w-full min-w-0 bg-transparent text-[15px] leading-[1.45] outline-none resize-none ${
              isComposerExpanded
                ? 'col-span-3 row-start-1 px-1 py-0.5'
                : 'col-start-2 row-start-1 py-2'
            }`}
            style={{
              color: 'var(--text-primary)',
              maxHeight: '180px',
            }}
          />

          <button
            type="button"
            onClick={() => setShowQuickMenu((v) => !v)}
            aria-label="Atalhos do Orion"
            aria-expanded={showQuickMenu}
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
              isComposerExpanded ? 'col-start-1 row-start-2' : 'col-start-1 row-start-1'
            }`}
            style={{
              backgroundColor: showQuickMenu ? 'var(--bg-hero)' : 'transparent',
              color: showQuickMenu ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Plus size={20} strokeWidth={2} />
          </button>

          <button
            type="submit"
            disabled={!input.trim() || loading}
            aria-label="Enviar mensagem ao Orion"
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-all active:scale-95 disabled:opacity-40 ${
              isComposerExpanded ? 'col-start-3 row-start-2' : 'col-start-3 row-start-1'
            }`}
            style={{
              backgroundColor: input.trim() ? 'var(--accent)' : 'var(--bg-card-soft)',
              color: input.trim() ? 'var(--accent-fg)' : 'var(--text-muted)',
            }}
          >
            {loading ? <Loader2 size={17} className="animate-spin" /> : <ArrowUp size={18} strokeWidth={2.4} />}
          </button>
        </form>
      </div>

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
        onRevokeAlwaysAllow={onRevokeAlwaysAllowCalendar}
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
        onAllowOnce={() => void executeApprovedPermission(false)}
        onAlwaysAllow={() => void executeApprovedPermission(true)}
        onDecline={handleDeclinePermission}
      />

      {/* WhatsApp QR Code Connection Modal (Free Baileys Bridge) */}
      <WhatsAppConnectModal
        open={whatsappModalOpen}
        onClose={() => setWhatsappModalOpen(false)}
        onConnected={(status) => {
          setWhatsappConnected(true);
          if (Array.isArray(status.recentMessages)) {
            setWhatsappMessages(status.recentMessages);
          } else {
            void fetchWhatsAppMessages()
              .then((msgs) => setWhatsappMessages(msgs))
              .catch(() => {});
          }
        }}
        onDisconnected={() => {
          setWhatsappConnected(false);
          setWhatsappMessages([]);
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
