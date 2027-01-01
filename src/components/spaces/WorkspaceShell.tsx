import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  Code2,
  Compass,
  GraduationCap,
  HeartPulse,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Star,
  Target,
  Wallet,
  X,
} from 'lucide-react';
import {
  BottomSheetModal,
  META_EASE,
  ORION_SHEET_TRANSITION,
  SPRING_SNAPPY,
} from '../MotionPrimitives';

export type SpaceId =
  | 'finance'
  | 'study'
  | 'dev'
  | 'business'
  | 'health'
  | 'objectives'
  | 'discovery';

export interface SpaceDefinition {
  id: SpaceId;
  label: string;
  subtitle: string;
  hashRoute: string;
  badgeBg: string;
  badgeFg: string;
  icon: React.ReactNode;
}

export const SPACE_DEFINITIONS: readonly SpaceDefinition[] = [
  {
    id: 'finance',
    label: 'Finanças',
    subtitle: 'Patrimônio, lançamentos, orçamentos e metas',
    hashRoute: '#v3-finance',
    badgeBg: 'var(--pastel-sage-bg)',
    badgeFg: 'var(--pastel-sage-fg)',
    icon: <Wallet size={17} />,
  },
  {
    id: 'study',
    label: 'Estudos',
    subtitle: 'Disciplinas, revisões espaçadas e notas',
    hashRoute: '#v3-study',
    badgeBg: 'var(--pastel-lavender-bg)',
    badgeFg: 'var(--pastel-lavender-fg)',
    icon: <GraduationCap size={17} />,
  },
  {
    id: 'dev',
    label: 'Dev',
    subtitle: 'Projetos, tarefas, dívida técnica e sessões IA',
    hashRoute: '#v3-dev',
    badgeBg: 'var(--pastel-slate-bg)',
    badgeFg: 'var(--pastel-slate-fg)',
    icon: <Code2 size={17} />,
  },
  {
    id: 'business',
    label: 'Negócios',
    subtitle: 'Receita recorrente, clientes e pipeline',
    hashRoute: '#v3-business',
    badgeBg: 'var(--pastel-amber-bg)',
    badgeFg: 'var(--pastel-amber-fg)',
    icon: <Briefcase size={17} />,
  },
  {
    id: 'health',
    label: 'Saúde',
    subtitle: 'Hidratação, sono e treinos registrados',
    hashRoute: '#v3-health',
    badgeBg: 'var(--pastel-rose-bg)',
    badgeFg: 'var(--pastel-rose-fg)',
    icon: <HeartPulse size={17} />,
  },
  {
    id: 'objectives',
    label: 'Objetivos',
    subtitle: 'Roadmap, marcos e progresso real',
    hashRoute: '#v3-objectives',
    badgeBg: 'var(--accent-soft)',
    badgeFg: 'var(--accent)',
    icon: <Target size={17} />,
  },
  {
    id: 'discovery',
    label: 'Orion Discovery',
    subtitle: 'Meu Universo: interesses, contexto e biblioteca de conhecimento',
    hashRoute: '#v3-discovery',
    badgeBg: 'var(--pastel-lavender-bg)',
    badgeFg: 'var(--pastel-lavender-fg)',
    icon: <Compass size={17} />,
  },
];

export const DEFAULT_FAVORITE_SPACES: SpaceId[] = ['finance', 'dev', 'objectives'];

export function getSpaceDefinition(spaceId: SpaceId): SpaceDefinition {
  return SPACE_DEFINITIONS.find((item) => item.id === spaceId) ?? SPACE_DEFINITIONS[0];
}

export interface WorkspaceTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

export interface SpaceWorkspaceProps {
  onBack: () => void;
  onClose: () => void;
  onSelectSpace?: (space: SpaceId) => void;
  favoriteSpaces?: SpaceId[];
  onToggleFavorite?: (space: SpaceId) => void;
}

interface WorkspaceShellProps<T extends string> {
  spaceId: SpaceId | 'integrations';
  spaceMeta?: SpaceDefinition;
  title?: string;
  subtitle?: string;
  tabs: ReadonlyArray<WorkspaceTabItem<T>>;
  activeTab: T;
  onTabChange: (tab: T) => void;
  onBack: () => void;
  onClose: () => void;
  onSelectSpace?: (space: SpaceId) => void;
  favoriteSpaces?: SpaceId[];
  onToggleFavorite?: (space: SpaceId) => void;
  onRefresh?: () => void;
  loading?: boolean;
  primaryAction?: React.ReactNode;
  headerExtra?: React.ReactNode;
  sheetOpen?: boolean;
  sheetTitle?: string;
  onCloseSheet?: () => void;
  sheetContent?: React.ReactNode;
  children: React.ReactNode;
}

export function WorkspaceShell<T extends string>({
  spaceId,
  spaceMeta,
  title,
  subtitle,
  tabs,
  activeTab,
  onTabChange,
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces = DEFAULT_FAVORITE_SPACES,
  onToggleFavorite,
  onRefresh,
  loading = false,
  primaryAction,
  headerExtra,
  sheetOpen = false,
  sheetTitle = 'Ação',
  onCloseSheet,
  sheetContent,
  children,
}: WorkspaceShellProps<T>) {
  const prefersReducedMotion = useReducedMotion();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const tabStripRef = useRef<HTMLElement | null>(null);
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const strip = tabStripRef.current;
    const button = tabButtonRefs.current[activeTab];
    if (!strip || !button) return;
    const targetLeft = button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
    strip.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [activeTab, prefersReducedMotion]);

  const meta = spaceMeta ?? getSpaceDefinition(spaceId as SpaceId);
  const resolvedTitle = title ?? meta.label;
  const resolvedSubtitle = subtitle ?? meta.subtitle;
  const isFavorite = spaceId !== 'integrations' && favoriteSpaces.includes(spaceId);

  const pinnedDefs = SPACE_DEFINITIONS.filter((s) => favoriteSpaces.includes(s.id));
  const otherDefs = SPACE_DEFINITIONS.filter((s) => !favoriteSpaces.includes(s.id));

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`Espaço ${resolvedTitle}`}
      data-testid={`workspace-${spaceId}`}
      initial={prefersReducedMotion ? undefined : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={prefersReducedMotion ? { duration: 0.06 } : ORION_SHEET_TRANSITION}
      className="meta-space-canvas fixed inset-0 z-[75] flex overflow-hidden"
      style={{
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-interface)',
      }}
    >
      {/* Desktop Collapsible Sidebar */}
      <aside
        aria-label="Navegação de espaços"
        className={`meta-glass-sidebar hidden md:flex flex-col shrink-0 transition-[width] duration-200 pt-[var(--sat)] ${
          sidebarCollapsed ? 'w-[74px]' : 'w-[252px]'
        }`}
      >
        <div
          className="flex items-center justify-between gap-2 px-3.5 py-4"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-2 min-w-0 min-h-[44px] text-left rounded-xl px-2 py-1.5 transition-opacity hover:opacity-80"
              style={{ color: 'var(--text-primary)' }}
            >
              <LayoutGrid size={15} style={{ color: 'var(--accent)' }} />
              <span className="text-xs font-semibold tracking-wide uppercase truncate">
                Espaços
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80 ml-auto"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              color: 'var(--text-secondary)',
            }}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {sidebarCollapsed && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Todos os espaços"
              title="Todos os espaços"
              className="w-full flex items-center justify-center h-11 rounded-xl transition-opacity hover:opacity-80"
              style={{
                backgroundColor: 'var(--bg-card-soft)',
                color: 'var(--text-secondary)',
              }}
            >
              <LayoutGrid size={16} />
            </button>
          )}

          {/* Favoritos */}
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <p
                className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Favoritos
              </p>
            )}
            {pinnedDefs.map((space) => {
              const active = space.id === spaceId;
              return (
                <button
                  key={space.id}
                  type="button"
                  title={space.label}
                  onClick={() => onSelectSpace?.(space.id)}
                  className={`relative w-full flex items-center gap-2.5 rounded-xl px-2.5 h-11 text-left transition-colors ${
                    sidebarCollapsed ? 'justify-center' : ''
                  }`}
                  style={{
                    color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                  }}
                >
                  {active && (
                    <motion.span
                      layoutId="workspace-sidebar-active"
                      transition={prefersReducedMotion ? { duration: 0.06 } : SPRING_SNAPPY}
                      className="meta-glass-pill absolute inset-0"
                      style={{ backgroundColor: 'var(--accent)', borderRadius: '12px' }}
                    />
                  )}
                  <span className="relative z-10 shrink-0">{space.icon}</span>
                  {!sidebarCollapsed && (
                    <span className="relative z-10 text-xs font-medium truncate">
                      {space.label}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Demais espaços */}
          {otherDefs.length > 0 && (
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <p
                  className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Outros espaços
                </p>
              )}
              {otherDefs.map((space) => {
                const active = space.id === spaceId;
                return (
                  <button
                    key={space.id}
                    type="button"
                    title={space.label}
                    onClick={() => onSelectSpace?.(space.id)}
                    className={`relative w-full flex items-center gap-2.5 rounded-xl px-2.5 h-11 text-left transition-colors ${
                      sidebarCollapsed ? 'justify-center' : ''
                    }`}
                    style={{
                      color: active ? 'var(--accent-fg)' : 'var(--text-muted)',
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId="workspace-sidebar-active"
                        transition={prefersReducedMotion ? { duration: 0.06 } : SPRING_SNAPPY}
                        className="meta-glass-pill absolute inset-0"
                        style={{ backgroundColor: 'var(--accent)', borderRadius: '12px' }}
                      />
                    )}
                    <span className="relative z-10 shrink-0">{space.icon}</span>
                    {!sidebarCollapsed && (
                      <span className="relative z-10 text-xs font-medium truncate">
                        {space.label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="p-2.5 pb-[calc(var(--sab)+0.65rem)]"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className={`w-full flex items-center gap-2 h-12 px-3 rounded-xl text-xs font-medium transition-opacity hover:opacity-80 ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              color: 'var(--text-secondary)',
            }}
          >
            <X size={14} />
            {!sidebarCollapsed && <span>Voltar ao META</span>}
          </button>
        </div>
      </aside>

      {/* Main Full-Width Workspace Canvas */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div
          className="px-4 pt-[calc(var(--sat)+0.65rem)] pb-2.5 sm:px-7 shrink-0"
          style={{
            borderBottom: '1px solid var(--border-subtle)',
            backgroundColor: 'color-mix(in srgb, var(--bg-app) 92%, transparent)',
          }}
        >
          {/* Mobile Header (< sm): two-row layout guarantees zero title/subtitle truncation on 360px–390px */}
          <div className="sm:hidden space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onBack}
                aria-label="Voltar para Espaços"
                className="inline-flex min-h-[48px] items-center gap-1.5 pl-3 pr-3.5 rounded-full text-xs font-semibold shrink-0 transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <ArrowLeft size={16} />
                <span className="hidden min-[400px]:inline">Espaços</span>
              </button>

              <div className="flex items-center gap-2 shrink-0 [&_button]:min-h-[44px] [&_button]:min-w-[44px] [&_button]:justify-center">
                {headerExtra}
                {primaryAction}
                {onRefresh && (
                  <button
                    type="button"
                    onClick={onRefresh}
                    disabled={loading}
                    aria-label="Atualizar dados"
                    className="inline-flex items-center justify-center w-12 h-12 rounded-full transition-transform active:scale-[0.96] disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-secondary)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar espaço"
                  className="inline-flex items-center justify-center w-12 h-12 rounded-full transition-transform active:scale-[0.96]"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="inline-flex items-center justify-center w-7 h-7 rounded-[10px] shrink-0"
                  style={{ backgroundColor: meta.badgeBg, color: meta.badgeFg }}
                >
                  {meta.icon}
                </span>
                <h1
                  className="truncate text-[24px] leading-tight font-normal tracking-tight"
                  style={{ fontFamily: 'var(--font-editorial)' }}
                >
                  {resolvedTitle}
                </h1>
                {onToggleFavorite && spaceId !== 'integrations' && (
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(spaceId)}
                    aria-label={isFavorite ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full shrink-0 transition-transform active:scale-[0.92]"
                    style={{
                      color: isFavorite ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    <Star size={15} fill={isFavorite ? 'currentColor' : 'none'} />
                  </button>
                )}
              </div>
              <p
                className="text-xs leading-snug"
                style={{ color: 'var(--text-secondary)' }}
              >
                {resolvedSubtitle}
              </p>
            </div>
          </div>

          {/* Desktop & Tablet Header (>= sm) */}
          <div className="hidden sm:flex mx-auto max-w-6xl items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <button
                type="button"
                onClick={onBack}
                aria-label="Voltar para Espaços"
                className="md:hidden shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-full transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <ArrowLeft size={17} />
              </button>
              <div className="min-w-0 pt-0.5">
                <div className="flex items-center gap-2">
                  <span
                    className="inline-flex items-center justify-center w-6 h-6 rounded-lg shrink-0"
                    style={{ backgroundColor: meta.badgeBg, color: meta.badgeFg }}
                  >
                    {meta.icon}
                  </span>
                  <h1
                    className="text-xl sm:text-2xl font-normal tracking-tight"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    {resolvedTitle}
                  </h1>
                  {onToggleFavorite && spaceId !== 'integrations' && (
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(spaceId)}
                      aria-label={isFavorite ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
                      className="p-1.5 rounded-full transition-opacity hover:opacity-80 shrink-0"
                      style={{
                        color: isFavorite ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      <Star size={14} fill={isFavorite ? 'currentColor' : 'none'} />
                    </button>
                  )}
                </div>
                <p
                  className="text-xs sm:text-sm mt-0.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {resolvedSubtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 [&_button]:min-h-[44px] [&_button]:min-w-[44px] [&_button]:justify-center">
              {headerExtra}
              {primaryAction}
              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading}
                  aria-label="Atualizar dados"
                  className="inline-flex items-center justify-center w-11 h-11 rounded-full transition-opacity hover:opacity-80 disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    color: 'var(--text-secondary)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar espaço"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full transition-opacity hover:opacity-80"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Internal Workspace Pills */}
          {tabs.length > 0 && (
            <nav
              ref={tabStripRef}
              role="tablist"
              aria-label={`Seções de ${resolvedTitle}`}
              className="mx-auto max-w-6xl mt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-px-4 px-1 pb-1"
            >
              {tabs.map((tab) => {
                const active = tab.id === activeTab;
                return (
                  <button
                    key={tab.id}
                    ref={(node) => {
                      tabButtonRefs.current[tab.id] = node;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`${spaceId}-tab-${tab.id}`}
                    onClick={() => onTabChange(tab.id)}
                    className="relative inline-flex min-h-[48px] md:min-h-[44px] items-center gap-1.5 px-4 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-transform active:scale-[0.97]"
                    style={{
                      color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                      backgroundColor: active ? 'transparent' : 'var(--bg-card-soft)',
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId={`workspace-tab-pill-${spaceId}`}
                        transition={prefersReducedMotion ? { duration: 0.06 } : SPRING_SNAPPY}
                        className="meta-glass-pill absolute inset-0 rounded-full"
                        style={{ backgroundColor: 'var(--accent)' }}
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                    {typeof tab.count === 'number' && (
                      <span
                        className="relative z-10 text-[10px] px-1.5 py-0.5 rounded-full tabular-nums"
                        style={{
                          backgroundColor: active
                            ? 'color-mix(in srgb, var(--accent-fg) 16%, transparent)'
                            : 'var(--bg-card)',
                          color: active ? 'var(--accent-fg)' : 'var(--text-muted)',
                        }}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          )}
        </div>

        <main className="flex-1 overflow-y-auto px-4 pt-4 sm:px-7 sm:pt-5 pb-[calc(var(--sab)+7rem)]">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: prefersReducedMotion ? 0.06 : 0.16, ease: META_EASE }}
              className="mx-auto max-w-6xl space-y-5 pb-2"
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Contextual Bottom Sheet */}
      {sheetContent && onCloseSheet && (
        <BottomSheetModal
          open={sheetOpen}
          ariaLabel={sheetTitle}
          onBackdropClick={onCloseSheet}
          sheetClassName="w-full md:max-w-[480px] max-h-[88dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,calc(var(--sab)+1rem))] space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <h2
              className="text-lg font-normal tracking-tight"
              style={{ fontFamily: 'var(--font-editorial)', color: 'var(--text-primary)' }}
            >
              {sheetTitle}
            </h2>
            <button
              type="button"
              onClick={onCloseSheet}
              aria-label="Fechar painel"
              className="inline-flex items-center justify-center w-9 h-9 rounded-full"
              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
            >
              <X size={15} />
            </button>
          </div>
          {sheetContent}
        </BottomSheetModal>
      )}
    </motion.div>
  );
}

export const workspaceCardStyle: React.CSSProperties = {
  backgroundColor: 'var(--bg-card)',
  border: '1px solid var(--border-subtle)',
  borderRadius: '20px',
};

export const workspaceInputStyle: React.CSSProperties = {
  backgroundColor: 'var(--bg-card-soft)',
  border: '1px solid var(--border-strong)',
  color: 'var(--text-primary)',
  borderRadius: '12px',
  padding: '10px 14px',
  fontSize: '14px',
  width: '100%',
  minHeight: '44px',
};

export const WorkspaceErrorBanner: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="flex items-center justify-between gap-3 rounded-[16px] border px-3.5 py-2.5"
    style={{
      backgroundColor: 'color-mix(in srgb, var(--pastel-rose-bg) 42%, var(--bg-card))',
      borderColor: 'var(--border-subtle)',
      color: 'var(--text-primary)',
    }}
  >
    <div className="flex min-w-0 items-start gap-2">
      <AlertCircle size={15} className="mt-0.5 shrink-0" style={{ color: 'var(--pastel-rose-fg)' }} />
      <p className="text-[12px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
        {message}
      </p>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-[44px] shrink-0 items-center rounded-full border px-3.5 text-[11.5px] font-semibold transition-transform active:scale-[0.97]"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        Tentar novamente
      </button>
    )}
  </div>
);

export const WorkspaceLoadingState: React.FC<{ label?: string }> = ({
  label = 'Carregando dados do servidor...',
}) => (
  <div
    role="status"
    aria-busy="true"
    aria-label={label}
    className="space-y-3"
  >
    <div
      className="rounded-[20px] border p-4 space-y-3"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex items-center gap-3">
        <span
          className="h-10 w-10 shrink-0 animate-pulse rounded-[12px]"
          style={{ backgroundColor: 'var(--bg-card-soft)' }}
        />
        <span className="flex-1 space-y-2">
          <span className="block h-3.5 w-2/5 animate-pulse rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)' }} />
          <span className="block h-3 w-3/5 animate-pulse rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)' }} />
        </span>
      </div>
      <span className="block h-3 w-full animate-pulse rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)' }} />
    </div>
    <div
      className="rounded-[20px] border p-4 space-y-2.5"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
    >
      <span className="block h-3.5 w-1/3 animate-pulse rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)' }} />
      <span className="block h-3 w-4/5 animate-pulse rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)' }} />
      <span className="block h-3 w-2/3 animate-pulse rounded-full" style={{ backgroundColor: 'var(--bg-card-soft)' }} />
    </div>
    <span className="sr-only">{label}</span>
  </div>
);

export const WorkspaceEmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div
    className="rounded-[20px] border px-5 py-6 text-center space-y-2"
    style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
  >
    <p className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
      {title}
    </p>
    <p className="max-w-md mx-auto text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
      {description}
    </p>
    {actionLabel && onAction && (
      <div className="pt-2.5">
        <button
          type="button"
          onClick={onAction}
          className="meta-glass-pill inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-xs font-semibold transition-transform active:scale-[0.98] hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          {actionLabel}
        </button>
      </div>
    )}
  </div>
);
