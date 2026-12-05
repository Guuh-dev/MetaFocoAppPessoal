import React from 'react';
import { Capacitor } from '@capacitor/core';
import { AnimatePresence, motion } from 'motion/react';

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
  sheetStyle = { backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' },
  children,
}) => {
  const isNativeApp = Capacitor.isNativePlatform();
  const resolvedSheetClassName =
    sheetClassName ??
    (isNativeApp
      ? 'w-full max-h-[90dvh] overflow-y-auto rounded-t-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4'
      : 'w-full md:max-w-[430px] max-h-[90dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4');

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.34, ease: META_EASE }}
          className={`fixed inset-0 z-50 flex justify-center ${
            isNativeApp ? 'items-end p-0' : 'items-end md:items-center p-0 md:p-4'
          } ${backdropClassName}`}
          onClick={(e) => {
            if (e.target === e.currentTarget && onBackdropClick) {
              onBackdropClick();
            }
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 42, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 32, scale: 0.98 }}
            transition={SPRING_SHEET}
            className={resolvedSheetClassName}
            style={sheetStyle}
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
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.38, ease: META_EASE }}
          className={`overflow-hidden ${className}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
};
