import React, { useState } from 'react';
import {
  Bell,
  Check,
  Clock,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  type ProactivityAutomationKind,
  type ProactivityKillSwitchDto,
  type ProactivityNotificationDto,
  type ProactivityRuleDto,
  type ProactivityRunDto,
  ackProactivityNotification,
  deleteProactivityRule,
  fetchProactivityOverview,
  saveProactivityRule,
  toggleProactivityKillSwitch,
  triggerProactivityTick,
} from '../services/apiClient';

interface ProactivityPreset {
  id: string;
  name: string;
  kind: ProactivityAutomationKind;
  hour: number;
  minute: number;
  daysOfWeek?: number[];
  quietHours: { startHour: number; endHour: number };
}

const DEFAULT_TIMEZONE =
  (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) ||
  'America/Sao_Paulo';

const PROACTIVITY_PRESETS: readonly ProactivityPreset[] = [
  {
    id: 'briefing-matinal',
    name: 'Briefing Matinal',
    kind: 'morning_briefing',
    hour: 8,
    minute: 0,
    quietHours: { startHour: 22, endHour: 7 },
  },
  {
    id: 'revisao-noturna',
    name: 'Revisão Noturna',
    kind: 'evening_briefing',
    hour: 21,
    minute: 0,
    quietHours: { startHour: 23, endHour: 7 },
  },
  {
    id: 'revisao-semanal',
    name: 'Revisão Semanal',
    kind: 'weekly_review',
    hour: 19,
    minute: 0,
    daysOfWeek: [0],
    quietHours: { startHour: 22, endHour: 8 },
  },
  {
    id: 'alerta-prazos',
    name: 'Alerta de Prazos',
    kind: 'deadline_alert',
    hour: 14,
    minute: 0,
    quietHours: { startHour: 22, endHour: 7 },
  },
];

function formatSchedule(rule: ProactivityRuleDto): string {
  const hh = String(rule.hour).padStart(2, '0');
  const mm = String(rule.minute).padStart(2, '0');
  const quiet = rule.quietHours
    ? ` · Silêncio ${String(rule.quietHours.startHour).padStart(2, '0')}h–${String(rule.quietHours.endHour).padStart(2, '0')}h`
    : '';
  return `${hh}:${mm}${quiet}`;
}

function formatRunStatus(status: ProactivityRunDto['status']): string {
  switch (status) {
    case 'succeeded':
      return 'Concluída';
    case 'failed':
      return 'Falhou';
    case 'skipped_quiet_hours':
      return 'Quiet hours';
    case 'skipped_paused':
      return 'Pausada';
    case 'duplicate':
      return 'Duplicada';
    default:
      return status;
  }
}

export const ProactivitySection: React.FC = () => {
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [storage, setStorage] = useState<'postgres' | 'memory' | null>(null);
  const [killSwitch, setKillSwitch] = useState<ProactivityKillSwitchDto>({ active: false });
  const [rules, setRules] = useState<ProactivityRuleDto[]>([]);
  const [runs, setRuns] = useState<ProactivityRunDto[]>([]);
  const [notifications, setNotifications] = useState<ProactivityNotificationDto[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadOverview = async () => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await fetchProactivityOverview();
      if (!res.ok) {
        setErrorMessage(res.error || 'Conecte o servidor META para gerenciar automações.');
        return;
      }
      setStorage(res.storage ?? 'memory');
      setKillSwitch(res.killSwitch ?? { active: false });
      setRules(res.rules ?? []);
      setRuns(res.runs ?? []);
      setNotifications(res.notifications ?? []);
      setLoaded(true);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleKillSwitch = async () => {
    setBusy(true);
    setErrorMessage(null);
    setFeedback(null);
    try {
      const nextActive = !killSwitch.active;
      const res = await toggleProactivityKillSwitch(
        nextActive,
        nextActive ? 'Pausado manualmente pelo proprietário' : undefined,
      );
      if (!res.ok || !res.killSwitch) {
        setErrorMessage(res.error || 'Falha ao alterar Kill Switch no servidor.');
        return;
      }
      setKillSwitch(res.killSwitch);
      setLoaded(true);
      setFeedback(
        nextActive
          ? 'Kill Switch ativado no backend: todas as execuções proativas foram bloqueadas.'
          : 'Kill Switch desativado: automações autorizadas voltaram ao modo ativo.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddPreset = async (preset: ProactivityPreset) => {
    setBusy(true);
    setErrorMessage(null);
    setFeedback(null);
    try {
      const rule: ProactivityRuleDto = {
        id: preset.id,
        name: preset.name,
        kind: preset.kind,
        enabled: true,
        paused: false,
        timezone: DEFAULT_TIMEZONE,
        hour: preset.hour,
        minute: preset.minute,
        ...(preset.daysOfWeek ? { daysOfWeek: preset.daysOfWeek } : {}),
        catchUpMinutes: 120,
        quietHours: preset.quietHours,
      };
      const saved = await saveProactivityRule(rule);
      if (!saved.ok) {
        setErrorMessage(saved.error || 'Não foi possível salvar a regra.');
        return;
      }
      setFeedback(`Regra "${preset.name}" salva no servidor.`);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRulePaused = async (rule: ProactivityRuleDto) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated: ProactivityRuleDto = {
        ...rule,
        paused: !rule.paused,
      };
      const saved = await saveProactivityRule(updated);
      if (!saved.ok) {
        setErrorMessage(saved.error || 'Falha ao atualizar status da regra.');
        return;
      }
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const removed = await deleteProactivityRule(ruleId);
      if (!removed.ok) {
        setErrorMessage(removed.error || 'Falha ao remover regra.');
        return;
      }
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleTriggerTickNow = async () => {
    setBusy(true);
    setErrorMessage(null);
    setFeedback(null);
    try {
      const res = await triggerProactivityTick({ execute: true });
      if (!res.ok) {
        setErrorMessage(res.error || 'Não foi possível avaliar automações.');
        return;
      }
      setFeedback(
        res.killSwitchActive
          ? 'Tick avaliado, mas bloqueado pelo Kill Switch ativo no backend.'
          : `Tick executado: ${res.dueCount ?? 0} elegível(is), ${res.executedCount ?? 0} processada(s).`,
      );
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleAckNotification = async (id: string) => {
    setBusy(true);
    try {
      const res = await ackProactivityNotification(id);
      if (res.ok) {
        setNotifications((prev) =>
          prev.map((item) =>
            item.id === id ? { ...item, readAtIso: new Date().toISOString() } : item,
          ),
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const unreadNotifications = notifications.filter((n) => !n.readAtIso);
  const existingRuleIds = new Set(rules.map((r) => r.id));
  const availablePresets = PROACTIVITY_PRESETS.filter((p) => !existingRuleIds.has(p.id));

  return (
    <div className="space-y-3">
      <p
        className="pt-1 text-[11px] font-semibold uppercase tracking-[0.1em]"
        style={{ color: 'var(--text-muted)' }}
      >
        Automações & Orion Proativo
      </p>

      <div
        className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
        }}
      >
        {/* Header + Load/Refresh */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <Zap size={18} style={{ color: 'var(--accent)' }} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold">Motor Proativo & Kill Switch</p>
              <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Briefings, revisões e alertas executados com leases, idempotência, quiet hours e controle imediato no servidor.
                {loaded && storage ? ` Persistência: ${storage === 'postgres' ? 'PostgreSQL' : 'Memória local'}.` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void loadOverview();
            }}
            className="min-h-[32px] px-3 rounded-full text-[11.5px] font-semibold border shrink-0 inline-flex items-center gap-1.5"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
              opacity: busy ? 0.65 : 1,
            }}
          >
            <RefreshCw size={12} className={busy ? 'animate-spin' : ''} />
            {loaded ? 'Atualizar' : 'Carregar'}
          </button>
        </div>

        {/* Global Backend Kill Switch */}
        <div
          className="rounded-[14px] p-3 border flex items-center justify-between gap-3"
          style={{
            backgroundColor: killSwitch.active ? 'var(--pastel-rose-bg)' : 'var(--bg-card-soft)',
            borderColor: killSwitch.active ? 'var(--pastel-rose-fg)' : 'var(--border-subtle)',
          }}
        >
          <div className="flex items-start gap-2 min-w-0">
            <ShieldAlert
              size={16}
              style={{ color: killSwitch.active ? 'var(--pastel-rose-fg)' : 'var(--accent)' }}
              className="shrink-0 mt-0.5"
            />
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold">
                {killSwitch.active ? 'Kill Switch ATIVO (execuções bloqueadas)' : 'Kill Switch desligado'}
              </p>
              <p className="text-[11px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                {killSwitch.active
                  ? killSwitch.reason || 'Bloqueio global aplicado no backend sem apagar histórico.'
                  : 'Bloqueia imediatamente todas as automações no backend se necessário.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void handleToggleKillSwitch();
            }}
            className="min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold shrink-0 inline-flex items-center gap-1.5"
            style={{
              backgroundColor: killSwitch.active ? 'var(--bg-card)' : 'var(--pastel-rose-bg)',
              color: killSwitch.active ? 'var(--text-primary)' : 'var(--pastel-rose-fg)',
            }}
          >
            <Power size={12} />
            {killSwitch.active ? 'Reativar' : 'Pausar tudo'}
          </button>
        </div>

        {feedback && (
          <p className="text-[12px] leading-snug" style={{ color: 'var(--accent)' }}>
            {feedback}
          </p>
        )}

        {errorMessage && (
          <p className="text-[12px] leading-snug" style={{ color: 'var(--pastel-rose-fg)' }}>
            {errorMessage}
          </p>
        )}

        {loaded && (
          <div className="space-y-3 pt-1">
            {/* Active Rules */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Regras persistidas ({rules.length})
                </p>
                <button
                  type="button"
                  disabled={busy || rules.length === 0}
                  onClick={() => {
                    void handleTriggerTickNow();
                  }}
                  className="min-h-[30px] px-3 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
                  style={{
                    backgroundColor: 'var(--bg-hero)',
                    color: 'var(--accent)',
                    opacity: busy || rules.length === 0 ? 0.55 : 1,
                  }}
                >
                  <Play size={11} />
                  Avaliar agora
                </button>
              </div>

              {rules.length === 0 ? (
                <p className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                  Nenhuma automação ativa ainda. Adicione um modelo abaixo para começar.
                </p>
              ) : (
                <div className="space-y-2">
                  {rules.map((rule) => (
                    <div
                      key={rule.id}
                      className="rounded-[13px] px-3 py-2.5 border flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-semibold truncate">{rule.name}</p>
                        <p
                          className="text-[11px] inline-flex items-center gap-1"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <Clock size={11} />
                          {formatSchedule(rule)}
                          {rule.paused ? ' · Pausada' : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={rule.paused ? `Retomar ${rule.name}` : `Pausar ${rule.name}`}
                          onClick={() => {
                            void handleToggleRulePaused(rule);
                          }}
                          className="min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {rule.paused ? <Play size={11} /> : <Pause size={11} />}
                          {rule.paused ? 'Retomar' : 'Pausar'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Remover ${rule.name}`}
                          onClick={() => {
                            void handleDeleteRule(rule.id);
                          }}
                          className="min-h-[30px] min-w-[30px] rounded-full flex items-center justify-center border"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Quick Preset Buttons */}
              {availablePresets.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {availablePresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void handleAddPreset(preset);
                      }}
                      className="min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <Plus size={11} style={{ color: 'var(--accent)' }} />
                      {preset.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Unread Notifications Inbox */}
            {unreadNotifications.length > 0 && (
              <div
                className="space-y-2 pt-2 border-t"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <p
                  className="text-[12px] font-semibold inline-flex items-center gap-1.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Bell size={12} style={{ color: 'var(--accent)' }} />
                  Notificações proativas ({unreadNotifications.length})
                </p>
                {unreadNotifications.slice(0, 5).map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[13px] px-3 py-2.5 border flex items-start justify-between gap-2"
                    style={{
                      backgroundColor: 'var(--bg-card-soft)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="text-[12px] font-semibold">{item.title}</p>
                      <p className="text-[11px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                        {item.body}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void handleAckNotification(item.id);
                      }}
                      className="min-h-[28px] px-2.5 rounded-full text-[11px] font-semibold shrink-0 inline-flex items-center gap-1"
                      style={{
                        backgroundColor: 'var(--bg-hero)',
                        color: 'var(--accent)',
                      }}
                    >
                      <Check size={11} />
                      Lida
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Recent Run History */}
            {runs.length > 0 && (
              <div
                className="space-y-1.5 pt-2 border-t"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Histórico recente ({runs.length})
                </p>
                <div className="space-y-1.5">
                  {runs.slice(0, 5).map((run) => (
                    <div
                      key={run.idempotencyKey}
                      className="rounded-[12px] px-3 py-2 border flex items-center justify-between gap-2 text-[11.5px]"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{run.ruleName || run.ruleId}</p>
                        <p className="text-[10.5px] truncate" style={{ color: 'var(--text-secondary)' }}>
                          {new Date(run.executedAtIso).toLocaleString('pt-BR')} · tentativa {run.attempts}/{run.maxAttempts}
                        </p>
                      </div>
                      <span
                        className="shrink-0 font-semibold text-[11px]"
                        style={{
                          color:
                            run.status === 'succeeded'
                              ? 'var(--accent)'
                              : run.status === 'failed'
                                ? 'var(--pastel-rose-fg)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {formatRunStatus(run.status)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
