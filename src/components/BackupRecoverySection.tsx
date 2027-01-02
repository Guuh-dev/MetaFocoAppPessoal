import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AppState, OrionMemory } from '../types/meta';
import {
  ALL_BACKUP_DOMAIN_IDS,
  BACKUP_DOMAINS,
  type BackupDomainId,
  type BackupRestorePreview,
  MIN_PASSPHRASE_LENGTH,
  type ParsedBackupInput,
  generateBackupRecoveryKey,
} from '../services/backup/encryptedBackupCrypto';
import {
  type BackupScheduleSettings,
  type RestoreJournalEntry,
  type StoredBackupRecord,
  defaultBackupCenterService,
} from '../services/backup/backupCenterService';
import {
  deleteBackupMetadataRecord,
  fetchBackupMetadataList,
  getServerConnectionConfig,
  markBackupMetadataVerified,
  syncBackupMetadataRecord,
} from '../services/apiClient';

function canSyncBackupMetadataToServer(): boolean {
  if (typeof window === 'undefined') return false;
  const conn = getServerConnectionConfig();
  if (conn.apiKey && conn.apiKey.trim().length > 0) return true;
  return window.location.protocol === 'https:';
}

function downloadEncryptedBackupFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

interface BackupRecoverySectionProps {
  accountId: string;
  state: AppState;
  orionMemories?: OrionMemory[];
  onApplyRestoredState: (result: {
    nextState: AppState;
    nextMemories?: OrionMemory[];
  }) => Promise<void> | void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTimePt(iso: string | null | undefined): string {
  if (!iso) return 'Nenhum ainda';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Nenhum ainda';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatKindLabel(kind: StoredBackupRecord['kind']): string {
  if (kind === 'auto') return 'Auto';
  if (kind === 'pre_restore') return 'Preventivo';
  return 'Manual';
}

export const BackupRecoverySection: React.FC<BackupRecoverySectionProps> = ({
  accountId,
  state,
  orionMemories,
  onApplyRestoredState,
}) => {
  const normalizedAccountId = accountId.trim() || 'local';
  const [backups, setBackups] = useState<StoredBackupRecord[]>([]);
  const [settings, setSettings] = useState<BackupScheduleSettings | null>(null);
  const [journal, setJournal] = useState<RestoreJournalEntry | null>(null);
  const [r2Configured, setR2Configured] = useState<boolean>(false);
  const [registryStorage, setRegistryStorage] = useState<'postgres' | 'memory' | 'local_only'>('local_only');
  const [loading, setLoading] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  // Create encrypted backup state
  const [backupLabel, setBackupLabel] = useState<string>('');
  const [passphrase, setPassphrase] = useState<string>('');
  const [recoveryKey, setRecoveryKey] = useState<string>('');
  const [recoveryKeyCopied, setRecoveryKeyCopied] = useState<boolean>(false);

  // Preview & Restore state (for either stored backup or imported external file)
  const [restoreSource, setRestoreSource] = useState<
    { type: 'stored'; record: StoredBackupRecord } | { type: 'file'; filename: string; rawText: string } | null
  >(null);
  const [unlockSecret, setUnlockSecret] = useState<string>('');
  const [previewData, setPreviewData] = useState<{
    parsed: ParsedBackupInput;
    preview: BackupRestorePreview;
  } | null>(null);
  const [restoreMode, setRestoreMode] = useState<'full' | 'selective'>('full');
  const [selectedDomains, setSelectedDomains] = useState<BackupDomainId[]>([...ALL_BACKUP_DOMAIN_IDS]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadVault = useCallback(async () => {
    setLoading(true);
    try {
      const [list, cfg, jrn, metaRes] = await Promise.all([
        defaultBackupCenterService.listBackups(normalizedAccountId),
        defaultBackupCenterService.getSettings(normalizedAccountId),
        defaultBackupCenterService.getRestoreJournal(normalizedAccountId),
        canSyncBackupMetadataToServer()
          ? fetchBackupMetadataList(normalizedAccountId).catch(() => ({ ok: false as const }))
          : Promise.resolve({ ok: false as const }),
      ]);
      setBackups(list);
      setSettings(cfg);
      setJournal(jrn);
      if (metaRes.ok) {
        setR2Configured(Boolean(metaRes.r2Configured));
        setRegistryStorage(metaRes.storage === 'postgres' ? 'postgres' : 'memory');
      } else {
        setR2Configured(false);
        setRegistryStorage('local_only');
      }
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Erro ao abrir cofre local de backups.',
      });
    } finally {
      setLoading(false);
    }
  }, [normalizedAccountId]);

  useEffect(() => {
    void loadVault();
  }, [loadVault]);

  const latestBackup = backups[0] ?? null;

  const handleGenerateRecoveryKey = () => {
    const key = generateBackupRecoveryKey();
    setRecoveryKey(key);
    setRecoveryKeyCopied(false);
    setFeedback({
      ok: true,
      message: 'Chave de Recuperação (256-bit) gerada. Guarde em um cofre de senhas externo antes de criar o backup.',
    });
  };

  const handleCopyRecoveryKey = async () => {
    if (!recoveryKey) return;
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setRecoveryKeyCopied(true);
    } catch {
      setFeedback({
        ok: false,
        message: 'Não foi possível copiar automaticamente. Selecione e copie a chave manualmente.',
      });
    }
  };

  const handleCreateBackup = async () => {
    if (busyAction) return;
    const cleanPass = passphrase.trim();
    const cleanRec = recoveryKey.trim();
    if (!cleanPass && !cleanRec) {
      setFeedback({
        ok: false,
        message: `Informe uma senha (mín. ${MIN_PASSPHRASE_LENGTH} caracteres) ou gere uma Chave de Recuperação.`,
      });
      return;
    }
    if (cleanPass && cleanPass.length < MIN_PASSPHRASE_LENGTH) {
      setFeedback({
        ok: false,
        message: `A senha precisa ter pelo menos ${MIN_PASSPHRASE_LENGTH} caracteres.`,
      });
      return;
    }

    setBusyAction('create');
    setFeedback(null);
    try {
      const created = await defaultBackupCenterService.createEncryptedBackup({
        accountId: normalizedAccountId,
        appState: state,
        orionMemories: orionMemories ?? state.orionMemories ?? [],
        passphrase: cleanPass || undefined,
        recoveryKey: cleanRec || undefined,
        label: backupLabel.trim() || undefined,
        kind: 'manual',
      });

      // Best-effort metadata registration in Neon/server (never sends plaintext or secrets)
      if (canSyncBackupMetadataToServer()) {
        void syncBackupMetadataRecord({
          id: created.id,
          accountId: created.accountId,
          label: created.label,
          kind: created.kind,
          schemaVersion: created.schemaVersion,
          byteSize: created.byteSize,
          outerSha256: created.outerSha256,
          domains: created.domains,
          hasRecoveryKeySlot: created.hasRecoveryKeySlot,
          integrityStatus: created.integrityStatus,
          storageTarget: created.storageTarget,
          createdAtIso: created.createdAtIso,
          verifiedAtIso: created.verifiedAtIso,
        });
      }

      setBackupLabel('');
      setPassphrase('');
      setFeedback({
        ok: true,
        message: `Backup criptografado (AES-256-GCM) salvo · ${formatBytes(created.byteSize)}${created.hasRecoveryKeySlot ? ' · Chave de Recuperação ativa' : ''}.`,
      });
      await loadVault();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao criar backup criptografado.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAutoBackup = async () => {
    if (!settings || busyAction) return;
    setBusyAction('settings');
    try {
      const next = await defaultBackupCenterService.updateSettings(normalizedAccountId, {
        autoBackupEnabled: !settings.autoBackupEnabled,
      });
      setSettings(next);
      setFeedback({
        ok: true,
        message: next.autoBackupEnabled
          ? `Backup automático ativado (a cada ${next.intervalHours === 168 ? '7 dias' : `${next.intervalHours}h`}).`
          : 'Backup automático desativado.',
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Erro ao atualizar agendamento.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateSchedule = async (patch: {
    intervalHours?: 6 | 12 | 24 | 168;
    retentionCount?: number;
  }) => {
    if (busyAction) return;
    setBusyAction('settings');
    try {
      const next = await defaultBackupCenterService.updateSettings(normalizedAccountId, patch);
      setSettings(next);
      await loadVault();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Erro ao salvar retenção.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyRecord = async (record: StoredBackupRecord) => {
    if (busyAction) return;
    setBusyAction(`verify:${record.id}`);
    setFeedback(null);
    try {
      const res = await defaultBackupCenterService.verifyStoredBackup({
        accountId: normalizedAccountId,
        backupId: record.id,
        secret: unlockSecret.trim() || undefined,
      });
      if (canSyncBackupMetadataToServer()) {
        void markBackupMetadataVerified(record.id, {
          accountId: normalizedAccountId,
          integrityStatus: res.integrityStatus,
        });
      }
      setFeedback({ ok: res.ok, message: res.message });
      await loadVault();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao verificar integridade.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportRecord = (record: StoredBackupRecord) => {
    const filename = `meta-backup-${record.createdAtIso.slice(0, 10)}-${record.id.slice(-6)}.metabackup`;
    const content = JSON.stringify(record.envelope, null, 2);
    downloadEncryptedBackupFile(filename, content);
    setFeedback({
      ok: true,
      message: `Arquivo criptografado ${filename} exportado (AES-256-GCM, sem tokens ou segredos).`,
    });
  };

  const handleDeleteRecord = async (record: StoredBackupRecord) => {
    if (busyAction) return;
    setBusyAction(`delete:${record.id}`);
    try {
      await defaultBackupCenterService.deleteBackup(normalizedAccountId, record.id);
      if (canSyncBackupMetadataToServer()) {
        void deleteBackupMetadataRecord(record.id, normalizedAccountId);
      }
      if (restoreSource?.type === 'stored' && restoreSource.record.id === record.id) {
        setRestoreSource(null);
        setPreviewData(null);
      }
      setFeedback({ ok: true, message: `Backup "${record.label}" removido do cofre local.` });
      await loadVault();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Erro ao excluir backup.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectExternalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRestoreSource({ type: 'file', filename: file.name, rawText: reader.result });
        setPreviewData(null);
        setFeedback({
          ok: true,
          message: `Arquivo "${file.name}" carregado. Informe a senha ou Chave de Recuperação (se criptografado) e clique em Pré-visualizar.`,
        });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleBuildPreview = async () => {
    if (!restoreSource || busyAction) return;
    setBusyAction('preview');
    setFeedback(null);
    try {
      const result =
        restoreSource.type === 'stored'
          ? await defaultBackupCenterService.previewStoredBackup({
              accountId: normalizedAccountId,
              backupId: restoreSource.record.id,
              secret: unlockSecret.trim(),
              currentState: state,
              currentMemories: orionMemories ?? state.orionMemories ?? [],
            })
          : await defaultBackupCenterService.previewBackupText({
              rawText: restoreSource.rawText,
              secret: unlockSecret.trim() || undefined,
              currentState: state,
              currentAccountId: normalizedAccountId,
              currentMemories: orionMemories ?? state.orionMemories ?? [],
            });
      setPreviewData(result);
      setRestoreMode('full');
      setSelectedDomains([...result.preview.availableDomains]);
      setFeedback({
        ok: true,
        message: result.preview.migratedFromLegacy
          ? `Backup legado v${result.preview.schemaVersion} verificado e migrado para pré-visualização.`
          : 'Backup descriptografado e validado com sucesso. Revise os domínios antes de restaurar.',
      });
    } catch (err) {
      setPreviewData(null);
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao abrir backup para pré-visualização.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const toggleDomain = (domainId: BackupDomainId) => {
    setRestoreMode('selective');
    setSelectedDomains((prev) =>
      prev.includes(domainId) ? prev.filter((id) => id !== domainId) : [...prev, domainId],
    );
  };

  const handleConfirmRestore = async () => {
    if (!previewData || busyAction) return;
    const domainsToApply =
      restoreMode === 'full' ? previewData.preview.availableDomains : selectedDomains;
    if (domainsToApply.length === 0) {
      setFeedback({ ok: false, message: 'Selecione pelo menos um domínio para restaurar.' });
      return;
    }

    // Use unlockSecret, passphrase, recoveryKey, or generate an emergency recovery key for the preventive snapshot
    const preventiveSecret =
      unlockSecret.trim() ||
      passphrase.trim() ||
      recoveryKey.trim() ||
      generateBackupRecoveryKey();

    setBusyAction('restore');
    setFeedback(null);
    try {
      const res = await defaultBackupCenterService.executeSafeRestore({
        accountId: normalizedAccountId,
        parsed: previewData.parsed,
        selectedDomains: domainsToApply,
        currentState: state,
        currentMemories: orionMemories ?? state.orionMemories ?? [],
        preventiveSecret,
        recoveryKey: recoveryKey.trim() || undefined,
        applyRestoredState: async ({ nextState, nextMemories }) => {
          await onApplyRestoredState({ nextState, nextMemories });
        },
      });
      setPreviewData(null);
      setRestoreSource(null);
      setUnlockSecret('');
      setFeedback({
        ok: true,
        message: `Restauração concluída (${res.restoredDomains.length} domínios). Backup preventivo salvo (${res.preventiveBackupId.slice(0, 12)}) com rollback disponível.`,
      });
      await loadVault();
    } catch (err) {
      setFeedback({
        ok: false,
        message:
          err instanceof Error
            ? `Restauração revertida: ${err.message}`
            : 'Falha na restauração. Estado anterior preservado.',
      });
      await loadVault();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollback = async () => {
    if (busyAction) return;
    setBusyAction('rollback');
    setFeedback(null);
    try {
      const res = await defaultBackupCenterService.rollbackFromRestoreJournal(
        normalizedAccountId,
        async (restoredState) => {
          await onApplyRestoredState({
            nextState: restoredState,
            nextMemories: restoredState.orionMemories,
          });
        },
      );
      if (res.rolledBack) {
        setFeedback({
          ok: true,
          message: 'Estado anterior restaurado com sucesso a partir do backup preventivo.',
        });
      } else {
        setFeedback({ ok: false, message: 'Nenhum ponto de reversão disponível.' });
      }
      await loadVault();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Erro ao reverter restauração.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const integrityStateLabel = !latestBackup
    ? 'Sem backup'
    : latestBackup.integrityStatus === 'verified'
      ? 'Verificado'
      : latestBackup.integrityStatus === 'corrupted'
        ? 'Corrompido'
        : 'Não verificado';

  return (
    <div className="space-y-3" data-testid="backup-recovery-center">
      <p
        className="pt-1 text-[11px] font-semibold uppercase tracking-[0.1em]"
        style={{ color: 'var(--text-muted)' }}
      >
        Backup &amp; Recuperação (AES-256-GCM)
      </p>

      <div
        className="rounded-[18px] p-4 border space-y-4 meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold leading-tight">
                Central de Backup &amp; Recuperação
              </p>
              <p className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                Criptografia AES-256-GCM local · sem tokens OAuth ou cookies
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadVault()}
            disabled={loading}
            aria-label="Atualizar cofre de backups"
            className="w-8 h-8 rounded-full border flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>

        {/* Real status metrics (no simulated values) */}
        <div className="grid grid-cols-2 gap-2">
          <div
            className="rounded-[12px] p-2.5 border"
            style={{
              backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              Último backup
            </span>
            <span className="block text-[12px] font-semibold tabular-nums mt-0.5">
              {formatDateTimePt(latestBackup?.createdAtIso ?? settings?.lastBackupAtIso)}
            </span>
          </div>

          <div
            className="rounded-[12px] p-2.5 border"
            style={{
              backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              Tamanho · Integridade
            </span>
            <span
              className="block text-[12px] font-semibold tabular-nums mt-0.5"
              style={{
                color:
                  latestBackup?.integrityStatus === 'corrupted'
                    ? 'var(--pastel-rose-fg)'
                    : latestBackup?.integrityStatus === 'verified'
                      ? 'var(--accent)'
                      : 'var(--text-primary)',
              }}
            >
              {latestBackup ? `${formatBytes(latestBackup.byteSize)} · ${integrityStateLabel}` : 'Nenhum salvo'}
            </span>
          </div>

          <div
            className="rounded-[12px] p-2.5 border"
            style={{
              backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              Próxima execução auto
            </span>
            <span className="block text-[12px] font-semibold tabular-nums mt-0.5">
              {settings?.autoBackupEnabled && settings.nextScheduledAtIso
                ? formatDateTimePt(settings.nextScheduledAtIso)
                : 'Desativado'}
            </span>
          </div>

          <div
            className="rounded-[12px] p-2.5 border"
            style={{
              backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <span className="block text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              Destino remoto (R2)
            </span>
            <span className="block text-[12px] font-semibold mt-0.5">
              {r2Configured
                ? 'R2 configurado'
                : registryStorage === 'postgres'
                  ? 'Local + índice Neon'
                  : 'Local (R2 inativo)'}
            </span>
          </div>
        </div>

        {/* Crash / Rollback banner when journal has preventive snapshot */}
        {journal && (journal.status === 'in_progress' || journal.status === 'completed') && (
          <div
            className="rounded-[14px] p-3 border space-y-2"
            style={{
              backgroundColor:
                journal.status === 'in_progress'
                  ? 'var(--pastel-rose-bg)'
                  : 'var(--bg-hero)',
              borderColor:
                journal.status === 'in_progress'
                  ? 'var(--pastel-rose-fg)'
                  : 'var(--border-subtle)',
            }}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                size={15}
                className="shrink-0 mt-0.5"
                style={{
                  color:
                    journal.status === 'in_progress'
                      ? 'var(--pastel-rose-fg)'
                      : 'var(--accent)',
                }}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-semibold">
                  {journal.status === 'in_progress'
                    ? 'Restauração anterior interrompida detectada'
                    : 'Backup preventivo disponível para reversão'}
                </p>
                <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  Snapshot preventivo {journal.preventiveBackupId.slice(0, 12)} salvo em{' '}
                  {formatDateTimePt(journal.startedAtIso)}.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleRollback()}
              className="w-full min-h-[34px] rounded-full text-[12px] font-semibold flex items-center justify-center gap-1.5"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-primary)',
              }}
            >
              <RotateCcw size={13} />
              {busyAction === 'rollback' ? 'Revertendo...' : 'Reverter para backup preventivo'}
            </button>
          </div>
        )}

        {/* Create Encrypted Backup Form */}
        <div
          className="pt-3 border-t space-y-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <p className="text-[12.5px] font-semibold flex items-center gap-1.5">
            <Lock size={13} style={{ color: 'var(--accent)' }} />
            Criar backup criptografado agora
          </p>

          <input
            type="text"
            value={backupLabel}
            onChange={(e) => setBackupLabel(e.target.value)}
            placeholder="Rótulo opcional (ex.: Antes da revisão semanal)"
            className="w-full min-h-[38px] rounded-[12px] px-3 text-[12.5px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
            style={{
              backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />

          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder={`Senha do backup (mín. ${MIN_PASSPHRASE_LENGTH} caracteres)`}
            autoComplete="new-password"
            data-testid="backup-passphrase-input"
            className="w-full min-h-[38px] rounded-[12px] px-3 text-[12.5px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
            style={{
              backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />

          {/* Recovery Key Generator */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Chave de Recuperação (independe do aparelho)
              </span>
              <button
                type="button"
                onClick={handleGenerateRecoveryKey}
                className="text-[11px] font-semibold inline-flex items-center gap-1"
                style={{ color: 'var(--accent)' }}
              >
                <KeyRound size={12} />
                {recoveryKey ? 'Gerar nova' : 'Gerar chave 256-bit'}
              </button>
            </div>

            {recoveryKey && (
              <div
                className="rounded-[12px] p-2.5 border space-y-1.5"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  borderColor: 'var(--accent)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <code
                    className="text-[10.5px] font-mono break-all select-all"
                    data-testid="backup-recovery-key-value"
                  >
                    {recoveryKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyRecoveryKey()}
                    aria-label="Copiar Chave de Recuperação"
                    className="px-2 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--accent)',
                    }}
                  >
                    {recoveryKeyCopied ? <Check size={12} /> : <Copy size={12} />}
                    {recoveryKeyCopied ? 'Copiada' : 'Copiar'}
                  </button>
                </div>
                <p className="text-[10.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                  Guarde fora do aparelho (gerenciador de senhas). Sem a senha ou esta chave, um
                  backup criptografado não pode ser descriptografado.
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleCreateBackup()}
              data-testid="backup-create-button"
              className="min-h-[40px] rounded-full px-3 text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-fg)',
                opacity: busyAction === 'create' ? 0.65 : 1,
              }}
            >
              <Lock size={13} />
              {busyAction === 'create' ? 'Criptografando...' : 'Criar backup'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] rounded-full px-3 text-[12.5px] font-semibold border flex items-center justify-center gap-1.5"
              style={{
                backgroundColor: 'var(--bg-card-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Upload size={13} />
              Abrir arquivo
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".metabackup,application/json,.json"
              onChange={handleSelectExternalFile}
              className="hidden"
            />
          </div>
        </div>

        {/* Auto-backup & retention controls */}
        {settings && (
          <div
            className="pt-3 border-t space-y-2.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[12.5px] font-semibold">Agendamento e retenção local</p>
                <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  Mantém até {settings.retentionCount} snapshots por conta (preserva preventivo)
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoBackupEnabled}
                aria-label="Alternar backup automático"
                onClick={() => void handleToggleAutoBackup()}
                className="px-3 min-h-[30px] rounded-full text-[11.5px] font-semibold border"
                style={{
                  backgroundColor: settings.autoBackupEnabled ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                  borderColor: settings.autoBackupEnabled ? 'var(--accent)' : 'var(--border-subtle)',
                  color: settings.autoBackupEnabled ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                {settings.autoBackupEnabled ? 'Auto: Ativo' : 'Auto: Inativo'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Frequência
                </span>
                <select
                  value={settings.intervalHours}
                  onChange={(e) =>
                    void handleUpdateSchedule({
                      intervalHours: Number(e.target.value) as 6 | 12 | 24 | 168,
                    })
                  }
                  className="w-full min-h-[34px] rounded-[10px] px-2.5 text-[12px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value={6}>A cada 6 horas</option>
                  <option value={12}>A cada 12 horas</option>
                  <option value={24}>Diário (24h)</option>
                  <option value={168}>Semanal (7 dias)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Retenção máxima
                </span>
                <select
                  value={settings.retentionCount}
                  onChange={(e) =>
                    void handleUpdateSchedule({ retentionCount: Number(e.target.value) })
                  }
                  className="w-full min-h-[34px] rounded-[10px] px-2.5 text-[12px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value={3}>3 backups</option>
                  <option value={5}>5 backups</option>
                  <option value={10}>10 backups</option>
                  <option value={20}>20 backups</option>
                </select>
              </label>
            </div>
          </div>
        )}

        {/* Restore Preview & Selective Domain Picker */}
        {restoreSource && (
          <div
            className="pt-3 border-t space-y-2.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12.5px] font-semibold flex items-center gap-1.5">
                <Eye size={13} style={{ color: 'var(--accent)' }} />
                Pré-visualização &amp; Restauração
              </p>
              <button
                type="button"
                onClick={() => {
                  setRestoreSource(null);
                  setPreviewData(null);
                }}
                className="text-[11px] font-semibold"
                style={{ color: 'var(--text-muted)' }}
              >
                Cancelar
              </button>
            </div>

            <p className="text-[11.5px] break-words" style={{ color: 'var(--text-secondary)' }}>
              Origem:{' '}
              <strong>
                {restoreSource.type === 'stored'
                  ? restoreSource.record.label
                  : restoreSource.filename}
              </strong>
            </p>

            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                value={unlockSecret}
                onChange={(e) => setUnlockSecret(e.target.value)}
                placeholder="Senha ou Chave de Recuperação (META-...)"
                autoComplete="off"
                data-testid="backup-unlock-secret-input"
                className="flex-1 min-w-0 min-h-[36px] rounded-[12px] px-3 text-[12px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleBuildPreview()}
                data-testid="backup-preview-button"
                className="min-h-[36px] px-3.5 rounded-full text-[12px] font-semibold shrink-0"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  color: 'var(--accent)',
                }}
              >
                {busyAction === 'preview' ? 'Abrindo...' : 'Pré-visualizar'}
              </button>
            </div>

            {previewData && (
              <div
                className="rounded-[14px] p-3 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--accent)',
                }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    Schema v{previewData.preview.schemaVersion}
                    {previewData.preview.migratedFromLegacy ? ' (migrado de legado)' : ' (AES-256-GCM)'}
                    {' · '}
                    {formatDateTimePt(previewData.preview.exportedAtIso)}
                  </span>
                  <span style={{ color: 'var(--accent)' }} className="font-semibold">
                    {previewData.preview.sanitizedFieldsRemoved > 0
                      ? `${previewData.preview.sanitizedFieldsRemoved} segredo(s) bloqueados`
                      : 'Sem segredos no arquivo'}
                  </span>
                </div>

                {/* Full vs Selective mode toggle */}
                <div className="grid grid-cols-2 gap-1.5">
                  {(['full', 'selective'] as const).map((mode) => {
                    const active = restoreMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setRestoreMode(mode);
                          if (mode === 'full') {
                            setSelectedDomains([...previewData.preview.availableDomains]);
                          }
                        }}
                        className="min-h-[32px] rounded-full text-[11.5px] font-semibold border"
                        style={{
                          backgroundColor: active ? 'var(--bg-hero)' : 'transparent',
                          borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                        }}
                      >
                        {mode === 'full' ? 'Restauração completa' : 'Restauração seletiva'}
                      </button>
                    );
                  })}
                </div>

                {/* Domain checklist */}
                <div className="max-h-[190px] overflow-y-auto space-y-1 pr-0.5">
                  {BACKUP_DOMAINS.filter((d) =>
                    previewData.preview.availableDomains.includes(d.id),
                  ).map((domain) => {
                    const summary = previewData.preview.domainSummary[domain.id];
                    const checked =
                      restoreMode === 'full' || selectedDomains.includes(domain.id);
                    return (
                      <label
                        key={domain.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[10px] border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: checked ? 'var(--accent)' : 'var(--border-subtle)',
                        }}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDomain(domain.id)}
                          />
                          <span className="text-[11.5px] font-medium truncate">
                            {domain.label}
                          </span>
                        </span>
                        <span
                          className="text-[10.5px] tabular-nums shrink-0"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          backup: {summary.backupCount} · atual: {summary.currentCount}
                        </span>
                      </label>
                    );
                  })}
                </div>

                <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  Um <strong>backup preventivo criptografado</strong> do estado atual será gravado
                  automaticamente antes da restauração, permitindo reversão imediata.
                </p>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleConfirmRestore()}
                  data-testid="backup-confirm-restore-button"
                  className="w-full min-h-[38px] rounded-full text-[12.5px] font-semibold"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-fg)',
                  }}
                >
                  {busyAction === 'restore'
                    ? 'Criando preventivo e restaurando...'
                    : restoreMode === 'full'
                      ? 'Confirmar restauração completa'
                      : `Restaurar ${selectedDomains.length} domínio(s) selecionado(s)`}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Local Encrypted Backup History */}
        <div
          className="pt-3 border-t space-y-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12.5px] font-semibold">
              Histórico local ({backups.length})
            </p>
            <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              Conta: {normalizedAccountId.slice(0, 16)}
            </span>
          </div>

          {backups.length === 0 ? (
            <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Nenhum backup criptografado salvo nesta conta ainda.
            </p>
          ) : (
            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-0.5">
              {backups.map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-[14px] p-3 border space-y-2"
                  style={{
                    backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
                    borderColor:
                      rec.integrityStatus === 'corrupted'
                        ? 'var(--pastel-rose-fg)'
                        : 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-semibold truncate">{rec.label}</p>
                      <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {formatKindLabel(rec.kind)} · {formatDateTimePt(rec.createdAtIso)} ·{' '}
                        {formatBytes(rec.byteSize)} · {rec.domains.length} domínios
                      </p>
                    </div>
                    <span
                      className="text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0"
                      style={{
                        color:
                          rec.integrityStatus === 'corrupted'
                            ? 'var(--pastel-rose-fg)'
                            : 'var(--accent)',
                      }}
                    >
                      {rec.integrityStatus === 'corrupted' ? (
                        <ShieldOff size={12} />
                      ) : (
                        <ShieldCheck size={12} />
                      )}
                      {rec.integrityStatus === 'corrupted' ? 'Corrompido' : 'Íntegro'}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleVerifyRecord(rec)}
                      className="min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <ShieldCheck size={11} />
                      Verificar
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleExportRecord(rec)}
                      className="min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <Download size={11} />
                      Exportar
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setRestoreSource({ type: 'stored', record: rec });
                        setPreviewData(null);
                      }}
                      className="min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
                      style={{
                        backgroundColor: 'var(--bg-hero)',
                        color: 'var(--accent)',
                      }}
                    >
                      <Eye size={11} />
                      Restaurar
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDeleteRecord(rec)}
                      aria-label={`Excluir backup ${rec.label}`}
                      className="min-h-[30px] px-2 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 ml-auto"
                      style={{
                        backgroundColor: 'var(--pastel-rose-bg)',
                        color: 'var(--pastel-rose-fg)',
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {feedback && (
          <p
            role="status"
            data-testid="backup-feedback-message"
            className="text-[12px] leading-snug"
            style={{
              color: feedback.ok ? 'var(--accent)' : 'var(--pastel-rose-fg)',
            }}
          >
            {feedback.message}
          </p>
        )}
      </div>
    </div>
  );
};
