import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Loader2,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { AppMutationOperation, AppState, ChatActionPayload } from '../types/meta';
import { buildCalendarPermissionDescriptor } from '../utils/orionMemoryHelpers';
import { buildAppPermissionDescriptor } from '../utils/orionAppActions';
import { META_EASE, SPRING_SHEET, SmoothCollapse } from './MotionPrimitives';

interface OrionPermissionModalProps {
  open: boolean;
  action: ChatActionPayload | null;
  appOperations?: AppMutationOperation[] | null;
  appState?: AppState;
  todayStr?: string;
  googleConnected: boolean;
  isDarkMode?: boolean;
  executing: boolean;
  errorMessage: string | null;
  onAllowOnce: () => void;
  onAlwaysAllow: () => void;
  onDecline: () => void;
}

interface UnifiedPermissionDescriptor {
  scope: 'calendar' | 'app';
  headline: string;
  targetPill: string;
  isDestructive: boolean;
  canAlwaysAllow: boolean;
  details: {
    actionLabel: string;
    title: string;
    subtitle: string;
    isDelete: boolean;
  }[];
}

/**
 * Pixel-faithful Claude tool-permission modal (Dark & Light UI) for both
 * META app actions (delete, edit, reorganize) and Google Calendar actions.
 */
export const OrionPermissionModal: React.FC<OrionPermissionModalProps> = ({
  open,
  action,
  appOperations,
  appState,
  todayStr,
  googleConnected,
  isDarkMode = true,
  executing,
  errorMessage,
  onAllowOnce,
  onAlwaysAllow,
  onDecline,
}) => {
  const [showDetails, setShowDetails] = useState(false);

  useEffect(() => {
    if (open) {
      setShowDetails(false);
    }
  }, [open, action, appOperations]);

  let descriptor: UnifiedPermissionDescriptor | null = null;
  if (open) {
    if (appOperations && appOperations.length > 0 && appState && todayStr) {
      const appDesc = buildAppPermissionDescriptor(appOperations, appState, todayStr);
      if (appDesc) {
        descriptor = appDesc;
      }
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

  const isAppScope = descriptor?.scope === 'app';

  // Exact Claude visual palette (Dark matte charcoal + Light crisp white)
  const palette = isDarkMode
    ? {
        backdrop: 'rgba(0, 0, 0, 0.72)',
        cardBg: '#131312',
        cardBorder: '#262624',
        cardText: '#F3F3EF',
        cardShadow: '0 28px 68px rgba(0, 0, 0, 0.68)',
        iconBg: '#242422',
        iconBorder: '#32322F',
        iconColor: '#F2F2EE',
        pillBg: '#0F0F0E',
        pillBorder: '#2A2A27',
        pillText: '#F1F1ED',
        mutedText: '#B4B4AE',
        detailsBg: '#0F0F0E',
        detailsBorder: '#282825',
        detailRowBg: '#1A1A18',
        detailTitle: '#F3F3EF',
        detailSub: '#A1A19B',
        deleteBadgeBg: '#3A1F1E',
        deleteBadgeFg: '#F49790',
        safeBadgeBg: '#1C3028',
        safeBadgeFg: '#7AD3AE',
        primaryBg: '#FFFFFF',
        primaryFg: '#131312',
        outlineBorder: '#343431',
        outlineFg: '#F3F3EF',
        stopBg: '#1C1C1A',
        stopBorder: '#333330',
        stopFg: '#ECECE7',
        errorBg: '#2E1B1A',
        errorBorder: '#5C2C29',
        errorFg: '#F6A59E',
      }
    : {
        backdrop: 'rgba(28, 25, 23, 0.44)',
        cardBg: '#FFFFFF',
        cardBorder: '#E5E2DA',
        cardText: '#1C1917',
        cardShadow: '0 24px 60px rgba(28, 25, 23, 0.18)',
        iconBg: '#F3F2EE',
        iconBorder: '#E4E1D9',
        iconColor: '#1C1917',
        pillBg: '#F7F6F2',
        pillBorder: '#E6E3DC',
        pillText: '#1C1917',
        mutedText: '#67625A',
        detailsBg: '#FAF8F5',
        detailsBorder: '#E7E4DC',
        detailRowBg: '#FFFFFF',
        detailTitle: '#1C1917',
        detailSub: '#67625A',
        deleteBadgeBg: '#FCECEB',
        deleteBadgeFg: '#B83A33',
        safeBadgeBg: '#E8F3EE',
        safeBadgeFg: '#1F6349',
        primaryBg: '#1C1917',
        primaryFg: '#FFFFFF',
        outlineBorder: '#DAD7CE',
        outlineFg: '#1C1917',
        stopBg: '#F5F4F0',
        stopBorder: '#DFDCD3',
        stopFg: '#292524',
        errorBg: '#FCECEB',
        errorBorder: '#F1C5C1',
        errorFg: '#B83A33',
      };

  const primaryLabel = executing
    ? isAppScope
      ? 'Aplicando no META…'
      : 'Aplicando no Google Calendar…'
    : isAppScope || googleConnected
      ? 'Permitir uma vez'
      : 'Conectar Google e permitir uma vez';

  const alwaysAllowLabel = isAppScope
    ? 'Sempre permitir para o META'
    : 'Sempre permitir para Google Calendar';

  return (
    <AnimatePresence>
      {descriptor && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={descriptor.headline}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3, ease: META_EASE }}
          className="fixed inset-0 z-50 flex items-center justify-center p-5 backdrop-blur-[4px]"
          style={{ backgroundColor: palette.backdrop }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !executing) onDecline();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={SPRING_SHEET}
            className="w-full max-w-[364px] rounded-[30px] px-6 pt-8 pb-5 border space-y-5"
            style={{
              backgroundColor: palette.cardBg,
              borderColor: palette.cardBorder,
              color: palette.cardText,
              boxShadow: palette.cardShadow,
            }}
          >
            {/* Top Centered Squircle Icon Badge + Bold Centered Headline (Exact Claude layout) */}
            <div className="flex flex-col items-center text-center space-y-5">
              <div
                className="w-[50px] h-[50px] rounded-[15px] flex items-center justify-center border"
                style={{
                  backgroundColor: palette.iconBg,
                  borderColor: palette.iconBorder,
                  color: palette.iconColor,
                }}
                aria-hidden="true"
              >
                {descriptor.isDestructive ? (
                  <Trash2 size={22} strokeWidth={1.85} />
                ) : isAppScope ? (
                  <SlidersHorizontal size={22} strokeWidth={1.85} />
                ) : (
                  <Calendar size={22} strokeWidth={1.85} />
                )}
              </div>

              <h2 className="text-[22px] font-semibold leading-[1.28] tracking-[-0.018em] text-balance px-1">
                {descriptor.headline}
              </h2>
            </div>

            {/* Target Domain / Scope Box */}
            <div
              className="w-full rounded-[15px] px-4 py-3.5 border text-center text-[15.5px] font-medium truncate"
              style={{
                backgroundColor: palette.pillBg,
                borderColor: palette.pillBorder,
                color: palette.pillText,
              }}
              title={descriptor.targetPill}
            >
              {descriptor.targetPill}
            </div>

            {/* Collapsible "Mostrar detalhes" toggle */}
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setShowDetails((v) => !v)}
                aria-expanded={showDetails}
                className="w-full flex items-center justify-center gap-1.5 text-[15px] font-medium py-0.5 transition-opacity hover:opacity-85"
                style={{ color: palette.mutedText }}
              >
                <span>Mostrar detalhes</span>
                {showDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>

              <SmoothCollapse open={showDetails}>
                <div
                  className="rounded-[16px] p-3 border space-y-2 max-h-[185px] overflow-y-auto"
                  style={{
                    backgroundColor: palette.detailsBg,
                    borderColor: palette.detailsBorder,
                  }}
                >
                  {descriptor.details.map((item, idx) => (
                    <div
                      key={`${item.title}-${idx}`}
                      className="rounded-[12px] px-3 py-2 text-left space-y-0.5 border"
                      style={{
                        backgroundColor: palette.detailRowBg,
                        borderColor: isDarkMode ? 'transparent' : palette.detailsBorder,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-[13px] font-semibold truncate"
                          style={{ color: palette.detailTitle }}
                        >
                          {item.title}
                        </span>
                        <span
                          className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full shrink-0"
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
                      <p className="text-[11.5px] leading-snug" style={{ color: palette.detailSub }}>
                        {item.subtitle}
                      </p>
                    </div>
                  ))}
                </div>
              </SmoothCollapse>
            </div>

            {!isAppScope && !googleConnected && (
              <p
                className="text-[12px] text-center leading-snug px-2"
                style={{ color: palette.mutedText }}
              >
                Ao permitir, o login do Google será aberto uma vez para aplicar no seu Google Calendar.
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

            {/* Exact Claude 3-Button Stacked Pill Group */}
            <div className="space-y-3 pt-1">
              <button
                type="button"
                disabled={executing}
                onClick={onAllowOnce}
                className="w-full min-h-[52px] px-4 rounded-full text-[16px] font-semibold flex items-center justify-center gap-2 transition-opacity active:scale-[0.99] disabled:opacity-60"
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

              <button
                type="button"
                disabled={executing}
                onClick={onAlwaysAllow}
                className="w-full min-h-[52px] px-4 rounded-full border text-[15.5px] font-semibold flex items-center justify-center transition-colors active:scale-[0.99] disabled:opacity-50"
                style={{
                  backgroundColor: 'transparent',
                  borderColor: palette.outlineBorder,
                  color: palette.outlineFg,
                }}
              >
                {alwaysAllowLabel}
              </button>

              <button
                type="button"
                disabled={executing}
                onClick={onDecline}
                className="w-full min-h-[52px] px-4 rounded-full border text-[15.5px] font-semibold flex items-center justify-center transition-colors active:scale-[0.99] disabled:opacity-50"
                style={{
                  backgroundColor: 'transparent',
                  borderColor: palette.outlineBorder,
                  color: palette.outlineFg,
                }}
              >
                Recusar
              </button>
            </div>

            {/* Bottom-right circular stop button (Claude signature) */}
            <div className="flex justify-end pt-0.5">
              <button
                type="button"
                disabled={executing}
                onClick={onDecline}
                aria-label="Cancelar solicitação"
                className="w-10 h-10 rounded-full border flex items-center justify-center transition-transform active:scale-95 disabled:opacity-50"
                style={{
                  backgroundColor: palette.stopBg,
                  borderColor: palette.stopBorder,
                  color: palette.stopFg,
                }}
              >
                <span
                  className="w-3 h-3 rounded-[2.5px] border-[1.8px]"
                  style={{ borderColor: 'currentColor' }}
                  aria-hidden="true"
                />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
