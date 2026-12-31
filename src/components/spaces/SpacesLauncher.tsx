import React, { useCallback, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpRight,
  BookOpen,
  Command as CommandIcon,
  Plug,
  RefreshCw,
  Star,
  X,
} from 'lucide-react';
import {
  META_EASE,
  ORION_SHEET_TRANSITION,
  SPRING_SNAPPY,
} from '../MotionPrimitives';
import {
  formatApiError,
  formatCurrencyCents,
  getBusinessDashboard,
  getDevDashboard,
  getDiscoveryProfile,
  getFinanceSummary,
  getHealthDashboard,
  getObjectives,
  getStudyDashboard,
  pluralizePt,
} from '../../services/v3ApiClient';
import {
  DEFAULT_FAVORITE_SPACES,
  SPACE_DEFINITIONS,
  type SpaceId,
  WorkspaceErrorBanner,
} from './WorkspaceShell';

export interface SpacesLauncherProps {
  open: boolean;
  favoriteSpaces?: SpaceId[];
  onToggleFavorite?: (space: SpaceId) => void;
  onSelectSpace: (space: SpaceId) => void;
  onNavigateHash?: (hash: string) => void;
  onClose: () => void;
}

interface SpaceLiveMetric {
  headline: string;
  detail: string;
  available: boolean;
}

const INITIAL_METRICS: Record<SpaceId, SpaceLiveMetric> = {
  finance: { headline: '—', detail: 'Aguardando leitura', available: false },
  study: { headline: '—', detail: 'Aguardando leitura', available: false },
  dev: { headline: '—', detail: 'Aguardando leitura', available: false },
  business: { headline: '—', detail: 'Aguardando leitura', available: false },
  health: { headline: '—', detail: 'Aguardando leitura', available: false },
  objectives: { headline: '—', detail: 'Aguardando leitura', available: false },
  discovery: { headline: '—', detail: 'Aguardando leitura', available: false },
};

export const SpacesLauncher: React.FC<SpacesLauncherProps> = ({
  open,
  favoriteSpaces,
  onToggleFavorite,
  onSelectSpace,
  onNavigateHash,
  onClose,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [localFavorites, setLocalFavorites] = useState<SpaceId[]>(DEFAULT_FAVORITE_SPACES);
  const [metrics, setMetrics] = useState<Record<SpaceId, SpaceLiveMetric>>(INITIAL_METRICS);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const activeFavorites = favoriteSpaces ?? localFavorites;

  const handleToggleFavorite = (space: SpaceId) => {
    if (onToggleFavorite) {
      onToggleFavorite(space);
      return;
    }
    setLocalFavorites((prev) =>
      prev.includes(space) ? prev.filter((id) => id !== space) : [...prev, space],
    );
  };

  const loadLiveMetrics = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);

    const [finRes, studyRes, devRes, bizRes, healthRes, objRes, discRes] =
      await Promise.allSettled([
        getFinanceSummary(),
        getStudyDashboard(),
        getDevDashboard(),
        getBusinessDashboard('BRL'),
        getHealthDashboard(),
        getObjectives(),
        getDiscoveryProfile(),
      ]);

    const next: Record<SpaceId, SpaceLiveMetric> = { ...INITIAL_METRICS };
    let firstError: unknown = null;
    let successCount = 0;

    if (finRes.status === 'fulfilled') {
      successCount += 1;
      const count = finRes.value.transactions.length;
      next.finance = {
        headline: formatCurrencyCents(finRes.value.summary.netWorthCents, finRes.value.summary.currency),
        detail:
          count === 0
            ? 'Nenhum lançamento registrado'
            : pluralizePt(count, 'lançamento registrado', 'lançamentos registrados'),
        available: true,
      };
    } else {
      firstError = firstError ?? finRes.reason;
      next.finance = { headline: '—', detail: 'Indisponível no momento', available: false };
    }

    if (studyRes.status === 'fulfilled') {
      successCount += 1;
      const due = studyRes.value.retention.dueCards;
      const subjCount = studyRes.value.subjects.length;
      next.study = {
        headline: pluralizePt(due, 'revisão pendente', 'revisões pendentes'),
        detail:
          subjCount === 0
            ? 'Nenhuma disciplina cadastrada'
            : pluralizePt(subjCount, 'disciplina ativa', 'disciplinas ativas'),
        available: true,
      };
    } else {
      firstError = firstError ?? studyRes.reason;
      next.study = { headline: '—', detail: 'Indisponível no momento', available: false };
    }

    if (devRes.status === 'fulfilled') {
      successCount += 1;
      const active = devRes.value.analytics.activeProjects;
      const sessions = devRes.value.analytics.totalAiSessions;
      next.dev = {
        headline: pluralizePt(active, 'projeto ativo', 'projetos ativos'),
        detail:
          sessions === 0
            ? 'Nenhuma sessão registrada'
            : pluralizePt(sessions, 'sessão de IA', 'sessões de IA'),
        available: true,
      };
    } else {
      firstError = firstError ?? devRes.reason;
      next.dev = { headline: '—', detail: 'Indisponível no momento', available: false };
    }

    if (bizRes.status === 'fulfilled') {
      successCount += 1;
      const mrr = bizRes.value.metrics.mrrCents;
      const openLeads = bizRes.value.metrics.openPipelineCount;
      next.business = {
        headline: `${formatCurrencyCents(mrr, bizRes.value.metrics.currency)}/mês`,
        detail:
          openLeads === 0
            ? 'Pipeline sem oportunidades abertas'
            : pluralizePt(openLeads, 'oportunidade aberta', 'oportunidades abertas'),
        available: true,
      };
    } else {
      firstError = firstError ?? bizRes.reason;
      next.business = { headline: '—', detail: 'Indisponível no momento', available: false };
    }

    if (healthRes.status === 'fulfilled') {
      successCount += 1;
      const ml = healthRes.value.analytics.todayHydrationMl;
      const workouts = healthRes.value.analytics.workoutCount;
      next.health = {
        headline: `${ml} ml hoje`,
        detail:
          workouts === 0
            ? 'Nenhum treino registrado'
            : pluralizePt(workouts, 'treino registrado', 'treinos registrados'),
        available: true,
      };
    } else {
      firstError = firstError ?? healthRes.reason;
      next.health = { headline: '—', detail: 'Indisponível no momento', available: false };
    }

    if (objRes.status === 'fulfilled') {
      successCount += 1;
      const total = objRes.value.objectives.length;
      const completed = objRes.value.objectives.filter(
        (o) => o.progress?.status === 'completed',
      ).length;
      next.objectives = {
        headline: pluralizePt(total, 'objetivo ativo', 'objetivos ativos'),
        detail:
          total === 0
            ? 'Nenhum objetivo criado'
            : pluralizePt(completed, 'concluído', 'concluídos'),
        available: true,
      };
    } else {
      firstError = firstError ?? objRes.reason;
      next.objectives = { headline: '—', detail: 'Indisponível no momento', available: false };
    }

    if (discRes.status === 'fulfilled') {
      successCount += 1;
      const entries = discRes.value.summary.knowledgeCount;
      const areas = discRes.value.summary.areasCount;
      next.discovery = {
        headline: pluralizePt(entries, 'memória salva', 'memórias salvas'),
        detail:
          areas === 0
            ? 'Personalização opcional disponível'
            : pluralizePt(areas, 'área selecionada', 'áreas selecionadas'),
        available: true,
      };
    } else {
      firstError = firstError ?? discRes.reason;
      next.discovery = { headline: '—', detail: 'Indisponível no momento', available: false };
    }

    setMetrics(next);
    if (successCount === 0 && firstError) {
      setErrorMessage(formatApiError(firstError));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (open) {
      void loadLiveMetrics();
    }
  }, [open, loadLiveMetrics]);

  if (!open) return null;

  const favoriteDefs = SPACE_DEFINITIONS.filter((s) => activeFavorites.includes(s.id));

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="META Espaços"
      data-testid="spaces-launcher"
      initial={prefersReducedMotion ? undefined : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={prefersReducedMotion ? { duration: 0.06 } : ORION_SHEET_TRANSITION}
      className="meta-space-canvas fixed inset-0 z-[75] overflow-y-auto"
      style={{
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-interface)',
      }}
    >
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10 space-y-8 pb-16">
        {/* Editorial Header */}
        <header className="flex items-start justify-between gap-4">
          <div>
            <p
              className="text-[11px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: 'var(--text-muted)' }}
            >
              SEU UNIVERSO
            </p>
            <h1
              className="text-3xl sm:text-4xl font-normal tracking-tight mt-1"
              style={{ fontFamily: 'var(--font-editorial)' }}
            >
              Espaços
            </h1>
            <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
              Ambientes independentes conectados aos seus dados reais.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 pt-1">
            <button
              type="button"
              onClick={() => void loadLiveMetrics()}
              disabled={loading}
              aria-label="Atualizar métricas"
              className="meta-glass-pill inline-flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 transition-opacity hover:opacity-80 disabled:opacity-50"
              style={{
                color: 'var(--text-secondary)',
              }}
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Espaços"
              className="meta-glass-pill inline-flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 transition-opacity hover:opacity-80"
              style={{
                color: 'var(--text-primary)',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {errorMessage && (
          <WorkspaceErrorBanner message={errorMessage} onRetry={() => void loadLiveMetrics()} />
        )}

        {onNavigateHash && (
          <section aria-label="Central e integrações" className="space-y-3">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-sm font-semibold">Central &amp; Integrações</h2>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Acesso rápido
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <button
                type="button"
                data-testid="space-utility-command"
                onClick={() => onNavigateHash('#v3-command')}
                className="meta-glass-card group p-4 text-left flex items-start gap-3 active:scale-[0.985]"
              >
                <span
                  className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <CommandIcon size={16} />
                </span>
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="text-sm font-semibold flex items-center gap-1.5">
                    Command Center
                    <ArrowUpRight size={13} style={{ color: 'var(--text-muted)' }} />
                  </span>
                  <span className="block text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    Briefing, prioridades e visão geral
                  </span>
                </span>
              </button>

              <button
                type="button"
                data-testid="space-utility-integrations"
                onClick={() => onNavigateHash('#v3-integrations')}
                className="meta-glass-card group p-4 text-left flex items-start gap-3 active:scale-[0.985]"
              >
                <span
                  className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                  style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}
                >
                  <Plug size={16} />
                </span>
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="text-sm font-semibold flex items-center gap-1.5">
                    Integrações
                    <ArrowUpRight size={13} style={{ color: 'var(--text-muted)' }} />
                  </span>
                  <span className="block text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    Conectores, permissões e serviços
                  </span>
                </span>
              </button>

              <button
                type="button"
                data-testid="space-utility-library"
                onClick={() => onNavigateHash('#v3-library')}
                className="meta-glass-card group p-4 text-left flex items-start gap-3 active:scale-[0.985]"
              >
                <span
                  className="inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0"
                  style={{ backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' }}
                >
                  <BookOpen size={16} />
                </span>
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="text-sm font-semibold flex items-center gap-1.5">
                    Biblioteca de Conhecimento
                    <ArrowUpRight size={13} style={{ color: 'var(--text-muted)' }} />
                  </span>
                  <span className="block text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    Knowledge Library · memórias e referências
                  </span>
                </span>
              </button>
            </div>
          </section>
        )}

        {/* Favoritos Grid */}
        <section aria-label="Espaços favoritos" className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-sm font-semibold">Favoritos</h2>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {pluralizePt(favoriteDefs.length, 'espaço fixado', 'espaços fixados')}
            </span>
          </div>

          {favoriteDefs.length === 0 ? (
            <div className="meta-glass-card p-6 text-center">
              <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                Toque na estrela em qualquer espaço abaixo para fixá-lo nos seus favoritos.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {favoriteDefs.map((space, index) => {
                const metric = metrics[space.id];
                return (
                  <motion.button
                    key={space.id}
                    type="button"
                    data-testid={`space-favorite-${space.id}`}
                    onClick={() => onSelectSpace(space.id)}
                    initial={prefersReducedMotion ? undefined : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0.06 }
                        : { ...SPRING_SNAPPY, delay: index * 0.03 }
                    }
                    className="meta-glass-card group p-5 text-left flex flex-col justify-between gap-4 active:scale-[0.985]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span
                        className="inline-flex items-center justify-center w-10 h-10 rounded-2xl shrink-0"
                        style={{ backgroundColor: space.badgeBg, color: space.badgeFg }}
                      >
                        {space.icon}
                      </span>
                      <span
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <ArrowUpRight size={15} />
                      </span>
                    </div>

                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold">{space.label}</p>
                      <p
                        className="text-xl sm:text-2xl font-normal tracking-tight tabular-nums leading-snug break-words"
                        style={{ fontFamily: 'var(--font-editorial)' }}
                      >
                        {loading && !metric.available ? 'Carregando...' : metric.headline}
                      </p>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        {metric.detail}
                      </p>
                    </div>
                  </motion.button>
                );
              })}
            </div>
          )}
        </section>

        {/* Todos os espaços List */}
        <section aria-label="Todos os espaços" className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-sm font-semibold">Todos os espaços</h2>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {pluralizePt(SPACE_DEFINITIONS.length, 'espaço', 'espaços')}
            </span>
          </div>

          <div className="meta-glass-card overflow-hidden">
            <ul>
              {SPACE_DEFINITIONS.map((space, idx) => {
                const isFav = activeFavorites.includes(space.id);
                const metric = metrics[space.id];
                return (
                  <li
                    key={space.id}
                    className="flex items-center justify-between gap-2 px-4 py-3 sm:px-5"
                    style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
                  >
                    <button
                      type="button"
                      data-testid={`space-row-${space.id}`}
                      onClick={() => onSelectSpace(space.id)}
                      className="flex-1 min-w-0 flex items-center gap-3.5 text-left min-h-[44px] py-1 transition-opacity hover:opacity-85"
                    >
                      <span
                        className="inline-flex items-center justify-center w-10 h-10 rounded-xl shrink-0"
                        style={{ backgroundColor: space.badgeBg, color: space.badgeFg }}
                      >
                        {space.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold">{space.label}</span>
                          {metric.available && (
                            <span
                              className="hidden sm:inline text-xs tabular-nums"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              · {metric.headline}
                            </span>
                          )}
                        </div>
                        <p className="text-xs leading-snug mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {space.subtitle}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid={`space-star-${space.id}`}
                        onClick={() => handleToggleFavorite(space.id)}
                        aria-label={
                          isFav
                            ? `Remover ${space.label} dos favoritos`
                            : `Adicionar ${space.label} aos favoritos`
                        }
                        aria-pressed={isFav}
                        className="inline-flex items-center justify-center w-11 h-11 rounded-full transition-colors"
                        style={{
                          color: isFav ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                      >
                        <Star size={16} fill={isFav ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectSpace(space.id)}
                        aria-label={`Abrir ${space.label}`}
                        className="inline-flex items-center justify-center w-9 h-9 rounded-full"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <ArrowUpRight size={15} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <motion.p
          initial={prefersReducedMotion ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25, ease: META_EASE }}
          className="text-center text-xs"
          style={{ color: 'var(--text-muted)' }}
        >
          Todos os números exibidos vêm exclusivamente dos seus registros salvos.
        </motion.p>
      </div>
    </motion.div>
  );
};
