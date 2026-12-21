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
  let activeGeneration = 0;
  let chain: Promise<void> = Promise.resolve();
  return {
    setActiveUser(uid: string | null) {
      if (uid !== activeUser) activeGeneration++;
      activeUser = uid;
    },
    enqueue(uid: string, threadId: string, messages: ChatMessage[] = []) {
      const revision = ++nextRevision;
      pending.push({ uid, threadId, messages: [...messages], revision });
      return revision;
    },
    markCommitted(thread: ChatThread, revision: number): ChatThread {
      return { ...thread, [syncRevision]: revision } as MarkedThread;
    },
    drain(threads: ChatThread[]) {
      const owner = activeUser;
      const generation = activeGeneration;
      const stillActive = () => owner !== null && activeUser === owner && activeGeneration === generation;
      chain = chain.then(async () => {
        while (stillActive()) {
          // A different account's pending work must remain queued without blocking this owner.
          const index = pending.findIndex((item) => item.uid === owner);
          if (index < 0) return;
          const item = pending[index];
          const thread = threads.find((candidate) => candidate.id === item.threadId) as MarkedThread | undefined;
          if (!thread || (thread[syncRevision] ?? 0) < item.revision) return;
          try {
            await deps.updateMeta(item.uid, thread);
            for (const message of item.messages) {
              if (!stillActive()) return;
              await deps.appendMessage(item.uid, thread.id, message);
            }
          } catch {
            deps.onFailure();
            return;
          }
          pending.splice(index, 1);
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
