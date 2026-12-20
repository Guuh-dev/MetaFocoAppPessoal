import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { GitBranch, ShieldCheck, Sparkles, Terminal } from 'lucide-react';

const CHROMATIC_RIM_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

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

const ORION_CODE_MASCOT_STYLES = `
@keyframes orionMascotBodyStride {
  0%, 28% { transform: translate3d(0, 0, 0); }
  45%, 58% { transform: translate3d(2px, -1px, 0); }
  72%, 84% { transform: translate3d(4px, 1.5px, 0); }
  100% { transform: translate3d(0, 0, 0); }
}
@keyframes orionMascotEyeShift {
  0%, 24% { transform: translate3d(0, 0, 0) scaleY(1); }
  28% { transform: translate3d(0, 0, 0) scaleY(0.18); }
  33% { transform: translate3d(0, 0, 0) scaleY(1); }
  45%, 82% { transform: translate3d(4px, 0, 0) scaleY(1); }
  100% { transform: translate3d(0, 0, 0) scaleY(1); }
}
@keyframes orionMascotLegPairA {
  0%, 35% { transform: translate3d(0, 0, 0); }
  52% { transform: translate3d(-1.5px, -2.5px, 0); }
  76% { transform: translate3d(1.5px, 0, 0); }
  100% { transform: translate3d(0, 0, 0); }
}
@keyframes orionMascotLegPairB {
  0%, 35% { transform: translate3d(0, 0, 0); }
  52% { transform: translate3d(1.5px, 0, 0); }
  76% { transform: translate3d(-1.5px, -2.5px, 0); }
  100% { transform: translate3d(0, 0, 0); }
}
@keyframes orionGlyphFloatA {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, -3px, 0); }
}
@keyframes orionGlyphFloatB {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, 2.5px, 0); }
}
.orion-mascot-body {
  animation: orionMascotBodyStride 2.8s cubic-bezier(0.32, 0.72, 0, 1) infinite;
  will-change: transform;
}
.orion-mascot-eyes {
  transform-box: fill-box;
  transform-origin: center;
  animation: orionMascotEyeShift 2.8s cubic-bezier(0.32, 0.72, 0, 1) infinite;
  will-change: transform;
}
.orion-mascot-legs-a {
  animation: orionMascotLegPairA 2.8s cubic-bezier(0.32, 0.72, 0, 1) infinite;
  will-change: transform;
}
.orion-mascot-legs-b {
  animation: orionMascotLegPairB 2.8s cubic-bezier(0.32, 0.72, 0, 1) infinite;
  will-change: transform;
}
.orion-glyph-float-a {
  animation: orionGlyphFloatA 3.4s ease-in-out infinite;
  will-change: transform;
}
.orion-glyph-float-b {
  animation: orionGlyphFloatB 3.9s ease-in-out infinite;
  will-change: transform;
}
@media (prefers-reduced-motion: reduce) {
  .orion-mascot-body,
  .orion-mascot-eyes,
  .orion-mascot-legs-a,
  .orion-mascot-legs-b,
  .orion-glyph-float-a,
  .orion-glyph-float-b {
    animation: none !important;
  }
}
`;

/**
 * Pure CSS GPU-composited terracotta (#D97757) pixel-art mascot:
 * Zero setInterval, zero React state ticks, 60fps transform-only walk/blink cycle.
 */
const AnimatedTerracottaPixelMascot: React.FC = React.memo(() => {
  const coral = 'var(--claude-coral, #D97757)';
  const eyeFill = 'var(--claude-card-inset, #141413)';

  return (
    <div className="relative flex h-[126px] w-[240px] items-center justify-center">
      <style>{ORION_CODE_MASCOT_STYLES}</style>

      {/* Subtle Floating Code & Git Glyphs Halo */}
      <span
        aria-hidden="true"
        className="orion-glyph-float-a pointer-events-none absolute left-5 top-5 font-mono text-[14px] font-semibold tracking-tighter opacity-25"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        {'</>'}
      </span>

      <span
        aria-hidden="true"
        className="orion-glyph-float-b pointer-events-none absolute left-2 bottom-7 font-mono text-[13px] font-semibold opacity-20"
        style={{ color: 'var(--text-secondary, #A6A39B)', animationDelay: '0.4s' }}
      >
        {'{ }'}
      </span>

      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-14 top-1.5 opacity-20"
        style={{ color: 'var(--text-secondary, #A6A39B)' }}
      >
        <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
      </span>

      <span
        aria-hidden="true"
        className="orion-glyph-float-a pointer-events-none absolute right-12 top-2 opacity-22"
        style={{ color: 'var(--text-secondary, #A6A39B)', animationDelay: '0.2s' }}
      >
        <Terminal className="h-4 w-4" strokeWidth={1.75} />
      </span>

      <span
        aria-hidden="true"
        className="orion-glyph-float-b pointer-events-none absolute right-4 top-8 opacity-25"
        style={{ color: 'var(--text-secondary, #A6A39B)', animationDelay: '0.7s' }}
      >
        <GitBranch className="h-4 w-4" strokeWidth={1.75} />
      </span>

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
        <g className="orion-mascot-body">
          {/* Top pixel crown / head block */}
          <rect x="20" y="12" width="48" height="24" fill={coral} />
          {/* Left & right pixel arms */}
          <rect x="12" y="18" width="8" height="10" fill={coral} />
          <rect x="68" y="18" width="8" height="10" fill={coral} />
          {/* Lower torso trim */}
          <rect x="20" y="36" width="48" height="6" fill={coral} />

          {/* Pixel eyes (blink + shift purely in CSS GPU transform) */}
          <g className="orion-mascot-eyes">
            <rect x="31" y="21" width="5.5" height="8" fill={eyeFill} />
            <rect x="51" y="21" width="5.5" height="8" fill={eyeFill} />
          </g>

          {/* 4 Pixel Legs alternating in CSS GPU walk cycle */}
          <g className="orion-mascot-legs-a">
            <rect x="22" y="42" width="6" height="14" fill={coral} />
            <rect x="49" y="42" width="6" height="14" fill={coral} />
          </g>
          <g className="orion-mascot-legs-b">
            <rect x="33" y="42" width="6" height="14" fill={coral} />
            <rect x="60" y="42" width="6" height="14" fill={coral} />
          </g>
        </g>
      </svg>
    </div>
  );
});
AnimatedTerracottaPixelMascot.displayName = 'AnimatedTerracottaPixelMascot';

const ClaudeCodeViewInner: React.FC<ClaudeCodeViewProps> = ({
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
      {/* Outer Header */}
      {!hideShellHeader && (
        <header className="shrink-0 px-3.5 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Abrir menu lateral"
              className="meta-glass-pill meta-press-tactile flex h-10 w-10 items-center justify-center rounded-full transition-transform duration-150 active:scale-[0.97]"
              style={{
                backgroundColor:
                  'var(--glass-surface, var(--claude-pill-surface, #1E1E1D))',
                color: 'var(--text-primary, #F2F0EA)',
                border:
                  '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.08)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
              }}
            >
              <HamburgerButtonIcon />
            </button>

            {pendingMcpApprovals > 0 && (
              <button
                type="button"
                onClick={onOpenMcpTab}
                className="meta-glass-pill meta-press-tactile inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[12.5px] font-medium transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor:
                    'var(--glass-surface, var(--claude-pill-surface, #1E1E1D))',
                  border: '1px solid rgba(217, 119, 87, 0.35)',
                  color: 'var(--text-primary, #F2F0EA)',
                  boxShadow:
                    'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
                }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor:
                      'var(--glass-accent, var(--claude-coral, #D97757))',
                  }}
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

      {/* Chromatic Rim Glass Card (780ms, cubic-bezier(0.23, 1, 0.32, 1)) */}
      <motion.div
        initial={
          prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }
        }
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: prefersReducedMotion ? 0.08 : 0.78,
          ease: CHROMATIC_RIM_EASE,
        }}
        className="meta-glass-surface meta-chromatic-rim mx-1.5 flex flex-1 min-h-0 flex-col items-center justify-center overflow-y-auto rounded-[28px] px-6 py-8 text-center"
        style={{
          backgroundColor: 'var(--claude-card-inset, #141413)',
          border:
            '1px solid var(--glass-rim-side, var(--claude-border, rgba(255,255,255,0.1)))',
          boxShadow:
            'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.22)), var(--glass-shadow, 0 12px 32px rgba(0,0,0,0.28))',
          willChange: 'transform, opacity',
        }}
      >
        <AnimatedTerracottaPixelMascot />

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
            className="meta-glass-pill meta-press-tactile mt-4 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-opacity hover:opacity-90 active:scale-[0.97]"
            style={{
              backgroundColor: 'var(--glass-accent-soft, rgba(217, 119, 87, 0.14))',
              color: 'var(--glass-accent, var(--claude-coral, #D97757))',
              border: '1px solid var(--glass-rim-side, rgba(217, 119, 87, 0.28))',
              boxShadow:
                'inset 0 1px 0 var(--glass-specular, rgba(255,255,255,0.2))',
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

        {/* Iridescent Specular Pill CTA (600ms, Stripe cubic-bezier(0.23, 1, 0.32, 1)) */}
        <motion.button
          type="button"
          onClick={onOpenMcpTab}
          initial={
            prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }
          }
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: prefersReducedMotion ? 0.08 : 0.6,
            ease: CHROMATIC_RIM_EASE,
          }}
          className="meta-iridescent-pill meta-press-tactile mt-6 inline-flex h-11 items-center justify-center rounded-full px-6 text-[15px] font-medium active:scale-[0.97] transition-transform duration-150"
          style={{
            color: 'var(--text-primary, #F2F0EA)',
            border:
              '1px solid var(--glass-rim-top, rgba(255,255,255,0.28))',
            boxShadow:
              'inset 0 1px 0 rgba(255,255,255,0.4), var(--glass-shadow, 0 10px 24px rgba(0,0,0,0.24))',
            willChange: 'transform, opacity',
          }}
        >
          Abrir Servidor MCP
        </motion.button>

        {onStartCodeChat && (
          <button
            type="button"
            onClick={onStartCodeChat}
            className="meta-press-tactile mt-3.5 inline-flex items-center justify-center rounded-full px-4 py-1.5 text-[13.5px] font-medium transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06] active:scale-[0.97]"
            style={{ color: 'var(--text-secondary, #A6A39B)' }}
          >
            Iniciar sessão técnica no Chat
          </button>
        )}
      </motion.div>
    </div>
  );
};

export const ClaudeCodeView = React.memo(ClaudeCodeViewInner);
ClaudeCodeView.displayName = 'ClaudeCodeView';

export default ClaudeCodeView;
