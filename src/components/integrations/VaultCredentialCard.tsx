import React, { useState } from 'react';
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import {
  formatIntegrationError,
  saveIntegrationCredential,
  type IntegrationProvider,
} from '../../services/integrationsApi';
import { Btn, CREDENTIAL_SOURCE_LABEL, Card, inputStyle, PanelHeader } from './ui';

interface VaultCredentialCardProps {
  provider: Extract<IntegrationProvider, 'tavily' | 'whatsapp' | 'github'>;
  title: string;
  subtitle: string;
  placeholder: string;
  credentialSource?: string;
  disabled?: boolean;
  onSaved: (message: string) => void | Promise<void>;
}

/**
 * Write-only vault credential input.
 * Secrets are sent directly to PUT /api/integrations/:provider/credentials,
 * encrypted with AES-256-GCM on the server, never returned, and cleared from
 * component state immediately after submit.
 */
export const VaultCredentialCard: React.FC<VaultCredentialCardProps> = ({
  provider,
  title,
  subtitle,
  placeholder,
  credentialSource,
  disabled = false,
  onSaved,
}) => {
  const [value, setValue] = useState('');
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const sourceText = credentialSource
    ? CREDENTIAL_SOURCE_LABEL[credentialSource] || credentialSource
    : 'Não configurada';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setLocalError('Informe a chave ou token antes de salvar no cofre.');
      return;
    }
    setSaving(true);
    setLocalError(null);
    try {
      await saveIntegrationCredential(provider, {
        credential: trimmed,
        label: label.trim() || undefined,
      });
      setValue('');
      setLabel('');
      await onSaved('Credencial salva no cofre criptografado (AES-256-GCM). O valor não é exibido novamente.');
    } catch (err) {
      setLocalError(formatIntegrationError(err, 'Não foi possível salvar a credencial no cofre.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
      <PanelHeader
        title={title}
        subtitle={subtitle}
        right={(
          <span
            className="text-[10px] px-2.5 py-1 rounded-full font-medium inline-flex items-center gap-1 whitespace-nowrap"
            style={{
              backgroundColor:
                credentialSource === 'vault'
                  ? 'var(--pastel-sage-bg)'
                  : credentialSource === 'env'
                    ? 'var(--pastel-lavender-bg)'
                    : credentialSource === 'revoked'
                      ? 'var(--pastel-amber-bg)'
                      : 'var(--bg-card-soft)',
              color:
                credentialSource === 'vault'
                  ? 'var(--pastel-sage-fg)'
                  : credentialSource === 'env'
                    ? 'var(--pastel-lavender-fg)'
                    : credentialSource === 'revoked'
                      ? 'var(--pastel-amber-fg)'
                      : 'var(--text-muted)',
            }}
          >
            <ShieldCheck size={11} />
            Origem: {sourceText}
          </span>
        )}
      />

      <form onSubmit={(e) => void handleSubmit(e)} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
        <div className="md:col-span-6 space-y-1">
          <label
            htmlFor={`vault-cred-${provider}`}
            className="block text-[11px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Chave / Token (write-only)
          </label>
          <input
            id={`vault-cred-${provider}`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={disabled || saving}
            style={inputStyle}
          />
        </div>
        <div className="md:col-span-3 space-y-1">
          <label
            htmlFor={`vault-label-${provider}`}
            className="block text-[11px] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            Rótulo opcional
          </label>
          <input
            id={`vault-label-${provider}`}
            type="text"
            autoComplete="off"
            placeholder="Ex: Token QA"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            disabled={disabled || saving}
            style={inputStyle}
          />
        </div>
        <div className="md:col-span-3">
          <Btn type="submit" variant="primary" disabled={disabled || saving || !value.trim()}>
            {saving ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
            Salvar no cofre
          </Btn>
        </div>
      </form>

      {credentialSource === 'revoked' && (
        <p
          role="status"
          className="text-[11px] rounded-xl px-3 py-2 leading-relaxed"
          style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
        >
          Credencial revogada para esta conta. O fallback por variável de ambiente permanece bloqueado até você salvar uma nova chave no cofre.
        </p>
      )}

      {localError && (
        <p
          role="alert"
          className="text-[11px] rounded-xl px-3 py-2"
          style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
        >
          {localError}
        </p>
      )}
    </Card>
  );
};
