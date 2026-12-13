import type { Transition } from 'motion/react';
import {
  SLIDING_PILL_LEADING_SPRING,
  SLIDING_PILL_TRAILING_SPRING,
  TAB_TRANSITION_TIMING,
} from '../components/MotionPrimitives';
import type { TabId } from '../types/meta';

export const BOTTOM_NAV_TAB_ORDER: readonly TabId[] = [
  'home',
  'chat',
  'rpg',
  'week',
  'insights',
] as const;

export const FULL_TAB_ORDER: Record<TabId, number> = {
  home: 0,
  chat: 1,
  rpg: 2,
  week: 3,
  insights: 4,
  mcp: 5,
};

export type TabDirection = -1 | 0 | 1;

export function getBottomNavTabIndex(tab: TabId): number {
  const idx = BOTTOM_NAV_TAB_ORDER.indexOf(tab);
  return idx >= 0 ? idx : 0;
}

export function resolveTabDirection(fromTab: TabId, toTab: TabId): TabDirection {
  if (fromTab === toTab) return 0;
  return FULL_TAB_ORDER[toTab] > FULL_TAB_ORDER[fromTab] ? 1 : -1;
}

export interface SlidingPillBounds {
  left: number;
  right: number;
  width: number;
}

export function computeSlidingPillBounds(params: {
  trackWidth: number;
  tabCount: number;
  activeIndex: number;
}): SlidingPillBounds {
  const { trackWidth, tabCount, activeIndex } = params;
  if (!Number.isFinite(trackWidth) || trackWidth <= 0 || !Number.isFinite(tabCount) || tabCount <= 0) {
    return { left: 0, right: 0, width: 0 };
  }
  const safeCount = Math.max(1, Math.floor(tabCount));
  const safeIndex = Math.max(0, Math.min(safeCount - 1, Math.floor(activeIndex)));
  const slotWidth = trackWidth / safeCount;
  const left = Number((safeIndex * slotWidth).toFixed(2));
  const right = Number(Math.max(0, trackWidth - (safeIndex + 1) * slotWidth).toFixed(2));
  return {
    left,
    right,
    width: Number(slotWidth.toFixed(2)),
  };
}

export function resolvePillEdgeTransitions(params: {
  direction: TabDirection;
  prefersReducedMotion: boolean;
}): {
  left: Transition;
  right: Transition;
} {
  const { direction, prefersReducedMotion } = params;
  if (prefersReducedMotion) {
    const snap: Transition = { duration: 0.01 };
    return { left: snap, right: snap };
  }
  if (direction > 0) {
    return {
      left: SLIDING_PILL_TRAILING_SPRING,
      right: SLIDING_PILL_LEADING_SPRING,
    };
  }
  if (direction < 0) {
    return {
      left: SLIDING_PILL_LEADING_SPRING,
      right: SLIDING_PILL_TRAILING_SPRING,
    };
  }
  const settle: Transition = { duration: 0 };
  return { left: settle, right: settle };
}

export function buildTabTransitionMotionProps(params: {
  direction: TabDirection;
  isChat: boolean;
  prefersReducedMotion: boolean;
}): {
  initial: { opacity: number; x?: number };
  animate: { opacity: number; x?: number };
  transition: Transition;
} {
  const { direction, isChat, prefersReducedMotion } = params;
  if (prefersReducedMotion) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      transition: { duration: TAB_TRANSITION_TIMING.reducedDurationSec },
    };
  }
  if (isChat || direction === 0) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      transition: {
        duration: TAB_TRANSITION_TIMING.fadeDurationSec,
        ease: TAB_TRANSITION_TIMING.ease,
      },
    };
  }
  return {
    initial: {
      opacity: 0,
      x: direction > 0 ? TAB_TRANSITION_TIMING.slideOffsetPx : -TAB_TRANSITION_TIMING.slideOffsetPx,
    },
    animate: { opacity: 1, x: 0 },
    transition: {
      duration: TAB_TRANSITION_TIMING.durationSec,
      ease: TAB_TRANSITION_TIMING.ease,
    },
  };
}
