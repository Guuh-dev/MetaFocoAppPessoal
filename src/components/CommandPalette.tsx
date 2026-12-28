import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Briefcase,
  Code2,
  Compass,
  CornerDownLeft,
  GraduationCap,
  HeartPulse,
  LayoutGrid,
  Plus,
  Search,
  Sparkles,
  Target,
  Trophy,
  Wallet,
} from 'lucide-react';
import { ORION_SHEET_TRANSITION, SPRING_SNAPPY } from './MotionPrimitives';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectTarget: (hashTarget: string) => void;
}

interface PaletteEntry {
  id: string;
  label: string;
  section: 'Ações rápidas' | 'Workspaces';
  hashTarget: string;
  icon: React.ReactNode;
}

const ENTRIES: readonly PaletteEntry[] = [
  { id: 'act_orion', label: 'Perguntar ao Orion', section: 'Ações rápidas', hashTarget: '#chat', icon: <Sparkles size={15} /> },
  { id: 'act_spaces', label: 'Abrir Espaços (Seu Universo)', section: 'Ações rápidas', hashTarget: '#v3-spaces', icon: <LayoutGrid size={15} /> },
  { id: 'act_tx', label: 'Nova transação', section: 'Ações rápidas', hashTarget: '#v3-finance', icon: <Wallet size={15} /> },
  { id: 'act_study', label: 'Iniciar sessão de estudo', section: 'Ações rápidas', hashTarget: '#v3-study', icon: <GraduationCap size={15} /> },
  { id: 'act_goal', label: 'Criar objetivo', section: 'Ações rápidas', hashTarget: '#v3-objectives', icon: <Plus size={15} /> },
  { id: 'ws_command', label: 'Command Center', section: 'Workspaces', hashTarget: '#v3-command', icon: <Sparkles size={15} /> },
  { id: 'ws_fin', label: 'Finanças', section: 'Workspaces', hashTarget: '#v3-finance', icon: <Wallet size={15} /> },
  { id: 'ws_dev', label: 'Desenvolvimento', section: 'Workspaces', hashTarget: '#v3-dev', icon: <Code2 size={15} /> },
  { id: 'ws_biz', label: 'Negócios', section: 'Workspaces', hashTarget: '#v3-business', icon: <Briefcase size={15} /> },
  { id: 'ws_study', label: 'Estudos', section: 'Workspaces', hashTarget: '#v3-study', icon: <GraduationCap size={15} /> },
  { id: 'ws_health', label: 'Saúde', section: 'Workspaces', hashTarget: '#v3-health', icon: <HeartPulse size={15} /> },
  { id: 'ws_obj', label: 'Objetivos', section: 'Workspaces', hashTarget: '#v3-objectives', icon: <Target size={15} /> },
  { id: 'ws_rpg', label: 'RPG', section: 'Workspaces', hashTarget: '#v3-rpg', icon: <Trophy size={15} /> },
  { id: 'ws_disc', label: 'Meu Universo', section: 'Workspaces', hashTarget: '#v3-discovery', icon: <Compass size={15} /> },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onSelectTarget,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ENTRIES;
    return ENTRIES.filter((e) => `${e.label} ${e.section}`.toLowerCase().includes(q));
  }, [query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        onSelectTarget(filtered[activeIndex].hashTarget);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, activeIndex, onClose, onSelectTarget]);

  const sections: Array<'Ações rápidas' | 'Workspaces'> = ['Ações rápidas', 'Workspaces'];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Command Palette"
          data-testid="command-palette"
          initial={prefersReducedMotion ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={prefersReducedMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[12vh]"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
          onClick={onClose}
        >
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.98, y: -6 }}
            transition={prefersReducedMotion ? { duration: 0.08 } : ORION_SHEET_TRANSITION}
            className="w-full max-w-lg rounded-2xl overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-strong)',
              boxShadow: 'var(--nav-dock-shadow)',
              fontFamily: 'var(--font-interface)',
            }}
          >
            {/* Search bar */}
            <div className="flex items-center gap-3 px-4 py-3.5" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              <Search size={16} style={{ color: 'var(--text-muted)' }} />
              <input
                ref={inputRef}
                aria-label="Buscar ou executar um comando"
                data-testid="command-palette-input"
                placeholder="Buscar ou executar um comando..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="flex-1 bg-transparent outline-none text-sm"
                style={{ color: 'var(--text-primary)' }}
              />
              <kbd
                className="text-[10px] px-1.5 py-0.5 rounded font-medium"
                style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' }}
              >
                ESC
              </kbd>
            </div>

            {/* Grouped list */}
            <div className="max-h-[55vh] overflow-y-auto p-2 space-y-3">
              {filtered.length === 0 ? (
                <p className="text-xs text-center py-6" style={{ color: 'var(--text-muted)' }}>
                  Nenhum comando encontrado.
                </p>
              ) : (
                sections.map((section) => {
                  const items = filtered.filter((e) => e.section === section);
                  if (items.length === 0) return null;
                  return (
                    <div key={section} className="space-y-1">
                      <p className="px-3 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--text-muted)' }}>
                        {section}
                      </p>
                      {items.map((item) => {
                        const globalIdx = filtered.indexOf(item);
                        const isActive = globalIdx === activeIndex;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onMouseEnter={() => setActiveIndex(globalIdx)}
                            onClick={() => {
                              onSelectTarget(item.hashTarget);
                              onClose();
                            }}
                            className="relative w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left text-sm"
                            style={{ color: isActive ? 'var(--accent)' : 'var(--text-primary)' }}
                          >
                            {isActive && (
                              <motion.span
                                layoutId="palette-active-row"
                                transition={prefersReducedMotion ? { duration: 0.06 } : SPRING_SNAPPY}
                                className="absolute inset-0 rounded-xl"
                                style={{ backgroundColor: 'var(--accent-soft)' }}
                              />
                            )}
                            <span className="relative z-10 flex items-center gap-2.5">
                              {item.icon}
                              <span className="font-medium">{item.label}</span>
                            </span>
                            {isActive && <CornerDownLeft size={13} className="relative z-10 opacity-70" />}
                          </button>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer hints */}
            <div
              className="px-4 py-2 text-[11px] flex items-center gap-3"
              style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <span>↑↓ Navegar</span>
              <span>Enter Selecionar</span>
              <span>Esc Fechar</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
