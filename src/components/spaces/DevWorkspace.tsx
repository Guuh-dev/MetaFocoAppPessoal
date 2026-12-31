import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Bot,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileText,
  GitBranch,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { META_EASE, ORION_SPRING_SPATIAL } from '../MotionPrimitives';
import {
  createDevAiSession,
  createDevProject,
  createDevTask,
  deleteDevProject,
  deleteDevTask,
  type DevAiSession,
  type DevDashboardResponse,
  type DevProject,
  type DevProjectStatus,
  type DevTask,
  type DevTaskKind,
  type DevTaskStatus,
  formatApiError,
  formatShortDatePt,
  getDevDashboard,
  getDevProjectHandoff,
  getTodayIsoDate,
  pluralizePt,
  updateDevProject,
  updateDevTask,
} from '../../services/v3ApiClient';
import {
  type SpaceWorkspaceProps,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingState,
  WorkspaceShell,
  workspaceInputStyle,
} from './WorkspaceShell';

type DevTab = 'overview' | 'projects' | 'ai_sessions';
type DevSheetMode = 'project' | 'task' | 'session';

const PROJECT_STATUS_LABELS: Record<DevProjectStatus, string> = {
  idea: 'Ideia',
  active: 'Ativo',
  maintenance: 'Manutenção',
  paused: 'Pausado',
  archived: 'Arquivado',
};

const TASK_KIND_LABELS: Record<DevTaskKind, string> = {
  feature: 'Funcionalidade',
  bug: 'Correção',
  tech_debt: 'Dívida técnica',
  adr: 'Decisão de arquitetura',
  release: 'Entrega',
};

const TASK_STATUS_LABELS: Record<DevTaskStatus, string> = {
  backlog: 'Backlog',
  in_progress: 'Em andamento',
  blocked: 'Bloqueado',
  done: 'Concluído',
};

const NEXT_TASK_STATUS: Record<DevTaskStatus, DevTaskStatus> = {
  backlog: 'in_progress',
  in_progress: 'done',
  blocked: 'in_progress',
  done: 'backlog',
};

const AI_TOOL_LABELS: Record<DevAiSession['tool'], string> = {
  antigravity: 'Antigravity',
  codex: 'Codex',
  claude_code: 'Claude Code',
  ai_studio: 'AI Studio',
  other: 'Outra ferramenta',
};

const SHORT_MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export const DevWorkspace: React.FC<SpaceWorkspaceProps> = ({
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [activeTab, setActiveTab] = useState<DevTab>('overview');
  const [activeHeatmapDate, setActiveHeatmapDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<DevDashboardResponse | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [taskKindFilter, setTaskKindFilter] = useState<'all' | DevTaskKind>('all');
  const [handoffText, setHandoffText] = useState<string | null>(null);

  // Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<DevSheetMode>('project');

  // Project form
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projStack, setProjStack] = useState('React, TypeScript, PostgreSQL');
  const [projRepo, setProjRepo] = useState('');

  // Task form
  const [taskProjectId, setTaskProjectId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskKind, setTaskKind] = useState<DevTaskKind>('feature');
  const [taskPriority, setTaskPriority] = useState<'high' | 'medium' | 'low'>('medium');

  // AI Session form
  const [sessProjectId, setSessProjectId] = useState('');
  const [sessTool, setSessTool] = useState<DevAiSession['tool']>('antigravity');
  const [sessModel, setSessModel] = useState('');
  const [sessObjective, setSessObjective] = useState('');
  const [sessHandoff, setSessHandoff] = useState('');
  const [sessNextAction, setSessNextAction] = useState('');
  const [sessDuration, setSessDuration] = useState('45');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDevDashboard();
      setDashboard(data);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível carregar o espaço de desenvolvimento.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const projects = dashboard?.projects ?? [];
  const tasks = dashboard?.tasks ?? [];
  const aiSessions = dashboard?.aiSessions ?? [];
  const analytics = dashboard?.analytics;

  const selectedProject: DevProject | null = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const selectedProjectTasks = useMemo(() => {
    if (!selectedProject) return [];
    return tasks.filter((t) => {
      if (t.projectId !== selectedProject.id) return false;
      if (taskKindFilter !== 'all' && t.kind !== taskKindFilter) return false;
      return true;
    });
  }, [tasks, selectedProject, taskKindFilter]);

  const projectNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) map.set(p.id, p.name);
    return map;
  }, [projects]);

  // 12-week (84-day) real heatmap grid from recorded sessions and completed tasks
  const heatmapCells = useMemo(() => {
    const counts = analytics?.activityHeatmap ?? {};
    const minutesByDate = new Map<string, number>();
    const sessionsByDate = new Map<string, number>();
    for (const s of aiSessions) {
      const iso = s.date.slice(0, 10);
      sessionsByDate.set(iso, (sessionsByDate.get(iso) ?? 0) + 1);
      minutesByDate.set(iso, (minutesByDate.get(iso) ?? 0) + Math.max(0, s.durationMinutes));
    }
    const doneTasksByDate = new Map<string, number>();
    for (const t of tasks) {
      if (t.status === 'done' && t.createdAt) {
        const iso = t.createdAt.slice(0, 10);
        doneTasksByDate.set(iso, (doneTasksByDate.get(iso) ?? 0) + 1);
      }
    }

    const cells: Array<{
      date: string;
      monthLabel: string | null;
      sessions: number;
      minutes: number;
      doneTasks: number;
      score: number;
    }> = [];
    const today = new Date();
    let prevMonth = -1;
    for (let i = 83; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const month = d.getMonth();
      const monthLabel = month !== prevMonth ? SHORT_MONTHS_PT[month] : null;
      prevMonth = month;
      const sessions = Math.max(counts[iso] ?? 0, sessionsByDate.get(iso) ?? 0);
      const minutes = minutesByDate.get(iso) ?? 0;
      const doneTasks = doneTasksByDate.get(iso) ?? 0;
      cells.push({
        date: iso,
        monthLabel,
        sessions,
        minutes,
        doneTasks,
        score: sessions + doneTasks,
      });
    }
    return cells;
  }, [analytics?.activityHeatmap, aiSessions, tasks]);

  const activeHeatmapCell = useMemo(
    () => (activeHeatmapDate ? heatmapCells.find((c) => c.date === activeHeatmapDate) ?? null : null),
    [activeHeatmapDate, heatmapCells],
  );

  const heatmapHasAnyActivity = useMemo(
    () => heatmapCells.some((c) => c.score > 0),
    [heatmapCells],
  );

  const heatmapMonthHeaders = useMemo(
    () =>
      heatmapCells
        .filter((c) => c.monthLabel !== null)
        .map((c) => c.monthLabel as string),
    [heatmapCells],
  );

  const openSheet = (mode: DevSheetMode, defaultProjId?: string) => {
    setFormError(null);
    setSheetMode(mode);
    const fallbackProj = defaultProjId ?? selectedProject?.id ?? projects[0]?.id ?? '';
    if (mode === 'task') {
      setTaskProjectId(fallbackProj);
      setTaskTitle('');
      setTaskKind('feature');
      setTaskPriority('medium');
    } else if (mode === 'session') {
      setSessProjectId(fallbackProj);
      setSessObjective('');
      setSessHandoff('');
      setSessNextAction('');
      setSessDuration('45');
    }
    setSheetOpen(true);
  };

  const handleSheetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (sheetMode === 'project') {
        if (!projName.trim()) {
          setFormError('Informe o nome do projeto.');
          setSubmitting(false);
          return;
        }
        const res = await createDevProject({
          name: projName.trim(),
          description: projDesc.trim(),
          stack: projStack
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          repoUrl: projRepo.trim() || undefined,
        });
        setProjName('');
        setProjDesc('');
        setProjRepo('');
        setSelectedProjectId(res.project.id);
        setFeedback('Projeto criado.');
      } else if (sheetMode === 'task') {
        if (!taskProjectId || !taskTitle.trim()) {
          setFormError('Selecione um projeto e informe o título do item.');
          setSubmitting(false);
          return;
        }
        await createDevTask({
          projectId: taskProjectId,
          title: taskTitle.trim(),
          kind: taskKind,
          priority: taskPriority,
        });
        setTaskTitle('');
        setFeedback('Item adicionado ao backlog.');
      } else if (sheetMode === 'session') {
        const dur = Number(sessDuration);
        if (!sessProjectId || !sessObjective.trim() || !Number.isFinite(dur) || dur <= 0) {
          setFormError('Selecione um projeto, objetivo e duração válida em minutos.');
          setSubmitting(false);
          return;
        }
        await createDevAiSession({
          projectId: sessProjectId,
          tool: sessTool,
          model: sessModel.trim() || undefined,
          objective: sessObjective.trim(),
          handoffSummary: sessHandoff.trim(),
          nextAction: sessNextAction.trim(),
          durationMinutes: Math.round(dur),
          date: getTodayIsoDate(),
        });
        setSessObjective('');
        setSessHandoff('');
        setSessNextAction('');
        setFeedback('Sessão de IA registrada.');
      }
      setSheetOpen(false);
      await loadDashboard();
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível salvar.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCycleTaskStatus = async (task: DevTask) => {
    setError(null);
    try {
      await updateDevTask(task.id, { status: NEXT_TASK_STATUS[task.status] });
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível atualizar o status da tarefa.'));
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setError(null);
    try {
      await deleteDevTask(taskId);
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível remover a tarefa.'));
    }
  };

  const handleChangeProjectStatus = async (project: DevProject, status: DevProjectStatus) => {
    setError(null);
    try {
      await updateDevProject(project.id, { status });
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível atualizar o projeto.'));
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    setError(null);
    try {
      await deleteDevProject(projectId);
      if (selectedProjectId === projectId) {
        setSelectedProjectId(null);
        setHandoffText(null);
      }
      setFeedback('Projeto removido.');
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível remover o projeto.'));
    }
  };

  const handleExportHandoff = async (projectId: string) => {
    setError(null);
    try {
      const res = await getDevProjectHandoff(projectId);
      setHandoffText(res.handoff);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível gerar o resumo de continuidade.'));
    }
  };

  const handleCopyHandoff = async () => {
    if (!handoffText) return;
    try {
      await navigator.clipboard.writeText(handoffText);
      setFeedback('Handoff copiado para a área de transferência.');
    } catch {
      setFeedback('Selecione e copie o texto exibido acima.');
    }
  };

  const tabs: Array<{ id: DevTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Visão geral' },
    { id: 'projects', label: 'Projetos', count: projects.length },
    { id: 'ai_sessions', label: 'Sessões IA', count: aiSessions.length },
  ];

  const primaryActionLabel =
    activeTab === 'ai_sessions' ? 'Nova sessão IA' : 'Novo projeto';

  const handlePrimaryCta = () => {
    if (activeTab === 'ai_sessions') openSheet('session');
    else openSheet('project');
  };

  return (
    <WorkspaceShell
      spaceId="dev"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBack={onBack}
      onClose={onClose}
      onSelectSpace={onSelectSpace}
      favoriteSpaces={favoriteSpaces}
      onToggleFavorite={onToggleFavorite}
      onRefresh={() => void loadDashboard()}
      loading={loading}
      primaryAction={
        <button
          type="button"
          data-testid="dev-primary-cta"
          aria-label={primaryActionLabel}
          title={primaryActionLabel}
          onClick={handlePrimaryCta}
          className="meta-glass-pill inline-flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[36px] rounded-full text-xs font-medium transition-transform active:scale-[0.97] hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Plus size={14} />
          <span className="hidden sm:inline">{primaryActionLabel}</span>
        </button>
      }
      sheetOpen={sheetOpen}
      sheetTitle={
        sheetMode === 'project'
          ? 'Novo projeto'
          : sheetMode === 'task'
            ? 'Novo item no projeto'
            : 'Registrar sessão com IA'
      }
      onCloseSheet={() => setSheetOpen(false)}
      sheetContent={
        <form onSubmit={handleSheetSubmit} className="space-y-3.5">
          {formError && <WorkspaceErrorBanner message={formError} />}

          {sheetMode === 'project' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Nome do projeto
                </label>
                <input
                  required
                  placeholder="Ex: API de Pagamentos, META App"
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Descrição curta
                </label>
                <textarea
                  rows={2}
                  placeholder="Objetivo principal do projeto..."
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  style={{ ...workspaceInputStyle, minHeight: '72px' }}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Tecnologias (separadas por vírgula)
                </label>
                <input
                  value={projStack}
                  onChange={(e) => setProjStack(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Repositório (opcional)
                </label>
                <input
                  placeholder="https://github.com/usuario/projeto"
                  value={projRepo}
                  onChange={(e) => setProjRepo(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
            </>
          )}

          {sheetMode === 'task' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Projeto
                </label>
                <select
                  required
                  value={taskProjectId}
                  onChange={(e) => setTaskProjectId(e.target.value)}
                  style={workspaceInputStyle}
                >
                  <option value="">Selecione um projeto</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Título
                </label>
                <input
                  required
                  placeholder="Ex: Corrigir validação de sessão"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Tipo
                  </label>
                  <select
                    value={taskKind}
                    onChange={(e) => setTaskKind(e.target.value as DevTaskKind)}
                    style={workspaceInputStyle}
                  >
                    {(Object.keys(TASK_KIND_LABELS) as DevTaskKind[]).map((k) => (
                      <option key={k} value={k}>
                        {TASK_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Prioridade
                  </label>
                  <select
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value as 'high' | 'medium' | 'low')}
                    style={workspaceInputStyle}
                  >
                    <option value="high">Alta</option>
                    <option value="medium">Média</option>
                    <option value="low">Baixa</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {sheetMode === 'session' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Projeto
                </label>
                <select
                  required
                  value={sessProjectId}
                  onChange={(e) => setSessProjectId(e.target.value)}
                  style={workspaceInputStyle}
                >
                  <option value="">Selecione um projeto</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Ferramenta
                  </label>
                  <select
                    value={sessTool}
                    onChange={(e) => setSessTool(e.target.value as DevAiSession['tool'])}
                    style={workspaceInputStyle}
                  >
                    {(Object.keys(AI_TOOL_LABELS) as DevAiSession['tool'][]).map((t) => (
                      <option key={t} value={t}>
                        {AI_TOOL_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Duração (minutos)
                  </label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={600}
                    value={sessDuration}
                    onChange={(e) => setSessDuration(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Modelo utilizado (opcional)
                </label>
                <input
                  placeholder="Ex: Gemini 2.5 Pro, Claude Sonnet"
                  value={sessModel}
                  onChange={(e) => setSessModel(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Objetivo da sessão
                </label>
                <input
                  required
                  placeholder="Ex: Implementar persistência em banco"
                  value={sessObjective}
                  onChange={(e) => setSessObjective(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Resumo para continuidade
                </label>
                <textarea
                  rows={2}
                  placeholder="O que foi concluído e o que ficou pendente..."
                  value={sessHandoff}
                  onChange={(e) => setSessHandoff(e.target.value)}
                  style={{ ...workspaceInputStyle, minHeight: '72px' }}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Próxima ação
                </label>
                <input
                  placeholder="Ex: Rodar testes de integração"
                  value={sessNextAction}
                  onChange={(e) => setSessNextAction(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-full text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {submitting ? 'Salvando...' : 'Salvar'}
          </button>
        </form>
      }
    >
      {error && <WorkspaceErrorBanner message={error} onRetry={() => void loadDashboard()} />}

      {feedback && (
        <div
          className="px-4 py-2.5 rounded-2xl text-xs flex items-center justify-between"
          style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}
        >
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-semibold ml-3">
            Fechar
          </button>
        </div>
      )}

      {loading && !dashboard ? (
        <WorkspaceLoadingState label="Carregando projetos e sessões..." />
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Metrics Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="meta-glass-card-hero p-5">
                  <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Projetos ativos
                  </span>
                  <p
                    className="text-3xl font-normal tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {analytics?.activeProjects ?? 0}
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {pluralizePt(analytics?.totalProjects ?? 0, 'no total', 'no total')}
                  </p>
                </div>

                <div className="meta-glass-card p-5">
                  <span className="text-xs font-medium" style={{ color: 'var(--pastel-sage-fg)' }}>
                    Itens concluídos
                  </span>
                  <p
                    className="text-3xl font-normal tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {analytics?.doneTasks ?? 0}
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {pluralizePt(analytics?.resolvedBugs ?? 0, 'correção entregue', 'correções entregues')}
                  </p>
                </div>

                <div className="meta-glass-card p-5">
                  <span className="text-xs font-medium" style={{ color: 'var(--pastel-amber-fg)' }}>
                    Dívida técnica aberta
                  </span>
                  <p
                    className="text-3xl font-normal tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {analytics?.openTechDebt ?? 0}
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {pluralizePt(analytics?.blockedTasks ?? 0, 'item bloqueado', 'itens bloqueados')}
                  </p>
                </div>

                <div className="meta-glass-card p-5">
                  <span className="text-xs font-medium" style={{ color: 'var(--pastel-slate-fg)' }}>
                    Tempo registrado
                  </span>
                  <p
                    className="text-3xl font-normal tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {analytics?.totalDevMinutes ?? 0} min
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {pluralizePt(analytics?.totalAiSessions ?? 0, 'sessão registrada', 'sessões registradas')}
                  </p>
                </div>
              </div>

              {/* Real Activity Heatmap — GitHub / Linear inspired */}
              <section className="meta-glass-card p-5 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Mapa de atividade (últimos 84 dias)</h2>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Destaque exclusivo para dias com sessões registradas ou itens concluídos.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span>Menos</span>
                    <div className="flex items-center gap-1" aria-hidden="true">
                      {[0, 0.35, 0.65, 1].map((alpha, i) => (
                        <span
                          key={i}
                          className="w-2.5 h-2.5 rounded-[3px]"
                          style={{
                            backgroundColor: alpha === 0 ? 'var(--bg-card-soft)' : 'var(--accent)',
                            opacity: alpha === 0 ? 1 : alpha,
                            border: '1px solid var(--border-subtle)',
                          }}
                        />
                      ))}
                    </div>
                    <span>Mais</span>
                  </div>
                </div>

                {/* Month strip */}
                <div
                  className="flex items-center justify-between text-[10px] uppercase tracking-wider px-0.5"
                  style={{ color: 'var(--text-muted)' }}
                  aria-hidden="true"
                >
                  {heatmapMonthHeaders.map((m, idx) => (
                    <span key={`${m}-${idx}`}>{m}</span>
                  ))}
                </div>

                <div
                  className="grid grid-cols-12 sm:grid-cols-[repeat(21,minmax(0,1fr))] gap-1.5"
                  onMouseLeave={() => setActiveHeatmapDate(null)}
                >
                  {heatmapCells.map((cell) => {
                    const opacity =
                      cell.score === 0 ? 1 : cell.score === 1 ? 0.42 : cell.score === 2 ? 0.72 : 1;
                    const isFocused = activeHeatmapDate === cell.date;
                    const labelParts: string[] = [];
                    if (cell.sessions > 0) {
                      labelParts.push(
                        `${pluralizePt(cell.sessions, 'sessão', 'sessões')}${cell.minutes > 0 ? ` (${cell.minutes} min)` : ''}`,
                      );
                    }
                    if (cell.doneTasks > 0) {
                      labelParts.push(pluralizePt(cell.doneTasks, 'item concluído', 'itens concluídos'));
                    }
                    const summaryText = labelParts.length > 0 ? labelParts.join(' · ') : 'Sem registros';

                    return (
                      <button
                        key={cell.date}
                        type="button"
                        onMouseEnter={() => setActiveHeatmapDate(cell.date)}
                        onFocus={() => setActiveHeatmapDate(cell.date)}
                        onBlur={() => setActiveHeatmapDate((curr) => (curr === cell.date ? null : curr))}
                        onClick={() => setActiveHeatmapDate((curr) => (curr === cell.date ? null : cell.date))}
                        aria-label={`${formatShortDatePt(cell.date)}: ${summaryText}`}
                        className="aspect-square rounded-[4px] transition-transform focus:outline-none active:scale-95"
                        style={{
                          backgroundColor:
                            cell.score > 0 ? 'var(--accent)' : 'var(--bg-card-soft)',
                          opacity,
                          border: isFocused
                            ? '1.5px solid var(--text-primary)'
                            : '1px solid var(--border-subtle)',
                          transform: isFocused && !prefersReducedMotion ? 'scale(1.14)' : 'scale(1)',
                        }}
                      />
                    );
                  })}
                </div>

                {/* Live hover/focus/tap tooltip readout */}
                <div className="min-h-[30px] flex items-center justify-between gap-2 text-xs tabular-nums">
                  {activeHeatmapCell ? (
                    <div
                      role="status"
                      aria-live="polite"
                      className="px-3 py-1.5 rounded-xl flex flex-wrap items-center gap-x-2.5 gap-y-0.5"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <span className="font-semibold">{formatShortDatePt(activeHeatmapCell.date)}</span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {activeHeatmapCell.sessions > 0
                          ? `${pluralizePt(activeHeatmapCell.sessions, 'sessão', 'sessões')}${activeHeatmapCell.minutes > 0 ? ` · ${activeHeatmapCell.minutes} min` : ''}`
                          : '0 sessões'}
                        {activeHeatmapCell.doneTasks > 0
                          ? ` · ${pluralizePt(activeHeatmapCell.doneTasks, 'item concluído', 'itens concluídos')}`
                          : ''}
                      </span>
                    </div>
                  ) : (
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {heatmapHasAnyActivity
                        ? 'Passe o cursor ou toque em um dia para ver os detalhes.'
                        : 'Nenhuma atividade registrada ainda. O mapa será preenchido conforme você registrar sessões ou concluir itens.'}
                    </span>
                  )}
                  <span className="text-[11px] shrink-0" style={{ color: 'var(--text-secondary)' }}>
                    {pluralizePt(aiSessions.length, 'sessão', 'sessões')}
                  </span>
                </div>
              </section>

              {/* Honest GitHub Status */}
              <section className="meta-glass-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span
                    className="w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                  >
                    <GitBranch size={17} />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold">Sincronização com GitHub</h2>
                    <p className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {analytics?.githubSyncNote ||
                        'GitHub não conectado neste ambiente. Nenhum commit, PR ou status de CI é simulado.'}
                    </p>
                  </div>
                </div>
                <span
                  className="text-xs font-medium px-3 py-1 rounded-full self-start sm:self-center shrink-0"
                  style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
                >
                  Desconectado
                </span>
              </section>
            </div>
          )}

          {activeTab === 'projects' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className={`${selectedProject ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-3`}>
                {projects.length === 0 ? (
                  <WorkspaceEmptyState
                    title="Nenhum projeto cadastrado"
                    description="Crie projetos para centralizar stack, backlog, correções, dívida técnica e resumos de continuidade."
                    actionLabel="Criar primeiro projeto"
                    onAction={() => openSheet('project')}
                  />
                ) : (
                  <div className="meta-glass-card overflow-hidden">
                    <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {projects.map((p) => {
                        const openCount = tasks.filter((t) => t.projectId === p.id && t.status !== 'done').length;
                        const isSelected = selectedProject?.id === p.id;
                        return (
                          <li key={p.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedProjectId(p.id);
                                setHandoffText(null);
                              }}
                              className="w-full px-5 py-4 text-left transition-colors active:scale-[0.995] space-y-2"
                              style={{
                                backgroundColor: isSelected ? 'var(--accent-soft)' : 'transparent',
                              }}
                            >
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{
                                      backgroundColor:
                                        p.status === 'active'
                                          ? 'var(--pastel-sage-fg)'
                                          : p.status === 'paused'
                                            ? 'var(--pastel-amber-fg)'
                                            : 'var(--text-muted)',
                                    }}
                                  />
                                  <p className="text-sm font-semibold truncate">{p.name}</p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                                    style={{
                                      backgroundColor:
                                        p.status === 'active'
                                          ? 'var(--pastel-sage-bg)'
                                          : 'var(--bg-card-soft)',
                                      color:
                                        p.status === 'active'
                                          ? 'var(--pastel-sage-fg)'
                                          : 'var(--text-secondary)',
                                    }}
                                  >
                                    {PROJECT_STATUS_LABELS[p.status]}
                                  </span>
                                  <ChevronRight
                                    size={14}
                                    style={{
                                      color: isSelected ? 'var(--accent)' : 'var(--text-muted)',
                                    }}
                                  />
                                </div>
                              </div>

                              {p.description && (
                                <p className="text-xs line-clamp-1 pl-[18px]" style={{ color: 'var(--text-secondary)' }}>
                                  {p.description}
                                </p>
                              )}

                              <div className="flex flex-wrap items-center justify-between gap-2 pl-[18px]">
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  {p.stack.length > 0 ? (
                                    p.stack.slice(0, 4).map((tech) => (
                                      <span
                                        key={tech}
                                        className="text-[10px] font-medium px-2 py-0.5 rounded-md"
                                        style={{
                                          backgroundColor: 'var(--bg-card-soft)',
                                          color: 'var(--text-secondary)',
                                          border: '1px solid var(--border-subtle)',
                                        }}
                                      >
                                        {tech}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                      Sem stack informada
                                    </span>
                                  )}
                                </div>
                                <span
                                  className="text-[11px] tabular-nums shrink-0"
                                  style={{ color: openCount > 0 ? 'var(--accent)' : 'var(--text-muted)' }}
                                >
                                  {pluralizePt(openCount, 'item aberto', 'itens abertos')}
                                </span>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>

              {/* Project Detail Panel */}
              <AnimatePresence mode="wait">
                {selectedProject && (
                  <motion.section
                    key={selectedProject.id}
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0, y: 4 }}
                    transition={prefersReducedMotion ? { duration: 0.06 } : ORION_SPRING_SPATIAL}
                    aria-label={`Detalhes de ${selectedProject.name}`}
                    className="meta-glass-card lg:col-span-7 p-5 space-y-4 self-start"
                  >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2
                        className="text-xl font-normal tracking-tight truncate"
                        style={{ fontFamily: 'var(--font-editorial)' }}
                      >
                        {selectedProject.name}
                      </h2>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        {selectedProject.stack.join(' · ') || 'Projeto pessoal'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        aria-label="Status do projeto"
                        value={selectedProject.status}
                        onChange={(e) =>
                          void handleChangeProjectStatus(
                            selectedProject,
                            e.target.value as DevProjectStatus,
                          )
                        }
                        className="px-2.5 py-1.5 rounded-full text-xs"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          color: 'var(--text-primary)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        {(Object.keys(PROJECT_STATUS_LABELS) as DevProjectStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {PROJECT_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        aria-label="Excluir projeto"
                        onClick={() => void handleDeleteProject(selectedProject.id)}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-full"
                        style={{
                          backgroundColor: 'var(--pastel-rose-bg)',
                          color: 'var(--pastel-rose-fg)',
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                      <button
                        type="button"
                        aria-label="Fechar detalhes"
                        onClick={() => setSelectedProjectId(null)}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-full"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openSheet('task', selectedProject.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-full text-xs font-medium"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      <Plus size={13} /> Novo item
                    </button>
                    <button
                      type="button"
                      onClick={() => openSheet('session', selectedProject.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-full text-xs font-medium"
                      style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
                    >
                      <Bot size={13} /> Registrar sessão IA
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportHandoff(selectedProject.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-full text-xs font-medium"
                      style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--accent)' }}
                    >
                      <FileText size={13} /> Exportar handoff
                    </button>
                  </div>

                  <AnimatePresence initial={false}>
                    {handoffText && (
                      <motion.div
                        key="handoff-box"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                        transition={{ duration: prefersReducedMotion ? 0.06 : 0.18, ease: META_EASE }}
                        className="p-4 rounded-2xl space-y-2"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold">Resumo de continuidade</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyHandoff()}
                            className="inline-flex items-center gap-1 text-xs font-medium"
                            style={{ color: 'var(--accent)' }}
                          >
                            <Copy size={12} /> Copiar
                          </button>
                        </div>
                        <pre className="text-xs whitespace-pre-wrap font-mono leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {handoffText}
                        </pre>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Kind Filters */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    {(
                      [
                        { id: 'all', label: 'Todos' },
                        { id: 'feature', label: 'Funcionalidades' },
                        { id: 'bug', label: 'Correções' },
                        { id: 'tech_debt', label: 'Dívida técnica' },
                        { id: 'adr', label: 'Decisões' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setTaskKindFilter(f.id)}
                        className="px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap"
                        style={{
                          backgroundColor:
                            taskKindFilter === f.id ? 'var(--accent-soft)' : 'var(--bg-card-soft)',
                          color:
                            taskKindFilter === f.id ? 'var(--accent)' : 'var(--text-secondary)',
                        }}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {/* Backlog / Issues / Tech Debt List */}
                  {selectedProjectTasks.length === 0 ? (
                    <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                      Nenhum item cadastrado neste filtro.
                    </p>
                  ) : (
                    <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {selectedProjectTasks.map((t) => (
                        <li key={t.id} className="py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <button
                              type="button"
                              aria-label={`Avançar status de ${t.title}`}
                              onClick={() => void handleCycleTaskStatus(t)}
                              className="shrink-0"
                              style={{
                                color:
                                  t.status === 'done'
                                    ? 'var(--pastel-sage-fg)'
                                    : t.status === 'blocked'
                                      ? 'var(--pastel-rose-fg)'
                                      : 'var(--text-muted)',
                              }}
                            >
                              <CheckCircle2 size={17} />
                            </button>
                            <div className="min-w-0">
                              <p
                                className={`text-sm font-medium truncate ${
                                  t.status === 'done' ? 'line-through opacity-65' : ''
                                }`}
                              >
                                {t.title}
                              </p>
                              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {TASK_KIND_LABELS[t.kind]} · {TASK_STATUS_LABELS[t.status]}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label={`Excluir ${t.title}`}
                            onClick={() => void handleDeleteTask(t.id)}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  </motion.section>
                )}
              </AnimatePresence>
            </div>
          )}

          {activeTab === 'ai_sessions' && (
            <div className="space-y-4">
              {aiSessions.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhuma sessão com IA registrada"
                  description="Registre sessões de trabalho com ferramentas de IA para manter continuidade, decisões e próximos passos claros."
                  actionLabel={projects.length > 0 ? 'Registrar sessão IA' : 'Criar projeto primeiro'}
                  onAction={() => openSheet(projects.length > 0 ? 'session' : 'project')}
                />
              ) : (
                <div className="space-y-3">
                  {[...aiSessions].reverse().map((s) => (
                    <div key={s.id} className="meta-glass-card p-5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                            style={{
                              backgroundColor: 'var(--pastel-slate-bg)',
                              color: 'var(--pastel-slate-fg)',
                            }}
                          >
                            {AI_TOOL_LABELS[s.tool]}
                          </span>
                          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                            {projectNameMap.get(s.projectId) ?? 'Projeto'}
                            {s.model ? ` · ${s.model}` : ''}
                          </span>
                        </div>
                        <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {s.durationMinutes} min · {formatShortDatePt(s.date)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold">{s.objective}</p>
                      {s.handoffSummary && (
                        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {s.handoffSummary}
                        </p>
                      )}
                      {s.nextAction && (
                        <p className="text-xs font-medium" style={{ color: 'var(--accent)' }}>
                          Próxima ação: {s.nextAction}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </WorkspaceShell>
  );
};
