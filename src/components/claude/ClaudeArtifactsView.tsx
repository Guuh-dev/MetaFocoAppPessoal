import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowUp,
  Box,
  Check,
  Clock,
  Copy,
  FileText,
  Folder,
  FolderPlus,
  Frame,
  Globe,
  LayoutGrid,
  List,
  MessageSquare,
  Mic,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  Plus,
  Presentation,
  Search,
  Shapes,
  Table2,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type { ChatThread } from '../../types/meta';

export const CLAUDE_ARTIFACTS_STORAGE_KEY = 'meta_claude_artifacts_v1';

export type ClaudeArtifactType =
  | 'docs'
  | 'design'
  | 'sheets'
  | 'slides'
  | 'whiteboard'
  | 'other';

export type ClaudeArtifactLayout = 'grid' | 'list';
export type ClaudeArtifactSortBy = 'lastOpened' | 'lastEdited';
export type ClaudeArtifactScope = 'all' | 'pinned' | 'mine' | 'shared';
export type ClaudeArtifactTypeFilter = 'all' | ClaudeArtifactType;

export interface ClaudeArtifactFolder {
  id: string;
  name: string;
  createdAt: string;
}

export interface ClaudeArtifact {
  id: string;
  title: string;
  content: string;
  type: ClaudeArtifactType;
  scope: 'mine' | 'shared';
  pinned: boolean;
  folderId?: string | null;
  sourceThreadId?: string;
  sourceMessageId?: string;
  createdAt: string;
  lastEditedAt: string;
  lastOpenedAt: string;
}

interface PersistedArtifactsStore {
  customArtifacts: ClaudeArtifact[];
  overrides: Record<
    string,
    Partial<
      Pick<
        ClaudeArtifact,
        'title' | 'content' | 'type' | 'pinned' | 'folderId' | 'lastEditedAt' | 'lastOpenedAt'
      >
    >
  >;
  deletedIds: string[];
  folders: ClaudeArtifactFolder[];
}

export interface ClaudeArtifactsViewProps {
  onOpenDrawer: () => void;
  threads?: ChatThread[];
  onSendArtifactPrompt?: (prompt: string) => void;
  onOpenSourceThread?: (threadId: string) => void;
  onTriggerVoiceMode?: () => void;
  hideShellHeader?: boolean;
  className?: string;
}

const TYPE_LABELS: Record<ClaudeArtifactType, string> = {
  docs: 'Docs',
  design: 'Design',
  sheets: 'Sheets',
  slides: 'Slides',
  whiteboard: 'Whiteboard',
  other: 'Outros',
};

function createEmptyStore(): PersistedArtifactsStore {
  return {
    customArtifacts: [],
    overrides: {},
    deletedIds: [],
    folders: [],
  };
}

export function loadPersistedArtifactsStore(): PersistedArtifactsStore {
  if (typeof window === 'undefined') return createEmptyStore();
  try {
    const raw = window.localStorage.getItem(CLAUDE_ARTIFACTS_STORAGE_KEY);
    if (!raw) return createEmptyStore();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createEmptyStore();
    return {
      customArtifacts: Array.isArray(parsed.customArtifacts)
        ? parsed.customArtifacts
        : [],
      overrides:
        parsed.overrides && typeof parsed.overrides === 'object'
          ? parsed.overrides
          : {},
      deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
    };
  } catch {
    return createEmptyStore();
  }
}

export function savePersistedArtifactsStore(store: PersistedArtifactsStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CLAUDE_ARTIFACTS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function inferArtifactTypeFromContent(
  title: string,
  content: string
): ClaudeArtifactType {
  const lower = `${title}\n${content}`.toLowerCase();
  if (/\|[^\n]+\|\s*\n\|[\s:-]+\|/.test(content) || lower.includes('planilha')) {
    return 'sheets';
  }
  if (
    /```(html|tsx|jsx|css|svg)/i.test(content) ||
    lower.includes('wireframe') ||
    lower.includes('protótipo')
  ) {
    return 'design';
  }
  if (lower.includes('apresentação') || lower.includes('slide')) {
    return 'slides';
  }
  if (lower.includes('whiteboard') || lower.includes('quadro')) {
    return 'whiteboard';
  }
  return 'docs';
}

function extractCleanTitle(threadTitle: string, content: string): string {
  const headingMatch = content.match(/^#{1,3}\s+(.+)$/m);
  if (headingMatch?.[1]) {
    return headingMatch[1].replace(/[*_`#]/g, '').trim().slice(0, 80);
  }
  const cleanThreadTitle = threadTitle.trim();
  if (cleanThreadTitle && cleanThreadTitle.toLowerCase() !== 'nova conversa') {
    return cleanThreadTitle.slice(0, 80);
  }
  const firstLine =
    content
      .split('\n')
      .map((line) => line.replace(/^[-*>#\s`]+/, '').trim())
      .find((line) => line.length >= 4) ?? 'Documento';
  return firstLine.slice(0, 72);
}

export function deriveArtifactsFromThreads(threads: ChatThread[]): ClaudeArtifact[] {
  const derived: ClaudeArtifact[] = [];

  for (const thread of threads) {
    for (const msg of thread.messages) {
      if (msg.role !== 'assistant') continue;
      const trimmed = msg.content.trim();
      const hasMarkdownStructure =
        /^#{1,3}\s+/m.test(trimmed) ||
        /```[\s\S]+?```/.test(trimmed) ||
        (/^\s*[-*]\s+/m.test(trimmed) && trimmed.length >= 160);

      if (!hasMarkdownStructure && trimmed.length < 240) {
        continue;
      }

      const title = extractCleanTitle(thread.title, trimmed);
      const type = inferArtifactTypeFromContent(title, trimmed);
      const ts = msg.createdAt || thread.updatedAt || thread.createdAt;

      derived.push({
        id: `derived_${thread.id}_${msg.id}`,
        title,
        content: trimmed,
        type,
        scope: 'mine',
        pinned: false,
        folderId: null,
        sourceThreadId: thread.id,
        sourceMessageId: msg.id,
        createdAt: ts,
        lastEditedAt: ts,
        lastOpenedAt: ts,
      });
    }
  }

  return derived;
}

function formatArtifactShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'hoje';
  const d = new Date(ts);
  const day = d.getDate();
  const month = d
    .toLocaleDateString('pt-BR', { month: 'short' })
    .replace(/\.$/, '');
  return `${day} de ${month}.`;
}

function extractPreviewLines(content: string): {
  heading?: string;
  lines: string[];
} {
  const rawLines = content
    .replace(/```[\w-]*\n?/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let heading: string | undefined;
  const lines: string[] = [];

  for (const line of rawLines) {
    if (!heading && /^#{1,3}\s+/.test(line)) {
      heading = line.replace(/^#{1,3}\s+/, '').replace(/[*_`]/g, '');
      continue;
    }
    const cleaned = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/[*_`>]/g, '')
      .trim();
    if (cleaned) {
      lines.push(cleaned);
    }
    if (lines.length >= 6) break;
  }

  return { heading, lines };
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

const VoiceWaveformBarsIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <path
      d="M4 7V11M7.3 4.5V13.5M10.7 6V12M14 7.5V10.5"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

function renderArtifactTypeIcon(type: ClaudeArtifactType, className = 'h-4 w-4') {
  switch (type) {
    case 'design':
      return <Palette className={className} />;
    case 'sheets':
      return <Table2 className={className} />;
    case 'slides':
      return <Presentation className={className} />;
    case 'whiteboard':
      return <Frame className={className} />;
    case 'other':
      return <Box className={className} />;
    case 'docs':
    default:
      return <FileText className={className} />;
  }
}

const IOS_SHEET_DRAWER_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const RESTRAINED_REVEAL_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

const ClaudeArtifactsViewInner: React.FC<ClaudeArtifactsViewProps> = ({
  onOpenDrawer,
  threads = [],
  onSendArtifactPrompt,
  onOpenSourceThread,
  onTriggerVoiceMode,
  hideShellHeader = false,
  className = '',
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [store, setStore] = useState<PersistedArtifactsStore>(() =>
    loadPersistedArtifactsStore()
  );

  // Header & menu states
  const [searchMode, setSearchMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  // Filter / layout states matching 00:39 - 00:40
  const [layout, setLayout] = useState<ClaudeArtifactLayout>('grid');
  const [sortBy, setSortBy] = useState<ClaudeArtifactSortBy>('lastOpened');
  const [scopeFilter, setScopeFilter] = useState<ClaudeArtifactScope>('all');
  const [typeFilter, setTypeFilter] = useState<ClaudeArtifactTypeFilter>('all');
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);

  // Folder creation modal
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [draftFolderName, setDraftFolderName] = useState('');

  // Bottom composer state
  const [composerPrompt, setComposerPrompt] = useState('');
  const [isDictating, setIsDictating] = useState(false);

  // Reader / Editor modal state
  const [openArtifactId, setOpenArtifactId] = useState<string | null>(null);
  const [isEditingArtifact, setIsEditingArtifact] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editType, setEditType] = useState<ClaudeArtifactType>('docs');
  const [editFolderId, setEditFolderId] = useState<string>('');
  const [copiedFeedback, setCopiedFeedback] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchMode) {
      const id = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(id);
    }
  }, [searchMode]);

  const persistStore = (next: PersistedArtifactsStore) => {
    setStore(next);
    savePersistedArtifactsStore(next);
  };

  // Merge derived thread artifacts + custom user artifacts + persisted overrides
  const allArtifacts = useMemo(() => {
    const deletedSet = new Set(store.deletedIds);
    const derived = deriveArtifactsFromThreads(threads);
    const customIds = new Set(store.customArtifacts.map((a) => a.id));

    const merged: ClaudeArtifact[] = [];

    for (const item of store.customArtifacts) {
      if (deletedSet.has(item.id)) continue;
      const ov = store.overrides[item.id];
      merged.push(ov ? { ...item, ...ov } : item);
    }

    for (const item of derived) {
      if (deletedSet.has(item.id) || customIds.has(item.id)) continue;
      const ov = store.overrides[item.id];
      merged.push(ov ? { ...item, ...ov } : item);
    }

    return merged;
  }, [threads, store]);

  const filteredArtifacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return allArtifacts
      .filter((item) => {
        if (activeFolderId && item.folderId !== activeFolderId) return false;
        if (scopeFilter === 'pinned' && !item.pinned) return false;
        if (scopeFilter === 'mine' && item.scope !== 'mine') return false;
        if (scopeFilter === 'shared' && item.scope !== 'shared') return false;
        if (typeFilter !== 'all' && item.type !== typeFilter) return false;
        if (q) {
          const hay = `${item.title}\n${item.content}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const tsA = Date.parse(
          sortBy === 'lastEdited' ? a.lastEditedAt : a.lastOpenedAt
        );
        const tsB = Date.parse(
          sortBy === 'lastEdited' ? b.lastEditedAt : b.lastOpenedAt
        );
        return (Number.isNaN(tsB) ? 0 : tsB) - (Number.isNaN(tsA) ? 0 : tsA);
      });
  }, [
    allArtifacts,
    activeFolderId,
    scopeFilter,
    typeFilter,
    searchQuery,
    sortBy,
  ]);

  const activeArtifact = useMemo(
    () => allArtifacts.find((a) => a.id === openArtifactId) ?? null,
    [allArtifacts, openArtifactId]
  );

  const handleOpenArtifact = (artifact: ClaudeArtifact, startInEdit = false) => {
    const now = new Date().toISOString();
    const nextOverrides = {
      ...store.overrides,
      [artifact.id]: {
        ...store.overrides[artifact.id],
        lastOpenedAt: now,
      },
    };
    persistStore({ ...store, overrides: nextOverrides });
    setOpenArtifactId(artifact.id);
    setEditTitle(artifact.title);
    setEditContent(artifact.content);
    setEditType(artifact.type);
    setEditFolderId(artifact.folderId ?? '');
    setIsEditingArtifact(startInEdit);
    setCopiedFeedback(false);
  };

  const handleCreateBlankArtifact = (seedPrompt?: string) => {
    const now = new Date().toISOString();
    const trimmedPrompt = (seedPrompt ?? '').trim();
    const inferredType = trimmedPrompt
      ? inferArtifactTypeFromContent(trimmedPrompt, trimmedPrompt)
      : 'docs';

    const title = trimmedPrompt
      ? trimmedPrompt.slice(0, 72)
      : 'Novo documento';

    const starterContent = trimmedPrompt
      ? `# ${title}\n\n## Resumo\n- Objetivo definido: ${trimmedPrompt}\n- Próximos passos estruturados abaixo.\n`
      : '# Novo documento\n\nEscreva suas notas, plano ou especificação aqui.\n';

    const created: ClaudeArtifact = {
      id: `art_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title,
      content: starterContent,
      type: inferredType,
      scope: 'mine',
      pinned: false,
      folderId: activeFolderId,
      createdAt: now,
      lastEditedAt: now,
      lastOpenedAt: now,
    };

    const nextStore: PersistedArtifactsStore = {
      ...store,
      customArtifacts: [created, ...store.customArtifacts],
    };
    persistStore(nextStore);
    setComposerPrompt('');
    setOpenArtifactId(created.id);
    setEditTitle(created.title);
    setEditContent(created.content);
    setEditType(created.type);
    setEditFolderId(created.folderId ?? '');
    setIsEditingArtifact(!trimmedPrompt);
    setCopiedFeedback(false);
  };

  const handleSaveArtifactEdits = () => {
    if (!activeArtifact) return;
    const now = new Date().toISOString();
    const cleanTitle = editTitle.trim() || 'Documento sem título';
    const nextFolder = editFolderId || null;

    const isCustom = store.customArtifacts.some((a) => a.id === activeArtifact.id);
    const nextCustom = isCustom
      ? store.customArtifacts.map((a) =>
          a.id === activeArtifact.id
            ? {
                ...a,
                title: cleanTitle,
                content: editContent,
                type: editType,
                folderId: nextFolder,
                lastEditedAt: now,
                lastOpenedAt: now,
              }
            : a
        )
      : store.customArtifacts;

    const nextOverrides = {
      ...store.overrides,
      [activeArtifact.id]: {
        ...store.overrides[activeArtifact.id],
        title: cleanTitle,
        content: editContent,
        type: editType,
        folderId: nextFolder,
        lastEditedAt: now,
        lastOpenedAt: now,
      },
    };

    persistStore({
      ...store,
      customArtifacts: nextCustom,
      overrides: nextOverrides,
    });
    setIsEditingArtifact(false);
  };

  const handleTogglePin = (artifact: ClaudeArtifact) => {
    const nextPinned = !artifact.pinned;
    const isCustom = store.customArtifacts.some((a) => a.id === artifact.id);
    const nextCustom = isCustom
      ? store.customArtifacts.map((a) =>
          a.id === artifact.id ? { ...a, pinned: nextPinned } : a
        )
      : store.customArtifacts;

    persistStore({
      ...store,
      customArtifacts: nextCustom,
      overrides: {
        ...store.overrides,
        [artifact.id]: {
          ...store.overrides[artifact.id],
          pinned: nextPinned,
        },
      },
    });
  };

  const handleDeleteArtifact = (artifactId: string) => {
    persistStore({
      ...store,
      customArtifacts: store.customArtifacts.filter((a) => a.id !== artifactId),
      deletedIds: Array.from(new Set([...store.deletedIds, artifactId])),
    });
    if (openArtifactId === artifactId) {
      setOpenArtifactId(null);
    }
  };

  const handleCopyArtifact = async (artifact: ClaudeArtifact) => {
    try {
      await navigator.clipboard?.writeText(artifact.content);
      setCopiedFeedback(true);
      window.setTimeout(() => setCopiedFeedback(false), 1600);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftFolderName.trim();
    if (!trimmed) return;
    const folder: ClaudeArtifactFolder = {
      id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      createdAt: new Date().toISOString(),
    };
    persistStore({
      ...store,
      folders: [...store.folders, folder],
    });
    setDraftFolderName('');
    setFolderModalOpen(false);
    setActiveFolderId(folder.id);
  };

  const handleToggleDictation = () => {
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    if (!SpeechRec || typeof SpeechRec !== 'function') {
      composerInputRef.current?.focus();
      return;
    }

    try {
      const recognition = new (SpeechRec as new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
      })();
      recognition.lang = 'pt-BR';
      recognition.interimResults = false;
      setIsDictating(true);
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? '';
        if (transcript) {
          setComposerPrompt((prev) =>
            prev ? `${prev} ${transcript}` : transcript
          );
        }
      };
      recognition.onerror = () => setIsDictating(false);
      recognition.onend = () => setIsDictating(false);
      recognition.start();
    } catch {
      setIsDictating(false);
      composerInputRef.current?.focus();
    }
  };

  const handleComposerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = composerPrompt.trim();
    if (!trimmed) return;
    handleCreateBlankArtifact(trimmed);
  };

  return (
    <div
      className={`relative flex flex-1 min-h-0 w-full flex-col select-none ${className}`}
      style={{
        backgroundColor: 'var(--claude-shell-outer, #000000)',
        color: 'var(--text-primary, #F2F0EA)',
      }}
    >
      {/* Outer #000000 Header (00:35 normal / 00:42 search) */}
      {!hideShellHeader && (
        <header className="relative z-20 shrink-0 px-3.5 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5">
          {searchMode ? (
            /* Search Bar Header (00:42) */
            <div className="flex items-center gap-2.5 py-0.5">
              <button
                type="button"
                onClick={() => {
                  setSearchMode(false);
                  setSearchQuery('');
                }}
                aria-label="Voltar de pesquisa"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                  color: 'var(--text-primary, #F2F0EA)',
                }}
              >
                <ArrowLeft className="h-[18px] w-[18px]" />
              </button>

              <div
                className="flex h-10 flex-1 items-center gap-2.5 rounded-full px-3.5"
                style={{
                  backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                  border: '1px solid var(--claude-border, rgba(255,255,255,0.08))',
                }}
              >
                <Search
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--text-secondary, #A6A39B)' }}
                />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Pesquisar artefatos"
                  aria-label="Pesquisar artefatos"
                  className="w-full bg-transparent text-[15px] outline-none placeholder:text-[#8E8A82]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Limpar busca"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-white/10"
                    style={{ color: 'var(--text-secondary, #A6A39B)' }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* Standard Artefatos Header (00:35) */
            <>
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

                {/* Merged [ 🔍 | ⋯ ] Glass Capsule */}
                <div className="relative">
                  <div
                    className="meta-glass-pill flex h-10 items-center rounded-full px-1"
                    style={{
                      backgroundColor:
                        'var(--glass-surface, var(--claude-pill-surface, #1E1E1D))',
                      border:
                        '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.09)))',
                      boxShadow:
                        'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setSearchMode(true);
                      }}
                      aria-label="Pesquisar artefatos"
                      className="flex h-8 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10 active:scale-95"
                    >
                      <Search className="h-[17px] w-[17px]" strokeWidth={1.9} />
                    </button>

                    <span
                      aria-hidden="true"
                      className="h-4 w-px opacity-30"
                      style={{
                        backgroundColor: 'var(--text-muted, #76736C)',
                      }}
                    />

                    <button
                      type="button"
                      onClick={() => setMenuOpen((prev) => !prev)}
                      aria-label="Opções e filtros de artefatos"
                      aria-expanded={menuOpen}
                      className="flex h-8 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10 active:scale-95"
                    >
                      <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.9} />
                    </button>
                  </div>

                  {/* Rich ⋯ Filter & Layout Popover (00:39 - 00:40) */}
                  <AnimatePresence>
                    {menuOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-30"
                          onClick={() => setMenuOpen(false)}
                        />
                        <motion.div
                          role="menu"
                          aria-label="Menu de artefatos"
                          initial={
                            prefersReducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, scale: 0.95, y: -6 }
                          }
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={
                            prefersReducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, scale: 0.96, y: -4 }
                          }
                          transition={{ duration: 0.24, ease: IOS_SHEET_DRAWER_EASE }}
                          className="meta-glass-surface no-scrollbar absolute right-0 top-11 z-40 max-h-[74dvh] w-[252px] overflow-y-auto rounded-[20px] py-1.5 shadow-2xl"
                          style={{
                            backgroundColor:
                              'var(--glass-surface-strong, var(--claude-popover-bg, #262624))',
                            border:
                              '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.1)))',
                            boxShadow:
                              'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2)), var(--glass-shadow, 0 16px 36px rgba(0,0,0,0.42))',
                            willChange: 'transform, opacity',
                          }}
                        >
                          {/* + Nova pasta */}
                          <div className="px-1.5 pb-1">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenuOpen(false);
                                setFolderModalOpen(true);
                              }}
                              className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left text-[14.5px] transition-colors hover:bg-white/5"
                            >
                              <FolderPlus className="h-4 w-4 shrink-0" />
                              <span>Nova pasta</span>
                            </button>
                          </div>

                          <div
                            className="my-1 h-px"
                            style={{
                              backgroundColor:
                                'var(--claude-border, rgba(255,255,255,0.08))',
                            }}
                          />

                          {/* Layout */}
                          <div className="px-1.5 py-0.5">
                            <div
                              className="px-3 pt-1.5 pb-1 text-[12px]"
                              style={{ color: 'var(--text-muted, #8E8A82)' }}
                            >
                              Layout
                            </div>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={layout === 'grid'}
                              onClick={() => {
                                setLayout('grid');
                                setMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded-[12px] px-3 py-2 text-left text-[14.5px] hover:bg-white/5"
                              style={{
                                color:
                                  layout === 'grid'
                                    ? '#60A5FA'
                                    : 'var(--text-primary, #F2F0EA)',
                              }}
                            >
                              <span className="flex items-center gap-3">
                                <LayoutGrid className="h-4 w-4 shrink-0" />
                                <span>Grade</span>
                              </span>
                              {layout === 'grid' && <Check className="h-4 w-4" />}
                            </button>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={layout === 'list'}
                              onClick={() => {
                                setLayout('list');
                                setMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded-[12px] px-3 py-2 text-left text-[14.5px] hover:bg-white/5"
                              style={{
                                color:
                                  layout === 'list'
                                    ? '#60A5FA'
                                    : 'var(--text-primary, #F2F0EA)',
                              }}
                            >
                              <span className="flex items-center gap-3">
                                <List className="h-4 w-4 shrink-0" />
                                <span>Lista</span>
                              </span>
                              {layout === 'list' && <Check className="h-4 w-4" />}
                            </button>
                          </div>

                          <div
                            className="my-1 h-px"
                            style={{
                              backgroundColor:
                                'var(--claude-border, rgba(255,255,255,0.08))',
                            }}
                          />

                          {/* Ordenar por */}
                          <div className="px-1.5 py-0.5">
                            <div
                              className="px-3 pt-1.5 pb-1 text-[12px]"
                              style={{ color: 'var(--text-muted, #8E8A82)' }}
                            >
                              Ordenar por
                            </div>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={sortBy === 'lastOpened'}
                              onClick={() => {
                                setSortBy('lastOpened');
                                setMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded-[12px] px-3 py-2 text-left text-[14.5px] hover:bg-white/5"
                              style={{
                                color:
                                  sortBy === 'lastOpened'
                                    ? '#60A5FA'
                                    : 'var(--text-primary, #F2F0EA)',
                              }}
                            >
                              <span className="flex items-center gap-3">
                                <Clock className="h-4 w-4 shrink-0" />
                                <span>Última abertura</span>
                              </span>
                              {sortBy === 'lastOpened' && (
                                <Check className="h-4 w-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={sortBy === 'lastEdited'}
                              onClick={() => {
                                setSortBy('lastEdited');
                                setMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded-[12px] px-3 py-2 text-left text-[14.5px] hover:bg-white/5"
                              style={{
                                color:
                                  sortBy === 'lastEdited'
                                    ? '#60A5FA'
                                    : 'var(--text-primary, #F2F0EA)',
                              }}
                            >
                              <span className="flex items-center gap-3">
                                <Pencil className="h-4 w-4 shrink-0" />
                                <span>Última edição</span>
                              </span>
                              {sortBy === 'lastEdited' && (
                                <Check className="h-4 w-4" />
                              )}
                            </button>
                          </div>

                          <div
                            className="my-1 h-px"
                            style={{
                              backgroundColor:
                                'var(--claude-border, rgba(255,255,255,0.08))',
                            }}
                          />

                          {/* Scope */}
                          <div className="px-1.5 py-0.5">
                            {(
                              [
                                { id: 'all', label: 'Todos', icon: Globe },
                                { id: 'pinned', label: 'Fixados', icon: Pin },
                                { id: 'mine', label: 'Seus', icon: User },
                                {
                                  id: 'shared',
                                  label: 'Compartilhados com você',
                                  icon: Users,
                                },
                              ] as const
                            ).map(({ id, label, icon: Icon }) => {
                              const active = scopeFilter === id;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={active}
                                  onClick={() => {
                                    setScopeFilter(id);
                                    setMenuOpen(false);
                                  }}
                                  className="flex w-full items-center justify-between rounded-[12px] px-3 py-2 text-left text-[14.5px] hover:bg-white/5"
                                  style={{
                                    color: active
                                      ? '#60A5FA'
                                      : 'var(--text-primary, #F2F0EA)',
                                  }}
                                >
                                  <span className="flex items-center gap-3">
                                    <Icon className="h-4 w-4 shrink-0" />
                                    <span>{label}</span>
                                  </span>
                                  {active && <Check className="h-4 w-4 shrink-0" />}
                                </button>
                              );
                            })}
                          </div>

                          <div
                            className="my-1 h-px"
                            style={{
                              backgroundColor:
                                'var(--claude-border, rgba(255,255,255,0.08))',
                            }}
                          />

                          {/* Type */}
                          <div className="px-1.5 pt-0.5">
                            {(
                              [
                                {
                                  id: 'all',
                                  label: 'Todos os tipos',
                                  icon: Shapes,
                                },
                                { id: 'design', label: 'Design', icon: Palette },
                                { id: 'docs', label: 'Docs', icon: FileText },
                                { id: 'sheets', label: 'Sheets', icon: Table2 },
                                {
                                  id: 'slides',
                                  label: 'Slides',
                                  icon: Presentation,
                                },
                                {
                                  id: 'whiteboard',
                                  label: 'Whiteboard',
                                  icon: Frame,
                                },
                                { id: 'other', label: 'Outros', icon: Box },
                              ] as const
                            ).map(({ id, label, icon: Icon }) => {
                              const active = typeFilter === id;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={active}
                                  onClick={() => {
                                    setTypeFilter(id);
                                    setMenuOpen(false);
                                  }}
                                  className="flex w-full items-center justify-between rounded-[12px] px-3 py-2 text-left text-[14.5px] hover:bg-white/5"
                                  style={{
                                    color: active
                                      ? '#60A5FA'
                                      : 'var(--text-primary, #F2F0EA)',
                                  }}
                                >
                                  <span className="flex items-center gap-3">
                                    <Icon className="h-4 w-4 shrink-0" />
                                    <span>{label}</span>
                                  </span>
                                  {active && <Check className="h-4 w-4 shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <h1 className="mt-2.5 px-1 text-[26px] font-semibold leading-tight tracking-[-0.02em]">
                Artefatos
              </h1>
            </>
          )}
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
        {/* Optional User Folders Filter Row */}
        {store.folders.length > 0 && (
          <div className="no-scrollbar flex shrink-0 items-center gap-2 overflow-x-auto px-3.5 pt-3 pb-1">
            <button
              type="button"
              onClick={() => setActiveFolderId(null)}
              className="inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-[13px] font-medium transition-colors"
              style={{
                backgroundColor:
                  activeFolderId === null
                    ? 'var(--claude-blue, #2563EB)'
                    : 'var(--claude-pill-surface, #1E1E1D)',
                color:
                  activeFolderId === null
                    ? '#FFFFFF'
                    : 'var(--text-secondary, #A6A39B)',
              }}
            >
              Todas as pastas
            </button>
            {store.folders.map((folder) => {
              const selected = activeFolderId === folder.id;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() =>
                    setActiveFolderId((curr) =>
                      curr === folder.id ? null : folder.id
                    )
                  }
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors"
                  style={{
                    backgroundColor: selected
                      ? 'var(--claude-blue, #2563EB)'
                      : 'var(--claude-pill-surface, #1E1E1D)',
                    color: selected
                      ? '#FFFFFF'
                      : 'var(--text-secondary, #A6A39B)',
                  }}
                >
                  <Folder className="h-3.5 w-3.5" />
                  <span>{folder.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Main Scrollable Content Area */}
        <div className="flex-1 overflow-y-auto p-3.5 pb-4">
          {filteredArtifacts.length === 0 ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 text-center">
              <span
                className="flex h-12 w-12 items-center justify-center rounded-[14px]"
                style={{
                  backgroundColor: 'var(--claude-composer-bg, #222220)',
                  color: '#60A5FA',
                }}
              >
                <FileText className="h-5 w-5" />
              </span>
              <h2 className="mt-4 text-[17px] font-semibold tracking-[-0.015em]">
                {searchQuery.trim()
                  ? 'Nenhum artefato encontrado'
                  : 'Seus documentos e planos aparecem aqui'}
              </h2>
              <p
                className="mt-1.5 max-w-[290px] text-[13.5px] leading-relaxed"
                style={{ color: 'var(--text-secondary, #9E9B93)' }}
              >
                {searchQuery.trim()
                  ? 'Tente outro termo ou ajuste os filtros no menu superior.'
                  : 'Crie um documento abaixo ou peça um plano estruturado ao Orion no Chat.'}
              </p>
              {!searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => handleCreateBlankArtifact()}
                  className="mt-5 inline-flex h-10 items-center gap-1.5 rounded-full bg-[#1C1917] px-5 text-[14px] font-medium text-[#FAF8F5] dark:bg-[#F2F0EA] dark:text-[#141413] active:scale-95 transition-transform"
                >
                  <Plus className="h-4 w-4" />
                  <span>Novo documento</span>
                </button>
              )}
            </div>
          ) : layout === 'grid' ? (
            /* 2-Column Thumbnail Grid with Restrained Section Reveal (580ms, Stripe cubic-bezier(0.23, 1, 0.32, 1)) */
            <motion.div
              initial={
                prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 10 }
              }
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: prefersReducedMotion ? 0.08 : 0.58,
                ease: RESTRAINED_REVEAL_EASE,
              }}
              className="grid grid-cols-2 gap-3"
              style={{ willChange: 'transform, opacity' }}
            >
              {filteredArtifacts.map((artifact) => {
                const preview = extractPreviewLines(artifact.content);
                const displayDate = formatArtifactShortDate(
                  sortBy === 'lastEdited'
                    ? artifact.lastEditedAt
                    : artifact.lastOpenedAt
                );

                return (
                  <button
                    key={artifact.id}
                    type="button"
                    onClick={() => handleOpenArtifact(artifact)}
                    className="group flex flex-col rounded-[18px] p-2.5 text-left transition-colors active:scale-[0.985]"
                    style={{
                      backgroundColor: 'var(--claude-pill-surface, #1F1F1D)',
                      border:
                        '1px solid var(--claude-border, rgba(255,255,255,0.07))',
                    }}
                  >
                    {/* Miniature Document Preview Window */}
                    <div
                      className="relative h-[96px] w-full overflow-hidden rounded-[11px] p-2.5"
                      style={{
                        backgroundColor: 'var(--claude-composer-bg, #282826)',
                        border:
                          '1px solid var(--claude-border, rgba(255,255,255,0.06))',
                      }}
                    >
                      {preview.lines.length > 0 ? (
                        <div className="space-y-1">
                          <div className="font-serif-editorial line-clamp-1 text-[9.5px] font-semibold leading-tight">
                            {preview.heading || artifact.title}
                          </div>
                          <div
                            className="space-y-0.5 text-[6.8px] leading-[1.35]"
                            style={{ color: 'var(--text-secondary, #B4B0A8)' }}
                          >
                            {preview.lines.slice(0, 5).map((line, idx) => (
                              <p key={idx} className="truncate">
                                {line}
                              </p>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="flex h-full items-center justify-center text-[#60A5FA]">
                          {renderArtifactTypeIcon(artifact.type, 'h-6 w-6')}
                        </div>
                      )}

                      {artifact.pinned && (
                        <span
                          aria-label="Fixado"
                          className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/45 text-[#60A5FA]"
                        >
                          <Pin className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </div>

                    {/* Card Caption */}
                    <div className="mt-2.5 min-w-0 px-0.5">
                      <h3 className="truncate text-[13.5px] font-medium leading-snug">
                        {artifact.title}
                      </h3>
                      <p
                        className="mt-0.5 truncate text-[12px]"
                        style={{ color: 'var(--text-secondary, #9E9B93)' }}
                      >
                        {TYPE_LABELS[artifact.type]} · {displayDate}
                      </p>
                    </div>
                  </button>
                );
              })}
            </motion.div>
          ) : (
            /* List Layout with Restrained Section Reveal (580ms) */
            <motion.div
              initial={
                prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 10 }
              }
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: prefersReducedMotion ? 0.08 : 0.58,
                ease: RESTRAINED_REVEAL_EASE,
              }}
              className="space-y-2"
              style={{ willChange: 'transform, opacity' }}
            >
              {filteredArtifacts.map((artifact) => {
                const displayDate = formatArtifactShortDate(
                  sortBy === 'lastEdited'
                    ? artifact.lastEditedAt
                    : artifact.lastOpenedAt
                );
                return (
                  <button
                    key={artifact.id}
                    type="button"
                    onClick={() => handleOpenArtifact(artifact)}
                    className="flex w-full items-center gap-3 rounded-[16px] p-3 text-left transition-colors hover:bg-white/[0.03]"
                    style={{
                      backgroundColor: 'var(--claude-pill-surface, #1F1F1D)',
                      border:
                        '1px solid var(--claude-border, rgba(255,255,255,0.07))',
                    }}
                  >
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] text-[#60A5FA]"
                      style={{
                        backgroundColor: 'var(--claude-composer-bg, #282826)',
                      }}
                    >
                      {renderArtifactTypeIcon(artifact.type, 'h-4 w-4')}
                    </span>

                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-[14.5px] font-medium">
                        {artifact.title}
                      </h3>
                      <p
                        className="mt-0.5 truncate text-[12.5px]"
                        style={{ color: 'var(--text-secondary, #9E9B93)' }}
                      >
                        {TYPE_LABELS[artifact.type]} · {displayDate}
                      </p>
                    </div>

                    {artifact.pinned && (
                      <Pin className="h-4 w-4 shrink-0 text-[#60A5FA]" />
                    )}
                  </button>
                );
              })}
            </motion.div>
          )}
        </div>

        {/* Bottom Glass Composer Capsule inside Inset Card */}
        <form
          onSubmit={handleComposerSubmit}
          className="shrink-0 px-3 pb-3 pt-1.5"
        >
          <div
            className="meta-glass-pill flex min-h-[50px] items-center gap-2 rounded-[26px] px-2.5"
            style={{
              backgroundColor:
                'var(--glass-surface, var(--claude-composer-bg, #222220))',
              border:
                '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.1)))',
              boxShadow:
                'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2)), var(--glass-shadow, 0 8px 20px rgba(0,0,0,0.22))',
            }}
          >
            <button
              type="button"
              onClick={() => handleCreateBlankArtifact()}
              aria-label="Criar documento em branco"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10 active:scale-95"
              style={{ color: 'var(--text-secondary, #B4B0A8)' }}
            >
              <Plus className="h-5 w-5" strokeWidth={1.9} />
            </button>

            <input
              ref={composerInputRef}
              type="text"
              value={composerPrompt}
              onChange={(e) => setComposerPrompt(e.target.value)}
              placeholder="Crie um documento ou apresentação"
              aria-label="Crie um documento ou apresentação"
              className="min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-[#8E8A82]"
            />

            <button
              type="button"
              onClick={handleToggleDictation}
              aria-label="Ditar por voz"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                isDictating ? 'text-[#D97757]' : 'hover:bg-white/10'
              }`}
              style={
                !isDictating
                  ? { color: 'var(--text-secondary, #A6A39B)' }
                  : undefined
              }
            >
              <Mic className="h-[18px] w-[18px]" strokeWidth={1.85} />
            </button>

            {composerPrompt.trim() ? (
              <button
                type="submit"
                aria-label="Criar artefato"
                className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#1C1917] text-[#FAF8F5] dark:bg-[#F2F0EA] dark:text-[#141413] active:scale-95 transition-transform"
              >
                <ArrowUp className="h-4 w-4 stroke-[2.3]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (onTriggerVoiceMode) {
                    onTriggerVoiceMode();
                  } else {
                    composerInputRef.current?.focus();
                  }
                }}
                aria-label="Modo de voz"
                className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#1C1917] text-[#FAF8F5] dark:bg-[#F2F0EA] dark:text-[#141413] active:scale-95 transition-transform"
              >
                <VoiceWaveformBarsIcon />
              </button>
            )}
          </div>
        </form>
      </div>

      {/* "+ Nova pasta" Modal */}
      <AnimatePresence>
        {folderModalOpen && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Nova pasta"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0.08 : 0.22,
              ease: IOS_SHEET_DRAWER_EASE,
            }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{
              backgroundColor: 'rgba(0, 0, 0, 0.62)',
              willChange: 'opacity',
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setFolderModalOpen(false);
            }}
          >
            <motion.form
              onSubmit={handleCreateFolder}
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 8 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 6 }
              }
              transition={{
                duration: prefersReducedMotion ? 0.08 : 0.28,
                ease: IOS_SHEET_DRAWER_EASE,
              }}
              className="w-full max-w-[360px] rounded-[22px] p-5 shadow-2xl"
              style={{
                backgroundColor: 'var(--claude-popover-bg, #222220)',
                border: '1px solid var(--claude-border, rgba(255,255,255,0.1))',
                willChange: 'transform, opacity',
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[16.5px] font-semibold">Nova pasta</h2>
                <button
                  type="button"
                  onClick={() => setFolderModalOpen(false)}
                  aria-label="Fechar"
                  className="rounded-full p-1 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <input
                type="text"
                autoFocus
                value={draftFolderName}
                onChange={(e) => setDraftFolderName(e.target.value)}
                placeholder="Nome da pasta"
                maxLength={60}
                className="mt-4 h-11 w-full rounded-[12px] bg-transparent px-3.5 text-[15px] outline-none focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/30"
                style={{
                  border:
                    '1.5px solid var(--claude-border, rgba(255,255,255,0.14))',
                }}
              />
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFolderModalOpen(false)}
                  className="h-10 rounded-full px-4 text-[14px]"
                  style={{ color: 'var(--text-secondary, #A6A39B)' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!draftFolderName.trim()}
                  className="h-10 rounded-full bg-[#1C1917] px-5 text-[14px] font-medium text-[#FAF8F5] disabled:opacity-45 dark:bg-[#F2F0EA] dark:text-[#141413]"
                >
                  Criar
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full Artifact Reader / Editor Modal */}
      <AnimatePresence>
        {activeArtifact && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={activeArtifact.title}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0.08 : 0.24,
              ease: IOS_SHEET_DRAWER_EASE,
            }}
            className="fixed inset-0 z-50 flex flex-col justify-end"
            style={{
              backgroundColor: 'rgba(0, 0, 0, 0.62)',
              willChange: 'opacity',
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setOpenArtifactId(null);
            }}
          >
            {/* iOS Sheet Drawer Curve (660ms, Emil Kowalski / Vaul [0.32, 0.72, 0, 1]) */}
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
              animate={prefersReducedMotion ? { opacity: 1 } : { y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
              transition={
                prefersReducedMotion
                  ? { duration: 0.08 }
                  : { duration: 0.66, ease: IOS_SHEET_DRAWER_EASE }
              }
              className="meta-glass-surface mx-auto flex h-[92dvh] w-full max-w-[680px] flex-col overflow-hidden rounded-t-[28px]"
              style={{
                backgroundColor: 'var(--claude-card-inset, #141413)',
                color: 'var(--text-primary, #F2F0EA)',
                borderTop:
                  '1px solid var(--glass-rim-top, var(--claude-border, rgba(255,255,255,0.14)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18))',
                willChange: 'transform',
              }}
            >
              {/* Reader Toolbar */}
              <div
                className="flex shrink-0 items-center justify-between gap-2 px-4 py-3.5"
                style={{
                  borderBottom:
                    '1px solid var(--claude-border, rgba(255,255,255,0.08))',
                }}
              >
                <button
                  type="button"
                  onClick={() => setOpenArtifactId(null)}
                  aria-label="Fechar artefato"
                  className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10"
                >
                  <X className="h-5 w-5" />
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopyArtifact(activeArtifact)}
                    aria-label="Copiar conteúdo"
                    className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors hover:bg-white/10"
                    style={{ color: 'var(--text-secondary, #A6A39B)' }}
                  >
                    {copiedFeedback ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-400" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleTogglePin(activeArtifact)}
                    aria-label={
                      activeArtifact.pinned ? 'Desafixar artefato' : 'Fixar artefato'
                    }
                    className="flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                    style={{
                      color: activeArtifact.pinned
                        ? '#60A5FA'
                        : 'var(--text-secondary, #A6A39B)',
                    }}
                  >
                    <Pin className="h-4 w-4" />
                  </button>

                  {isEditingArtifact ? (
                    <button
                      type="button"
                      onClick={handleSaveArtifactEdits}
                      className="h-9 rounded-full bg-[#1C1917] px-4 text-[13.5px] font-medium text-[#FAF8F5] dark:bg-[#F2F0EA] dark:text-[#141413]"
                    >
                      Salvar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsEditingArtifact(true)}
                      aria-label="Editar artefato"
                      className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] hover:bg-white/10"
                      style={{ color: 'var(--text-secondary, #A6A39B)' }}
                    >
                      <Pencil className="h-4 w-4" />
                      <span>Editar</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleDeleteArtifact(activeArtifact.id)}
                    aria-label="Excluir artefato"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Reader / Editor Body */}
              {isEditingArtifact ? (
                <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Título do artefato"
                    className="h-11 w-full rounded-[12px] bg-transparent px-3.5 text-[16px] font-semibold outline-none focus:border-[#3B82F6]"
                    style={{
                      border:
                        '1.5px solid var(--claude-border, rgba(255,255,255,0.14))',
                    }}
                  />

                  <div className="flex flex-wrap gap-2.5">
                    <select
                      aria-label="Tipo do artefato"
                      value={editType}
                      onChange={(e) =>
                        setEditType(e.target.value as ClaudeArtifactType)
                      }
                      className="h-9 rounded-[10px] px-3 text-[13.5px] outline-none"
                      style={{
                        backgroundColor: 'var(--claude-composer-bg, #222220)',
                        border:
                          '1px solid var(--claude-border, rgba(255,255,255,0.1))',
                      }}
                    >
                      {(Object.keys(TYPE_LABELS) as ClaudeArtifactType[]).map(
                        (t) => (
                          <option key={t} value={t}>
                            {TYPE_LABELS[t]}
                          </option>
                        )
                      )}
                    </select>

                    {store.folders.length > 0 && (
                      <select
                        aria-label="Pasta do artefato"
                        value={editFolderId}
                        onChange={(e) => setEditFolderId(e.target.value)}
                        className="h-9 rounded-[10px] px-3 text-[13.5px] outline-none"
                        style={{
                          backgroundColor: 'var(--claude-composer-bg, #222220)',
                          border:
                            '1px solid var(--claude-border, rgba(255,255,255,0.1))',
                        }}
                      >
                        <option value="">Sem pasta</option>
                        {store.folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <textarea
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    placeholder="Conteúdo em Markdown..."
                    className="min-h-[260px] flex-1 resize-none rounded-[14px] bg-transparent p-4 font-mono text-[14px] leading-relaxed outline-none focus:border-[#3B82F6]"
                    style={{
                      border:
                        '1.5px solid var(--claude-border, rgba(255,255,255,0.14))',
                    }}
                  />
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto px-6 py-5 select-text">
                  <div
                    className="text-[12.5px]"
                    style={{ color: 'var(--text-secondary, #9E9B93)' }}
                  >
                    {TYPE_LABELS[activeArtifact.type]} ·{' '}
                    {formatArtifactShortDate(activeArtifact.lastEditedAt)}
                  </div>
                  <h2 className="font-serif-editorial mt-1.5 text-[23px] font-semibold leading-snug">
                    {activeArtifact.title}
                  </h2>

                  <div className="mt-5 space-y-3 text-[15px] leading-[1.65] whitespace-pre-wrap">
                    {activeArtifact.content}
                  </div>
                </div>
              )}

              {/* Optional Footer Actions to Jump to Source Thread or Expand with Orion */}
              {!isEditingArtifact &&
                (activeArtifact.sourceThreadId || onSendArtifactPrompt) && (
                  <div
                    className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 py-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]"
                    style={{
                      borderTop:
                        '1px solid var(--claude-border, rgba(255,255,255,0.08))',
                    }}
                  >
                    {activeArtifact.sourceThreadId && onOpenSourceThread && (
                      <button
                        type="button"
                        onClick={() => {
                          const threadId = activeArtifact.sourceThreadId!;
                          setOpenArtifactId(null);
                          onOpenSourceThread(threadId);
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-medium hover:bg-white/5"
                        style={{ color: 'var(--text-secondary, #A6A39B)' }}
                      >
                        <MessageSquare className="h-4 w-4" />
                        <span>Ver conversa original</span>
                      </button>
                    )}

                    {onSendArtifactPrompt && (
                      <button
                        type="button"
                        onClick={() => {
                          const prompt = `Expanda e refine este documento "${activeArtifact.title}":\n\n${activeArtifact.content.slice(0, 600)}`;
                          setOpenArtifactId(null);
                          onSendArtifactPrompt(prompt);
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#1C1917] px-4 text-[13.5px] font-medium text-[#FAF8F5] dark:bg-[#F2F0EA] dark:text-[#141413]"
                      >
                        <span>Refinar com Orion</span>
                      </button>
                    )}
                  </div>
                )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const ClaudeArtifactsView = React.memo(ClaudeArtifactsViewInner);
ClaudeArtifactsView.displayName = 'ClaudeArtifactsView';

export default ClaudeArtifactsView;
