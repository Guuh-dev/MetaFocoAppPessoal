import React, { useCallback, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  BookOpen,
  ChevronRight,
  Command as CommandIcon,
  Plug,
  RefreshCw,
  Star,
  X,
} from 'lucide-react';
import {
  META_EASE,
  ORION_SHEET_TRANSITION,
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

    setMetrics((prev) => {
      const merged = { ...next };
      for (const id of Object.keys(next) as SpaceId[]) {
        if (!next[id].available && prev[id].available) {
          merged[id] = prev[id];
        }
      }
      return merged;
    });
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
  const utilityItems = [
    {
      id: 'command',
      label: 'Command Center',
      description: 'Briefing, prioridades e visão geral',
      hash: '#v3-command',
      icon: <CommandIcon size={15} />,
      bg: 'var(--accent-soft)',
      fg: 'var(--accent)',
    },
    {
      id: 'integrations',
      label: 'Integrações',
      description: 'Conectores, permissões e serviços',
      hash: '#v3-integrations',
      icon: <Plug size={15} />,
      bg: 'var(--pastel-sage-bg)',
      fg: 'var(--pastel-sage-fg)',
    },
    {
      id: 'library',
      label: 'Biblioteca de Conhecimento',
      description: 'Knowledge Library · memórias e referências',
      hash: '#v3-library',
      icon: <BookOpen size={15} />,
      bg: 'var(--pastel-lavender-bg)',
      fg: 'var(--pastel-lavender-fg)',
    },
  ] as const;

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
        paddingTop: 'var(--sat)',
        paddingLeft: 'var(--sal)',
        paddingRight: 'var(--sar)',
      }}
    >
      <div className="mx-auto w-full max-w-5xl space-y-6 px-4 pt-4 pb-[calc(var(--sab)+7rem)] sm:px-8 sm:pt-6">
        {/* A. Compact editorial header */}
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p
              className="text-[10px] font-semibold uppercase tracking-[0.14em]"
              style={{ color: 'var(--text-muted)' }}
            >
              Seu universo
            </p>
            <h1
              className="mt-1 text-[30px] font-normal leading-none tracking-tight sm:text-[34px]"
              style={{ fontFamily: 'var(--font-editorial)' }}
            >
              Espaços
            </h1>
            <p className="mt-1.5 text-[12px] leading-snug sm:text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Ambientes independentes conectados aos seus dados reais.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => void loadLiveMetrics()}
              disabled={loading}
              aria-label="Atualizar métricas"
              className="inline-flex h-12 w-12 items-center justify-center rounded-full border transition-opacity hover:opacity-80 active:scale-[0.96] disabled:opacity-50"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar Espaços"
              className="inline-flex h-12 w-12 items-center justify-center rounded-full border transition-opacity hover:opacity-80 active:scale-[0.96]"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <X size={17} />
            </button>
          </div>
        </header>

        {errorMessage && (
          <WorkspaceErrorBanner message={errorMessage} onRetry={() => void loadLiveMetrics()} />
        )}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-8">
          <div className="min-w-0 space-y-6">
            {/* B. Favorites — compact 2-column mobile grid */}
            <section aria-label="Espaços favoritos" className="space-y-3">
              <div className="flex items-center justify-between px-0.5">
                <h2 className="text-[15px] font-semibold">Favoritos</h2>
                <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  {pluralizePt(favoriteDefs.length, 'espaço fixado', 'espaços fixados')}
                </span>
              </div>

              {favoriteDefs.length === 0 ? (
                <div
                  className="rounded-[18px] border p-4"
                  style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                >
                  <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    Toque na estrela em qualquer espaço abaixo para fixá-lo nos seus favoritos.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {favoriteDefs.map((space) => {
                    const metric = metrics[space.id];
                    return (
                      <button
                        key={space.id}
                        type="button"
                        data-testid={`space-favorite-${space.id}`}
                        onClick={() => onSelectSpace(space.id)}
                        className="group flex min-h-[132px] flex-col justify-between gap-3 rounded-[20px] border p-3.5 text-left transition-transform active:scale-[0.985] sm:p-4"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <span
                          className="inline-flex h-9 w-9 items-center justify-center rounded-[12px] shrink-0"
                          style={{ backgroundColor: space.badgeBg, color: space.badgeFg }}
                        >
                          {space.icon}
                        </span>
                        <span className="min-w-0 space-y-0.5">
                          <span className="block truncate text-[13.5px] font-semibold leading-tight">
                            {space.label}
                          </span>
                          <span
                            className="block truncate text-[19px] font-normal leading-tight tracking-tight tabular-nums sm:text-[21px]"
                            style={{ fontFamily: 'var(--font-editorial)' }}
                          >
                            {loading && !metric.available ? (
                              <span
                                className="inline-block h-4 w-14 animate-pulse rounded-md align-middle"
                                style={{ backgroundColor: 'var(--bg-card-soft)' }}
                              />
                            ) : (
                              metric.headline
                            )}
                          </span>
                          <span className="block truncate text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                            {metric.detail}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* C. All spaces — single grouped list, no redundant arrows */}
            <section aria-label="Todos os espaços" className="space-y-3">
              <div className="flex items-center justify-between px-0.5">
                <h2 className="text-[15px] font-semibold">Todos os espaços</h2>
                <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  {pluralizePt(SPACE_DEFINITIONS.length, 'espaço', 'espaços')}
                </span>
              </div>

              <div
                className="overflow-hidden rounded-[20px] border"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
              >
                <ul>
                  {SPACE_DEFINITIONS.map((space, idx) => {
                    const isFav = activeFavorites.includes(space.id);
                    return (
                      <li
                        key={space.id}
                        className="flex items-center gap-1 pr-2 sm:pr-3"
                        style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
                      >
                        <button
                          type="button"
                          data-testid={`space-row-${space.id}`}
                          onClick={() => onSelectSpace(space.id)}
                          className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3 px-4 py-2 text-left transition-opacity hover:opacity-85"
                        >
                          <span
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px]"
                            style={{ backgroundColor: space.badgeBg, color: space.badgeFg }}
                          >
                            {space.icon}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-semibold leading-snug">
                              {space.label}
                            </span>
                            <span
                              className="mt-0.5 block truncate text-[11.5px] leading-snug"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {space.subtitle}
                            </span>
                          </span>
                        </button>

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
                          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-colors active:scale-[0.94]"
                          style={{
                            color: isFav ? 'var(--accent)' : 'var(--text-muted)',
                          }}
                        >
                          <Star size={17} fill={isFav ? 'currentColor' : 'none'} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>
          </div>

          {/* D. Quick access — one compact grouped card */}
          {onNavigateHash && (
            <aside className="space-y-3 lg:sticky lg:top-4" aria-label="Acesso rápido">
              <div className="flex items-center justify-between px-0.5">
                <h2 className="text-[15px] font-semibold">Acesso rápido</h2>
                <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  Ferramentas
                </span>
              </div>
              <div
                className="overflow-hidden rounded-[20px] border"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
              >
                {utilityItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`space-utility-${item.id}`}
                    onClick={() => onNavigateHash(item.hash)}
                    className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left transition-opacity hover:opacity-85 active:scale-[0.995]"
                    style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
                  >
                    <span
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"
                      style={{ backgroundColor: item.bg, color: item.fg }}
                    >
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-semibold leading-snug">
                        {item.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                        {item.description}
                      </span>
                    </span>
                    <ChevronRight size={15} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
                  </button>
                ))}
              </div>
            </aside>
          )}
        </div>

        <motion.p
          initial={prefersReducedMotion ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25, ease: META_EASE }}
          className="pb-1 text-center text-[11px]"
          style={{ color: 'var(--text-muted)' }}
        >
          Todos os números exibidos vêm exclusivamente dos seus registros salvos.
        </motion.p>
      </div>
    </motion.div>
  );
};
