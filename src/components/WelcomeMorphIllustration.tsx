import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { ProfessionId } from '../types/meta';
import { META_EASE } from './MotionPrimitives';

export type WorkSceneId =
  | 'founder_exec'
  | 'software_eng'
  | 'product_design'
  | 'data_finance'
  | 'study_science'
  | 'health_ops';

interface SceneLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed?: boolean;
}

interface SceneNode {
  cx: number;
  cy: number;
  r: number;
  pulse?: boolean;
}

interface WorkSceneSpec {
  id: WorkSceneId;
  shortLabel: string;
  badgeText: string;
  inkPaths: string[];
  accentLines: SceneLine[];
  accentNodes: SceneNode[];
  accentCircles?: { cx: number; cy: number; r: number; dashed?: boolean }[];
}

export const WORK_SCENES: readonly WorkSceneSpec[] = [
  {
    id: 'founder_exec',
    shortLabel: 'Negócios',
    badgeText: 'Negócios & Gestão',
    inkPaths: [
      'M 28 112 C 36 86, 54 88, 60 106 C 68 124, 82 72, 98 76 C 114 80, 122 114, 140 94 C 156 76, 158 42, 184 30',
    ],
    accentLines: [
      { x1: 98, y1: 76, x2: 88, y2: 34 },
      { x1: 98, y1: 76, x2: 146, y2: 52 },
      { x1: 98, y1: 76, x2: 60, y2: 58 },
      { x1: 98, y1: 76, x2: 140, y2: 94 },
    ],
    accentNodes: [
      { cx: 98, cy: 76, r: 8.5, pulse: true },
      { cx: 88, cy: 34, r: 6.5 },
      { cx: 146, cy: 52, r: 7 },
      { cx: 60, cy: 58, r: 6 },
      { cx: 184, cy: 30, r: 6.5, pulse: true },
    ],
  },
  {
    id: 'software_eng',
    shortLabel: 'Código',
    badgeText: 'Código & Engenharia',
    inkPaths: [
      'M 68 48 L 36 84 L 68 120',
      'M 122 38 L 98 130',
      'M 152 48 L 184 84 L 152 120',
    ],
    accentLines: [
      { x1: 76, y1: 58, x2: 110, y2: 84 },
      { x1: 110, y1: 84, x2: 144, y2: 58 },
      { x1: 110, y1: 84, x2: 110, y2: 122 },
      { x1: 84, y1: 108, x2: 110, y2: 84, dashed: true },
    ],
    accentNodes: [
      { cx: 110, cy: 84, r: 8.5, pulse: true },
      { cx: 76, cy: 58, r: 6.5 },
      { cx: 144, cy: 58, r: 6.5 },
      { cx: 110, cy: 122, r: 6 },
      { cx: 84, cy: 108, r: 5.5 },
    ],
  },
  {
    id: 'product_design',
    shortLabel: 'Design',
    badgeText: 'Produto & Design',
    inkPaths: [
      'M 44 44 C 84 41, 132 41, 162 45 C 165 72, 165 102, 161 124 C 126 127, 80 127, 44 123 C 41 98, 41 68, 44 44 Z',
      'M 56 110 C 82 50, 136 118, 178 46',
    ],
    accentLines: [
      { x1: 68, y1: 68, x2: 148, y2: 46, dashed: true },
      { x1: 116, y1: 84, x2: 178, y2: 46 },
    ],
    accentNodes: [
      { cx: 68, cy: 68, r: 6.5 },
      { cx: 148, cy: 46, r: 6 },
      { cx: 116, cy: 84, r: 7.5, pulse: true },
      { cx: 178, cy: 46, r: 7, pulse: true },
    ],
    accentCircles: [{ cx: 112, cy: 84, r: 22, dashed: true }],
  },
  {
    id: 'data_finance',
    shortLabel: 'Dados',
    badgeText: 'Dados & Finanças',
    inkPaths: [
      'M 40 38 V 128 H 184',
      'M 48 114 C 74 110, 92 78, 118 86 C 142 92, 154 54, 178 40',
    ],
    accentLines: [
      { x1: 68, y1: 124, x2: 68, y2: 108 },
      { x1: 100, y1: 124, x2: 100, y2: 88 },
      { x1: 132, y1: 124, x2: 132, y2: 94 },
      { x1: 166, y1: 124, x2: 166, y2: 52 },
      { x1: 68, y1: 108, x2: 100, y2: 88, dashed: true },
      { x1: 100, y1: 88, x2: 132, y2: 94, dashed: true },
      { x1: 132, y1: 94, x2: 166, y2: 52, dashed: true },
    ],
    accentNodes: [
      { cx: 68, cy: 108, r: 6 },
      { cx: 100, cy: 88, r: 6.5 },
      { cx: 132, cy: 94, r: 6 },
      { cx: 166, cy: 52, r: 8, pulse: true },
    ],
  },
  {
    id: 'study_science',
    shortLabel: 'Estudo',
    badgeText: 'Estudo & Pesquisa',
    inkPaths: [
      'M 110 56 C 88 44, 58 46, 38 56 V 124 C 58 114, 88 114, 110 126 C 132 114, 162 114, 182 124 V 56 C 162 46, 132 44, 110 56 Z',
      'M 110 56 V 126',
    ],
    accentLines: [
      { x1: 110, y1: 42, x2: 84, y2: 26 },
      { x1: 110, y1: 42, x2: 138, y2: 26 },
      { x1: 110, y1: 42, x2: 110, y2: 18 },
    ],
    accentNodes: [
      { cx: 110, cy: 42, r: 8, pulse: true },
      { cx: 84, cy: 26, r: 5.5 },
      { cx: 138, cy: 26, r: 5.5 },
      { cx: 110, cy: 18, r: 6 },
    ],
    accentCircles: [{ cx: 110, cy: 36, r: 18, dashed: true }],
  },
  {
    id: 'health_ops',
    shortLabel: 'Ritmo',
    badgeText: 'Saúde & Operações',
    inkPaths: ['M 26 86 H 70 L 86 50 L 108 122 L 126 66 L 140 86 H 194'],
    accentLines: [
      { x1: 110, y1: 48, x2: 110, y2: 60 },
      { x1: 110, y1: 108, x2: 110, y2: 120 },
    ],
    accentNodes: [
      { cx: 86, cy: 50, r: 6.5 },
      { cx: 108, cy: 122, r: 6.5 },
      { cx: 126, cy: 66, r: 7, pulse: true },
      { cx: 164, cy: 86, r: 6 },
    ],
    accentCircles: [{ cx: 110, cy: 84, r: 34, dashed: true }],
  },
];

const VIDEO_PROFESSION_LABELS = [
  'Gestão de produtos',
  'Engenheiro(a) de software',
  'Engenharia',
  'Recursos humanos',
  'Finanças',
  'Marketing',
  'Vendas',
  'Operações',
  'Ciência de dados',
  'Design',
  'Cientista',
  'Jurídico',
] as const;

export function getSceneIdForProfession(professionId?: ProfessionId): WorkSceneId {
  switch (professionId) {
    case 'software_engineering':
    case 'engineering':
      return 'software_eng';
    case 'product_management':
    case 'design':
    case 'content_creation':
      return 'product_design';
    case 'data_science':
    case 'finance':
    case 'marketing':
      return 'data_finance';
    case 'student':
    case 'scientist':
    case 'researcher':
    case 'educator':
    case 'writer':
    case 'legal':
      return 'study_science';
    case 'healthcare':
    case 'operations':
    case 'human_resources':
    case 'consultant':
    case 'other':
      return 'health_ops';
    case 'founder':
    case 'sales':
    default:
      return 'founder_exec';
  }
}

interface WelcomeMorphIllustrationProps {
  variant?: 'hero' | 'compact';
  activeProfessionId?: ProfessionId;
  isDark?: boolean;
}

const WEBP_LOOP_SEC = 31.265;

export const WelcomeMorphIllustration: React.FC<WelcomeMorphIllustrationProps> = ({
  variant = 'hero',
  activeProfessionId,
  isDark,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [sceneIndex, setSceneIndex] = useState(0);
  const [videoSceneIndex, setVideoSceneIndex] = useState(0);
  const [pausedUntil, setPausedUntil] = useState(0);
  const [videoError, setVideoError] = useState(false);
  const [webpError, setWebpError] = useState(false);
  const [videoActivelyPlaying, setVideoActivelyPlaying] = useState(false);
  const [docTheme, setDocTheme] = useState<string>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.getAttribute('data-theme') || 'obsidian'
      : 'obsidian',
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webpEpochRef = useRef<number>(Date.now());

  useEffect(() => {
    if (typeof isDark === 'boolean' || typeof document === 'undefined') return;
    const root = document.documentElement;
    const syncTheme = () => {
      setDocTheme(root.getAttribute('data-theme') || 'obsidian');
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [isDark]);

  const resolvedIsDark =
    typeof isDark === 'boolean'
      ? isDark
      : ['obsidian', 'claude'].includes(docTheme);

  const isHero = variant === 'hero';
  const lockedSceneId = activeProfessionId
    ? getSceneIdForProfession(activeProfessionId)
    : null;
  const useAnimatedMedia = (isHero || !lockedSceneId) && !(webpError && videoError);

  const activeScene =
    (lockedSceneId ? WORK_SCENES.find((s) => s.id === lockedSceneId) : WORK_SCENES[sceneIndex]) ||
    WORK_SCENES[0];

  useEffect(() => {
    setVideoActivelyPlaying(false);
    setVideoError(false);
    setWebpError(false);
    webpEpochRef.current = Date.now();
  }, [resolvedIsDark]);

  useEffect(() => {
    if (lockedSceneId || useAnimatedMedia) return;

    const interval = window.setInterval(() => {
      if (Date.now() < pausedUntil) return;
      setSceneIndex((prev) => (prev + 1) % WORK_SCENES.length);
    }, isHero ? 3100 : 2800);

    return () => window.clearInterval(interval);
  }, [lockedSceneId, pausedUntil, isHero, useAnimatedMedia]);

  useEffect(() => {
    if (!useAnimatedMedia || !isHero || videoError) return;
    const vid = videoRef.current;
    if (!vid) return;
    setVideoActivelyPlaying(false);
    vid.load();
    const playPromise = vid.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setVideoActivelyPlaying(false);
      });
    }
  }, [useAnimatedMedia, isHero, videoError, resolvedIsDark]);

  useEffect(() => {
    if (!isHero || !useAnimatedMedia || videoActivelyPlaying) return;
    const timer = window.setInterval(() => {
      const elapsedSec = ((Date.now() - webpEpochRef.current) / 1000) % WEBP_LOOP_SEC;
      const idx = Math.min(
        VIDEO_PROFESSION_LABELS.length - 1,
        Math.max(0, Math.floor((elapsedSec / WEBP_LOOP_SEC) * VIDEO_PROFESSION_LABELS.length)),
      );
      setVideoSceneIndex((prev) => (prev === idx ? prev : idx));
    }, 250);
    return () => window.clearInterval(timer);
  }, [isHero, useAnimatedMedia, videoActivelyPlaying]);

  const handleVideoTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (!vid.paused && vid.currentTime > 0.08) {
      setVideoActivelyPlaying((prev) => (prev ? prev : true));
    }
    if (!Number.isFinite(vid.duration) || vid.duration <= 1) return;
    const activeWindow = Math.max(1, vid.duration - 0.35);
    const ratio = Math.max(0, Math.min(0.999, vid.currentTime / activeWindow));
    const idx = Math.min(
      VIDEO_PROFESSION_LABELS.length - 1,
      Math.floor(ratio * VIDEO_PROFESSION_LABELS.length),
    );
    setVideoSceneIndex((prev) => (prev === idx ? prev : idx));
  };

  const handleVideoPauseOrStall = () => {
    const vid = videoRef.current;
    if (!vid || vid.paused) {
      setVideoActivelyPlaying(false);
    }
  };

  const handleVideoError = () => {
    setVideoActivelyPlaying(false);
    setVideoError(true);
  };

  const seekVideoToSlot = (slotIdx: number) => {
    const vid = videoRef.current;
    setVideoSceneIndex(slotIdx);
    webpEpochRef.current =
      Date.now() - (slotIdx / VIDEO_PROFESSION_LABELS.length) * (WEBP_LOOP_SEC * 1000);
    if (!vid) return;
    const playPromise = vid.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setVideoActivelyPlaying(false);
      });
    }
    if (Number.isFinite(vid.duration) && vid.duration > 1) {
      const activeWindow = Math.max(1, vid.duration - 0.35);
      const targetSec = (slotIdx / VIDEO_PROFESSION_LABELS.length) * activeWindow + 0.35;
      vid.currentTime = Math.min(activeWindow - 0.1, targetSec);
    }
  };

  const handleSelectIndex = (idx: number) => {
    if (useAnimatedMedia) {
      seekVideoToSlot(idx);
      return;
    }
    setPausedUntil(Date.now() + 6500);
    setSceneIndex(idx);
  };

  const handleCycleNext = () => {
    if (useAnimatedMedia) {
      const next = (videoSceneIndex + 1) % VIDEO_PROFESSION_LABELS.length;
      seekVideoToSlot(next);
      return;
    }
    setPausedUntil(Date.now() + 6500);
    setSceneIndex((prev) => (prev + 1) % WORK_SCENES.length);
  };

  const displayedBadgeText = useAnimatedMedia
    ? VIDEO_PROFESSION_LABELS[videoSceneIndex]
    : activeScene.badgeText;

  const dotTotal = useAnimatedMedia ? 6 : WORK_SCENES.length;
  const activeDotIndex = useAnimatedMedia ? videoSceneIndex % dotTotal : sceneIndex;

  return (
    <div className="flex flex-col items-center">
      <div
        className={`relative flex items-center justify-center ${
          isHero
            ? 'w-[208px] sm:w-[228px] h-[174px] sm:h-[190px] max-h-[24dvh]'
            : useAnimatedMedia
              ? 'w-[116px] h-[96px]'
              : 'w-[104px] h-[64px]'
        }`}
      >
        {useAnimatedMedia ? (
          <motion.div
            key={resolvedIsDark ? 'media-dark' : 'media-light'}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: prefersReducedMotion ? 0.12 : 0.35, ease: META_EASE }}
            className="relative w-full h-full flex items-center justify-center overflow-hidden"
          >
            {!webpError && (
              <img
                src={
                  resolvedIsDark
                    ? '/animations/meta-profissoes-dark.webp'
                    : '/animations/meta-profissoes-light.webp'
                }
                alt=""
                aria-hidden="true"
                onLoad={() => {
                  webpEpochRef.current = Date.now();
                }}
                onError={() => setWebpError(true)}
                className="w-full h-full object-contain pointer-events-none select-none"
                style={{
                  display: videoActivelyPlaying ? 'none' : 'block',
                  mixBlendMode: resolvedIsDark ? 'screen' : 'multiply',
                }}
              />
            )}
            {isHero && !videoError && (
              <video
                ref={videoRef}
                autoPlay
                loop
                muted
                playsInline
                preload="auto"
                aria-hidden="true"
                onTimeUpdate={handleVideoTimeUpdate}
                onPause={handleVideoPauseOrStall}
                onStalled={handleVideoPauseOrStall}
                onError={handleVideoError}
                className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
                style={{
                  opacity: videoActivelyPlaying ? 1 : 0,
                  mixBlendMode: resolvedIsDark ? 'screen' : 'multiply',
                }}
              >
                <source
                  src={
                    resolvedIsDark
                      ? '/animations/meta-profissoes-dark.mp4'
                      : '/animations/meta-profissoes-light.mp4'
                  }
                  type="video/mp4"
                />
                <source
                  src={
                    resolvedIsDark
                      ? '/animations/meta-profissoes-dark.webm'
                      : '/animations/meta-profissoes-light.webm'
                  }
                  type="video/webm"
                  onError={handleVideoError}
                />
              </video>
            )}
          </motion.div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.svg
              key={activeScene.id}
              viewBox="0 0 220 164"
              className="w-full h-full overflow-visible"
              fill="none"
              aria-hidden="true"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={{ duration: prefersReducedMotion ? 0.14 : 0.28, ease: META_EASE }}
            >
              {/* Optional subtle ambient ring / orbit */}
              {activeScene.accentCircles?.map((c, idx) => (
                <motion.circle
                  key={`ring-${activeScene.id}-${idx}`}
                  cx={c.cx}
                  cy={c.cy}
                  r={c.r}
                  stroke="var(--accent)"
                  strokeWidth="2.4"
                  strokeOpacity="0.34"
                  strokeDasharray={c.dashed ? '5 6' : undefined}
                  initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.8 }}
                  animate={{
                    opacity: 0.42,
                    scale: prefersReducedMotion ? 1 : [1, 1.04, 1],
                  }}
                  transition={{
                    opacity: { duration: 0.35, ease: META_EASE },
                    scale: prefersReducedMotion
                      ? { duration: 0.3 }
                      : { duration: 3.6, repeat: Infinity, ease: 'easeInOut' },
                  }}
                  style={{ transformOrigin: `${c.cx}px ${c.cy}px` }}
                />
              ))}

              {/* Emerald Constellation Connectors */}
              <g stroke="var(--accent)" strokeWidth={isHero ? 5 : 4.5} strokeLinecap="round">
                {activeScene.accentLines.map((line, idx) => (
                  <motion.line
                    key={`line-${activeScene.id}-${idx}`}
                    x1={line.x1}
                    y1={line.y1}
                    x2={line.x2}
                    y2={line.y2}
                    strokeDasharray={line.dashed ? '4 6' : undefined}
                    strokeOpacity={line.dashed ? 0.55 : 0.85}
                    initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{
                      duration: prefersReducedMotion ? 0.12 : 0.55,
                      delay: prefersReducedMotion ? 0 : 0.08 + idx * 0.045,
                      ease: META_EASE,
                    }}
                  />
                ))}
              </g>

              {/* Continuous Hand-Drawn Ink Paths */}
              <g
                stroke="var(--text-primary)"
                strokeWidth={isHero ? 4.1 : 4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {activeScene.inkPaths.map((d, idx) => (
                  <motion.path
                    key={`ink-${activeScene.id}-${idx}`}
                    d={d}
                    initial={prefersReducedMotion ? false : { pathLength: 0, opacity: 0.4 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{
                      pathLength: {
                        duration: prefersReducedMotion ? 0.12 : 0.88,
                        delay: prefersReducedMotion ? 0 : idx * 0.12,
                        ease: META_EASE,
                      },
                      opacity: { duration: 0.25, ease: META_EASE },
                    }}
                  />
                ))}
              </g>

              {/* Glowing Emerald Constellation Nodes */}
              <g fill="var(--accent)">
                {activeScene.accentNodes.map((node, idx) => (
                  <motion.circle
                    key={`node-${activeScene.id}-${idx}`}
                    cx={node.cx}
                    cy={node.cy}
                    r={node.r}
                    initial={prefersReducedMotion ? false : { scale: 0, opacity: 0 }}
                    animate={
                      prefersReducedMotion
                        ? { scale: 1, opacity: 1 }
                        : {
                            scale: node.pulse ? [1, 1.18, 1] : 1,
                            opacity: node.pulse ? [0.92, 1, 0.92] : 0.96,
                          }
                    }
                    transition={
                      prefersReducedMotion
                        ? { duration: 0.12 }
                        : {
                            scale: node.pulse
                              ? {
                                  duration: 2.6,
                                  delay: 0.25 + idx * 0.06,
                                  repeat: Infinity,
                                  ease: 'easeInOut',
                                }
                              : {
                                  type: 'spring',
                                  stiffness: 340,
                                  damping: 22,
                                  delay: 0.18 + idx * 0.06,
                                },
                            opacity: { duration: 0.25, delay: 0.14 + idx * 0.06 },
                          }
                    }
                    style={{ transformOrigin: `${node.cx}px ${node.cy}px` }}
                  />
                ))}
              </g>
            </motion.svg>
          </AnimatePresence>
        )}
      </div>

      {isHero && (
        <div className="mt-1 mb-4 flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={handleCycleNext}
            aria-label="Alternar área ilustrada"
            className="min-h-[28px] px-3 py-1 rounded-full border text-[11.5px] font-semibold flex items-center gap-1.5 transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--bg-hero)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent)',
            }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: 'var(--accent)' }}
              aria-hidden="true"
            />
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={displayedBadgeText}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={{ duration: prefersReducedMotion ? 0.08 : 0.18, ease: META_EASE }}
              >
                {displayedBadgeText}
              </motion.span>
            </AnimatePresence>
          </button>

          <div className="flex items-center gap-1.5" aria-hidden="true">
            {Array.from({ length: dotTotal }).map((_, idx) => {
              const active = idx === activeDotIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  tabIndex={-1}
                  onClick={() => handleSelectIndex(idx)}
                  className="h-1.5 rounded-full transition-all duration-300"
                  style={{
                    width: active ? '18px' : '6px',
                    backgroundColor: active ? 'var(--accent)' : 'var(--border-strong)',
                  }}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
