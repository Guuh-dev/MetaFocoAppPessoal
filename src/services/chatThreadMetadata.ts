import { doc, runTransaction, serverTimestamp, type Firestore } from 'firebase/firestore';

export interface ChatThreadMetadata {
  title: string;
  mode: string;
  messageCount: number;
  lastMessagePreview: string;
}

/** Create only when absent and preserve immutable fields when updating. */
export async function saveChatThreadMetadata(
  database: Firestore,
  ownerId: string,
  chatId: string,
  metadata: ChatThreadMetadata,
): Promise<void> {
  const ref = doc(database, `users/${ownerId}/chats/${chatId}`);
  await runTransaction(database, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists()) {
      transaction.update(ref, { ...metadata, updatedAt: serverTimestamp() });
    } else {
      transaction.set(ref, { userId: ownerId, ...metadata, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
  });
}
