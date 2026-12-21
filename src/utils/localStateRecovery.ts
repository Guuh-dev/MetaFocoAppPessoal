import type { AppState } from '../types/meta';
import { validateBackupState } from './metaEngine';
import { STORAGE_KEY, createNewUserInitialState } from './seedData';

const LEGACY_STORAGE_KEY = 'meta_personal_app_state_v1';

export type InitialStateResult =
  | { status: 'ready'; state: AppState }
  | { status: 'recovery'; raw: string | null; reason: 'invalid' | 'legacy' | 'unavailable' };

/** Detect normalization that would discard or change any existing JSON data. */
function preservesOriginal(original: unknown, normalized: unknown): boolean {
  if (Array.isArray(original)) {
    return Array.isArray(normalized) && original.length === normalized.length &&
      original.every((item, index) => preservesOriginal(item, normalized[index]));
  }
  if (original && typeof original === 'object') {
    if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) return false;
    const target = normalized as Record<string, unknown>;
    return Object.entries(original).every(([key, value]) =>
      Object.prototype.hasOwnProperty.call(target, key) && preservesOriginal(value, target[key]));
  }
  return original === normalized;
}

/** Never overwrite or delete an unreadable or lossy snapshot during startup. */
export function readInitialState(storage: Pick<Storage, 'getItem'>, now = new Date()): InitialStateResult {
  try {
    const saved = storage.getItem(STORAGE_KEY);
    if (saved !== null) {
      try {
        const original: unknown = JSON.parse(saved);
        const state = validateBackupState(original);
        if (state && preservesOriginal(original, state)) return { status: 'ready', state };
      } catch {
        // Preserve the exact original bytes for recovery.
      }
      return { status: 'recovery', raw: saved, reason: 'invalid' };
    }
    const legacy = storage.getItem(LEGACY_STORAGE_KEY);
    if (legacy !== null) return { status: 'recovery', raw: legacy, reason: 'legacy' };
    return { status: 'ready', state: createNewUserInitialState(now) };
  } catch {
    return { status: 'recovery', raw: null, reason: 'unavailable' };
  }
}
