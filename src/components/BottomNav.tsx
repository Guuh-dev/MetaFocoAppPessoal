import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Award, CalendarDays, LayoutGrid, MessageCircle, TrendingUp } from 'lucide-react';
import type { TabId } from '../types/meta';
import {
  BOTTOM_NAV_TAB_ORDER,
  type TabDirection,
  computeSlidingPillBounds,
  getBottomNavTabIndex,
  resolvePillEdgeTransitions,
  resolveTabDirection,
} from '../utils/tabNavigationHelpers';

const LIQUID_DOCK_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 240,
  damping: 24,
  mass: 1,
};

const LIQUID_DOCK_TAP_SPRING = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 26,
  mass: 0.9,
};

// Match the retained tab's CSS entrance so the selection and its content
// settle together instead of the pill continuing to move after the new view.
const TAB_PILL_TRANSITION = {
  duration: 0.21,
  ease: [0.2, 0.65, 0.3, 1] as [number, number, number, number],
};

interface BottomNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  hidden?: boolean;
}

const TABS: {
  id: TabId;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}[] = [
  { id: 'home', label: 'Home', icon: LayoutGrid },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'rpg', label: 'RPG', icon: Award },
  { id: 'week', label: 'Semana', icon: CalendarDays },
  { id: 'insights', label: 'Insights', icon: TrendingUp },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelectTab,
  hidden = false,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const activeTabRef = useRef<TabId>(activeTab);
  activeTabRef.current = activeTab;
  const prevTabRef = useRef<TabId>(activeTab);
  const flightDirectionRef = useRef<TabDirection>(0);
  const lastTrackWidthRef = useRef<number>(0);

  if (prevTabRef.current !== activeTab) {
    flightDirectionRef.current = resolveTabDirection(prevTabRef.current, activeTab);
  }

  useEffect(() => {
    prevTabRef.current = activeTab;
  }, [activeTab]);

  // Keep only [hidden] in dependencies so tab changes never reset the track observer or cancel springs
  useEffect(() => {
    if (hidden) {
      lastTrackWidthRef.current = 0;
      return;
    }
    const track = trackRef.current;
    if (!track) return;

    const updateMeasuredWidth = (measured: number) => {
      if (!Number.isFinite(measured) || measured <= 0) return;
      if (Math.abs(measured - lastTrackWidthRef.current) > 0.5) {
        lastTrackWidthRef.current = measured;
        if (prevTabRef.current === activeTabRef.current) {
          flightDirectionRef.current = 0;
        }
        setTrackWidth(measured);
      }
    };

    updateMeasuredWidth(track.getBoundingClientRect().width);

    if (typeof ResizeObserver === 'undefined') {
      const handleResize = () => updateMeasuredWidth(track.getBoundingClientRect().width);
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }

    const observer = new ResizeObserver((entries) => {
      const entryWidth = entries[0]?.contentRect?.width;
      const measured =
        typeof entryWidth === 'number' && entryWidth > 0
          ? entryWidth
          : track.getBoundingClientRect().width;
      updateMeasuredWidth(measured);
    });

    observer.observe(track);
    return () => observer.disconnect();
  }, [hidden]);

  if (hidden) {
    return null;
  }

  const hasDockTab = BOTTOM_NAV_TAB_ORDER.includes(activeTab);
  const activeIndex = getBottomNavTabIndex(activeTab);
  const pillBounds = computeSlidingPillBounds({
    trackWidth,
    tabCount: TABS.length,
    activeIndex,
  });
  const edgeTransitions = resolvePillEdgeTransitions({
    direction: flightDirectionRef.current,
    prefersReducedMotion,
  });

  const pillSlideTransition = prefersReducedMotion
    ? edgeTransitions.left
    : flightDirectionRef.current === 0
      ? { duration: 0 }
      : TAB_PILL_TRANSITION;

  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 left-0 right-0 z-30 flex justify-center pointer-events-none px-4 pb-[max(0.85rem,calc(env(safe-area-inset-bottom,0px)+0.55rem))]"
    >
      <div
        className="meta-glass-dock w-full max-w-[358px] pointer-events-auto rounded-full border p-[5px] transition-colors duration-200"
        style={{
          backgroundColor: 'var(--glass-dock-bg, var(--glass-surface-strong, var(--nav-dock-bg)))',
          borderColor: 'var(--glass-rim-side, var(--nav-dock-border))',
          boxShadow:
            'inset 0 1px 0 var(--glass-rim-top, rgba(255, 255, 255, 0.22)), inset 0 -1px 0 var(--glass-rim-side, var(--nav-dock-border)), var(--glass-shadow, var(--nav-dock-shadow))',
        }}
      >
        <div
          ref={trackRef}
          data-testid="bottom-nav-track"
          className="relative grid grid-cols-5 items-center h-[46px]"
        >
          {trackWidth > 0 && hasDockTab && (
            <motion.span
              data-testid="bottom-nav-sliding-pill"
              aria-hidden="true"
              initial={false}
              animate={{
                x: pillBounds.left,
              }}
              transformTemplate={({ x }) => `translate3d(${x ?? 0}, 0, 0)`}
              transition={pillSlideTransition}
              className="absolute inset-y-0 left-0 rounded-full pointer-events-none will-change-transform"
              style={{
                width: pillBounds.width,
                backgroundColor: 'var(--glass-accent, var(--nav-dock-pill))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.34)), inset 0 -1px 0 rgba(0, 0, 0, 0.16), 0 4px 14px var(--glass-accent-soft, rgba(0, 0, 0, 0.16))',
              }}
            />
          )}

          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <motion.button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                onPointerDown={(event) => {
                  if (event.isPrimary && event.button === 0) {
                    event.currentTarget.dataset.pressed = 'true';
                  }
                }}
                onPointerUp={(event) => event.currentTarget.removeAttribute('data-pressed')}
                onPointerCancel={(event) => event.currentTarget.removeAttribute('data-pressed')}
                onPointerLeave={(event) => event.currentTarget.removeAttribute('data-pressed')}
                onLostPointerCapture={(event) => event.currentTarget.removeAttribute('data-pressed')}
                onBlur={(event) => event.currentTarget.removeAttribute('data-pressed')}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                transition={prefersReducedMotion ? { duration: 0.01 } : LIQUID_DOCK_TAP_SPRING}
                aria-label={tab.label}
                title={tab.label}
                aria-current={isActive ? 'page' : undefined}
                className="meta-nav-tab relative z-10 flex items-center justify-center h-full rounded-full transition-colors duration-200 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  color: isActive
                    ? 'var(--glass-accent-fg, var(--nav-dock-pill-fg))'
                    : 'var(--nav-dock-inactive)',
                  outlineColor: 'var(--glass-accent, var(--accent))',
                }}
              >
                <motion.span
                  className="flex items-center justify-center will-change-transform"
                  animate={
                    prefersReducedMotion
                      ? { scale: 1, y: 0 }
                      : { scale: isActive ? 1.1 : 0.96, y: isActive ? -0.5 : 0 }
                  }
                  transition={prefersReducedMotion ? { duration: 0.01 } : LIQUID_DOCK_PILL_SPRING}
                >
                  <Icon size={20} strokeWidth={isActive ? 2.25 : 1.75} />
                </motion.span>
              </motion.button>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
