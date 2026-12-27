/**
 * P14 — META Dev Engine:
 *   - Personal software projects, stack, milestones, backlog, bugs, technical debt, ADRs, release checklist
 *   - AI Development Workspace (tool, model, objective, handoff import/export, recorded tokens/cost)
 *   - Honest Developer Analytics (sessions, heatmap by date, never equating commit count with quality)
 *   - Honest GitHub status (never fabricates commits/PRs/CI when disconnected)
 *   - Persistent atomic storage + strict accountId isolation
 */

import express from 'express';
import { AtomicJsonStore } from '../persistence/jsonFileStore';

export type DevProjectStatus = 'idea' | 'active' | 'maintenance' | 'paused' | 'archived';
export type DevTaskKind = 'feature' | 'bug' | 'tech_debt' | 'adr' | 'release';
export type DevTaskStatus = 'backlog' | 'in_progress' | 'blocked' | 'done';

export interface DevProject {
  id: string;
  accountId: string;
  name: string;
  description: string;
  stack: string[];
  repoUrl?: string;
  environments: string[];
  status: DevProjectStatus;
  clientId?: string; // optional link to P15 Business client
  createdAt: string;
  updatedAt: string;
}

export interface DevTask {
  id: string;
  accountId: string;
  projectId: string;
  title: string;
  kind: DevTaskKind;
  status: DevTaskStatus;
  priority: 'high' | 'medium' | 'low';
  milestone?: string;
  blockedBy?: string;
  createdAt: string;
}

export interface DevAiSession {
  id: string;
  accountId: string;
  projectId: string;
  tool: 'antigravity' | 'codex' | 'claude_code' | 'ai_studio' | 'other';
  model?: string;
  objective: string;
  handoffSummary: string;
  nextAction: string;
  durationMinutes: number;
  recordedCostUSD?: number;
  date: string; // YYYY-MM-DD
  createdAt: string;
}

export interface DevStoreState {
  projects: DevProject[];
  tasks: DevTask[];
  aiSessions: DevAiSession[];
}

export function computeDevAnalytics(state: DevStoreState, accountId: string) {
  const projects = state.projects.filter((p) => p.accountId === accountId);
  const tasks = state.tasks.filter((t) => t.accountId === accountId);
  const sessions = state.aiSessions.filter((s) => s.accountId === accountId);

  const heatmap: Record<string, number> = {};
  const minutesByProject: Record<string, number> = {};
  for (const s of sessions) {
    heatmap[s.date] = (heatmap[s.date] ?? 0) + 1;
    minutesByProject[s.projectId] = (minutesByProject[s.projectId] ?? 0) + Math.max(0, s.durationMinutes);
  }

  return {
    totalProjects: projects.length,
    activeProjects: projects.filter((p) => p.status === 'active').length,
    doneTasks: tasks.filter((t) => t.status === 'done').length,
    resolvedBugs: tasks.filter((t) => t.kind === 'bug' && t.status === 'done').length,
    openTechDebt: tasks.filter((t) => t.kind === 'tech_debt' && t.status !== 'done').length,
    blockedTasks: tasks.filter((t) => t.status === 'blocked').length,
    totalAiSessions: sessions.length,
    totalDevMinutes: sessions.reduce((acc, s) => acc + Math.max(0, s.durationMinutes), 0),
    minutesByProject,
    activityHeatmap: heatmap,
    githubSyncStatus: 'unavailable' as const,
    githubSyncNote: 'GitHub não autenticado neste ambiente; nenhuma atividade simulada.',
  };
}

export function exportProjectHandoff(state: DevStoreState, accountId: string, projectId: string): string | null {
  const project = state.projects.find((p) => p.accountId === accountId && p.id === projectId);
  if (!project) return null;
  const tasks = state.tasks.filter((t) => t.accountId === accountId && t.projectId === projectId);
  const sessions = state.aiSessions.filter((s) => s.accountId === accountId && s.projectId === projectId);
  const latest = sessions[sessions.length - 1];
  return [
    `# Handoff — ${project.name}`,
    `Status: ${project.status} | Stack: ${project.stack.join(', ') || 'N/A'}`,
    `Open tasks: ${tasks.filter((t) => t.status !== 'done').length} | Blocked: ${tasks.filter((t) => t.status === 'blocked').length}`,
    latest ? `Last AI session (${latest.tool}): ${latest.objective}` : 'No AI sessions recorded yet.',
    latest ? `Next action: ${latest.nextAction}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function createDevRouter(dataDir?: string): express.Router {
  const router = express.Router();
  const store = new AtomicJsonStore<DevStoreState>(
    'meta-dev.json',
    () => ({ projects: [], tasks: [], aiSessions: [] }),
    dataDir,
  );

  router.get('/dashboard', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const state = store.read();
    res.json({
      ok: true,
      analytics: computeDevAnalytics(state, accountId),
      projects: state.projects.filter((p) => p.accountId === accountId),
      tasks: state.tasks.filter((t) => t.accountId === accountId),
      aiSessions: state.aiSessions.filter((s) => s.accountId === accountId),
    });
  });

  router.post('/projects', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ ok: false, error: 'name is required' });
    const now = new Date().toISOString();
    const project: DevProject = {
      id: `devp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
      name: name.slice(0, 100),
      description: typeof req.body?.description === 'string' ? req.body.description.slice(0, 300) : '',
      stack: Array.isArray(req.body?.stack) ? req.body.stack.map(String).slice(0, 12) : [],
      repoUrl: typeof req.body?.repoUrl === 'string' ? req.body.repoUrl.trim() : undefined,
      environments: Array.isArray(req.body?.environments) ? req.body.environments.map(String) : ['local'],
      status: 'active',
      clientId: typeof req.body?.clientId === 'string' ? req.body.clientId : undefined,
      createdAt: now,
      updatedAt: now,
    };
    store.update((d) => { d.projects.push(project); });
    return res.status(201).json({ ok: true, project });
  });

  router.post('/tasks', (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    if (!title || !projectId) return res.status(400).json({ ok: false, error: 'projectId and title are required' });
    const task: DevTask = {
      id: `devt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
      projectId,
      title: title.slice(0, 140),
      kind: (['feature', 'bug', 'tech_debt', 'adr', 'release'].includes(req.body?.kind) ? req.body.kind : 'feature') as DevTaskKind,
      status: (['backlog', 'in_progress', 'blocked', 'done'].includes(req.body?.status) ? req.body.status : 'backlog') as DevTaskStatus,
      priority: req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'medium',
      milestone: typeof req.body?.milestone === 'string' ? req.body.milestone : undefined,
      createdAt: new Date().toISOString(),
    };
    store.update((d) => { d.tasks.push(task); });
    return res.status(201).json({ ok: true, task });
  });

  router.post('/ai-sessions', (req, res) => {
    const objective = typeof req.body?.objective === 'string' ? req.body.objective.trim() : '';
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
    if (!objective || !projectId) return res.status(400).json({ ok: false, error: 'projectId and objective are required' });
    const session: DevAiSession = {
      id: `devs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : 'owner',
      projectId,
      tool: (['antigravity', 'codex', 'claude_code', 'ai_studio', 'other'].includes(req.body?.tool) ? req.body.tool : 'antigravity'),
      model: typeof req.body?.model === 'string' ? req.body.model : undefined,
      objective: objective.slice(0, 200),
      handoffSummary: typeof req.body?.handoffSummary === 'string' ? req.body.handoffSummary.slice(0, 600) : '',
      nextAction: typeof req.body?.nextAction === 'string' ? req.body.nextAction.slice(0, 200) : '',
      durationMinutes: Math.max(1, Math.min(Number(req.body?.durationMinutes ?? 30), 600)),
      recordedCostUSD: typeof req.body?.recordedCostUSD === 'number' ? req.body.recordedCostUSD : undefined,
      date: typeof req.body?.date === 'string' ? req.body.date : new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString(),
    };
    store.update((d) => { d.aiSessions.push(session); });
    return res.status(201).json({ ok: true, session });
  });

  router.get('/projects/:id/handoff', (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : 'owner';
    const text = exportProjectHandoff(store.read(), accountId, req.params.id);
    if (!text) return res.status(404).json({ ok: false, error: 'project_not_found' });
    return res.json({ ok: true, handoff: text });
  });

  return router;
}
