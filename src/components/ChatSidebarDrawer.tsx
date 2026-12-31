import { ORION_FAST_TRANSITION, ORION_SHEET_TRANSITION } from './MotionPrimitives';
import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BarChart3,
  CalendarDays,
  ChevronRight,
  FileText,
  Gamepad2,
  Home,
  Layers,
  Pin,
  PinOff,
  Plug,
  Settings,
  SquarePen,
  Trash2,
} from 'lucide-react';
import type { ChatMode, ChatThread, MemoryCategory, OrionMemory, TabId } from '../types/meta';



export const CLAUDE_PINNED_CHATS_STORAGE_KEY = 'meta_claude_pinned_chats_v1';

export interface ChatSidebarDrawerProps {
  open: boolean;
  userName: string;
  threads: ChatThread[];
  activeChatId: string;
  memories: OrionMemory[];
  cloudSynced: boolean;
  cloudUserEmail?: string | null;
  googleCalendarConnected: boolean;
  alwaysAllowCalendarWrites: boolean;
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
  onClose: () => void;
  onSelectThread: (chatId: string) => void;
  onNewChat: (mode?: ChatMode) => void;
  onDeleteThread: (chatId: string) => void;
  onAddMemory: (content: string, category: MemoryCategory) => void;
  onDeleteMemory: (memoryId: string) => void;
  onOpenCalendarConnect: () => void;
  onOpenProfile?: () => void;
  onNavigateTab?: (tab: TabId) => void;
  onOpenSpaces?: () => void;
  onRevokeAlwaysAllow: () => void;
  pendingMcpApprovals?: number;
  brandTitle?: string;
  pinnedChatIds?: string[];
  onTogglePinThread?: (chatId: string) => void;
  onOpenSearchAll?: () => void;
  onOpenConnectors?: () => void;
  onOpenSettings?: () => void;
}

function readStoredPinnedIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CLAUDE_PINNED_CHATS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  } catch {
    return [];
  }
}

/**
 * Exact 2x2 geometric Connectors icon (circle, plus, square, rounded tile).
 */
export const ClaudeConnectorsGlyph: React.FC<{ size?: number; className?: string }> = ({
  size = 19,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <circle cx="5.75" cy="5.75" r="2.6" stroke="currentColor" strokeWidth="1.6" />
    <path
      d="M14.25 3.2V8.3M11.7 5.75H16.8"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <rect
      x="3.2"
      y="11.7"
      width="5.1"
      height="5.1"
      rx="1.2"
      stroke="currentColor"
      strokeWidth="1.6"
    />
    <rect
      x="11.7"
      y="11.7"
      width="5.1"
      height="5.1"
      rx="1.6"
      stroke="currentColor"
      strokeWidth="1.6"
    />
  </svg>
);

/**
 * Centered 3-bar funnel filter icon matching `00:44` right of "Recentes".
 */
const ClaudeFilterBarsIcon: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <path
      d="M2.5 4.5H15.5M4.75 9H13.25M7.25 13.5H10.75"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

const ChatSidebarDrawerComponent: React.FC<ChatSidebarDrawerProps> = ({
  open,
  threads,
  activeChatId,
  isDarkMode,
  onClose,
  onSelectThread,
  onNewChat,
  onDeleteThread,
  onOpenCalendarConnect,
  onOpenProfile,
  onNavigateTab,
  onOpenSpaces,
  pendingMcpApprovals = 0,
  brandTitle = 'Orion',
  pinnedChatIds,
  onTogglePinThread,
  onOpenSearchAll,
  onOpenConnectors,
  onOpenSettings,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [internalPinnedIds, setInternalPinnedIds] = useState<string[]>(() => readStoredPinnedIds());
  const [filterMode, setFilterMode] = useState<'all' | 'nonEmpty'>('all');
  const [showAllInline, setShowAllInline] = useState(false);

  useEffect(() => {
    if (pinnedChatIds !== undefined) return;
    setInternalPinnedIds(readStoredPinnedIds());
  }, [open, pinnedChatIds]);

  const effectivePinnedIds = pinnedChatIds ?? internalPinnedIds;
  const pinnedSet = useMemo(() => new Set(effectivePinnedIds), [effectivePinnedIds]);

  const handleTogglePin = (chatId: string) => {
    if (onTogglePinThread) {
      onTogglePinThread(chatId);
      return;
    }
    setInternalPinnedIds((prev) => {
      const exists = prev.includes(chatId);
      const next = exists ? prev.filter((id) => id !== chatId) : [chatId, ...prev];
      try {
        window.localStorage.setItem(CLAUDE_PINNED_CHATS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const filteredSourceThreads = useMemo(() => {
    if (filterMode === 'nonEmpty') {
      const withMessages = threads.filter((t) => t.messages.length > 0);
      return withMessages.length > 0 ? withMessages : threads;
    }
    return threads;
  }, [threads, filterMode]);

  const pinnedThreads = useMemo(
    () => filteredSourceThreads.filter((t) => pinnedSet.has(t.id)),
    [filteredSourceThreads, pinnedSet],
  );

  const recentThreads = useMemo(
    () => filteredSourceThreads.filter((t) => !pinnedSet.has(t.id)),
    [filteredSourceThreads, pinnedSet],
  );

  const visibleRecentThreads = showAllInline ? recentThreads : recentThreads.slice(0, 10);

  const drawerBg = 'var(--claude-sheet-bg, var(--bg-app))';
  const drawerBorder = isDarkMode
    ? 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.09)))'
    : 'var(--glass-rim-side, var(--claude-border, rgba(28, 25, 23, 0.09)))';
  const glassSpecular = 'var(--glass-specular, rgba(255, 255, 255, 0.14))';
  const glassAccent = 'var(--glass-accent, #3B82F6)';
  const glassAccentSoft = 'var(--glass-accent-soft, rgba(59, 130, 246, 0.16))';
  const primaryText = isDarkMode ? 'var(--text-primary, #F2F0EA)' : 'var(--text-primary, #1C1917)';
  const itemText = isDarkMode ? '#DCD9D0' : '#2E2A27';
  const mutedText = isDarkMode ? 'var(--text-muted, #8E8A82)' : 'var(--text-secondary, #6B655E)';
  const activeRowBg = isDarkMode
    ? 'var(--glass-surface, #1E1E1C)'
    : 'var(--glass-surface, #ECE8E0)';
  const circleBtnBg = isDarkMode
    ? 'var(--glass-surface, #1E1E1C)'
    : 'var(--glass-surface, #ECE8E0)';
  const newChatBtnBg = isDarkMode ? '#F2F0EA' : '#1C1917';
  const newChatBtnFg = isDarkMode ? '#141413' : '#FAF8F5';

  const metaTabs: ReadonlyArray<{
    id: TabId | 'spaces';
    label: string;
    icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
    badge?: number;
  }> = [
    { id: 'home', label: 'Hoje', icon: Home },
    { id: 'spaces', label: 'Espaços V3', icon: Layers },
    { id: 'week', label: 'Semana', icon: CalendarDays },
    { id: 'insights', label: 'Insights', icon: BarChart3 },
    { id: 'rpg', label: 'Loja & RPG', icon: Gamepad2 },
    {
      id: 'mcp',
      label: 'Servidor MCP',
      icon: Plug,
      badge: pendingMcpApprovals > 0 ? pendingMcpApprovals : undefined,
    },
  ];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Menu lateral de conversas, conectores e navegação"
          className="fixed inset-0 z-50 flex justify-start"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-black/60"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={prefersReducedMotion ? { duration: 0 } : ORION_FAST_TRANSITION}
          />
          <motion.aside
            initial={prefersReducedMotion ? false : { x: '-100%' }}
            animate={{ x: 0 }}
            exit={prefersReducedMotion ? undefined : { x: '-100%' }}
            transition={prefersReducedMotion ? { duration: 0 } : ORION_SHEET_TRANSITION}
            className="relative w-[82vw] max-w-[330px] h-full flex flex-col border-r shadow-2xl overflow-hidden select-none"
            style={{
              backgroundColor: drawerBg,
              borderColor: drawerBorder,
              color: primaryText,
              boxShadow: `inset -1px 0 0 ${glassSpecular}`,
            }}
          >
            {/* Top-left Editorial Serif Brand Header (00:44 & 00:49) */}
            <div className="px-5 pt-[max(1.35rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between">
              <h2
                className="text-[26px] font-medium tracking-[-0.02em] leading-none"
                style={{ fontFamily: 'var(--font-editorial)', color: primaryText }}
              >
                {brandTitle}
              </h2>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto no-scrollbar px-3 pb-4">
              {/* Fixados Section (00:44) */}
              <section aria-label="Conversas fixadas" className="pt-1 pb-2">
                <div className="px-2.5 pb-1.5 flex items-center justify-between">
                  <span className="text-[13px] font-normal" style={{ color: mutedText }}>
                    Fixados
                  </span>
                </div>

                {pinnedThreads.length === 0 ? (
                  <p
                    className="px-2.5 py-1.5 text-[13px] leading-snug"
                    style={{ color: mutedText }}
                  >
                    Fixe conversas importantes para acesso rápido.
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {pinnedThreads.map((thread) => {
                      const isActive = thread.id === activeChatId;
                      return (
                        <div
                          key={thread.id}
                          className="group min-h-[40px] px-2.5 rounded-[11px] flex items-center gap-2 transition-colors"
                          style={{
                            backgroundColor: isActive ? activeRowBg : 'transparent',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectThread(thread.id);
                              onClose();
                            }}
                            className="flex-1 min-w-0 py-2 text-left flex items-center gap-2.5"
                          >
                            <FileText
                              size={16}
                              strokeWidth={1.7}
                              className="shrink-0"
                              style={{ color: mutedText }}
                            />
                            <span
                              className={`text-[14.5px] truncate ${
                                isActive ? 'font-medium' : 'font-normal'
                              }`}
                              style={{ color: isActive ? primaryText : itemText }}
                            >
                              {thread.title}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleTogglePin(thread.id)}
                            aria-label={`Desafixar conversa "${thread.title}"`}
                            title="Desafixar"
                            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 opacity-70 hover:opacity-100 transition-opacity"
                            style={{ color: mutedText }}
                          >
                            <PinOff size={13.5} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Recentes Section (00:44 & 00:49) */}
              <section aria-label="Conversas recentes" className="pt-3">
                <div className="px-2.5 pb-1.5 flex items-center justify-between">
                  <span className="text-[13px] font-normal" style={{ color: mutedText }}>
                    Recentes
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setFilterMode((prev) => (prev === 'all' ? 'nonEmpty' : 'all'))
                    }
                    aria-label={
                      filterMode === 'nonEmpty'
                        ? 'Mostrar todas as conversas recentes'
                        : 'Filtrar apenas conversas com mensagens'
                    }
                    aria-pressed={filterMode === 'nonEmpty'}
                    title={
                      filterMode === 'nonEmpty'
                        ? 'Filtro ativo: com mensagens'
                        : 'Filtrar conversas recentes'
                    }
                    className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors"
                    style={{
                      backgroundColor:
                        filterMode === 'nonEmpty' ? glassAccentSoft : 'transparent',
                      color: filterMode === 'nonEmpty' ? glassAccent : mutedText,
                    }}
                  >
                    <ClaudeFilterBarsIcon size={16} />
                  </button>
                </div>

                {visibleRecentThreads.length === 0 ? (
                  <p className="px-2.5 py-2.5 text-[13.5px]" style={{ color: mutedText }}>
                    Suas conversas recentes aparecerão aqui.
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {visibleRecentThreads.map((thread) => {
                      const isActive = thread.id === activeChatId;
                      return (
                        <div
                          key={thread.id}
                          className="group min-h-[40px] px-2.5 rounded-[11px] flex items-center gap-1 transition-colors"
                          style={{
                            backgroundColor: isActive ? activeRowBg : 'transparent',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectThread(thread.id);
                              onClose();
                            }}
                            className="flex-1 min-w-0 py-2 text-left flex items-center"
                          >
                            <span
                              className={`text-[14.5px] truncate ${
                                isActive ? 'font-medium' : 'font-normal'
                              }`}
                              style={{ color: isActive ? primaryText : itemText }}
                            >
                              {thread.title}
                            </span>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0 opacity-65 md:opacity-0 md:group-hover:opacity-90 focus-within:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => handleTogglePin(thread.id)}
                              aria-label={`Fixar conversa "${thread.title}"`}
                              title="Fixar conversa"
                              className="w-7 h-7 rounded-full flex items-center justify-center transition-opacity hover:opacity-100"
                              style={{ color: mutedText }}
                            >
                              <Pin size={13.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteThread(thread.id)}
                              aria-label={`Excluir conversa "${thread.title}"`}
                              title="Excluir conversa"
                              className="w-7 h-7 rounded-full flex items-center justify-center transition-opacity hover:opacity-100"
                              style={{ color: mutedText }}
                            >
                              <Trash2 size={13.5} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* "Ver tudo >" row (00:44 & 00:49) */}
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenSearchAll) {
                      onClose();
                      onOpenSearchAll();
                    } else {
                      setShowAllInline((v) => !v);
                    }
                  }}
                  className="mt-1 w-full min-h-[40px] px-2.5 rounded-[11px] flex items-center justify-between text-[13.5px] transition-colors active:opacity-75"
                  style={{ color: mutedText }}
                >
                  <span>{showAllInline && !onOpenSearchAll ? 'Mostrar menos' : 'Ver tudo'}</span>
                  <ChevronRight size={16} strokeWidth={1.8} />
                </button>
              </section>

              {/* Hairline Divider */}
              <div
                className="my-3 mx-2.5 h-px"
                style={{ backgroundColor: drawerBorder }}
                aria-hidden="true"
              />

              {/* "Mais" Section: Conectores + Abas do META */}
              <section aria-label="Mais opções e navegação META">
                <p className="px-2.5 pb-1.5 text-[13px] font-normal" style={{ color: mutedText }}>
                  Mais
                </p>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onOpenConnectors) {
                      onOpenConnectors();
                    } else {
                      onOpenCalendarConnect();
                    }
                  }}
                  className="w-full min-h-[42px] px-2.5 rounded-[11px] flex items-center gap-3 text-left text-[15px] font-normal transition-colors active:opacity-75"
                  style={{ color: primaryText }}
                >
                  <span style={{ color: itemText }}>
                    <ClaudeConnectorsGlyph size={19} />
                  </span>
                  <span>Conectores</span>
                </button>

                {onNavigateTab && (
                  <div className="pt-3">
                    <p
                      className="px-2.5 pb-1 text-[13px] font-normal"
                      style={{ color: mutedText }}
                    >
                      Abas do META
                    </p>
                    <nav aria-label="Abas do META" className="space-y-0.5">
                      {metaTabs.map(({ id, label, icon: Icon, badge }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            if (id === 'spaces') {
                              onOpenSpaces?.();
                            } else {
                              onNavigateTab?.(id);
                            }
                            onClose();
                          }}
                          className="w-full min-h-[40px] px-2.5 rounded-[11px] flex items-center justify-between gap-2 text-left text-[14.5px] font-normal transition-colors active:opacity-75"
                          style={{ color: itemText }}
                        >
                          <span className="flex items-center gap-3 min-w-0">
                            <span style={{ color: mutedText }}>
                              <Icon size={17} strokeWidth={1.75} />
                            </span>
                            <span className="truncate">{label}</span>
                          </span>
                          {badge !== undefined && (
                            <span
                              className="min-w-[22px] h-[20px] px-1.5 rounded-full text-[11.5px] font-semibold flex items-center justify-center tabular-nums"
                              style={{
                                backgroundColor: glassAccentSoft,
                                color: glassAccent,
                                border: `1px solid ${drawerBorder}`,
                                boxShadow: `inset 0 1px 0 ${glassSpecular}`,
                              }}
                            >
                              {badge}
                            </span>
                          )}
                        </button>
                      ))}
                    </nav>
                  </div>
                )}
              </section>
            </div>

            {/* Bottom Sticky Bar: Circular 40px Settings (left) & Circular 40px New Chat (right) (00:44 & 00:49) */}
            <div
              className="px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] border-t flex items-center justify-between"
              style={{ borderColor: drawerBorder }}
            >
              <button
                type="button"
                onClick={() => {
                  onClose();
                  if (onOpenSettings) {
                    onOpenSettings();
                  } else {
                    onOpenProfile?.();
                  }
                }}
                aria-label="Abrir configurações"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: circleBtnBg,
                  color: primaryText,
                  border: `1px solid ${drawerBorder}`,
                  boxShadow: `inset 0 1px 0 ${glassSpecular}`,
                }}
              >
                <Settings size={19} strokeWidth={1.8} />
              </button>

              <button
                type="button"
                onClick={() => {
                  onNewChat('geral');
                  onClose();
                }}
                aria-label="Nova conversa"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 shadow-sm transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: newChatBtnBg,
                  color: newChatBtnFg,
                  boxShadow: `inset 0 1px 0 rgba(255, 255, 255, 0.32), 0 4px 12px rgba(0, 0, 0, 0.18)`,
                }}
              >
                <SquarePen size={18} strokeWidth={2} />
              </button>
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const ChatSidebarDrawer = React.memo(ChatSidebarDrawerComponent);
ChatSidebarDrawer.displayName = 'ChatSidebarDrawer';
