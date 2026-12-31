import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BookOpen,
  Calculator,
  Clock,
  Layers,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { AnimatedProgressBar } from '../DesignSystem';
import { META_EASE, ORION_SPRING_SPATIAL, SPRING_SNAPPY } from '../MotionPrimitives';
import {
  calculateStudyGradeAverage,
  checkStudySessionConflict,
  createStudyFlashcard,
  createStudySession,
  createStudySubject,
  deleteStudyFlashcard,
  deleteStudySubject,
  formatApiError,
  getStudyDashboard,
  getTodayIsoDate,
  type GradeEntry,
  type GradePolicy,
  pluralizePt,
  reviewStudyFlashcard,
  type StudyDashboardResponse,
  type StudyFlashcard,
} from '../../services/v3ApiClient';
import {
  type SpaceWorkspaceProps,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingState,
  WorkspaceShell,
  workspaceInputStyle,
} from './WorkspaceShell';

type StudyTab = 'today' | 'subjects' | 'reviews';
type StudySheetMode = 'subject' | 'flashcard' | 'session';

const GRADE_POLICY_LABELS: Record<GradePolicy, string> = {
  weighted_average: 'Média ponderada',
  arithmetic_average: 'Média aritmética',
  sum_points: 'Soma de pontos',
};

export const StudyWorkspace: React.FC<SpaceWorkspaceProps> = ({
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<StudyTab>('today');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<StudyDashboardResponse | null>(null);

  // Review state
  const [cardFlipped, setCardFlipped] = useState(false);
  const [reviewingCardId, setReviewingCardId] = useState<string | null>(null);
  const [lastSelectedQuality, setLastSelectedQuality] = useState<1 | 3 | 4 | 5 | null>(null);

  // Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<StudySheetMode>('subject');

  // Subject form
  const [subjName, setSubjName] = useState('');
  const [subjCourse, setSubjCourse] = useState('');
  const [subjPassing, setSubjPassing] = useState('6');
  const [subjGoalMinutes, setSubjGoalMinutes] = useState('180');
  const [subjPolicy, setSubjPolicy] = useState<GradePolicy>('weighted_average');

  // Flashcard form
  const [cardSubjectId, setCardSubjectId] = useState('general');
  const [cardDeck, setCardDeck] = useState('Geral');
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');

  // Session form
  const [sessSubjectId, setSessSubjectId] = useState('general');
  const [sessDate, setSessDate] = useState(getTodayIsoDate());
  const [sessStart, setSessStart] = useState('19:00');
  const [sessEnd, setSessEnd] = useState('20:00');
  const [sessConflictWarning, setSessConflictWarning] = useState<string | null>(null);

  // Grade calculator state
  const [calcPolicy, setCalcPolicy] = useState<GradePolicy>('weighted_average');
  const [calcPassing, setCalcPassing] = useState('6');
  const [calcEntries, setCalcEntries] = useState<GradeEntry[]>([
    { id: 'g1', label: 'Prova 1', score: 7.5, weight: 2 },
    { id: 'g2', label: 'Trabalho', score: 8.5, weight: 1 },
  ]);
  const [calcResult, setCalcResult] = useState<{
    average: number | null;
    status: 'approved' | 'at_risk' | 'no_data';
    totalWeight: number;
  } | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getStudyDashboard();
      setDashboard(data);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível carregar seus estudos.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const subjects = dashboard?.subjects ?? [];
  const flashcards = dashboard?.flashcards ?? [];

  const dueCards = useMemo(() => {
    const now = Date.now();
    return flashcards
      .filter((c) => {
        const ts = Date.parse(c.nextReviewAt);
        return Number.isNaN(ts) || ts <= now;
      })
      .sort((a, b) => a.nextReviewAt.localeCompare(b.nextReviewAt));
  }, [flashcards]);

  const activeReviewCard: StudyFlashcard | null = dueCards[0] ?? flashcards[0] ?? null;
  const isReviewingDueCard = dueCards.length > 0;

  const subjectNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of subjects) map.set(s.id, s.name);
    return map;
  }, [subjects]);

  const openSheet = (mode: StudySheetMode) => {
    setFormError(null);
    setSessConflictWarning(null);
    setSheetMode(mode);
    if (mode === 'flashcard') {
      setCardSubjectId(subjects[0]?.id ?? 'general');
      setCardDeck(subjects[0]?.name ?? 'Geral');
      setCardFront('');
      setCardBack('');
    } else if (mode === 'session') {
      setSessSubjectId(subjects[0]?.id ?? 'general');
      setSessDate(getTodayIsoDate());
    }
    setSheetOpen(true);
  };

  const parseTimeToMinutes = (hhmm: string): number => {
    const [h, m] = hhmm.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
    return h * 60 + m;
  };

  const handleSheetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);

    try {
      if (sheetMode === 'subject') {
        if (!subjName.trim()) {
          setFormError('Informe o nome da disciplina.');
          setSubmitting(false);
          return;
        }
        await createStudySubject({
          name: subjName.trim(),
          course: subjCourse.trim() || undefined,
          gradePolicy: subjPolicy,
          passingGrade: Number(subjPassing.replace(',', '.')) || 6,
          weeklyMinutesGoal: Math.max(30, Number(subjGoalMinutes) || 180),
        });
        setSubjName('');
        setSubjCourse('');
        setFeedback('Disciplina adicionada.');
      } else if (sheetMode === 'flashcard') {
        if (!cardFront.trim() || !cardBack.trim()) {
          setFormError('Preencha a frente e o verso do cartão.');
          setSubmitting(false);
          return;
        }
        await createStudyFlashcard({
          subjectId: cardSubjectId,
          deck: cardDeck.trim() || 'Geral',
          front: cardFront.trim(),
          back: cardBack.trim(),
        });
        setCardFront('');
        setCardBack('');
        setFeedback('Cartão criado para revisão.');
      } else if (sheetMode === 'session') {
        const startMinute = parseTimeToMinutes(sessStart);
        const endMinute = parseTimeToMinutes(sessEnd);
        if (endMinute <= startMinute) {
          setFormError('O horário final deve ser posterior ao horário inicial.');
          setSubmitting(false);
          return;
        }
        const check = await checkStudySessionConflict({
          date: sessDate,
          startMinute,
          endMinute,
        });
        if (check.hasConflict && !sessConflictWarning) {
          setSessConflictWarning(
            'Existe outro bloco de estudo nesse horário. Confirme novamente se deseja registrar mesmo assim.',
          );
          setSubmitting(false);
          return;
        }
        await createStudySession({
          subjectId: sessSubjectId,
          date: sessDate,
          startMinute,
          endMinute,
          completed: true,
        });
        setSessConflictWarning(null);
        setFeedback('Sessão de estudo registrada.');
      }

      setSheetOpen(false);
      await loadDashboard();
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível salvar.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteSubject = async (id: string) => {
    setError(null);
    try {
      await deleteStudySubject(id);
      setFeedback('Disciplina removida.');
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível remover a disciplina.'));
    }
  };

  const handleDeleteFlashcard = async (id: string) => {
    setError(null);
    try {
      await deleteStudyFlashcard(id);
      setFeedback('Cartão removido.');
      setCardFlipped(false);
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível remover o cartão.'));
    }
  };

  const handleReviewCard = async (card: StudyFlashcard, quality: 1 | 3 | 4 | 5) => {
    setReviewingCardId(card.id);
    setLastSelectedQuality(quality);
    setError(null);
    try {
      const res = await reviewStudyFlashcard(card, quality);
      setCardFlipped(false);
      const label =
        quality === 1
          ? 'Vamos reforçar'
          : quality === 3
            ? 'Revisão mais próxima'
            : quality === 4
              ? 'Bom ritmo'
              : 'Excelente retenção';
      setFeedback(
        `${label}. Próxima revisão em ${pluralizePt(res.card.intervalDays, 'dia', 'dias')}.`,
      );
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível registrar a revisão.'));
    } finally {
      setReviewingCardId(null);
      setLastSelectedQuality(null);
    }
  };

  const handleCalculateGrades = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await calculateStudyGradeAverage({
        entries: calcEntries,
        policy: calcPolicy,
        passingGrade: Number(calcPassing.replace(',', '.')) || 6,
      });
      setCalcResult(res.result);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível calcular a média.'));
    }
  };

  const retentionPercent =
    dashboard?.retention.retentionRate !== null && dashboard?.retention.retentionRate !== undefined
      ? `${Math.round(dashboard.retention.retentionRate * 100)}%`
      : '—';

  const tabs: Array<{ id: StudyTab; label: string; count?: number }> = [
    { id: 'today', label: 'Hoje' },
    { id: 'subjects', label: 'Disciplinas', count: subjects.length },
    { id: 'reviews', label: 'Revisões', count: dueCards.length },
  ];

  const primaryActionLabel =
    activeTab === 'reviews'
      ? 'Novo cartão'
      : activeTab === 'subjects'
        ? 'Nova disciplina'
        : 'Registrar sessão';

  const handlePrimaryCta = () => {
    if (activeTab === 'reviews') openSheet('flashcard');
    else if (activeTab === 'subjects') openSheet('subject');
    else openSheet('session');
  };

  return (
    <WorkspaceShell
      spaceId="study"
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
          data-testid="study-primary-cta"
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
        sheetMode === 'subject'
          ? 'Nova disciplina'
          : sheetMode === 'flashcard'
            ? 'Novo cartão de revisão'
            : 'Registrar sessão de estudo'
      }
      onCloseSheet={() => setSheetOpen(false)}
      sheetContent={
        <form onSubmit={handleSheetSubmit} className="space-y-3.5">
          {formError && <WorkspaceErrorBanner message={formError} />}
          {sessConflictWarning && (
            <div
              className="p-3 rounded-xl text-xs"
              style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
            >
              {sessConflictWarning}
            </div>
          )}

          {sheetMode === 'subject' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Nome da disciplina
                </label>
                <input
                  required
                  placeholder="Ex: Estruturas de Dados, Cálculo I"
                  value={subjName}
                  onChange={(e) => setSubjName(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Curso ou trilha (opcional)
                </label>
                <input
                  placeholder="Ex: Ciência da Computação"
                  value={subjCourse}
                  onChange={(e) => setSubjCourse(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Média para aprovação
                  </label>
                  <input
                    inputMode="decimal"
                    value={subjPassing}
                    onChange={(e) => setSubjPassing(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Meta semanal (min)
                  </label>
                  <input
                    type="number"
                    min={30}
                    step={15}
                    value={subjGoalMinutes}
                    onChange={(e) => setSubjGoalMinutes(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Critério de avaliação
                </label>
                <select
                  value={subjPolicy}
                  onChange={(e) => setSubjPolicy(e.target.value as GradePolicy)}
                  style={workspaceInputStyle}
                >
                  {(Object.keys(GRADE_POLICY_LABELS) as GradePolicy[]).map((p) => (
                    <option key={p} value={p}>
                      {GRADE_POLICY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {sheetMode === 'flashcard' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Disciplina
                  </label>
                  <select
                    value={cardSubjectId}
                    onChange={(e) => {
                      setCardSubjectId(e.target.value);
                      const matched = subjects.find((s) => s.id === e.target.value);
                      if (matched) setCardDeck(matched.name);
                    }}
                    style={workspaceInputStyle}
                  >
                    <option value="general">Geral</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Baralho
                  </label>
                  <input
                    placeholder="Ex: Revisão final"
                    value={cardDeck}
                    onChange={(e) => setCardDeck(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Pergunta (frente)
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="Qual conceito você quer memorizar?"
                  value={cardFront}
                  onChange={(e) => setCardFront(e.target.value)}
                  style={{ ...workspaceInputStyle, minHeight: '88px' }}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Resposta (verso)
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="Escreva a resposta clara e objetiva..."
                  value={cardBack}
                  onChange={(e) => setCardBack(e.target.value)}
                  style={{ ...workspaceInputStyle, minHeight: '88px' }}
                />
              </div>
            </>
          )}

          {sheetMode === 'session' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Disciplina
                </label>
                <select
                  value={sessSubjectId}
                  onChange={(e) => setSessSubjectId(e.target.value)}
                  style={workspaceInputStyle}
                >
                  <option value="general">Estudo geral</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Data
                </label>
                <input
                  type="date"
                  value={sessDate}
                  onChange={(e) => setSessDate(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Início
                  </label>
                  <input
                    type="time"
                    value={sessStart}
                    onChange={(e) => setSessStart(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Término
                  </label>
                  <input
                    type="time"
                    value={sessEnd}
                    onChange={(e) => setSessEnd(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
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
        <WorkspaceLoadingState label="Carregando ambiente de estudos..." />
      ) : (
        <>
          {activeTab === 'today' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="meta-glass-card-hero p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Revisões para hoje
                    </span>
                    <Layers size={15} style={{ color: 'var(--accent)' }} />
                  </div>
                  <p
                    className="text-3xl font-normal tracking-tight tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {dueCards.length}
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {pluralizePt(flashcards.length, 'cartão no total', 'cartões no total')}
                  </p>
                </div>

                <div className="meta-glass-card p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Tempo concluído
                    </span>
                    <Clock size={15} style={{ color: 'var(--pastel-slate-fg)' }} />
                  </div>
                  <p
                    className="text-3xl font-normal tracking-tight tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {dashboard?.completedMinutes ?? 0} min
                  </p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                    Somatório real das sessões concluídas
                  </p>
                </div>

                <div className="meta-glass-card p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Taxa de retenção
                    </span>
                    <BookOpen size={15} style={{ color: 'var(--pastel-lavender-fg)' }} />
                  </div>
                  <p
                    className="text-3xl font-normal tracking-tight tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {retentionPercent}
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {(dashboard?.retention.reviewedCards ?? 0) === 0
                      ? 'Disponível após a primeira revisão'
                      : pluralizePt(
                          dashboard?.retention.reviewedCards ?? 0,
                          'cartão revisado',
                          'cartões revisados',
                        )}
                  </p>
                </div>
              </div>

              <div className="meta-glass-card p-6 space-y-3">
                <h2
                  className="text-lg font-normal tracking-tight"
                  style={{ fontFamily: 'var(--font-editorial)' }}
                >
                  Próximo passo de foco
                </h2>
                {dueCards.length > 0 ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                      Você tem{' '}
                      <strong>
                        {pluralizePt(dueCards.length, 'cartão pronto', 'cartões prontos')}
                      </strong>{' '}
                      para revisão espaçada agora.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('reviews')}
                      className="px-4 min-h-[44px] rounded-full text-xs font-medium shrink-0"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      Iniciar revisões
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                      Nenhuma revisão vencida no momento. Cadastre disciplinas, cartões ou registre um bloco de estudo.
                    </p>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openSheet('subject')}
                        className="px-4 min-h-[44px] rounded-full text-xs font-medium"
                        style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
                      >
                        Nova disciplina
                      </button>
                      <button
                        type="button"
                        onClick={() => openSheet('flashcard')}
                        className="px-4 min-h-[44px] rounded-full text-xs font-medium"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        Criar cartão
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'subjects' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Subjects List */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Suas disciplinas</h2>
                  <button
                    type="button"
                    onClick={() => openSheet('subject')}
                    className="text-xs font-medium"
                    style={{ color: 'var(--accent)' }}
                  >
                    + Adicionar
                  </button>
                </div>

                {subjects.length === 0 ? (
                  <WorkspaceEmptyState
                    title="Nenhuma disciplina cadastrada"
                    description="Organize matérias, cursos ou trilhas técnicas com média de aprovação e meta semanal."
                    actionLabel="Adicionar disciplina"
                    onAction={() => openSheet('subject')}
                  />
                ) : (
                  <div className="space-y-2.5">
                    {subjects.map((s) => (
                      <div
                        key={s.id}
                        className="meta-glass-card p-4 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">{s.name}</p>
                          <p className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {s.course ? `${s.course} · ` : ''}
                            {GRADE_POLICY_LABELS[s.gradePolicy]} · Média ≥ {s.passingGrade} · Meta{' '}
                            {s.weeklyMinutesGoal} min/sem
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Excluir disciplina ${s.name}`}
                          onClick={() => void handleDeleteSubject(s.id)}
                          className="inline-flex items-center justify-center w-10 h-10 rounded-full shrink-0 transition-transform active:scale-[0.95]"
                          style={{
                            backgroundColor: 'var(--pastel-rose-bg)',
                            color: 'var(--pastel-rose-fg)',
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Grade Calculator */}
              <section className="meta-glass-card p-5 space-y-4 self-start">
                <div className="flex items-center gap-2">
                  <Calculator size={16} style={{ color: 'var(--accent)' }} />
                  <h2 className="text-sm font-semibold">Calculadora de notas</h2>
                </div>

                <form onSubmit={handleCalculateGrades} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <select
                      aria-label="Critério de média"
                      value={calcPolicy}
                      onChange={(e) => setCalcPolicy(e.target.value as GradePolicy)}
                      style={workspaceInputStyle}
                    >
                      {(Object.keys(GRADE_POLICY_LABELS) as GradePolicy[]).map((p) => (
                        <option key={p} value={p}>
                          {GRADE_POLICY_LABELS[p]}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label="Nota mínima para aprovação"
                      inputMode="decimal"
                      placeholder="Nota mínima (ex: 6)"
                      value={calcPassing}
                      onChange={(e) => setCalcPassing(e.target.value)}
                      style={workspaceInputStyle}
                    />
                  </div>

                  <div className="space-y-2">
                    {calcEntries.map((entry, idx) => (
                      <div key={entry.id} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          aria-label={`Nome da avaliação ${idx + 1}`}
                          value={entry.label}
                          onChange={(e) =>
                            setCalcEntries((prev) =>
                              prev.map((item) =>
                                item.id === entry.id ? { ...item, label: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Avaliação"
                          className="col-span-5"
                          style={workspaceInputStyle}
                        />
                        <input
                          aria-label={`Nota ${idx + 1}`}
                          type="number"
                          step="0.1"
                          value={entry.score}
                          onChange={(e) =>
                            setCalcEntries((prev) =>
                              prev.map((item) =>
                                item.id === entry.id
                                  ? { ...item, score: Number(e.target.value) || 0 }
                                  : item,
                              ),
                            )
                          }
                          placeholder="Nota"
                          className="col-span-3"
                          style={workspaceInputStyle}
                        />
                        <input
                          aria-label={`Peso ${idx + 1}`}
                          type="number"
                          step="0.5"
                          min="0"
                          value={entry.weight}
                          onChange={(e) =>
                            setCalcEntries((prev) =>
                              prev.map((item) =>
                                item.id === entry.id
                                  ? { ...item, weight: Number(e.target.value) || 0 }
                                  : item,
                              ),
                            )
                          }
                          placeholder="Peso"
                          className="col-span-2"
                          style={workspaceInputStyle}
                        />
                        <button
                          type="button"
                          aria-label={`Remover ${entry.label}`}
                          onClick={() =>
                            setCalcEntries((prev) => prev.filter((item) => item.id !== entry.id))
                          }
                          className="col-span-2 inline-flex items-center justify-center min-h-[44px] rounded-xl"
                          style={{
                            backgroundColor: 'var(--bg-card-soft)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setCalcEntries((prev) => [
                          ...prev,
                          {
                            id: `g_${Date.now()}`,
                            label: `Avaliação ${prev.length + 1}`,
                            score: 0,
                            weight: 1,
                          },
                        ])
                      }
                      className="text-xs font-medium px-3 py-2 rounded-full"
                      style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                    >
                      + Adicionar nota
                    </button>
                    <button
                      type="submit"
                      className="px-4 min-h-[40px] rounded-full text-xs font-semibold"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      Calcular média
                    </button>
                  </div>
                </form>

                {calcResult && (
                  <div
                    className="p-4 rounded-2xl flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--bg-card-soft)' }}
                  >
                    <div>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        Resultado calculado
                      </p>
                      <p
                        className="text-2xl font-normal tabular-nums mt-0.5"
                        style={{ fontFamily: 'var(--font-editorial)' }}
                      >
                        {calcResult.average !== null ? calcResult.average.toFixed(2) : '—'}
                      </p>
                    </div>
                    <span
                      className="text-xs font-medium px-3 py-1 rounded-full"
                      style={{
                        backgroundColor:
                          calcResult.status === 'approved'
                            ? 'var(--pastel-sage-bg)'
                            : calcResult.status === 'at_risk'
                              ? 'var(--pastel-rose-bg)'
                              : 'var(--bg-card)',
                        color:
                          calcResult.status === 'approved'
                            ? 'var(--pastel-sage-fg)'
                            : calcResult.status === 'at_risk'
                              ? 'var(--pastel-rose-fg)'
                              : 'var(--text-muted)',
                      }}
                    >
                      {calcResult.status === 'approved'
                        ? 'Aprovado'
                        : calcResult.status === 'at_risk'
                          ? 'Abaixo da média'
                          : 'Sem notas'}
                    </span>
                  </div>
                )}
              </section>
            </div>
          )}

          {activeTab === 'reviews' && (
            <div className="space-y-5">
              {/* Dedicated Flashcard Review Surface — ZERO demo cards on empty state */}
              {!activeReviewCard ? (
                <WorkspaceEmptyState
                  title="Nenhum cartão na sua fila de revisões"
                  description="Crie seus próprios cartões de pergunta e resposta para praticar revisão espaçada sem distrações."
                  actionLabel="Criar primeiro cartão"
                  onAction={() => openSheet('flashcard')}
                />
              ) : (
                <section className="mx-auto max-w-2xl space-y-4">
                  {/* Queue progress bar */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      <span>
                        {isReviewingDueCard
                          ? pluralizePt(dueCards.length, 'revisão pendente', 'revisões pendentes')
                          : 'Todas as revisões em dia — praticando cartão salvo'}
                      </span>
                      <span className="truncate">
                        {activeReviewCard.deck}
                        {subjectNameMap.has(activeReviewCard.subjectId)
                          ? ` · ${subjectNameMap.get(activeReviewCard.subjectId)}`
                          : ''}
                      </span>
                    </div>
                    {flashcards.length > 0 && (
                      <AnimatedProgressBar
                        percent={((flashcards.length - dueCards.length) / flashcards.length) * 100}
                        height={5}
                        colorVar="var(--accent)"
                        ariaLabel="Progresso da fila de revisões"
                      />
                    )}
                  </div>

                  {/* Dedicated Flashcard Surface — tactile flip/reveal (transform + opacity only) */}
                  <div style={{ perspective: '1200px' }}>
                    <motion.div
                      key={activeReviewCard.id}
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 10, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={prefersReducedMotion ? { duration: 0.06 } : ORION_SPRING_SPATIAL}
                      className="meta-glass-card p-6 sm:p-8 min-h-[268px] flex flex-col justify-between gap-6"
                    >
                      <div
                        role={!cardFlipped ? 'button' : undefined}
                        tabIndex={!cardFlipped ? 0 : undefined}
                        aria-label={!cardFlipped ? 'Toque para revelar a resposta' : undefined}
                        onClick={() => {
                          if (!cardFlipped) setCardFlipped(true);
                        }}
                        onKeyDown={(e) => {
                          if (!cardFlipped && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            setCardFlipped(true);
                          }
                        }}
                        className={`space-y-4 ${!cardFlipped ? 'cursor-pointer focus:outline-none' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={cardFlipped ? 'back-badge' : 'front-badge'}
                              initial={prefersReducedMotion ? false : { opacity: 0, y: 3 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -3 }}
                              transition={{ duration: prefersReducedMotion ? 0.04 : 0.14, ease: META_EASE }}
                              className="inline-block text-[11px] font-medium uppercase tracking-widest px-2.5 py-0.5 rounded-full"
                              style={{
                                backgroundColor: cardFlipped
                                  ? 'var(--pastel-sage-bg)'
                                  : 'var(--pastel-lavender-bg)',
                                color: cardFlipped
                                  ? 'var(--pastel-sage-fg)'
                                  : 'var(--pastel-lavender-fg)',
                              }}
                            >
                              {cardFlipped ? 'Resposta' : 'Pergunta'}
                            </motion.span>
                          </AnimatePresence>

                          <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {activeReviewCard.repetitions > 0
                              ? `${pluralizePt(activeReviewCard.intervalDays, 'dia', 'dias')} · ${pluralizePt(activeReviewCard.repetitions, 'revisão', 'revisões')}`
                              : 'Cartão novo'}
                          </span>
                        </div>

                        <p
                          className="text-xl sm:text-2xl leading-relaxed font-normal"
                          style={{ fontFamily: 'var(--font-editorial)' }}
                        >
                          {activeReviewCard.front}
                        </p>

                        <AnimatePresence initial={false}>
                          {cardFlipped && (
                            <motion.div
                              key="card-answer"
                              initial={
                                prefersReducedMotion
                                  ? false
                                  : { opacity: 0, y: 8, scale: 0.985, rotateX: -8 }
                              }
                              animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
                              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                              transition={prefersReducedMotion ? { duration: 0.06 } : SPRING_SNAPPY}
                              style={{
                                transformOrigin: 'top center',
                                backgroundColor: 'var(--bg-card-soft)',
                                borderTop: '1px solid var(--border-subtle)',
                                color: 'var(--text-primary)',
                              }}
                              className="p-4 rounded-2xl text-sm leading-relaxed mt-3"
                            >
                              {activeReviewCard.back}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      <div className="space-y-2.5">
                        {!cardFlipped ? (
                          <button
                            type="button"
                            data-testid="study-flip-card"
                            onClick={() => setCardFlipped(true)}
                            className="meta-glass-pill w-full min-h-[48px] rounded-full text-xs font-semibold inline-flex items-center justify-center gap-2 transition-transform active:scale-[0.985] hover:opacity-90"
                            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                          >
                            <RotateCcw size={14} /> Mostrar resposta
                          </button>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {(
                                [
                                  {
                                    quality: 1 as const,
                                    label: 'Errei',
                                    hint: 'Reforçar logo',
                                    testId: 'study-rate-again',
                                    bg: 'var(--pastel-rose-bg)',
                                    fg: 'var(--pastel-rose-fg)',
                                  },
                                  {
                                    quality: 3 as const,
                                    label: 'Difícil',
                                    hint: 'Mais cedo',
                                    testId: 'study-rate-hard',
                                    bg: 'var(--pastel-amber-bg)',
                                    fg: 'var(--pastel-amber-fg)',
                                  },
                                  {
                                    quality: 4 as const,
                                    label: 'Bom',
                                    hint: 'Ritmo normal',
                                    testId: 'study-rate-good',
                                    bg: 'var(--pastel-slate-bg)',
                                    fg: 'var(--pastel-slate-fg)',
                                  },
                                  {
                                    quality: 5 as const,
                                    label: 'Fácil',
                                    hint: 'Intervalo maior',
                                    testId: 'study-rate-easy',
                                    bg: 'var(--pastel-sage-bg)',
                                    fg: 'var(--pastel-sage-fg)',
                                  },
                                ] as const
                              ).map((option) => {
                                const isSubmittingThis =
                                  reviewingCardId === activeReviewCard.id &&
                                  lastSelectedQuality === option.quality;
                                return (
                                  <motion.button
                                    key={option.testId}
                                    type="button"
                                    whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                                    disabled={reviewingCardId === activeReviewCard.id}
                                    data-testid={option.testId}
                                    onClick={() => void handleReviewCard(activeReviewCard, option.quality)}
                                    className="min-h-[54px] px-2 py-2 rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-opacity disabled:opacity-60"
                                    style={{
                                      backgroundColor: option.bg,
                                      color: option.fg,
                                      border: isSubmittingThis
                                        ? `1.5px solid ${option.fg}`
                                        : '1px solid transparent',
                                    }}
                                  >
                                    <span className="text-xs font-semibold">
                                      {isSubmittingThis ? 'Salvando...' : option.label}
                                    </span>
                                    <span className="text-[10px] opacity-80">{option.hint}</span>
                                  </motion.button>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    </motion.div>
                  </div>
                </section>
              )}

              {/* Saved Flashcards Management */}
              {flashcards.length > 0 && (
                <section className="meta-glass-card p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold tabular-nums">
                      Todos os cartões ({flashcards.length})
                    </h2>
                    <button
                      type="button"
                      onClick={() => openSheet('flashcard')}
                      className="text-xs font-medium"
                      style={{ color: 'var(--accent)' }}
                    >
                      + Novo cartão
                    </button>
                  </div>
                  <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {flashcards.map((card) => (
                      <li
                        key={card.id}
                        className="py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">{card.front}</p>
                          <p className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {card.deck} · {pluralizePt(card.repetitions, 'revisão concluída', 'revisões concluídas')} · intervalo atual de{' '}
                            {pluralizePt(card.intervalDays, 'dia', 'dias')}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Excluir cartão ${card.front}`}
                          onClick={() => void handleDeleteFlashcard(card.id)}
                          className="inline-flex items-center justify-center w-9 h-9 rounded-full shrink-0 transition-transform active:scale-[0.95]"
                          style={{
                            backgroundColor: 'var(--pastel-rose-bg)',
                            color: 'var(--pastel-rose-fg)',
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </WorkspaceShell>
  );
};
