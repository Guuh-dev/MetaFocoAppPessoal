/**
 * P22 — Consolidated META Design System Primitives.
 * Reuses existing CSS custom properties and MotionPrimitives without introducing
 * duplicate styling systems or hardcoded theme colors.
 */

import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ORION_SPRING_SPATIAL, SPRING_SNAPPY } from './MotionPrimitives';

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
  const prefersReducedMotion = Boolean(useReducedMotion());
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const isComplete = clamped >= 100;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      {/* Subtle GPU-only completion pulse when ring reaches 100% (zero exaggerated neon) */}
      {isComplete && !prefersReducedMotion && (
        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            border: `${Math.max(1.5, strokeWidth * 0.35)}px solid ${colorVar}`,
          }}
          initial={{ scale: 0.94, opacity: 0.42 }}
          animate={{ scale: [0.96, 1.12, 1.12], opacity: [0.42, 0, 0] }}
          transition={{ duration: 1.35, ease: [0.22, 1, 0.36, 1], times: [0, 0.72, 1] }}
        />
      )}

      <motion.svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-label={label ?? `${clamped}%`}
        animate={
          isComplete && !prefersReducedMotion
            ? { scale: [1, 1.045, 1] }
            : { scale: 1 }
        }
        transition={
          isComplete && !prefersReducedMotion
            ? { duration: 0.55, ease: [0.22, 1, 0.36, 1] }
            : { duration: 0.08 }
        }
      >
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
          initial={prefersReducedMotion ? false : { strokeDashoffset: circumference, opacity: 0.7 }}
          animate={{ strokeDashoffset: dashOffset, opacity: 1 }}
          transition={
            prefersReducedMotion
              ? { duration: 0.08 }
              : {
                  strokeDashoffset: ORION_SPRING_SPATIAL,
                  opacity: { duration: 0.24 },
                }
          }
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </motion.svg>
      <motion.span
        key={clamped}
        initial={prefersReducedMotion ? false : { opacity: 0.75, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={prefersReducedMotion ? { duration: 0.06 } : SPRING_SNAPPY}
        className="absolute text-[11px] font-semibold tabular-nums"
        style={{ color: 'var(--text-primary)' }}
      >
        {clamped}%
      </motion.span>
    </div>
  );
};

export interface AnimatedProgressBarProps {
  percent: number;
  colorVar?: string;
  trackColorVar?: string;
  height?: number;
  className?: string;
  ariaLabel?: string;
  delay?: number;
}

/** GPU-accelerated horizontal progress bar using transform scaleX from left origin. */
export const AnimatedProgressBar: React.FC<AnimatedProgressBarProps> = ({
  percent,
  colorVar = 'var(--accent)',
  trackColorVar = 'var(--ring-track)',
  height = 8,
  className = '',
  ariaLabel,
  delay = 0,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const clamped = Math.max(0, Math.min(100, percent));
  const ratio = clamped / 100;

  return (
    <div
      role={ariaLabel ? 'progressbar' : undefined}
      aria-label={ariaLabel}
      aria-valuenow={ariaLabel ? Math.round(clamped) : undefined}
      aria-valuemin={ariaLabel ? 0 : undefined}
      aria-valuemax={ariaLabel ? 100 : undefined}
      className={`w-full rounded-full overflow-hidden ${className}`}
      style={{ height, backgroundColor: trackColorVar }}
    >
      <motion.div
        className="w-full h-full rounded-full"
        style={{
          backgroundColor: colorVar,
          transformOrigin: 'left center',
        }}
        initial={prefersReducedMotion ? false : { scaleX: 0 }}
        animate={{ scaleX: ratio }}
        transition={
          prefersReducedMotion
            ? { duration: 0.08 }
            : { ...ORION_SPRING_SPATIAL, delay }
        }
      />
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
      className={`${hero ? 'meta-glass-card-hero' : 'meta-glass-card'} p-5 text-left w-full ${onClick ? 'transition-transform active:scale-[0.985]' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        {icon && <span style={{ color: accentColor }}>{icon}</span>}
      </div>
      <p
        className="text-2xl sm:text-3xl font-normal tracking-tight tabular-nums mt-2"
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
