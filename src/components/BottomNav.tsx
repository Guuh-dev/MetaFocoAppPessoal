import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Award, CalendarDays, LayoutGrid, MessageCircle, TrendingUp } from 'lucide-react';
import type { TabId } from '../types/meta';
import { SPRING_SNAPPY } from './MotionPrimitives';
import {
  type TabDirection,
  computeSlidingPillBounds,
  getBottomNavTabIndex,
  resolvePillEdgeTransitions,
  resolveTabDirection,
} from '../utils/tabNavigationHelpers';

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

  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 left-0 right-0 z-30 flex justify-center pointer-events-none px-4 pb-[max(0.85rem,calc(env(safe-area-inset-bottom,0px)+0.55rem))]"
    >
      <div
        className="w-full max-w-[358px] pointer-events-auto rounded-full border p-1.5 transition-colors duration-200"
        style={{
          backgroundColor: 'var(--nav-dock-bg)',
          borderColor: 'var(--nav-dock-border)',
          boxShadow: 'var(--nav-dock-shadow)',
        }}
      >
        <div
          ref={trackRef}
          data-testid="bottom-nav-track"
          className="relative grid grid-cols-5 items-center h-[48px]"
        >
          {trackWidth > 0 && (
            <motion.span
              data-testid="bottom-nav-sliding-pill"
              aria-hidden="true"
              initial={false}
              animate={{
                left: pillBounds.left,
                right: pillBounds.right,
              }}
              transition={{
                left: edgeTransitions.left,
                right: edgeTransitions.right,
              }}
              className="absolute inset-y-0 rounded-full pointer-events-none"
              style={{
                backgroundColor: 'var(--nav-dock-pill)',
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
                whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_SNAPPY}
                aria-label={tab.label}
                title={tab.label}
                aria-current={isActive ? 'page' : undefined}
                className="relative z-10 flex items-center justify-center h-full rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  color: isActive ? 'var(--nav-dock-pill-fg)' : 'var(--nav-dock-inactive)',
                  outlineColor: 'var(--accent)',
                }}
              >
                <motion.span
                  className="flex items-center justify-center"
                  animate={
                    prefersReducedMotion
                      ? { scale: 1, y: 0 }
                      : { scale: isActive ? 1.12 : 0.96, y: isActive ? -0.5 : 0 }
                  }
                  transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_SNAPPY}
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
