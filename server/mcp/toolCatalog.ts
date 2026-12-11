import {
  DEFAULT_MCP_POLICIES,
  DOMAIN_REQUIRED_SCOPE,
  type McpToolDefinitionMeta,
} from './types';

export const MCP_TOOL_CATALOG: readonly McpToolDefinitionMeta[] = [
  {
    name: 'meta_get_today',
    title: 'Get Today Routine Summary',
    description:
      'Returns today missions, overdue tasks, daily habits status, free windows, workload minutes, and schedule conflicts anchored in the user timezone.',
    domain: 'routine_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Optional YYYY-MM-DD override (defaults to today).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_list_missions',
    title: 'List META Missions',
    description:
      'Lists missions filtered by temporal scopes (today, overdue, future, all, date_range), completion status, or title search.',
    domain: 'routine_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        scopes: {
          type: 'array',
          items: { type: 'string', enum: ['today', 'overdue', 'future', 'all', 'date_range'] },
        },
        status: { type: 'string', enum: ['all', 'pending', 'completed'] },
        titleQuery: { type: 'string' },
        startDate: { type: 'string', description: 'YYYY-MM-DD' },
        endDate: { type: 'string', description: 'YYYY-MM-DD' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_create_missions',
    title: 'Create META Missions',
    description:
      'Creates one or more missions in META using timeEngine (D+1 overnight rollover) and planLinter (title sanitization and anti-fragmentation).',
    domain: 'routine_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: {
      type: 'object',
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: {
            type: 'object',
            required: ['title'],
            properties: {
              title: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              startTime: { type: 'string', description: 'HH:mm' },
              endTime: { type: 'string', description: 'HH:mm' },
              durationMinutes: { type: 'number' },
              category: { type: 'string' },
              priority: { type: 'string', enum: ['high', 'medium', 'low'] },
              notes: { type: 'string' },
              subtasks: { type: 'array', items: { type: 'string' } },
              isBreak: { type: 'boolean' },
            },
          },
        },
        coalesceMacroBlocks: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_update_mission',
    title: 'Update META Missions',
    description:
      'Updates title, date, startTime, durationMinutes, priority, category, or notes of existing missions.',
    domain: 'routine_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['updates'],
      properties: {
        updates: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              targetTitle: { type: 'string' },
              title: { type: 'string' },
              date: { type: 'string' },
              startTime: { type: 'string' },
              endTime: { type: 'string' },
              durationMinutes: { type: 'number' },
              category: { type: 'string' },
              priority: { type: 'string', enum: ['high', 'medium', 'low'] },
              notes: { type: 'string' },
            },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_complete_mission',
    title: 'Complete or Reopen META Missions',
    description:
      'Marks missions as completed or reopens them, automatically updating RPG XP, attribute XP, and coins.',
    domain: 'routine_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        itemIds: { type: 'array', items: { type: 'string' } },
        titleQueries: { type: 'array', items: { type: 'string' } },
        completed: { type: 'boolean', description: 'Defaults to true.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_delete_missions',
    title: 'Delete META Missions',
    description:
      'Deletes missions by ID, title query, or temporal scope (today, overdue, future, all, date_range).',
    domain: 'routine_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_write,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        scopes: {
          type: 'array',
          items: { type: 'string', enum: ['today', 'overdue', 'future', 'all', 'date_range'] },
        },
        itemIds: { type: 'array', items: { type: 'string' } },
        titleQueries: { type: 'array', items: { type: 'string' } },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_list_habits',
    title: 'List Daily Habits',
    description: 'Returns all daily habits with completion status for today and current streaks.',
    domain: 'routine_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Optional YYYY-MM-DD date to check.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_toggle_habit',
    title: 'Check or Uncheck Daily Habit',
    description:
      'Marks or unmarks a daily habit for today (or a specific date) and updates XP and coins.',
    domain: 'habits_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.habits_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.habits_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        habitId: { type: 'string' },
        titleQuery: { type: 'string' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD (defaults to today).' },
        completed: { type: 'boolean', description: 'Defaults to true.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_manage_habits',
    title: 'Create, Edit, or Delete Habits',
    description: 'Creates, renames, or deletes daily habits in the META routine.',
    domain: 'habits_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.habits_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.habits_write,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete'] },
        habitId: { type: 'string' },
        targetTitle: { type: 'string' },
        title: { type: 'string' },
        attribute: { type: 'string' },
        color: { type: 'string', enum: ['lavender', 'amber', 'sage', 'rose', 'slate'] },
        icon: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_get_rpg_status',
    title: 'Get RPG Level, XP, Coins & Rewards',
    description:
      'Returns current RPG level, rank, total XP, coin balance, attribute XP breakdown, available rewards, and recent redemptions.',
    domain: 'routine_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'meta_redeem_reward',
    title: 'Redeem RPG Reward',
    description: 'Redeems a reward from the META store if the user has enough coins.',
    domain: 'rpg_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.rpg_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.rpg_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        rewardId: { type: 'string' },
        titleQuery: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_log_focus_session',
    title: 'Log Deep Focus Session',
    description:
      'Records a completed focus session, awards focus bonus XP/coins, and optionally completes the linked mission.',
    domain: 'rpg_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.rpg_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.rpg_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    inputSchema: {
      type: 'object',
      required: ['title', 'durationMin'],
      properties: {
        title: { type: 'string' },
        durationMin: { type: 'number', minimum: 5, maximum: 240 },
        missionId: { type: 'string' },
        distractionsBlocked: { type: 'number', minimum: 0 },
        completeMission: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_calendar_list_events',
    title: 'List Google Calendar Events',
    description: 'Lists synchronized Google Calendar events filtered by scope or title query.',
    domain: 'calendar_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.calendar_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.calendar_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        scopes: {
          type: 'array',
          items: { type: 'string', enum: ['today', 'past', 'future', 'all', 'date_range'] },
        },
        titleQuery: { type: 'string' },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_calendar_create_events',
    title: 'Create Google Calendar Events',
    description:
      'Schedules one or more events in Google Calendar using timeEngine (D+1 overnight rollover) and planLinter.',
    domain: 'calendar_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.calendar_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.calendar_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      required: ['events'],
      properties: {
        events: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: {
            type: 'object',
            required: ['title', 'startTime'],
            properties: {
              title: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              startTime: { type: 'string', description: 'HH:mm' },
              endTime: { type: 'string', description: 'HH:mm' },
              durationMinutes: { type: 'number' },
              description: { type: 'string' },
            },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_calendar_delete_events',
    title: 'Delete Google Calendar Events',
    description:
      'Deletes events from Google Calendar by event ID, title query, or scope.',
    domain: 'calendar_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.calendar_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.calendar_write,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        scopes: {
          type: 'array',
          items: { type: 'string', enum: ['today', 'past', 'future', 'all', 'date_range'] },
        },
        eventIds: { type: 'array', items: { type: 'string' } },
        titleQueries: { type: 'array', items: { type: 'string' } },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_memory_list',
    title: 'List Permanent Memories & Preferences',
    description: 'Lists Orion permanent memories and user profile preferences.',
    domain: 'memory_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.memory_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.memory_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['rotina', 'objetivo', 'preferencia', 'estudo', 'restricao'],
        },
        query: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_memory_save',
    title: 'Save Permanent Memory or Preference',
    description:
      'Saves or updates a concise permanent memory about the user routine, goals, preferences, studies, or constraints.',
    domain: 'memory_write',
    requiredScope: DOMAIN_REQUIRED_SCOPE.memory_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.memory_write,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        content: { type: 'string', minLength: 2, maxLength: 500 },
        category: {
          type: 'string',
          enum: ['rotina', 'objetivo', 'preferencia', 'estudo', 'restricao'],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_list_receipts',
    title: 'List Execution Receipts & Pending Approvals',
    description: 'Returns recent MCP execution receipts, call logs, and pending HITL approvals.',
    domain: 'routine_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_check_approval',
    title: 'Check HITL Approval Status',
    description:
      'Checks whether a pending HITL approval request was approved, executed, rejected, or expired.',
    domain: 'routine_read',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_read,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['approvalId'],
      properties: {
        approvalId: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'meta_undo_action',
    title: 'Undo Previous MCP Mutation',
    description: 'Reverts a reversible MCP mutation identified by auditLogId.',
    domain: 'system_undo',
    requiredScope: DOMAIN_REQUIRED_SCOPE.system_undo,
    defaultPolicy: DEFAULT_MCP_POLICIES.system_undo,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    inputSchema: {
      type: 'object',
      required: ['auditLogId'],
      properties: {
        auditLogId: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
] as const;

const TOOL_MAP = new Map<string, McpToolDefinitionMeta>(
  MCP_TOOL_CATALOG.map((tool) => [tool.name, tool]),
);

export function getMcpToolMeta(toolName: string): McpToolDefinitionMeta | undefined {
  return TOOL_MAP.get(toolName);
}

export function listMcpToolsForProtocol(): Array<{
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolDefinitionMeta['annotations'];
}> {
  return MCP_TOOL_CATALOG.map((tool) => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations,
  }));
}
