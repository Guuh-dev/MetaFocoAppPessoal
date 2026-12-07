import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mail,
  MessageCircle,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  AppMutationOperation,
  AppState,
  ChatActionPayload,
  GmailActionPayload,
  WhatsAppActionPayload,
} from '../types/meta';
import { buildCalendarPermissionDescriptor } from '../utils/orionMemoryHelpers';
import { buildAppPermissionDescriptor } from '../utils/orionAppActions';
import { META_EASE } from './MotionPrimitives';

interface OrionPermissionModalProps {
  open: boolean;
  action: ChatActionPayload | null;
  appOperations?: AppMutationOperation[] | null;
  gmailAction?: GmailActionPayload | null;
  whatsappAction?: WhatsAppActionPayload | null;
  appState?: AppState;
  todayStr?: string;
  googleConnected: boolean;
  isDarkMode?: boolean;
  executing: boolean;
  errorMessage: string | null;
  queueStep?: number;
  queueTotal?: number;
  stepKey?: string;
  onAllowOnce: () => void;
  onAlwaysAllow: () => void;
  onDecline: () => void;
}

interface UnifiedPermissionDescriptor {
  scope: 'calendar' | 'app' | 'gmail' | 'whatsapp';
  headline: string;
  targetPill: string;
  isDestructive: boolean;
  canAlwaysAllow: boolean;
  details: {
    actionLabel: string;
    title: string;
    subtitle: string;
    isDelete: boolean;
    colorHex?: string;
    colorName?: string;
  }[];
}

/**
 * Pixel-faithful Claude mobile tool-permission bottom sheet (Dark & Light UI)
 * for META app, Google Calendar, Gmail, and WhatsApp actions.
 */
export const OrionPermissionModal: React.FC<OrionPermissionModalProps> = ({
  open,
  action,
  appOperations,
  gmailAction,
  whatsappAction,
  appState,
  todayStr,
  googleConnected,
  isDarkMode = true,
  executing,
  errorMessage,
  queueStep,
  queueTotal,
  stepKey,
  onAllowOnce,
  onAlwaysAllow,
  onDecline,
}) => {
  const [showDetails, setShowDetails] = useState(true);
  const [showScrollCue, setShowScrollCue] = useState(false);
  const scrollListRef = useRef<HTMLDivElement | null>(null);

  let descriptor: UnifiedPermissionDescriptor | null = null;
  if (open) {
    if (appOperations && appOperations.length > 0 && appState && todayStr) {
      const appDesc = buildAppPermissionDescriptor(appOperations, appState, todayStr);
      if (appDesc) {
        descriptor = appDesc;
      }
    } else if (gmailAction && gmailAction.tipo !== 'nenhuma') {
      const actionMap: Record<string, string> = {
        enviar_email: 'Enviar',
        arquivar_email: 'Arquivar',
        marcar_lido: 'Marcar lido',
      };
      descriptor = {
        scope: 'gmail',
        headline:
          gmailAction.tipo === 'enviar_email'
            ? 'O Orion quer enviar um e-mail'
            : 'O Orion quer organizar seu Gmail',
        targetPill: 'Gmail',
        isDestructive: gmailAction.tipo === 'arquivar_email',
        canAlwaysAllow: false,
        details: [
          {
            actionLabel: actionMap[gmailAction.tipo] || 'Gmail',
            title:
              gmailAction.tipo === 'enviar_email'
                ? `${gmailAction.assunto || 'E-mail'} → ${gmailAction.para || ''}`
                : gmailAction.motivo || 'Atualizar e-mail no Gmail',
            subtitle:
              gmailAction.corpo?.slice(0, 140) ||
              gmailAction.motivo ||
              'Ação solicitada no seu Gmail.',
            isDelete: false,
          },
        ],
      };
    } else if (whatsappAction && whatsappAction.tipo === 'enviar_mensagem') {
      descriptor = {
        scope: 'whatsapp',
        headline: 'O Orion quer enviar uma mensagem',
        targetPill: 'WhatsApp',
        isDestructive: false,
        canAlwaysAllow: false,
        details: [
          {
            actionLabel: 'Enviar',
            title: whatsappAction.nomeContato || whatsappAction.para || 'Contato WhatsApp',
            subtitle: whatsappAction.mensagem || whatsappAction.motivo || 'Mensagem no WhatsApp',
            isDelete: false,
          },
        ],
      };
    } else if (action) {
      const calDesc = buildCalendarPermissionDescriptor(action);
      if (calDesc) {
        descriptor = {
          scope: 'calendar',
          headline: calDesc.headline,
          targetPill: calDesc.targetPill,
          isDestructive: calDesc.isDestructive,
          canAlwaysAllow: calDesc.canAlwaysAllow,
          details: calDesc.details,
        };
      }
    }
  }

  const hasDetails = Boolean(descriptor && descriptor.details.length > 0);
  const detailsCount = descriptor?.details.length ?? 0;

  useEffect(() => {
    if (open) {
      setShowDetails(hasDetails);
    }
  }, [open, action, appOperations, gmailAction, whatsappAction, hasDetails]);

  const updateScrollCue = useCallback(() => {
    const el = scrollListRef.current;
    if (!el || !showDetails) {
      setShowScrollCue(false);
      return;
    }
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollCue(remaining > 8);
  }, [showDetails]);

  useEffect(() => {
    if (!open || !showDetails) {
      setShowScrollCue(false);
      return;
    }
    const rafId = window.requestAnimationFrame(updateScrollCue);
    window.addEventListener('resize', updateScrollCue);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateScrollCue);
    };
  }, [open, showDetails, detailsCount, updateScrollCue]);

  const isAppScope = descriptor?.scope === 'app';

  // Exact Claude mobile bottom-sheet palette (Dark matte charcoal + Light crisp white)
  const palette = isDarkMode
    ? {
        backdrop: 'rgba(0, 0, 0, 0.56)',
        cardBg: '#141413',
        cardBorder: '#282825',
        cardText: '#F3F3EF',
        cardShadow: '0 -12px 48px rgba(0, 0, 0, 0.65)',
        scopeBg: '#141413',
        scopeBorder: '#2C2C29',
        iconColor: '#E8E8E3',
        mutedText: '#9E9E98',
        detailRowBg: '#1B1B19',
        detailRowBorder: '#2C2C29',
        detailTitle: '#F3F3EF',
        detailSub: '#B0B0AA',
        deleteBadgeBg: '#3A1F1E',
        deleteBadgeFg: '#F49790',
        safeBadgeBg: '#1C3028',
        safeBadgeFg: '#7AD3AE',
        primaryBg: '#FFFFFF',
        primaryFg: '#141413',
        outlineBorder: '#343430',
        outlineFg: '#F3F3EF',
        scrollCueBg: 'rgba(20, 20, 19, 0.9)',
        scrollCueFg: '#D4D4CE',
        errorBg: '#2E1B1A',
        errorBorder: '#5C2C29',
        errorFg: '#F6A59E',
      }
    : {
        backdrop: 'rgba(28, 25, 23, 0.36)',
        cardBg: '#FFFFFF',
        cardBorder: '#E5E2DA',
        cardText: '#1C1917',
        cardShadow: '0 -12px 40px rgba(28, 25, 23, 0.16)',
        scopeBg: '#FAF9F6',
        scopeBorder: '#E4E1D9',
        iconColor: '#1C1917',
        mutedText: '#6B665E',
        detailRowBg: '#F9F8F5',
        detailRowBorder: '#E6E3DC',
        detailTitle: '#1C1917',
        detailSub: '#57534E',
        deleteBadgeBg: '#FCECEB',
        deleteBadgeFg: '#B83A33',
        safeBadgeBg: '#E8F3EE',
        safeBadgeFg: '#1F6349',
        primaryBg: '#1C1917',
        primaryFg: '#FFFFFF',
        outlineBorder: '#D8D5CC',
        outlineFg: '#1C1917',
        scrollCueBg: 'rgba(255, 255, 255, 0.92)',
        scrollCueFg: '#44403C',
        errorBg: '#FCECEB',
        errorBorder: '#F1C5C1',
        errorFg: '#B83A33',
      };

  const isGmailScope = descriptor?.scope === 'gmail';
  const isWhatsAppScope = descriptor?.scope === 'whatsapp';

  const primaryLabel = executing
    ? isAppScope
      ? 'Aplicando…'
      : isGmailScope
        ? 'Aplicando no Gmail…'
        : isWhatsAppScope
          ? 'Enviando no WhatsApp…'
          : 'Aplicando…'
    : isAppScope || isGmailScope || isWhatsAppScope || googleConnected
      ? 'Permitir uma vez'
      : 'Conectar e permitir';

  const alwaysAllowLabel = isAppScope
    ? 'Sempre permitir para o META'
    : 'Sempre permitir para Google Calendar';

  const accessLabel = isAppScope
    ? 'O Orion quer alterar'
    : isWhatsAppScope
      ? 'O Orion quer enviar'
      : 'O Orion quer acessar';
  const scopeTitle = isAppScope
    ? 'App META'
    : isGmailScope
      ? 'Gmail'
      : isWhatsAppScope
        ? 'WhatsApp'
        : 'Google Calendar';
  const scopeSubtitle = isAppScope
    ? 'Criar, atualizar ou excluir itens da rotina'
    : isGmailScope
      ? 'Ler, organizar ou enviar e-mails'
      : isWhatsAppScope
        ? 'Enviar mensagem pelo seu WhatsApp'
        : 'Criar, atualizar ou excluir eventos';

  const resolvedStepKey = descriptor
    ? stepKey || `${descriptor.scope}-${descriptor.headline}`
    : 'closed';
  const hasQueueProgress =
    typeof queueStep === 'number' && typeof queueTotal === 'number' && queueTotal > 1;
  const queuePercent = hasQueueProgress
    ? Math.min(100, Math.max(8, Math.round((queueStep / queueTotal) * 100)))
    : 100;

  return (
    <AnimatePresence>
      {descriptor && (
        <motion.div
          key="orion-permission-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={descriptor.headline}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24, ease: META_EASE }}
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4"
          style={{ backgroundColor: palette.backdrop }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !executing) onDecline();
          }}
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={resolvedStepKey}
              initial={{ opacity: 0, y: 18, scale: 0.985 }}
              animate={{
                opacity: 1,
                y: 0,
                scale: 1,
                transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
              }}
              exit={{
                opacity: 0,
                y: 12,
                scale: 0.98,
                transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] },
              }}
              className="w-full md:max-w-[430px] max-h-[75dvh] md:max-h-[80dvh] flex flex-col overflow-hidden rounded-t-[26px] md:rounded-[26px] border"
              style={{
                backgroundColor: palette.cardBg,
                borderColor: palette.cardBorder,
                color: palette.cardText,
                boxShadow: palette.cardShadow,
              }}
            >
              {/* Pinned Compact Header */}
              <div className="shrink-0 px-5 pt-4 pb-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] leading-tight" style={{ color: palette.mutedText }}>
                    {accessLabel}
                  </p>
                  {hasQueueProgress && (
                    <span
                      className="text-[11px] font-semibold tracking-wide px-2 py-0.5 rounded-full"
                      style={{
                        backgroundColor: palette.scopeBg,
                        color: palette.mutedText,
                        border: `1px solid ${palette.scopeBorder}`,
                      }}
                    >
                      Etapa {queueStep} de {queueTotal}
                    </span>
                  )}
                </div>
                {hasQueueProgress && (
                  <div
                    className="mt-2 h-1 w-full rounded-full overflow-hidden"
                    style={{ backgroundColor: palette.scopeBg }}
                    aria-hidden="true"
                  >
                    <motion.div
                      className="h-full rounded-full"
                      initial={false}
                      animate={{ width: `${queuePercent}%` }}
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                      style={{ backgroundColor: 'var(--accent)' }}
                    />
                  </div>
                )}

              {/* Bordered Horizontal Scope Box */}
              <div
                className="mt-2.5 rounded-[14px] px-4 py-3 border flex items-center gap-3"
                style={{
                  backgroundColor: palette.scopeBg,
                  borderColor: palette.scopeBorder,
                }}
              >
                <div className="shrink-0" style={{ color: palette.iconColor }} aria-hidden="true">
                  {isAppScope ? (
                    descriptor.isDestructive ? (
                      <Trash2 size={20} strokeWidth={1.75} />
                    ) : (
                      <SlidersHorizontal size={20} strokeWidth={1.75} />
                    )
                  ) : isGmailScope ? (
                    <Mail size={20} strokeWidth={1.75} />
                  ) : isWhatsAppScope ? (
                    <MessageCircle size={20} strokeWidth={1.75} />
                  ) : (
                    <Calendar size={20} strokeWidth={1.75} />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[15.5px] font-semibold leading-tight truncate">
                    {scopeTitle}
                  </div>
                  <div
                    className="text-[12.5px] leading-snug truncate mt-0.5"
                    style={{ color: palette.mutedText }}
                  >
                    {scopeSubtitle}
                  </div>
                </div>
              </div>

              {/* Left-aligned Count / Summary Line */}
              <p
                className="mt-3.5 text-[13px] leading-snug"
                style={{ color: palette.mutedText }}
              >
                {descriptor.headline}
              </p>

              {/* Centered Details Toggle */}
              {hasDetails && (
                <button
                  type="button"
                  onClick={() => setShowDetails((v) => !v)}
                  aria-expanded={showDetails}
                  className="mt-2 w-full flex items-center justify-center gap-1.5 text-[14px] font-medium py-1 transition-opacity hover:opacity-85"
                  style={{ color: palette.mutedText }}
                >
                  <span>{showDetails ? 'Ocultar detalhes' : 'Mostrar detalhes'}</span>
                  {showDetails ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
              )}
            </div>

            {/* Scrollable Middle Item List */}
            {hasDetails && showDetails && (
              <div className="relative flex-1 min-h-0 flex flex-col">
                <div
                  ref={scrollListRef}
                  onScroll={updateScrollCue}
                  className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pt-1 pb-2 space-y-2.5"
                >
                  {descriptor.details.map((item, idx) => (
                    <div
                      key={`${item.title}-${idx}`}
                      className="rounded-[14px] px-4 py-3 border text-left space-y-1"
                      style={{
                        backgroundColor: palette.detailRowBg,
                        borderColor: item.isDelete ? palette.errorBorder : palette.detailRowBorder,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className="text-[14.5px] font-semibold leading-snug inline-flex items-center gap-2"
                          style={{ color: palette.detailTitle }}
                        >
                          {item.colorHex && (
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0 inline-block"
                              style={{ backgroundColor: item.colorHex }}
                              title={item.colorName}
                              aria-hidden="true"
                            />
                          )}
                          <span>{item.title}</span>
                        </span>
                        <span
                          className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full shrink-0 mt-0.5"
                          style={{
                            backgroundColor: item.isDelete
                              ? palette.deleteBadgeBg
                              : palette.safeBadgeBg,
                            color: item.isDelete ? palette.deleteBadgeFg : palette.safeBadgeFg,
                          }}
                        >
                          {item.actionLabel}
                        </span>
                      </div>
                      {item.subtitle && (
                        <p
                          className="text-[13px] leading-snug whitespace-pre-line"
                          style={{ color: palette.detailSub }}
                        >
                          {item.subtitle}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                {showScrollCue && (
                  <button
                    type="button"
                    aria-label="Rolar para ver mais detalhes"
                    onClick={() => {
                      scrollListRef.current?.scrollBy({ top: 140, behavior: 'smooth' });
                    }}
                    className="absolute right-5 bottom-1.5 w-6 h-6 rounded-full flex items-center justify-center transition-opacity hover:opacity-90"
                    style={{
                      backgroundColor: palette.scrollCueBg,
                      color: palette.scrollCueFg,
                    }}
                  >
                    <ChevronDown size={15} />
                  </button>
                )}
              </div>
            )}

            {/* Pinned Footer */}
            <div className="shrink-0 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-2.5">
              {!isAppScope && !isWhatsAppScope && !googleConnected && (
                <p
                  className="text-[12px] text-center leading-snug px-1"
                  style={{ color: palette.mutedText }}
                >
                  {isGmailScope
                    ? 'Ao permitir, o login do Google será aberto uma vez para aplicar no seu Gmail.'
                    : 'Ao permitir, o login do Google será aberto uma vez para aplicar no seu Google Calendar.'}
                </p>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-[14px] px-3.5 py-2.5 text-[12px] leading-snug flex items-start gap-2 border"
                  style={{
                    backgroundColor: palette.errorBg,
                    borderColor: palette.errorBorder,
                    color: palette.errorFg,
                  }}
                >
                  <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* 2-Column Side-by-Side Pill Row */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={executing}
                  onClick={onDecline}
                  className="min-h-[46px] px-4 rounded-full border text-[15px] font-semibold flex items-center justify-center transition-colors active:scale-[0.98] disabled:opacity-50"
                  style={{
                    backgroundColor: 'transparent',
                    borderColor: palette.outlineBorder,
                    color: palette.outlineFg,
                  }}
                >
                  Recusar
                </button>

                <button
                  type="button"
                  disabled={executing}
                  onClick={onAllowOnce}
                  className="min-h-[46px] px-4 rounded-full text-[15px] font-semibold flex items-center justify-center gap-2 transition-opacity active:scale-[0.98] disabled:opacity-60"
                  style={{
                    backgroundColor: palette.primaryBg,
                    color: palette.primaryFg,
                  }}
                >
                  {executing ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      {primaryLabel}
                    </>
                  ) : (
                    primaryLabel
                  )}
                </button>
              </div>

              {descriptor.canAlwaysAllow && (
                <button
                  type="button"
                  disabled={executing}
                  onClick={onAlwaysAllow}
                  className="w-full py-1 text-[12.5px] font-medium text-center transition-opacity hover:opacity-85 disabled:opacity-50"
                  style={{ color: palette.mutedText }}
                >
                  {alwaysAllowLabel}
                </button>
              )}

              <p
                className="text-[11.5px] text-center leading-snug"
                style={{ color: palette.mutedText }}
              >
                Revise cada ação com atenção antes de aprovar.
              </p>
            </div>
          </motion.div>
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
