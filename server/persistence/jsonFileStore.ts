/**
 * Atomic JSON file persistence helper for v3 domain engines (Finance, Study, Dev, Business).
 * Writes atomically via temp file + rename inside an isolated data directory so records
 * survive process restarts without touching production files or committing local state.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function resolveV3DataDir(customDir?: string): string {
  const dir = customDir || process.env.META_V3_DATA_DIR || path.join(os.tmpdir(), 'meta-v3-data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export class AtomicJsonStore<T> {
  private readonly filePath: string;
  private state: T;

  constructor(fileName: string, defaultState: () => T, dataDir?: string) {
    const dir = resolveV3DataDir(dataDir);
    this.filePath = path.join(dir, fileName);
    this.state = this.loadOrInit(defaultState);
  }

  private loadOrInit(defaultState: () => T): T {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        if (raw.trim()) {
          return JSON.parse(raw) as T;
        }
      }
    } catch {
      // Fall back to clean default state if file is corrupt/unreadable
    }
    return defaultState();
  }

  read(): T {
    return this.state;
  }

  update(mutator: (draft: T) => void): T {
    mutator(this.state);
    this.flush();
    return this.state;
  }

  flush(): void {
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }
}
