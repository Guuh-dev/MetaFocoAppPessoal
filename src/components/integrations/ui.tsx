import React from 'react';
import type { IntegrationProvider } from '../../services/integrationsApi';

/**
 * Official visual order defined for META 3.0 Mission 2:
 * Gmail -> WhatsApp -> Tavily -> GitHub (secondary: Google Calendar).
 */
export const PROVIDERS: IntegrationProvider[] = [
  'gmail',
  'whatsapp',
  'tavily',
  'github',
  'google_calendar',
];

export const STATUS_LABEL: Record<string, string> = {
  connected: 'Conectado',
  configured: 'Configurado',
  needs_auth: 'Precisa conectar',
  blocked: 'Bloqueado',
  error: 'Erro',
  revoked: 'Revogado',
};

export const CREDENTIAL_SOURCE_LABEL: Record<string, string> = {
  vault: 'Cofre criptografado',
  env: 'Variável de ambiente',
  anonymous: 'Público (anônimo)',
  none: 'Não configurada',
  revoked: 'Revogada (fallback bloqueado)',
};

export const OAUTH_PROVIDER_LABELS: Record<string, string> = {
  gmail: 'Gmail',
  google_calendar: 'Google Calendar',
};

export const OAUTH_ERROR_LABELS: Record<string, string> = {
  access_denied: 'Consentimento cancelado na conta Google. Nenhuma permissão foi concedida.',
  oauth_denied: 'Consentimento recusado na conta Google. Nenhuma permissão foi concedida.',
  invalid_state: 'A validação de segurança da conexão expirou ou ficou inválida. Tente conectar novamente.',
  oauth_state_invalid: 'A validação de segurança da conexão expirou ou já foi usada. Inicie a conexão novamente.',
  state_expired: 'O tempo para concluir a autorização expirou. Inicie a conexão novamente.',
  oauth_code_missing: 'Código de autorização ausente no retorno do Google. Inicie a conexão novamente.',
  oauth_redirect_origin_not_allowed: 'Origem de redirecionamento OAuth não autorizada neste ambiente.',
  google_oauth_not_configured: 'OAuth do Google ainda não está configurado neste ambiente.',
  oauth_scope_missing: 'O Google não confirmou a permissão de leitura necessária (gmail.readonly). Nenhuma credencial foi salva.',
  oauth_scope_not_allowed: 'O Google retornou permissões desconhecidas ou além do modo somente leitura. Nenhuma credencial foi salva. Confira as permissões antes de reconectar.',
  google_refresh_token_missing: 'Autorização incompleta: o Google não retornou token de renovação. Reconecte a conta e confirme as permissões no Google.',
  token_exchange_failed: 'Não foi possível concluir a troca segura de credenciais com o Google.',
  integration_vault_key_missing: 'Chave do cofre de integrações ausente neste ambiente.',
  integration_vault_key_mismatch: 'Não foi possível abrir as credenciais salvas com a chave atual do cofre.',
  integration_storage_requires_postgres: 'Armazenamento persistente PostgreSQL indisponível neste ambiente.',
};

export function formatOAuthErrorCode(rawCode?: string | null): string {
  const normalized = (rawCode || '').trim().toLowerCase();
  if (!normalized) {
    return 'Autorização não concluída. Tente conectar novamente.';
  }
  return (
    (Object.prototype.hasOwnProperty.call(OAUTH_ERROR_LABELS, normalized) && OAUTH_ERROR_LABELS[normalized]) ||
    'Não foi possível concluir a autorização externa. Tente novamente em instantes.'
  );
}

/**
 * Resolves OAuth callback query parameters into safe PT-BR feedback without ever
 * echoing untrusted URL values (provider, code, etc.) into the UI.
 */
export function resolveOAuthCallbackFeedback(params: URLSearchParams): {
  feedback: string | null;
  oauthError: string | null;
  oauthWarning: string | null;
} {
  const status = (params.get('oauth') || '').trim().toLowerCase();
  if (status === 'error') {
    return {
      feedback: null,
      oauthError: formatOAuthErrorCode(params.get('code')),
      oauthWarning: null,
    };
  }
  if (status === 'connected') {
    const rawProvider = (params.get('provider') || '').trim().toLowerCase();
    const providerLabel = Object.prototype.hasOwnProperty.call(OAUTH_PROVIDER_LABELS, rawProvider)
      ? OAUTH_PROVIDER_LABELS[rawProvider]
      : 'Google';
    const flags = params.getAll('connected');
    if (flags.length !== 1 || !['0', '1'].includes(flags[0])) {
      return { feedback: null, oauthError: formatOAuthErrorCode(null), oauthWarning: null };
    }
    if (flags[0] === '0') {
      return {
        feedback: null,
        oauthError: null,
        oauthWarning: `Autorização incompleta (${providerLabel}): o Google não retornou token de renovação. Reconecte a conta e confirme as permissões no Google.`,
      };
    }
    return {
      feedback: `Autorização concluída (${providerLabel}). Sincronize para começar.`,
      oauthError: null,
      oauthWarning: null,
    };
  }
  return { feedback: null, oauthError: null, oauthWarning: null };
}

export function statusStyle(status: string): React.CSSProperties {
  if (status === 'connected') return { backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' };
  if (status === 'configured') return { backgroundColor: 'var(--pastel-lavender-bg)', color: 'var(--pastel-lavender-fg)' };
  if (status === 'needs_auth') return { backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' };
  if (status === 'revoked') {
    return {
      backgroundColor: 'var(--bg-card-soft)',
      color: 'var(--text-primary)',
      border: '1px solid var(--border-strong)',
    };
  }
  if (status === 'error' || status === 'blocked') return { backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' };
  return { backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-muted)' };
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function fmtDateShort(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

export const inputStyle: React.CSSProperties = {
  backgroundColor: 'var(--bg-card-soft)',
  border: '1px solid var(--border-strong)',
  color: 'var(--text-primary)',
  borderRadius: '12px',
  padding: '10px 12px',
  fontSize: '13px',
  width: '100%',
  minHeight: '44px',
};

export function Card({
  children,
  style,
  className = '',
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}) {
  return (
    <div
      className={`meta-glass-card ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-subtle)',
        borderRadius: '20px',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function Btn({
  children,
  onClick,
  disabled,
  variant = 'soft',
  type = 'button',
  title,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'soft' | 'danger' | 'ghost';
  type?: 'button' | 'submit';
  title?: string;
}) {
  const styles: Record<string, React.CSSProperties> = {
    primary: { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)', border: '1px solid transparent', outlineColor: 'var(--accent)' },
    soft: { backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)', border: '1px solid var(--border-subtle)', outlineColor: 'var(--accent)' },
    danger: { backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)', border: '1px solid var(--border-subtle)', outlineColor: 'var(--accent)' },
    ghost: { backgroundColor: 'transparent', color: 'var(--accent)', border: '1px solid transparent', outlineColor: 'var(--accent)' },
  };
  return (
    <button
      type={type}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-opacity hover:opacity-85 active:scale-[0.98] disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2"
      style={styles[variant]}
    >
      {children}
    </button>
  );
}

export function PanelHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">{title}</h3>
        {subtitle && (
          <p className="text-[11px] mt-0.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            {subtitle}
          </p>
        )}
      </div>
      {right}
    </div>
  );
}
