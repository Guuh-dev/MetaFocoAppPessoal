/**
 * Cost telemetry: per-provider cost collection and reporting for META 3.0.
 * Tracks token usage and costs per AI model provider (Google GenAI, OpenAI, etc.).
 * All values are local-only; no external billing or secrets are used.
 * META_APP_VERSION remains 2.0.0.
 */

export type CostProvider = 'google' | 'openai' | 'anthropic' | 'other';

export interface CostRecord {
  provider: CostProvider;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUSD: number;
  timestamp: string;
  sessionId: string;
  projectId: string;
}

export interface CostTelemetryConfig {
  /** Default cost per 1K prompt tokens (USD) per provider */
  promptCostPer1K: Record<CostProvider, number>;
  /** Default cost per 1K completion tokens (USD) per provider */
  completionCostPer1K: Record<CostProvider, number>;
  /** Maximum records to retain in local telemetry (circular buffer size) */
  maxRecords: number;
}

/**
 * Default cost configuration: realistic placeholder values only.
 * No real pricing data or secrets are embedded.
 */
export const DEFAULT_COST_CONFIG: CostTelemetryConfig = {
  promptCostPer1K: {
    google: 0.0001,
    openai: 0.001,
    anthropic: 0.001,
    other: 0.001,
  },
  completionCostPer1K: {
    google: 0.0002,
    openai: 0.002,
    anthropic: 0.002,
    other: 0.002,
  },
  maxRecords: 1000,
};

/** In-memory circular buffer for cost telemetry records (local only). */
let costRecords: CostRecord[] = [];
let config: CostTelemetryConfig = { ...DEFAULT_COST_CONFIG };

/** Set the telemetry configuration (can be overridden for testing). */
export function setCostTelemetryConfig(newConfig: Partial<CostTelemetryConfig>): void {
  config = { ...DEFAULT_COST_CONFIG, ...newConfig };
}

/** Get all stored cost records (read-only snapshot). */
export function getCostRecords(): ReadonlyArray<CostRecord> {
  return [...costRecords];
}

/** Add a new cost record (appends; oldest is dropped if over maxRecords). */
export function addCostRecord(
  record: Omit<CostRecord, 'timestamp' | 'sessionId' | 'projectId'> & {
    sessionId?: string;
    projectId?: string;
  },
): CostRecord {
  const now = new Date().toISOString();
  const fullRecord: CostRecord = {
    ...record,
    timestamp: now,
    sessionId: record.sessionId || `session_${Date.now()}`,
    projectId: record.projectId || `project_${Math.random().toString(36).slice(2, 9)}`,
  };

  costRecords.push(fullRecord);
  if (costRecords.length > config.maxRecords) {
    costRecords.shift(); // drop oldest
  }

  return fullRecord;
}

/** Compute total cost across all records, grouped by provider. */
export function computeTotalCostByProvider(): Record<CostProvider, number> {
  const totals: Record<CostProvider, number> = { google: 0, openai: 0, anthropic: 0, other: 0 };
  for (const r of costRecords) {
    totals[r.provider] += r.costUSD;
  }
  return totals;
}

/** Compute total cost across all records. */
export function computeTotalCost(): number {
  let total = 0;
  for (const r of costRecords) {
    total += r.costUSD;
  }
  return total;
}

/** Get the number of stored records. */
export function getRecordCount(): number {
  return costRecords.length;
}

/** Clear all stored cost records (useful for testing). */
export function clearCostRecords(): void {
  costRecords = [];
}