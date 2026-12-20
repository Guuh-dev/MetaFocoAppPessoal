import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Calendar,
  Check,
  GraduationCap,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  Terminal,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { ChatThread } from '../../types/meta';

export const CLAUDE_PROJECTS_STORAGE_KEY = 'meta_claude_projects_v1';

export type ClaudeProjectFilter = 'mine' | 'archived';

export interface ClaudeProject {
  id: string;
  name: string;
  description: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  threadIds?: string[];
}

export interface ClaudeProjectsViewProps {
  onOpenDrawer: () => void;
  threads?: ChatThread[];
  activeProjectId?: string | null;
  onSelectProject?: (project: ClaudeProject | null) => void;
  onStartProjectChat?: (project: ClaudeProject) => void;
  onOpenThread?: (threadId: string) => void;
  onProjectsChange?: (projects: ClaudeProject[]) => void;
  hideShellHeader?: boolean;
  className?: string;
}

export function loadClaudeProjects(): ClaudeProject[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CLAUDE_PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ClaudeProject =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.archived === 'boolean'
    );
  } catch {
    return [];
  }
}

export function saveClaudeProjects(projects: ClaudeProject[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CLAUDE_PROJECTS_STORAGE_KEY, JSON.stringify(projects));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function formatPtBrRelativeDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'agora';
  const diffMs = Math.max(0, Date.now() - ts);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'agora';
  if (diffMin < 60) return `${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;
  const d = new Date(ts);
  return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
}

const HamburgerButtonIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path
      d="M3.75 7.25H16.25M3.75 12.75H12.75"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
    />
  </svg>
);

const FilterLinesIcon: React.FC = () => (
  <svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path
      d="M3.5 6H16.5M5.75 10H14.25M8.25 14H11.75"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
    />
  </svg>
);

const ProjectBoxGlyph: React.FC<{ size?: number }> = ({ size = 22 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M7.25 4.25H16.75C17.3023 4.25 17.75 4.69772 17.75 5.25V6.75H6.25V5.25C6.25 4.69772 6.69772 4.25 7.25 4.25Z"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <rect
      x="4.25"
      y="6.75"
      width="15.5"
      height="3.25"
      rx="1"
      stroke="currentColor"
      strokeWidth="1.8"
    />
    <path
      d="M5.5 10.25V18.25C5.5 19.0784 6.17157 19.75 7 19.75H17C17.8284 19.75 18.5 19.0784 18.5 18.25V10.25"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
    <path
      d="M9.75 13.75H14.25"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

const SquiggleGlyph: React.FC = () => (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M5 14.5C6.2 10.5 8.6 8 10.3 8C12 8 10.2 15.5 12.2 15.5C14.2 15.5 15.2 11 16.8 11C18.1 11 18.3 14.2 19.5 14.2"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const SKELETON_BAR_WIDTHS = ['42%', '68%', '35%', '76%', '49%', '62%'];

const VISION_CAPSULE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const SPATIAL_MODAL_SPRING = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 27,
  mass: 1,
};
const SEGMENTED_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 32,
  mass: 1,
};

const ClaudeProjectsViewInner: React.FC<ClaudeProjectsViewProps> = ({
  onOpenDrawer,
  threads = [],
  activeProjectId = null,
  onSelectProject,
  onStartProjectChat,
  onOpenThread,
  onProjectsChange,
  hideShellHeader = false,
  className = '',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [projects, setProjects] = useState<ClaudeProject[]>(() => loadClaudeProjects());
  const [filter, setFilter] = useState<ClaudeProjectFilter>('mine');
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [isShimmering, setIsShimmering] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [menuProjectId, setMenuProjectId] = useState<string | null>(null);

  // Create form state
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const shimmerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (shimmerTimerRef.current !== null) {
        window.clearTimeout(shimmerTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (createModalOpen) {
      const id = window.setTimeout(() => {
        nameInputRef.current?.focus();
      }, 90);
      return () => window.clearTimeout(id);
    }
  }, [createModalOpen]);

  const persistProjects = (next: ClaudeProject[]) => {
    setProjects(next);
    saveClaudeProjects(next);
    onProjectsChange?.(next);
  };

  const handleSwitchFilter = (nextFilter: ClaudeProjectFilter) => {
    setFilterMenuOpen(false);
    if (nextFilter === filter) return;
    setFilter(nextFilter);
    setSelectedProjectId(null);

    if (prefersReducedMotion) {
      setIsShimmering(false);
      return;
    }

    setIsShimmering(true);
    if (shimmerTimerRef.current !== null) {
      window.clearTimeout(shimmerTimerRef.current);
    }
    shimmerTimerRef.current = window.setTimeout(() => {
      setIsShimmering(false);
      shimmerTimerRef.current = null;
    }, 220);
  };

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = draftName.trim();
    if (!trimmedName) return;

    const now = new Date().toISOString();
    const created: ClaudeProject = {
      id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: trimmedName,
      description: draftDescription.trim(),
      archived: false,
      createdAt: now,
      updatedAt: now,
      threadIds: [],
    };

    const next = [created, ...projects];
    persistProjects(next);
    setDraftName('');
    setDraftDescription('');
    setCreateModalOpen(false);
    setFilter('mine');
    onSelectProject?.(created);
  };

  const handleToggleArchive = (projectId: string) => {
    const now = new Date().toISOString();
    const next = projects.map((p) =>
      p.id === projectId ? { ...p, archived: !p.archived, updatedAt: now } : p
    );
    persistProjects(next);
    setMenuProjectId(null);
    if (selectedProjectId === projectId) {
      setSelectedProjectId(null);
    }
  };

  const handleDeleteProject = (projectId: string) => {
    const next = projects.filter((p) => p.id !== projectId);
    persistProjects(next);
    setMenuProjectId(null);
    if (selectedProjectId === projectId) {
      setSelectedProjectId(null);
    }
    if (activeProjectId === projectId) {
      onSelectProject?.(null);
    }
  };

  const visibleProjects = useMemo(
    () =>
      projects
        .filter((p) => (filter === 'archived' ? p.archived : !p.archived))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [projects, filter]
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const matchingThreadsForSelected = useMemo(() => {
    if (!selectedProject) return [];
    const linkedIds = new Set(selectedProject.threadIds ?? []);
    const needle = selectedProject.name.toLowerCase();
    return threads.filter(
      (t) =>
        linkedIds.has(t.id) ||
        t.title.toLowerCase().includes(needle) ||
        t.messages.some((m) => m.content.toLowerCase().includes(needle))
    );
  }, [selectedProject, threads]);

  const isFilterHighlighted = filterMenuOpen || filter === 'archived';

  return (
    <div
      className={`relative flex flex-1 min-h-0 w-full flex-col select-none ${className}`}
      style={{
        backgroundColor: 'var(--claude-shell-outer, #000000)',
        color: 'var(--text-primary, #F2F0EA)',
      }}
    >
      {/* Outer #000000 Header */}
      {!hideShellHeader && (
        <header className="relative z-20 shrink-0 px-3.5 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Abrir menu lateral"
              className="meta-glass-pill meta-press-tactile flex h-10 w-10 items-center justify-center rounded-full transition-transform duration-150 active:scale-[0.97]"
              style={{
                backgroundColor:
                  'var(--glass-surface, var(--claude-pill-surface, #1E1E1D))',
                color: 'var(--text-primary, #F2F0EA)',
                border:
                  '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
              }}
            >
              <HamburgerButtonIcon />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setFilterMenuOpen((prev) => !prev)}
                aria-label="Filtrar projetos"
                aria-expanded={filterMenuOpen}
                className="meta-glass-pill meta-press-tactile flex h-9 w-11 items-center justify-center rounded-full transition-colors duration-200 active:scale-[0.97]"
                style={{
                  backgroundColor: isFilterHighlighted
                    ? 'var(--claude-blue-focus, #3B82F6)'
                    : 'var(--glass-surface, var(--claude-pill-surface, #1E1E1D))',
                  color: isFilterHighlighted
                    ? '#081426'
                    : 'var(--text-primary, #F2F0EA)',
                  border: isFilterHighlighted
                    ? '1px solid rgba(255,255,255,0.28)'
                    : '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                  boxShadow:
                    'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.22))',
                }}
              >
                <FilterLinesIcon />
              </button>

              <AnimatePresence>
                {filterMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setFilterMenuOpen(false)}
                    />
                    <motion.div
                      role="menu"
                      aria-label="Filtro de projetos"
                      initial={
                        prefersReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, scale: 0.94, y: -6 }
                      }
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={
                        prefersReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, scale: 0.96, y: -4 }
                      }
                      transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: VISION_CAPSULE_EASE }}
                      className="meta-glass-surface absolute right-0 top-11 z-40 w-[196px] overflow-hidden rounded-[18px] p-1.5 shadow-2xl"
                      style={{
                        backgroundColor: 'var(--claude-popover-bg, #262624)',
                        backdropFilter: 'blur(20px) saturate(150%)',
                        WebkitBackdropFilter: 'blur(20px) saturate(150%)',
                        border:
                          '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.14)))',
                        boxShadow:
                          'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2)), var(--glass-shadow, 0 16px 36px rgba(0,0,0,0.42))',
                        willChange: 'transform, opacity',
                      }}
                    >
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={filter === 'mine'}
                        onClick={() => handleSwitchFilter('mine')}
                        className="flex w-full items-center justify-between rounded-[12px] px-3 py-2.5 text-left text-[14.5px] transition-colors hover:bg-white/5"
                        style={{
                          color:
                            filter === 'mine'
                              ? '#60A5FA'
                              : 'var(--text-primary, #F2F0EA)',
                        }}
                      >
                        <span className="flex items-center gap-2.5">
                          <User className="h-4 w-4 shrink-0" />
                          <span>Seus</span>
                        </span>
                        {filter === 'mine' && <Check className="h-4 w-4 shrink-0" />}
                      </button>

                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={filter === 'archived'}
                        onClick={() => handleSwitchFilter('archived')}
                        className="flex w-full items-center justify-between rounded-[12px] px-3 py-2.5 text-left text-[14.5px] transition-colors hover:bg-white/5"
                        style={{
                          color:
                            filter === 'archived'
                              ? '#60A5FA'
                              : 'var(--text-primary, #F2F0EA)',
                        }}
                      >
                        <span className="flex items-center gap-2.5">
                          <Archive className="h-4 w-4 shrink-0" />
                          <span>Arquivados</span>
                        </span>
                        {filter === 'archived' && <Check className="h-4 w-4 shrink-0" />}
                      </button>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>
          </div>

          <h1 className="mt-2.5 px-1 text-[26px] font-semibold leading-tight tracking-[-0.02em]">
            Projetos
          </h1>
        </header>
      )}

      {/* Inset Rounded-28px Glass Card */}
      <div
        className="meta-glass-surface relative mx-1.5 flex flex-1 min-h-0 flex-col overflow-hidden rounded-[28px]"
        style={{
          backgroundColor: 'var(--claude-card-inset, #141413)',
          border:
            '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
          boxShadow:
            'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.14))',
        }}
      >
        {/* Segmented Control Sliding Pill (420ms, Linear/iOS concentric glass) */}
        {!selectedProject && (
          <div className="flex shrink-0 items-center justify-center px-4 pt-3.5 pb-1">
            <div
              role="tablist"
              aria-label="Filtrar projetos por status"
              className="meta-glass-pill relative grid h-[38px] w-full max-w-[236px] grid-cols-2 items-center rounded-full p-[3px]"
              style={{
                backgroundColor:
                  'var(--glass-surface, var(--claude-pill-surface, #1E1E1D))',
                border:
                  '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.09)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18)), 0 6px 18px rgba(0,0,0,0.14)',
              }}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-[3px] left-[3px] right-[3px]"
              >
                <motion.div
                  initial={false}
                  animate={{ x: filter === 'archived' ? '100%' : '0%' }}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0.08 }
                      : SEGMENTED_PILL_SPRING
                  }
                  className="h-full w-1/2 rounded-full"
                  style={{
                    backgroundColor:
                      'var(--glass-surface-strong, var(--claude-composer-bg, #2A2A28))',
                    border:
                      '1px solid var(--glass-rim-top, rgba(255,255,255,0.16))',
                    boxShadow:
                      'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.24)), 0 2px 8px rgba(0,0,0,0.2)',
                    willChange: 'transform',
                  }}
                />
              </div>

              <button
                type="button"
                role="tab"
                aria-selected={filter === 'mine'}
                onClick={() => handleSwitchFilter('mine')}
                className="relative z-10 flex h-full items-center justify-center rounded-full text-[13px] font-medium transition-colors duration-200"
                style={{
                  color:
                    filter === 'mine'
                      ? 'var(--text-primary, #F2F0EA)'
                      : 'var(--text-secondary, #9E9B93)',
                }}
              >
                Seus
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'archived'}
                onClick={() => handleSwitchFilter('archived')}
                className="relative z-10 flex h-full items-center justify-center rounded-full text-[13px] font-medium transition-colors duration-200"
                style={{
                  color:
                    filter === 'archived'
                      ? 'var(--text-primary, #F2F0EA)'
                      : 'var(--text-secondary, #9E9B93)',
                }}
              >
                Arquivados
              </button>
            </div>
          </div>
        )}
        {isShimmering ? (
          /* Crisp ~220ms Skeleton Shimmer (00:28) */
          <div
            aria-label="Carregando projetos"
            className="flex-1 space-y-5 p-5 pt-6"
          >
            {SKELETON_BAR_WIDTHS.map((width, idx) => (
              <div
                key={idx}
                className="flex items-center gap-3.5"
              >
                <span
                  className="claude-shimmer h-[22px] w-[22px] shrink-0 rounded-[6px]"
                  style={{
                    backgroundColor: 'var(--claude-composer-bg, #222220)',
                  }}
                />
                <span
                  className="claude-shimmer h-3.5 rounded-full"
                  style={{
                    width,
                    backgroundColor: 'var(--claude-composer-bg, #222220)',
                  }}
                />
              </div>
            ))}
          </div>
        ) : selectedProject ? (
          /* Selected Project Workspace View */
          <div className="flex flex-1 min-h-0 flex-col overflow-y-auto p-4 pb-24">
            <div className="flex items-center justify-between gap-2 pb-3">
              <button
                type="button"
                onClick={() => setSelectedProjectId(null)}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13.5px] font-medium transition-colors hover:bg-white/5"
                style={{ color: 'var(--text-secondary, #A6A39B)' }}
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Todos os projetos</span>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleToggleArchive(selectedProject.id)}
                  aria-label={
                    selectedProject.archived
                      ? 'Desarquivar projeto'
                      : 'Arquivar projeto'
                  }
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] transition-colors hover:bg-white/5"
                  style={{ color: 'var(--text-secondary, #A6A39B)' }}
                >
                  {selectedProject.archived ? (
                    <>
                      <ArchiveRestore className="h-3.5 w-3.5" />
                      <span>Restaurar</span>
                    </>
                  ) : (
                    <>
                      <Archive className="h-3.5 w-3.5" />
                      <span>Arquivar</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div
              className="rounded-[20px] p-4"
              style={{
                backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                border: '1px solid var(--claude-border, rgba(255,255,255,0.07))',
              }}
            >
              <div className="flex items-start gap-3">
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] text-white"
                  style={{ backgroundColor: 'var(--claude-blue, #2563EB)' }}
                >
                  <ProjectBoxGlyph size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[18px] font-semibold leading-snug tracking-[-0.015em]">
                    {selectedProject.name}
                  </h2>
                  {selectedProject.description ? (
                    <p
                      className="mt-1 text-[14px] leading-relaxed"
                      style={{ color: 'var(--text-secondary, #A6A39B)' }}
                    >
                      {selectedProject.description}
                    </p>
                  ) : (
                    <p
                      className="mt-1 text-[13.5px]"
                      style={{ color: 'var(--text-muted, #76736C)' }}
                    >
                      Sem descrição definida
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectProject?.(selectedProject);
                    onStartProjectChat?.(selectedProject);
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-[14px] font-semibold active:scale-[0.98] transition-transform"
                  style={{
                    backgroundColor: 'var(--glass-accent, var(--claude-cta-bg, #F2F0EA))',
                    color: 'var(--glass-accent-fg, var(--claude-cta-fg, #141413))',
                  }}
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  <span>Nova conversa no projeto</span>
                </button>
              </div>
            </div>

            <div className="mt-5">
              <h3
                className="px-1 text-[13.5px] font-medium"
                style={{ color: 'var(--text-secondary, #A6A39B)' }}
              >
                Conversas relacionadas ({matchingThreadsForSelected.length})
              </h3>

              {matchingThreadsForSelected.length === 0 ? (
                <p
                  className="mt-3 px-1 text-[14px]"
                  style={{ color: 'var(--text-muted, #76736C)' }}
                >
                  Nenhuma conversa vinculada ainda. Inicie uma conversa acima para usar o contexto deste projeto.
                </p>
              ) : (
                <div className="mt-2.5 divide-y divide-white/[0.06]">
                  {matchingThreadsForSelected.map((thread) => (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => {
                        onSelectProject?.(selectedProject);
                        onOpenThread?.(thread.id);
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-[12px] px-2.5 py-3 text-left transition-colors hover:bg-white/[0.04]"
                    >
                      <span className="truncate text-[14.5px] font-medium">
                        {thread.title}
                      </span>
                      <span
                        className="shrink-0 text-[12.5px] tabular-nums"
                        style={{ color: 'var(--text-muted, #76736C)' }}
                      >
                        {formatPtBrRelativeDate(thread.updatedAt)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : visibleProjects.length === 0 ? (
          filter === 'mine' ? (
            /* Empty State for "Seus" (00:19 - 00:21) */
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="flex items-center justify-center gap-2.5">
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-[11px] opacity-55"
                  style={{
                    backgroundColor: 'var(--claude-pill-surface, #1C1C1A)',
                    color: 'var(--text-muted, #7A7770)',
                  }}
                >
                  <Calendar className="h-[18px] w-[18px]" strokeWidth={1.65} />
                </span>

                <span
                  className="flex h-11 w-11 items-center justify-center rounded-[12px] opacity-80"
                  style={{
                    backgroundColor: 'var(--claude-pill-surface, #1E1E1C)',
                    color: 'var(--text-secondary, #9E9B93)',
                  }}
                >
                  <Terminal className="h-[19px] w-[19px]" strokeWidth={1.7} />
                </span>

                <span
                  className="flex h-12 w-12 items-center justify-center rounded-[14px] text-white shadow-[0_8px_22px_rgba(37,99,235,0.36)]"
                  style={{
                    backgroundColor: 'var(--claude-blue, #2563EB)',
                  }}
                >
                  <ProjectBoxGlyph size={23} />
                </span>

                <span
                  className="flex h-11 w-11 items-center justify-center rounded-[12px] opacity-80"
                  style={{
                    backgroundColor: 'var(--claude-pill-surface, #1E1E1C)',
                    color: 'var(--text-secondary, #9E9B93)',
                  }}
                >
                  <SquiggleGlyph />
                </span>

                <span
                  className="flex h-10 w-10 items-center justify-center rounded-[11px] opacity-55"
                  style={{
                    backgroundColor: 'var(--claude-pill-surface, #1C1C1A)',
                    color: 'var(--text-muted, #7A7770)',
                  }}
                >
                  <GraduationCap className="h-[18px] w-[18px]" strokeWidth={1.65} />
                </span>
              </div>

              <h2 className="mt-5 text-[18px] font-semibold tracking-[-0.015em]">
                Crie seu primeiro projeto
              </h2>

              <p
                className="mt-2 max-w-[304px] text-[14px] leading-[1.46]"
                style={{ color: 'var(--text-secondary, #9E9B93)' }}
              >
                Projetos são várias sessões de conversa baseadas em um tema, uma frente de trabalho ou um conjunto de arquivos.
              </p>

              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="meta-press-tactile mt-6 inline-flex h-11 items-center justify-center rounded-full px-6 text-[15px] font-semibold active:scale-[0.97] transition-transform duration-150"
                style={{
                  backgroundColor: 'var(--glass-accent, var(--claude-cta-bg, #F2F0EA))',
                  color: 'var(--glass-accent-fg, var(--claude-cta-fg, #141413))',
                  boxShadow:
                    'inset 0 1px 0 rgba(255,255,255,0.34), var(--glass-shadow, 0 8px 20px rgba(0,0,0,0.22))',
                }}
              >
                Criar um projeto
              </button>
            </div>
          ) : (
            /* Empty State for "Arquivados" (00:29) */
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <span
                className="flex h-12 w-12 items-center justify-center rounded-full"
                style={{
                  backgroundColor: 'var(--claude-composer-bg, #222220)',
                  color: 'var(--text-muted, #8E8A82)',
                }}
              >
                <Archive className="h-5 w-5" strokeWidth={1.75} />
              </span>

              <p
                className="mt-3.5 text-[15px]"
                style={{ color: 'var(--text-secondary, #9E9B93)' }}
              >
                Nenhum projeto arquivado
              </p>
            </div>
          )
        ) : (
          /* Active / Archived Projects List */
          <div className="flex-1 overflow-y-auto p-3.5 pb-24 space-y-2.5">
            {visibleProjects.map((project) => {
              const isActiveInChat = activeProjectId === project.id;
              const isMenuOpen = menuProjectId === project.id;

              return (
                <div
                  key={project.id}
                  className="relative flex items-start justify-between gap-3 rounded-[18px] p-3.5 transition-colors"
                  style={{
                    backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                    border: isActiveInChat
                      ? '1px solid var(--claude-blue-focus, #3B82F6)'
                      : '1px solid var(--claude-border, rgba(255,255,255,0.07))',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(project.id);
                      onSelectProject?.(project);
                    }}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    <span
                      className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-white"
                      style={{
                        backgroundColor: project.archived
                          ? 'var(--claude-composer-bg, #2A2A28)'
                          : 'var(--claude-blue, #2563EB)',
                      }}
                    >
                      <ProjectBoxGlyph size={18} />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-[15.5px] font-medium">
                          {project.name}
                        </h3>
                        <span
                          className="shrink-0 text-[12px] tabular-nums"
                          style={{ color: 'var(--text-muted, #76736C)' }}
                        >
                          {formatPtBrRelativeDate(project.updatedAt)}
                        </span>
                      </div>

                      {project.description ? (
                        <p
                          className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug"
                          style={{ color: 'var(--text-secondary, #9E9B93)' }}
                        >
                          {project.description}
                        </p>
                      ) : (
                        <p
                          className="mt-0.5 text-[13px]"
                          style={{ color: 'var(--text-muted, #76736C)' }}
                        >
                          Toque para abrir conversas do projeto
                        </p>
                      )}
                    </div>
                  </button>

                  <div className="relative shrink-0">
                    <button
                      type="button"
                      aria-label={`Opções de ${project.name}`}
                      onClick={() =>
                        setMenuProjectId((curr) =>
                          curr === project.id ? null : project.id
                        )
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                      style={{ color: 'var(--text-secondary, #A6A39B)' }}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>

                    {isMenuOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-20"
                          onClick={() => setMenuProjectId(null)}
                        />
                        <div
                          role="menu"
                          className="absolute right-0 top-9 z-30 w-[184px] rounded-[16px] p-1.5 shadow-xl"
                          style={{
                            backgroundColor: 'var(--claude-popover-bg, #262624)',
                            border:
                              '1px solid var(--claude-border, rgba(255,255,255,0.09))',
                          }}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuProjectId(null);
                              onSelectProject?.(project);
                              onStartProjectChat?.(project);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[13.5px] hover:bg-white/5"
                          >
                            <MessageSquarePlus className="h-4 w-4 shrink-0" />
                            <span>Nova conversa</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handleToggleArchive(project.id)}
                            className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[13.5px] hover:bg-white/5"
                          >
                            {project.archived ? (
                              <>
                                <ArchiveRestore className="h-4 w-4 shrink-0" />
                                <span>Desarquivar</span>
                              </>
                            ) : (
                              <>
                                <Archive className="h-4 w-4 shrink-0" />
                                <span>Arquivar</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handleDeleteProject(project.id)}
                            className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[13.5px] text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-4 w-4 shrink-0" />
                            <span>Excluir</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Floating "+ Novo projeto" pill (shown on Arquivados, shimmer, and non-empty project lists - 00:28, 00:29) */}
        {(isShimmering ||
          filter === 'archived' ||
          visibleProjects.length > 0 ||
          selectedProject !== null) && (
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="meta-press-tactile absolute bottom-4 right-4 z-10 inline-flex h-11 items-center gap-1.5 rounded-full px-5 text-[14.5px] font-semibold shadow-lg active:scale-[0.97] transition-transform duration-150"
            style={{
              backgroundColor: 'var(--glass-accent, var(--claude-cta-bg, #F2F0EA))',
              color: 'var(--glass-accent-fg, var(--claude-cta-fg, #141413))',
              boxShadow:
                'inset 0 1px 0 rgba(255,255,255,0.34), var(--glass-shadow, 0 10px 24px rgba(0,0,0,0.28))',
            }}
          >
            <Plus className="h-4 w-4 stroke-[2.2]" />
            <span>Novo projeto</span>
          </button>
        )}
      </div>

      {/* Full-screen "Criar um projeto" Modal rendered in portal above bottom dock */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {createModalOpen && (
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="Criar um projeto"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{
                  duration: prefersReducedMotion ? 0.08 : 0.22,
                  ease: VISION_CAPSULE_EASE,
                }}
                className="fixed inset-0 z-[80] flex flex-col justify-end"
                style={{
                  backgroundColor: 'rgba(5, 8, 17, 0.78)',
                  backdropFilter: 'blur(8px)',
                  WebkitBackdropFilter: 'blur(8px)',
                  willChange: 'opacity',
                }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setCreateModalOpen(false);
                  }
                }}
              >
                <motion.form
                  onSubmit={handleCreateProject}
                  initial={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
                  animate={prefersReducedMotion ? { opacity: 1 } : { y: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0.08 }
                      : SPATIAL_MODAL_SPRING
                  }
                  className="mx-auto flex h-[92dvh] w-full max-w-[430px] flex-col rounded-t-[28px] overflow-hidden"
                  style={{
                    backgroundColor: 'var(--claude-sheet-bg, #141413)',
                    backdropFilter: 'blur(28px) saturate(150%)',
                    WebkitBackdropFilter: 'blur(28px) saturate(150%)',
                    color: 'var(--text-primary, #F2F0EA)',
                    borderTop:
                      '1px solid var(--glass-rim-top, var(--claude-border, rgba(255,255,255,0.22)))',
                    borderLeft:
                      '1px solid var(--glass-rim-side, rgba(255,255,255,0.12))',
                    borderRight:
                      '1px solid var(--glass-rim-side, rgba(255,255,255,0.12))',
                    boxShadow:
                      'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2)), 0 -16px 48px rgba(0,0,0,0.52)',
                    willChange: 'transform',
                  }}
                >
                  {/* Modal Top Bar */}
                  <div className="relative flex items-center justify-center px-4 pt-4 pb-3 border-b" style={{ borderColor: 'var(--glass-rim-side, var(--border-subtle, rgba(255,255,255,0.10)))' }}>
                    <button
                      type="button"
                      onClick={() => setCreateModalOpen(false)}
                      aria-label="Fechar modal"
                      className="absolute left-4 flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                      style={{ color: 'var(--text-secondary, #A6A39B)' }}
                    >
                      <X className="h-5 w-5" />
                    </button>
                    <h2 className="text-[16.5px] font-semibold tracking-[-0.01em]">
                      Criar um projeto
                    </h2>
                  </div>

                  {/* Form Fields */}
                  <div className="flex-1 space-y-5 overflow-y-auto px-5 pt-5">
                    <div>
                      <label
                        htmlFor="claude-project-name"
                        className="mb-2 block text-[14px] font-medium"
                        style={{ color: 'var(--text-secondary, #A6A39B)' }}
                      >
                        No que você está trabalhando?
                      </label>
                      <input
                        ref={nameInputRef}
                        id="claude-project-name"
                        type="text"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        placeholder="Dê um nome ao projeto"
                        maxLength={100}
                        className="h-12 w-full rounded-[14px] px-4 text-[15.5px] outline-none transition-shadow focus:ring-2"
                        style={{
                          backgroundColor: 'var(--glass-surface-strong, rgba(255,255,255,0.06))',
                          border:
                            '1.5px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.18)))',
                          color: 'var(--text-primary, #F2F0EA)',
                        }}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="claude-project-desc"
                        className="mb-2 block text-[14px] font-medium"
                        style={{ color: 'var(--text-secondary, #A6A39B)' }}
                      >
                        O que você quer realizar?
                      </label>
                      <textarea
                        id="claude-project-desc"
                        value={draftDescription}
                        onChange={(e) => setDraftDescription(e.target.value)}
                        placeholder="Descreva seu projeto, objetivos ou tema"
                        rows={4}
                        maxLength={800}
                        className="min-h-[120px] w-full resize-none rounded-[14px] p-4 text-[15.5px] leading-relaxed outline-none transition-shadow focus:ring-2"
                        style={{
                          backgroundColor: 'var(--glass-surface-strong, rgba(255,255,255,0.06))',
                          border:
                            '1.5px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.18)))',
                          color: 'var(--text-primary, #F2F0EA)',
                        }}
                      />
                    </div>
                  </div>

                  {/* Bottom Sticky Submit Pill */}
                  <div className="px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t" style={{ borderColor: 'var(--glass-rim-side, var(--border-subtle, rgba(255,255,255,0.08)))' }}>
                    <button
                      type="submit"
                      disabled={!draftName.trim()}
                      className={`flex h-12 w-full items-center justify-center rounded-full text-[15.5px] font-semibold transition-opacity duration-150 ${
                        draftName.trim() ? 'active:scale-[0.99]' : 'cursor-not-allowed'
                      }`}
                      style={
                        draftName.trim()
                          ? {
                              backgroundColor: 'var(--glass-accent, var(--claude-cta-bg, #F2F0EA))',
                              color: 'var(--glass-accent-fg, var(--claude-cta-fg, #141413))',
                            }
                          : {
                              backgroundColor: 'var(--glass-surface-strong, rgba(255,255,255,0.10))',
                              border: '1px solid var(--glass-rim-side, rgba(255,255,255,0.16))',
                              color: 'var(--text-secondary, #A6A39B)',
                            }
                      }
                    >
                      Criar projeto
                    </button>
                  </div>
                </motion.form>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
};

export const ClaudeProjectsView = React.memo(ClaudeProjectsViewInner);
ClaudeProjectsView.displayName = 'ClaudeProjectsView';

export default ClaudeProjectsView;
