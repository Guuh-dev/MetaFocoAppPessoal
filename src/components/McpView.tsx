import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Shield,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  MCP_SCOPE_PRESETS,
  type McpApprovalEntry,
  type McpAuditStatus,
  type McpBootstrapResponse,
  type McpClientPendingOp,
  type McpDomainId,
  type McpPermissionMode,
  approveMcpRequest,
  buildMuseAiConfigSnippet,
  createMcpToken,
  fetchMcpBootstrap,
  rejectMcpRequest,
  revokeMcpToken,
  undoMcpLog,
  updateMcpPolicies,
} from '../services/mcpService';

type McpSectionFilter = 'all' | 'approvals' | 'connection' | 'permissions' | 'logs';

const ELASTIC_UNDERLINE_SPRING = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 29,
  mass: 1,
};

const CLEAR_GLASS_TOGGLE_SPRING = {
  type: 'spring' as const,
  stiffness: 310,
  damping: 27,
  mass: 1,
};

const GLASS_CARD_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--glass-surface, var(--bg-card))',
  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
  boxShadow:
    'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.16)), var(--glass-shadow, 0 2px 10px rgba(0,0,0,0.04))',
};

interface McpViewProps {
  onBack: () => void;
  onSyncNow: (options?: { force?: boolean }) => Promise<void>;
  onApplyPendingOps: (ops: McpClientPendingOp[]) => void;
  onPendingCountChange: (count: number) => void;
  onOpenSettings?: () => void;
  onNotify: (message: string) => void;
}

const AUDIT_STATUS_LABELS: Record<McpAuditStatus, string> = {
  allowed: 'Executado',
  pending_approval: 'Aguardando aprovação',
  approved_executed: 'Aprovado e executado',
  rejected: 'Recusado',
  denied: 'Bloqueado',
  failed: 'Falhou',
  undone: 'Desfeito',
};

const APPROVAL_STATUS_LABELS: Record<McpApprovalEntry['status'], string> = {
  pending: 'Pendente',
  approved: 'Aprovado',
  executed: 'Executado',
  uncertain: 'Resultado não confirmado',
  rejected: 'Recusado',
  expired: 'Expirado',
  failed: 'Falhou',
};

const RISK_LABELS: Record<'low' | 'medium' | 'high', string> = {
  low: 'Leitura',
  medium: 'Escrita no META',
  high: 'Ação sensível',
};

const MODE_OPTIONS: ReadonlyArray<{ id: McpPermissionMode; label: string }> = [
  { id: 'allow', label: 'Permitir' },
  { id: 'ask', label: 'Perguntar' },
  { id: 'deny', label: 'Bloquear' },
];

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatShortDateTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export const McpView: React.FC<McpViewProps> = ({
  onBack,
  onSyncNow,
  onApplyPendingOps,
  onPendingCountChange,
  onOpenSettings,
  onNotify,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [bootstrap, setBootstrap] = useState<McpBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sectionFilter, setSectionFilter] = useState<McpSectionFilter>('all');

  // Token creation form
  const [tokenLabel, setTokenLabel] = useState('');
  const [scopePresetId, setScopePresetId] = useState<'full' | 'routine_only' | 'readonly'>('full');
  const [expiresDays, setExpiresDays] = useState<string>('none');
  const [tokenFormError, setTokenFormError] = useState<string | null>(null);
  const [creatingToken, setCreatingToken] = useState(false);
  const [createdSecret, setCreatedSecret] = useState<{ label: string; token: string } | null>(null);
  const [showMuseSnippet, setShowMuseSnippet] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Action busy states
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [busyTokenId, setBusyTokenId] = useState<string | null>(null);
  const [busyDomainId, setBusyDomainId] = useState<McpDomainId | null>(null);
  const [busyUndoLogId, setBusyUndoLogId] = useState<string | null>(null);
  const [showResolvedApprovals, setShowResolvedApprovals] = useState(false);

  const loadBootstrap = useCallback(
    async (options?: { syncFirst?: boolean; silent?: boolean }) => {
      if (options?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        if (options?.syncFirst) {
          await onSyncNow({ force: true }).catch(() => {});
        }
        const data = await fetchMcpBootstrap();
        setBootstrap(data);
        onPendingCountChange(data.pendingApprovalsCount);
        if (Array.isArray(data.pendingClientOps) && data.pendingClientOps.length > 0) {
          onApplyPendingOps(data.pendingClientOps);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Não foi possível conectar ao servidor MCP do META.',
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onApplyPendingOps, onPendingCountChange, onSyncNow],
  );

  useEffect(() => {
    void loadBootstrap({ syncFirst: true });
  }, [loadBootstrap]);

  const handleCopy = async (key: string, text: string, feedbackMessage: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      onNotify(feedbackMessage);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } else {
      onNotify('Não foi possível copiar automaticamente.');
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = tokenLabel.trim();
    if (cleanLabel.length < 2) {
      setTokenFormError('Informe um nome com pelo menos 2 caracteres (ex.: Muse AI).');
      return;
    }
    setTokenFormError(null);
    setCreatingToken(true);
    try {
      const preset =
        MCP_SCOPE_PRESETS.find((p) => p.id === scopePresetId) ?? MCP_SCOPE_PRESETS[0];
      const expiresInDays = expiresDays === 'none' ? null : Number(expiresDays);
      const created = await createMcpToken({
        label: cleanLabel,
        scopes: [...preset.scopes],
        expiresInDays: Number.isFinite(expiresInDays) ? expiresInDays : null,
      });
      setCreatedSecret({ label: created.record.label, token: created.token });
      setTokenLabel('');
      onNotify(`Token "${created.record.label}" gerado`);
      await loadBootstrap({ silent: true });
    } catch (err) {
      setTokenFormError(
        err instanceof Error ? err.message : 'Erro ao gerar token MCP.',
      );
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (tokenId: string, label: string) => {
    setBusyTokenId(tokenId);
    try {
      await revokeMcpToken(tokenId);
      onNotify(`Token "${label}" revogado`);
      await loadBootstrap({ silent: true });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao revogar token.');
    } finally {
      setBusyTokenId(null);
    }
  };

  const handleChangePolicy = async (domain: McpDomainId, mode: McpPermissionMode) => {
    if (!bootstrap || bootstrap.policies[domain] === mode) return;
    setBusyDomainId(domain);
    try {
      const updated = await updateMcpPolicies({ policies: { [domain]: mode } });
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              policies: updated.policies,
              toolOverrides: updated.toolOverrides,
            }
          : prev,
      );
      onNotify('Permissão MCP atualizada');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar permissão.');
    } finally {
      setBusyDomainId(null);
    }
  };

  const handleApprove = async (entry: McpApprovalEntry) => {
    setBusyApprovalId(entry.id);
    try {
      const res = await approveMcpRequest(entry.id);
      if (Array.isArray(res.pendingClientOps) && res.pendingClientOps.length > 0) {
        onApplyPendingOps(res.pendingClientOps);
      }
      onNotify(`Aprovado: ${res.summary}`);
      await loadBootstrap({ silent: true });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Falha ao aprovar ação.');
      await loadBootstrap({ silent: true });
    } finally {
      setBusyApprovalId(null);
    }
  };

  const handleReject = async (entry: McpApprovalEntry) => {
    setBusyApprovalId(entry.id);
    try {
      await rejectMcpRequest(entry.id);
      onNotify('Solicitação recusada');
      await loadBootstrap({ silent: true });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Falha ao recusar ação.');
    } finally {
      setBusyApprovalId(null);
    }
  };

  const handleUndo = async (logId: string) => {
    setBusyUndoLogId(logId);
    try {
      const res = await undoMcpLog(logId);
      if (Array.isArray(res.pendingClientOps) && res.pendingClientOps.length > 0) {
        onApplyPendingOps(res.pendingClientOps);
      }
      onNotify(`Desfeito: ${res.summary}`);
      await loadBootstrap({ silent: true });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível desfazer.');
    } finally {
      setBusyUndoLogId(null);
    }
  };

  const pendingApprovals = useMemo(
    () => (bootstrap?.approvals ?? []).filter((a) => a.status === 'pending'),
    [bootstrap],
  );
  const resolvedApprovals = useMemo(
    () => (bootstrap?.approvals ?? []).filter((a) => a.status !== 'pending'),
    [bootstrap],
  );
  const activeTokensCount = useMemo(
    () => (bootstrap?.tokens ?? []).filter((t) => t.active).length,
    [bootstrap],
  );

  const domainLabelById = useMemo(() => {
    const map = new Map<McpDomainId, string>();
    for (const d of bootstrap?.domains ?? []) {
      map.set(d.id, d.label);
    }
    return map;
  }, [bootstrap]);

  const showApprovalsBlock = sectionFilter === 'all' || sectionFilter === 'approvals';
  const showConnectionBlock = sectionFilter === 'all' || sectionFilter === 'connection';
  const showPermissionsBlock = sectionFilter === 'all' || sectionFilter === 'permissions';
  const showLogsBlock = sectionFilter === 'all' || sectionFilter === 'logs';

  const approvalsFirst = pendingApprovals.length > 0;

  const renderApprovalsSection = () => (
    <section aria-labelledby="mcp-approvals-heading" className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2
          id="mcp-approvals-heading"
          className="text-[16px] font-semibold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          Fila de aprovações
        </h2>
        <span className="text-[12px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
          {pendingApprovals.length}{' '}
          {pendingApprovals.length === 1 ? 'pendente' : 'pendentes'}
        </span>
      </div>

      {pendingApprovals.length === 0 ? (
        <div
          className="rounded-[18px] p-4 border meta-glass-surface"
          style={GLASS_CARD_STYLE}
        >
          <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Nenhuma ação aguardando aprovação. Quando o Muse AI ou outro cliente externo solicitar
            uma alteração sob a política &ldquo;Perguntar&rdquo;, o resumo com diff aparecerá aqui.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {pendingApprovals.map((entry) => {
            const isBusy = busyApprovalId === entry.id;
            const added = entry.preview.added ?? [];
            const modified = entry.preview.modified ?? [];
            const removed = entry.preview.removed ?? [];
            const warnings = entry.preview.warnings ?? [];

            return (
              <article
                key={entry.id}
                className="rounded-[20px] p-4 border space-y-3 meta-glass-surface"
                style={{
                  backgroundColor: 'var(--glass-surface-strong, var(--bg-card))',
                  borderColor: 'var(--glass-accent, var(--accent))',
                  boxShadow:
                    'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.22)), 0 8px 22px var(--glass-accent-soft, rgba(0,0,0,0.08))',
                }}
              >
                <div className="space-y-1">
                  <div
                    className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] tabular-nums"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                      {entry.tokenLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{domainLabelById.get(entry.domain) || entry.domain}</span>
                    <span aria-hidden="true">·</span>
                    <span>Expira às {formatShortTime(entry.expiresAt)}</span>
                  </div>
                  <h3
                    className="text-[15px] font-semibold leading-snug"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {entry.preview.summary}
                  </h3>
                  <p className="text-[11.5px] font-mono" style={{ color: 'var(--text-muted)' }}>
                    {entry.toolName}
                  </p>
                </div>

                {(added.length > 0 || modified.length > 0 || removed.length > 0) && (
                  <div
                    className="pt-2.5 border-t space-y-1.5 text-[12.5px]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {added.map((line, idx) => (
                      <p
                        key={`add-${idx}`}
                        className="leading-snug"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span className="font-semibold mr-1.5" style={{ color: 'var(--accent)' }}>
                          + Adicionar:
                        </span>
                        {line}
                      </p>
                    ))}
                    {modified.map((line, idx) => (
                      <p
                        key={`mod-${idx}`}
                        className="leading-snug"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span
                          className="font-semibold mr-1.5"
                          style={{ color: 'var(--pastel-amber-fg)' }}
                        >
                          ~ Alterar:
                        </span>
                        {line}
                      </p>
                    ))}
                    {removed.map((line, idx) => (
                      <p
                        key={`rem-${idx}`}
                        className="leading-snug"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span
                          className="font-semibold mr-1.5"
                          style={{ color: 'var(--pastel-rose-fg)' }}
                        >
                          - Remover:
                        </span>
                        {line}
                      </p>
                    ))}
                  </div>
                )}

                {warnings.length > 0 && (
                  <div
                    className="rounded-[12px] px-3 py-2 text-[12px] space-y-1"
                    style={{
                      backgroundColor: 'var(--pastel-amber-bg)',
                      color: 'var(--pastel-amber-fg)',
                    }}
                  >
                    {warnings.map((w, idx) => (
                      <p key={`warn-${idx}`} className="flex items-start gap-1.5 leading-snug">
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{w}</span>
                      </p>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleReject(entry)}
                    aria-label={`Recusar solicitação: ${entry.preview.summary}`}
                    className="min-h-[44px] px-3 rounded-full border text-[13.5px] font-semibold flex items-center justify-center gap-1.5 transition-transform active:scale-[0.97] disabled:opacity-50 whitespace-nowrap meta-glass-pill meta-press-tactile"
                    style={{
                      backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                      borderColor: 'var(--glass-rim-side, var(--border-strong))',
                      color: 'var(--text-primary)',
                      boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18))',
                    }}
                  >
                    <X size={15} aria-hidden="true" />
                    Recusar
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleApprove(entry)}
                    aria-label={`Aprovar solicitação: ${entry.preview.summary}`}
                    className="min-h-[44px] px-3 rounded-full text-[13.5px] font-semibold flex items-center justify-center gap-1.5 transition-transform active:scale-[0.97] disabled:opacity-50 whitespace-nowrap meta-iridescent-pill meta-press-tactile"
                    style={{
                      backgroundColor: 'var(--glass-accent, var(--accent))',
                      color: 'var(--glass-accent-fg, var(--accent-fg))',
                      boxShadow:
                        'inset 0 1px 0 rgba(255,255,255,0.34), 0 8px 18px var(--glass-accent-soft, transparent)',
                    }}
                  >
                    <Check size={15} aria-hidden="true" />
                    {isBusy ? 'Executando...' : 'Aprovar'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {resolvedApprovals.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowResolvedApprovals((v) => !v)}
            aria-expanded={showResolvedApprovals}
            className="min-h-[40px] px-1 text-[12.5px] font-semibold inline-flex items-center gap-1.5"
            style={{ color: 'var(--text-secondary)' }}
          >
            {showResolvedApprovals ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            Aprovações recentes ({resolvedApprovals.length})
          </button>

          {showResolvedApprovals && (
            <div
              className="mt-1 rounded-[18px] border divide-y meta-glass-surface"
              style={GLASS_CARD_STYLE}
            >
              {resolvedApprovals.slice(0, 10).map((item) => (
                <div
                  key={item.id}
                  className="px-4 py-3 space-y-0.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div
                    className="flex items-center gap-1.5 text-[11.5px] tabular-nums"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span className="font-semibold">
                      {APPROVAL_STATUS_LABELS[item.status] || item.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.tokenLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatShortDateTime(item.resolvedAt || item.createdAt)}</span>
                  </div>
                  <p className="text-[13px] leading-snug" style={{ color: 'var(--text-primary)' }}>
                    {item.preview.summary}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );

  const renderConnectionSection = () => {
    const endpointUrl = bootstrap?.endpointUrl || `${window.location.origin}/mcp`;
    const museSnippet = buildMuseAiConfigSnippet(endpointUrl, createdSecret?.token);

    return (
      <section aria-labelledby="mcp-connection-heading" className="space-y-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2
            id="mcp-connection-heading"
            className="text-[16px] font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            Conexão & Tokens
          </h2>
          <span className="text-[12px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {activeTokensCount} {activeTokensCount === 1 ? 'token ativo' : 'tokens ativos'}
          </span>
        </div>

        {/* Endpoint + Muse AI snippet */}
        <div
          className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
          style={GLASS_CARD_STYLE}
        >
          <div className="space-y-1">
            <p className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              URL do Servidor MCP (Streamable HTTP)
            </p>
            <div className="flex items-center gap-2">
              <code
                className="flex-1 min-w-0 truncate font-mono text-[12.5px] px-3 py-2.5 rounded-[12px] border"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {endpointUrl}
              </code>
              <button
                type="button"
                onClick={() => void handleCopy('endpoint', endpointUrl, 'URL MCP copiada')}
                aria-label="Copiar URL do servidor MCP"
                className="min-h-[44px] px-3.5 rounded-[12px] border text-[13px] font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                {copiedKey === 'endpoint' ? <Check size={15} /> : <Copy size={15} />}
                {copiedKey === 'endpoint' ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>

          <div
            className="pt-2.5 border-t flex items-center justify-between gap-2 flex-wrap"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => setShowMuseSnippet((v) => !v)}
              aria-expanded={showMuseSnippet}
              className="min-h-[40px] text-[13px] font-semibold inline-flex items-center gap-1.5"
              style={{ color: 'var(--accent)' }}
            >
              <Terminal size={15} aria-hidden="true" />
              {showMuseSnippet ? 'Ocultar configuração Muse AI' : 'Configuração para Muse AI'}
            </button>

            <button
              type="button"
              onClick={() =>
                void handleCopy('muse-json', museSnippet, 'Configuração Muse AI copiada')
              }
              className="min-h-[40px] px-3 rounded-[10px] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--accent)',
              }}
            >
              {copiedKey === 'muse-json' ? <Check size={14} /> : <Copy size={14} />}
              Copiar JSON
            </button>
          </div>

          {showMuseSnippet && (
            <pre
              className="rounded-[12px] p-3 text-[11.5px] font-mono overflow-x-auto leading-relaxed border"
              style={{
                backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                color: 'var(--text-primary)',
              }}
            >
              {museSnippet}
            </pre>
          )}
        </div>

        {/* One-time secret reveal panel */}
        {createdSecret && (
          <div
            role="region"
            aria-label="Token recém-gerado"
            className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
            style={{
              backgroundColor: 'var(--bg-hero)',
              borderColor: 'var(--accent)',
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Token gerado para {createdSecret.label}
                </p>
                <p className="text-[12.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                  Copie agora. Por segurança, o segredo aparece uma única vez e é salvo no servidor
                  apenas como hash SHA-256.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreatedSecret(null)}
                aria-label="Ocultar token gerado"
                className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center shrink-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X size={16} />
              </button>
            </div>

            <code
              data-testid="mcp-created-token"
              className="block font-mono text-[12px] p-3 rounded-[12px] break-all select-all border"
              style={{
                backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                borderColor: 'var(--glass-rim-side, var(--border-strong))',
                color: 'var(--text-primary)',
              }}
            >
              {createdSecret.token}
            </code>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopy('secret', createdSecret.token, 'Bearer Token copiado')
                }
                className="min-h-[44px] px-3 rounded-[12px] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                {copiedKey === 'secret' ? <Check size={15} /> : <Copy size={15} />}
                Copiar token
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    'secret-header',
                    `Bearer ${createdSecret.token}`,
                    'Header Authorization copiado',
                  )
                }
                className="min-h-[44px] px-3 rounded-[12px] border text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                Copiar Bearer
              </button>
            </div>
          </div>
        )}

        {/* Create token form */}
        <form
          onSubmit={(e) => void handleCreateToken(e)}
          className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
          style={GLASS_CARD_STYLE}
        >
          <p className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Gerar novo token de cliente
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="mcp-token-label"
              className="block text-[12.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              Nome do cliente
            </label>
            <input
              id="mcp-token-label"
              type="text"
              value={tokenLabel}
              onChange={(e) => {
                setTokenLabel(e.target.value);
                if (tokenFormError) setTokenFormError(null);
              }}
              maxLength={60}
              placeholder="Ex.: Muse AI, Claude Desktop"
              className="w-full min-h-[44px] px-3.5 rounded-[12px] border text-[14px] outline-none"
              style={{
                backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                borderColor: tokenFormError
                  ? 'var(--pastel-rose-fg)'
                  : 'var(--glass-rim-side, var(--border-strong))',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1.5">
              <label
                htmlFor="mcp-token-scopes"
                className="block text-[12.5px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Escopos do token
              </label>
              <select
                id="mcp-token-scopes"
                value={scopePresetId}
                onChange={(e) =>
                  setScopePresetId(e.target.value as 'full' | 'routine_only' | 'readonly')
                }
                className="w-full min-h-[44px] px-3 rounded-[12px] border text-[13px] outline-none"
                style={{
                  backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                  borderColor: 'var(--glass-rim-side, var(--border-strong))',
                  color: 'var(--text-primary)',
                }}
              >
                {MCP_SCOPE_PRESETS.map((preset) => (
                  <option
                    key={preset.id}
                    value={preset.id}
                    style={{
                      backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="mcp-token-expiry"
                className="block text-[12.5px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Expiração
              </label>
              <select
                id="mcp-token-expiry"
                value={expiresDays}
                onChange={(e) => setExpiresDays(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-[12px] border text-[13px] outline-none"
                style={{
                  backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                  borderColor: 'var(--glass-rim-side, var(--border-strong))',
                  color: 'var(--text-primary)',
                }}
              >
                <option
                  value="none"
                  style={{
                    backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                    color: 'var(--text-primary)',
                  }}
                >
                  Sem expiração
                </option>
                <option
                  value="30"
                  style={{
                    backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                    color: 'var(--text-primary)',
                  }}
                >
                  30 dias
                </option>
                <option
                  value="90"
                  style={{
                    backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                    color: 'var(--text-primary)',
                  }}
                >
                  90 dias
                </option>
                <option
                  value="365"
                  style={{
                    backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                    color: 'var(--text-primary)',
                  }}
                >
                  1 ano
                </option>
              </select>
            </div>
          </div>

          {tokenFormError && (
            <p className="text-[12.5px]" role="alert" style={{ color: 'var(--pastel-rose-fg)' }}>
              {tokenFormError}
            </p>
          )}

          <button
            type="submit"
            disabled={creatingToken}
            className="w-full min-h-[44px] px-4 rounded-full text-[14px] font-semibold inline-flex items-center justify-center gap-2 transition-transform active:scale-[0.97] disabled:opacity-50 meta-iridescent-pill meta-press-tactile"
            style={{
              backgroundColor: 'var(--glass-accent, var(--accent))',
              color: 'var(--glass-accent-fg, var(--accent-fg))',
              boxShadow:
                'inset 0 1px 0 rgba(255,255,255,0.34), 0 8px 18px var(--glass-accent-soft, transparent)',
            }}
          >
            <KeyRound size={16} aria-hidden="true" />
            {creatingToken ? 'Gerando...' : 'Gerar token Bearer'}
          </button>
        </form>

        {/* Active & revoked token list */}
        <div
          className="rounded-[18px] border divide-y meta-glass-surface"
          style={GLASS_CARD_STYLE}
        >
          {(bootstrap?.tokens ?? []).length === 0 ? (
            <p className="p-4 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Nenhum token emitido ainda. Gere um token acima para conectar o Muse AI.
            </p>
          ) : (
            (bootstrap?.tokens ?? []).map((tok) => (
              <div
                key={tok.id}
                className="px-4 py-3.5 flex items-center justify-between gap-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="min-w-0 space-y-0.5">
                  <p
                    className="text-[14px] font-semibold truncate"
                    style={{
                      color: tok.active ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {tok.label}
                  </p>
                  <div
                    className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] tabular-nums"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span className="font-mono">{tok.prefix}…</span>
                    <span aria-hidden="true">·</span>
                    <span>{tok.active ? 'Ativo' : 'Revogado'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tok.scopes.length} escopos</span>
                    {tok.lastUsedAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Usado {formatShortDateTime(tok.lastUsedAt)}</span>
                      </>
                    )}
                  </div>
                </div>

                {tok.active && (
                  <button
                    type="button"
                    disabled={busyTokenId === tok.id}
                    onClick={() => void handleRevokeToken(tok.id, tok.label)}
                    aria-label={`Revogar token ${tok.label}`}
                    className="min-h-[40px] px-3 rounded-[12px] border text-[12.5px] font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--bg-card-soft)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--pastel-rose-fg)',
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Revogar
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    );
  };

  const renderPermissionsSection = () => (
    <section aria-labelledby="mcp-permissions-heading" className="space-y-3">
      <div className="space-y-0.5">
        <h2
          id="mcp-permissions-heading"
          className="text-[16px] font-semibold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          Permissões por domínio
        </h2>
        <p className="text-[12.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
          Controle o que clientes MCP podem executar direto, o que exige sua aprovação e o que fica
          bloqueado.
        </p>
      </div>

      <div
        className="rounded-[18px] border divide-y meta-glass-surface"
        style={GLASS_CARD_STYLE}
      >
        {(bootstrap?.domains ?? []).map((domain) => {
          const currentMode = bootstrap?.policies[domain.id] ?? domain.defaultPolicy;
          const isUpdating = busyDomainId === domain.id;

          return (
            <div
              key={domain.id}
              className="p-4 space-y-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {domain.label}
                  </p>
                  <span
                    className="meta-glass-pill inline-flex items-center min-h-[24px] px-2.5 rounded-full text-[11px] font-semibold shrink-0 border"
                    style={{
                      backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                      borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                      color:
                        domain.risk === 'high'
                          ? 'var(--pastel-rose-fg)'
                          : 'var(--text-secondary)',
                      boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18))',
                    }}
                  >
                    {RISK_LABELS[domain.risk]}
                  </span>
                </div>
                <p className="text-[12.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                  {domain.description}
                </p>
              </div>

              {/* iOS 26 Clear Glass Toggle / Segmented Permission Pills (460ms) */}
              <div
                role="group"
                aria-label={`Política para ${domain.label}`}
                className="grid grid-cols-3 gap-1 p-[3px] rounded-full border"
                style={{
                  backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
                  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                  boxShadow:
                    'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18)), inset 0 0 0 1px var(--glass-inner-glow, transparent)',
                }}
              >
                {MODE_OPTIONS.map((opt) => {
                  const active = currentMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isUpdating}
                      aria-pressed={active}
                      aria-label={`Definir ${domain.label} como ${opt.label}`}
                      onClick={() => void handleChangePolicy(domain.id, opt.id)}
                      className="relative min-h-[36px] px-2 rounded-full text-[12.5px] font-semibold transition-colors whitespace-nowrap meta-press-tactile"
                      style={{
                        color: active
                          ? opt.id === 'deny'
                            ? 'var(--pastel-rose-fg)'
                            : 'var(--glass-accent, var(--accent))'
                          : 'var(--text-secondary)',
                      }}
                    >
                      {active && (
                        <motion.span
                          layoutId={`mcp-policy-pill-${domain.id}`}
                          transition={
                            prefersReducedMotion ? { duration: 0.1 } : CLEAR_GLASS_TOGGLE_SPRING
                          }
                          className="absolute inset-0 rounded-full"
                          style={{
                            backgroundColor: 'var(--glass-surface-strong, var(--bg-card))',
                            boxShadow:
                              'inset 0 1px 1px var(--glass-specular, rgba(255,255,255,0.3)), 0 2px 6px rgba(0,0,0,0.14)',
                          }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {domain.risk === 'high' && currentMode === 'allow' && (
                <p
                  className="text-[11.5px] leading-snug"
                  style={{ color: 'var(--pastel-amber-fg)' }}
                >
                  Atenção: clientes com token autorizado executarão este domínio sem confirmação
                  manual.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );

  const renderLogsSection = () => {
    const logs = bootstrap?.logs ?? [];
    return (
      <section aria-labelledby="mcp-logs-heading" className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2
            id="mcp-logs-heading"
            className="text-[16px] font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            Histórico de chamadas
          </h2>
          <span className="text-[12px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            {logs.length} {logs.length === 1 ? 'registro' : 'registros'}
          </span>
        </div>

        <div
          className="rounded-[18px] border divide-y meta-glass-surface"
          style={GLASS_CARD_STYLE}
        >
          {logs.length === 0 ? (
            <p className="p-4 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Nenhuma chamada MCP registrada ainda.
            </p>
          ) : (
            logs.slice(0, 25).map((log) => {
              const isUndoing = busyUndoLogId === log.id;
              return (
                <div
                  key={log.id}
                  className="px-4 py-3.5 flex items-start justify-between gap-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div
                      className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] tabular-nums"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <span
                        className="font-semibold"
                        style={{
                          color:
                            log.status === 'failed' || log.status === 'denied'
                              ? 'var(--pastel-rose-fg)'
                              : log.status === 'undone'
                                ? 'var(--text-muted)'
                                : 'var(--accent)',
                        }}
                      >
                        {AUDIT_STATUS_LABELS[log.status] || log.status}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{log.tokenLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatShortDateTime(log.createdAt)}</span>
                    </div>
                    <p
                      className="text-[13.5px] leading-snug break-words"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {log.summary}
                    </p>
                    <p className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                      {log.toolName}
                    </p>
                  </div>

                  {log.reversible && (
                    <button
                      type="button"
                      disabled={isUndoing}
                      onClick={() => void handleUndo(log.id)}
                      aria-label={`Desfazer ação: ${log.summary}`}
                      className="min-h-[40px] px-3 rounded-[12px] border text-[12.5px] font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      {isUndoing ? 'Revertendo...' : 'Desfazer'}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="pb-28 space-y-5">
      {/* Compact Top Bar */}
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Voltar"
            className="min-w-[44px] min-h-[44px] -ml-2 rounded-full flex items-center justify-center shrink-0 transition-opacity active:opacity-70"
            style={{ color: 'var(--text-primary)' }}
          >
            <ArrowLeft size={20} strokeWidth={1.9} />
          </button>
          <div className="min-w-0">
            <h1
              className="font-serif-editorial text-[24px] font-medium leading-tight tracking-tight truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              Servidor MCP
            </h1>
          </div>
        </div>

        <button
          type="button"
          disabled={refreshing || loading}
          onClick={() => void loadBootstrap({ syncFirst: true, silent: true })}
          aria-label="Atualizar servidor MCP"
          className="min-w-[44px] min-h-[44px] px-3.5 rounded-full border text-[12.5px] font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-50 transition-transform active:scale-[0.97] meta-glass-pill meta-press-tactile"
          style={{
            backgroundColor: 'var(--glass-surface, var(--bg-card))',
            borderColor: 'var(--glass-rim-side, var(--border-subtle))',
            color: 'var(--text-primary)',
            boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
          }}
        >
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
          Atualizar
        </button>
      </header>

      {/* Quiet unboxed summary metadata */}
      {bootstrap && (
        <div
          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] tabular-nums"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="inline-flex items-center gap-1">
            <Shield size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            Streamable HTTP
          </span>
          <span aria-hidden="true">·</span>
          <span>{bootstrap.toolsCount} ferramentas</span>
          <span aria-hidden="true">·</span>
          <span>
            {bootstrap.workspaceMeta.missionsCount}{' '}
            {bootstrap.workspaceMeta.missionsCount === 1
              ? 'missão sincronizada'
              : 'missões sincronizadas'}
          </span>
          {bootstrap.workspaceMeta.syncedAt && (
            <>
              <span aria-hidden="true">·</span>
              <span>Sincronizado {formatShortTime(bootstrap.workspaceMeta.syncedAt)}</span>
            </>
          )}
        </div>
      )}

      {/* Interactive section filter bar — Elastic Sliding Underline Glide (480ms) */}
      <div
        role="tablist"
        aria-label="Seções do Servidor MCP"
        className="grid grid-cols-5 gap-1 px-1.5 pt-1 pb-0 rounded-[16px] border meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
          boxShadow:
            'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.18)), var(--glass-shadow, 0 2px 8px rgba(0,0,0,0.04))',
        }}
      >
        {(
          [
            { id: 'all', label: 'Tudo' },
            {
              id: 'approvals',
              label: pendingApprovals.length > 0 ? `Fila (${pendingApprovals.length})` : 'Fila',
            },
            { id: 'connection', label: 'Tokens' },
            { id: 'permissions', label: 'Regras' },
            { id: 'logs', label: 'Logs' },
          ] as const
        ).map((tab) => {
          const active = sectionFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSectionFilter(tab.id)}
              className="relative min-h-[42px] px-1 text-[12px] font-semibold transition-colors whitespace-nowrap truncate tabular-nums meta-press-tactile"
              style={{
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <span className="relative z-10">{tab.label}</span>
              {active && (
                <motion.span
                  layoutId="mcp-subtab-underline"
                  transition={prefersReducedMotion ? { duration: 0.1 } : ELASTIC_UNDERLINE_SPRING}
                  className="absolute left-2 right-2 bottom-0 h-[2.5px] rounded-full"
                  style={{
                    backgroundColor: 'var(--glass-accent, var(--accent))',
                    boxShadow: '0 0 8px var(--glass-accent-soft, transparent)',
                  }}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Loading / Error / Content */}
      {loading && !bootstrap ? (
        <div
          className="rounded-[18px] p-6 border text-center text-[13.5px] meta-glass-surface"
          style={{
            ...GLASS_CARD_STYLE,
            color: 'var(--text-secondary)',
          }}
        >
          Carregando configurações do Servidor MCP...
        </div>
      ) : error && !bootstrap ? (
        <div
          role="alert"
          className="rounded-[18px] p-4 border space-y-3"
          style={{
            backgroundColor: 'var(--pastel-rose-bg)',
            borderColor: 'var(--pastel-rose-fg)',
            color: 'var(--pastel-rose-fg)',
          }}
        >
          <p className="text-[13.5px] font-semibold leading-snug">{error}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadBootstrap({ syncFirst: true })}
              className="min-h-[44px] px-4 rounded-[12px] text-[13px] font-semibold"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-primary)',
              }}
            >
              Tentar novamente
            </button>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="min-h-[44px] px-4 rounded-[12px] text-[13px] font-semibold"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                Abrir configurações
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {error && (
            <p className="text-[12.5px]" role="alert" style={{ color: 'var(--pastel-rose-fg)' }}>
              {error}
            </p>
          )}
          {approvalsFirst ? (
            <>
              {showApprovalsBlock && renderApprovalsSection()}
              {showConnectionBlock && renderConnectionSection()}
              {showPermissionsBlock && renderPermissionsSection()}
              {showLogsBlock && renderLogsSection()}
            </>
          ) : (
            <>
              {showConnectionBlock && renderConnectionSection()}
              {showApprovalsBlock && renderApprovalsSection()}
              {showPermissionsBlock && renderPermissionsSection()}
              {showLogsBlock && renderLogsSection()}
            </>
          )}
        </div>
      )}
    </div>
  );
};
