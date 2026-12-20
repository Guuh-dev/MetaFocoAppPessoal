import React from 'react';
import {
  Calendar,
  CalendarPlus,
  Check,
  Clock,
  Download,
  Mail,
  MessageCircle,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  ChatActionPayload,
  FreeWindow,
  GmailActionPayload,
  OrionRenderReceipt,
  SuggestedMission,
  WhatsAppActionPayload,
} from '../types/meta';
import { DAY_NAMES_SHORT } from '../utils/metaEngine';
import { buildCalendarPermissionDescriptor } from '../utils/orionMemoryHelpers';

function sanitizeCardText(value?: string): string {
  if (!value) return '';
  return value
    .replace(/de\s+1970-01-01\s+(?:a|até)\s+(\d{4})-(\d{2})-(\d{2})/gi, 'anteriores a $3/$2')
    .replace(/1970-01-01/g, 'datas anteriores')
    .replace(/auto_resolved_range|explicit_range/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

interface ChatActionCardsProps {
  messageId: string;
  acao?: ChatActionPayload;
  acaoGmail?: GmailActionPayload;
  acaoWhatsApp?: WhatsAppActionPayload;
  renderReceipt?: OrionRenderReceipt;
  hasAppOperations?: boolean;
  suppressLegacyMissionCards?: boolean;
  onOpenCalendarPermission: (messageId: string, action: ChatActionPayload) => void;
  onOpenGmailPermission: (messageId: string, gmailAction: GmailActionPayload) => void;
  onOpenWhatsAppPermission: (messageId: string, whatsappAction: WhatsAppActionPayload) => void;
  onApplyMissions: (
    missions: SuggestedMission[],
    options?: { syncToGoogleCalendar?: boolean },
  ) => void;
  onApplyFreeWindows: (windows: FreeWindow[]) => void;
  onExportSuggestedICS: (missions: SuggestedMission[]) => void;
  onMarkActionApplied: (messageId: string) => void;
}

const PermissionCardFooter: React.FC<{
  applied?: boolean;
  declined?: boolean;
  appliedText: string;
  buttonLabel: string;
  destructive?: boolean;
  onReview: () => void;
}> = ({ applied, declined, appliedText, buttonLabel, destructive = false, onReview }) => {
  if (applied) {
    return (
      <div className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: 'var(--accent)' }}>
        <ShieldCheck size={15} />
        {appliedText}
      </div>
    );
  }
  if (declined) {
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          <XCircle size={14} />
          Permissão recusada
        </span>
        <button
          type="button"
          onClick={onReview}
          className="text-[12px] font-semibold underline"
          style={{ color: 'var(--accent)' }}
        >
          Revisar novamente
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onReview}
      className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
      style={{
        backgroundColor: destructive ? 'var(--pastel-rose-bg)' : 'var(--accent)',
        color: destructive ? 'var(--pastel-rose-fg)' : 'var(--accent-fg)',
      }}
    >
      <ShieldCheck size={14} />
      {buttonLabel}
    </button>
  );
};

export const ChatActionCards: React.FC<ChatActionCardsProps> = ({
  messageId,
  acao,
  acaoGmail,
  acaoWhatsApp,
  renderReceipt,
  hasAppOperations = false,
  suppressLegacyMissionCards = false,
  onOpenCalendarPermission,
  onOpenGmailPermission,
  onOpenWhatsAppPermission,
  onApplyMissions,
  onApplyFreeWindows,
  onExportSuggestedICS,
  onMarkActionApplied,
}) => {
  const calDescriptor =
    acao?.tipo === 'gerenciar_google_calendar' ? buildCalendarPermissionDescriptor(acao) : null;

  const hasAnyConcreteMutationOrCard =
    hasAppOperations ||
    Boolean(calDescriptor) ||
    Boolean(acao?.tipo === 'adicionar_missoes' && acao.missoesParaAdicionar?.length) ||
    Boolean(acao?.tipo === 'excluir_missoes' && acao.missoesParaExcluir?.length) ||
    Boolean(acao?.tipo === 'recomendar_horarios' && acao.janelasSugeridas?.length) ||
    Boolean(acaoGmail && acaoGmail.tipo !== 'nenhuma') ||
    Boolean(acaoWhatsApp && acaoWhatsApp.tipo === 'enviar_mensagem');

  const shouldRenderReceipt =
    Boolean(renderReceipt?.visible && renderReceipt.bullets.length > 0) &&
    !(hasAnyConcreteMutationOrCard && renderReceipt?.statusBadge === 'Nenhuma Alteração');

  return (
    <>
      {shouldRenderReceipt && renderReceipt && (
        <div
          className="meta-glass-surface rounded-[18px] px-3.5 py-2.5 border space-y-1.5"
          style={{
            backgroundColor: 'var(--bg-card-soft)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <ShieldCheck size={13} style={{ color: 'var(--accent)' }} />
              {sanitizeCardText(renderReceipt.headline)}
            </span>
            <span
              className="text-[10.5px] font-bold px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--accent)',
              }}
            >
              {renderReceipt.statusBadge}
            </span>
          </div>
          <ul className="space-y-0.5 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            {renderReceipt.bullets.map((bullet, idx) => (
              <li key={`${messageId}-receipt-${idx}`} className="truncate">
                • {sanitizeCardText(bullet)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {acao?.tipo === 'gerenciar_google_calendar' && calDescriptor && (
        <div
          className="meta-glass-surface rounded-[20px] p-3.5 border space-y-3"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: calDescriptor.isDestructive ? 'var(--pastel-rose-fg)' : 'var(--border-strong)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <Calendar size={14} style={{ color: 'var(--accent)' }} />
              {sanitizeCardText(acao.tituloCard) || 'Alteração no Google Calendar'}
            </p>
            <span className="text-[11px] font-semibold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {calDescriptor.operationCount} {calDescriptor.operationCount === 1 ? 'ação' : 'ações'}
            </span>
          </div>

          <div className="space-y-1.5">
            {calDescriptor.details.map((d, idx) => (
              <div
                key={`${d.title}-${idx}`}
                className="rounded-[12px] px-3 py-2 text-[12.5px] flex items-center justify-between gap-2"
                style={{ backgroundColor: d.isDelete ? 'var(--pastel-rose-bg)' : 'var(--bg-card-soft)' }}
              >
                <div className="min-w-0">
                  <p className="font-semibold truncate" style={{ color: d.isDelete ? 'var(--pastel-rose-fg)' : 'var(--text-primary)' }}>{d.title}</p>
                  <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
                    {d.subtitle}
                  </p>
                </div>
                <span
                  className="text-[10.5px] font-bold px-2 py-0.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: d.isDelete ? 'var(--pastel-rose-bg)' : 'var(--bg-hero)',
                    color: d.isDelete ? 'var(--pastel-rose-fg)' : 'var(--accent)',
                  }}
                >
                  {d.actionLabel}
                </span>
              </div>
            ))}
          </div>

          <PermissionCardFooter
            applied={acao.aplicado}
            declined={acao.recusado}
            appliedText="Aplicado no Google Calendar"
            buttonLabel={
              calDescriptor.isDestructive
                ? 'Revisar e confirmar exclusão'
                : 'Abrir permissão do Google Calendar'
            }
            destructive={calDescriptor.isDestructive}
            onReview={() => onOpenCalendarPermission(messageId, acao)}
          />
        </div>
      )}

      {acaoGmail && acaoGmail.tipo !== 'nenhuma' && (
        <div
          className="meta-glass-surface rounded-[20px] p-3.5 border space-y-2.5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-strong)' }}
        >
          <p className="text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
            <Mail size={14} style={{ color: 'var(--accent)' }} />
            {acaoGmail.tipo === 'enviar_email'
              ? 'Enviar e-mail no Gmail'
              : acaoGmail.tipo === 'arquivar_email'
                ? 'Arquivar e-mail no Gmail'
                : 'Marcar como lido no Gmail'}
          </p>
          <div className="rounded-[12px] px-3 py-2 text-[12.5px] space-y-0.5" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
            <p className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              {acaoGmail.tipo === 'enviar_email'
                ? `${acaoGmail.assunto || 'E-mail'} → ${acaoGmail.para || ''}`
                : acaoGmail.motivo || 'Atualizar mensagem no Gmail'}
            </p>
            {acaoGmail.corpo && (
              <p className="text-[11.5px] line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                {acaoGmail.corpo}
              </p>
            )}
          </div>
          <PermissionCardFooter
            applied={acaoGmail.aplicado}
            declined={acaoGmail.recusado}
            appliedText="Aplicado no Gmail"
            buttonLabel="Abrir permissão do Gmail"
            onReview={() => onOpenGmailPermission(messageId, acaoGmail)}
          />
        </div>
      )}

      {acaoWhatsApp && acaoWhatsApp.tipo === 'enviar_mensagem' && (
        <div
          className="meta-glass-surface rounded-[20px] p-3.5 border space-y-2.5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-strong)' }}
        >
          <p className="text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
            <MessageCircle size={14} style={{ color: '#25D366' }} />
            Enviar mensagem no WhatsApp
          </p>
          <div className="rounded-[12px] px-3 py-2 text-[12.5px] space-y-0.5" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
            <p className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              {acaoWhatsApp.nomeContato || acaoWhatsApp.para || 'Contato'}
            </p>
            {acaoWhatsApp.mensagem && (
              <p className="text-[11.5px] line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                {acaoWhatsApp.mensagem}
              </p>
            )}
          </div>
          <PermissionCardFooter
            applied={acaoWhatsApp.aplicado}
            declined={acaoWhatsApp.recusado}
            appliedText="Enviado pelo WhatsApp"
            buttonLabel="Abrir permissão do WhatsApp"
            onReview={() => onOpenWhatsAppPermission(messageId, acaoWhatsApp)}
          />
        </div>
      )}

      {!suppressLegacyMissionCards &&
        acao?.tipo === 'adicionar_missoes' &&
        Array.isArray(acao.missoesParaAdicionar) &&
        acao.missoesParaAdicionar.length > 0 && (
          <div
            className="meta-glass-surface rounded-[20px] p-3.5 border space-y-3"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-strong)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {acao.tituloCard || 'Blocos prontos para sua agenda'}
              </p>
              <span className="text-[11.5px] font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                {acao.missoesParaAdicionar.length} {acao.missoesParaAdicionar.length === 1 ? 'item' : 'itens'}
              </span>
            </div>

            <div className="space-y-1.5">
              {acao.missoesParaAdicionar.map((item, idx) => (
                <div
                  key={`${item.titulo}-${idx}`}
                  className="rounded-[14px] px-3 py-2 text-[12.5px]"
                  style={{ backgroundColor: 'var(--bg-card-soft)' }}
                >
                  <p className="font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>{item.titulo}</p>
                  <p className="text-[11.5px] tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    {item.atributo} · {item.data} às {item.horario} · {item.duracaoMin} min
                  </p>
                </div>
              ))}
            </div>

            {acao.aplicado ? (
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: 'var(--accent)' }}>
                <Check size={15} strokeWidth={2.5} />
                Aplicado na sua rotina
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (acao.adicionarAoCalendario) {
                      onOpenCalendarPermission(messageId, acao);
                    } else {
                      onApplyMissions(acao.missoesParaAdicionar!, { syncToGoogleCalendar: false });
                      onMarkActionApplied(messageId);
                    }
                  }}
                  className="flex-1 min-h-[40px] px-3.5 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  <CalendarPlus size={14} />
                  {acao.adicionarAoCalendario ? 'Aplicar + Google Calendar' : 'Aplicar na rotina'}
                </button>
                <button
                  type="button"
                  onClick={() => onExportSuggestedICS(acao.missoesParaAdicionar!)}
                  aria-label="Baixar arquivo para calendário do celular"
                  className="min-h-[40px] px-3 rounded-full border text-[12px] font-semibold flex items-center gap-1.5"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Download size={13} />
                  .ics
                </button>
              </div>
            )}
          </div>
        )}

      {!suppressLegacyMissionCards &&
        acao?.tipo === 'excluir_missoes' &&
        Array.isArray(acao.missoesParaExcluir) &&
        acao.missoesParaExcluir.length > 0 && (
          <div
            className="meta-glass-surface rounded-[20px] p-3.5 border space-y-3"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--pastel-rose-fg)' }}
          >
            <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              {acao.tituloCard || 'Confirmar exclusão de horários'}
            </p>
            <div className="space-y-1.5">
              {acao.missoesParaExcluir.map((item) => (
                <div
                  key={item.missionId}
                  className="rounded-[12px] px-3 py-2 text-[12.5px]"
                  style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
                >
                  <p className="font-semibold">{item.titulo}</p>
                  {item.motivo && <p className="text-[11.5px] opacity-90">{item.motivo}</p>}
                </div>
              ))}
            </div>
            {acao.aplicado ? (
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                <Check size={15} strokeWidth={2.5} />
                Horários removidos
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onOpenCalendarPermission(messageId, acao)}
                className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                style={{
                  backgroundColor: 'var(--pastel-rose-bg)',
                  color: 'var(--pastel-rose-fg)',
                  border: '1px solid var(--pastel-rose-fg)',
                }}
              >
                <Trash2 size={14} />
                Permitir exclusão ({acao.missoesParaExcluir.length})
              </button>
            )}
          </div>
        )}

      {!suppressLegacyMissionCards &&
        acao?.tipo === 'recomendar_horarios' &&
        Array.isArray(acao.janelasSugeridas) &&
        acao.janelasSugeridas.length > 0 && (
          <div
            className="meta-glass-surface rounded-[20px] p-3.5 border space-y-3"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-strong)' }}
          >
            <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>{acao.tituloCard || 'Janelas livres recomendadas'}</p>
            <div className="grid grid-cols-2 gap-1.5 text-[12px] tabular-nums">
              {acao.janelasSugeridas.map((w) => (
                <div
                  key={w.dayOfWeek}
                  className="rounded-[12px] px-2.5 py-1.5 flex items-center justify-between"
                  style={{ backgroundColor: 'var(--bg-card-soft)' }}
                >
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{DAY_NAMES_SHORT[w.dayOfWeek] || 'Dia'}</span>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {w.enabled ? `${w.start}–${w.end}` : 'Folga'}
                  </span>
                </div>
              ))}
            </div>
            {acao.aplicado ? (
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: 'var(--accent)' }}>
                <Check size={15} strokeWidth={2.5} />
                Janelas atualizadas
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onApplyFreeWindows(acao.janelasSugeridas!);
                  onMarkActionApplied(messageId);
                }}
                className="w-full min-h-[40px] px-4 rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Clock size={14} />
                Aplicar novos horários livres
              </button>
            )}
          </div>
        )}
    </>
  );
};
