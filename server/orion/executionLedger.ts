import type {
  ActiveProposal,
  ExecutionReceipt,
  OrionAppOperation,
  OrionCalendarMutation,
  OrionLane,
  OrionToolName,
  ToolExecutionRecord,
} from './types';

export class ExecutionLedger {
  public readonly requestId: string;
  public readonly lane: OrionLane;
  public modelUsed: string;
  public fallbackTriggered = false;
  public fallbackReason?: string;
  public readonly mutationRequestedByUser: boolean;

  private readonly records: ToolExecutionRecord[] = [];
  private readonly appOperations: OrionAppOperation[] = [];
  private readonly calendarMutations: OrionCalendarMutation[] = [];
  private readonly warnings: string[] = [];

  private metaCreatedTitles: string[] = [];
  private metaUpdatedCount = 0;
  private metaUpdatedTitles: string[] = [];
  private metaCompletedTitles: string[] = [];
  private metaDeletedTitles: string[] = [];
  private metaMatchedForDeleteCount = 0;

  private calendarCreatedTitles: string[] = [];
  private calendarDeletedTitles: string[] = [];
  private calendarMatchedForDeleteCount = 0;
  private calendarFailedDeleteCount = 0;
  private calendarScopesCleaned = new Set<string>();

  private proposalStaged?: ActiveProposal;
  private proposalCommitted?: {
    proposalId: string;
    optionIndex: number;
    canonicalTitle: string;
    blocksCreated: number;
    mirroredToCalendar: boolean;
  };
  private webSearchQuery?: string;
  private webSearchResults?: Array<{
    title: string;
    url: string;
    snippet: string;
  }>;

  constructor(params: {
    requestId: string;
    lane: OrionLane;
    modelUsed: string;
    mutationRequestedByUser: boolean;
  }) {
    this.requestId = params.requestId;
    this.lane = params.lane;
    this.modelUsed = params.modelUsed;
    this.mutationRequestedByUser = params.mutationRequestedByUser;
  }

  public recordToolCall(
    record: Omit<ToolExecutionRecord, 'stepIndex' | 'timestamp'>
  ): ToolExecutionRecord {
    const full: ToolExecutionRecord = {
      ...record,
      stepIndex: this.records.length + 1,
      timestamp: new Date().toISOString(),
    };
    this.records.push(full);
    for (const w of record.warnings) {
      if (!this.warnings.includes(w)) {
        this.warnings.push(w);
      }
    }
    return full;
  }

  public addAppOperation(op: OrionAppOperation): void {
    this.appOperations.push(op);
    if (op.action === 'create_task' || op.action === 'create_goal') {
      if (op.title) this.metaCreatedTitles.push(op.title);
    } else if (op.action === 'update_task' || op.action === 'update_goal') {
      this.metaUpdatedCount += 1;
      if (op.title || op.targetTitle) {
        this.metaUpdatedTitles.push(op.title || op.targetTitle || 'Missão');
      }
    } else if (op.action === 'complete_task') {
      if (op.title || op.targetTitle) {
        this.metaCompletedTitles.push(op.title || op.targetTitle || 'Missão');
      }
    }
  }

  public recordMetaDeletion(params: {
    deletedIds: string[];
    deletedTitles: string[];
    matchedCount: number;
    scopes: string[];
  }): void {
    this.metaMatchedForDeleteCount += params.matchedCount;
    this.metaDeletedTitles.push(...params.deletedTitles);
    if (params.deletedIds.length > 0) {
      for (let i = 0; i < params.deletedIds.length; i++) {
        this.appOperations.push({
          action: 'delete_task',
          targetId: params.deletedIds[i],
          targetTitle: params.deletedTitles[i],
          scopes: params.scopes,
        });
      }
    }
  }

  public recordCalendarCreation(params: {
    events: Array<{
      id?: string;
      title: string;
      startIso: string;
      endIso: string;
      date: string;
      startTime: string;
      endTime: string;
      description?: string;
    }>;
    humanSummary: string;
  }): void {
    for (const ev of params.events) {
      this.calendarCreatedTitles.push(ev.title);
    }
    this.calendarMutations.push({
      action: 'create',
      summary: params.humanSummary,
      createdEvents: params.events,
      matchedCount: params.events.length,
      appliedCount: params.events.length,
      failedCount: 0,
    });
  }

  public recordCalendarDeletion(params: {
    deletedIds: string[];
    deletedTitles: string[];
    deletedEvents?: Array<{
      id: string;
      title: string;
      date: string;
      startTime?: string;
      calendarId?: string;
      accountEmail?: string;
    }>;
    matchedCount: number;
    failedCount: number;
    scopes: Array<'today' | 'past' | 'future' | 'all' | 'date_range'>;
    humanSummary: string;
  }): void {
    this.calendarMatchedForDeleteCount += params.matchedCount;
    this.calendarFailedDeleteCount += params.failedCount;
    this.calendarDeletedTitles.push(...params.deletedTitles);
    for (const s of params.scopes) {
      this.calendarScopesCleaned.add(s);
    }
    this.calendarMutations.push({
      action: 'delete',
      summary: params.humanSummary,
      scopes: params.scopes,
      deletedEventIds: params.deletedIds,
      deletedEventTitles: params.deletedTitles,
      deletedEvents: params.deletedEvents,
      matchedCount: params.matchedCount,
      appliedCount: params.deletedIds.length,
      failedCount: params.failedCount,
    });
  }

  public recordProposalStaged(proposal: ActiveProposal): void {
    this.proposalStaged = proposal;
  }

  public recordProposalCommitted(info: {
    proposalId: string;
    optionIndex: number;
    canonicalTitle: string;
    blocksCreated: number;
    mirroredToCalendar: boolean;
  }): void {
    this.proposalCommitted = info;
  }

  public recordWebSearch(
    cleanQuery: string,
    results: Array<{ title: string; url: string; snippet: string }>
  ): void {
    this.webSearchQuery = cleanQuery;
    this.webSearchResults = results;
  }

  public addWarning(warning: string): void {
    if (warning && !this.warnings.includes(warning)) {
      this.warnings.push(warning);
    }
  }

  public getAppOperations(): OrionAppOperation[] {
    return [...this.appOperations];
  }

  public getCalendarMutations(): OrionCalendarMutation[] {
    return [...this.calendarMutations];
  }

  public getRecords(): ToolExecutionRecord[] {
    return [...this.records];
  }

  public buildReceipt(): ExecutionReceipt {
    const mutationTools = new Set<OrionToolName>([
      'create_meta_items',
      'update_meta_items',
      'complete_meta_items',
      'delete_meta_items',
      'create_calendar_events',
      'delete_calendar_events',
      'commit_staged_plan',
    ]);

    const mutationRecords = this.records.filter((r) => mutationTools.has(r.toolName));
    const hasFailed = this.records.some((r) => r.status === 'failed' || r.failedCount > 0);
    const hasPartial = this.records.some((r) => r.status === 'partial');
    const hasApplied = this.records.some(
      (r) => (r.status === 'applied' || r.status === 'partial') && r.appliedCount > 0
    );

    let overallStatus: ExecutionReceipt['overallStatus'] = 'advisory';
    if (this.proposalStaged && !hasApplied) {
      overallStatus = 'staged';
    } else if (hasApplied && (hasFailed || hasPartial)) {
      overallStatus = 'partial';
    } else if (hasApplied) {
      overallStatus = 'applied';
    } else if (hasFailed) {
      overallStatus = 'failed';
    } else if (this.mutationRequestedByUser || mutationRecords.length > 0) {
      overallStatus = 'noop';
    }

    const truthDirectives: string[] = [];

    // R1 Invariant 1: Zero mutation tools executed when user asked for a mutation
    if (this.mutationRequestedByUser && mutationRecords.length === 0 && !this.proposalStaged) {
      truthDirectives.push(
        'CRITICAL INVARIANT (R1): Zero mutation tools were executed in this turn. You MUST NOT claim that any mission, habit, or calendar event was created, completed, or deleted.'
      );
    }

    // R1 Invariant 2: Partial execution or zero matched items
    if (
      this.calendarMatchedForDeleteCount > 0 &&
      this.calendarDeletedTitles.length < this.calendarMatchedForDeleteCount
    ) {
      truthDirectives.push(
        `CRITICAL INVARIANT (R1): Calendar deletion was PARTIAL (${this.calendarDeletedTitles.length} of ${this.calendarMatchedForDeleteCount} events removed; ${this.calendarFailedDeleteCount} failed). Report these exact numbers honestly.`
      );
    }

    if (
      mutationRecords.length > 0 &&
      !hasApplied &&
      overallStatus === 'noop'
    ) {
      truthDirectives.push(
        'CRITICAL INVARIANT (R1): Mutation tools ran but matched 0 items to modify/delete. Inform the user clearly that no matching items were found.'
      );
    }

    if (this.metaCreatedTitles.length > 0) {
      truthDirectives.push(
        `META items created (${this.metaCreatedTitles.length}): ${this.metaCreatedTitles.map((t) => `"${t}"`).join(', ')}. Use these EXACT titles in your reply.`
      );
    }

    if (this.metaUpdatedTitles.length > 0) {
      truthDirectives.push(
        `META items updated (${this.metaUpdatedTitles.length}): ${this.metaUpdatedTitles.map((t) => `"${t}"`).join(', ')}.`
      );
    }

    if (this.metaDeletedTitles.length > 0) {
      truthDirectives.push(
        `META items deleted (${this.metaDeletedTitles.length} of ${this.metaMatchedForDeleteCount}): ${this.metaDeletedTitles.map((t) => `"${t}"`).join(', ')}.`
      );
    }

    if (this.calendarCreatedTitles.length > 0) {
      truthDirectives.push(
        `Google Calendar events created (${this.calendarCreatedTitles.length}): ${this.calendarCreatedTitles.map((t) => `"${t}"`).join(', ')}.`
      );
    }

    if (this.calendarDeletedTitles.length > 0) {
      truthDirectives.push(
        `Google Calendar events deleted (${this.calendarDeletedTitles.length} of ${this.calendarMatchedForDeleteCount}).`
      );
    }

    return {
      requestId: this.requestId,
      engine: 'v2',
      lane: this.lane,
      modelUsed: this.modelUsed,
      fallbackTriggered: this.fallbackTriggered,
      ...(this.fallbackReason ? { fallbackReason: this.fallbackReason } : {}),
      mutationRequestedByUser: this.mutationRequestedByUser,
      toolCallsCount: this.records.length,
      mutationToolCallsCount: mutationRecords.length,
      overallStatus,
      records: [...this.records],
      metaSummary: {
        createdCount: this.metaCreatedTitles.length,
        updatedCount: this.metaUpdatedCount,
        completedCount: this.metaCompletedTitles.length,
        deletedCount: this.metaDeletedTitles.length,
        matchedForDeleteCount: this.metaMatchedForDeleteCount,
        createdTitles: [...this.metaCreatedTitles],
        updatedTitles: [...this.metaUpdatedTitles],
        deletedTitles: [...this.metaDeletedTitles],
        completedTitles: [...this.metaCompletedTitles],
      },
      calendarSummary: {
        createdCount: this.calendarCreatedTitles.length,
        deletedCount: this.calendarDeletedTitles.length,
        matchedForDeleteCount: this.calendarMatchedForDeleteCount,
        failedDeleteCount: this.calendarFailedDeleteCount,
        createdTitles: [...this.calendarCreatedTitles],
        deletedTitles: [...this.calendarDeletedTitles],
        scopesCleaned: Array.from(this.calendarScopesCleaned),
      },
      proposalStaged: this.proposalStaged,
      proposalCommitted: this.proposalCommitted,
      ...(this.webSearchQuery ? { webSearchQuery: this.webSearchQuery } : {}),
      ...(this.webSearchResults ? { webSearchResults: this.webSearchResults } : {}),
      warnings: [...this.warnings],
      truthDirectives,
    };
  }
}
