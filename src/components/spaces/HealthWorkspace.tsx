import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Check,
  Droplets,
  Dumbbell,
  Moon,
  Plus,
  Settings2,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { ActivityRing, AnimatedProgressBar } from '../DesignSystem';
import { healthConnectNative, type HealthConnectSummary } from '../../services/healthConnectNative';
import {
  deleteHealthWorkout,
  deleteHealthConnectImports,
  formatApiError,
  formatShortDatePt,
  getHealthDashboard,
  getTodayIsoDate,
  type HealthDashboardResponse,
  logHealthHydration,
  logHealthSleep,
  logHealthWorkout,
  importHealthConnectSummary,
  pluralizePt,
  updateHealthGoals,
  type WorkoutExercise,
} from '../../services/v3ApiClient';
import {
  type SpaceWorkspaceProps,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingState,
  WorkspaceShell,
  workspaceInputStyle,
} from './WorkspaceShell';

type HealthTab = 'today' | 'workouts' | 'sleep';
type HealthSheetMode = 'workout' | 'sleep' | 'goals';

interface EditableExerciseRow {
  id: string;
  name: string;
  sets: string;
  reps: string;
  loadKg: string;
}

export const HealthWorkspace: React.FC<SpaceWorkspaceProps> = ({
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [activeTab, setActiveTab] = useState<HealthTab>('today');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [hydrationPulse, setHydrationPulse] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [healthConnectAvailability, setHealthConnectAvailability] = useState<'checking' | 'available' | 'provider_update_required' | 'unavailable'>('checking');
  const [healthConnectPermissions, setHealthConnectPermissions] = useState({ steps: false, exercise: false, sleep: false });
  const [healthConnectSummary, setHealthConnectSummary] = useState<HealthConnectSummary | null>(null);
  const [healthConnectBusy, setHealthConnectBusy] = useState(false);
  const [healthConnectError, setHealthConnectError] = useState<string | null>(null);
  const [healthConnectImportConsent, setHealthConnectImportConsent] = useState(false);

  const [dashboard, setDashboard] = useState<HealthDashboardResponse | null>(null);

  // Sheet state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<HealthSheetMode>('workout');

  // Workout form (duration MUST be user-specified — never hardcoded!)
  const [workoutTitle, setWorkoutTitle] = useState('');
  const [workoutDuration, setWorkoutDuration] = useState('');
  const [workoutDate, setWorkoutDate] = useState(getTodayIsoDate());
  const [workoutRecovery, setWorkoutRecovery] = useState<string>('');
  const [exerciseRows, setExerciseRows] = useState<EditableExerciseRow[]>([
    { id: 'ex_1', name: '', sets: '3', reps: '10', loadKg: '' },
  ]);

  // Sleep form
  const [sleepHours, setSleepHours] = useState('7.5');
  const [sleepDate, setSleepDate] = useState(getTodayIsoDate());
  const [sleepQuality, setSleepQuality] = useState<string>('4');

  // Goals form
  const [goalHydrationMl, setGoalHydrationMl] = useState('2000');
  const [goalSleepHours, setGoalSleepHours] = useState('8');
  const [goalWeeklyWorkouts, setGoalWeeklyWorkouts] = useState('3');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getHealthDashboard();
      setDashboard(data);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível carregar os registros de saúde.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const refreshHealthConnect = useCallback(async () => {
    if (!healthConnectNative.isAndroid()) {
      setHealthConnectAvailability('unavailable');
      return;
    }
    try {
      const availability = await healthConnectNative.availability();
      setHealthConnectAvailability(availability.status);
      if (availability.available) {
        const permissions = await healthConnectNative.permissions();
        setHealthConnectPermissions({ steps: permissions.steps, exercise: permissions.exercise, sleep: permissions.sleep });
      }
    } catch {
      setHealthConnectAvailability('unavailable');
    }
  }, []);

  useEffect(() => { void refreshHealthConnect(); }, [refreshHealthConnect]);

  const connectHealthConnect = async () => {
    setHealthConnectBusy(true);
    setHealthConnectError(null);
    try {
      await healthConnectNative.requestPermissions(['steps', 'exercise', 'sleep']);
      await refreshHealthConnect();
    } catch (connectError) {
      setHealthConnectError(connectError instanceof Error ? connectError.message : 'Não foi possível solicitar as permissões.');
    } finally {
      setHealthConnectBusy(false);
    }
  };

  const syncHealthConnect = async () => {
    setHealthConnectBusy(true);
    setHealthConnectError(null);
    try {
      setHealthConnectSummary(await healthConnectNative.readSummary());
    } catch (syncError) {
      setHealthConnectError(syncError instanceof Error ? syncError.message : 'Não foi possível consultar os dados de saúde.');
    } finally {
      setHealthConnectBusy(false);
    }
  };

  const revokeHealthConnect = async () => {
    setHealthConnectBusy(true);
    setHealthConnectError(null);
    try {
      await healthConnectNative.revokePermissions();
      setHealthConnectPermissions({ steps: false, exercise: false, sleep: false });
      setHealthConnectSummary(null);
    } catch (revokeError) {
      setHealthConnectError(revokeError instanceof Error ? revokeError.message : 'Não foi possível revogar as permissões.');
    } finally {
      setHealthConnectBusy(false);
    }
  };

  const importHealthConnect = async () => {
    if (!healthConnectSummary || !healthConnectImportConsent) return;
    setHealthConnectBusy(true);
    setHealthConnectError(null);
    try {
      const result = await importHealthConnectSummary({ ...healthConnectSummary, consent: true });
      setDashboard(await getHealthDashboard());
      setFeedback(result.duplicate ? 'Importação Health Connect atualizada.' : 'Agregados Health Connect importados na sua conta META.');
    } catch (importError) {
      setHealthConnectError(formatApiError(importError, 'Não foi possível importar os agregados de saúde.'));
    } finally {
      setHealthConnectBusy(false);
    }
  };

  const deleteImportedHealthConnect = async () => {
    setHealthConnectBusy(true);
    setHealthConnectError(null);
    try {
      await deleteHealthConnectImports();
      setDashboard(await getHealthDashboard());
      setHealthConnectSummary(null);
      setHealthConnectImportConsent(false);
      setFeedback('Agregados importados foram apagados da sua conta META.');
    } catch (deleteError) {
      setHealthConnectError(formatApiError(deleteError, 'Não foi possível apagar os agregados importados.'));
    } finally {
      setHealthConnectBusy(false);
    }
  };

  const analytics = dashboard?.analytics;
  const goals = analytics?.goals ?? {
    dailyHydrationMl: 2000,
    dailySleepMinutes: 480,
    weeklyWorkouts: 3,
  };
  const sleepLogs = dashboard?.sleepLogs ?? [];
  const workouts = dashboard?.workouts ?? [];

  const todayIso = getTodayIsoDate();

  const latestSleep = useMemo(() => {
    if (sleepLogs.length === 0) return null;
    return [...sleepLogs].sort((a, b) => b.date.localeCompare(a.date))[0];
  }, [sleepLogs]);

  const weeklyWorkoutsCount = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 6);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    return workouts.filter((w) => w.date >= cutoffIso).length;
  }, [workouts]);

  const hydrationPercent = Math.min(
    100,
    Math.round(((analytics?.todayHydrationMl ?? 0) / Math.max(1, goals.dailyHydrationMl)) * 100),
  );
  const sleepPercent = latestSleep
    ? Math.min(100, Math.round((latestSleep.durationMinutes / Math.max(1, goals.dailySleepMinutes)) * 100))
    : 0;
  const workoutsPercent = Math.min(
    100,
    Math.round((weeklyWorkoutsCount / Math.max(1, goals.weeklyWorkouts)) * 100),
  );

  const openSheet = (mode: HealthSheetMode) => {
    setFormError(null);
    setSheetMode(mode);
    if (mode === 'workout') {
      setWorkoutTitle('');
      setWorkoutDuration('');
      setWorkoutDate(getTodayIsoDate());
      setWorkoutRecovery('');
      setExerciseRows([{ id: `ex_${Date.now()}`, name: '', sets: '3', reps: '10', loadKg: '' }]);
    } else if (mode === 'sleep') {
      setSleepHours('7.5');
      setSleepDate(getTodayIsoDate());
      setSleepQuality('4');
    } else if (mode === 'goals') {
      setGoalHydrationMl(String(goals.dailyHydrationMl));
      setGoalSleepHours((goals.dailySleepMinutes / 60).toFixed(1));
      setGoalWeeklyWorkouts(String(goals.weeklyWorkouts));
    }
    setSheetOpen(true);
  };

  const handleAddHydration = async (amountMl: number) => {
    setError(null);
    setHydrationPulse(amountMl);
    try {
      await logHealthHydration({ amountMl, date: todayIso });
      setFeedback(`+${amountMl} ml de água registrado.`);
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível registrar hidratação.'));
    } finally {
      window.setTimeout(() => {
        setHydrationPulse((curr) => (curr === amountMl ? null : curr));
      }, 650);
    }
  };

  const handleDeleteWorkout = async (id: string) => {
    setError(null);
    try {
      await deleteHealthWorkout(id);
      setFeedback('Treino removido.');
      await loadDashboard();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível remover o treino.'));
    }
  };

  const handleSheetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);

    try {
      if (sheetMode === 'workout') {
        const dur = Math.round(Number(workoutDuration));
        if (!workoutTitle.trim()) {
          setFormError('Informe o nome ou tipo do treino.');
          setSubmitting(false);
          return;
        }
        if (!Number.isFinite(dur) || dur <= 0 || dur > 600) {
          setFormError('Informe a duração real do treino em minutos (1 a 600).');
          setSubmitting(false);
          return;
        }
        const exercises: WorkoutExercise[] = exerciseRows
          .filter((row) => row.name.trim().length > 0)
          .map((row) => ({
            name: row.name.trim(),
            sets: Math.max(1, Math.trunc(Number(row.sets) || 1)),
            reps: Math.max(1, Math.trunc(Number(row.reps) || 1)),
            loadKg: row.loadKg.trim() !== '' ? Math.max(0, Number(row.loadKg.replace(',', '.')) || 0) : undefined,
          }));

        const recoveryNum = Number(workoutRecovery);
        await logHealthWorkout({
          title: workoutTitle.trim(),
          durationMinutes: dur,
          date: workoutDate || getTodayIsoDate(),
          exercises,
          recoveryRating:
            [1, 2, 3, 4, 5].includes(recoveryNum)
              ? (recoveryNum as 1 | 2 | 3 | 4 | 5)
              : undefined,
        });
        setFeedback('Treino registrado.');
      } else if (sheetMode === 'sleep') {
        const hrs = Number(sleepHours.replace(',', '.'));
        if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24) {
          setFormError('Informe uma duração de sono válida entre 0,5 e 24 horas.');
          setSubmitting(false);
          return;
        }
        const qualityNum = Number(sleepQuality);
        await logHealthSleep({
          durationMinutes: Math.round(hrs * 60),
          date: sleepDate || getTodayIsoDate(),
          quality: [1, 2, 3, 4, 5].includes(qualityNum)
            ? (qualityNum as 1 | 2 | 3 | 4 | 5)
            : undefined,
        });
        setFeedback('Registro de sono salvo.');
      } else if (sheetMode === 'goals') {
        const dailyHydrationMl = Math.max(500, Math.round(Number(goalHydrationMl) || 2000));
        const dailySleepMinutes = Math.max(
          180,
          Math.round((Number(goalSleepHours.replace(',', '.')) || 8) * 60),
        );
        const weeklyWorkouts = Math.max(1, Math.round(Number(goalWeeklyWorkouts) || 3));
        await updateHealthGoals({
          dailyHydrationMl,
          dailySleepMinutes,
          weeklyWorkouts,
        });
        setFeedback('Metas de bem-estar atualizadas.');
      }

      setSheetOpen(false);
      await loadDashboard();
    } catch (err) {
      setFormError(formatApiError(err, 'Não foi possível salvar o registro.'));
    } finally {
      setSubmitting(false);
    }
  };

  const tabs: Array<{ id: HealthTab; label: string; count?: number }> = [
    { id: 'today', label: 'Hoje' },
    { id: 'workouts', label: 'Treinos', count: workouts.length },
    { id: 'sleep', label: 'Sono', count: sleepLogs.length },
  ];

  const primaryActionLabel =
    activeTab === 'sleep' ? 'Registrar sono' : 'Registrar treino';

  return (
    <WorkspaceShell
      spaceId="health"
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
      headerExtra={
        <button
          type="button"
          onClick={() => openSheet('goals')}
          aria-label="Ajustar metas de saúde"
          className="inline-flex items-center justify-center w-9 h-9 rounded-full transition-transform active:scale-[0.96]"
          style={{
            backgroundColor: 'var(--bg-card-soft)',
            color: 'var(--text-secondary)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <Settings2 size={15} />
        </button>
      }
      primaryAction={
        <button
          type="button"
          data-testid="health-primary-cta"
          aria-label={primaryActionLabel}
          title={primaryActionLabel}
          onClick={() => openSheet(activeTab === 'sleep' ? 'sleep' : 'workout')}
          className="meta-glass-pill inline-flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[36px] rounded-full text-xs font-medium transition-transform active:scale-[0.97] hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Plus size={14} />
          <span className="hidden sm:inline">{primaryActionLabel}</span>
        </button>
      }
      sheetOpen={sheetOpen}
      sheetTitle={
        sheetMode === 'workout'
          ? 'Registrar treino'
          : sheetMode === 'sleep'
            ? 'Registrar sono'
            : 'Metas de bem-estar'
      }
      onCloseSheet={() => setSheetOpen(false)}
      sheetContent={
        <form onSubmit={handleSheetSubmit} className="space-y-3.5">
          {formError && <WorkspaceErrorBanner message={formError} />}

          {sheetMode === 'workout' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Nome do treino
                </label>
                <input
                  required
                  placeholder="Ex: Treino A — Superiores, Corrida leve"
                  value={workoutTitle}
                  onChange={(e) => setWorkoutTitle(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Duração (minutos)
                  </label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={600}
                    placeholder="Ex: 50"
                    value={workoutDuration}
                    onChange={(e) => setWorkoutDuration(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Data
                  </label>
                  <input
                    type="date"
                    value={workoutDate}
                    onChange={(e) => setWorkoutDate(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Exercícios (séries, repetições e carga)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setExerciseRows((prev) => [
                        ...prev,
                        { id: `ex_${Date.now()}`, name: '', sets: '3', reps: '10', loadKg: '' },
                      ])
                    }
                    className="text-xs font-medium"
                    style={{ color: 'var(--accent)' }}
                  >
                    + Exercício
                  </button>
                </div>

                {exerciseRows.map((row, idx) => (
                  <div
                    key={row.id}
                    className="p-3 rounded-2xl space-y-2"
                    style={{ backgroundColor: 'var(--bg-card-soft)' }}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        aria-label={`Exercício ${idx + 1}`}
                        placeholder="Ex: Supino reto, Agachamento"
                        value={row.name}
                        onChange={(e) =>
                          setExerciseRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, name: e.target.value } : r)),
                          )
                        }
                        style={workspaceInputStyle}
                      />
                      {exerciseRows.length > 1 && (
                        <button
                          type="button"
                          aria-label="Remover exercício"
                          onClick={() =>
                            setExerciseRows((prev) => prev.filter((r) => r.id !== row.id))
                          }
                          className="w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0"
                          style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        aria-label="Séries"
                        type="number"
                        min={1}
                        placeholder="Séries"
                        value={row.sets}
                        onChange={(e) =>
                          setExerciseRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, sets: e.target.value } : r)),
                          )
                        }
                        style={workspaceInputStyle}
                      />
                      <input
                        aria-label="Repetições"
                        type="number"
                        min={1}
                        placeholder="Reps"
                        value={row.reps}
                        onChange={(e) =>
                          setExerciseRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, reps: e.target.value } : r)),
                          )
                        }
                        style={workspaceInputStyle}
                      />
                      <input
                        aria-label="Carga em kg"
                        inputMode="decimal"
                        placeholder="Carga (kg)"
                        value={row.loadKg}
                        onChange={(e) =>
                          setExerciseRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, loadKg: e.target.value } : r)),
                          )
                        }
                        style={workspaceInputStyle}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Sensação de recuperação (1 a 5, opcional)
                </label>
                <select
                  value={workoutRecovery}
                  onChange={(e) => setWorkoutRecovery(e.target.value)}
                  style={workspaceInputStyle}
                >
                  <option value="">Não informar</option>
                  <option value="5">5 — Muito bem disposto</option>
                  <option value="4">4 — Boa energia</option>
                  <option value="3">3 — Moderado</option>
                  <option value="2">2 — Cansado</option>
                  <option value="1">1 — Precisando descansar</option>
                </select>
              </div>
            </>
          )}

          {sheetMode === 'sleep' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Duração (horas)
                  </label>
                  <input
                    required
                    inputMode="decimal"
                    placeholder="7.5"
                    value={sleepHours}
                    onChange={(e) => setSleepHours(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Data
                  </label>
                  <input
                    type="date"
                    value={sleepDate}
                    onChange={(e) => setSleepDate(e.target.value)}
                    style={workspaceInputStyle}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Qualidade percebida (1 a 5)
                </label>
                <select
                  value={sleepQuality}
                  onChange={(e) => setSleepQuality(e.target.value)}
                  style={workspaceInputStyle}
                >
                  <option value="5">5 — Excelente</option>
                  <option value="4">4 — Boa</option>
                  <option value="3">3 — Regular</option>
                  <option value="2">2 — Agitada</option>
                  <option value="1">1 — Pouco reparadora</option>
                </select>
              </div>
            </>
          )}

          {sheetMode === 'goals' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Meta diária de hidratação (ml)
                </label>
                <input
                  type="number"
                  min={500}
                  step={100}
                  value={goalHydrationMl}
                  onChange={(e) => setGoalHydrationMl(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Meta diária de sono (horas)
                </label>
                <input
                  inputMode="decimal"
                  value={goalSleepHours}
                  onChange={(e) => setGoalSleepHours(e.target.value)}
                  style={workspaceInputStyle}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Treinos por semana
                </label>
                <input
                  type="number"
                  min={1}
                  max={14}
                  value={goalWeeklyWorkouts}
                  onChange={(e) => setGoalWeeklyWorkouts(e.target.value)}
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
        <WorkspaceLoadingState label="Carregando registros de saúde..." />
      ) : (
        <>
          {activeTab === 'today' && (
            <div className="space-y-5">
              {/* Three Apple-Fitness-inspired ActivityRing cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="meta-glass-card p-5 flex items-center justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div
                      className="inline-flex items-center gap-1.5 text-xs font-medium"
                      style={{ color: 'var(--pastel-slate-fg)' }}
                    >
                      <Droplets size={14} /> Hidratação
                    </div>
                    <p
                      className="text-2xl font-normal tabular-nums"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                      data-testid="health-hydration-today"
                    >
                      {analytics?.todayHydrationMl ?? 0} ml
                    </p>
                    <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      Meta: {goals.dailyHydrationMl} ml
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {[250, 500].map((ml) => {
                        const active = hydrationPulse === ml;
                        return (
                          <motion.button
                            key={ml}
                            type="button"
                            whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
                            data-testid={`health-add-${ml}ml`}
                            onClick={() => void handleAddHydration(ml)}
                            className="inline-flex items-center justify-center gap-1 px-3 min-h-[36px] rounded-full text-xs font-semibold tabular-nums transition-opacity"
                            style={{
                              backgroundColor: 'var(--pastel-slate-bg)',
                              color: 'var(--pastel-slate-fg)',
                            }}
                          >
                            {active ? <Check size={12} /> : null}
                            <span>+ {ml} ml</span>
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                  <ActivityRing
                    percent={hydrationPercent}
                    size={76}
                    strokeWidth={6}
                    colorVar="var(--pastel-slate-fg)"
                    label={`Hidratação ${hydrationPercent}%`}
                  />
                </div>

                <div className="meta-glass-card p-5 flex items-center justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div
                      className="inline-flex items-center gap-1.5 text-xs font-medium"
                      style={{ color: 'var(--pastel-lavender-fg)' }}
                    >
                      <Moon size={14} /> Sono
                    </div>
                    <p
                      className="text-2xl font-normal tabular-nums"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                    >
                      {latestSleep ? `${(latestSleep.durationMinutes / 60).toFixed(1)} h` : '—'}
                    </p>
                    <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      Meta: {(goals.dailySleepMinutes / 60).toFixed(1)} h
                    </p>
                    <button
                      type="button"
                      onClick={() => openSheet('sleep')}
                      className="inline-flex items-center justify-center px-3.5 min-h-[36px] rounded-full text-xs font-semibold transition-transform active:scale-[0.96]"
                      style={{
                        backgroundColor: 'var(--pastel-lavender-bg)',
                        color: 'var(--pastel-lavender-fg)',
                      }}
                    >
                      Registrar sono
                    </button>
                  </div>
                  <ActivityRing
                    percent={sleepPercent}
                    size={76}
                    strokeWidth={6}
                    colorVar="var(--pastel-lavender-fg)"
                    label={`Sono ${sleepPercent}%`}
                  />
                </div>

                <div className="meta-glass-card p-5 flex items-center justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div
                      className="inline-flex items-center gap-1.5 text-xs font-medium"
                      style={{ color: 'var(--pastel-sage-fg)' }}
                    >
                      <Dumbbell size={14} /> Treinos (7 dias)
                    </div>
                    <p
                      className="text-2xl font-normal tabular-nums"
                      style={{ fontFamily: 'var(--font-editorial)' }}
                    >
                      {weeklyWorkoutsCount} / {goals.weeklyWorkouts}
                    </p>
                    <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      Volume acumulado: {analytics?.totalVolumeKg ?? 0} kg
                    </p>
                    <button
                      type="button"
                      onClick={() => openSheet('workout')}
                      className="inline-flex items-center justify-center px-3.5 min-h-[36px] rounded-full text-xs font-semibold transition-transform active:scale-[0.96]"
                      style={{
                        backgroundColor: 'var(--pastel-sage-bg)',
                        color: 'var(--pastel-sage-fg)',
                      }}
                    >
                      Registrar treino
                    </button>
                  </div>
                  <ActivityRing
                    percent={workoutsPercent}
                    size={76}
                    strokeWidth={6}
                    colorVar="var(--pastel-sage-fg)"
                    label={`Treinos ${workoutsPercent}%`}
                  />
                </div>
              </div>

              {/* Compassionate Readiness Note */}
              <div className="meta-glass-card-hero p-5 space-y-1.5">
                <p
                  className="text-base font-normal"
                  style={{ fontFamily: 'var(--font-editorial)' }}
                >
                  Consistência sustentável acima de perfeição.
                </p>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Dias de descanso e recuperação fazem parte da sua evolução e nunca geram penalidades.
                  Este espaço acompanha bem-estar pessoal e não substitui avaliação médica.
                </p>
              </div>

              {/* Native Health Connect; readings remain on-device until a user-controlled import flow exists. */}
              <div className="meta-glass-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span
                    className="w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                  >
                    <Smartphone size={17} />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold">Health Connect</h2>
                    <p className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {healthConnectAvailability === 'available'
                        ? `Permissões: passos ${healthConnectPermissions.steps ? 'permitidos' : 'desligados'}, atividade ${healthConnectPermissions.exercise ? 'permitida' : 'desligada'}, sono ${healthConnectPermissions.sleep ? 'permitido' : 'desligado'}. Consultar fica no aparelho. Importar envia somente agregados de 7 dias ao backend META da sua conta; não há envio automático a provedores de IA.`
                        : healthConnectAvailability === 'provider_update_required'
                          ? 'Atualize ou instale o Health Connect no Android para conectar os dados.'
                          : healthConnectNative.isAndroid()
                            ? 'Health Connect está indisponível nesta versão ou dispositivo.'
                            : 'Disponível somente no aplicativo Android; nenhum dado de saúde é simulado nesta interface.'}
                    </p>
                    {healthConnectSummary && (
                      <p className="text-xs mt-2 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        Última leitura {new Date(healthConnectSummary.syncedAt).toLocaleString('pt-BR')} ·
                        {healthConnectSummary.steps === null ? ' passos sem permissão' : ` ${healthConnectSummary.steps} passos`} ·
                        {healthConnectSummary.exerciseSessions === null ? ' atividade sem permissão' : ` ${healthConnectSummary.exerciseSessions} exercícios`} ·
                        {healthConnectSummary.sleepSessions === null ? ' sono sem permissão' : ` ${healthConnectSummary.sleepSessions} sessões de sono`}
                      </p>
                    )}
                    {healthConnectSummary?.sourcePackages.length ? (
                      <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>Origem: {healthConnectSummary.sourcePackages.join(', ')}</p>
                    ) : null}
                    {(dashboard?.healthConnectImports?.length ?? 0) > 0 && (
                      <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                        {dashboard?.healthConnectImports.length} agregado(s) de 7 dias salvos · mais recente {new Date(dashboard?.healthConnectImports[0].importedAt ?? '').toLocaleString('pt-BR')}.
                      </p>
                    )}
                    {healthConnectSummary && (
                      <label className="mt-2 flex items-start gap-2 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        <input type="checkbox" checked={healthConnectImportConsent} onChange={(event) => setHealthConnectImportConsent(event.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
                        Autorizo guardar estes agregados no backend META associado à minha conta. Posso apagá-los depois.
                      </label>
                    )}
                    {healthConnectError && <p role="alert" className="text-xs mt-2" style={{ color: 'var(--pastel-rose-fg)' }}>{healthConnectError}</p>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 sm:justify-end">
                  <span className="text-xs font-medium px-3 py-1 rounded-full self-center shrink-0" style={{ backgroundColor: 'var(--bg-card-soft)', color: healthConnectAvailability === 'available' ? 'var(--accent-fg)' : 'var(--text-muted)' }}>
                    {healthConnectAvailability === 'checking' ? 'Verificando' : healthConnectAvailability === 'available' ? 'Disponível' : healthConnectAvailability === 'provider_update_required' ? 'Atualização necessária' : 'Indisponível'}
                  </span>
                  {healthConnectAvailability === 'available' && (
                    <>
                      {!healthConnectPermissions.steps || !healthConnectPermissions.exercise || !healthConnectPermissions.sleep ? (
                        <button type="button" disabled={healthConnectBusy} onClick={() => void connectHealthConnect()} className="text-xs font-medium px-3 py-2 rounded-full" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>Conectar</button>
                      ) : (
                        <button type="button" disabled={healthConnectBusy} onClick={() => void syncHealthConnect()} className="text-xs font-medium px-3 py-2 rounded-full" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>{healthConnectBusy ? 'Consultando…' : 'Consultar 7 dias'}</button>
                      )}
                      {(healthConnectPermissions.steps || healthConnectPermissions.exercise || healthConnectPermissions.sleep) && (
                        <button type="button" disabled={healthConnectBusy} onClick={() => void revokeHealthConnect()} className="text-xs font-medium px-3 py-2 rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}>Revogar</button>
                      )}
                      {healthConnectSummary && (
                        <button type="button" disabled={healthConnectBusy || !healthConnectImportConsent} onClick={() => void importHealthConnect()} className="text-xs font-medium px-3 py-2 rounded-full disabled:opacity-50" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
                          {healthConnectBusy ? 'Salvando…' : 'Importar ao META'}
                        </button>
                      )}
                    </>
                  )}
                  {(dashboard?.healthConnectImports?.length ?? 0) > 0 && (
                    <button type="button" disabled={healthConnectBusy} onClick={() => void deleteImportedHealthConnect()} className="text-xs font-medium px-3 py-2 rounded-full disabled:opacity-50" style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}>Apagar importados</button>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'workouts' && (
            <div className="space-y-4">
              {workouts.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhum treino registrado"
                  description="Registre seus treinos com duração real, séries, repetições e carga para acompanhar seu progresso físico."
                  actionLabel="Registrar primeiro treino"
                  onAction={() => openSheet('workout')}
                />
              ) : (
                <div className="space-y-3">
                  {[...workouts].reverse().map((w) => {
                    const sessionVolume = w.exercises.reduce(
                      (acc, ex) => acc + ex.sets * ex.reps * Math.max(0, ex.loadKg ?? 0),
                      0,
                    );
                    return (
                      <div key={w.id} className="meta-glass-card p-5 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{w.title}</p>
                            <p className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                              {formatShortDatePt(w.date)} · {w.durationMinutes} min
                              {sessionVolume > 0 ? ` · ${Math.round(sessionVolume)} kg de volume` : ''}
                              {w.recoveryRating ? ` · Recuperação ${w.recoveryRating}/5` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`Excluir treino ${w.title}`}
                            onClick={() => void handleDeleteWorkout(w.id)}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-full shrink-0"
                            style={{
                              backgroundColor: 'var(--pastel-rose-bg)',
                              color: 'var(--pastel-rose-fg)',
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>

                        {w.exercises.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {w.exercises.map((ex, idx) => (
                              <div
                                key={`${w.id}_ex_${idx}`}
                                className="px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 text-xs"
                                style={{ backgroundColor: 'var(--bg-card-soft)' }}
                              >
                                <span className="font-medium truncate">{ex.name}</span>
                                <span className="tabular-nums shrink-0" style={{ color: 'var(--text-secondary)' }}>
                                  {ex.sets}×{ex.reps}
                                  {ex.loadKg !== undefined ? ` · ${ex.loadKg} kg` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'sleep' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="meta-glass-card p-5">
                  <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Média registrada
                  </span>
                  <p
                    className="text-3xl font-normal tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {analytics?.avgSleepMinutes !== null && analytics?.avgSleepMinutes !== undefined
                      ? `${(analytics.avgSleepMinutes / 60).toFixed(1)} h`
                      : '—'}
                  </p>
                  <p className="text-xs mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {pluralizePt(sleepLogs.length, 'noite registrada', 'noites registradas')}
                  </p>
                </div>
                <div className="meta-glass-card p-5">
                  <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Meta diária de descanso
                  </span>
                  <p
                    className="text-3xl font-normal tabular-nums mt-2"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {(goals.dailySleepMinutes / 60).toFixed(1)} h
                  </p>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                    Ajustável no botão de metas no topo
                  </p>
                </div>
              </div>

              {sleepLogs.length === 0 ? (
                <WorkspaceEmptyState
                  title="Nenhum registro de sono"
                  description="Anote suas horas dormidas e a qualidade percebida para acompanhar sua rotina de recuperação."
                  actionLabel="Registrar sono"
                  onAction={() => openSheet('sleep')}
                />
              ) : (
                <div className="meta-glass-card overflow-hidden">
                  <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {[...sleepLogs].reverse().map((s) => {
                      const pct = Math.min(
                        100,
                        Math.round((s.durationMinutes / Math.max(1, goals.dailySleepMinutes)) * 100),
                      );
                      return (
                        <li key={s.id} className="px-5 py-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-medium tabular-nums">
                                {(s.durationMinutes / 60).toFixed(1)} horas ({s.durationMinutes} min)
                              </p>
                              <p className="text-xs mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                                {formatShortDatePt(s.date)} · {pct}% da sua meta de descanso
                              </p>
                            </div>
                            {s.quality && (
                              <span
                                className="text-xs font-medium tabular-nums px-2.5 py-1 rounded-full shrink-0"
                                style={{
                                  backgroundColor: 'var(--pastel-lavender-bg)',
                                  color: 'var(--pastel-lavender-fg)',
                                }}
                              >
                                Qualidade {s.quality}/5
                              </span>
                            )}
                          </div>
                          <AnimatedProgressBar
                            percent={pct}
                            height={5}
                            colorVar="var(--pastel-lavender-fg)"
                            ariaLabel={`Sono em ${formatShortDatePt(s.date)}`}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </WorkspaceShell>
  );
};
