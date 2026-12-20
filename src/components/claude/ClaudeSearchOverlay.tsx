import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, Pin, Plus, Search, X } from 'lucide-react';
import type { ChatThread } from '../../types/meta';

export interface ClaudeSearchOverlayProps {
  open: boolean;
  threads: ChatThread[];
  activeChatId?: string;
  pinnedChatIds?: string[];
  onClose: () => void;
  onSelectThread: (chatId: string) => void;
  onNewChat: () => void;
  placeholder?: string;
}

const PT_BR_SHORT_MONTHS = [
  'jan.',
  'fev.',
  'mar.',
  'abr.',
  'mai.',
  'jun.',
  'jul.',
  'ago.',
  'set.',
  'out.',
  'nov.',
  'dez.',
] as const;

const CMD_PALETTE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Formats thread timestamps in compact pt-BR ("agora", "15 min", "3h", "2d", "4d", "9 de dez.").
 */
export function formatClaudeRelativeDatePtBr(
  isoDate: string,
  referenceNow: Date = new Date(),
): string {
  if (!isoDate) return '';
  const parsed = new Date(isoDate);
  const timeMs = parsed.getTime();
  if (Number.isNaN(timeMs) || timeMs <= 0) return '';

  const diffMs = Math.max(0, referenceNow.getTime() - timeMs);
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'agora';
  if (diffMin < 60) return `${diffMin} min`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;

  const day = parsed.getDate();
  const monthLabel = PT_BR_SHORT_MONTHS[parsed.getMonth()] ?? '';
  if (diffDays > 340 && parsed.getFullYear() !== referenceNow.getFullYear()) {
    return `${day} de ${monthLabel} de ${parsed.getFullYear()}`;
  }
  return `${day} de ${monthLabel}`;
}

interface FilteredThreadEntry {
  thread: ChatThread;
  displayTitle: string;
  isPinned: boolean;
  relativeDate: string;
  matchedSnippet: string | null;
}

const ClaudeSearchOverlayInner: React.FC<ClaudeSearchOverlayProps> = ({
  open,
  threads,
  activeChatId,
  pinnedChatIds = [],
  onClose,
  onSelectThread,
  onNewChat,
  placeholder = 'Pesquisar conversas',
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const rafId = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (query.length > 0) {
          setQuery('');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, query]);

  const pinnedSet = useMemo(() => new Set(pinnedChatIds), [pinnedChatIds]);

  const filteredEntries = useMemo<FilteredThreadEntry[]>(() => {
    if (!open) return [];
    const normalizedQuery = normalizeSearchText(query);
    const now = new Date();

    const sorted = [...threads].sort((a, b) => {
      const aTime = new Date(a.updatedAt || a.createdAt).getTime() || 0;
      const bTime = new Date(b.updatedAt || b.createdAt).getTime() || 0;
      return bTime - aTime;
    });

    const results: FilteredThreadEntry[] = [];

    for (const thread of sorted) {
      const rawTitle = thread.title?.trim() || '';
      const displayTitle = rawTitle.length > 0 ? rawTitle : 'Sem título';
      const isPinned = pinnedSet.has(thread.id);
      const relativeDate = formatClaudeRelativeDatePtBr(
        thread.updatedAt || thread.createdAt,
        now,
      );

      if (!normalizedQuery) {
        results.push({
          thread,
          displayTitle,
          isPinned,
          relativeDate,
          matchedSnippet: null,
        });
        continue;
      }

      const titleMatches = normalizeSearchText(displayTitle).includes(normalizedQuery);
      let matchedMessageText: string | null = null;

      if (!titleMatches) {
        for (const msg of thread.messages) {
          if (msg.content && normalizeSearchText(msg.content).includes(normalizedQuery)) {
            matchedMessageText = msg.content.replace(/\s+/g, ' ').trim();
            break;
          }
        }
      }

      if (titleMatches || matchedMessageText !== null) {
        results.push({
          thread,
          displayTitle,
          isPinned,
          relativeDate,
          matchedSnippet: matchedMessageText,
        });
      }
    }

    return results;
  }, [open, pinnedSet, query, threads]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Pesquisar conversas"
          initial={
            prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.985 }
          }
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={
            prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.99 }
          }
          transition={{
            duration: prefersReducedMotion ? 0.08 : 0.28,
            ease: CMD_PALETTE_EASE,
          }}
          style={{
            willChange: 'transform, opacity',
            backgroundColor: 'var(--claude-card-inset, var(--bg-app, #141413))',
            color: 'var(--text-primary, #F2F0EA)',
          }}
          className="fixed inset-0 z-50 flex flex-col"
        >
          {/* Top Search Bar: [←] + Glass Search Capsule */}
          <div className="px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Voltar"
              style={{ color: 'var(--text-primary, #F2F0EA)' }}
              className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-[opacity,transform] duration-150 hover:opacity-80 active:scale-[0.97]"
            >
              <ArrowLeft size={22} strokeWidth={2} />
            </button>

            <div
              style={{
                backgroundColor: 'var(--glass-surface, var(--claude-composer-bg, #222220))',
                borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.1)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.14)), var(--glass-shadow, 0 6px 18px -8px rgba(0, 0, 0, 0.34))',
              }}
              className="flex-1 h-[46px] rounded-full border px-3.5 flex items-center gap-2.5 min-w-0 meta-glass-surface"
            >
              <Search
                size={18}
                strokeWidth={2}
                className="shrink-0"
                style={{ color: 'var(--text-muted, #8E8A82)' }}
              />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={placeholder}
                aria-label={placeholder}
                style={{
                  color: 'var(--text-primary, #F2F0EA)',
                  caretColor: 'var(--claude-coral, #D97757)',
                }}
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[15px] font-normal placeholder:text-[var(--text-muted,#8E8A82)]"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  aria-label="Limpar busca"
                  style={{
                    backgroundColor:
                      'color-mix(in srgb, var(--text-primary, #F2F0EA) 14%, transparent)',
                    color: 'var(--text-secondary, #B5B2AA)',
                  }}
                  className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-opacity hover:opacity-80"
                >
                  <X size={12} strokeWidth={2.4} />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Chronological Conversation List */}
          <div className="flex-1 overflow-y-auto overscroll-contain pb-24">
            {filteredEntries.length === 0 ? (
              <div className="px-6 py-16 flex flex-col items-center justify-center text-center">
                <Search
                  size={28}
                  strokeWidth={1.6}
                  style={{ color: 'var(--text-muted, #8E8A82)' }}
                  className="mb-3 opacity-70"
                />
                <p
                  className="text-[15px] font-medium"
                  style={{ color: 'var(--text-primary, #F2F0EA)' }}
                >
                  {query.trim().length > 0
                    ? 'Nenhuma conversa encontrada'
                    : 'Nenhuma conversa registrada ainda'}
                </p>
                <p
                  className="text-[13.5px] mt-1 max-w-[260px]"
                  style={{ color: 'var(--text-muted, #8E8A82)' }}
                >
                  {query.trim().length > 0
                    ? 'Tente buscar por outro título ou trecho de mensagem.'
                    : 'Toque no botão + para iniciar uma nova conversa.'}
                </p>
              </div>
            ) : (
              <ul role="list" className="w-full max-w-[760px] mx-auto">
                {filteredEntries.map((entry) => {
                  const isActive = entry.thread.id === activeChatId;
                  return (
                    <li
                      key={entry.thread.id}
                      style={{
                        borderColor: 'var(--claude-border, rgba(255, 255, 255, 0.07))',
                      }}
                      className="border-b"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(entry.thread.id);
                          onClose();
                        }}
                        style={{
                          backgroundColor: isActive
                            ? 'color-mix(in srgb, var(--text-primary, #F2F0EA) 4%, transparent)'
                            : undefined,
                        }}
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.07]"
                      >
                        <div className="min-w-0 flex-1">
                          <p
                            className="text-[15px] font-normal leading-snug truncate"
                            style={{ color: 'var(--text-primary, #F2F0EA)' }}
                          >
                            {entry.displayTitle}
                          </p>
                          {entry.matchedSnippet && (
                            <p
                              className="text-[12.5px] leading-snug truncate mt-0.5"
                              style={{ color: 'var(--text-muted, #8E8A82)' }}
                            >
                              {entry.matchedSnippet}
                            </p>
                          )}
                        </div>

                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          style={{ color: 'var(--text-muted, #8E8A82)' }}
                        >
                          {entry.isPinned && (
                            <Pin
                              size={13}
                              strokeWidth={1.9}
                              aria-label="Conversa fixada"
                              className="rotate-45 shrink-0"
                            />
                          )}
                          {entry.relativeDate && (
                            <span className="text-[13px] font-normal tabular-nums">
                              {entry.relativeDate}
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Floating Bottom-Right Circular #F2F0EA + FAB (52px, 00:13-00:15) */}
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose();
            }}
            aria-label="Nova conversa"
            style={{
              backgroundColor: 'var(--text-primary, #F2F0EA)',
              color: 'var(--claude-cta-fg, #141413)',
              boxShadow:
                'inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 8px 24px -4px rgba(0, 0, 0, 0.48)',
            }}
            className="fixed right-5 bottom-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))] w-[52px] h-[52px] rounded-full flex items-center justify-center transition-transform duration-150 hover:scale-[1.03] active:scale-[0.97]"
          >
            <Plus size={24} strokeWidth={2.2} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const ClaudeSearchOverlay = React.memo(ClaudeSearchOverlayInner);
ClaudeSearchOverlay.displayName = 'ClaudeSearchOverlay';
