/**
 * Canonical Orion v3 contracts for P6 (Intelligence), P7 (Model Router),
 * P8 (Agents & Tool Execution), and P9 (Research & Multimodality).
 */

import type { z } from 'zod';
import type { OrionMemoryCategory, OrionMemoryLayer } from '../types';

export type OrionAgentDomain =
  | 'planning'
  | 'research'
  | 'organization'
  | 'study'
  | 'software_dev'
  | 'finance'
  | 'projects'
  | 'automations';

export type OrionPrivacyLevel = 'public' | 'standard' | 'private';

export type OrionModelMode = 'auto' | 'fast' | 'balanced' | 'deep' | 'thinking';

export type OrionToolRiskLevel = 'read' | 'reversible' | 'external_irreversible';

export type OrionExecutionStatus =
  | 'pending'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'halted_kill_switch'
  | 'unavailable';

export interface OrionIntentClassification {
  domain: OrionAgentDomain;
  secondaryDomains: OrionAgentDomain[];
  confidence: number;
  recommendedMode: OrionModelMode;
  requiresResearch: boolean;
  requiresDeepResearch: boolean;
  requiresTools: boolean;
  privacyLevel: OrionPrivacyLevel;
  summary: string;
}

export interface OrionMemoryEntry {
  id: string;
  accountId: string;
  projectId?: string;
  content: string;
  category: OrionMemoryCategory;
  layer: OrionMemoryLayer;
  confidence: number;
  validity: 'valid' | 'expired' | 'contradicted' | 'retracted';
  privacyLevel?: OrionPrivacyLevel;
  embedding?: number[];
  provenance: {
    source: 'user' | 'system' | 'inference';
    triggeredBy?: string;
    triggeredAt: string;
  };
  temporal: {
    createdAt: string;
    lastAccessedAt: string;
    expiresAt?: string;
    accessCount: number;
    relevanceScore: number;
  };
  contradictionId?: string;
}

export interface OrionMemoryQuery {
  text: string;
  accountId: string;
  projectId?: string;
  queryEmbedding?: number[];
  allowPrivateEmbeddings?: boolean;
  billingTier?: 'free' | 'paid';
  maxResults?: number;
  minConfidence?: number;
  nowMs?: number;
}

export interface OrionMemoryHit {
  memory: OrionMemoryEntry;
  score: number;
  lexicalScore: number;
  vectorScore: number;
  temporalScore: number;
  reasons: string[];
}

export interface OrionContextPacket {
  accountId: string;
  projectId?: string;
  privacyLevel: OrionPrivacyLevel;
  intent: OrionIntentClassification;
  memories: OrionMemoryHit[];
  contradictions: Array<{ memoryA: string; memoryB: string; reason: string }>;
  blockedPrivateMemories: number;
  contextText: string;
  estimatedTokens: number;
}

export interface OrionToolContract<TInput = unknown, TOutput = unknown> {
  id: string;
  description: string;
  domain: OrionAgentDomain;
  riskLevel: OrionToolRiskLevel;
  requiredScopes: string[];
  requiresApproval: boolean;
  idempotent: boolean;
  timeoutMs: number;
  maxCallsPerExecution: number;
  inputSchema: z.ZodType<TInput>;
  outputSchema: z.ZodType<TOutput>;
  execute: (input: TInput, ctx: OrionToolExecutionContext) => Promise<TOutput>;
}

export interface OrionToolExecutionContext {
  executionId: string;
  accountId: string;
  projectId?: string;
  grantedScopes: ReadonlySet<string>;
  dryRun: boolean;
  signal?: AbortSignal;
  isKillSwitchActive?: () => boolean;
}

export interface OrionToolReceipt {
  receiptId: string;
  executionId: string;
  toolId: string;
  riskLevel: OrionToolRiskLevel;
  status: 'completed' | 'dry_run' | 'awaiting_approval' | 'denied' | 'failed' | 'cancelled' | 'deduplicated';
  idempotencyKey?: string;
  durationMs: number;
  summary: string;
  output?: unknown;
  error?: string;
  timestamp: string;
}

export interface OrionAgentStep {
  id: string;
  title: string;
  domain: OrionAgentDomain;
  dependsOn: string[];
  toolId?: string;
  toolInput?: unknown;
  requiresApproval: boolean;
  status: OrionExecutionStatus;
  summary?: string;
  receipt?: OrionToolReceipt;
  error?: string;
}

export interface OrionAgentPlan {
  executionId: string;
  accountId: string;
  projectId?: string;
  objective: string;
  primaryDomain: OrionAgentDomain;
  status: OrionExecutionStatus;
  steps: OrionAgentStep[];
  createdAt: string;
  updatedAt: string;
  maxSteps: number;
  maxDepth: number;
  tokensReserved: number;
  tokensUsed: number;
}

export interface OrionResearchSource {
  id: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  isOfficial: boolean;
  qualityScore: number;
  fetchedAt: string;
}

export interface OrionResearchReport {
  status: 'completed' | 'unavailable' | 'cancelled';
  mode: 'research' | 'deep_research';
  query: string;
  subQueries: string[];
  sources: OrionResearchSource[];
  contradictions: Array<{ claimA: string; claimB: string; sourceIds: [string, string] }>;
  synthesis: string;
  citations: Array<{ sourceId: string; title: string; url: string }>;
  unavailableReason?: string;
}

export interface OrionAttachmentValidation {
  ok: boolean;
  sanitizedName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'pdf' | 'text' | 'code' | 'audio' | 'unsupported';
  expiresAt: string;
  requiresExternalConsent: boolean;
  wrappedContent?: string;
  error?: string;
}
