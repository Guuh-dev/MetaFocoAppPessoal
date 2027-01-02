export type OrionLane =
  | 'fast_crud'
  | 'plan_schedule'
  | 'research_recommend'
  | 'chat_qa';

export type OrionToolName =
  | 'list_meta_items'
  | 'create_meta_items'
  | 'update_meta_items'
  | 'complete_meta_items'
  | 'delete_meta_items'
  | 'list_calendar_events'
  | 'create_calendar_events'
  | 'delete_calendar_events'
  | 'stage_plan_options'
  | 'commit_staged_plan'
  | 'fetch_github_portfolio'
  | 'search_web_tavily'
  | 'save_user_memory';

export type MetaItemKind = 'mission' | 'habit' | 'goal';
export type MetaItemScope = 'today' | 'overdue' | 'future' | 'all' | 'date_range';
export type CalendarEventScope = 'today' | 'past' | 'future' | 'all' | 'date_range';

export interface OrionMetaItemSnapshot {
  id: string;
  kind: MetaItemKind;
  title: string;
  category?: string;
  priority?: 'high' | 'medium' | 'low';
  date?: string; // YYYY-MM-DD
  scheduledTime?: string; // HH:mm
  endTime?: string; // HH:mm
  durationMinutes?: number;
  completed?: boolean;
  isHabit?: boolean;
  subtasks?: Array<{ id?: string; title: string; completed?: boolean }>;
  notes?: string;
}

export interface OrionCalendarEventSnapshot {
  id: string;
  summary: string;
  description?: string;
  startIso: string;
  endIso: string;
  date: string; // YYYY-MM-DD in user's IANA timezone
  startTime?: string; // HH:mm in user's IANA timezone
  endTime?: string; // HH:mm in user's IANA timezone
  isAllDay?: boolean;
  calendarId?: string;
  accountEmail?: string;
  canEdit?: boolean;
  eventType?: string;
}

export type OrionMemoryCategory =
  | 'rotina'
  | 'objetivo'
  | 'preferencia'
  | 'estudo'
  | 'restricao';

export type OrionMemoryLayer = 'semantic' | 'episodic' | 'procedural';

export interface OrionMemorySnapshot {
  content: string;
  category: OrionMemoryCategory;
  layer?: OrionMemoryLayer;
}

export interface OrionUserProfileContext {
  name?: string;
  profession?: string;
  primaryGoal?: string;
  weeklyReviewReminderEnabled?: boolean;
}

export interface OrionFreeWindowSnapshot {
  dayOfWeek?: number;
  day: string;
  enabled: boolean;
  start: string;
  end: string;
}

export interface OrionAppSummarySnapshot {
  level?: number;
  rank?: string;
  weeklyCompletionPercent?: number;
  weeklyCompletedMissions?: number;
  weeklyTotalMissions?: number;
  overdueCount?: number;
  todayPendingCount?: number;
  todayDoneCount?: number;
  weeklyFocusMinutes?: number;
  activeDaysThisWeek?: number;
  topAttributeName?: string;
}

export interface OrionRecentFocusSessionSnapshot {
  missionTitle: string;
  durationMin: number;
  distractionsBlocked?: number;
  completedAt?: string;
}

export interface OrionSundayReviewSnapshot {
  weekStart?: string;
  whatWorked?: string;
  whatBlocked?: string;
  deliveries?: string;
  conversations?: string;
}

export interface ProposedScheduleBlock {
  blockId: string;
  title: string;
  canonicalTitle: string;
  category: string;
  priority: 'high' | 'medium' | 'low';
  date: string; // YYYY-MM-DD in user's IANA timezone
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  startIso: string;
  endIso: string;
  durationMinutes: number;
  rolloverNextDay: boolean;
  subtasks: string[];
  notes: string;
  isBreak?: boolean;
}

export interface ActiveProposalOption {
  optionIndex: number; // 1-based (1, 2, 3)
  canonicalTitle: string;
  summary: string;
  whyItFits?: string;
  stack?: string[];
  domain?: string;
  proposedBlocks: ProposedScheduleBlock[];
}

export interface ActiveProposal {
  proposalId: string;
  createdAt: string;
  topic: string;
  recommendedOptionIndex: number;
  options: ActiveProposalOption[];
}

export interface OrionAppOperation {
  action:
    | 'create_task'
    | 'update_task'
    | 'complete_task'
    | 'delete_task'
    | 'create_goal'
    | 'update_goal'
    | 'delete_goal';
  entityType?: 'task' | 'habit' | 'goal';
  targetId?: string;
  targetIds?: string[];
  targetTitle?: string;
  scope?: string;
  scopes?: string[];
  title?: string;
  category?: string;
  priority?: 'high' | 'medium' | 'low';
  date?: string;
  scheduledTime?: string;
  endTime?: string;
  durationMinutes?: number;
  isHabit?: boolean;
  subtasks?: string[];
  notes?: string;
  reason?: string;
}

export interface OrionCalendarMutation {
  action: 'create' | 'delete' | 'update' | 'list' | 'none';
  summary: string; // Always human Portuguese, never technical strings
  scopes?: CalendarEventScope[];
  createdEvents?: Array<{
    id?: string;
    title: string;
    startIso: string;
    endIso: string;
    date: string;
    startTime: string;
    endTime: string;
    description?: string;
  }>;
  deletedEventIds?: string[];
  deletedEventTitles?: string[];
  deletedEvents?: Array<{
    id: string;
    title: string;
    date: string;
    startTime?: string;
    calendarId?: string;
    accountEmail?: string;
  }>;
  matchedCount?: number;
  appliedCount?: number;
  failedCount?: number;
}

export interface ToolExecutionRecord {
  stepIndex: number;
  toolName: OrionToolName;
  args: Record<string, unknown>;
  status: 'applied' | 'noop' | 'partial' | 'failed' | 'staged' | 'read';
  requestedCount: number;
  matchedCount: number;
  appliedCount: number;
  failedCount: number;
  resolvedIds: string[];
  failedIds: string[];
  scopes?: string[];
  humanSummary: string;
  warnings: string[];
  timestamp: string;
}

export interface ExecutionReceipt {
  requestId: string;
  engine: 'v2' | 'legacy';
  lane: OrionLane;
  modelUsed: string;
  fallbackTriggered: boolean;
  fallbackReason?: string;
  mutationRequestedByUser: boolean;
  toolCallsCount: number;
  mutationToolCallsCount: number;
  overallStatus: 'applied' | 'partial' | 'noop' | 'failed' | 'staged' | 'advisory';
  records: ToolExecutionRecord[];
  metaSummary: {
    createdCount: number;
    updatedCount: number;
    completedCount: number;
    deletedCount: number;
    matchedForDeleteCount: number;
    createdTitles: string[];
    updatedTitles?: string[];
    deletedTitles: string[];
    completedTitles: string[];
  };
  calendarSummary: {
    createdCount: number;
    deletedCount: number;
    matchedForDeleteCount: number;
    failedDeleteCount: number;
    createdTitles: string[];
    deletedTitles: string[];
    scopesCleaned: string[];
  };
  proposalStaged?: ActiveProposal;
  proposalCommitted?: {
    proposalId: string;
    optionIndex: number;
    canonicalTitle: string;
    blocksCreated: number;
    mirroredToCalendar: boolean;
  };
  webSearchQuery?: string;
  webSearchResults?: Array<{
    title: string;
    url: string;
    snippet: string;
  }>;
  warnings: string[];
  truthDirectives: string[];
}

export interface RenderReceipt {
  visible: boolean;
  statusBadge:
    | 'Concluído'
    | 'Parcial'
    | 'Proposta Pronta'
    | 'Nenhuma Alteração'
    | 'Atenção';
  headline: string;
  bullets: string[];
  metaCardSummary?: string;
  calendarCardSummary?: string;
  warnings: string[];
}

export interface GitHubPortfolioProfile {
  username: string;
  fetchedAt: string;
  etag?: string;
  fromCache: boolean;
  existingProjectNames: string[];
  existingRepoDescriptions: Array<{ name: string; description: string; language: string; topics: string[] }>;
  dominantStack: string[];
  exploredDomains: string[];
  suggestedDomainGaps: string[];
}

export interface TavilyCleanSearchResult {
  cleanQuery: string;
  excludedWorkTools: string[];
  excludedExistingRepos: string[];
  results: Array<{
    title: string;
    url: string;
    snippet: string;
  }>;
}

export interface LLMToolCallRequest {
  id?: string;
  name: OrionToolName;
  args: Record<string, unknown>;
  thoughtSignature?: string;
}

export interface LLMGenerateStepInput {
  lane: OrionLane;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  allowedTools: OrionToolName[];
  previousSteps: Array<{
    toolCalls: LLMToolCallRequest[];
    toolResponses: Array<{
      id?: string;
      name: OrionToolName;
      response: Record<string, unknown>;
    }>;
    rawModelContent?: unknown;
  }>;
  isSynthesisStep?: boolean;
  executionReceipt?: ExecutionReceipt;
  /** Per-call timeout budget in ms (remaining agent-loop deadline), enforced by the driver. */
  timeoutMs?: number;
  /** Aborted when the per-call timeout or the agent-loop deadline elapses. */
  abortSignal?: AbortSignal;
}

export interface LLMGenerateStepOutput {
  modelUsed: string;
  fallbackTriggered?: boolean;
  fallbackReason?: string;
  text?: string;
  toolCalls: LLMToolCallRequest[];
  rawModelContent?: unknown;
}

export interface LLMDriver {
  generateStep(input: LLMGenerateStepInput): Promise<LLMGenerateStepOutput>;
}
