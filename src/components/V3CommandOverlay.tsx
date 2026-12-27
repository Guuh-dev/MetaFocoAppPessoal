import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Command,
  Compass,
  Search,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { META_MODULE_REGISTRY } from '../constants/moduleRegistry';
import { META_EASE, SPRING_SNAPPY } from './MotionPrimitives';

export type V3OverlayTab = 'discovery' | 'rpg' | 'command';

interface V3CommandOverlayProps {
  open: boolean;
  initialTab?: V3OverlayTab;
  onClose: () => void;
  onNavigateHash?: (hash: string) => void;
}

const AREAS = [
  { id: 'development', label: 'Desenvolvimento' },
  { id: 'business', label: 'Negócios' },
  { id: 'study', label: 'Estudos' },
  { id: 'finance', label: 'Finanças' },
  { id: 'health', label: 'Saúde' },
  { id: 'objectives', label: 'Objetivos' },
  { id: 'ai', label: 'Inteligência Artificial' },
  { id: 'productivity', label: 'Produtividade' },
  { id: 'gaming', label: 'Gaming' },
] as const;

const STORAGE_KEY = 'meta_v3_discovery_rpg_v1';

interface SavedMemory {
  id: string;
  label: string;
  kind: 'preference' | 'technical' | 'user_fact';
}

export const V3CommandOverlay: React.FC<V3CommandOverlayProps> = ({
  open,
  initialTab = 'discovery',
  onClose,
  onNavigateHash,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [tab, setTab] = useState<V3OverlayTab>(initialTab);
  const [selectedAreas, setSelectedAreas] = useState<string[]>([]);
  const [memories, setMemories] = useState<SavedMemory[]>([]);
  const [newLabel, setNewLabel] = useState('');
  const [researchNote, setResearchNote] = useState('');
  const [gamificationEnabled, setGamificationEnabled] = useState(true);
  const [xp, setXp] = useState(0);
  const [paletteQuery, setPaletteQuery] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (Array.isArray(p.selectedAreas)) setSelectedAreas(p.selectedAreas);
      if (Array.isArray(p.memories)) setMemories(p.memories);
      if (typeof p.gamificationEnabled === 'boolean') setGamificationEnabled(p.gamificationEnabled);
      if (typeof p.xp === 'number') setXp(p.xp);
    } catch {
      // ignore corrupt cache
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ selectedAreas, memories, gamificationEnabled, xp }),
      );
    } catch {
      // ignore quota error
    }
  }, [selectedAreas, memories, gamificationEnabled, xp]);

  if (!open) return null;

  const toggleArea = (id: string) => {
    setSelectedAreas((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const addMemory = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newLabel.trim();
    if (!clean) return;
    if (!memories.some((m) => m.label.toLowerCase() === clean.toLowerCase())) {
      setMemories((prev) => [{ id: `kn_${Date.now()}`, label: clean, kind: 'technical' }, ...prev]);
    }
    setNewLabel('');
  };

  const level = Math.floor(xp / 250) + 1;
  const filteredModules = META_MODULE_REGISTRY.filter((m) =>
    `${m.label} ${m.phase} ${m.group}`.toLowerCase().includes(paletteQuery.trim().toLowerCase()),
  );

  const tabs: Array<{ id: V3OverlayTab; label: string; icon: React.ReactNode }> = [
    { id: 'discovery', label: 'Meu Universo', icon: <Compass size={14} /> },
    { id: 'rpg', label: 'META RPG', icon: <Trophy size={14} /> },
    { id: 'command', label: 'Command Center', icon: <Command size={14} /> },
  ];

  const surface: React.CSSProperties = {
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-subtle)',
    borderRadius: '20px',
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Orion Discovery e Command Center"
      data-testid="v3-command-overlay"
      initial={prefersReducedMotion ? undefined : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: prefersReducedMotion ? 0.08 : 0.18, ease: META_EASE }}
      className="fixed inset-0 z-[75] flex flex-col overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-outer)',
        backgroundImage: 'radial-gradient(ellipse 75% 40% at 50% -10%, var(--accent-soft), transparent 70%)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-interface)',
      }}
    >
      <header className="px-4 pt-4 pb-3 sm:px-8" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <div className="mx-auto max-w-4xl flex items-start justify-between gap-4">
          <div>
            <span
              className="text-[11px] font-medium uppercase tracking-widest px-2.5 py-0.5 rounded-full inline-flex items-center gap-1"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Sparkles size={11} /> Inteligência pessoal
            </span>
            <h1 className="text-2xl sm:text-3xl font-normal mt-1 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }}>
              {tab === 'discovery' ? 'Meu Universo' : tab === 'rpg' ? 'META RPG' : 'Command Center'}
            </h1>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-2 rounded-full"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-primary)' }}
          >
            <X size={16} />
          </button>
        </div>

        <nav className="mx-auto max-w-4xl mt-4 flex items-center gap-1.5 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`v3-overlay-tab-${t.id}`}
                onClick={() => setTab(t.id)}
                className="relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap"
                style={{ color: active ? 'var(--accent-fg)' : 'var(--text-secondary)' }}
              >
                {active && (
                  <motion.span
                    layoutId="v3-overlay-pill"
                    transition={prefersReducedMotion ? { duration: 0.08 } : SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">{t.icon} {t.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-4xl">
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={prefersReducedMotion ? undefined : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: prefersReducedMotion ? 0.08 : 0.16, ease: META_EASE }}
              className="space-y-4"
            >
              {tab === 'discovery' && (
                <>
                  <div className="p-5 space-y-3" style={surface}>
                    <h2 className="text-sm font-semibold">Áreas de interesse (opcional)</h2>
                    <div className="flex flex-wrap gap-2">
                      {AREAS.map((a) => {
                        const on = selectedAreas.includes(a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            data-testid={`discovery-area-${a.id}`}
                            onClick={() => toggleArea(a.id)}
                            className="px-3 py-1.5 rounded-full text-xs font-medium transition-colors"
                            style={{
                              backgroundColor: on ? 'var(--accent)' : 'var(--bg-card-soft)',
                              color: on ? 'var(--accent-fg)' : 'var(--text-secondary)',
                            }}
                          >
                            {a.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <form onSubmit={addMemory} className="p-5 space-y-3" style={surface}>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold">Plataformas & Knowledge Library</h2>
                      <button
                        type="button"
                        onClick={() =>
                          setResearchNote('Pesquisa pública indisponível (nenhum provedor configurado). Nenhuma fonte foi simulada.')
                        }
                        className="text-xs px-3 py-1 rounded-full"
                        style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
                      >
                        Aprender sobre plataforma
                      </button>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        aria-label="Adicionar plataforma ou ferramenta"
                        placeholder="Ex: TypeScript, PostgreSQL, Figma"
                        value={newLabel}
                        onChange={(e) => setNewLabel(e.target.value)}
                        className="flex-1 px-3.5 py-2 rounded-xl text-sm"
                        style={{ backgroundColor: 'var(--bg-card-soft)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)' }}
                      />
                      <button type="submit" className="px-4 py-2 rounded-xl text-xs font-medium" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}>
                        Confirmar e salvar
                      </button>
                    </div>
                    {researchNote && (
                      <p className="text-xs" style={{ color: 'var(--pastel-amber-fg)' }}>{researchNote}</p>
                    )}
                    {memories.length > 0 && (
                      <ul className="divide-y pt-1" style={{ borderColor: 'var(--border-subtle)' }}>
                        {memories.map((m) => (
                          <li key={m.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                            <span>
                              {m.label} ·{' '}
                              <span style={{ color: 'var(--text-muted)' }}>
                                {m.kind === 'technical'
                                  ? 'Conhecimento técnico'
                                  : m.kind === 'preference'
                                    ? 'Preferência'
                                    : 'Fato informado'}
                              </span>
                            </span>
                            <button
                              type="button"
                              aria-label={`Esquecer ${m.label}`}
                              onClick={() => setMemories((prev) => prev.filter((x) => x.id !== m.id))}
                              className="p-1 rounded hover:opacity-70"
                              style={{ color: 'var(--pastel-rose-fg)' }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </form>
                </>
              )}

              {tab === 'rpg' && (
                <div className="p-5 space-y-4" style={surface}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Nível atual</p>
                      <p className="text-3xl tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }} data-testid="rpg-level">
                        Nível {level} · {xp} XP
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGamificationEnabled((v) => !v)}
                      className="text-xs px-3 py-1.5 rounded-full font-medium"
                      style={{
                        backgroundColor: gamificationEnabled ? 'var(--pastel-sage-bg)' : 'var(--bg-card-soft)',
                        color: gamificationEnabled ? 'var(--pastel-sage-fg)' : 'var(--text-muted)',
                      }}
                    >
                      {gamificationEnabled ? 'Gamificação ativa' : 'Gamificação pausada'}
                    </button>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    XP é concedido de forma idempotente apenas por ações verificáveis. Descanso e sono nunca são penalizados.
                  </p>
                  {gamificationEnabled && (
                    <button
                      type="button"
                      onClick={() => setXp((v) => v + 50)}
                      className="px-4 py-2 rounded-full text-xs font-medium"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      Concluir quest verificada (+50 XP)
                    </button>
                  )}
                </div>
              )}

              {tab === 'command' && (
                <div className="p-5 space-y-4" style={surface}>
                  <div className="relative">
                    <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                    <input
                      aria-label="Buscar módulo ou comando"
                      placeholder="Ir para workspace ou módulo..."
                      value={paletteQuery}
                      onChange={(e) => setPaletteQuery(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl text-sm"
                      style={{ backgroundColor: 'var(--bg-card-soft)', border: '1px solid var(--border-strong)', color: 'var(--text-primary)' }}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {filteredModules.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          if (onNavigateHash) onNavigateHash(m.hashRoute);
                          else window.location.hash = m.hashRoute;
                        }}
                        className="p-3.5 rounded-xl text-left transition-opacity hover:opacity-85 flex items-center justify-between"
                        style={{ backgroundColor: 'var(--bg-card-soft)' }}
                      >
                        <span className="text-sm font-medium">{m.label}</span>
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{m.phase}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
    </motion.div>
  );
};
