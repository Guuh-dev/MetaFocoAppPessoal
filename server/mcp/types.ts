import type {
  ExecutionReceipt,
  OrionAppOperation,
  OrionCalendarEventSnapshot,
  OrionCalendarMutation,
} from '../orion/types';

export type McpDomainId =
  | 'routine_read'
  | 'routine_write'
  | 'habits_write'
  | 'rpg_write'
  | 'calendar_read'
  | 'calendar_write'
  | 'memory_read'
  | 'memory_write'
  | 'system_undo';

export type McpScope =
  | 'routine:read'
  | 'routine:write'
  | 'habits:write'
  | 'rpg:write'
  | 'calendar:read'
  | 'calendar:write'
  | 'memory:read'
  | 'memory:write'
  | 'receipts:write';

export type McpPermissionMode = 'allow' | 'ask' | 'deny';

export type McpPolicyMap = Record<McpDomainId, McpPermissionMode>;

export const ALL_MCP_DOMAINS: readonly McpDomainId[] = [
  'routine_read',
  'routine_write',
  'habits_write',
  'rpg_write',
  'calendar_read',
  'calendar_write',
  'memory_read',
  'memory_write',
  'system_undo',
] as const;

export const ALL_MCP_SCOPES: readonly McpScope[] = [
  'routine:read',
  'routine:write',
  'habits:write',
  'rpg:write',
  'calendar:read',
  'calendar:write',
  'memory:read',
  'memory:write',
  'receipts:write',
] as const;

export const DOMAIN_REQUIRED_SCOPE: Record<McpDomainId, McpScope> = {
  routine_read: 'routine:read',
  routine_write: 'routine:write',
  habits_write: 'habits:write',
  rpg_write: 'rpg:write',
  calendar_read: 'calendar:read',
  calendar_write: 'calendar:write',
  memory_read: 'memory:read',
  memory_write: 'memory:write',
  system_undo: 'receipts:write',
};

export const DEFAULT_MCP_POLICIES: McpPolicyMap = {
  routine_read: 'allow',
  routine_write: 'ask',
  habits_write: 'ask',
  rpg_write: 'ask',
  calendar_read: 'allow',
  calendar_write: 'ask',
  memory_read: 'allow',
  memory_write: 'ask',
  system_undo: 'ask',
};

export const DEFAULT_APPROVAL_TTL_MS = 30 * 60 * 1000; // 30 minutes

export interface McpTokenRecord {
  id: string;
  label: string;
  prefix: string;
  tokenHash: string;
  scopes: McpScope[];
  createdAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
}

export interface McpPublicToken {
  id: string;
  label: string;
  prefix: string;
  scopes: McpScope[];
  createdAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
  active: boolean;
}

export type McpApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'executed'
  | 'uncertain'
  | 'failed';

export interface McpDiffPreview {
  summary: string;
  domain: McpDomainId;
  toolName: string;
  added?: string[];
  modified?: string[];
  removed?: string[];
  warnings?: string[];
  details?: Record<string, unknown>;
}

export interface McpApprovalEntry {
  id: string;
  status: McpApprovalStatus;
  toolName: string;
  domain: McpDomainId;
  requiredScope: McpScope;
  tokenId: string;
  tokenLabel: string;
  args: Record<string, unknown>;
  preview: McpDiffPreview;
  createdAt: string;
  expiresAt: string;
  resolvedAt?: string;
  rejectionReason?: string;
  receipt?: ExecutionReceipt;
  auditLogId?: string;
  error?: string;
}

export interface McpMissionRecord {
  id: string;
  title: string;
  attributeId: string;
  date: string;
  time?: string;
  durationMin: number;
  difficulty: 'P' | 'M' | 'G';
  xp: number;
  coins: number;
  completed: boolean;
  completedAt?: string;
  priority?: boolean;
  notes?: string;
  reminder?: boolean;
  notificationEnabled?: boolean;
  notificationSymbol?: string;
  notificationLeadMinutes?: 0 | 5 | 10 | 15 | 30;
  notificationNote?: string;
  googleEventId?: string;
  googleEventLink?: string;
}

export interface McpHabitRecord {
  id: string;
  title: string;
  attributeId: string;
  color: string;
  icon: string;
  completedDates: string[];
}

export interface McpAttributeRecord {
  id: string;
  name: string;
  color: string;
  icon: string;
  xp: number;
}

export interface McpRewardRecord {
  id: string;
  title: string;
  cost: number;
  icon: string;
}

export interface McpRedemptionRecord {
  id: string;
  rewardId: string;
  rewardTitle: string;
  cost: number;
  redeemedAt: string;
}

export interface McpFreeWindowRecord {
  dayOfWeek: number;
  enabled: boolean;
  start: string;
  end: string;
}

export interface McpFocusSessionRecord {
  id: string;
  missionId?: string;
  missionTitle: string;
  durationMin: number;
  distractionsBlocked: number;
  completedAt: string;
}

export interface McpMemoryRecord {
  id: string;
  content: string;
  category: 'rotina' | 'objetivo' | 'preferencia' | 'estudo' | 'restricao';
  source: 'orion' | 'usuario';
  createdAt: string;
  updatedAt?: string;
}

export interface McpWorkspaceSnapshot {
  missions: McpMissionRecord[];
  habits: McpHabitRecord[];
  attributes: McpAttributeRecord[];
  rewards: McpRewardRecord[];
  redemptions: McpRedemptionRecord[];
  freeWindows: McpFreeWindowRecord[];
  focusSessions: McpFocusSessionRecord[];
  orionMemories: McpMemoryRecord[];
  calendarEvents: OrionCalendarEventSnapshot[];
  profile: {
    name: string;
    primaryGoal?: string;
    profession?: string;
    timezone?: string;
  };
  totalXp: number;
  coins: number;
  timezone: string;
  googleConnected?: boolean;
  googleUserEmail?: string;
  googleSessionHandle?: string;
  revision: number;
  syncedAt: string;
}

export interface McpUndoPayload {
  kind:
    | 'workspace_snapshot'
    | 'memory_snapshot'
    | 'calendar_events';
  description: string;
  previousMissions?: McpMissionRecord[];
  previousHabits?: McpHabitRecord[];
  previousAttributes?: McpAttributeRecord[];
  previousRewards?: McpRewardRecord[];
  previousRedemptions?: McpRedemptionRecord[];
  previousFocusSessions?: McpFocusSessionRecord[];
  previousTotalXp?: number;
  previousCoins?: number;
  previousMemories?: McpMemoryRecord[];
  createdCalendarEventIds?: string[];
  deletedCalendarEvents?: Array<{
    id: string;
    title: string;
    date: string;
    startTime?: string;
    endTime?: string;
    startIso?: string;
    endIso?: string;
    description?: string;
  }>;
}

export type McpAuditStatus =
  | 'allowed'
  | 'pending_approval'
  | 'approved_executed'
  | 'rejected'
  | 'denied'
  | 'failed'
  | 'undone';

export interface McpAuditLogEntry {
  id: string;
  requestId: string;
  toolName: string;
  domain: McpDomainId;
  status: McpAuditStatus;
  tokenId: string;
  tokenLabel: string;
  summary: string;
  approvalId?: string;
  receipt?: ExecutionReceipt;
  undoPayload?: McpUndoPayload;
  undoneAt?: string;
  createdAt: string;
}

export interface McpClientPendingOp {
  id: string;
  auditLogId: string;
  createdAt: string;
  summary: string;
  kind: 'workspace_patch' | 'memory_patch' | 'calendar_mutation' | 'orion_ops';
  orionOps?: OrionAppOperation[];
  calendarMutation?: OrionCalendarMutation;
  workspacePatch?: {
    missions?: McpMissionRecord[];
    habits?: McpHabitRecord[];
    attributes?: McpAttributeRecord[];
    rewards?: McpRewardRecord[];
    redemptions?: McpRedemptionRecord[];
    focusSessions?: McpFocusSessionRecord[];
    totalXp?: number;
    coins?: number;
  };
  memoryPatch?: {
    memories: McpMemoryRecord[];
  };
}

export interface McpStoreData {
  version: 1;
  tokens: McpTokenRecord[];
  policies: McpPolicyMap;
  toolOverrides: Record<string, McpPermissionMode>;
  approvals: McpApprovalEntry[];
  auditLogs: McpAuditLogEntry[];
  workspace: McpWorkspaceSnapshot;
  pendingClientOps: McpClientPendingOp[];
  updatedAt: string;
}

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinitionMeta {
  name: string;
  title: string;
  description: string;
  domain: McpDomainId;
  requiredScope: McpScope;
  defaultPolicy: McpPermissionMode;
  annotations: McpToolAnnotations;
  inputSchema: Record<string, unknown>;
}
