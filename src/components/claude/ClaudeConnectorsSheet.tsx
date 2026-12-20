import { ORION_FAST_TRANSITION, ORION_SHEET_TRANSITION } from '../MotionPrimitives';
import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  Check,
  Navigation,
  Plug,
  Plus,
} from 'lucide-react';
const IOS26_TOGGLE_SPRING = {
  type: 'spring' as const,
  stiffness: 310,
  damping: 27,
  mass: 1,
};

export const CLAUDE_CONNECTOR_SUGGESTIONS_STORAGE_KEY = 'meta_claude_connector_suggestions_v1';

export interface ClaudeConnectorsSheetProps {
  open: boolean;
  isDarkMode: boolean;
  googleCalendarConnected: boolean;
  googleEventsCount?: number;
  gmailConnected?: boolean;
  whatsappConnected?: boolean;
  pendingMcpApprovals?: number;
  onClose: () => void;
  onOpenCalendarConnect: () => void;
  onOpenGmailConnect?: () => void;
  onOpenWhatsAppConnect?: () => void;
  onOpenMcpTab?: () => void;
}

function readStoredSuggestionsPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(CLAUDE_CONNECTOR_SUGGESTIONS_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

const ClaudeBlueSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}> = ({ checked, onChange, ariaLabel }) => {
  const prefersReducedMotion = useReducedMotion();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className="relative w-[52px] h-[30px] p-[3px] rounded-full shrink-0 flex items-center transition-colors active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{
        backgroundColor: checked
          ? 'var(--glass-accent, #3B82F6)'
          : 'var(--glass-surface, rgba(130, 128, 122, 0.34))',
        border: '1px solid var(--glass-rim-side, rgba(255, 255, 255, 0.14))',
        boxShadow:
          'inset 0 1px 1px var(--glass-specular, rgba(255, 255, 255, 0.22)), inset 0 -1px 0 rgba(0, 0, 0, 0.14)',
      }}
    >
      <motion.span
        animate={{ x: checked ? 22 : 0 }}
        transition={prefersReducedMotion ? { duration: 0.04 } : IOS26_TOGGLE_SPRING}
        className="block w-[22px] h-[22px] rounded-full bg-white/95"
        style={{
          boxShadow:
            'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 2px 6px rgba(0, 0, 0, 0.24)',
          willChange: 'transform',
        }}
      />
    </button>
  );
};

const GoogleCalendarAppTile: React.FC = () => (
  <span
    className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0"
    style={{ backgroundColor: 'rgba(66, 133, 244, 0.16)' }}
    aria-hidden="true"
  >
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <rect x="3.5" y="4.5" width="17" height="16" rx="3.2" fill="#2563EB" />
      <rect x="6.5" y="8.5" width="11" height="9" rx="1.6" fill="#FFFFFF" />
      <path d="M9.7 15.4V11.1H8.4V10.1H10.9V15.4H9.7Z" fill="#2563EB" />
      <path
        d="M12.4 15.4V14.5L14.2 12.8C14.6 12.4 14.8 12.1 14.8 11.7C14.8 11.3 14.5 11 14 11C13.5 11 13.2 11.3 13.1 11.7H12.1C12.2 10.7 12.9 10.1 14.1 10.1C15.2 10.1 15.9 10.7 15.9 11.6C15.9 12.3 15.5 12.8 14.8 13.4L13.7 14.4H16V15.4H12.4Z"
        fill="#EA4335"
      />
    </svg>
  </span>
);

const GmailAppTile: React.FC = () => (
  <span
    className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0"
    style={{ backgroundColor: 'rgba(234, 67, 53, 0.14)' }}
    aria-hidden="true"
  >
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path
        d="M4 7.2C4 6 5 5 6.2 5H17.8C19 5 20 6 20 7.2V16.8C20 18 19 19 17.8 19H6.2C5 19 4 18 4 16.8V7.2Z"
        fill="#1F1F1D"
      />
      <path
        d="M4.5 7.5L12 13L19.5 7.5"
        stroke="#EA4335"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M5 7V17" stroke="#4285F4" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M19 7V17" stroke="#34A853" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  </span>
);

const WhatsAppAppTile: React.FC = () => (
  <span
    className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0"
    style={{ backgroundColor: 'rgba(37, 211, 102, 0.16)' }}
    aria-hidden="true"
  >
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 4.2C7.7 4.2 4.2 7.6 4.2 11.9C4.2 13.4 4.6 14.8 5.4 16L4.4 19.6L8.1 18.6C9.3 19.3 10.6 19.6 12 19.6C16.3 19.6 19.8 16.2 19.8 11.9C19.8 7.6 16.3 4.2 12 4.2Z"
        stroke="#25D366"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="M9.6 9.3C9.9 10.6 11 12.1 12.6 13C13.1 13.3 13.6 13.1 13.9 12.7L14.4 12.2C14.6 12 14.9 12 15.2 12.2L16.1 12.8C16.4 13 16.4 13.5 16.2 13.8C15.7 14.4 14.9 14.8 14.1 14.7C11.5 14.4 9 12 8.4 9.5C8.2 8.7 8.6 7.9 9.2 7.5C9.5 7.3 9.9 7.4 10.1 7.7L10.6 8.6C10.8 8.9 10.7 9.2 10.4 9.4L9.6 9.3Z"
        fill="#25D366"
      />
    </svg>
  </span>
);

const NotionAppTile: React.FC<{ isDarkMode: boolean }> = ({ isDarkMode }) => (
  <span
    className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0 font-serif font-bold text-[15px]"
    style={{
      backgroundColor: isDarkMode ? '#272725' : '#EFECE6',
      color: isDarkMode ? '#F2F0EA' : '#1C1917',
    }}
    aria-hidden="true"
  >
    N
  </span>
);

const GitHubAppTile: React.FC<{ isDarkMode: boolean }> = ({ isDarkMode }) => (
  <span
    className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0"
    style={{
      backgroundColor: isDarkMode ? '#272725' : '#EFECE6',
      color: isDarkMode ? '#F2F0EA' : '#1C1917',
    }}
    aria-hidden="true"
  >
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.48 2 2 6.58 2 12.23C2 16.75 4.87 20.58 8.84 21.94C9.34 22.03 9.52 21.72 9.52 21.45C9.52 21.21 9.51 20.41 9.51 19.56C6.73 20.18 6.14 18.35 6.14 18.35C5.68 17.17 5.03 16.86 5.03 16.86C4.12 16.22 5.1 16.24 5.1 16.24C6.1 16.31 6.63 17.3 6.63 17.3C7.52 18.87 8.97 18.42 9.54 18.15C9.63 17.49 9.89 17.04 10.18 16.78C7.96 16.52 5.62 15.64 5.62 11.71C5.62 10.59 6.01 9.67 6.65 8.95C6.55 8.69 6.2 7.65 6.75 6.24C6.75 6.24 7.59 5.96 9.5 7.29C10.3 7.06 11.15 6.95 12 6.95C12.85 6.95 13.7 7.06 14.5 7.29C16.41 5.96 17.25 6.24 17.25 6.24C17.8 7.65 17.45 8.69 17.35 8.95C17.99 9.67 18.38 10.59 18.38 11.71C18.38 15.65 16.04 16.52 13.81 16.77C14.17 17.09 14.49 17.72 14.49 18.69C14.49 20.08 14.48 21.19 14.48 21.45C14.48 21.72 14.66 22.04 15.17 21.94C19.13 20.58 22 16.75 22 12.23C22 6.58 17.52 2 12 2Z" />
    </svg>
  </span>
);

const DriveAppTile: React.FC = () => (
  <span
    className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0"
    style={{ backgroundColor: 'rgba(52, 168, 83, 0.14)' }}
    aria-hidden="true"
  >
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
      <path d="M9.2 4.5H14.8L20.5 14.5H14.9L9.2 4.5Z" fill="#FBBC04" />
      <path d="M3.5 14.5L9.2 4.5L12 9.4L6.3 19.5L3.5 14.5Z" fill="#34A853" />
      <path d="M6.3 19.5L9.1 14.5H20.5L17.7 19.5H6.3Z" fill="#4285F4" />
    </svg>
  </span>
);

const ClaudeConnectorsSheetComponent: React.FC<ClaudeConnectorsSheetProps> = ({
  open,
  isDarkMode,
  googleCalendarConnected,
  googleEventsCount,
  gmailConnected,
  whatsappConnected = false,
  pendingMcpApprovals = 0,
  onClose,
  onOpenCalendarConnect,
  onOpenGmailConnect,
  onOpenWhatsAppConnect,
  onOpenMcpTab,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [suggestionsEnabled, setSuggestionsEnabled] = useState<boolean>(() =>
    readStoredSuggestionsPref(),
  );
  const [locationGranted, setLocationGranted] = useState<boolean>(false);
  const [directoryHint, setDirectoryHint] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setDirectoryHint(null);
      return;
    }
    if (typeof navigator !== 'undefined' && 'permissions' in navigator) {
      void navigator.permissions
        .query({ name: 'geolocation' as PermissionName })
        .then((res) => {
          setLocationGranted(res.state === 'granted');
        })
        .catch(() => {
          // Ignore unsupported Permissions API
        });
    }
  }, [open]);

  const handleToggleSuggestions = (next: boolean) => {
    setSuggestionsEnabled(next);
    try {
      window.localStorage.setItem(CLAUDE_CONNECTOR_SUGGESTIONS_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage errors
    }
  };

  const handleRequestLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setDirectoryHint('Geolocalização indisponível neste navegador.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      () => {
        setLocationGranted(true);
        setDirectoryHint('Acesso à localização confirmado neste dispositivo.');
      },
      () => {
        setDirectoryHint(
          'Ative a permissão de localização nas configurações do sistema ou navegador.',
        );
      },
      { timeout: 5000 },
    );
  };

  // Full-screen sheets must cover the chat beneath even when the theme's
  // surface token is translucent. Fading the entire sheet exposed both sets
  // of text during navigation, so composite it over the opaque outer canvas.
  const sheetBg = 'linear-gradient(var(--claude-sheet-bg, var(--bg-app)), var(--claude-sheet-bg, var(--bg-app))), var(--bg-outer, #171716)';
  const cardBg = isDarkMode
    ? 'var(--glass-surface, var(--claude-settings-card, #1C1C1A))'
    : 'var(--glass-surface, var(--claude-settings-card, #FFFFFF))';
  const borderCol = isDarkMode
    ? 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.08)))'
    : 'var(--glass-rim-side, var(--claude-border, rgba(28, 25, 23, 0.08)))';
  const glassCardShadow =
    'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.10)), var(--glass-shadow, 0 4px 16px rgba(0, 0, 0, 0.08))';
  const circleBtnBg = isDarkMode
    ? 'var(--glass-surface, #1E1E1C)'
    : 'var(--glass-surface, #E9E6DF)';
  const primaryText = isDarkMode ? 'var(--text-primary, #F2F0EA)' : 'var(--text-primary, #1C1917)';
  const secondaryText = isDarkMode
    ? 'var(--text-secondary, #9E9A92)'
    : 'var(--text-secondary, #6B655E)';
  const effectiveGmailActive = gmailConnected ?? googleCalendarConnected;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Conectores"
          initial={prefersReducedMotion ? false : { x: 32 }}
          animate={{ x: 0 }}
          exit={prefersReducedMotion ? undefined : { x: 32 }}
          transition={
            prefersReducedMotion ? { duration: 0 } : ORION_SHEET_TRANSITION
          }
          className="fixed inset-0 z-50 flex flex-col overflow-hidden"
          style={{
            background: sheetBg,
            color: primaryText,
          }}
        >
          {/* Top Bar (00:45-00:47, 01:11) */}
          <header className="px-4 pt-[max(0.9rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Voltar"
                className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: circleBtnBg,
                  color: primaryText,
                  border: `1px solid ${borderCol}`,
                  boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.14))',
                }}
              >
                <ArrowLeft size={19} strokeWidth={1.9} />
              </button>
              <h1 className="text-[19px] font-semibold tracking-[-0.015em] truncate">
                Conectores
              </h1>
            </div>

            <button
              type="button"
              onClick={() => {
                if (onOpenMcpTab) {
                  onClose();
                  onOpenMcpTab();
                } else {
                  setDirectoryHint(
                    'Abra o Servidor MCP para conectar novas ferramentas externas com segurança HITL.',
                  );
                }
              }}
              aria-label="Adicionar conector MCP"
              title="Adicionar conector via Servidor MCP"
              className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-[0.97]"
              style={{
                backgroundColor: circleBtnBg,
                color: primaryText,
                border: `1px solid ${borderCol}`,
                boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.14))',
              }}
            >
              <Plus size={20} strokeWidth={1.9} />
            </button>
          </header>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto no-scrollbar px-4 pb-[max(1.75rem,env(safe-area-inset-bottom))] space-y-4 max-w-[640px] w-full mx-auto">
            {directoryHint && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={ORION_FAST_TRANSITION}
                className="rounded-[14px] px-3.5 py-2.5 text-[13px] flex items-center justify-between gap-3 border"
                style={{
                  backgroundColor: 'var(--glass-accent-soft, rgba(59, 130, 246, 0.12))',
                  borderColor: 'var(--glass-accent, rgba(59, 130, 246, 0.28))',
                  color: primaryText,
                }}
              >
                <span>{directoryHint}</span>
                {onOpenMcpTab && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenMcpTab();
                    }}
                    className="font-semibold shrink-0"
                    style={{ color: 'var(--glass-accent, #3B82F6)' }}
                  >
                    Abrir MCP
                  </button>
                )}
              </motion.div>
            )}

            {/* Card 1: Sugestões de conectores (00:47) */}
            <div
              className="rounded-[18px] p-4 border space-y-1.5 meta-glass-surface"
              style={{
                backgroundColor: cardBg,
                borderColor: borderCol,
                boxShadow: glassCardShadow,
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15.5px] font-medium">Sugestões de conectores</span>
                <ClaudeBlueSwitch
                  checked={suggestionsEnabled}
                  onChange={handleToggleSuggestions}
                  ariaLabel="Sugestões de conectores"
                />
              </div>
              <p className="text-[13.5px] leading-snug pr-8" style={{ color: secondaryText }}>
                O Orion vai ajudar você a encontrar conectores disponíveis no diretório de
                conectores.
              </p>
            </div>

            {/* Section: Neste dispositivo (00:47) */}
            <section aria-label="Neste dispositivo" className="space-y-2 pt-1">
              <h2 className="px-1 text-[13.5px] font-medium" style={{ color: secondaryText }}>
                Neste dispositivo
              </h2>

              <div
                className="rounded-[18px] border overflow-hidden meta-glass-surface"
                style={{
                  backgroundColor: cardBg,
                  borderColor: borderCol,
                  boxShadow: glassCardShadow,
                }}
              >
                {/* Localização */}
                <div className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <Navigation
                      size={19}
                      strokeWidth={1.75}
                      className="mt-1 shrink-0"
                      style={{ color: secondaryText }}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[15.5px] font-medium leading-snug">Localização</p>
                      <p className="text-[13px] leading-snug" style={{ color: secondaryText }}>
                        Para permitir o acesso à sua localização, ative a permissão nas
                        configurações do sistema.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRequestLocation}
                    className="shrink-0 flex items-center gap-1 text-[13.5px] font-normal transition-opacity active:opacity-75"
                    style={{ color: locationGranted ? 'var(--glass-accent, #3B82F6)' : secondaryText }}
                  >
                    {locationGranted ? (
                      <>
                        <Check size={14} />
                        <span>Ativo</span>
                      </>
                    ) : (
                      <>
                        <span>Configurações</span>
                        <ArrowUpRight size={15} />
                      </>
                    )}
                  </button>
                </div>

                <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                {/* Calendário */}
                <div className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <Calendar
                      size={19}
                      strokeWidth={1.75}
                      className="mt-1 shrink-0"
                      style={{ color: secondaryText }}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-[15.5px] font-medium leading-snug">Calendário</p>
                      <p className="text-[13px] leading-snug" style={{ color: secondaryText }}>
                        Para permitir o acesso ao seu calendário, ative a permissão nas
                        configurações do sistema.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenCalendarConnect();
                    }}
                    className="shrink-0 flex items-center gap-1 text-[13.5px] font-normal transition-opacity active:opacity-75"
                    style={{ color: googleCalendarConnected ? 'var(--glass-accent, #3B82F6)' : secondaryText }}
                  >
                    <span>Configurações</span>
                    <ArrowUpRight size={15} />
                  </button>
                </div>
              </div>
            </section>

            {/* Integrations List Card (00:47 & 01:11) */}
            <section aria-label="Integrações e diretório" className="pt-1">
              <div
                className="rounded-[18px] border overflow-hidden meta-glass-surface"
                style={{
                  backgroundColor: cardBg,
                  borderColor: borderCol,
                  boxShadow: glassCardShadow,
                }}
              >
                {/* Gmail */}
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenGmailConnect) {
                      onOpenGmailConnect();
                    } else {
                      onOpenCalendarConnect();
                    }
                  }}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                >
                  <span className="flex items-center gap-3.5 min-w-0">
                    <GmailAppTile />
                    <span className="text-[15.5px] font-medium truncate">Gmail</span>
                  </span>
                  {effectiveGmailActive ? (
                    <span
                      className="text-[14px] font-semibold tabular-nums shrink-0"
                      style={{ color: 'var(--glass-accent, #3B82F6)' }}
                    >
                      Ativo
                    </span>
                  ) : (
                    <span
                      className="flex items-center gap-1 text-[13.5px] shrink-0"
                      style={{ color: secondaryText }}
                    >
                      <span>Conectar</span>
                      <ArrowUpRight size={15} />
                    </span>
                  )}
                </button>

                <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                {/* Google Calendar */}
                <button
                  type="button"
                  onClick={() => onOpenCalendarConnect()}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                >
                  <span className="flex items-center gap-3.5 min-w-0">
                    <GoogleCalendarAppTile />
                    <span className="text-[15.5px] font-medium truncate">Google Calendar</span>
                  </span>
                  {googleCalendarConnected ? (
                    <span
                      className="text-[14px] font-semibold tabular-nums shrink-0"
                      style={{ color: 'var(--glass-accent, #3B82F6)' }}
                    >
                      {typeof googleEventsCount === 'number' && googleEventsCount > 0
                        ? googleEventsCount
                        : 'Conectado'}
                    </span>
                  ) : (
                    <span
                      className="flex items-center gap-1 text-[13.5px] shrink-0"
                      style={{ color: secondaryText }}
                    >
                      <span>Conectar</span>
                      <ArrowUpRight size={15} />
                    </span>
                  )}
                </button>

                <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                {/* WhatsApp */}
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenWhatsAppConnect) {
                      onOpenWhatsAppConnect();
                    } else {
                      setDirectoryHint('Abra uma conversa no Chat para vincular o WhatsApp via QR.');
                    }
                  }}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                >
                  <span className="flex items-center gap-3.5 min-w-0">
                    <WhatsAppAppTile />
                    <span className="text-[15.5px] font-medium truncate">WhatsApp</span>
                  </span>
                  {whatsappConnected ? (
                    <span
                      className="text-[14px] font-semibold tabular-nums shrink-0"
                      style={{ color: 'var(--glass-accent, #3B82F6)' }}
                    >
                      Conectado
                    </span>
                  ) : (
                    <span
                      className="flex items-center gap-1 text-[13.5px] shrink-0"
                      style={{ color: secondaryText }}
                    >
                      <span>Conectar</span>
                      <ArrowUpRight size={15} />
                    </span>
                  )}
                </button>

                <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                {/* Servidor MCP */}
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenMcpTab) {
                      onClose();
                      onOpenMcpTab();
                    }
                  }}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                >
                  <span className="flex items-center gap-3.5 min-w-0">
                    <span
                      className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'rgba(217, 119, 87, 0.16)',
                        color: '#D97757',
                      }}
                    >
                      <Plug size={18} strokeWidth={1.9} />
                    </span>
                    <span className="text-[15.5px] font-medium truncate">Servidor MCP</span>
                  </span>
                  <span
                    className="text-[14px] font-semibold tabular-nums shrink-0"
                    style={{ color: 'var(--glass-accent, #3B82F6)' }}
                  >
                    {pendingMcpApprovals > 0
                      ? `${pendingMcpApprovals} ${pendingMcpApprovals === 1 ? 'pendente' : 'pendentes'}`
                      : 'Configurar'}
                  </span>
                </button>

                <div className="h-px w-full" style={{ backgroundColor: borderCol }} />

                {/* Directory Items: Notion, GitHub, Google Drive */}
                {(
                  [
                    {
                      id: 'notion',
                      name: 'Notion',
                      tile: <NotionAppTile isDarkMode={isDarkMode} />,
                      status: 'Conectar',
                    },
                    {
                      id: 'github',
                      name: 'GitHub',
                      tile: <GitHubAppTile isDarkMode={isDarkMode} />,
                      status: 'Via MCP',
                    },
                    {
                      id: 'gdrive',
                      name: 'Google Drive',
                      tile: <DriveAppTile />,
                      status: 'Conectar',
                    },
                  ] as const
                ).map((item, idx) => (
                  <React.Fragment key={item.id}>
                    {idx > 0 && <div className="h-px w-full" style={{ backgroundColor: borderCol }} />}
                    <button
                      type="button"
                      onClick={() =>
                        setDirectoryHint(
                          `${item.name} pode ser vinculado através do Servidor MCP do META.`,
                        )
                      }
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors active:opacity-80"
                    >
                      <span className="flex items-center gap-3.5 min-w-0">
                        {item.tile}
                        <span className="text-[15.5px] font-medium truncate">{item.name}</span>
                      </span>
                      <span
                        className="flex items-center gap-1 text-[13.5px] shrink-0"
                        style={{ color: secondaryText }}
                      >
                        <span>{item.status}</span>
                        <ArrowUpRight size={15} />
                      </span>
                    </button>
                  </React.Fragment>
                ))}
              </div>
            </section>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const ClaudeConnectorsSheet = React.memo(ClaudeConnectorsSheetComponent);
ClaudeConnectorsSheet.displayName = 'ClaudeConnectorsSheet';
