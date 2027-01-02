import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { WHATSAPP_MAX_OUTBOUND_PER_HOUR } from './whatsappSafety';

export const WHATSAPP_OUTBOUND_RATE_LIMIT_FILENAME = 'whatsapp-outbound-rate-limit.json';
export const WHATSAPP_OUTBOUND_WINDOW_MS = 60 * 60 * 1000;
// Tolerate small clock skew, but never let far-future timestamps extend the window forever.
const WHATSAPP_OUTBOUND_MAX_CLOCK_SKEW_MS = 60 * 1000;

export interface WhatsAppOutboundRateLimiterOptions {
  filePath: string;
  nowFn?: () => number;
  maxPerHour?: number;
}

interface PersistedRateLimitState {
  version: 1;
  updatedAtMs: number;
  timestamps: number[];
}

export function resolveWhatsAppOutboundRateLimitFilePath(authDir: string): string {
  return path.join(path.resolve(authDir), WHATSAPP_OUTBOUND_RATE_LIMIT_FILENAME);
}

/**
 * R4-SEC-12: durable sliding-window rate limiter for WhatsApp outbound sends.
 *
 * Timestamps are persisted atomically (0600) inside WA_AUTH_DIR so restarts do not
 * reset the hourly cap. If the filesystem is not writable, the limiter keeps
 * enforcing the window from memory instead of failing open.
 */
export class WhatsAppOutboundRateLimiter {
  private readonly filePath: string;
  private readonly nowFn: () => number;
  private readonly maxPerHour: number;
  private timestamps: number[] = [];
  private persistenceDegraded = false;

  constructor(options: WhatsAppOutboundRateLimiterOptions) {
    this.filePath = options.filePath;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.maxPerHour = Math.max(1, Math.floor(options.maxPerHour ?? WHATSAPP_MAX_OUTBOUND_PER_HOUR));
    this.load();
  }

  private normalize(nowMs: number): number[] {
    const cutoff = nowMs - WHATSAPP_OUTBOUND_WINDOW_MS;
    const maxAllowed = nowMs + WHATSAPP_OUTBOUND_MAX_CLOCK_SKEW_MS;
    const active: number[] = [];
    for (const raw of this.timestamps) {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      if (raw < cutoff || raw > maxAllowed) continue;
      active.push(raw);
    }
    active.sort((a, b) => a - b);
    // Keeping only the newest `maxPerHour` events preserves the exact sliding-window
    // decision (count >= maxPerHour blocks until enough of those events expire) while
    // bounding both memory and persisted file size.
    this.timestamps = active.slice(-this.maxPerHour);
    return this.timestamps;
  }

  private load(): void {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as PersistedRateLimitState).timestamps)
          ? (parsed as PersistedRateLimitState).timestamps
          : [];
      this.timestamps = list;
    } catch {
      // ENOENT (first run) or unreadable/corrupt state: fall back to empty in-memory window.
      this.timestamps = [];
    }
    this.normalize(this.nowFn());
  }

  private persist(): void {
    const directory = path.dirname(this.filePath);
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const payload: PersistedRateLimitState = {
        version: 1,
        updatedAtMs: this.nowFn(),
        timestamps: this.timestamps,
      };
      fs.writeFileSync(tmpPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
      try {
        fs.chmodSync(tmpPath, 0o600);
      } catch {
        // Best effort on filesystems without POSIX modes.
      }
      fs.renameSync(tmpPath, this.filePath);
      try {
        fs.chmodSync(this.filePath, 0o600);
      } catch {
        // Best effort on filesystems without POSIX modes.
      }
      this.persistenceDegraded = false;
    } catch {
      // R4-SEC-12 fallback: keep the in-memory window authoritative and never throw.
      this.persistenceDegraded = true;
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore cleanup failures.
      }
    }
  }

  countRecent(nowMs: number = this.nowFn()): number {
    return this.normalize(nowMs).length;
  }

  record(nowMs: number = this.nowFn()): void {
    this.normalize(nowMs);
    this.timestamps.push(nowMs);
    this.timestamps.sort((a, b) => a - b);
    if (this.timestamps.length > this.maxPerHour) {
      this.timestamps = this.timestamps.slice(-this.maxPerHour);
    }
    this.persist();
  }

  isPersistenceDegraded(): boolean {
    return this.persistenceDegraded;
  }
}
