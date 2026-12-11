import { DateTime } from 'luxon';
import { buildTemporalAnchor, classifyMetaDateBucket } from '../orion/timeEngine';
import type { McpApprovalQueue } from './approvalQueue';
import type { McpStore } from './store';
import type { McpScope } from './types';

export interface McpResourceDescriptor {
  uri: string;
  name: string;
  description: string;
  mimeType: 'application/json';
  requiredScope: McpScope;
}

export const MCP_RESOURCES: readonly McpResourceDescriptor[] = [
  {
    uri: 'meta://today',
    name: 'Today Routine',
    description: 'Today missions, overdue tasks, daily habits status, and free windows.',
    mimeType: 'application/json',
    requiredScope: 'routine:read',
  },
  {
    uri: 'meta://week',
    name: '7-Day Schedule',
    description: 'Upcoming 7-day mission plan grouped by date plus weekly free windows.',
    mimeType: 'application/json',
    requiredScope: 'routine:read',
  },
  {
    uri: 'meta://rpg',
    name: 'RPG Status & Rewards',
    description: 'Level, rank, XP, coins, attributes, and available rewards.',
    mimeType: 'application/json',
    requiredScope: 'routine:read',
  },
  {
    uri: 'meta://calendar/upcoming',
    name: 'Upcoming Google Calendar Events',
    description: 'Synchronized Google Calendar events for today and the next 7 days.',
    mimeType: 'application/json',
    requiredScope: 'calendar:read',
  },
  {
    uri: 'meta://memories',
    name: 'Orion Permanent Memories',
    description: 'Saved user memories, preferences, study topics, and routine constraints.',
    mimeType: 'application/json',
    requiredScope: 'memory:read',
  },
  {
    uri: 'meta://receipts/recent',
    name: 'Recent Execution Receipts',
    description: 'Latest MCP execution logs, undoable entries, and pending HITL approvals.',
    mimeType: 'application/json',
    requiredScope: 'routine:read',
  },
] as const;

const RESOURCE_MAP = new Map<string, McpResourceDescriptor>(
  MCP_RESOURCES.map((r) => [r.uri, r]),
);

export function listMcpResourcesForProtocol(): Array<{
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}> {
  return MCP_RESOURCES.map(({ uri, name, description, mimeType }) => ({
    uri,
    name,
    description,
    mimeType,
  }));
}

export function getMcpResourceDescriptor(uri: string): McpResourceDescriptor | undefined {
  return RESOURCE_MAP.get(uri);
}

export function readMcpResource(params: {
  uri: string;
  store: McpStore;
  approvalQueue: McpApprovalQueue;
}): {
  uri: string;
  mimeType: 'application/json';
  text: string;
} | null {
  const { uri, store, approvalQueue } = params;
  const ws = store.getWorkspace();
  const anchor = buildTemporalAnchor(store.nowMs(), ws.timezone);

  switch (uri) {
    case 'meta://today': {
      const todayMissions = ws.missions.filter((m) => m.date === anchor.todayDate);
      const overdueMissions = ws.missions.filter(
        (m) => !m.completed && classifyMetaDateBucket(m.date, anchor) === 'overdue',
      );
      const payload = {
        date: anchor.todayDate,
        timezone: anchor.timezone,
        currentTime: anchor.currentTimeHm,
        missionsToday: todayMissions,
        overdueMissions,
        habits: ws.habits.map((h) => ({
          id: h.id,
          title: h.title,
          completedToday: h.completedDates.includes(anchor.todayDate),
        })),
        freeWindows: ws.freeWindows,
        syncedAt: ws.syncedAt,
      };
      return { uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) };
    }

    case 'meta://week': {
      const startDt = DateTime.fromISO(anchor.todayDate, { zone: anchor.timezone });
      const days: Array<{ date: string; missions: typeof ws.missions }> = [];
      for (let i = 0; i < 7; i += 1) {
        const d = startDt.plus({ days: i }).toFormat('yyyy-MM-dd');
        days.push({
          date: d,
          missions: ws.missions.filter((m) => m.date === d),
        });
      }
      const payload = {
        startDate: anchor.todayDate,
        timezone: anchor.timezone,
        days,
        freeWindows: ws.freeWindows,
      };
      return { uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) };
    }

    case 'meta://rpg': {
      const safeXp = Math.max(0, Math.floor(ws.totalXp));
      let level = 1;
      let rem = safeXp;
      while (rem >= 100 + (level - 1) * 50) {
        rem -= 100 + (level - 1) * 50;
        level += 1;
      }
      const payload = {
        level,
        totalXp: ws.totalXp,
        coins: ws.coins,
        attributes: ws.attributes,
        rewards: ws.rewards,
        recentRedemptions: ws.redemptions.slice(0, 10),
      };
      return { uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) };
    }

    case 'meta://calendar/upcoming': {
      const endDate = DateTime.fromISO(anchor.todayDate, { zone: anchor.timezone })
        .plus({ days: 7 })
        .toFormat('yyyy-MM-dd');
      const upcoming = ws.calendarEvents.filter(
        (ev) => !ev.date || (ev.date >= anchor.todayDate && ev.date <= endDate),
      );
      const payload = {
        connected: Boolean(ws.googleConnected),
        accountEmail: ws.googleUserEmail ?? null,
        range: { startDate: anchor.todayDate, endDate },
        events: upcoming,
      };
      return { uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) };
    }

    case 'meta://memories': {
      const payload = {
        profile: ws.profile,
        memories: ws.orionMemories,
      };
      return { uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) };
    }

    case 'meta://receipts/recent': {
      const payload = {
        pendingApprovals: approvalQueue.list('pending').map((a) => ({
          id: a.id,
          toolName: a.toolName,
          domain: a.domain,
          tokenLabel: a.tokenLabel,
          summary: a.preview.summary,
          expiresAt: a.expiresAt,
        })),
        recentLogs: store.getAuditLogs(20).map((l) => ({
          id: l.id,
          toolName: l.toolName,
          status: l.status,
          summary: l.summary,
          reversible: Boolean(l.undoPayload && !l.undoneAt),
          createdAt: l.createdAt,
        })),
      };
      return { uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) };
    }

    default:
      return null;
  }
}
