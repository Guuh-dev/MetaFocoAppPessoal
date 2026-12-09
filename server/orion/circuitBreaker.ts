import type { OrionLane } from './types';

interface ModelCircuitState {
  consecutiveFailures: number;
  openUntilMs: number;
  lastError?: string;
}

const FAILURE_THRESHOLD = 2;
const COOLDOWN_MS = 60_000; // 60 seconds

const circuitStates = new Map<string, ModelCircuitState>();

export class OrionCapacityError extends Error {
  public readonly statusCode = 503;
  public readonly lane: OrionLane;
  public readonly attemptedModels: string[];

  constructor(lane: OrionLane, attemptedModels: string[], detail?: string) {
    super(
      detail ||
        `Os modelos de planejamento (${attemptedModels.join(', ')}) estão temporariamente sobrecarregados (503). Tente novamente em instantes.`
    );
    this.name = 'OrionCapacityError';
    this.lane = lane;
    this.attemptedModels = attemptedModels;
  }
}

export function resetAllCircuits(): void {
  circuitStates.clear();
}

export function isFlashLiteModel(modelName: string): boolean {
  return /flash-lite/i.test(modelName);
}

export function isDiscontinuedGemini25Model(modelName: string): boolean {
  return /\bgemini-2\.5(?:-[a-z0-9.-]+)?\b/i.test(modelName);
}

export function isLaneDisallowingFlashLite(lane: OrionLane): boolean {
  return lane === 'plan_schedule' || lane === 'research_recommend';
}

export function isModelCircuitOpen(
  modelName: string,
  nowMs = Date.now()
): boolean {
  const state = circuitStates.get(modelName);
  if (!state) return false;
  if (state.openUntilMs > nowMs) {
    return true;
  }
  return false;
}

export function recordModelSuccess(modelName: string): void {
  circuitStates.set(modelName, {
    consecutiveFailures: 0,
    openUntilMs: 0,
  });
}

export function recordModelFailure(
  modelName: string,
  error: unknown,
  nowMs = Date.now()
): { circuitOpened: boolean; openUntilMs: number } {
  const prev = circuitStates.get(modelName) || {
    consecutiveFailures: 0,
    openUntilMs: 0,
  };
  const consecutiveFailures = prev.consecutiveFailures + 1;
  const shouldOpen = consecutiveFailures >= FAILURE_THRESHOLD;
  const openUntilMs = shouldOpen ? nowMs + COOLDOWN_MS : prev.openUntilMs;

  circuitStates.set(modelName, {
    consecutiveFailures,
    openUntilMs,
    lastError: error instanceof Error ? error.message : String(error),
  });

  return {
    circuitOpened: shouldOpen,
    openUntilMs,
  };
}

export function isTransientProviderError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : String(error || '');
  return /\b(503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|timeout|ECONNRESET|ETIMEDOUT)\b/i.test(
    msg
  );
}

/**
 * R8 Invariant: Returns ordered candidate models whose circuits are closed,
 * strictly filtering out discontinued `gemini-2.5-*` models on all lanes and
 * `flash-lite` for `plan_schedule` and `research_recommend` lanes.
 */
export function getCandidateModelsForLane(params: {
  lane: OrionLane;
  primaryModel: string;
  fallbackModels: string[];
  nowMs?: number;
}): string[] {
  const now = params.nowMs ?? Date.now();
  const disallowLite = isLaneDisallowingFlashLite(params.lane);

  const rawCandidates = [params.primaryModel, ...params.fallbackModels]
    .map((m) => m.trim())
    .filter(Boolean);

  const uniqueCandidates = Array.from(new Set(rawCandidates)).filter((model) => {
    if (isDiscontinuedGemini25Model(model)) {
      return false;
    }
    if (disallowLite && isFlashLiteModel(model)) {
      return false;
    }
    return true;
  });

  const available = uniqueCandidates.filter(
    (model) => !isModelCircuitOpen(model, now)
  );

  if (available.length === 0) {
    throw new OrionCapacityError(params.lane, uniqueCandidates);
  }

  return available;
}
