import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowLeft } from 'lucide-react';

export type ClaudeSubTabId = 'chat' | 'projects' | 'code' | 'artifacts';

export interface ClaudeBottomTabsProps {
  activeSubTab: ClaudeSubTabId;
  onSelectSubTab: (tab: ClaudeSubTabId) => void;
  onHaptic?: () => void;
  onBack?: () => void;
  hidden?: boolean;
  badges?: Partial<Record<ClaudeSubTabId, number>>;
  className?: string;
}

const DOCK_MORPH_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.9,
};

/**
 * Liquid Glass Floating Dock Pill (580ms) spring preset from meta-favorites-v2.json:
 * Apple HIG stiffness 240, damping 24, mass 1 — pure GPU transform only.
 */
const DOCK_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 240,
  damping: 24,
  mass: 1,
};

const ChatSpeechNodeIcon: React.FC<{ active: boolean }> = ({ active }) => {
  if (active) {
    return (
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M13 3.5C8.30558 3.5 4.5 6.96979 4.5 11.25C4.5 13.0933 5.20735 14.7859 6.38873 16.1157C6.16107 17.0785 5.66151 18.081 4.97524 18.8825C4.64611 19.2669 4.94101 19.8655 5.4455 19.8195C6.98216 19.6793 8.43163 19.0858 9.51428 18.3531C10.5859 18.7697 11.7662 19 13 19C17.6944 19 21.5 15.5302 21.5 11.25C21.5 6.96979 17.6944 3.5 13 3.5Z"
          fill="currentColor"
        />
        <circle
          cx="8.5"
          cy="15.5"
          r="2.4"
          fill="var(--glass-surface-strong, var(--claude-composer-bg, #222220))"
        />
        <circle cx="8.5" cy="15.5" r="1.25" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M13.2 4.25C8.80934 4.25 5.25 7.45114 5.25 11.4C5.25 13.0256 5.85296 14.5245 6.86789 15.7267L5.65 18.95L8.9834 17.7755C10.2149 18.2738 11.6626 18.55 13.2 18.55C17.5907 18.55 21.15 15.3489 21.15 11.4C21.15 7.45114 17.5907 4.25 13.2 4.25Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9.2" cy="14.8" r="1.65" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
};

const ProjectsArchiveBoxIcon: React.FC<{ active: boolean }> = ({ active }) => {
  if (active) {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M7.2 3.75C6.50964 3.75 5.95 4.30964 5.95 5V5.75H18.05V5C18.05 4.30964 17.4904 3.75 16.8 3.75H7.2Z"
          fill="currentColor"
          opacity="0.82"
        />
        <rect x="4" y="6.8" width="16" height="3.2" rx="1.2" fill="currentColor" />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M5.1 11.1H18.9V18.2C18.9 19.3046 18.0046 20.2 16.9 20.2H7.1C5.99543 20.2 5.1 19.3046 5.1 18.2V11.1ZM9.75 13.6C9.33579 13.6 9 13.9358 9 14.35C9 14.7642 9.33579 15.1 9.75 15.1H14.25C14.6642 15.1 15 14.7642 15 14.35C15 13.9358 14.6642 13.6 14.25 13.6H9.75Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M7.25 4.25H16.75C17.3023 4.25 17.75 4.69772 17.75 5.25V6.75H6.25V5.25C6.25 4.69772 6.69772 4.25 7.25 4.25Z"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <rect
        x="4.25"
        y="6.75"
        width="15.5"
        height="3.25"
        rx="1"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M5.5 10.25V18.25C5.5 19.0784 6.17157 19.75 7 19.75H17C17.8284 19.75 18.5 19.0784 18.5 18.25V10.25"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M9.75 13.75H14.25"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
};

const CodePixelTerminalIcon: React.FC<{ active: boolean }> = ({ active }) => {
  if (active) {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M6.75 4.5C5.50736 4.5 4.5 5.50736 4.5 6.75V17.25C4.5 18.4926 5.50736 19.5 6.75 19.5H17.25C18.4926 19.5 19.5 18.4926 19.5 17.25V6.75C19.5 5.50736 18.4926 4.5 17.25 4.5H6.75ZM8.5 10.5H10.75V13.5H8.5V10.5ZM13.25 10.5H15.5V13.5H13.25V10.5Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect
        x="4.75"
        y="4.75"
        width="14.5"
        height="14.5"
        rx="2.6"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <rect x="8.6" y="10.6" width="2.1" height="2.8" rx="0.35" fill="currentColor" />
      <rect x="13.3" y="10.6" width="2.1" height="2.8" rx="0.35" fill="currentColor" />
    </svg>
  );
};

const ArtifactsShapesIcon: React.FC<{ active: boolean }> = ({ active }) => {
  if (active) {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="9.6" cy="9.6" r="5.1" fill="currentColor" opacity="0.88" />
        <rect
          x="10.4"
          y="10.4"
          width="9.1"
          height="9.1"
          rx="2.3"
          fill="currentColor"
          stroke="var(--glass-surface-strong, var(--claude-composer-bg, #222220))"
          strokeWidth="1.4"
        />
      </svg>
    );
  }
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M14.1 8.85C13.7582 6.39246 11.6487 4.5 9.1 4.5C6.31096 4.5 4.05 6.76096 4.05 9.55C4.05 12.1135 5.95909 14.2321 8.43423 14.5582"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <rect
        x="10.25"
        y="10.25"
        width="9"
        height="9"
        rx="2.2"
        stroke="currentColor"
        strokeWidth="1.75"
      />
    </svg>
  );
};

const SUBTABS: Array<{
  id: ClaudeSubTabId;
  label: string;
  renderIcon: (active: boolean) => React.ReactNode;
}> = [
  {
    id: 'chat',
    label: 'Chat',
    renderIcon: (active) => <ChatSpeechNodeIcon active={active} />,
  },
  {
    id: 'projects',
    label: 'Projetos',
    renderIcon: (active) => <ProjectsArchiveBoxIcon active={active} />,
  },
  {
    id: 'code',
    label: 'Code',
    renderIcon: (active) => <CodePixelTerminalIcon active={active} />,
  },
  {
    id: 'artifacts',
    label: 'Artefatos',
    renderIcon: (active) => <ArtifactsShapesIcon active={active} />,
  },
];

const ClaudeBottomTabsInner: React.FC<ClaudeBottomTabsProps> = ({
  activeSubTab,
  onSelectSubTab,
  onHaptic,
  onBack,
  hidden = false,
  badges,
  className = '',
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());

  if (hidden) {
    return null;
  }

  const activeIndex = Math.max(
    0,
    SUBTABS.findIndex((t) => t.id === activeSubTab)
  );

  return (
    <nav
      aria-label="Navegação inferior do Orion"
      className={`w-full shrink-0 select-none px-3 pt-2 pb-[max(0.65rem,calc(var(--sab)+0.5rem))] ${className}`}
      style={{
        backgroundColor: 'var(--claude-shell-outer, #000000)',
      }}
    >
      <div className="mx-auto flex w-full max-w-[348px] items-center justify-center gap-2">
        {onBack && (
          <motion.button
            type="button"
            onClick={onBack}
            aria-label="Voltar para a tela anterior"
            title="Voltar"
            initial={prefersReducedMotion ? false : { opacity: 0, x: -8, scale: 0.92 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, x: -8, scale: 0.92 }}
            transition={prefersReducedMotion ? { duration: 0.08 } : DOCK_MORPH_SPRING}
            className="meta-glass-dock inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent)] active:scale-[0.96]"
            style={{
              backgroundColor: 'var(--glass-dock-bg, var(--glass-surface-strong, var(--claude-pill-surface, #1A1A19)))',
              borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.1)))',
              color: 'var(--text-primary)',
              boxShadow:
                'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.22)), var(--glass-shadow, 0 10px 26px rgba(0,0,0,0.34))',
            }}
          >
            <ArrowLeft size={18} strokeWidth={2} />
          </motion.button>
        )}

        {/* Concentric Liquid Glass Floating Dock Capsule (54px height, 5px/6px padding, 5-theme tokens) */}
        <motion.div
          layoutId="meta-primary-dock-capsule"
          layout
          role="tablist"
          aria-label="Seções do Orion"
          transition={prefersReducedMotion ? { duration: 0.01 } : DOCK_MORPH_SPRING}
          className="meta-glass-dock relative grid h-[54px] min-w-0 flex-1 grid-cols-4 items-center rounded-full px-1.5 py-[5px]"
          style={{
            maxWidth: onBack ? 280 : 348,
            backgroundColor:
              'var(--glass-surface, var(--claude-pill-surface, #1A1A19))',
            border:
              '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.1)))',
            boxShadow:
              'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.22)), inset 0 -1px 0 var(--glass-rim-side, rgba(255,255,255,0.06)), var(--glass-shadow, 0 10px 26px rgba(0,0,0,0.34))',
          }}
        >
        {/* Pure GPU-composited Liquid Glass Active Pill (580ms spring, zero layout thrashing) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-[5px] left-1.5 right-1.5"
        >
          <motion.div
            initial={false}
            animate={{ x: `${activeIndex * 100}%` }}
            transition={
              prefersReducedMotion ? { duration: 0.08 } : DOCK_PILL_SPRING
            }
            className="flex h-full w-1/4 items-center justify-center px-1"
            style={{ willChange: 'transform' }}
          >
            <span
              className="h-full w-full rounded-full"
              style={{
                backgroundColor:
                  'var(--claude-tab-active-pill, var(--glass-accent-soft))',
                border:
                  '1px solid var(--glass-rim-top, rgba(255,255,255,0.18))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.28)), 0 4px 12px rgba(0,0,0,0.2)',
              }}
            />
          </motion.div>
        </div>

        {SUBTABS.map((tab) => {
          const isActive = activeSubTab === tab.id;
          const badgeCount = badges?.[tab.id] ?? 0;

          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-label={tab.label}
              onClick={() => {
                if (tab.id !== activeSubTab) {
                  onHaptic?.();
                }
                onSelectSubTab(tab.id);
              }}
              className="meta-press-tactile relative z-10 flex h-full w-full items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--glass-accent,#3B82F6)] active:scale-[0.97] transition-transform duration-150"
            >
              <span
                className="relative flex items-center justify-center transition-colors duration-200"
                style={{
                  color: isActive
                    ? 'var(--text-primary, #F2F0EA)'
                    : 'var(--text-secondary, #9E9A92)',
                }}
              >
                {tab.renderIcon(isActive)}

                {badgeCount > 0 && (
                  <span
                    aria-label={`${badgeCount} pendentes`}
                    className="absolute -top-1 -right-1.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none"
                    style={{
                      backgroundColor:
                        'var(--glass-accent, var(--claude-coral, #D97757))',
                      color: 'var(--glass-accent-fg, #FFFFFF)',
                    }}
                  >
                    {badgeCount > 9 ? '9+' : badgeCount}
                  </span>
                )}
              </span>
            </button>
          );
        })}
        </motion.div>
      </div>
    </nav>
  );
};

export const ClaudeBottomTabs = React.memo(ClaudeBottomTabsInner);
ClaudeBottomTabs.displayName = 'ClaudeBottomTabs';

export default ClaudeBottomTabs;
