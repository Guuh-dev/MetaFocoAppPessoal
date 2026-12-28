import type express from 'express';
import { createMcpAdminRouter } from './adminRouter';
import { McpApprovalQueue } from './approvalQueue';
import { AgentActionDeduplicator, type McpDedupPersistenceAdapter } from './dedup';
import { McpToolExecutor, type McpCalendarAdapterFactory } from './executors';
import { createMcpHttpRouter } from './httpHandler';
import { McpPolicyEngine } from './policyEngine';
import { McpStore, type McpStoreOptions } from './store';
import { McpTokenService } from './tokenService';

export interface McpSubsystemOptions extends McpStoreOptions {
  env?: NodeJS.ProcessEnv;
  approvalTtlMs?: number;
  dedupTtlMs?: number;
  dedupPersistence?: McpDedupPersistenceAdapter;
  calendarAdapterFactory?: McpCalendarAdapterFactory;
}

export interface McpSubsystem {
  store: McpStore;
  tokenService: McpTokenService;
  policyEngine: McpPolicyEngine;
  approvalQueue: McpApprovalQueue;
  executor: McpToolExecutor;
  deduplicator: AgentActionDeduplicator;
  mcpRouter: express.Router;
  adminRouter: express.Router;
  init: () => Promise<void>;
  dispose: () => Promise<void>;
}

export function createMcpSubsystem(options: McpSubsystemOptions = {}): McpSubsystem {
  const env = options.env ?? process.env;
  const store = new McpStore({
    dataDir: options.dataDir,
    filePath: options.filePath,
    inMemory: options.inMemory,
    databaseUrl: options.databaseUrl,
    pgPool: options.pgPool,
    pgBackend: options.pgBackend,
    env,
    nowFn: options.nowFn,
  });
  const tokenService = new McpTokenService(store, env);
  const policyEngine = new McpPolicyEngine(store);
  const approvalQueue = new McpApprovalQueue(store, {
    defaultTtlMs: options.approvalTtlMs,
  });
  const executor = new McpToolExecutor(
    store,
    approvalQueue,
    options.calendarAdapterFactory,
  );
  const deduplicator = new AgentActionDeduplicator({
    ttlMs: options.dedupTtlMs,
    nowFn: options.nowFn,
    persistence: options.dedupPersistence,
  });

  const mcpRouter = createMcpHttpRouter({
    store,
    tokenService,
    policyEngine,
    approvalQueue,
    executor,
    deduplicator,
    env,
  });

  const adminRouter = createMcpAdminRouter({
    store,
    tokenService,
    policyEngine,
    approvalQueue,
    executor,
    env,
  });

  // Periodic sweep of expired pending HITL approvals (unref so tests/process exit cleanly)
  const sweepInterval = setInterval(() => {
    try {
      approvalQueue.sweepExpired();
      void deduplicator.pruneDurable().catch(() => {});
    } catch {
      // Ignore background sweep errors
    }
  }, 60_000);
  if (typeof sweepInterval.unref === 'function') {
    sweepInterval.unref();
  }

  return {
    store,
    tokenService,
    policyEngine,
    approvalQueue,
    executor,
    deduplicator,
    mcpRouter,
    adminRouter,
    init: () => store.init(),
    dispose: async () => {
      clearInterval(sweepInterval);
      await store.close();
    },
  };
}
