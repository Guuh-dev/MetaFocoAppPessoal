import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  Check,
  Database,
  Lock,
  LogOut,
  Fingerprint,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  type OrionPrivacyBudgetStatus,
  type OwnerSessionConfigResult,
  type OwnerSessionStatusResult,
  createOwnerSession,
  fetchOrionPrivacyBudgetStatus,
  fetchOwnerSessionConfig,
  fetchOwnerSessionStatus,
  revokeOwnerSession,
} from '../services/apiClient';
import {
  disableGoogleAutoSelect,
  renderOfficialGoogleSignInButton,
} from '../services/googleIdentityService';
import type { DurablePersistenceHealth } from '../services/persistence/appPersistenceBridge';
import { getNativeBiometricStatus, setNativeAppLockEnabled, type BiometricStatus } from '../services/nativeSecurity';

export interface PrivacySessionSectionProps {
  googleConnected: boolean;
  googleUserEmail?: string | null;
  persistenceHealth?: DurablePersistenceHealth | null;
  onSyncOutboxNow?: () => Promise<void> | void;
  onRetryDeadLetters?: () => Promise<void> | void;
  onExportBackup: () => void;
}

function getEnvFallbackGoogleClientId(): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    const fromVite = metaEnv?.VITE_GOOGLE_CLIENT_ID;
    if (typeof fromVite === 'string' && fromVite.trim()) {
      return fromVite.trim();
    }
  } catch {
    // Ignore import.meta access errors
  }
  return '';
}

/**
 * Restricts the manual OIDC diagnostic input strictly to local dev, staging, or preview hosts.
 * Never rendered on production domains.
 */
export function isStagingManualOidcAllowed(hostname?: string): boolean {
  const host =
    typeof hostname === 'string'
      ? hostname.trim().toLowerCase()
      : typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname.trim().toLowerCase()
        : '';
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (host.includes('staging') || host.includes('preview') || host.startsWith('ais-dev-') || host.startsWith('ais-pre-')) {
    return true;
  }
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | boolean | undefined> })?.env;
    if (metaEnv?.DEV === true || metaEnv?.VITE_ENABLE_STAGING_DIAGNOSTICS === 'true') {
      return true;
    }
  } catch {
    // Ignore import.meta access errors
  }
  return false;
}

export const PrivacySessionSection: React.FC<PrivacySessionSectionProps> = ({
  googleConnected,
  googleUserEmail,
  persistenceHealth,
  onSyncOutboxNow,
  onRetryDeadLetters,
  onExportBackup,
}) => {
  const [sessionConfig, setSessionConfig] = useState<OwnerSessionConfigResult | null>(null);
  const [sessionStatus, setSessionStatus] = useState<OwnerSessionStatusResult | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [showSignInPanel, setShowSignInPanel] = useState(false);
  const [gisError, setGisError] = useState<string | null>(null);
  const [idTokenInput, setIdTokenInput] = useState('');
  const [privacyStatus, setPrivacyStatus] = useState<OrionPrivacyBudgetStatus | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [biometricStatus, setBiometricStatus] = useState<BiometricStatus | null>(null);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const gisContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) void getNativeBiometricStatus().then(setBiometricStatus);
  }, []);

  const exchangeGoogleIdToken = async (rawToken: string) => {
    const trimmed = rawToken.trim();
    if (!trimmed) {
      setSessionStatus({
        ok: false,
        authenticated: false,
        error: 'Credencial OIDC Google inválida ou vazia.',
      });
      return;
    }
    setSessionBusy(true);
    setGisError(null);
    try {
      const created = await createOwnerSession(trimmed);
      setIdTokenInput('');
      if (created.ok) {
        setShowSignInPanel(false);
        const verified = await fetchOwnerSessionStatus();
        setSessionStatus(verified.ok ? verified : created);
      } else {
        setSessionStatus(created);
      }
    } catch (err) {
      setSessionStatus({
        ok: false,
        authenticated: false,
        error: err instanceof Error ? err.message : 'Falha ao criar sessão segura.',
      });
    } finally {
      setSessionBusy(false);
    }
  };

  useEffect(() => {
    if (!showSignInPanel || sessionStatus?.authenticated) return;
    let cancelled = false;

    void (async () => {
      setGisError(null);
      let config = sessionConfig;
      if (!config) {
        config = await fetchOwnerSessionConfig();
        if (cancelled) return;
        setSessionConfig(config);
      }
      const clientId = config?.googleClientId || getEnvFallbackGoogleClientId();
      if (!clientId) {
        setGisError(
          'Client ID Google OIDC ainda não configurado no servidor (defina META_OWNER_GOOGLE_CLIENT_ID ou GOOGLE_CLIENT_ID).',
        );
        return;
      }
      if (!gisContainerRef.current) return;
      try {
        const isDark =
          typeof document !== 'undefined' &&
          document.documentElement.classList.contains('dark');
        await renderOfficialGoogleSignInButton({
          container: gisContainerRef.current,
          clientId,
          isDarkTheme: isDark,
          onCredential: (credential) => {
            if (!cancelled) {
              void exchangeGoogleIdToken(credential);
            }
          },
          onError: (msg) => {
            if (!cancelled) setGisError(msg);
          },
        });
      } catch (err) {
        if (!cancelled) {
          setGisError(
            err instanceof Error
              ? err.message
              : 'Não foi possível renderizar o botão oficial Entrar com Google.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [showSignInPanel, sessionStatus?.authenticated]);

  const handleCheckSession = async () => {
    setSessionBusy(true);
    try {
      const [cfg, result] = await Promise.all([
        fetchOwnerSessionConfig(),
        fetchOwnerSessionStatus(),
      ]);
      setSessionConfig(cfg);
      setSessionStatus(result);
    } catch (err) {
      setSessionStatus({
        ok: false,
        authenticated: false,
        error: err instanceof Error ? err.message : 'Não foi possível verificar a sessão.',
      });
    } finally {
      setSessionBusy(false);
    }
  };

  const handleRevokeSession = async () => {
    setSessionBusy(true);
    try {
      disableGoogleAutoSelect();
      const revoked = await revokeOwnerSession();
      setSessionStatus(revoked);
    } catch (err) {
      setSessionStatus({
        ok: false,
        authenticated: false,
        error: err instanceof Error ? err.message : 'Falha ao encerrar sessão.',
      });
    } finally {
      setSessionBusy(false);
    }
  };

  const handleRefreshPrivacy = async () => {
    setPrivacyBusy(true);
    try {
      const res = await fetchOrionPrivacyBudgetStatus();
      setPrivacyStatus(res);
    } finally {
      setPrivacyBusy(false);
    }
  };

  const handleSyncOutbox = async () => {
    if (!onSyncOutboxNow) return;
    setSyncBusy(true);
    try {
      await onSyncOutboxNow();
    } finally {
      setSyncBusy(false);
    }
  };

  const handleRetryDead = async () => {
    if (!onRetryDeadLetters) return;
    setSyncBusy(true);
    try {
      await onRetryDeadLetters();
    } finally {
      setSyncBusy(false);
    }
  };

  const pendingOps = persistenceHealth?.pendingOutboxCount ?? 0;
  const deadLetters = persistenceHealth?.deadLetterCount ?? 0;
  const quarantined = persistenceHealth?.quarantinedCount ?? 0;

  return (
    <div className="space-y-3">
      <p
        className="pt-1 text-[11px] font-semibold uppercase tracking-[0.1em]"
        style={{ color: 'var(--text-muted)' }}
      >
        Sessão Segura & Privacidade
      </p>

      {Capacitor.isNativePlatform() && (
        <div className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
          style={{ backgroundColor: 'var(--glass-surface, var(--bg-card))', borderColor: 'var(--glass-rim-side, var(--border-subtle))' }}>
          <div className="flex items-start gap-2.5">
            <Fingerprint size={18} style={{ color: 'var(--accent)' }} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold">Bloqueio biométrico local</p>
              <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {biometricStatus?.available
                  ? 'Bloqueia a tela ao sair do app e solicita autenticação ao retornar. A sessão autenticada do servidor permanece separada.'
                  : 'Biometria forte indisponível ou sem cadastro neste dispositivo.'}
              </p>
            </div>
          </div>
          {biometricStatus?.available && (
            <button type="button" disabled={biometricBusy} onClick={() => {
              setBiometricBusy(true);
              void setNativeAppLockEnabled(!biometricStatus.appLockEnabled)
                .then(() => getNativeBiometricStatus().then(setBiometricStatus))
                .catch(() => undefined)
                .finally(() => setBiometricBusy(false));
            }} className="min-h-[38px] px-3 rounded-full text-[12px] font-semibold border"
              style={{ backgroundColor: 'var(--bg-card-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
              {biometricStatus.appLockEnabled ? 'Desativar bloqueio' : 'Ativar bloqueio biométrico'}
            </button>
          )}
        </div>
      )}

      {/* Owner HttpOnly Session Card (P1) */}
      <div
        className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
        }}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <Lock size={18} style={{ color: 'var(--accent)' }} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold">Sessão do Proprietário (HttpOnly)</p>
              <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Autenticação oficial com Google via cookie seguro HttpOnly em HTTPS, sem gravar tokens de sessão no navegador.
                {googleConnected && googleUserEmail ? ` Conta Google: ${googleUserEmail}.` : ''}
              </p>
            </div>
          </div>
          {sessionStatus?.authenticated && (
            <span
              className="shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold"
              style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
            >
              <Check size={12} />
              Ativa
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={sessionBusy}
            onClick={() => {
              void handleCheckSession();
            }}
            className="flex-1 min-h-[38px] px-3 rounded-full text-[12px] font-semibold border flex items-center justify-center gap-1.5"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
              opacity: sessionBusy ? 0.65 : 1,
            }}
          >
            <RefreshCw size={13} className={sessionBusy ? 'animate-spin' : ''} />
            Verificar sessão
          </button>

          {!sessionStatus?.authenticated ? (
            <button
              type="button"
              disabled={sessionBusy}
              onClick={() => setShowSignInPanel((prev) => !prev)}
              className="flex-1 min-h-[38px] px-3 rounded-full text-[12px] font-semibold flex items-center justify-center gap-1.5"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--accent)',
              }}
            >
              <ShieldCheck size={14} />
              {showSignInPanel ? 'Ocultar login' : 'Entrar com Google'}
            </button>
          ) : (
            <button
              type="button"
              disabled={sessionBusy}
              onClick={() => {
                void handleRevokeSession();
              }}
              className="flex-1 min-h-[38px] px-3 rounded-full text-[12px] font-semibold flex items-center justify-center gap-1.5"
              style={{
                backgroundColor: 'var(--pastel-rose-bg)',
                color: 'var(--pastel-rose-fg)',
              }}
            >
              <LogOut size={13} />
              Encerrar sessão
            </button>
          )}
        </div>

        {showSignInPanel && !sessionStatus?.authenticated && (
          <div
            className="space-y-2.5 rounded-[14px] p-3 border"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <p className="text-[11.5px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Fluxo oficial Google Identity Services (OIDC → cookie HttpOnly no servidor):
            </p>

            {/* Official Google Sign-In button target */}
            <div className="flex justify-center py-0.5">
              <div ref={gisContainerRef} className="min-h-[42px] flex items-center justify-center" />
            </div>

            {gisError && (
              <p className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                {gisError}
              </p>
            )}

            {/* Staging/dev-only manual OIDC diagnostic (hidden in production) */}
            {isStagingManualOidcAllowed() && (
              <details className="pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <summary
                  className="cursor-pointer select-none text-[11px] font-semibold"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Diagnóstico staging (token OIDC manual)
                </summary>
                <div className="mt-2 space-y-2">
                  <input
                    type="password"
                    value={idTokenInput}
                    onChange={(e) => setIdTokenInput(e.target.value)}
                    placeholder="ID token OIDC Google (somente diagnóstico staging)"
                    autoComplete="off"
                    className="w-full min-h-[36px] rounded-[11px] px-3 text-[12px] border outline-none"
                    style={{
                      backgroundColor: 'var(--glass-surface-strong, var(--bg-card))',
                      borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <button
                    type="button"
                    disabled={sessionBusy}
                    onClick={() => {
                      void exchangeGoogleIdToken(idTokenInput);
                    }}
                    className="w-full min-h-[34px] rounded-full text-[12px] font-semibold"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-fg)',
                      opacity: sessionBusy ? 0.65 : 1,
                    }}
                  >
                    Trocar token de diagnóstico
                  </button>
                </div>
              </details>
            )}
          </div>
        )}

        {sessionStatus && (
          <p
            className="text-[12px] leading-snug"
            style={{
              color: sessionStatus.authenticated
                ? 'var(--accent)'
                : sessionStatus.ok
                  ? 'var(--text-secondary)'
                  : 'var(--pastel-rose-fg)',
            }}
          >
            {sessionStatus.authenticated
              ? `Sessão HttpOnly ativa${sessionStatus.expiresAt ? ` · expira em ${new Date(sessionStatus.expiresAt).toLocaleString('pt-BR')}` : ''}.`
              : sessionStatus.ok
                ? 'Sessão encerrada com segurança no servidor.'
                : sessionStatus.error || 'Modo de sessão HttpOnly não ativo neste backend (acesso legado preservado).'}
          </p>
        )}
      </div>

      {/* Privacy Center & Orion Budget Posture (P1) */}
      <div
        className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <Sparkles size={18} style={{ color: 'var(--accent)' }} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold">Central de Privacidade & Orion IA</p>
              <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Consulte o plano de privacidade do modelo Gemini e o consumo diário de tokens do Orion.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={privacyBusy}
            onClick={() => {
              void handleRefreshPrivacy();
            }}
            className="min-h-[32px] px-3 rounded-full text-[11.5px] font-semibold border shrink-0"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {privacyBusy ? 'Consultando...' : 'Consultar'}
          </button>
        </div>

        {privacyStatus?.ok && privacyStatus.privacy && (
          <div
            className="rounded-[14px] p-3 border space-y-1.5 text-[12px]"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-secondary)' }}>Plano Gemini API</span>
              <span
                className="font-semibold"
                style={{
                  color: privacyStatus.privacy.trainingOptOutGuaranteed
                    ? 'var(--accent)'
                    : 'var(--text-primary)',
                }}
              >
                {privacyStatus.privacy.billingTier === 'paid'
                  ? 'Pago (opt-out de treino)'
                  : 'Gratuito (evite dados sensíveis)'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--text-secondary)' }}>Modo stateless padrão</span>
              <span className="font-semibold">
                {privacyStatus.privacy.storeStatelessDefault ? 'Ativo (store: false)' : 'Desativado'}
              </span>
            </div>
            {privacyStatus.budget && (
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-secondary)' }}>Tokens Orion hoje</span>
                <span className="font-semibold tabular-nums">
                  {privacyStatus.budget.totalTokens.toLocaleString('pt-BR')}
                  {privacyStatus.budget.dailyTokenBudget
                    ? ` / ${privacyStatus.budget.dailyTokenBudget.toLocaleString('pt-BR')}`
                    : ' (sem teto)'}
                </span>
              </div>
            )}
          </div>
        )}

        {privacyStatus && !privacyStatus.ok && (
          <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            {privacyStatus.error || 'Conecte o servidor META para consultar o plano de privacidade e o orçamento.'}
          </p>
        )}
      </div>

      {/* Durable IndexedDB & Offline Outbox Card (P0) */}
      <div
        className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
        }}
      >
        <div className="flex items-start gap-2.5">
          <Database size={18} style={{ color: 'var(--accent)' }} className="shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold">Persistência Local & Fila Offline</p>
            <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {persistenceHealth?.indexedDbActive
                ? `IndexedDB transacional ativo · revisão local #${persistenceHealth.lastRevision}.`
                : 'Armazenamento local ativo com proteção contra sobrescrita.'}
            </p>
          </div>
        </div>

        <div
          className="grid grid-cols-3 gap-2 rounded-[14px] p-2.5 border text-center"
          style={{
            backgroundColor: 'var(--bg-card-soft)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div>
            <p className="text-[15px] font-semibold tabular-nums">{pendingOps}</p>
            <p className="text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
              Na fila
            </p>
          </div>
          <div>
            <p
              className="text-[15px] font-semibold tabular-nums"
              style={{ color: deadLetters > 0 ? 'var(--pastel-rose-fg)' : 'var(--text-primary)' }}
            >
              {deadLetters}
            </p>
            <p className="text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
              Com falha
            </p>
          </div>
          <div>
            <p className="text-[15px] font-semibold tabular-nums">{quarantined}</p>
            <p className="text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
              Quarentena
            </p>
          </div>
        </div>

        {persistenceHealth?.quotaExceeded && (
          <p className="text-[12px] font-medium" style={{ color: 'var(--pastel-rose-fg)' }}>
            Armazenamento do dispositivo quase cheio. Exporte um backup JSON agora para proteger seus dados.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {onSyncOutboxNow && (
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => {
                void handleSyncOutbox();
              }}
              className="flex-1 min-h-[36px] px-3 rounded-full text-[12px] font-semibold border"
              style={{
                backgroundColor: 'var(--bg-card-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {syncBusy ? 'Sincronizando...' : 'Sincronizar fila agora'}
            </button>
          )}
          {deadLetters > 0 && onRetryDeadLetters && (
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => {
                void handleRetryDead();
              }}
              className="flex-1 min-h-[36px] px-3 rounded-full text-[12px] font-semibold"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--accent)',
              }}
            >
              Reprocessar falhas
            </button>
          )}
          {persistenceHealth?.quotaExceeded && (
            <button
              type="button"
              onClick={onExportBackup}
              className="w-full min-h-[36px] px-3 rounded-full text-[12px] font-semibold"
              style={{
                backgroundColor: 'var(--pastel-rose-bg)',
                color: 'var(--pastel-rose-fg)',
              }}
            >
              Exportar backup de segurança
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
