/**
 * P22 — Consolidated META Design System Primitives.
 * Reuses existing CSS custom properties and MotionPrimitives without introducing
 * duplicate styling systems or hardcoded theme colors.
 */

import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { SPRING_SNAPPY } from './MotionPrimitives';

export interface ActivityRingProps {
  percent: number;
  size?: number;
  strokeWidth?: number;
  colorVar?: string;
  label?: string;
}

/** Apple-Fitness-inspired minimalist progress ring using native theme tokens. */
export const ActivityRing: React.FC<ActivityRingProps> = ({
  percent,
  size = 56,
  strokeWidth = 5,
  colorVar = 'var(--accent)',
  label,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={label ?? `${clamped}%`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--ring-track)"
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={colorVar}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={prefersReducedMotion ? false : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: dashOffset }}
          transition={prefersReducedMotion ? { duration: 0.08 } : SPRING_SNAPPY}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="absolute text-[11px] font-semibold" style={{ color: 'var(--text-primary)' }}>
        {clamped}%
      </span>
    </div>
  );
};

export interface EditorialMetricCardProps {
  label: string;
  value: string | number;
  hint?: string;
  icon?: React.ReactNode;
  accentColor?: string;
  hero?: boolean;
  onClick?: () => void;
}

export const EditorialMetricCard: React.FC<EditorialMetricCardProps> = ({
  label,
  value,
  hint,
  icon,
  accentColor = 'var(--accent)',
  hero = false,
  onClick,
}) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`p-5 rounded-[20px] text-left w-full ${onClick ? 'transition-transform active:scale-[0.98]' : ''}`}
      style={{
        backgroundColor: hero ? 'var(--bg-hero)' : 'var(--bg-card)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        {icon && <span style={{ color: accentColor }}>{icon}</span>}
      </div>
      <p
        className="text-2xl sm:text-3xl font-normal tracking-tight mt-2"
        style={{ fontFamily: 'var(--font-editorial)', color: 'var(--text-primary)' }}
      >
        {value}
      </p>
      {hint && (
        <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
          {hint}
        </p>
      )}
    </Tag>
  );
};
