import { doc, runTransaction, serverTimestamp, type Firestore } from 'firebase/firestore';

export interface ChatThreadMetadata {
  title: string;
  mode: string;
  messageCount: number;
  lastMessagePreview: string;
}

export interface SaveChatThreadMetadataOptions {
  /** Explicit callers may reduce the counter when messages were intentionally removed. */
  allowMessageCountDecrease?: boolean;
}

function chatRef(database: Firestore, ownerId: string, chatId: string) {
  return doc(database, `users/${ownerId}/chats/${chatId}`);
}

function deletionRef(database: Firestore, ownerId: string, chatId: string) {
  return doc(database, `users/${ownerId}/chatDeletions/${chatId}`);
}

/**
 * Atomically creates or updates chat metadata while suppressing stale writes.
 *
 * - A deletion tombstone prevents an old queued operation from recreating a chat.
 * - A monotonically increasing messageCount prevents an older snapshot from
 *   rolling back newer metadata. Explicit callers may opt out of that guard.
 */
export async function saveChatThreadMetadata(
  database: Firestore,
  ownerId: string,
  chatId: string,
  metadata: ChatThreadMetadata,
  options: SaveChatThreadMetadataOptions = {},
): Promise<void> {
  const ref = chatRef(database, ownerId, chatId);
  const deleted = deletionRef(database, ownerId, chatId);
  await runTransaction(database, async (transaction) => {
    const [snapshot, tombstone] = await Promise.all([
      transaction.get(ref),
      transaction.get(deleted),
    ]);

    if (!snapshot.exists()) {
      // The chat was deliberately deleted; a stale queued write must not revive it.
      if (tombstone.exists()) return;
      transaction.set(ref, {
        userId: ownerId,
        ...metadata,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const existing = snapshot.data();
    const existingCount = typeof existing.messageCount === 'number' ? existing.messageCount : 0;
    if (
      !options.allowMessageCountDecrease &&
      metadata.messageCount < existingCount
    ) {
      return;
    }

    transaction.update(ref, { ...metadata, updatedAt: serverTimestamp() });
  });
}

/** Deletes the thread and records a tombstone in the same transaction. */
export async function deleteChatThreadMetadata(
  database: Firestore,
  ownerId: string,
  chatId: string,
): Promise<void> {
  const ref = chatRef(database, ownerId, chatId);
  const deleted = deletionRef(database, ownerId, chatId);
  await runTransaction(database, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists()) transaction.delete(ref);
    transaction.set(deleted, {
      userId: ownerId,
      chatId,
      deletedAt: serverTimestamp(),
    });
  });
}
