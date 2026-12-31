import React, { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

export const META_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SPRING_SNAPPY = {
  type: 'spring' as const,
  stiffness: 360,
  damping: 30,
  mass: 0.9,
};

export const SPRING_SHEET = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 30,
  mass: 0.95,
};

export const SPRING_GENTLE = {
  type: 'spring' as const,
  stiffness: 170,
  damping: 26,
  mass: 1.1,
};

/**
 * Asymmetric dual-spring physics for the floating Sliding Pill dock:
 * - Leading edge (omega ~ 19 rad/s, zeta ~ 0.55): fast launch with subtle overshoot.
 * - Trailing edge (omega ~ 11 rad/s, zeta ~ 0.72): gentler catch-up that stretches the pill in flight.
 */
export const SLIDING_PILL_LEADING_SPRING = {
  type: 'spring' as const,
  stiffness: 361,
  damping: 21,
  mass: 1,
};

export const SLIDING_PILL_TRAILING_SPRING = {
  type: 'spring' as const,
  stiffness: 121,
  damping: 16,
  mass: 1,
};

export const TAB_TRANSITION_TIMING = {
  durationSec: 0.2,
  durationMs: 200,
  fadeDurationSec: 0.2,
  reducedDurationSec: 0.08,
  slideOffsetPx: 6,
  ease: META_EASE,
} as const;

/**
 * Native mobile 60fps spring & easing physics for Orion chat surfaces:
 * - ORION_SHEET_EASE: Apple native sheet/drawer deceleration curve (220ms–260ms).
 * - CLAUDE_SPRING_COMPOSER: crisp 1-row pill -> 2-row card transition with zero bounce.
 * - CLAUDE_SPRING_DRAWER: smooth left edge navigation drawer glide.
 * - CLAUDE_SPRING_POPOVER: snappy anchored floating menu scale + fade.
 * - CLAUDE_SPRING_SHEET: responsive mobile bottom sheet and full-screen modal transition.
 * - CLAUDE_SPRING_TAB_PILL: fluid sliding active indicator in the 4-tab bottom bar.
 * - CLAUDE_GHOST_EASE: smooth GPU flight deceleration curve for anonymous mode transition.
 */
export const ORION_SHEET_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];

export const ORION_SHEET_TRANSITION = {
  duration: 0.25,
  ease: ORION_SHEET_EASE,
} as const;

export const ORION_FAST_TRANSITION = {
  duration: 0.2,
  ease: ORION_SHEET_EASE,
} as const;

export const CLAUDE_SPRING_COMPOSER = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 36,
  mass: 0.65,
};

export const CLAUDE_SPRING_DRAWER = {
  type: 'spring' as const,
  stiffness: 400,
  damping: 38,
  mass: 0.68,
};

export const CLAUDE_SPRING_POPOVER = {
  type: 'spring' as const,
  stiffness: 480,
  damping: 35,
  mass: 0.6,
};

export const CLAUDE_SPRING_SHEET = {
  type: 'spring' as const,
  stiffness: 400,
  damping: 36,
  mass: 0.68,
};

export const CLAUDE_SPRING_TAB_PILL = {
  type: 'spring' as const,
  stiffness: 440,
  damping: 35,
  mass: 0.65,
};

export const CLAUDE_GHOST_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];

/**
 * META v2.6.0 — 21 Silky Smooth Motion Presets (GPU transform/opacity only, zero animated blur).
 * Paced ~1.4x–1.6x smoother than snappy defaults for calm, high-craft mobile fluidity.
 */
export const ORION_REVEAL_RESTRAINED = {
  duration: 0.58,
  ease: [0.23, 1, 0.32, 1] as [number, number, number, number],
} as const;

export const ORION_SPRING_SPATIAL = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 27,
  mass: 1,
};

export const ORION_SPRING_CRITICALLY_DAMPED = {
  type: 'spring' as const,
  stiffness: 290,
  damping: 34,
  mass: 1,
};

export const ORION_SHEET_DRAWER = {
  duration: 0.66,
  ease: [0.32, 0.72, 0, 1] as [number, number, number, number],
} as const;

export const ORION_CMD_PALETTE = {
  duration: 0.28,
  ease: [0.16, 1, 0.3, 1] as [number, number, number, number],
} as const;

export const ORION_SPRING_DETENT = {
  type: 'spring' as const,
  stiffness: 250,
  damping: 24,
  mass: 1,
};

export const ORION_SPRING_SEGMENTED = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 32,
  mass: 1,
};

export const ORION_TOKEN_RISE = {
  duration: 0.28,
  ease: [0.16, 1, 0.3, 1] as [number, number, number, number],
} as const;

export const ORION_SPRING_GHOST = {
  type: 'spring' as const,
  stiffness: 220,
  damping: 20,
  mass: 1,
};

export const ORION_SPRING_UNDERLINE = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 29,
  mass: 1,
};

export const ORION_SPRING_DOCK_PILL = {
  type: 'spring' as const,
  stiffness: 240,
  damping: 24,
  mass: 1,
};

export const ORION_SPRING_TOGGLE = {
  type: 'spring' as const,
  stiffness: 310,
  damping: 27,
  mass: 1,
};

export const ORION_SPRING_BUBBLE = {
  type: 'spring' as const,
  stiffness: 250,
  damping: 25,
  mass: 1,
};

export const ORION_SPRING_CLUSTER = {
  type: 'spring' as const,
  stiffness: 240,
  damping: 22,
  mass: 1,
};

export const ORION_SPRING_MORPH_SWITCH = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 21,
  mass: 1,
};

export const ORION_CAPSULE_EASE = {
  duration: 0.52,
  ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
} as const;

export const ORION_COMPOSER_CAPSULE = {
  duration: 0.48,
  ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
} as const;

export const ORION_IRIDESCENT_PILL = {
  duration: 0.6,
  ease: [0.23, 1, 0.32, 1] as [number, number, number, number],
} as const;

export const ORION_STATUS_PILL = {
  duration: 0.52,
  ease: [0.16, 1, 0.3, 1] as [number, number, number, number],
} as const;

export const ORION_CHROMATIC_CARD = {
  duration: 0.78,
  ease: [0.23, 1, 0.32, 1] as [number, number, number, number],
} as const;

interface BottomSheetModalProps {
  open: boolean;
  ariaLabel: string;
  onBackdropClick?: () => void;
  backdropClassName?: string;
  sheetClassName?: string;
  sheetStyle?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Reusable smooth bottom-sheet / centered dialog modal with enter & exit animations.
 */
export const BottomSheetModal: React.FC<BottomSheetModalProps> = ({
  open,
  ariaLabel,
  onBackdropClick,
  backdropClassName = 'bg-black/55',
  sheetClassName,
  sheetStyle,
  children,
}) => {
  const isNativeApp = Capacitor.isNativePlatform();
  const reducedMotion = useReducedMotion();
  const backdropClickRef = useRef(onBackdropClick);
  backdropClickRef.current = onBackdropClick;

  // Mark open sheets globally so the persistent global dock can retreat behind
  // truly blocking modals, and let Android back / Escape dismiss the top sheet.
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const root = document.documentElement;
    const current = Number(root.dataset.metaSheetCount || '0');
    root.dataset.metaSheetCount = String(current + 1);
    root.dataset.metaSheetOpen = 'true';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && backdropClickRef.current) {
        event.preventDefault();
        backdropClickRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const next = Math.max(0, Number(root.dataset.metaSheetCount || '1') - 1);
      if (next <= 0) {
        delete root.dataset.metaSheetCount;
        delete root.dataset.metaSheetOpen;
      } else {
        root.dataset.metaSheetCount = String(next);
      }
    };
  }, [open]);

  const panelTransition = reducedMotion ? { duration: 0 } : ORION_SHEET_TRANSITION;
  const resolvedSheetStyle: React.CSSProperties = {
    backgroundColor: 'var(--claude-sheet-bg, var(--bg-sheet, var(--bg-app)))',
    color: 'var(--text-primary)',
    borderTop: '1px solid var(--glass-rim-side, var(--border-subtle))',
    ...sheetStyle,
  };
  const resolvedSheetClassName =
    sheetClassName ??
    (isNativeApp
      ? 'w-full max-h-[90dvh] overflow-y-auto rounded-t-[28px] p-5 pb-[max(1.5rem,calc(var(--sab)+1rem))] space-y-4'
      : 'w-full md:max-w-[430px] max-h-[90dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,calc(var(--sab)+1rem))] space-y-4');

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          className={`fixed inset-0 z-50 flex justify-center ${
            isNativeApp ? 'items-end p-0' : 'items-end md:items-center p-0 md:p-4'
          }`}
          onClick={(e) => {
            if (e.target === e.currentTarget && onBackdropClick) {
              onBackdropClick();
            }
          }}
        >
          <motion.div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 ${backdropClassName}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={panelTransition}
          />
          <motion.div
            initial={reducedMotion ? false : { y: 28 }}
            animate={{ y: 0 }}
            exit={reducedMotion ? undefined : { y: 24 }}
            transition={panelTransition}
            className={`relative ${resolvedSheetClassName}`}
            style={resolvedSheetStyle}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

interface SmoothCollapseProps {
  open: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Smooth height + opacity disclosure for accordions, history lists, and expandable panels.
 */
export const SmoothCollapse: React.FC<SmoothCollapseProps> = ({
  open,
  className = '',
  children,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.38, ease: META_EASE }}
          className={`overflow-hidden ${className}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
};
