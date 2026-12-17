import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CLAUDE_GHOST_EASE, SPRING_SNAPPY } from '../MotionPrimitives';

export interface ClaudeStarburstMarkProps {
  size?: number;
  animate?: boolean;
  thinking?: boolean;
  className?: string;
}

/**
 * Authentic 12-spoke organic Claude starburst mark (#D97757).
 * Features slight organic ray-length cadence, spring entrance, calm breathing,
 * and smooth continuous rotation when `thinking` is active.
 */
const STARBURST_SPOKES: ReadonlyArray<{ angleDeg: number; innerR: number; outerR: number }> = [
  { angleDeg: 0, innerR: 2.3, outerR: 13.9 },
  { angleDeg: 29, innerR: 2.5, outerR: 12.8 },
  { angleDeg: 61, innerR: 2.3, outerR: 13.6 },
  { angleDeg: 90, innerR: 2.4, outerR: 13.1 },
  { angleDeg: 119, innerR: 2.5, outerR: 13.8 },
  { angleDeg: 151, innerR: 2.3, outerR: 12.7 },
  { angleDeg: 180, innerR: 2.4, outerR: 13.9 },
  { angleDeg: 209, innerR: 2.5, outerR: 12.9 },
  { angleDeg: 241, innerR: 2.3, outerR: 13.7 },
  { angleDeg: 270, innerR: 2.4, outerR: 13.0 },
  { angleDeg: 299, innerR: 2.5, outerR: 13.8 },
  { angleDeg: 331, innerR: 2.3, outerR: 12.8 },
];

export const ClaudeStarburstMark: React.FC<ClaudeStarburstMarkProps> = ({
  size = 36,
  animate = true,
  thinking = false,
  className = '',
}) => {
  const shouldReduceMotion = useReducedMotion();
  const canAnimate = !shouldReduceMotion && (animate || thinking);

  return (
    <motion.span
      aria-hidden="true"
      initial={canAnimate && animate ? { opacity: 0, scale: 0.78, rotate: -18 } : false}
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      transition={SPRING_SNAPPY}
      className={`inline-flex shrink-0 items-center justify-center select-none ${className}`}
      style={{ width: size, height: size, color: 'var(--claude-coral, #D97757)' }}
    >
      <motion.svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        animate={
          shouldReduceMotion
            ? undefined
            : thinking
              ? { rotate: 360, scale: [1, 1.06, 1] }
              : animate
                ? { scale: [1, 1.035, 1] }
                : undefined
        }
        transition={
          shouldReduceMotion
            ? undefined
            : thinking
              ? {
                  rotate: { duration: 2.4, repeat: Infinity, ease: 'linear' },
                  scale: { duration: 1.4, repeat: Infinity, ease: 'easeInOut' },
                }
              : animate
                ? { duration: 4.2, repeat: Infinity, ease: 'easeInOut' }
                : undefined
        }
      >
        <circle cx="16" cy="16" r="2.7" fill="currentColor" />
        {STARBURST_SPOKES.map((spoke) => {
          const rad = ((spoke.angleDeg - 90) * Math.PI) / 180;
          const x1 = 16 + Math.cos(rad) * spoke.innerR;
          const y1 = 16 + Math.sin(rad) * spoke.innerR;
          const x2 = 16 + Math.cos(rad) * spoke.outerR;
          const y2 = 16 + Math.sin(rad) * spoke.outerR;
          return (
            <line
              key={spoke.angleDeg}
              x1={x1.toFixed(2)}
              y1={y1.toFixed(2)}
              x2={x2.toFixed(2)}
              y2={y2.toFixed(2)}
              stroke="currentColor"
              strokeWidth="2.35"
              strokeLinecap="round"
            />
          );
        })}
      </motion.svg>
    </motion.span>
  );
};

export interface ClaudeGhostIconProps {
  size?: number;
  active?: boolean;
  className?: string;
}

const GHOST_OUTER_PATH =
  'M 5 11.4 C 5 6.95 8.13 3.6 12 3.6 C 15.87 3.6 19 6.95 19 11.4 L 19 18.8 C 19 19.45 18.22 19.8 17.72 19.38 L 16.65 18.45 C 16.22 18.08 15.58 18.08 15.15 18.45 L 13.85 19.55 C 13.32 20.0 12.68 20.0 12.15 19.55 L 12 19.42 L 11.85 19.55 C 11.32 20.0 10.68 20.0 10.15 19.55 L 8.85 18.45 C 8.42 18.08 7.78 18.08 7.35 18.45 L 6.28 19.38 C 5.78 19.8 5 19.45 5 18.8 Z';

const GHOST_FILLED_CUTOUT_PATH = `${GHOST_OUTER_PATH} M 9.55 9.65 A 1.25 1.65 0 1 0 9.55 12.95 A 1.25 1.65 0 1 0 9.55 9.65 Z M 14.45 9.65 A 1.25 1.65 0 1 0 14.45 12.95 A 1.25 1.65 0 1 0 14.45 9.65 Z`;

/**
 * Claude Anonymous-mode ghost icon (00:00 top-right outline, 00:09 solid filled with cutout eyes).
 */
export const ClaudeGhostIcon: React.FC<ClaudeGhostIconProps> = ({
  size = 20,
  active = false,
  className = '',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {active ? (
        <path d={GHOST_FILLED_CUTOUT_PATH} fill="currentColor" fillRule="evenodd" clipRule="evenodd" />
      ) : (
        <>
          <path
            d={GHOST_OUTER_PATH}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <ellipse cx="9.6" cy="11.3" rx="1.08" ry="1.42" fill="currentColor" />
          <ellipse cx="14.4" cy="11.3" rx="1.08" ry="1.42" fill="currentColor" />
        </>
      )}
    </svg>
  );
};

export interface ClaudeFlyingGhostOverlayProps {
  triggerKey: number;
  active: boolean;
}

interface ActiveGhostFlight {
  id: number;
  toCenter: boolean;
}

/**
 * Flying ghost sprite overlay matching 00:08 (glides diagonally from top-right pill to center)
 * and 00:10 (glides from center back up into the top-right pill).
 */
export const ClaudeFlyingGhostOverlay: React.FC<ClaudeFlyingGhostOverlayProps> = ({
  triggerKey,
  active,
}) => {
  const shouldReduceMotion = useReducedMotion();
  const lastTriggerRef = useRef<number>(triggerKey);
  const [flight, setFlight] = useState<ActiveGhostFlight | null>(null);

  useEffect(() => {
    if (triggerKey <= 0 || triggerKey === lastTriggerRef.current) {
      lastTriggerRef.current = triggerKey;
      return;
    }
    lastTriggerRef.current = triggerKey;

    if (shouldReduceMotion) {
      return;
    }

    setFlight({ id: triggerKey, toCenter: active });
    const timer = window.setTimeout(() => {
      setFlight((current) => (current?.id === triggerKey ? null : current));
    }, 560);

    return () => window.clearTimeout(timer);
  }, [triggerKey, active, shouldReduceMotion]);

  if (shouldReduceMotion) {
    return null;
  }

  return (
    <AnimatePresence>
      {flight && (
        <div
          key={flight.id}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-50 overflow-hidden"
        >
          <motion.div
            initial={
              flight.toCenter
                ? {
                    left: 'calc(100% - 46px)',
                    top: '22px',
                    scale: 0.52,
                    rotate: -18,
                    opacity: 0.92,
                  }
                : {
                    left: '50%',
                    top: '39%',
                    scale: 1,
                    rotate: 14,
                    opacity: 1,
                  }
            }
            animate={
              flight.toCenter
                ? {
                    left: ['calc(100% - 46px)', '63%', '50%'],
                    top: ['22px', '23%', '39%'],
                    scale: [0.52, 0.92, 1.02],
                    rotate: [-18, -12, 0],
                    opacity: [0.95, 1, 0],
                  }
                : {
                    left: ['50%', '66%', 'calc(100% - 52px)'],
                    top: ['39%', '22%', '22px'],
                    scale: [1, 0.86, 0.46],
                    rotate: [10, 16, 6],
                    opacity: [1, 0.96, 0],
                  }
            }
            exit={{ opacity: 0 }}
            transition={{
              duration: 0.5,
              ease: CLAUDE_GHOST_EASE,
              times: [0, 0.55, 1],
            }}
            style={{
              position: 'absolute',
              transform: 'translate(-50%, -50%)',
              color: 'var(--claude-text-primary, #F2F0EA)',
              filter: 'drop-shadow(0 8px 18px rgba(0, 0, 0, 0.36))',
            }}
          >
            <ClaudeGhostIcon size={40} active />
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export interface ClaudePixelCodeMascotProps {
  className?: string;
}

interface MascotPixelFrame {
  offsetX: number;
  offsetY: number;
  leftEar: boolean;
  rightSnoutWidth: number;
  eyes: ReadonlyArray<{ x: number; y: number; h: number }>;
  legs: ReadonlyArray<{ x: number; h: number }>;
}

const MASCOT_PIXEL_FRAMES: ReadonlyArray<MascotPixelFrame> = [
  // Frame 0 (00:31-00:32): Front-facing symmetrical terracotta pixel creature
  {
    offsetX: 0,
    offsetY: 0,
    leftEar: true,
    rightSnoutWidth: 1,
    eyes: [
      { x: 2.3, y: 1.7, h: 1.4 },
      { x: 6.7, y: 1.7, h: 1.4 },
    ],
    legs: [
      { x: 1, h: 2 },
      { x: 3, h: 2 },
      { x: 6, h: 2 },
      { x: 8, h: 2 },
    ],
  },
  // Frame 1: Quick cute front blink before turning right
  {
    offsetX: 0,
    offsetY: 0,
    leftEar: true,
    rightSnoutWidth: 1,
    eyes: [
      { x: 2.3, y: 2.2, h: 0.45 },
      { x: 6.7, y: 2.2, h: 0.45 },
    ],
    legs: [
      { x: 1, h: 2 },
      { x: 3, h: 2 },
      { x: 6, h: 2 },
      { x: 8, h: 2 },
    ],
  },
  // Frame 2 (00:33): Turned right, snout extended, stepping legs stride A
  {
    offsetX: 3,
    offsetY: -1.5,
    leftEar: false,
    rightSnoutWidth: 2,
    eyes: [
      { x: 5.2, y: 1.6, h: 1.35 },
      { x: 8.1, y: 1.6, h: 1.35 },
    ],
    legs: [
      { x: 1, h: 1.3 },
      { x: 3.5, h: 2.2 },
      { x: 6.2, h: 1.3 },
      { x: 8.5, h: 2.2 },
    ],
  },
  // Frame 3 (00:34): Low pixel trot right, alternating leg stride B
  {
    offsetX: 5,
    offsetY: 2.5,
    leftEar: true,
    rightSnoutWidth: 2,
    eyes: [
      { x: 5.4, y: 1.8, h: 1.35 },
      { x: 8.3, y: 1.8, h: 1.35 },
    ],
    legs: [
      { x: 0.6, h: 2.1 },
      { x: 3.2, h: 1.2 },
      { x: 6.0, h: 2.1 },
      { x: 8.8, h: 1.2 },
    ],
  },
];

/**
 * Animated terracotta (#D97757) pixel-art mascot from Code tab (00:31–00:34),
 * surrounded by subtle floating `</>`, `{ }`, git-branch, and sparkle glyphs.
 */
export const ClaudePixelCodeMascot: React.FC<ClaudePixelCodeMascotProps> = ({
  className = '',
}) => {
  const shouldReduceMotion = useReducedMotion();
  const [frameIndex, setFrameIndex] = useState(0);

  useEffect(() => {
    if (shouldReduceMotion) {
      setFrameIndex(0);
      return;
    }
    const interval = window.setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % MASCOT_PIXEL_FRAMES.length);
    }, 440);
    return () => window.clearInterval(interval);
  }, [shouldReduceMotion]);

  const frame = MASCOT_PIXEL_FRAMES[frameIndex] ?? MASCOT_PIXEL_FRAMES[0];
  const px = 4.6;
  const baseX = 97 + frame.offsetX;
  const baseY = 42 + frame.offsetY;

  return (
    <div
      aria-hidden="true"
      className={`relative inline-flex items-center justify-center select-none ${className}`}
    >
      <svg
        width="244"
        height="98"
        viewBox="0 0 244 98"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible"
      >
        {/* Floating ambient code glyphs (00:31-00:34 arc around mascot) */}
        <motion.g
          style={{ color: 'var(--claude-text-primary, #F2F0EA)', opacity: 0.24 }}
          animate={shouldReduceMotion ? undefined : { y: [0, -2.5, 0] }}
          transition={
            shouldReduceMotion
              ? undefined
              : { duration: 3.6, repeat: Infinity, ease: 'easeInOut' }
          }
        >
          {/* Far-left </> glyph */}
          <path
            d="M27 53L22 57.5L27 62M36 53L41 57.5L36 62M33.2 51.5L29.8 63.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Upper-left branching node / scissors-like git fork */}
          <circle cx="64" cy="36" r="2.2" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="64" cy="45" r="2.2" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M66 37.2L75 44M66 43.8L75 37"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          {/* Top-left 6-spoke sparkle */}
          <path
            d="M95 17V25M91.5 19L98.5 23M98.5 19L91.5 23"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </motion.g>

        <motion.g
          style={{ color: 'var(--claude-text-primary, #F2F0EA)', opacity: 0.24 }}
          animate={shouldReduceMotion ? undefined : { y: [0, 2.5, 0] }}
          transition={
            shouldReduceMotion
              ? undefined
              : { duration: 3.9, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }
          }
        >
          {/* Top-right terminal / spark wand */}
          <path
            d="M150 24L156 18M148 17.5V19.5M157.5 22.5H159.5"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          {/* Mid-right { } curly braces */}
          <path
            d="M175 35C173.2 35 172.5 35.8 172.5 37.3V39C172.5 40.1 171.6 40.8 170.5 40.8C171.6 40.8 172.5 41.5 172.5 42.6V44.3C172.5 45.8 173.2 46.6 175 46.6M181 35C182.8 35 183.5 35.8 183.5 37.3V39C183.5 40.1 184.4 40.8 185.5 40.8C184.4 40.8 183.5 41.5 183.5 42.6V44.3C183.5 45.8 182.8 46.6 181 46.6"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Far-right git graph nodes */}
          <circle cx="209" cy="57" r="2.1" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="218" cy="52" r="2.1" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="218" cy="62" r="2.1" stroke="currentColor" strokeWidth="1.4" />
          <path
            d="M211 56L216 53M211 58L216 61"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </motion.g>

        {/* Terracotta (#D97757) crisp pixel-art creature */}
        <g shapeRendering="crispEdges" style={{ color: 'var(--claude-coral, #D97757)' }}>
          {/* Main pixel body (10x5 pixel blocks) */}
          <rect x={baseX} y={baseY} width={10 * px} height={5 * px} fill="currentColor" />

          {/* Left pixel arm/ear */}
          {frame.leftEar && (
            <rect
              x={baseX - px}
              y={baseY + 2 * px}
              width={px}
              height={1.4 * px}
              fill="currentColor"
            />
          )}

          {/* Right pixel arm / walking snout */}
          <rect
            x={baseX + 10 * px}
            y={baseY + 2 * px}
            width={frame.rightSnoutWidth * px}
            height={1.4 * px}
            fill="currentColor"
          />

          {/* 4 stepping pixel legs */}
          {frame.legs.map((leg, idx) => (
            <rect
              key={idx}
              x={baseX + leg.x * px}
              y={baseY + 5 * px}
              width={1.05 * px}
              height={leg.h * px}
              fill="currentColor"
            />
          ))}

          {/* Cutout dark pixel eyes */}
          {frame.eyes.map((eye, idx) => (
            <rect
              key={idx}
              x={baseX + eye.x * px}
              y={baseY + eye.y * px}
              width={0.95 * px}
              height={eye.h * px}
              fill="var(--claude-card-inset, #141413)"
            />
          ))}
        </g>
      </svg>
    </div>
  );
};

export interface ClaudeVoiceWaveformButtonProps {
  onClick?: () => void;
  active?: boolean;
  size?: number;
  ariaLabel?: string;
  className?: string;
}

const WAVEFORM_BARS: ReadonlyArray<{ x: number; restH: number; activeH: [number, number, number] }> = [
  { x: 4.3, restH: 3.8, activeH: [3.8, 7.6, 3.8] },
  { x: 7.15, restH: 8.2, activeH: [8.2, 4.4, 9.6] },
  { x: 10.0, restH: 11.8, activeH: [11.8, 6.4, 12.6] },
  { x: 12.85, restH: 8.2, activeH: [7.6, 11.2, 7.6] },
  { x: 15.7, restH: 3.8, activeH: [3.8, 7.2, 3.8] },
];

/**
 * Circular filled #F2F0EA (dark) / #1C1917 (light) voice waveform button `(|||)`
 * matching 00:00, 00:02, and 00:35.
 */
export const ClaudeVoiceWaveformButton: React.FC<ClaudeVoiceWaveformButtonProps> = ({
  onClick,
  active = false,
  size = 34,
  ariaLabel = 'Modo de voz',
  className = '',
}) => {
  const shouldReduceMotion = useReducedMotion();
  const iconSize = Math.round(size * 0.58);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={active}
      className={`inline-flex shrink-0 items-center justify-center rounded-full transition-transform duration-150 active:scale-95 focus:outline-none focus-visible:ring-2 ${className}`}
      style={{
        width: size,
        height: size,
        backgroundColor: active
          ? 'var(--claude-coral, #D97757)'
          : 'var(--claude-cta-bg, #F2F0EA)',
        color: active ? '#141413' : 'var(--claude-cta-fg, #141413)',
      }}
    >
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 20 20"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {WAVEFORM_BARS.map((bar, idx) => {
          const y1 = 10 - bar.restH / 2;
          const y2 = 10 + bar.restH / 2;
          if (active && !shouldReduceMotion) {
            return (
              <motion.line
                key={bar.x}
                x1={bar.x}
                x2={bar.x}
                initial={{ y1, y2 }}
                animate={{
                  y1: bar.activeH.map((h) => 10 - h / 2),
                  y2: bar.activeH.map((h) => 10 + h / 2),
                }}
                transition={{
                  duration: 0.72,
                  repeat: Infinity,
                  repeatType: 'mirror',
                  ease: 'easeInOut',
                  delay: idx * 0.09,
                }}
                stroke="currentColor"
                strokeWidth="1.85"
                strokeLinecap="round"
              />
            );
          }
          return (
            <line
              key={bar.x}
              x1={bar.x}
              y1={y1}
              x2={bar.x}
              y2={y2}
              stroke="currentColor"
              strokeWidth="1.85"
              strokeLinecap="round"
            />
          );
        })}
      </svg>
    </button>
  );
};

export interface ClaudeNavIconProps {
  size?: number;
  active?: boolean;
  className?: string;
}

/**
 * Native Claude mobile top-left 2-line asymmetric drawer menu icon (`=`) at 00:00.
 */
export const ClaudeHamburgerIcon: React.FC<ClaudeNavIconProps> = ({
  size = 20,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <line
      x1="5"
      y1="9.25"
      x2="19"
      y2="9.25"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    <line
      x1="5"
      y1="14.75"
      x2="14.5"
      y2="14.75"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * Native Claude mobile Tab 1 (`Chat`) speech-node icon (filled at 00:00, outline at 00:19).
 */
export const ClaudeNavChatIcon: React.FC<ClaudeNavIconProps> = ({
  size = 22,
  active = false,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {active ? (
      <>
        <path
          d="M10.8 4.6C6.93 4.6 3.8 7.52 3.8 11.12C3.8 12.78 4.46 14.29 5.56 15.44L4.7 18.02C4.54 18.5 5.0 18.95 5.47 18.77L8.24 17.72C9.04 17.98 9.9 18.12 10.8 18.12C14.67 18.12 17.8 15.2 17.8 11.6C17.8 7.73 14.67 4.6 10.8 4.6Z"
          fill="currentColor"
        />
        <circle cx="18.6" cy="17.5" r="2.1" fill="currentColor" />
      </>
    ) : (
      <>
        <path
          d="M10.8 5.1C7.21 5.1 4.3 7.8 4.3 11.15C4.3 12.7 4.92 14.11 5.95 15.18L5.18 17.65L7.86 16.65C8.74 16.99 9.74 17.18 10.8 17.18C14.39 17.18 17.3 14.48 17.3 11.14C17.3 7.8 14.39 5.1 10.8 5.1Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="18.5" cy="17.4" r="1.85" stroke="currentColor" strokeWidth="1.75" />
      </>
    )}
  </svg>
);

/**
 * Native Claude mobile Tab 2 (`Projetos`) archive-box icon (outline at 00:00, filled at 00:19).
 */
export const ClaudeNavProjectsIcon: React.FC<ClaudeNavIconProps> = ({
  size = 22,
  active = false,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {active ? (
      <>
        <rect x="3.5" y="4.5" width="17" height="3.6" rx="1.3" fill="currentColor" />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M5 9.3C5 8.86 5.36 8.5 5.8 8.5H18.2C18.64 8.5 19 8.86 19 9.3V17.4C19 18.56 18.06 19.5 16.9 19.5H7.1C5.94 19.5 5 18.56 5 17.4V9.3ZM9.6 12.2C9.16 12.2 8.8 12.56 8.8 13C8.8 13.44 9.16 13.8 9.6 13.8H14.4C14.84 13.8 15.2 13.44 15.2 13C15.2 12.56 14.84 12.2 14.4 12.2H9.6Z"
          fill="currentColor"
        />
      </>
    ) : (
      <>
        <rect
          x="3.8"
          y="4.8"
          width="16.4"
          height="3.6"
          rx="1.2"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <path
          d="M5.3 8.5V17.2C5.3 18.3 6.2 19.2 7.3 19.2H16.7C17.8 19.2 18.7 18.3 18.7 17.2V8.5"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          x1="9.8"
          y1="12.8"
          x2="14.2"
          y2="12.8"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </>
    )}
  </svg>
);

/**
 * Native Claude mobile Tab 3 (`Code`) pixel-terminal `[..]` icon (outline at 00:00, filled at 00:31).
 */
export const ClaudeNavCodeIcon: React.FC<ClaudeNavIconProps> = ({
  size = 22,
  active = false,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {active ? (
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M7.6 4.5H16.4C18.39 4.5 20 6.11 20 8.1V15.9C20 17.89 18.39 19.5 16.4 19.5H7.6C5.61 19.5 4 17.89 4 15.9V8.1C4 6.11 5.61 4.5 7.6 4.5ZM8.4 12.2C8.07 12.2 7.8 12.47 7.8 12.8V14.2C7.8 14.53 8.07 14.8 8.4 14.8H9.8C10.13 14.8 10.4 14.53 10.4 14.2V12.8C10.4 12.47 10.13 12.2 9.8 12.2H8.4ZM14.2 12.2C13.87 12.2 13.6 12.47 13.6 12.8V14.2C13.6 14.53 13.87 14.8 14.2 14.8H15.6C15.93 14.8 16.2 14.53 16.2 14.2V12.8C16.2 12.47 15.93 12.2 15.6 12.2H14.2Z"
        fill="currentColor"
      />
    ) : (
      <>
        <rect
          x="4.4"
          y="4.9"
          width="15.2"
          height="14.2"
          rx="3.4"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <rect x="8.1" y="12.2" width="2.3" height="2.3" rx="0.6" fill="currentColor" />
        <rect x="13.6" y="12.2" width="2.3" height="2.3" rx="0.6" fill="currentColor" />
      </>
    )}
  </svg>
);

/**
 * Native Claude mobile Tab 4 (`Artefatos`) overlapping-shapes icon (outline at 00:00, filled at 00:35).
 */
export const ClaudeNavArtifactsIcon: React.FC<ClaudeNavIconProps> = ({
  size = 22,
  active = false,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    {active ? (
      <>
        {/* Back vertical capsule */}
        <rect x="4.5" y="4.5" width="7.8" height="15" rx="3.9" fill="currentColor" />
        {/* Front overlapping pebble with crisp separation stroke */}
        <circle
          cx="15.1"
          cy="14.1"
          r="4.7"
          fill="currentColor"
          stroke="var(--claude-shell-outer, #000000)"
          strokeWidth="1.4"
        />
        {/* Small top-right geometric diamond/dot accent */}
        <circle cx="16.2" cy="6.8" r="1.8" fill="currentColor" />
      </>
    ) : (
      <>
        <path
          d="M11.8 9.9V8.3C11.8 6.31 10.19 4.7 8.2 4.7C6.21 4.7 4.6 6.31 4.6 8.3V15.7C4.6 17.69 6.21 19.3 8.2 19.3C9.54 19.3 10.71 18.57 11.33 17.48"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <circle cx="15.2" cy="14.2" r="4.3" stroke="currentColor" strokeWidth="1.75" />
        <circle cx="16.2" cy="6.8" r="1.5" stroke="currentColor" strokeWidth="1.65" />
      </>
    )}
  </svg>
);
