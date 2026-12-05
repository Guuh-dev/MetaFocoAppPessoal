import React from 'react';
import { Capacitor } from '@capacitor/core';
import { motion, useReducedMotion } from 'motion/react';
import { Award, CalendarDays, LayoutGrid, MessageCircle, TrendingUp } from 'lucide-react';
import type { TabId } from '../types/meta';
import { SPRING_SNAPPY } from './MotionPrimitives';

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
  const prefersReducedMotion = useReducedMotion();
  const isNativeApp = Capacitor.isNativePlatform();
  const pillTransition = prefersReducedMotion ? { duration: 0.08 } : SPRING_SNAPPY;

  if (hidden) {
    return null;
  }

  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 left-0 right-0 z-30 flex justify-center pointer-events-none"
    >
      <div
        className={`w-full pointer-events-auto border-t px-1.5 pt-2.5 pb-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+0.85rem))] transition-colors duration-200 ${
          isNativeApp
            ? ''
            : 'md:max-w-[430px] md:border-x md:border-b md:mb-4 md:rounded-b-[36px]'
        }`}
        style={{
          backgroundColor: 'var(--bg-app)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="grid grid-cols-5 items-center gap-0.5">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <motion.button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                transition={pillTransition}
                aria-current={isActive ? 'page' : undefined}
                className="flex flex-col items-center justify-center min-h-[48px] gap-1 rounded-2xl transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  color: isActive ? 'var(--accent)' : 'var(--text-secondary)',
                  outlineColor: 'var(--accent)',
                }}
              >
                <span className="relative flex items-center justify-center w-11 h-7 rounded-full">
                  {isActive && (
                    <motion.span
                      layoutId="bottom-nav-active-pill"
                      transition={pillTransition}
                      className="absolute inset-0 rounded-full"
                      style={{ backgroundColor: 'var(--bg-nav-pill)' }}
                      aria-hidden="true"
                    />
                  )}
                  <motion.span
                    className="relative z-10 flex items-center justify-center"
                    animate={
                      prefersReducedMotion
                        ? undefined
                        : { y: isActive ? -0.5 : 0, scale: isActive ? 1.05 : 1 }
                    }
                    transition={pillTransition}
                  >
                    <Icon size={19} strokeWidth={isActive ? 2.15 : 1.75} />
                  </motion.span>
                </span>
                <span
                  className={`text-[10.5px] leading-none whitespace-nowrap transition-opacity duration-200 ${
                    isActive ? 'font-semibold opacity-100' : 'font-medium opacity-85'
                  }`}
                >
                  {tab.label}
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
