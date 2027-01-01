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

export const OAUTH_ERROR_LABELS: Record<string, string> = {
  access_denied: 'Consentimento cancelado na conta Google. Nenhuma permissão foi concedida.',
  invalid_state: 'A validação de segurança da conexão expirou ou ficou inválida. Tente conectar novamente.',
  state_expired: 'O tempo para concluir a autorização expirou. Inicie a conexão novamente.',
  oauth_redirect_origin_not_allowed: 'Origem de redirecionamento OAuth não autorizada neste ambiente.',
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
    OAUTH_ERROR_LABELS[normalized] ||
    'Não foi possível concluir a autorização externa. Tente novamente em instantes.'
  );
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
