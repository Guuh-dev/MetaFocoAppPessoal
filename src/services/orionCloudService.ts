import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { ChatMessage, ChatMode, ChatThread, OrionMemory } from '../types/meta';
import {
  normalizeMemoryCategory,
  sanitizeFirestoreId,
} from '../utils/orionMemoryHelpers';
import { db, handleFirestoreError, OperationType } from './firebaseClient';
import { createImmutableCloudMessage } from '../utils/immutableCloudMessage';
import { cloudContentOrThrow, CLOUD_MEMORY_CONTENT_LIMIT, CLOUD_MESSAGE_CONTENT_LIMIT } from '../utils/orionCloudContent';

const VALID_MODES = new Set<ChatMode>(['geral', 'grill_me', 'professor', 'agenda']);

function normalizeMode(raw: unknown): ChatMode {
  return typeof raw === 'string' && VALID_MODES.has(raw as ChatMode)
    ? (raw as ChatMode)
    : 'geral';
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.length > 0) return val;
  return new Date().toISOString();
}

export function subscribeOrionMemories(
  userId: string,
  onData: (memories: OrionMemory[]) => void,
  onError?: () => void,
): () => void {
  const safeUid = sanitizeFirestoreId(userId);
  const path = `users/${safeUid}/memories`;
  const q = query(collection(db, path), where('userId', '==', safeUid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: OrionMemory[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          content: String(data.content || ''),
          category: normalizeMemoryCategory(data.category),
          source: data.source === 'usuario' ? 'usuario' : 'orion',
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(items);
    },
    (error) => {
      try { handleFirestoreError(error, OperationType.LIST, path); }
      catch (reportedError) {
        if (onError) onError();
        else throw reportedError;
      }
    },
  );
}

export async function saveOrionMemoryToCloud(
  userId: string,
  memory: OrionMemory,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(userId);
  const safeMemId = sanitizeFirestoreId(memory.id, 'mem');
  const path = `users/${safeUid}/memories/${safeMemId}`;
  const content = cloudContentOrThrow(memory.content, CLOUD_MEMORY_CONTENT_LIMIT);
  if (content === null) return;

  try {
    await setDoc(doc(db, path), {
      userId: safeUid,
      content,
      category: normalizeMemoryCategory(memory.category),
      source: memory.source === 'usuario' ? 'usuario' : 'orion',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteOrionMemoryFromCloud(
  userId: string,
  memoryId: string,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(userId);
  const safeMemId = sanitizeFirestoreId(memoryId, 'mem');
  const path = `users/${safeUid}/memories/${safeMemId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface CloudChatThreadMeta {
  id: string;
  title: string;
  mode: ChatMode;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: string;
  updatedAt: string;
}

export function subscribeOrionChatThreads(
  userId: string,
  onData: (threads: CloudChatThreadMeta[]) => void,
  onError?: () => void,
): () => void {
  const safeUid = sanitizeFirestoreId(userId);
  const path = `users/${safeUid}/chats`;
  const q = query(collection(db, path), where('userId', '==', safeUid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: CloudChatThreadMeta[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title || 'Nova conversa').slice(0, 120),
          mode: normalizeMode(data.mode),
          messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
          lastMessagePreview: String(data.lastMessagePreview || '').slice(0, 200),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(items);
    },
    (error) => {
      try { handleFirestoreError(error, OperationType.LIST, path); }
      catch (reportedError) {
        if (onError) onError();
        else throw reportedError;
      }
    },
  );
}

export async function loadChatMessagesFromCloud(
  userId: string,
  chatId: string,
): Promise<ChatMessage[]> {
  const safeUid = sanitizeFirestoreId(userId);
  const safeChatId = sanitizeFirestoreId(chatId, 'chat');
  const path = `users/${safeUid}/chats/${safeChatId}/messages`;
  const q = query(
    collection(db, path),
    where('userId', '==', safeUid),
    where('chatId', '==', safeChatId),
  );

  try {
    const snap = await getDocs(q);
    const msgs: ChatMessage[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        role: data.role === 'assistant' ? 'assistant' : 'user',
        content: String(data.content || ''),
        mode: normalizeMode(data.mode),
        createdAt: toIsoString(data.createdAt),
      };
    });
    msgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return msgs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createChatThreadInCloud(
  userId: string,
  thread: ChatThread,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(userId);
  const safeChatId = sanitizeFirestoreId(thread.id, 'chat');
  const path = `users/${safeUid}/chats/${safeChatId}`;
  const lastMsg = thread.messages[thread.messages.length - 1];

  try {
    await setDoc(doc(db, path), {
      userId: safeUid,
      title: (thread.title || 'Nova conversa').trim().slice(0, 120) || 'Nova conversa',
      mode: normalizeMode(thread.mode),
      messageCount: Math.min(500, Math.max(0, thread.messages.length)),
      lastMessagePreview: (lastMsg?.content || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateChatThreadMetaInCloud(
  userId: string,
  thread: ChatThread,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(userId);
  const safeChatId = sanitizeFirestoreId(thread.id, 'chat');
  const path = `users/${safeUid}/chats/${safeChatId}`;
  const lastMsg = thread.messages[thread.messages.length - 1];

  try {
    await updateDoc(doc(db, path), {
      title: (thread.title || 'Nova conversa').trim().slice(0, 120) || 'Nova conversa',
      mode: normalizeMode(thread.mode),
      messageCount: Math.min(500, Math.max(0, thread.messages.length)),
      lastMessagePreview: (lastMsg?.content || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // If the thread document doesn't exist in Firestore yet (created offline), create it cleanly
    await createChatThreadInCloud(userId, thread);
  }
}

export async function appendChatMessageToCloud(
  userId: string,
  chatId: string,
  message: ChatMessage,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(userId);
  const safeChatId = sanitizeFirestoreId(chatId, 'chat');
  const safeMsgId = sanitizeFirestoreId(message.id, 'msg');
  const path = `users/${safeUid}/chats/${safeChatId}/messages/${safeMsgId}`;
  const content = cloudContentOrThrow(message.content, CLOUD_MESSAGE_CONTENT_LIMIT);
  if (content === null) return;

  const ref = doc(db, path);
  const fields = {
    userId: safeUid,
    chatId: safeChatId,
    role: message.role === 'assistant' ? 'assistant' : 'user',
    content,
    mode: normalizeMode(message.mode),
  };
  try {
    await createImmutableCloudMessage(
      fields,
      () => setDoc(ref, { ...fields, createdAt: serverTimestamp() }),
      async () => (await getDocFromServer(ref)).data(),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteChatThreadFromCloud(
  userId: string,
  chatId: string,
): Promise<void> {
  const safeUid = sanitizeFirestoreId(userId);
  const safeChatId = sanitizeFirestoreId(chatId, 'chat');
  const messagesPath = `users/${safeUid}/chats/${safeChatId}/messages`;
  const threadPath = `users/${safeUid}/chats/${safeChatId}`;

  try {
    const q = query(
      collection(db, messagesPath),
      where('userId', '==', safeUid),
      where('chatId', '==', safeChatId),
    );
    const snap = await getDocs(q);
    const results = await Promise.allSettled(snap.docs.map((d) => deleteDoc(d.ref)));
    if (results.some((result) => result.status === 'rejected')) {
      throw new Error('Failed to delete one or more cloud messages');
    }
    await deleteDoc(doc(db, threadPath));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, threadPath);
  }
}
