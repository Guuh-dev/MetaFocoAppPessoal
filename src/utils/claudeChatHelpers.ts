import type { ChatMessage, ChatThread } from '../types/meta';

/**
 * Resolves the editorial pt-BR time-of-day greeting used on the Claude mobile empty canvas.
 */
export function getClaudeEditorialGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Bom dia';
  if (hour >= 12 && hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

/**
 * Extracts a clean first name for the editorial greeting ("Boa noite, Gustavo").
 */
export function extractFirstName(fullName?: string | null, fallback = 'Gustavo'): string {
  const trimmed = (fullName || '').trim();
  if (!trimmed) return fallback;
  const firstToken = trimmed.split(/\s+/)[0]?.trim();
  return firstToken || fallback;
}

/**
 * Builds a complete pt-BR editorial greeting string.
 */
export function formatEditorialGreetingLine(
  fullName?: string | null,
  date: Date = new Date(),
  fallbackName = 'Gustavo',
): string {
  return `${getClaudeEditorialGreeting(date)}, ${extractFirstName(fullName, fallbackName)}`;
}

/**
 * Formats an ISO timestamp into compact pt-BR relative labels matching the Claude mobile search list
 * ("agora", "15 min", "3h", "2d", "9 de dez.").
 */
export function formatRelativeThreadDatePtBr(
  isoDate: string,
  referenceNow: Date = new Date(),
): string {
  const parsedMs = Date.parse(isoDate);
  if (Number.isNaN(parsedMs)) return '';

  const diffMs = Math.max(0, referenceNow.getTime() - parsedMs);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'agora';
  if (diffMin < 60) return `${diffMin} min`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 6) return `${diffDays}d`;

  const target = new Date(parsedMs);
  const months = [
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
  ];
  const day = target.getDate();
  const month = months[target.getMonth()] || '';
  return `${day} de ${month}`;
}

export interface ThreadFilterResult {
  pinned: ChatThread[];
  recent: ChatThread[];
}

/**
 * Splits persistent threads into pinned and recent buckets, preserving updatedAt descending order
 * and excluding any ephemeral anonymous threads.
 */
export function partitionPinnedAndRecentThreads(
  threads: ChatThread[],
  pinnedIds: readonly string[],
  allowedThreadIds?: readonly string[] | null,
): ThreadFilterResult {
  const pinnedSet = new Set(pinnedIds);
  const allowedSet =
    Array.isArray(allowedThreadIds) && allowedThreadIds.length > 0
      ? new Set(allowedThreadIds)
      : null;

  const eligible = threads
    .filter((t) => !isAnonymousThreadId(t.id))
    .filter((t) => (allowedSet ? allowedSet.has(t.id) : true))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const pinned: ChatThread[] = [];
  const recent: ChatThread[] = [];

  for (const thread of eligible) {
    if (pinnedSet.has(thread.id)) {
      pinned.push(thread);
    } else {
      recent.push(thread);
    }
  }

  return { pinned, recent };
}

/**
 * Toggles a thread ID in a pinned list immutably.
 */
export function togglePinnedThreadId(
  currentPinned: readonly string[],
  threadId: string,
): string[] {
  if (!threadId.trim()) return [...currentPinned];
  if (currentPinned.includes(threadId)) {
    return currentPinned.filter((id) => id !== threadId);
  }
  return [threadId, ...currentPinned];
}

export const ANONYMOUS_THREAD_PREFIX = 'anon-session-';

export function createAnonymousSessionId(nowMs: number = Date.now()): string {
  return `${ANONYMOUS_THREAD_PREFIX}${nowMs.toString(36)}`;
}

export function isAnonymousThreadId(threadId?: string | null): boolean {
  return typeof threadId === 'string' && threadId.startsWith(ANONYMOUS_THREAD_PREFIX);
}

/**
 * Appends a message to an anonymous ephemeral session without mutating persistent threads.
 */
export function appendAnonymousMessage(
  currentMessages: readonly ChatMessage[],
  nextMessage: ChatMessage,
  maxLength = 60,
): ChatMessage[] {
  return [...currentMessages, nextMessage].slice(-maxLength);
}

/**
 * Returns whether memory persistence should run for the current turn.
 * Anonymous sessions and disabled memory preference strictly block memory writes.
 */
export function shouldPersistMemoriesForTurn(options: {
  isAnonymousMode: boolean;
  memoryEnabled: boolean;
}): boolean {
  return !options.isAnonymousMode && options.memoryEnabled;
}

/**
 * Filters persistent threads by diacritic-insensitive query across title and message content,
 * guaranteeing anonymous sessions are never returned.
 */
export function searchPersistentThreads(
  threads: readonly ChatThread[],
  rawQuery: string,
): ChatThread[] {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();

  const query = normalize(rawQuery);
  const persistent = threads.filter((t) => !isAnonymousThreadId(t.id));
  if (!query) return persistent;

  return persistent.filter((thread) => {
    if (normalize(thread.title || '').includes(query)) return true;
    return (thread.messages || []).some((m) => normalize(m.content || '').includes(query));
  });
}
