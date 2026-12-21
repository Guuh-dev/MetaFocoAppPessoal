import type {
  AppState,
  Attribute,
  ColorToken,
  FocusSession,
  GoogleCalendarEvent,
  Habit,
  IconKey,
  MemoryCategory,
  Mission,
  OrionMemory,
  Redemption,
  Reward,
} from '../types/meta';
import { apiFetch } from './apiClient';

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

export interface McpDomainMeta {
  id: McpDomainId;
  label: string;
  description: string;
  requiredScope: McpScope;
  defaultPolicy: McpPermissionMode;
  risk: 'low' | 'medium' | 'high';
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

export type McpApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'executed'
  | 'uncertain'
  | 'failed';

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
  auditLogId?: string;
  error?: string;
}

export type McpAuditStatus =
  | 'allowed'
  | 'pending_approval'
  | 'approved_executed'
  | 'rejected'
  | 'denied'
  | 'failed'
  | 'undone';

export interface McpPublicAuditLog {
  id: string;
  requestId: string;
  toolName: string;
  domain: McpDomainId;
  status: McpAuditStatus;
  tokenId: string;
  tokenLabel: string;
  summary: string;
  approvalId?: string;
  reversible: boolean;
  undoDescription?: string;
  undoneAt?: string;
  createdAt: string;
}

export interface McpClientPendingOp {
  id: string;
  auditLogId: string;
  createdAt: string;
  summary: string;
  kind: 'workspace_patch' | 'memory_patch' | 'calendar_mutation' | 'orion_ops';
  workspacePatch?: {
    missions?: Mission[];
    habits?: Array<{
      id: string;
      title: string;
      attributeId: string;
      color: string;
      icon: string;
      completedDates: string[];
    }>;
    attributes?: Array<{
      id: string;
      name: string;
      color: string;
      icon: string;
      xp: number;
    }>;
    rewards?: Array<{
      id: string;
      title: string;
      cost: number;
      icon: string;
    }>;
    redemptions?: Redemption[];
    focusSessions?: FocusSession[];
    totalXp?: number;
    coins?: number;
  };
  memoryPatch?: {
    memories: Array<{
      id: string;
      content: string;
      category: MemoryCategory;
      source: 'orion' | 'usuario';
      createdAt: string;
      updatedAt?: string;
    }>;
  };
}

export interface McpWorkspaceMeta {
  revision: number;
  syncedAt: string;
  missionsCount: number;
  habitsCount: number;
  memoriesCount: number;
  calendarEventsCount: number;
  googleConnected: boolean;
}

export interface McpBootstrapResponse {
  ok: true;
  endpointUrl: string;
  protocolVersion: string;
  staticTokenConfigured: boolean;
  tokens: McpPublicToken[];
  policies: McpPolicyMap;
  toolOverrides: Record<string, McpPermissionMode>;
  domains: McpDomainMeta[];
  toolsCount: number;
  approvals: McpApprovalEntry[];
  pendingApprovalsCount: number;
  logs: McpPublicAuditLog[];
  workspaceMeta: McpWorkspaceMeta;
  pendingClientOps: McpClientPendingOp[];
}

export interface McpSyncResponse {
  ok: true;
  revision: number;
  syncedAt: string;
  ackedCount: number;
  pendingClientOps: McpClientPendingOp[];
  pendingApprovalsCount: number;
}

export interface McpWorkspaceSyncPayload {
  missions: Mission[];
  habits: Habit[];
  attributes: Attribute[];
  rewards: Array<{ id: string; title: string; cost: number; icon: string }>;
  redemptions: Redemption[];
  freeWindows: AppState['freeWindows'];
  focusSessions: FocusSession[];
  orionMemories: OrionMemory[];
  calendarEvents: Array<{
    id: string;
    summary: string;
    date: string;
    startTime?: string;
    endTime?: string;
    startIso?: string;
    endIso?: string;
    allDay?: boolean;
    description?: string;
    location?: string;
    calendarId?: string;
    canEdit?: boolean;
    htmlLink?: string;
  }>;
  profile: {
    name: string;
    primaryGoal?: string;
    profession?: string;
    timezone?: string;
  };
  totalXp: number;
  coins: number;
  timezone: string;
  googleConnected: boolean;
  googleUserEmail?: string;
  googleSessionHandle?: string;
}

export const MCP_SCOPE_PRESETS: ReadonlyArray<{
  id: 'full' | 'routine_only' | 'readonly';
  label: string;
  description: string;
  scopes: McpScope[];
}> = [
  {
    id: 'full',
    label: 'Acesso completo (com HITL)',
    description: 'Leitura e escrita em rotina, hábitos, RPG, memórias, Calendar e Undo.',
    scopes: [
      'routine:read',
      'routine:write',
      'habits:write',
      'rpg:write',
      'calendar:read',
      'calendar:write',
      'memory:read',
      'memory:write',
      'receipts:write',
    ],
  },
  {
    id: 'routine_only',
    label: 'Rotina & Memórias (sem Calendar)',
    description: 'Opera missões, hábitos, RPG e memórias sem escrever no Google Calendar.',
    scopes: [
      'routine:read',
      'routine:write',
      'habits:write',
      'rpg:write',
      'calendar:read',
      'memory:read',
      'memory:write',
      'receipts:write',
    ],
  },
  {
    id: 'readonly',
    label: 'Somente leitura',
    description: 'Consulta rotina, RPG, memórias e eventos sem nenhuma escrita.',
    scopes: ['routine:read', 'calendar:read', 'memory:read'],
  },
];

const VALID_COLORS = new Set<ColorToken>(['lavender', 'amber', 'sage', 'rose', 'slate']);
const VALID_ICONS = new Set<IconKey>([
  'briefcase',
  'book',
  'heart',
  'rocket',
  'dumbbell',
  'code',
  'brain',
  'target',
  'flame',
  'sparkles',
  'wallet',
  'music',
]);
const VALID_MEMORY_CATEGORIES = new Set<MemoryCategory>([
  'rotina',
  'objetivo',
  'preferencia',
  'estudo',
  'restricao',
]);

function coerceColor(value: string | undefined, fallback: ColorToken = 'sage'): ColorToken {
  return value && VALID_COLORS.has(value as ColorToken) ? (value as ColorToken) : fallback;
}

function coerceIcon(value: string | undefined, fallback: IconKey = 'target'): IconKey {
  return value && VALID_ICONS.has(value as IconKey) ? (value as IconKey) : fallback;
}

function coerceMemoryCategory(value: string | undefined): MemoryCategory {
  return value && VALID_MEMORY_CATEGORIES.has(value as MemoryCategory)
    ? (value as MemoryCategory)
    : 'rotina';
}

export function resolveLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

export function buildMcpWorkspacePayload(
  state: AppState,
  options?: {
    calendarEvents?: GoogleCalendarEvent[];
    googleConnected?: boolean;
    googleUserEmail?: string | null;
    googleSessionHandle?: string | null;
    timezone?: string;
  },
): McpWorkspaceSyncPayload {
  const timezone = options?.timezone || resolveLocalTimezone();
  const calendarEvents = (options?.calendarEvents ?? []).map((ev) => ({
    id: ev.id,
    summary: ev.summary,
    date: ev.date,
    startTime: ev.startTime,
    endTime: ev.endTime,
    allDay: ev.allDay,
    description: ev.description,
    location: ev.location,
    calendarId: ev.calendarId,
    canEdit: ev.canEdit,
    htmlLink: ev.htmlLink,
  }));

  return {
    missions: state.missions,
    habits: state.habits,
    attributes: state.attributes,
    rewards: state.rewards.map((r) => ({
      id: r.id,
      title: r.title,
      cost: r.cost,
      icon: r.icon,
    })),
    redemptions: state.redemptions,
    freeWindows: state.freeWindows,
    focusSessions: state.focusSessions,
    orionMemories: state.orionMemories || [],
    calendarEvents,
    profile: {
      name: state.profile.name,
      primaryGoal: state.profile.primaryGoal,
      profession: state.profile.profession,
      timezone,
    },
    totalXp: state.totalXp,
    coins: state.coins,
    timezone,
    googleConnected: Boolean(options?.googleConnected),
    googleUserEmail: options?.googleUserEmail || undefined,
    googleSessionHandle: options?.googleSessionHandle || undefined,
  };
}

export interface ReconcileMcpOpsResult {
  nextState: AppState;
  appliedOpIds: string[];
  changed: boolean;
  summaries: string[];
  calendarRefreshNeeded: boolean;
}

/**
 * Pure reducer that applies server-side MCP execution patches into client AppState.
 * Designed for deterministic reconciliation and immediate op acknowledgment.
 */
export function reconcileMcpPendingOps(
  prevState: AppState,
  pendingClientOps: McpClientPendingOp[],
): ReconcileMcpOpsResult {
  if (!Array.isArray(pendingClientOps) || pendingClientOps.length === 0) {
    return {
      nextState: prevState,
      appliedOpIds: [],
      changed: false,
      summaries: [],
      calendarRefreshNeeded: false,
    };
  }

  let next: AppState = prevState;
  const appliedOpIds: string[] = [];
  const summaries: string[] = [];
  let changed = false;
  let calendarRefreshNeeded = false;

  for (const op of pendingClientOps) {
    if (!op || !op.id) continue;
    appliedOpIds.push(op.id);
    if (op.summary) {
      summaries.push(op.summary);
    }

    if (op.kind === 'calendar_mutation') {
      calendarRefreshNeeded = true;
    }

    if (op.workspacePatch) {
      const wp = op.workspacePatch;
      const existingRewardsById = new Map(next.rewards.map((r) => [r.id, r]));

      const patchedMissions: Mission[] | undefined = Array.isArray(wp.missions)
        ? wp.missions.map((m) => ({
            ...m,
            difficulty: m.difficulty === 'P' || m.difficulty === 'G' ? m.difficulty : 'M',
            durationMin: Number.isFinite(Number(m.durationMin))
              ? Math.max(5, Math.round(Number(m.durationMin)))
              : 30,
            xp: Number.isFinite(Number(m.xp)) ? Math.max(0, Math.round(Number(m.xp))) : 25,
            coins: Number.isFinite(Number(m.coins)) ? Math.max(0, Math.round(Number(m.coins))) : 10,
            completed: Boolean(m.completed),
          }))
        : undefined;

      const patchedHabits: Habit[] | undefined = Array.isArray(wp.habits)
        ? wp.habits.map((h) => ({
            id: h.id,
            title: h.title,
            attributeId: h.attributeId,
            color: coerceColor(h.color, 'sage'),
            icon: coerceIcon(h.icon, 'flame'),
            completedDates: Array.isArray(h.completedDates) ? [...h.completedDates] : [],
          }))
        : undefined;

      const patchedAttributes: Attribute[] | undefined = Array.isArray(wp.attributes)
        ? wp.attributes.map((a) => ({
            id: a.id,
            name: a.name,
            color: coerceColor(a.color, 'lavender'),
            icon: coerceIcon(a.icon, 'target'),
            xp: Number.isFinite(Number(a.xp)) ? Math.max(0, Math.round(Number(a.xp))) : 0,
          }))
        : undefined;

      const patchedRewards: Reward[] | undefined = Array.isArray(wp.rewards)
        ? wp.rewards.map((r) => {
            const existing = existingRewardsById.get(r.id);
            return {
              id: r.id,
              title: r.title,
              subtitle: existing?.subtitle || 'Recompensa META',
              cost: Number.isFinite(Number(r.cost)) ? Math.max(1, Math.round(Number(r.cost))) : 50,
              icon: coerceIcon(r.icon, existing?.icon || 'sparkles'),
            };
          })
        : undefined;

      const patchedRedemptions: Redemption[] | undefined = Array.isArray(wp.redemptions)
        ? wp.redemptions.map((r) => ({ ...r }))
        : undefined;

      const patchedFocusSessions: FocusSession[] | undefined = Array.isArray(wp.focusSessions)
        ? wp.focusSessions.map((f) => ({ ...f }))
        : undefined;

      next = {
        ...next,
        ...(patchedMissions ? { missions: patchedMissions } : {}),
        ...(patchedHabits ? { habits: patchedHabits } : {}),
        ...(patchedAttributes ? { attributes: patchedAttributes } : {}),
        ...(patchedRewards ? { rewards: patchedRewards } : {}),
        ...(patchedRedemptions ? { redemptions: patchedRedemptions } : {}),
        ...(patchedFocusSessions ? { focusSessions: patchedFocusSessions } : {}),
        ...(typeof wp.totalXp === 'number' && Number.isFinite(wp.totalXp)
          ? { totalXp: Math.max(0, Math.round(wp.totalXp)) }
          : {}),
        ...(typeof wp.coins === 'number' && Number.isFinite(wp.coins)
          ? { coins: Math.max(0, Math.round(wp.coins)) }
          : {}),
      };
      changed = true;
    }

    if (op.memoryPatch && Array.isArray(op.memoryPatch.memories)) {
      const existingById = new Map((next.orionMemories || []).map((m) => [m.id, m]));
      const nextMemories: OrionMemory[] = op.memoryPatch.memories.map((m) => {
        const prev = existingById.get(m.id);
        return {
          id: m.id,
          content: m.content,
          category: coerceMemoryCategory(m.category),
          layer: prev?.layer,
          source: m.source === 'usuario' ? 'usuario' : 'orion',
          createdAt: m.createdAt || prev?.createdAt || new Date().toISOString(),
          updatedAt: m.updatedAt || new Date().toISOString(),
        };
      });
      next = {
        ...next,
        orionMemories: nextMemories,
      };
      changed = true;
    }
  }

  return {
    nextState: next,
    appliedOpIds,
    changed,
    summaries,
    calendarRefreshNeeded,
  };
}

export function buildMuseAiConfigSnippet(endpointUrl: string, tokenPlaceholder?: string): string {
  const tokenValue = tokenPlaceholder || '<SEU_TOKEN_MCP_AQUI>';
  return JSON.stringify(
    {
      name: 'META',
      transport: 'streamable-http',
      url: endpointUrl,
      headers: {
        Authorization: `Bearer ${tokenValue}`,
      },
    },
    null,
    2,
  );
}

export class McpApiError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'McpApiError';
    this.status = status;
  }
}

async function parseJsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) {
    throw new McpApiError(data?.error || `${fallbackMsg} (HTTP ${res.status})`, res.status);
  }
  return data;
}

export async function fetchMcpBootstrap(): Promise<McpBootstrapResponse> {
  const res = await apiFetch('/api/mcp/bootstrap', { method: 'GET', cache: 'no-store' });
  return parseJsonOrThrow<McpBootstrapResponse>(res, 'Não foi possível carregar o servidor MCP');
}

export async function createMcpToken(input: {
  label: string;
  scopes: McpScope[];
  expiresInDays?: number | null;
}): Promise<{ ok: true; token: string; record: McpPublicToken }> {
  const res = await apiFetch('/api/mcp/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, 'Não foi possível gerar o token MCP');
}

export async function revokeMcpToken(
  tokenId: string,
): Promise<{ ok: true; record: McpPublicToken }> {
  const res = await apiFetch(`/api/mcp/tokens/${encodeURIComponent(tokenId)}`, {
    method: 'DELETE',
  });
  return parseJsonOrThrow(res, 'Não foi possível revogar o token MCP');
}

export async function updateMcpPolicies(input: {
  policies?: Partial<McpPolicyMap>;
  toolOverrides?: Record<string, McpPermissionMode | null>;
}): Promise<{
  ok: true;
  policies: McpPolicyMap;
  toolOverrides: Record<string, McpPermissionMode>;
}> {
  const res = await apiFetch('/api/mcp/policies', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, 'Não foi possível salvar as permissões MCP');
}

export async function approveMcpRequest(approvalId: string): Promise<{
  ok: true;
  summary: string;
  approval: McpApprovalEntry;
  auditLogId: string;
  pendingClientOps: McpClientPendingOp[];
}> {
  const res = await apiFetch(`/api/mcp/approvals/${encodeURIComponent(approvalId)}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res, 'Não foi possível aprovar a solicitação MCP');
}

export async function rejectMcpRequest(
  approvalId: string,
  reason?: string,
): Promise<{ ok: true; approval: McpApprovalEntry }> {
  const res = await apiFetch(`/api/mcp/approvals/${encodeURIComponent(approvalId)}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  return parseJsonOrThrow(res, 'Não foi possível recusar a solicitação MCP');
}

export async function undoMcpLog(logId: string): Promise<{
  ok: true;
  summary: string;
  pendingClientOps: McpClientPendingOp[];
}> {
  const res = await apiFetch(`/api/mcp/logs/${encodeURIComponent(logId)}/undo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res, 'Não foi possível desfazer esta ação MCP');
}

export async function syncMcpWorkspace(
  workspace: McpWorkspaceSyncPayload,
  ackOpIds: string[] = [],
): Promise<McpSyncResponse> {
  const res = await apiFetch('/api/mcp/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace, ackOpIds }),
  });
  return parseJsonOrThrow<McpSyncResponse>(res, 'Falha ao sincronizar workspace com o servidor MCP');
}
