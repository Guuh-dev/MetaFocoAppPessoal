import React, { useCallback, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Compass,
  LayoutGrid,
  Loader2,
  RefreshCw,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import { META_EASE } from './MotionPrimitives';
import {
  awardRpgXp,
  formatApiError,
  getRpgProfile,
  updateRpgSettings,
  type RpgProfile,
  type RpgSkillCategory,
} from '../services/v3ApiClient';

export type V3OverlayTab = 'discovery' | 'rpg' | 'command';

interface V3CommandOverlayProps {
  open: boolean;
  initialTab?: V3OverlayTab;
  onClose: () => void;
  onNavigateHash?: (hash: string) => void;
}

const SKILL_LABELS: Record<RpgSkillCategory, string> = {
  finance: 'Finanças',
  study: 'Estudos',
  dev: 'Desenvolvimento',
  business: 'Negócios',
  health: 'Saúde',
  objectives: 'Objetivos',
};

const SKILL_ACCENTS: Record<RpgSkillCategory, { fg: string; bg: string }> = {
  finance: { fg: 'var(--pastel-sage-fg)', bg: 'var(--pastel-sage-bg)' },
  study: { fg: 'var(--pastel-lavender-fg)', bg: 'var(--pastel-lavender-bg)' },
  dev: { fg: 'var(--pastel-slate-fg)', bg: 'var(--pastel-slate-bg)' },
  business: { fg: 'var(--pastel-amber-fg)', bg: 'var(--pastel-amber-bg)' },
  health: { fg: 'var(--pastel-rose-fg)', bg: 'var(--pastel-rose-bg)' },
  objectives: { fg: 'var(--accent)', bg: 'var(--accent-soft)' },
};

const XP_PER_LEVEL = 250;
const XP_PER_SKILL_TIER = 150;

export const V3CommandOverlay: React.FC<V3CommandOverlayProps> = ({
  open,
  onClose,
  onNavigateHash,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [profile, setProfile] = useState<RpgProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await getRpgProfile();
      setProfile(res.profile);
    } catch (err) {
      setErrorMessage(formatApiError(err, 'Não foi possível carregar o perfil RPG agora.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadProfile();
    }
  }, [open, loadProfile]);

  if (!open) return null;

  const navigate = (hash: string) => {
    if (onNavigateHash) onNavigateHash(hash);
    else window.location.hash = hash;
  };

  const handleToggleGamification = async () => {
    if (!profile) return;
    setMutating(true);
    setErrorMessage(null);
    try {
      const res = await updateRpgSettings({ gamificationEnabled: !profile.gamificationEnabled });
      setProfile(res.profile);
    } catch (err) {
      setErrorMessage(formatApiError(err, 'Não foi possível atualizar a preferência de gamificação.'));
    } finally {
      setMutating(false);
    }
  };

  const handleVerifyQuest = async () => {
    setMutating(true);
    setErrorMessage(null);
    try {
      const res = await awardRpgXp({
        category: 'objectives',
        xp: 50,
        reason: 'Revisão diária verificada',
        idempotencyKey: `daily_review_${new Date().toISOString().slice(0, 10)}_${Date.now()}`,
      });
      setProfile(res.profile);
    } catch (err) {
      setErrorMessage(formatApiError(err, 'Não foi possível registrar XP agora.'));
    } finally {
      setMutating(false);
    }
  };

  const gamificationEnabled = profile?.gamificationEnabled ?? true;
  const level = profile?.level ?? 1;
  const xp = profile?.totalXp ?? 0;
  const levelProgressXp = xp % XP_PER_LEVEL;
  const levelProgressPct = Math.min(100, Math.round((levelProgressXp / XP_PER_LEVEL) * 100));

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="META RPG"
      data-testid="v3-command-overlay"
      initial={prefersReducedMotion ? undefined : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: prefersReducedMotion ? 0.08 : 0.18, ease: META_EASE }}
      className="meta-space-canvas fixed inset-0 z-[75] flex flex-col overflow-hidden"
      style={{
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-interface)',
        paddingTop: 'var(--sat)',
        paddingLeft: 'var(--sal)',
        paddingRight: 'var(--sar)',
      }}
    >
      <header className="px-4 pt-4 pb-3 sm:px-8" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <div className="mx-auto max-w-4xl flex items-start justify-between gap-4">
          <div>
            <span
              className="text-[11px] font-medium uppercase tracking-widest px-2.5 py-0.5 rounded-full inline-flex items-center gap-1"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Trophy size={11} /> Progressão pessoal
            </span>
            <h1 className="text-2xl sm:text-3xl font-normal mt-1 tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }}>
              META RPG
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadProfile()}
              disabled={loading}
              aria-label="Atualizar RPG"
              className="meta-glass-pill w-11 h-11 inline-flex items-center justify-center"
              style={{ color: 'var(--text-secondary)' }}
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="meta-glass-pill w-11 h-11 inline-flex items-center justify-center"
              style={{ color: 'var(--text-primary)' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 pt-4 pb-[calc(var(--sab)+7rem)] sm:px-8">
        <div className="mx-auto max-w-4xl space-y-5">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 px-4 py-3 rounded-2xl text-xs"
              style={{
                backgroundColor: 'var(--pastel-rose-bg)',
                color: 'var(--pastel-rose-fg)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span className="flex-1">{errorMessage}</span>
            </div>
          )}

          {/* Hero Level Card */}
          <section className="meta-glass-card-hero p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Jornada sustentável
                </p>
                <p
                  className="text-3xl sm:text-4xl font-normal tracking-tight tabular-nums mt-1"
                  style={{ fontFamily: 'var(--font-editorial)' }}
                  data-testid="rpg-level"
                >
                  Nível {level} · {xp} XP
                </p>
              </div>
              <button
                type="button"
                disabled={mutating || !profile}
                onClick={() => void handleToggleGamification()}
                className="meta-glass-pill text-xs px-3.5 py-1.5 font-medium disabled:opacity-50"
                style={{
                  backgroundColor: gamificationEnabled ? 'var(--pastel-sage-bg)' : 'var(--bg-card-soft)',
                  color: gamificationEnabled ? 'var(--pastel-sage-fg)' : 'var(--text-muted)',
                }}
              >
                {gamificationEnabled ? 'Gamificação ativa' : 'Gamificação pausada'}
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                <span>Progresso para o nível {level + 1}</span>
                <span>{levelProgressXp} / {XP_PER_LEVEL} XP</span>
              </div>
              <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ring-track)' }}>
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{ width: `${levelProgressPct}%`, backgroundColor: 'var(--accent)' }}
                />
              </div>
            </div>

            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              XP é concedido de forma idempotente no servidor apenas por ações verificáveis. Descanso, pausas e sono são respeitados e nunca são penalizados.
            </p>
          </section>

          {/* Skill Progression Bars */}
          {profile && (
            <section aria-label="Habilidades por área" className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-semibold">Áreas de evolução</h2>
                <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  Ciclo de {XP_PER_SKILL_TIER} XP por patamar
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {(Object.keys(SKILL_LABELS) as RpgSkillCategory[]).map((cat) => {
                  const catXp = profile.skillXp[cat] ?? 0;
                  const tier = Math.floor(catXp / XP_PER_SKILL_TIER) + 1;
                  const tierProgress = catXp % XP_PER_SKILL_TIER;
                  const pct = Math.min(100, Math.round((tierProgress / XP_PER_SKILL_TIER) * 100));
                  const palette = SKILL_ACCENTS[cat];
                  return (
                    <div key={cat} className="meta-glass-card p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{SKILL_LABELS[cat]}</span>
                        <span
                          className="text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums"
                          style={{ backgroundColor: palette.bg, color: palette.fg }}
                        >
                          Grau {tier}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--ring-track)' }}>
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{ width: `${pct}%`, backgroundColor: palette.fg }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        <span>{catXp} XP acumulados</span>
                        <span>{tierProgress}/{XP_PER_SKILL_TIER}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Actions */}
          <section className="meta-glass-card p-5 flex flex-wrap items-center gap-2">
            {gamificationEnabled && (
              <button
                type="button"
                disabled={mutating}
                onClick={() => void handleVerifyQuest()}
                className="meta-glass-pill px-4 py-2 text-xs font-semibold disabled:opacity-50 active:scale-[0.98]"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Concluir revisão verificada (+50 XP)
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('#v3-spaces')}
              className="meta-glass-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <LayoutGrid size={13} /> Abrir Espaços
            </button>
            <button
              type="button"
              onClick={() => navigate('#v3-discovery')}
              className="meta-glass-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Compass size={13} /> Meu Universo
            </button>
            <button
              type="button"
              onClick={() => navigate('#v3-command')}
              className="meta-glass-pill inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Sparkles size={13} /> Command Center
            </button>
          </section>
        </div>
      </main>
    </motion.div>
  );
};
