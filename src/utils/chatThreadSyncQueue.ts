import type { ChatMessage, ChatThread } from '../types/meta';

const syncRevision = Symbol('chatSyncRevision');
type MarkedThread = ChatThread & { [syncRevision]?: number };

interface PendingThreadSync {
  revision: number;
  uid: string;
  threadId: string;
  messages: ChatMessage[];
}

/** Queue side effects outside React state updaters; drain only after a commit. */
export function createChatThreadSyncQueue(deps: {
  updateMeta: (uid: string, thread: ChatThread) => Promise<unknown>;
  appendMessage: (uid: string, threadId: string, message: ChatMessage) => Promise<unknown>;
  onFailure: () => void;
}) {
  let pending: PendingThreadSync[] = [];
  let nextRevision = 0;
  let activeUser: string | null = null;
  let chain: Promise<void> = Promise.resolve();
  return {
    setActiveUser(uid: string | null) { activeUser = uid; },
    enqueue(uid: string, threadId: string, messages: ChatMessage[] = []) {
      const revision = ++nextRevision;
      pending.push({ uid, threadId, messages: [...messages], revision });
      return revision;
    },
    markCommitted(thread: ChatThread, revision: number): ChatThread {
      return { ...thread, [syncRevision]: revision } as MarkedThread;
    },
    drain(threads: ChatThread[]) {
      chain = chain.then(async () => {
        while (pending.length > 0) {
          const item = pending[0];
          if (!activeUser || item.uid !== activeUser) return;
          const thread = threads.find((candidate) => candidate.id === item.threadId) as MarkedThread | undefined;
          if (!thread || (thread[syncRevision] ?? 0) < item.revision) return;
          try {
            await deps.updateMeta(item.uid, thread);
            for (const message of item.messages) {
              if (activeUser !== item.uid) return;
              await deps.appendMessage(item.uid, thread.id, message);
            }
          } catch {
            deps.onFailure();
            return;
          }
          pending.shift();
        }
      });
      return chain;
    },
  };
}

/** A delayed cloud read must not replace messages typed while it was in flight. */
export function mergeLoadedChatMessages(threads: ChatThread[], chatId: string, messages: ChatMessage[]): ChatThread[] {
  return threads.map((thread) => thread.id === chatId && thread.messages.length === 0
    ? { ...thread, messages }
    : thread);
}
