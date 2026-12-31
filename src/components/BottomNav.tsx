import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Award, CalendarDays, LayoutGrid, Layers, MessageCircle, TrendingUp } from 'lucide-react';
import type { TabId } from '../types/meta';
import { triggerDockHaptic } from '../services/nativeBridge';
import {
  type TabDirection,
  computeSlidingPillBounds,
  resolvePillEdgeTransitions,
  resolveTabDirection,
} from '../utils/tabNavigationHelpers';

// Match the retained tab's CSS entrance so the selection and its content
// settle together on the exact same GPU compositor timeline.
const TAB_PILL_TRANSITION = {
  duration: 0.16,
  ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
};

export const DOCK_MORPH_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.9,
};

export type BottomNavTarget = TabId | 'spaces';

interface BottomNavProps {
  activeTab: TabId;
  activeTarget?: BottomNavTarget;
  onSelectTab: (tab: BottomNavTarget) => void;
  hidden?: boolean;
}

const TABS: {
  id: BottomNavTarget;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}[] = [
  { id: 'home', label: 'Home', icon: LayoutGrid },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'rpg', label: 'RPG', icon: Award },
  { id: 'week', label: 'Semana', icon: CalendarDays },
  { id: 'insights', label: 'Insights', icon: TrendingUp },
  { id: 'spaces', label: 'Espaços', icon: Layers },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  activeTarget,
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
  const pointerHandledTabRef = useRef<BottomNavTarget | null>(null);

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

  const effectiveTarget = activeTarget ?? activeTab;
  const rawActiveIndex = TABS.findIndex((tab) => tab.id === effectiveTarget);
  const hasDockTab = rawActiveIndex >= 0;
  const activeIndex = Math.max(0, rawActiveIndex);
  const pillBounds = computeSlidingPillBounds({
    trackWidth,
    tabCount: TABS.length,
    activeIndex,
  });
  const selectTab = (tab: BottomNavTarget) => {
    void triggerDockHaptic();
    onSelectTab(tab);
  };
  const edgeTransitions = resolvePillEdgeTransitions({
    direction: flightDirectionRef.current,
    prefersReducedMotion,
  });
  void edgeTransitions;

  return (
    <nav
      aria-label="Navegação principal"
      className="meta-global-dock fixed bottom-0 left-0 right-0 z-[90] flex justify-center pointer-events-none px-3 pb-[max(0.65rem,calc(var(--sab)+0.5rem))]"
    >
      <motion.div
        layoutId="meta-primary-dock-capsule"
        layout
        transition={prefersReducedMotion ? { duration: 0.01 } : DOCK_MORPH_SPRING}
        className="meta-glass-dock w-full max-w-[420px] pointer-events-auto rounded-full border p-[5px]"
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
          className="relative grid grid-cols-6 items-center h-[54px]"
        >
          {trackWidth > 0 && hasDockTab && (
            <span
              data-testid="bottom-nav-sliding-pill"
              aria-hidden="true"
              className="absolute inset-y-0 left-0 rounded-full pointer-events-none will-change-transform"
              style={{
                width: pillBounds.width,
                transform: `translate3d(${pillBounds.left}px, 0, 0)`,
                transition:
                  prefersReducedMotion || flightDirectionRef.current === 0
                    ? 'none'
                    : `transform ${TAB_PILL_TRANSITION.duration * 1000}ms cubic-bezier(${TAB_PILL_TRANSITION.ease.join(', ')})`,
                backgroundColor: 'var(--glass-accent, var(--nav-dock-pill))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.34)), inset 0 -1px 0 rgba(0, 0, 0, 0.16), 0 4px 14px var(--glass-accent-soft, rgba(0, 0, 0, 0.16))',
              }}
            />
          )}

          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = effectiveTarget === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onPointerDown={(event) => {
                  if (event.isPrimary && event.button === 0) {
                    event.currentTarget.dataset.pressed = 'true';
                    if (!isActive) {
                      pointerHandledTabRef.current = tab.id;
                      selectTab(tab.id);
                    } else {
                      // Active visual target can still be actionable (e.g. "Espaços" inside a
                      // workspace / Command Center must return to the Spaces launcher). Let the
                      // click handler run instead of swallowing it as an already-handled pointer.
                      pointerHandledTabRef.current = null;
                    }
                  }
                }}
                onClick={() => {
                  if (pointerHandledTabRef.current === tab.id) {
                    pointerHandledTabRef.current = null;
                    return;
                  }
                  selectTab(tab.id);
                }}
                onPointerUp={(event) => event.currentTarget.removeAttribute('data-pressed')}
                onPointerCancel={(event) => {
                  if (pointerHandledTabRef.current === tab.id) {
                    pointerHandledTabRef.current = null;
                  }
                  event.currentTarget.removeAttribute('data-pressed');
                }}
                onPointerLeave={(event) => event.currentTarget.removeAttribute('data-pressed')}
                onLostPointerCapture={(event) => event.currentTarget.removeAttribute('data-pressed')}
                onBlur={(event) => event.currentTarget.removeAttribute('data-pressed')}
                aria-label={tab.label}
                title={tab.label}
                aria-current={isActive ? 'page' : undefined}
                className="meta-nav-tab relative z-10 flex flex-col items-center justify-center gap-0.5 h-full min-w-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  color: isActive
                    ? 'var(--glass-accent-fg, var(--nav-dock-pill-fg))'
                    : 'var(--nav-dock-inactive)',
                  outlineColor: 'var(--glass-accent, var(--accent))',
                }}
              >
                <span
                  className="meta-nav-icon flex items-center justify-center"
                  data-active={isActive ? 'true' : 'false'}
                >
                  <Icon size={20} strokeWidth={isActive ? 2.25 : 1.75} />
                </span>
                <span
                  className="max-w-full truncate text-[9.5px] font-semibold leading-none tracking-[-0.01em]"
                  aria-hidden="true"
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </motion.div>
    </nav>
  );
};
