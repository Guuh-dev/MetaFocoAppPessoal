import type { ExecutionLedger } from '../executionLedger';
import type { OrionMemorySnapshot } from '../types';
import { saveUserMemorySchema } from './schemas';

export const MAX_SAVED_MEMORIES_PER_TURN = 3;

export interface MemoryToolContext {
  existingMemories: OrionMemorySnapshot[];
  savedMemories: OrionMemorySnapshot[];
  ledger: ExecutionLedger;
}

function normalizeMemoryKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function executeSaveUserMemory(
  rawArgs: Record<string, unknown>,
  ctx: MemoryToolContext,
): Record<string, unknown> {
  const parsed = saveUserMemorySchema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: 'INVALID_MEMORY_ARGS',
      error: parsed.error.message,
      hint: 'Informe "content" (5–300 caracteres) e opcionalmente "category" (rotina|objetivo|preferencia|estudo|restricao).',
    };
  }

  if (ctx.savedMemories.length >= MAX_SAVED_MEMORIES_PER_TURN) {
    return {
      ok: false,
      errorCode: 'MEMORY_TURN_LIMIT_REACHED',
      error: `Limite de ${MAX_SAVED_MEMORIES_PER_TURN} memórias por turno atingido.`,
      hint: 'Consolide preferências relacionadas em uma única memória concisa.',
    };
  }

  const content = parsed.data.content.replace(/\s+/g, ' ').trim();
  const key = normalizeMemoryKey(content);

  const alreadyExists = [...ctx.existingMemories, ...ctx.savedMemories].some(
    (m) => normalizeMemoryKey(m.content) === key,
  );

  if (alreadyExists) {
    ctx.ledger.recordToolCall({
      toolName: 'save_user_memory',
      args: rawArgs,
      status: 'noop',
      requestedCount: 1,
      matchedCount: 0,
      appliedCount: 0,
      failedCount: 0,
      resolvedIds: [],
      failedIds: [],
      humanSummary: `Memória já registrada anteriormente: "${content}"`,
      warnings: [],
    });
    return {
      ok: true,
      saved: false,
      duplicate: true,
      content,
      category: parsed.data.category,
    };
  }

  const memory: OrionMemorySnapshot = {
    content,
    category: parsed.data.category,
    ...(parsed.data.layer ? { layer: parsed.data.layer } : {}),
  };
  ctx.savedMemories.push(memory);

  // Record with status 'read' so saving a durable memory never distorts
  // mission/calendar ExecutionReceipt overallStatus on advisory turns.
  ctx.ledger.recordToolCall({
    toolName: 'save_user_memory',
    args: rawArgs,
    status: 'read',
    requestedCount: 1,
    matchedCount: 1,
    appliedCount: 1,
    failedCount: 0,
    resolvedIds: [],
    failedIds: [],
    humanSummary: `Memória salva (${memory.category}): "${memory.content}"`,
    warnings: [],
  });

  return {
    ok: true,
    saved: true,
    memory,
  };
}
