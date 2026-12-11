import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  BarChart3,
  Brain,
  CalendarDays,
  CalendarCheck,
  CalendarPlus,
  Cloud,
  CloudOff,
  Gamepad2,
  Home,
  MessageSquare,
  Moon,
  Plug,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SquarePen,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatMode, ChatThread, MemoryCategory, OrionMemory, TabId } from '../types/meta';
import { MEMORY_CATEGORY_LABELS } from '../utils/orionMemoryHelpers';
import { META_EASE, SPRING_SHEET } from './MotionPrimitives';

interface ChatSidebarDrawerProps {
  open: boolean;
  userName: string;
  threads: ChatThread[];
  activeChatId: string;
  memories: OrionMemory[];
  cloudSynced: boolean;
  cloudUserEmail?: string | null;
  googleCalendarConnected: boolean;
  alwaysAllowCalendarWrites: boolean;
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
  onClose: () => void;
  onSelectThread: (chatId: string) => void;
  onNewChat: (mode?: ChatMode) => void;
  onDeleteThread: (chatId: string) => void;
  onAddMemory: (content: string, category: MemoryCategory) => void;
  onDeleteMemory: (memoryId: string) => void;
  onOpenCalendarConnect: () => void;
  onOpenProfile?: () => void;
  onNavigateTab?: (tab: TabId) => void;
  onRevokeAlwaysAllow: () => void;
  pendingMcpApprovals?: number;
}

const CATEGORIES: MemoryCategory[] = ['rotina', 'objetivo', 'estudo', 'preferencia', 'restricao'];

function getUserInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'GU';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const ChatSidebarDrawer: React.FC<ChatSidebarDrawerProps> = ({
  open,
  userName,
  threads,
  activeChatId,
  memories,
  cloudSynced,
  cloudUserEmail,
  googleCalendarConnected,
  alwaysAllowCalendarWrites,
  isDarkMode,
  onToggleDarkMode,
  onClose,
  onSelectThread,
  onNewChat,
  onDeleteThread,
  onAddMemory,
  onDeleteMemory,
  onOpenCalendarConnect,
  onOpenProfile,
  onNavigateTab,
  onRevokeAlwaysAllow,
  pendingMcpApprovals = 0,
}) => {
  const [section, setSection] = useState<'chats' | 'memories'>('chats');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllThreads, setShowAllThreads] = useState(false);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] = useState<MemoryCategory>('rotina');

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
  }, [threads, searchQuery]);

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return memories;
    return memories.filter((m) => m.content.toLowerCase().includes(q));
  }, [memories, searchQuery]);

  const visibleThreads =
    searchQuery.trim() || showAllThreads ? filteredThreads : filteredThreads.slice(0, 10);
  const hasMoreThreads = !searchQuery.trim() && !showAllThreads && filteredThreads.length > 10;
  const initials = getUserInitials(userName);

  const handleSaveManualMemory = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMemoryText.trim();
    if (trimmed.length < 3) return;
    onAddMemory(trimmed, newMemoryCategory);
    setNewMemoryText('');
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Barra lateral de conversas e memória do Orion"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.34, ease: META_EASE }}
          className="fixed inset-0 z-50 flex justify-start bg-black/50"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.aside
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={SPRING_SHEET}
            className="w-[82%] max-w-[320px] h-full flex flex-col border-r shadow-2xl overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-app)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
        {/* Claude-style Minimalist Drawer Header */}
        <div className="px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-4 flex items-center justify-between gap-2">
          {section === 'memories' ? (
            <button
              type="button"
              onClick={() => setSection('chats')}
              className="flex items-center gap-2 text-[16px] font-semibold min-h-[40px]"
              style={{ color: 'var(--text-primary)' }}
            >
              <ArrowLeft size={18} />
              <span>Memória do Orion</span>
            </button>
          ) : (
            <h2 className="font-serif-editorial text-[26px] font-medium tracking-tight leading-none">
              Orion
            </h2>
          )}

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => !v);
                if (searchOpen) setSearchQuery('');
              }}
              aria-label="Buscar conversas ou memórias"
              aria-expanded={searchOpen}
              className="w-9 h-9 rounded-full flex items-center justify-center transition-colors"
              style={{
                backgroundColor: searchOpen ? 'var(--bg-card-soft)' : 'transparent',
                color: searchOpen ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Search size={18} strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {/* Optional Inline Search Input */}
        {searchOpen && (
          <div className="px-5 pb-3">
            <div
              className="flex items-center gap-2 px-3.5 min-h-[40px] rounded-full border"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <Search size={15} style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  section === 'memories' ? 'Buscar memória...' : 'Buscar conversa...'
                }
                aria-label="Campo de busca do Orion"
                autoFocus
                className="flex-1 min-w-0 bg-transparent text-[13.5px] outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpar busca"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          {section === 'chats' ? (
            <>
              {/* ChatGPT-style Clean Quick Action List (no heavy boxes) */}
              <nav aria-label="Navegação principal" className="space-y-0.5 px-1">
                {([
                  { label: 'Conversas', icon: MessageSquare, tab: null },
                  { label: 'Home', icon: Home, tab: 'home' },
                  { label: 'Semana', icon: CalendarDays, tab: 'week' },
                  { label: 'RPG', icon: Gamepad2, tab: 'rpg' },
                  { label: 'Insights', icon: BarChart3, tab: 'insights' },
                ] as const).map(({ label, icon: Icon, tab }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      if (tab) {
                        onNavigateTab?.(tab);
                        onClose();
                      } else {
                        setSection('chats');
                      }
                    }}
                    className="w-full min-h-[44px] px-2.5 rounded-[12px] flex items-center gap-3.5 text-left text-[14.5px] font-medium transition-colors active:opacity-75"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <Icon size={19} strokeWidth={1.7} style={{ color: 'var(--text-secondary)' }} />
                    {label}
                  </button>
                ))}
              </nav>

              <p
                className="px-3 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Orion
              </p>
              <nav aria-label="Atalhos do Orion" className="space-y-0.5 px-1">
                <button
                  type="button"
                  onClick={() => setSection('memories')}
                  className="w-full min-h-[44px] px-2.5 rounded-[12px] flex items-center justify-between gap-3 text-left transition-colors active:opacity-75"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span className="flex items-center gap-3.5 text-[14.5px] font-medium">
                    <Brain size={19} strokeWidth={1.85} style={{ color: 'var(--text-secondary)' }} />
                    Memória permanente
                  </span>
                  <span
                    className="min-w-[24px] h-[22px] px-1.5 rounded-full text-[11.5px] font-semibold flex items-center justify-center tabular-nums"
                    style={{
                      backgroundColor: memories.length > 0 ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                      color: memories.length > 0 ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    {memories.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCalendarConnect();
                  }}
                  className="w-full min-h-[44px] px-2.5 rounded-[12px] flex items-center justify-between gap-3 text-left transition-colors active:opacity-75"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span className="flex items-center gap-3.5 text-[14.5px] font-medium">
                    {googleCalendarConnected ? (
                      <CalendarCheck size={19} strokeWidth={1.85} style={{ color: 'var(--accent)' }} />
                    ) : (
                      <CalendarPlus size={19} strokeWidth={1.85} style={{ color: 'var(--text-secondary)' }} />
                    )}
                    Google Calendar
                  </span>
                  <span
                    className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: googleCalendarConnected ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                      color: googleCalendarConnected ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    {googleCalendarConnected ? 'Ativo' : 'Conectar'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onNavigateTab?.('mcp');
                    onClose();
                  }}
                  className="w-full min-h-[44px] px-2.5 rounded-[12px] flex items-center justify-between gap-3 text-left transition-colors active:opacity-75"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span className="flex items-center gap-3.5 text-[14.5px] font-medium">
                    <Plug
                      size={19}
                      strokeWidth={1.85}
                      style={{ color: pendingMcpApprovals > 0 ? 'var(--accent)' : 'var(--text-secondary)' }}
                    />
                    Servidor MCP
                  </span>
                  <span
                    className="text-[11.5px] font-semibold tabular-nums"
                    style={{
                      color: pendingMcpApprovals > 0 ? 'var(--accent)' : 'var(--text-secondary)',
                    }}
                  >
                    {pendingMcpApprovals > 0
                      ? `${pendingMcpApprovals} ${pendingMcpApprovals === 1 ? 'pendente' : 'pendentes'}`
                      : 'Configurar'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  aria-pressed={isDarkMode}
                  aria-label={isDarkMode ? 'Alternar para modo claro' : 'Alternar para modo escuro'}
                  className="w-full min-h-[44px] px-2.5 rounded-[12px] flex items-center justify-between gap-3 text-left transition-colors active:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span className="flex items-center gap-3.5 text-[14.5px] font-medium">
                    {isDarkMode ? (
                      <Moon size={19} strokeWidth={1.85} style={{ color: 'var(--accent)' }} />
                    ) : (
                      <Sun size={19} strokeWidth={1.85} style={{ color: 'var(--accent)' }} />
                    )}
                    {isDarkMode ? 'Modo escuro' : 'Modo claro'}
                  </span>
                  <span
                    className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--bg-hero)',
                      color: 'var(--accent)',
                    }}
                  >
                    Ativo
                  </span>
                </button>

                {alwaysAllowCalendarWrites && (
                  <div
                    className="mt-1 px-2.5 py-2 rounded-[12px] flex items-center justify-between gap-2 text-[12px]"
                    style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
                  >
                    <span className="flex items-center gap-2 font-semibold truncate">
                      <ShieldCheck size={15} className="shrink-0" />
                      Sempre permitir (Calendar)
                    </span>
                    <button
                      type="button"
                      onClick={onRevokeAlwaysAllow}
                      className="underline font-semibold shrink-0"
                    >
                      Revogar
                    </button>
                  </div>
                )}
              </nav>

              {/* Hairline Divider (like ChatGPT sidebar) */}
              <div
                className="my-3.5 mx-2.5 h-px"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              />

              {/* Claude-style Clean Section Label & Active Pill */}
              <div className="space-y-0.5 px-1" aria-label="Histórico de conversas">
                <p
                  className="px-2.5 pt-1 pb-1.5 text-[12px] font-medium"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Recentes
                </p>
                {visibleThreads.length === 0 ? (
                  <p
                    className="px-2.5 py-4 text-[13.5px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {searchQuery.trim()
                      ? 'Nenhuma conversa encontrada.'
                      : 'Suas conversas com o Orion aparecerão aqui.'}
                  </p>
                ) : (
                  visibleThreads.map((thread) => {
                    const isActive = thread.id === activeChatId;
                    return (
                      <div
                        key={thread.id}
                        className="group min-h-[42px] px-3 rounded-[12px] flex items-center gap-2 transition-colors"
                        style={{
                          backgroundColor: isActive ? 'var(--bg-card-soft)' : 'transparent',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectThread(thread.id);
                            onClose();
                          }}
                          className="flex-1 min-w-0 py-2 text-left flex items-center justify-between gap-2"
                        >
                          <span
                            className={`text-[14.5px] truncate ${
                              isActive ? 'font-medium' : 'font-normal'
                            }`}
                            style={{
                              color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                            }}
                          >
                            {thread.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteThread(thread.id)}
                          aria-label={`Excluir conversa "${thread.title}"`}
                          className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 opacity-0 group-hover:opacity-80 focus:opacity-100 transition-opacity"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })
                )}

                {hasMoreThreads && (
                  <button
                    type="button"
                    onClick={() => setShowAllThreads(true)}
                    className="w-full min-h-[40px] px-2.5 text-left text-[13.5px] font-medium"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Ver todos ({filteredThreads.length})...
                  </button>
                )}
              </div>
            </>
          ) : (
            /* Memory Management Subview */
            <div className="px-2 space-y-3">
              <p className="text-[12.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                O Orion lembra automaticamente dos seus horários, projetos e preferências em todos os chats.
              </p>

              {/* Add Memory Form */}
              <form
                onSubmit={handleSaveManualMemory}
                className="rounded-[18px] p-3 border space-y-2"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <input
                  type="text"
                  value={newMemoryText}
                  onChange={(e) => setNewMemoryText(e.target.value)}
                  maxLength={200}
                  placeholder="Ex.: Dormir às 23:00 e focar à tarde"
                  aria-label="Adicionar nova memória para o Orion"
                  className="w-full min-h-[38px] rounded-[12px] px-3 text-[13px] border outline-none"
                  style={{
                    backgroundColor: 'var(--bg-app)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={newMemoryCategory}
                    onChange={(e) => setNewMemoryCategory(e.target.value as MemoryCategory)}
                    aria-label="Categoria da memória"
                    className="min-h-[34px] rounded-full px-2.5 text-[11.5px] font-semibold border outline-none"
                    style={{
                      backgroundColor: 'var(--bg-card-soft)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {MEMORY_CATEGORY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={newMemoryText.trim().length < 3}
                    className="min-h-[34px] px-3.5 rounded-full text-[12px] font-semibold flex items-center gap-1 disabled:opacity-40"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-fg)',
                    }}
                  >
                    <Plus size={13} />
                    Salvar
                  </button>
                </div>
              </form>

              {filteredMemories.length === 0 ? (
                <div
                  className="rounded-[16px] p-4 text-center text-[12.5px]"
                  style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                >
                  {searchQuery.trim()
                    ? 'Nenhuma memória corresponde à busca.'
                    : 'Nenhuma memória salva ainda. Converse com o Orion ou adicione acima.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredMemories.map((mem) => (
                    <div
                      key={mem.id}
                      className="rounded-[16px] p-3 border flex items-start gap-2"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex-1 min-w-0 space-y-1">
                        <span
                          className="inline-block text-[10.5px] font-semibold px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: 'var(--bg-hero)',
                            color: 'var(--accent)',
                          }}
                        >
                          {MEMORY_CATEGORY_LABELS[mem.category] || 'Rotina'}
                        </span>
                        <p className="text-[13px] leading-snug break-words">{mem.content}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteMemory(mem.id)}
                        aria-label={`Esquecer memória "${mem.content}"`}
                        className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 opacity-60 hover:opacity-100"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky controls remain reachable above the device safe area. */}
        <div
          className="px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] border-t flex items-center justify-between gap-3"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-app)',
          }}
        >
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenProfile?.();
            }}
            aria-label="Abrir configurações"
            className="w-10 h-10 rounded-full border flex items-center justify-center shrink-0 transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Settings size={18} strokeWidth={1.8} />
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              if (onOpenProfile) {
                onOpenProfile();
              } else {
                onOpenCalendarConnect();
              }
            }}
            aria-label={
              cloudSynced
                ? `Conta ${userName}, nuvem Firebase ativa (${cloudUserEmail || 'sincronizado'})`
                : `Conta ${userName}, salvo localmente`
            }
            title={
              cloudSynced
                ? `Firebase ativo · ${cloudUserEmail || 'sincronizado'}`
                : 'Salvo no celular · Conecte Google p/ nuvem'
            }
            className="flex-1 min-w-0 flex items-center justify-center gap-1.5 min-h-[40px] rounded-full transition-opacity active:opacity-80"
          >
            <span
              className="text-[11px] font-medium flex items-center gap-1 max-w-[96px] truncate"
              style={{ color: cloudSynced ? 'var(--accent)' : 'var(--text-muted)' }}
            >
              {cloudSynced ? <Cloud size={12} className="shrink-0" /> : <CloudOff size={12} className="shrink-0" />}
              {cloudSynced ? 'Nuvem' : 'Local'}
            </span>
            <span className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
              {cloudUserEmail || initials}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onNewChat('geral');
              onClose();
            }}
            aria-label="Nova conversa"
            className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 shadow-sm transition-transform active:scale-95"
            style={{ backgroundColor: '#FFFFFF', color: '#111110' }}
          >
            <SquarePen size={18} strokeWidth={1.9} />
          </button>
        </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
