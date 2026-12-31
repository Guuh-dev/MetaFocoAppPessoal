import type { DomainStateAccessor } from '../persistence/v3UnifiedApiBridge.ts';
import type { DevStoreState } from '../dev/devEngine.ts';
import type { BusinessStoreState } from '../business/businessEngine.ts';
import type { IntegrationHttpClient } from './httpClient.ts';
import type { IntegrationStore } from './engineStore.ts';
import type { IntegrationProvider } from './engineTypes.ts';

export interface IntegrationRuntime {
  env: NodeJS.ProcessEnv;
  store: IntegrationStore;
  fetchImpl: typeof fetch;
  nowFn: () => number;
  http: IntegrationHttpClient;
  devAccessor: DomainStateAccessor<DevStoreState>;
  businessAccessor: DomainStateAccessor<BusinessStoreState>;
  getGoogleAccessToken: (
    accountId: string,
    provider: IntegrationProvider,
    requiredScopes?: string[],
  ) => Promise<{ token: string; connection: import('./engineTypes.ts').IntegrationConnection }>;
  audit: (
    accountId: string,
    provider: IntegrationProvider,
    action: string,
    status: string,
    detail: string,
  ) => Promise<void>;
}

export function createDefaultDevState(): DevStoreState {
  return { projects: [], tasks: [], aiSessions: [] };
}

export function createDefaultBusinessState(): BusinessStoreState {
  return { leads: [], offers: [], subscriptions: [], syncedFinanceKeys: [] };
}

export function makeId(prefix: string, nowMs: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${nowMs.toString(36)}_${rand}`;
}
