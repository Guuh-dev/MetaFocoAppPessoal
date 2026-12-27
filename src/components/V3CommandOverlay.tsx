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

  const surface: React.CSSProperties = {
    backgroundColor: 'var(--bg-card)',
    border: '1px solid var(--border-subtle)',
    borderRadius: '20px',
  };

  const gamificationEnabled = profile?.gamificationEnabled ?? true;
  const level = profile?.level ?? 1;
  const xp = profile?.totalXp ?? 0;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="META RPG"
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
              className="p-2 rounded-full"
              style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            </button>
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
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-4xl space-y-4">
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

          <div className="p-5 space-y-4" style={surface}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Nível atual</p>
                <p className="text-3xl tracking-tight" style={{ fontFamily: 'var(--font-editorial)' }} data-testid="rpg-level">
                  Nível {level} · {xp} XP
                </p>
              </div>
              <button
                type="button"
                disabled={mutating || !profile}
                onClick={() => void handleToggleGamification()}
                className="text-xs px-3 py-1.5 rounded-full font-medium disabled:opacity-50"
                style={{
                  backgroundColor: gamificationEnabled ? 'var(--pastel-sage-bg)' : 'var(--bg-card-soft)',
                  color: gamificationEnabled ? 'var(--pastel-sage-fg)' : 'var(--text-muted)',
                }}
              >
                {gamificationEnabled ? 'Gamificação ativa' : 'Gamificação pausada'}
              </button>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              XP é concedido de forma idempotente no servidor apenas por ações verificáveis. Descanso e sono nunca são penalizados.
            </p>

            {profile && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                {(Object.keys(SKILL_LABELS) as RpgSkillCategory[]).map((cat) => (
                  <div
                    key={cat}
                    className="p-3 rounded-xl"
                    style={{ backgroundColor: 'var(--bg-card-soft)' }}
                  >
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{SKILL_LABELS[cat]}</p>
                    <p className="text-base font-semibold mt-0.5">{profile.skillXp[cat] ?? 0} XP</p>
                  </div>
                ))}
              </div>
            )}

            {gamificationEnabled && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={mutating}
                  onClick={() => void handleVerifyQuest()}
                  className="px-4 py-2 rounded-full text-xs font-medium disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  Concluir revisão verificada (+50 XP)
                </button>
                <button
                  type="button"
                  onClick={() => navigate('#v3-spaces')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium"
                  style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                >
                  <LayoutGrid size={13} /> Abrir Espaços
                </button>
                <button
                  type="button"
                  onClick={() => navigate('#v3-discovery')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium"
                  style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                >
                  <Compass size={13} /> Meu Universo
                </button>
                <button
                  type="button"
                  onClick={() => navigate('#v3-command')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium"
                  style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
                >
                  <Sparkles size={13} /> Command Center
                </button>
              </div>
            )}
          </div>
        </div>
      </main>
    </motion.div>
  );
};
