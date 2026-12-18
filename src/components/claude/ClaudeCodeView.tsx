import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { GitBranch, ShieldCheck, Sparkles, Terminal } from 'lucide-react';

export interface ClaudeCodeViewProps {
  onOpenDrawer: () => void;
  onOpenMcpTab: () => void;
  onStartCodeChat?: () => void;
  pendingMcpApprovals?: number;
  hideShellHeader?: boolean;
  className?: string;
}

const HamburgerButtonIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path
      d="M3.75 7.25H16.25M3.75 12.75H12.75"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
    />
  </svg>
);

type MascotFrame = 0 | 1 | 2 | 3;

/**
 * Authentic multi-frame terracotta (#D97757) pixel-art mascot matching 00:31 -> 00:34:
 * - Frame 0: front-facing idle stance, eyes centered
 * - Frame 1: subtle blink / look right preparation
 * - Frame 2: stepping right (alternating pixel legs + shifted eyes, 00:33)
 * - Frame 3: mid-stride walk cycle crouch/step (00:34)
 */
const AnimatedTerracottaPixelMascot: React.FC<{ reducedMotion: boolean }> = ({
  reducedMotion,
}) => {
  const [frame, setFrame] = useState<MascotFrame>(0);

  useEffect(() => {
    if (reducedMotion) {
      setFrame(0);
      return;
    }
    const sequence: MascotFrame[] = [0, 0, 1, 2, 3, 2, 0];
    let idx = 0;
    const timer = window.setInterval(() => {
      idx = (idx + 1) % sequence.length;
      setFrame(sequence[idx]);
    }, 480);
    return () => window.clearInterval(timer);
  }, [reducedMotion]);

  const coral = 'var(--claude-coral, #D97757)';
  const eyeFill = 'var(--claude-card-inset, #141413)';

  // Body & eye offsets per frame (grid of 4px pixel blocks inside 88x64 viewBox)
  const bodyOffsetX = frame === 2 ? 2 : frame === 3 ? 4 : 0;
  const bodyOffsetY = frame === 3 ? 2 : 0;
  const eyeShiftX = frame === 2 || frame === 3 ? 4 : 0;
  const isBlink = frame === 1;

  return (
    <div className="relative flex h-[126px] w-[240px] items-center justify-center">
      {/* Subtle Floating Code & Git Glyphs Halo (00:31 - 00:34) */}
      <motion.span
        aria-hidden="true"
        animate={reducedMotion ? undefined : { y: [0, -2.5, 0] }}
        transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
        className="pointer-events-none absolute left-5 top-5 font-mono text-[14px] font-semibold tracking-tighter opacity-25"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        {'</>'}
      </motion.span>

      <motion.span
        aria-hidden="true"
        animate={reducedMotion ? undefined : { y: [0, 2, 0] }}
        transition={{ duration: 3.8, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
        className="pointer-events-none absolute left-2 bottom-7 font-mono text-[13px] font-semibold opacity-20"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        {'{ }'}
      </motion.span>

      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-14 top-1.5 opacity-20"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
      </span>

      <motion.span
        aria-hidden="true"
        animate={reducedMotion ? undefined : { y: [0, -2, 0] }}
        transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut', delay: 0.2 }}
        className="pointer-events-none absolute right-12 top-2 opacity-22"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        <Terminal className="h-4 w-4" strokeWidth={1.75} />
      </motion.span>

      <motion.span
        aria-hidden="true"
        animate={reducedMotion ? undefined : { y: [0, 2.5, 0] }}
        transition={{ duration: 4.1, repeat: Infinity, ease: 'easeInOut', delay: 0.7 }}
        className="pointer-events-none absolute right-4 top-8 opacity-25"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        <GitBranch className="h-4 w-4" strokeWidth={1.75} />
      </motion.span>

      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-5 bottom-6 font-mono text-[12px] opacity-20"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        {'[..]'}
      </span>

      {/* Crisp 8-Bit Terracotta Pixel Mascot SVG */}
      <svg
        width="92"
        height="68"
        viewBox="0 0 92 68"
        fill="none"
        aria-label="Mascote Orion Code"
        role="img"
        shapeRendering="crispEdges"
      >
        <g transform={`translate(${bodyOffsetX}, ${bodyOffsetY})`}>
          {/* Top pixel crown / head block */}
          <rect x="20" y="12" width="48" height="24" fill={coral} />

          {/* Left & right pixel arms / side ears */}
          {frame === 3 ? (
            <>
              <rect x="14" y="22" width="6" height="10" fill={coral} />
              <rect x="68" y="18" width="8" height="10" fill={coral} />
            </>
          ) : (
            <>
              <rect x="12" y="18" width="8" height="10" fill={coral} />
              <rect x="68" y="18" width="8" height="10" fill={coral} />
            </>
          )}

          {/* Lower torso trim */}
          <rect x="20" y="36" width="48" height="6" fill={coral} />

          {/* Pixel eyes */}
          {isBlink ? (
            <>
              <rect x={31 + eyeShiftX} y="24" width="6" height="2.5" fill={eyeFill} />
              <rect x={51 + eyeShiftX} y="24" width="6" height="2.5" fill={eyeFill} />
            </>
          ) : (
            <>
              <rect x={31 + eyeShiftX} y="21" width="5.5" height="8" fill={eyeFill} />
              <rect x={51 + eyeShiftX} y="21" width="5.5" height="8" fill={eyeFill} />
            </>
          )}

          {/* 4 Pixel Legs with Walking Cycle across frames */}
          {frame === 0 || frame === 1 ? (
            <>
              <rect x="22" y="42" width="6" height="14" fill={coral} />
              <rect x="33" y="42" width="6" height="14" fill={coral} />
              <rect x="49" y="42" width="6" height="14" fill={coral} />
              <rect x="60" y="42" width="6" height="14" fill={coral} />
            </>
          ) : frame === 2 ? (
            <>
              {/* Step 1: outer-left & inner-right lifted/forward */}
              <rect x="20" y="42" width="6" height="11" fill={coral} />
              <rect x="33" y="42" width="6" height="15" fill={coral} />
              <rect x="49" y="42" width="6" height="10" fill={coral} />
              <rect x="62" y="42" width="6" height="15" fill={coral} />
            </>
          ) : (
            <>
              {/* Step 2: scissored stride (00:34) */}
              <rect x="18" y="42" width="6" height="13" fill={coral} />
              <rect x="31" y="42" width="6" height="10" fill={coral} />
              <rect x="51" y="42" width="6" height="14" fill={coral} />
              <rect x="64" y="42" width="6" height="10" fill={coral} />
            </>
          )}
        </g>
      </svg>
    </div>
  );
};

export const ClaudeCodeView: React.FC<ClaudeCodeViewProps> = ({
  onOpenDrawer,
  onOpenMcpTab,
  onStartCodeChat,
  pendingMcpApprovals = 0,
  hideShellHeader = false,
  className = '',
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <div
      className={`relative flex flex-1 min-h-0 w-full flex-col select-none ${className}`}
      style={{
        backgroundColor: 'var(--claude-shell-outer, #000000)',
        color: 'var(--text-primary, #F2F0EA)',
      }}
    >
      {/* Outer #000000 Header (00:32) */}
      {!hideShellHeader && (
        <header className="shrink-0 px-3.5 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Abrir menu lateral"
              className="flex h-10 w-10 items-center justify-center rounded-full transition-transform duration-150 active:scale-95"
              style={{
                backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                color: 'var(--text-primary, #F2F0EA)',
              }}
            >
              <HamburgerButtonIcon />
            </button>

            {pendingMcpApprovals > 0 && (
              <button
                type="button"
                onClick={onOpenMcpTab}
                className="inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[12.5px] font-medium transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--claude-pill-surface, #1E1E1D)',
                  border: '1px solid rgba(217, 119, 87, 0.35)',
                  color: 'var(--text-primary, #F2F0EA)',
                }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: 'var(--claude-coral, #D97757)' }}
                />
                <span className="tabular-nums">
                  {pendingMcpApprovals}{' '}
                  {pendingMcpApprovals === 1 ? 'aprovação HITL' : 'aprovações HITL'}
                </span>
              </button>
            )}
          </div>

          <h1 className="mt-2.5 px-1 text-[26px] font-semibold leading-tight tracking-[-0.02em]">
            Code
          </h1>
        </header>
      )}

      {/* Inset #141413 Rounded-28px Card (00:31 - 00:34) */}
      <div
        className="mx-1.5 flex flex-1 min-h-0 flex-col items-center justify-center overflow-y-auto rounded-[28px] px-6 py-8 text-center"
        style={{
          backgroundColor: 'var(--claude-card-inset, #141413)',
          border: '1px solid var(--claude-border, rgba(255,255,255,0.06))',
        }}
      >
        <AnimatedTerracottaPixelMascot reducedMotion={prefersReducedMotion} />

        <h2 className="mt-2 text-[18.5px] font-semibold tracking-[-0.015em]">
          Crie com o Orion Code &amp; MCP
        </h2>

        <p
          className="mt-2 max-w-[312px] text-[14px] leading-[1.48]"
          style={{ color: 'var(--text-secondary, #9E9B93)' }}
        >
          O Orion trabalha diretamente com sua rotina, tarefas e agentes externos via Servidor MCP para automatizar ações com segurança HITL.
        </p>

        {pendingMcpApprovals > 0 && (
          <button
            type="button"
            onClick={onOpenMcpTab}
            className="mt-4 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'rgba(217, 119, 87, 0.14)',
              color: 'var(--claude-coral, #D97757)',
              border: '1px solid rgba(217, 119, 87, 0.28)',
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span className="tabular-nums">
              {pendingMcpApprovals}{' '}
              {pendingMcpApprovals === 1
                ? 'ação aguardando aprovação HITL'
                : 'ações aguardando aprovação HITL'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenMcpTab}
          className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-[#1C1917] px-6 text-[15px] font-medium text-[#FAF8F5] dark:bg-[#F2F0EA] dark:text-[#141413] active:scale-[0.98] transition-transform duration-150"
        >
          Abrir Servidor MCP
        </button>

        {onStartCodeChat && (
          <button
            type="button"
            onClick={onStartCodeChat}
            className="mt-3.5 inline-flex items-center justify-center rounded-full px-4 py-1.5 text-[13.5px] font-medium transition-colors hover:bg-white/[0.04]"
            style={{ color: 'var(--text-secondary, #A6A39B)' }}
          >
            Iniciar sessão técnica no Chat
          </button>
        )}
      </div>
    </div>
  );
};

export default ClaudeCodeView;
