import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  Brain,
  Check,
  ChevronRight,
  Globe,
  Loader2,
  Search,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type { OrionTraceStep } from '../types/meta';
import { BottomSheetModal, SmoothCollapse } from './MotionPrimitives';

const RESTRAINED_REVEAL_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

/**
 * Validates external URLs strictly to `http:` or `https:` schemes (R4-SEC-13).
 * Blocks `javascript:`, `data:`, `vbscript:`, `file:`, custom schemes, and embedded credentials.
 */
export function sanitizeExternalHttpUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Orion 3-dot animated indicator (accent colored in light, dark, and Liquid Glass themes).
 */
export const ClaudeDots: React.FC<{ active?: boolean }> = ({ active = true }) => (
  <span className="inline-flex items-center gap-[3px] shrink-0" aria-hidden="true">
    {[0, 1, 2].map((idx) => (
      <span
        key={idx}
        className={`w-[4.5px] h-[4.5px] rounded-full ${active ? 'claude-dot' : ''}`}
        style={{
          backgroundColor: 'var(--accent)',
          opacity: active ? undefined : 0.72,
          animationDelay: active ? `${idx * 180}ms` : undefined,
        }}
      />
    ))}
  </span>
);

const IconStatusOverlay: React.FC<{ statusBadge?: 'warning' | 'connected' | 'none' }> = ({
  statusBadge = 'none',
}) => {
  if (statusBadge === 'none') return null;
  const isWarning = statusBadge === 'warning';
  return (
    <span
      className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full flex items-center justify-center border-2"
      style={{
        backgroundColor: isWarning ? '#D99B26' : '#1E7F5C',
        borderColor: 'var(--bg-card)',
        color: isWarning ? '#1C1917' : '#FFFFFF',
      }}
    >
      {isWarning ? <AlertCircle size={10} strokeWidth={2.8} /> : <Check size={10} strokeWidth={3} />}
    </span>
  );
};

export const GoogleCalendarIconBadge: React.FC<{
  size?: number;
  statusBadge?: 'warning' | 'connected' | 'none';
}> = ({ size = 38, statusBadge = 'none' }) => (
  <span className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }} aria-hidden="true">
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className="rounded-[10px] shadow-xs">
      <rect width="36" height="36" rx="9" fill="#FFFFFF" />
      <path d="M9 10C9 8.89543 9.89543 8 11 8H25C26.1046 8 27 8.89543 27 10V13H9V10Z" fill="#4285F4" />
      <path d="M9 13H13V23H9V13Z" fill="#4285F4" />
      <path d="M23 13H27V23H23V13Z" fill="#FBBC04" />
      <path d="M13 23H23V27H13V23Z" fill="#34A853" />
      <path d="M9 23H13V27H11C9.89543 27 9 26.1046 9 25V23Z" fill="#188038" />
      <path d="M23 23H27L23 27V23Z" fill="#EA4335" />
      <rect x="13" y="13" width="10" height="10" fill="#FFFFFF" />
      <text x="18" y="20.6" textAnchor="middle" fill="#1A73E8" fontSize="8.5" fontWeight="700" fontFamily="system-ui, -apple-system, sans-serif">
        31
      </text>
    </svg>
    <IconStatusOverlay statusBadge={statusBadge} />
  </span>
);

export const GmailIconBadge: React.FC<{
  size?: number;
  statusBadge?: 'warning' | 'connected' | 'none';
}> = ({ size = 38, statusBadge = 'none' }) => (
  <span className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }} aria-hidden="true">
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className="rounded-[10px] shadow-xs">
      <rect width="36" height="36" rx="9" fill="#FFFFFF" />
      <path d="M8 13.5V25C8 25.8 8.7 26.5 9.5 26.5H12.5V17.5L8 13.5Z" fill="#4285F4" />
      <path d="M28 13.5V25C28 25.8 27.3 26.5 26.5 26.5H23.5V17.5L28 13.5Z" fill="#34A853" />
      <path d="M23.5 17.5V11L18 15.2L12.5 11V17.5L18 21.7L23.5 17.5Z" fill="#EA4335" />
      <path d="M8 13.5L12.5 17.5V11L10.3 9.4C9 8.4 8 9.2 8 10.8V13.5Z" fill="#C5221F" />
      <path d="M28 13.5L23.5 17.5V11L25.7 9.4C27 8.4 28 9.2 28 10.8V13.5Z" fill="#FBBC04" />
    </svg>
    <IconStatusOverlay statusBadge={statusBadge} />
  </span>
);

export const WhatsAppIconBadge: React.FC<{
  size?: number;
  statusBadge?: 'warning' | 'connected' | 'none';
}> = ({ size = 38, statusBadge = 'none' }) => (
  <span className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }} aria-hidden="true">
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className="rounded-[10px] shadow-xs">
      <rect width="36" height="36" rx="9" fill="#25D366" />
      <path
        d="M18 8.5C12.75 8.5 8.5 12.75 8.5 18C8.5 19.83 9.02 21.54 9.93 22.99L8.75 27.25L13.14 26.1C14.55 26.92 16.22 27.5 18 27.5C23.25 27.5 27.5 23.25 27.5 18C27.5 12.75 23.25 8.5 18 8.5Z"
        stroke="#FFFFFF"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M14.7 14.3C14.4 14.3 14.1 14.4 13.8 14.8C13.5 15.2 12.8 15.8 12.8 17.1C12.8 18.4 13.8 19.7 13.9 19.9C14.1 20.1 15.8 22.8 18.5 23.8C20.7 24.7 21.2 24.5 21.7 24.4C22.2 24.4 23.2 23.8 23.4 23.1C23.6 22.5 23.6 22 23.5 21.8C23.4 21.7 23.2 21.6 22.8 21.4C22.5 21.2 20.9 20.5 20.6 20.4C20.3 20.2 20.1 20.2 19.9 20.5C19.7 20.8 19.1 21.4 19 21.6C18.8 21.8 18.6 21.8 18.3 21.6C17.9 21.5 16.9 21.1 15.7 20C14.8 19.2 14.2 18.2 14 17.8C13.8 17.5 14 17.3 14.2 17.1C14.4 16.9 14.6 16.6 14.7 16.4C14.9 16.2 14.9 16 15 15.8C15.1 15.6 15.1 15.4 15 15.2C14.9 15 14.4 14.3 14.7 14.3Z"
        fill="#FFFFFF"
      />
    </svg>
    <IconStatusOverlay statusBadge={statusBadge} />
  </span>
);

/**
 * Single-line clickable activity trigger with Subtle Specular Border Sheen (3200ms)
 * while Orion is actively thinking/processing and Restrained Section Reveal (580ms).
 */
export const OrionTraceBar: React.FC<{
  label: string;
  isRunning?: boolean;
  stepCount?: number;
  onOpenSummary: () => void;
}> = ({ label, isRunning = false, stepCount, onOpenSummary }) => {
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <motion.button
      type="button"
      onClick={onOpenSummary}
      aria-label={`Abrir resumo das etapas do Orion: ${label}`}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.58, ease: RESTRAINED_REVEAL_EASE }
      }
      className={`group relative inline-flex items-center gap-2 max-w-full min-h-[34px] rounded-full text-left transition-[opacity,transform,background-color,border-color] duration-200 active:scale-[0.97] active:opacity-80 ${
        isRunning
          ? 'orion-thinking-sheen meta-glass-surface border px-3 py-1.5'
          : 'py-1 pr-2'
      }`}
      style={{
        willChange: 'transform, opacity',
        color: isRunning ? 'var(--text-primary)' : 'var(--text-secondary)',
        backgroundColor: isRunning
          ? 'var(--glass-surface, var(--bg-card-soft))'
          : undefined,
        borderColor: isRunning
          ? 'var(--glass-accent, var(--accent))'
          : undefined,
        boxShadow: isRunning
          ? 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.18)), 0 6px 16px -4px var(--glass-accent-soft, rgba(217, 119, 87, 0.22))'
          : undefined,
      }}
    >
      <ClaudeDots active={isRunning} />
      <span className="text-[13.5px] font-medium leading-snug truncate">{label}</span>
      {typeof stepCount === 'number' && stepCount > 1 && !isRunning && (
        <span
          className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full tabular-nums shrink-0"
          style={{
            backgroundColor: 'var(--glass-surface, var(--bg-card-soft))',
            color: 'var(--text-muted)',
          }}
        >
          {stepCount}
        </span>
      )}
      <ChevronRight
        size={14}
        strokeWidth={2}
        className="shrink-0 opacity-70 transition-transform duration-300 group-hover:translate-x-0.5"
      />
    </motion.button>
  );
};

const ServiceConnectCard: React.FC<{
  title: string;
  subtitle: string;
  connected: boolean;
  connecting?: boolean;
  isDarkMode: boolean;
  errorMessage?: string | null;
  icon: React.ReactNode;
  onConnect: () => void;
}> = ({ title, subtitle, connected, connecting = false, isDarkMode, errorMessage, icon, onConnect }) => {
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.58, ease: RESTRAINED_REVEAL_EASE }
      }
      className="rounded-[20px] px-3.5 py-3 border space-y-2 meta-glass-surface transition-colors duration-300"
      style={{
        willChange: 'transform, opacity',
        backgroundColor: 'var(--glass-surface, var(--bg-card))',
        borderColor: 'var(--glass-rim-side, var(--border-strong))',
        boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.12))',
      }}
    >
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        {icon}
        <div className="min-w-0">
          <p className="text-[14.5px] font-semibold leading-tight truncate" style={{ color: 'var(--text-primary)' }}>
            {title}
          </p>
          <p className="text-[12.5px] leading-snug mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {subtitle}
          </p>
        </div>
      </div>

      {connected ? (
        <span
          className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 shrink-0"
          style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
        >
          <Check size={14} strokeWidth={2.6} />
          Conectado
        </span>
      ) : (
        <button
          type="button"
          disabled={connecting}
          onClick={onConnect}
          className="min-h-[38px] px-4 rounded-full text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-transform active:scale-95 disabled:opacity-60"
          style={{
            backgroundColor: isDarkMode ? '#F4F2EE' : '#1C1917',
            color: isDarkMode ? '#141413' : '#FAF8F5',
          }}
        >
          {connecting ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Conectando
            </>
          ) : (
            'Conectar'
          )}
        </button>
      )}
    </div>

      {errorMessage && (
        <p
          className="text-[11.5px] rounded-[12px] px-3 py-1.5"
          style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
        >
          {errorMessage}
        </p>
      )}
    </motion.div>
  );
};

export const OrionCalendarConnectCard: React.FC<{
  connected: boolean;
  connecting: boolean;
  isDarkMode: boolean;
  errorMessage?: string | null;
  onConnect: () => void;
}> = ({ connected, connecting, isDarkMode, errorMessage, onConnect }) => (
  <ServiceConnectCard
    title="Google Calendar"
    subtitle={
      connected
        ? 'Acesso conectado · Orion já pode ler sua agenda.'
        : 'O Orion precisa de acesso para continuar.'
    }
    connected={connected}
    connecting={connecting}
    isDarkMode={isDarkMode}
    errorMessage={errorMessage}
    icon={<GoogleCalendarIconBadge size={38} statusBadge={connected ? 'connected' : 'warning'} />}
    onConnect={onConnect}
  />
);

export const OrionGmailConnectCard: React.FC<{
  connected: boolean;
  connecting: boolean;
  isDarkMode: boolean;
  errorMessage?: string | null;
  onConnect: () => void;
}> = ({ connected, connecting, isDarkMode, errorMessage, onConnect }) => (
  <ServiceConnectCard
    title="Gmail"
    subtitle={
      connected
        ? 'Acesso conectado · Orion já pode ler seus e-mails.'
        : 'O Orion precisa de acesso para continuar.'
    }
    connected={connected}
    connecting={connecting}
    isDarkMode={isDarkMode}
    errorMessage={errorMessage}
    icon={<GmailIconBadge size={38} statusBadge={connected ? 'connected' : 'warning'} />}
    onConnect={onConnect}
  />
);

export const OrionWhatsAppConnectCard: React.FC<{
  connected: boolean;
  isDarkMode: boolean;
  onConnect: () => void;
}> = ({ connected, isDarkMode, onConnect }) => (
  <ServiceConnectCard
    title="WhatsApp"
    subtitle={
      connected
        ? 'Sessão ativa · Orion conectado ao seu WhatsApp.'
        : 'Conecte via QR Code grátis para continuar.'
    }
    connected={connected}
    isDarkMode={isDarkMode}
    icon={<WhatsAppIconBadge size={38} statusBadge={connected ? 'connected' : 'warning'} />}
    onConnect={onConnect}
  />
);

/**
 * Compact inline mini-popup card placed directly below OrionTraceBar
 * for META app actions (applied edits/creations or destructive permission requests).
 */
export const OrionInlineActionCard: React.FC<{
  title: string;
  subtitle: string;
  status: 'pending' | 'applied' | 'declined' | 'undone';
  isDestructive?: boolean;
  isDarkMode: boolean;
  actionLabel?: string;
  details?: {
    label?: string;
    title: string;
    subtitle: string;
    isDelete: boolean;
    symbol?: string;
    badge?: string;
  }[];
  onAction: () => void;
  onUndo?: () => void;
}> = ({
  title,
  subtitle,
  status,
  isDestructive = false,
  isDarkMode,
  actionLabel,
  details,
  onAction,
  onUndo,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const badgeStatus =
    status === 'applied' ? 'connected' : status === 'pending' ? 'warning' : 'none';
  const visibleDetails = Array.isArray(details) ? details.slice(0, 5) : [];
  const hiddenDetailsCount = Array.isArray(details) ? Math.max(0, details.length - 5) : 0;
  const isPending = status === 'pending';

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.58, ease: RESTRAINED_REVEAL_EASE }
      }
      className={`relative rounded-[20px] px-3.5 py-3 border meta-glass-surface transition-colors duration-300 space-y-2.5 ${
        isPending ? 'orion-thinking-sheen' : ''
      }`}
      style={{
        willChange: 'transform, opacity',
        backgroundColor: 'var(--glass-surface, var(--bg-card))',
        borderColor: isPending
          ? 'var(--glass-accent, var(--accent))'
          : 'var(--glass-rim-side, var(--border-strong))',
        boxShadow: isPending
          ? 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.18)), 0 8px 20px -6px var(--glass-accent-soft, rgba(217, 119, 87, 0.22))'
          : 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.12))',
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className="relative inline-flex items-center justify-center shrink-0 w-[38px] h-[38px] rounded-[10px] border"
            style={{
              backgroundColor: isDarkMode ? '#242422' : '#F3F2EE',
              borderColor: isDarkMode ? '#32322F' : '#E4E1D9',
              color: isDestructive ? '#F49790' : 'var(--text-primary)',
            }}
            aria-hidden="true"
          >
            {isDestructive ? (
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 6h18" />
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
              </svg>
            ) : (
              <Wrench size={17} strokeWidth={2} />
            )}

            {badgeStatus === 'warning' && (
              <span
                className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full flex items-center justify-center border-2"
                style={{
                  backgroundColor: '#D99B26',
                  borderColor: 'var(--bg-card)',
                  color: '#1C1917',
                }}
              >
                <AlertCircle size={10} strokeWidth={2.8} />
              </span>
            )}
            {badgeStatus === 'connected' && (
              <span
                className="absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full flex items-center justify-center border-2"
                style={{
                  backgroundColor: '#1E7F5C',
                  borderColor: 'var(--bg-card)',
                  color: '#FFFFFF',
                }}
              >
                <Check size={10} strokeWidth={3} />
              </span>
            )}
          </span>

          <div className="min-w-0">
            <p
              className="text-[14.5px] font-semibold leading-tight truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              {title}
            </p>
            <p
              className="text-[12.5px] leading-snug mt-0.5 truncate"
              style={{ color: 'var(--text-secondary)' }}
            >
              {subtitle}
            </p>
          </div>
        </div>

        {status === 'applied' ? (
          <div className="flex items-center gap-1.5 shrink-0">
            {onUndo && (
              <button
                type="button"
                onClick={onUndo}
                aria-label={`Desfazer ${title}`}
                className="min-h-[32px] px-2.5 rounded-full text-[11.5px] font-semibold border transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                Desfazer
              </button>
            )}
            <span
              className="min-h-[34px] px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5"
              style={{
                backgroundColor: 'var(--bg-hero)',
                color: 'var(--accent)',
              }}
            >
              <Check size={13.5} strokeWidth={2.6} />
              Aplicado
            </span>
          </div>
        ) : status === 'undone' ? (
          <span
            className="min-h-[32px] px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 border"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            Desfeito
          </span>
        ) : (
          <button
            type="button"
            onClick={onAction}
            aria-label={`${actionLabel || (status === 'declined' ? 'Revisar' : 'Aguardando confirmação')} — ${title}`}
            className="min-h-[38px] px-4 rounded-full text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              backgroundColor: isDarkMode ? '#F4F2EE' : '#1C1917',
              color: isDarkMode ? '#141413' : '#FAF8F5',
            }}
          >
            {actionLabel || (status === 'declined' ? 'Revisar' : 'Aguardando confirmação')}
          </button>
        )}
      </div>

      {visibleDetails.length > 0 && (
        <div
          className="pt-2 border-t space-y-1.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {visibleDetails.map((item, idx) => (
            <div
              key={`${item.title}-${idx}`}
              className="flex items-start gap-2.5 px-2.5 py-2 rounded-[12px]"
              style={{ backgroundColor: 'var(--bg-card-soft)' }}
            >
              {item.symbol && (
                <span
                  className="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1.5 rounded-[8px] border text-[12px] font-bold shrink-0 mt-0.5"
                  style={{
                    backgroundColor: 'var(--bg-hero)',
                    borderColor: 'var(--accent)',
                    color: 'var(--accent)',
                  }}
                >
                  {item.symbol}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p
                    className="text-[13px] font-semibold leading-snug truncate"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {item.title}
                  </p>
                  {item.badge && (
                    <span
                      className="text-[11px] font-semibold tabular-nums shrink-0 px-1.5 py-0.5 rounded-md"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
                {item.subtitle && (
                  <p
                    className="text-[11.5px] leading-snug mt-0.5 truncate"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {item.subtitle}
                  </p>
                )}
              </div>
            </div>
          ))}
          {hiddenDetailsCount > 0 && (
            <p className="text-[11.5px] px-1" style={{ color: 'var(--text-muted)' }}>
              +{hiddenDetailsCount} {hiddenDetailsCount === 1 ? 'item' : 'itens'}
            </p>
          )}
        </div>
      )}
    </motion.div>
  );
};

function extractDomainLabel(rawUrl: string): { hostname: string; shortName: string } {
  try {
    const u = new URL(rawUrl);
    const hostname = u.hostname.replace(/^www\./i, '');
    const shortName = hostname.split('.')[0] || hostname;
    return { hostname, shortName };
  } catch {
    return { hostname: '', shortName: 'web' };
  }
}

/**
 * Orion "Resumo" bottom sheet displaying full reasoning & tool execution timeline,
 * with drill-down "Pesquisou ..." website sources list.
 */
export const OrionTraceSummarySheet: React.FC<{
  open: boolean;
  steps: OrionTraceStep[];
  isRunning?: boolean;
  onClose: () => void;
}> = ({ open, steps, isRunning = false, onClose }) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [activeSourcesStep, setActiveSourcesStep] = useState<OrionTraceStep | null>(null);

  useEffect(() => {
    if (!open) {
      setActiveSourcesStep(null);
    }
  }, [open]);

  const toggleStep = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Resumo das ações do Orion"
      onBackdropClick={onClose}
      backdropClassName="bg-black/55"
      sheetClassName="w-full md:max-w-[430px] max-h-[82dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] px-5 pt-3 pb-[max(1.75rem,env(safe-area-inset-bottom))]"
      sheetStyle={{
        backgroundColor: 'var(--bg-card)',
        color: 'var(--text-primary)',
        borderTop: '1px solid var(--border-subtle)',
      }}
    >
      {/* Top Drag Handle */}
      <div
        className="w-10 h-1 rounded-full mx-auto mb-3"
        style={{ backgroundColor: 'var(--border-strong)' }}
        aria-hidden="true"
      />

      {activeSourcesStep ? (
        <div className="space-y-2">
          {/* Sub-view Header: [←]  Pesquisou "..." */}
          <div className="relative flex items-center justify-center mb-3 min-h-[36px] px-9">
            <button
              type="button"
              onClick={() => setActiveSourcesStep(null)}
              aria-label="Voltar para o resumo"
              className="absolute left-0 w-9 h-9 rounded-full flex items-center justify-center transition-colors active:scale-95"
              style={{ color: 'var(--text-primary)' }}
            >
              <ArrowLeft size={20} strokeWidth={1.9} />
            </button>
            <h2
              className="text-[15.5px] font-semibold leading-snug text-center line-clamp-2"
              style={{ color: 'var(--text-primary)' }}
            >
              {activeSourcesStep.title}
            </h2>
          </div>

          {/* Website Sources List (exact Claude layout: title + favicon + domain) */}
          <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {(activeSourcesStep.sources || []).map((src, idx) => {
              const safeHref = sanitizeExternalHttpUrl(src.url);
              const { hostname, shortName } = extractDomainLabel(safeHref ?? '');
              const innerContent = (
                <>
                  <p
                    className="text-[14.5px] font-medium leading-snug line-clamp-2"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {src.title}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5">
                    {hostname ? (
                      <img
                        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`}
                        alt=""
                        className="w-4 h-4 rounded-[4px] shrink-0 bg-white"
                        loading="lazy"
                      />
                    ) : (
                      <Globe size={14} className="shrink-0" style={{ color: 'var(--text-secondary)' }} />
                    )}
                    <span className="text-[12.5px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      {safeHref ? shortName : 'Link bloqueado (esquema não permitido)'}
                    </span>
                  </div>
                </>
              );

              if (!safeHref) {
                return (
                  <div
                    key={`blocked-${idx}`}
                    className="block py-3.5 opacity-70"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {innerContent}
                  </div>
                );
              }

              return (
                <a
                  key={`${safeHref}-${idx}`}
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block py-3.5 transition-opacity active:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-[8px]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {innerContent}
                </a>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          {/* Centered Claude Header: [X]   Resumo */}
          <div className="relative flex items-center justify-center mb-5 min-h-[36px]">
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar resumo"
              className="absolute left-0 w-9 h-9 rounded-full flex items-center justify-center transition-colors active:scale-95"
              style={{ color: 'var(--text-primary)' }}
            >
              <X size={21} strokeWidth={1.9} />
            </button>
            <h2
              className="text-[16px] font-semibold tracking-[-0.01em]"
              style={{ color: 'var(--text-primary)' }}
            >
              Resumo
            </h2>
          </div>

          {/* Vertical Timeline */}
          <div className="relative pl-1 space-y-4">
            {steps.map((step, index) => {
              const isLast = index === steps.length - 1;
              const hasSources = Array.isArray(step.sources) && step.sources.length > 0;
              const hasExpandable =
                !hasSources &&
                (Boolean(step.detail) || (Array.isArray(step.items) && step.items.length > 0));
              const isExpanded = Boolean(expandedIds[step.id]);

              const isThought = step.kind === 'thought';
              const isThinking = step.kind === 'thinking';

              return (
                <div key={step.id} className="relative flex items-start gap-3.5">
                  {/* Vertical rail connecting icons */}
                  {!isLast && (
                    <span
                      className="absolute left-[13px] top-[26px] bottom-[-18px] w-[1.5px]"
                      style={{ backgroundColor: 'var(--border-strong)' }}
                      aria-hidden="true"
                    />
                  )}

                  {/* Left Node / Icon */}
                  <div className="w-[28px] shrink-0 flex items-center justify-center pt-0.5 relative z-10">
                    {isThought ? (
                      <span
                        className="w-2.5 h-2.5 rounded-full mt-1.5"
                        style={{ backgroundColor: 'var(--text-muted)' }}
                        aria-hidden="true"
                      />
                    ) : isThinking ? (
                      <span
                        className={`w-2.5 h-2.5 rounded-full mt-1.5 ${isRunning ? 'animate-pulse' : ''}`}
                        style={{ backgroundColor: 'var(--accent)' }}
                        aria-hidden="true"
                      />
                    ) : step.kind === 'calendar' ? (
                      <GoogleCalendarIconBadge
                        size={26}
                        statusBadge={step.status === 'needs_auth' ? 'warning' : 'none'}
                      />
                    ) : step.kind === 'gmail' ? (
                      <GmailIconBadge
                        size={26}
                        statusBadge={step.status === 'needs_auth' ? 'warning' : 'none'}
                      />
                    ) : step.kind === 'whatsapp' ? (
                      <WhatsAppIconBadge
                        size={26}
                        statusBadge={step.status === 'needs_auth' ? 'warning' : 'none'}
                      />
                    ) : step.kind === 'web' ? (
                      <span
                        className="w-7 h-7 rounded-[9px] border flex items-center justify-center"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Globe size={14} strokeWidth={2} />
                      </span>
                    ) : step.kind === 'memory' ? (
                      <span
                        className="w-7 h-7 rounded-[9px] border flex items-center justify-center"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--accent)',
                        }}
                      >
                        <Brain size={14} strokeWidth={2} />
                      </span>
                    ) : (
                      <span
                        className="w-7 h-7 rounded-[9px] border flex items-center justify-center"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {step.title.toLowerCase().includes('verific') ||
                        step.title.toLowerCase().includes('inspecion') ||
                        step.title.toLowerCase().includes('consult') ? (
                          <Search size={14} strokeWidth={2} />
                        ) : (
                          <Wrench size={14} strokeWidth={2} />
                        )}
                      </span>
                    )}
                  </div>

                  {/* Right Content */}
                  <div className="flex-1 min-w-0">
                    {isThought ? (
                      <p
                        className="font-serif-editorial text-[15px] leading-[1.45] pt-0.5"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {step.title}
                      </p>
                    ) : isThinking ? (
                      <p
                        className="font-serif-editorial text-[15px] leading-[1.45] pt-0.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {step.title}
                      </p>
                    ) : hasSources ? (
                      <button
                        type="button"
                        onClick={() => setActiveSourcesStep(step)}
                        className="w-full min-h-[30px] flex items-center justify-between gap-2 text-left py-0.5 transition-opacity active:opacity-70"
                      >
                        <span
                          className="text-[14.5px] font-semibold leading-snug"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {step.title}
                        </span>
                        <ChevronRight
                          size={16}
                          strokeWidth={2}
                          className="shrink-0"
                          style={{ color: 'var(--text-secondary)' }}
                        />
                      </button>
                    ) : hasExpandable ? (
                      <div>
                        <button
                          type="button"
                          onClick={() => toggleStep(step.id)}
                          aria-expanded={isExpanded}
                          className="w-full min-h-[30px] flex items-center justify-between gap-2 text-left py-0.5"
                        >
                          <span
                            className="text-[14.5px] font-semibold leading-snug"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {step.title}
                          </span>
                          <ChevronRight
                            size={16}
                            strokeWidth={2}
                            className={`shrink-0 transition-transform duration-300 ${
                              isExpanded ? 'rotate-90' : ''
                            }`}
                            style={{ color: 'var(--text-secondary)' }}
                          />
                        </button>

                        <SmoothCollapse open={isExpanded}>
                          <div
                            className="mt-2 rounded-[14px] p-3 border space-y-1.5 text-[12.5px]"
                            style={{
                              backgroundColor: 'var(--bg-card-soft)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {step.detail && <p className="leading-relaxed">{step.detail}</p>}
                            {Array.isArray(step.items) && step.items.length > 0 && (
                              <ul className="space-y-1 pt-0.5">
                                {step.items.map((item, i) => (
                                  <li key={`${step.id}-item-${i}`} className="flex items-start gap-2">
                                    <Sparkles
                                      size={11}
                                      className="mt-1 shrink-0"
                                      style={{ color: 'var(--accent)' }}
                                    />
                                    <span style={{ color: 'var(--text-primary)' }}>{item}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </SmoothCollapse>
                      </div>
                    ) : (
                      <div className="min-h-[30px] flex items-center justify-between gap-2 py-0.5">
                        <span
                          className="text-[14.5px] font-semibold leading-snug"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {step.title}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </BottomSheetModal>
  );
};
