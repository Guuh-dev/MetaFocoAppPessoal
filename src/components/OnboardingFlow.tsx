import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  Chrome,
  Loader2,
  SkipForward,
  Upload,
} from 'lucide-react';
import type {
  Attribute,
  FreeWindow,
  ProfessionId,
  ResolvedThemeId,
  ThemeId,
  UserProfile,
} from '../types/meta';
import {
  type ProfessionEntry,
  type ProfessionSuggestion,
  getProfessionById,
} from '../utils/professionsData';
import { isDarkResolvedTheme } from '../utils/themeHelpers';
import { META_EASE, SmoothCollapse } from './MotionPrimitives';
import { ProfessionSelector } from './ProfessionSelector';
import { WelcomeMorphIllustration } from './WelcomeMorphIllustration';

export type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6;
export type OnboardingDurationMinutes = 30 | 60 | 120;
export type OnboardingPeriod = 'morning' | 'afternoon' | 'evening';

export interface OnboardingCompletionPayload {
  name: string;
  profession?: ProfessionId;
  professionCustomTopic?: string;
  selectedSuggestion?: ProfessionSuggestion | null;
  selectedAttributeIds: string[];
  freeWindowDays: number[];
  freeWindowDurationMinutes: OnboardingDurationMinutes;
  freeWindowPeriod: OnboardingPeriod;
  freeWindowsEdited: boolean;
  primaryGoal: string;
  theme: ThemeId;
  weeklyReviewReminderEnabled: boolean;
}

export interface OnboardingFlowProps {
  initialProfile: UserProfile;
  initialAttributes: Attribute[];
  initialFreeWindows: FreeWindow[];
  isReplay?: boolean;
  resolvedTheme: ResolvedThemeId;
  systemPrefersLight: boolean;
  onPreviewTheme: (theme: ThemeId | null) => void;
  onComplete: (payload: OnboardingCompletionPayload) => void;
  onCancelReplay?: () => void;
  onImportBackup: (jsonText: string) => boolean;
  onGoogleSignIn: () => Promise<{ ok: boolean; error?: string }>;
  onSkipToApp: () => void;
}

const ONBOARDING_ATTRIBUTE_OPTIONS = [
  {
    id: 'attr-negocio',
    title: 'Negócio / Carreira',
    description: 'Projetos, vendas e renda extra',
  },
  {
    id: 'attr-estudo',
    title: 'Estudo',
    description: 'Idiomas, programação ou habilidades novas',
  },
  {
    id: 'attr-saude',
    title: 'Saúde',
    description: 'Treino, rotina e energia',
  },
  {
    id: 'attr-projetos',
    title: 'Projetos Pessoais',
    description: 'Criação, conteúdo e metas próprias',
  },
] as const;

const ATTR_NAME_TO_ID: Record<string, string> = {
  'Negócio': 'attr-negocio',
  Estudo: 'attr-estudo',
  'Saúde': 'attr-saude',
  Projetos: 'attr-projetos',
};

const PRESET_ATTR_IDS = new Set(ONBOARDING_ATTRIBUTE_OPTIONS.map((o) => o.id));
const DEFAULT_ATTR_IDS = ['attr-negocio', 'attr-estudo', 'attr-saude'];

const WEEKDAY_PILLS = [
  { dow: 1, label: 'Seg' },
  { dow: 2, label: 'Ter' },
  { dow: 3, label: 'Qua' },
  { dow: 4, label: 'Qui' },
  { dow: 5, label: 'Sex' },
  { dow: 6, label: 'Sáb' },
  { dow: 0, label: 'Dom' },
] as const;

const DURATION_OPTIONS: { value: OnboardingDurationMinutes; label: string }[] = [
  { value: 30, label: '30 min' },
  { value: 60, label: '1 hora' },
  { value: 120, label: '2 horas+' },
];

const PERIOD_OPTIONS: { value: OnboardingPeriod; label: string; timeLabel: string }[] = [
  { value: 'morning', label: 'Manhã', timeLabel: '07:30' },
  { value: 'afternoon', label: 'Tarde', timeLabel: '14:00' },
  { value: 'evening', label: 'Noite', timeLabel: '19:00' },
];

function deriveInitialAttributeIds(attributes: Attribute[]): string[] {
  const matched = attributes
    .map((a) => (PRESET_ATTR_IDS.has(a.id as (typeof ONBOARDING_ATTRIBUTE_OPTIONS)[number]['id']) ? a.id : null))
    .filter((id): id is string => Boolean(id));
  return matched.length > 0 ? matched : [...DEFAULT_ATTR_IDS];
}

function deriveWindowChoices(windows: FreeWindow[]): {
  days: number[];
  durationMinutes: OnboardingDurationMinutes;
  period: OnboardingPeriod;
} {
  const enabled = windows.filter((w) => w.enabled);
  const days = enabled.length > 0 ? enabled.map((w) => w.dayOfWeek) : [1, 2, 3, 4, 6, 0];
  const sample = enabled[0] || windows[0];
  if (!sample) {
    return { days, durationMinutes: 60, period: 'evening' };
  }

  const [sh, sm] = sample.start.split(':').map(Number);
  const [eh, em] = sample.end.split(':').map(Number);
  const startMin = (Number.isFinite(sh) ? sh : 19) * 60 + (Number.isFinite(sm) ? sm : 0);
  const endMin = (Number.isFinite(eh) ? eh : 20) * 60 + (Number.isFinite(em) ? em : 0);
  const diff = endMin - startMin;

  const period: OnboardingPeriod =
    startMin < 12 * 60 ? 'morning' : startMin < 18 * 60 ? 'afternoon' : 'evening';
  const durationMinutes: OnboardingDurationMinutes =
    diff <= 0 ? 60 : diff <= 45 ? 30 : diff <= 90 ? 60 : 120;

  return { days, durationMinutes, period };
}

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  initialProfile,
  initialAttributes,
  initialFreeWindows,
  isReplay = false,
  resolvedTheme,
  systemPrefersLight,
  onPreviewTheme,
  onComplete,
  onCancelReplay,
  onImportBackup,
  onGoogleSignIn,
  onSkipToApp,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isDark = isDarkResolvedTheme(resolvedTheme);

  const initialWindows = deriveWindowChoices(initialFreeWindows);

  const [step, setStep] = useState<OnboardingStep>(1);
  const [direction, setDirection] = useState<number>(1);

  const normalizedInitialProfession = getProfessionById(initialProfile.profession)?.id;
  const [name, setName] = useState<string>(() => initialProfile.name || '');
  const [selectedProfession, setSelectedProfession] = useState<ProfessionId | undefined>(
    () => normalizedInitialProfession,
  );
  const [selectedSuggestion, setSelectedSuggestion] = useState<ProfessionSuggestion | null>(null);
  const [customTopic, setCustomTopic] = useState<string>(
    () => initialProfile.professionCustomTopic || '',
  );

  useEffect(() => {
    setSelectedProfession(normalizedInitialProfession);
  }, [normalizedInitialProfession]);

  const [selectedAttributeIds, setSelectedAttributeIds] = useState<string[]>(() =>
    deriveInitialAttributeIds(initialAttributes),
  );
  const [hasEditedAttributes, setHasEditedAttributes] = useState<boolean>(isReplay);
  const [attrMinHint, setAttrMinHint] = useState<string | null>(null);

  const [freeWindowDays, setFreeWindowDays] = useState<number[]>(initialWindows.days);
  const [freeWindowDurationMinutes, setFreeWindowDurationMinutes] =
    useState<OnboardingDurationMinutes>(initialWindows.durationMinutes);
  const [freeWindowPeriod, setFreeWindowPeriod] = useState<OnboardingPeriod>(initialWindows.period);
  const [freeWindowsEdited, setFreeWindowsEdited] = useState<boolean>(false);
  const [windowMinHint, setWindowMinHint] = useState<string | null>(null);

  const [primaryGoal, setPrimaryGoal] = useState<string>(() => initialProfile.primaryGoal || '');
  const [hasEditedGoal, setHasEditedGoal] = useState<boolean>(() =>
    Boolean(initialProfile.primaryGoal?.trim()),
  );
  const [theme, setTheme] = useState<ThemeId>(() => initialProfile.theme || 'system');
  const [weeklyReviewReminderEnabled, setWeeklyReviewReminderEnabled] = useState<boolean>(
    () => initialProfile.weeklyReviewReminderEnabled ?? true,
  );

  // Step 1 recovery drawer state
  const [showRecoveryOptions, setShowRecoveryOptions] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const backupFileRef = useRef<HTMLInputElement | null>(null);

  // Mobile keyboard-safe visualViewport height guard
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const updateHeight = () => {
      const keyboardOpen = window.innerHeight - vv.height > 110;
      setViewportHeight(keyboardOpen ? vv.height : null);
    };
    updateHeight();
    vv.addEventListener('resize', updateHeight);
    return () => vv.removeEventListener('resize', updateHeight);
  }, []);

  // Escape key closes replay mode cleanly and rolls back temporary theme preview
  useEffect(() => {
    if (!isReplay || !onCancelReplay) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onPreviewTheme(null);
        onCancelReplay();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReplay, onCancelReplay, onPreviewTheme]);

  const goToStep = (next: OnboardingStep) => {
    setDirection(next >= step ? 1 : -1);
    setStep(next);
  };

  const handleCloseReplay = () => {
    onPreviewTheme(null);
    onCancelReplay?.();
  };

  const handleSelectProfession = (profession: ProfessionEntry) => {
    if (profession.id !== selectedProfession) {
      setCustomTopic('');
    }
    setSelectedProfession(profession.id);
    setSelectedSuggestion(null);

    if (!hasEditedAttributes) {
      const mapped = profession.defaultAttributeNames
        .map((n) => ATTR_NAME_TO_ID[n])
        .filter((id): id is string => Boolean(id));
      if (mapped.length > 0) {
        setSelectedAttributeIds(mapped);
      }
    }
  };

  const handleSelectSuggestion = (
    suggestion: ProfessionSuggestion,
    profession: ProfessionEntry,
  ) => {
    setSelectedProfession(profession.id);
    setSelectedSuggestion(suggestion);
    setCustomTopic('');
    if (!hasEditedGoal && suggestion.suggestedGoal) {
      setPrimaryGoal(suggestion.suggestedGoal);
    }
  };

  const handleSubmitCustomTopic = (topic: string, profession?: ProfessionEntry) => {
    const clean = topic.trim();
    if (!clean) return;
    if (profession) {
      setSelectedProfession(profession.id);
    }
    setSelectedSuggestion(null);
    setCustomTopic(clean);
    if (!hasEditedGoal) {
      setPrimaryGoal(clean);
    }
    goToStep(4);
  };

  const toggleAttribute = (attrId: string) => {
    setHasEditedAttributes(true);
    setAttrMinHint(null);
    setSelectedAttributeIds((prev) => {
      if (prev.includes(attrId)) {
        if (prev.length <= 1) {
          setAttrMinHint('Mantenha pelo menos 1 atributo selecionado');
          return prev;
        }
        return prev.filter((id) => id !== attrId);
      }
      return [...prev, attrId];
    });
  };

  const toggleDay = (dow: number) => {
    setFreeWindowsEdited(true);
    setWindowMinHint(null);
    setFreeWindowDays((prev) => {
      if (prev.includes(dow)) {
        if (prev.length <= 1) {
          setWindowMinHint('Escolha pelo menos 1 dia');
          return prev;
        }
        return prev.filter((d) => d !== dow);
      }
      return [...prev, dow];
    });
  };

  const handleChooseTheme = (nextTheme: ThemeId) => {
    setTheme(nextTheme);
    onPreviewTheme(nextTheme);
  };

  const handleBackupFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRecoveryError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const ok = onImportBackup(reader.result);
        if (!ok) {
          setRecoveryError('Arquivo inválido. Selecione um backup JSON exportado pelo META.');
        }
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleGoogleConnect = async () => {
    setRecoveryError(null);
    setConnectingGoogle(true);
    try {
      const result = await onGoogleSignIn();
      if (!result.ok) {
        setRecoveryError(result.error || 'Não foi possível conectar sua conta Google.');
      }
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handleFinish = () => {
    onComplete({
      name: name.trim(),
      profession: selectedProfession,
      professionCustomTopic: customTopic.trim() || undefined,
      selectedSuggestion,
      selectedAttributeIds,
      freeWindowDays,
      freeWindowDurationMinutes,
      freeWindowPeriod,
      freeWindowsEdited,
      primaryGoal: primaryGoal.trim(),
      theme,
      weeklyReviewReminderEnabled,
    });
  };

  const canContinueName = name.trim().length >= 2;
  const activeProfLabel = getProfessionById(selectedProfession)?.label;

  // High-contrast primary CTA styles faithful to Claude dark/light pills
  const getPrimaryPillStyle = (enabled: boolean): React.CSSProperties => {
    if (enabled) {
      return isDark
        ? { backgroundColor: '#F5F3EE', color: '#111312' }
        : { backgroundColor: '#1C1917', color: '#FAF8F5' };
    }
    return isDark
      ? {
          backgroundColor: '#5C5A57',
          color: 'rgba(245, 243, 238, 0.72)',
          cursor: 'not-allowed',
        }
      : {
          backgroundColor: 'rgba(28, 25, 23, 0.16)',
          color: 'rgba(28, 25, 23, 0.45)',
          cursor: 'not-allowed',
        };
  };

  const cardSurfaceStyle: React.CSSProperties =
    resolvedTheme === 'glass'
      ? {
          backgroundColor: 'var(--glass-surface)',
          borderColor: 'var(--glass-rim-side)',
          boxShadow:
            'inset 0 1px 0 var(--glass-rim-top), inset 0 0 0 1px var(--glass-inner-glow), var(--glass-shadow)',
        }
      : isDark
        ? {
            backgroundColor: resolvedTheme === 'obsidian' ? '#181B1A' : '#1B1A18',
            borderColor: 'rgba(255, 255, 255, 0.08)',
          }
        : {
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          };

  const radialGlow =
    resolvedTheme === 'glass'
      ? 'radial-gradient(62% 46% at 14% 10%, rgba(56, 189, 248, 0.24) 0%, transparent 66%), radial-gradient(54% 44% at 86% 18%, rgba(99, 102, 241, 0.24) 0%, transparent 64%), radial-gradient(52% 48% at 78% 84%, rgba(20, 184, 166, 0.20) 0%, transparent 64%), radial-gradient(46% 38% at 18% 82%, rgba(217, 119, 87, 0.15) 0%, transparent 66%)'
      : isDark
        ? 'radial-gradient(ellipse 95% 58% at 50% 102%, rgba(22, 46, 37, 0.72) 0%, rgba(22, 46, 37, 0.24) 48%, transparent 78%)'
        : 'radial-gradient(ellipse 95% 58% at 50% 102%, rgba(213, 239, 228, 0.65) 0%, rgba(213, 239, 228, 0.22) 48%, transparent 78%)';

  const stepVariants = {
    enter: (dir: number) =>
      prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, x: dir > 0 ? 18 : -18 },
    center: { opacity: 1, y: 0, x: 0 },
    exit: (dir: number) =>
      prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, x: dir > 0 ? -18 : 18 },
  };

  const themePills: {
    id: ThemeId;
    label: string;
    bg: string;
    accent: string;
  }[] = [
    {
      id: 'system',
      label: 'Sistema',
      bg: systemPrefersLight ? '#FAF8F5' : '#111312',
      accent: systemPrefersLight ? '#1B6B52' : '#5EEAD4',
    },
    { id: 'obsidian', label: 'Obsidiana', bg: '#111312', accent: '#5EEAD4' },
    { id: 'sage', label: 'Sálvia', bg: '#FAF8F5', accent: '#1B6B52' },
    { id: 'terracotta', label: 'Terracota', bg: '#FAF4EC', accent: '#B84A2C' },
    { id: 'glass', label: 'Liquid Glass', bg: '#050811', accent: '#7DD3FC' },
  ];

  const isNativeApp = Capacitor.isNativePlatform();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Menu de início do META"
      className={`fixed inset-0 z-50 flex justify-center overflow-hidden transition-colors duration-300 ${
        isNativeApp ? 'bg-[var(--bg-app)]' : 'bg-[var(--bg-app)] md:bg-[var(--bg-outer)]'
      }`}
      style={{
        height: viewportHeight ? `${viewportHeight}px` : '100dvh',
      }}
    >
      <div
        className={`${isNativeApp ? '' : 'md:max-w-[430px] '}mx-auto w-full h-full flex flex-col relative overflow-hidden transition-colors duration-300`}
        style={{
          backgroundColor: 'var(--bg-app)',
          backgroundImage: radialGlow,
          color: 'var(--text-primary)',
        }}
      >
        {/* Top Header */}
        <header className="shrink-0 pt-[max(0.75rem,var(--safe-area-inset-top,env(safe-area-inset-top)))] px-5 pb-2 min-h-[54px] grid grid-cols-[72px_1fr_72px] items-center">
          <div>
            {step > 1 && (
              <button
                type="button"
                onClick={() => goToStep((step - 1) as OnboardingStep)}
                aria-label="Voltar etapa"
                className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center transition-colors hover:opacity-80"
                style={{ color: 'var(--text-secondary)' }}
              >
                <ArrowLeft size={20} />
              </button>
            )}
          </div>

          <div className="flex items-center justify-center">
            {step > 1 && (
              <div
                className="flex items-center justify-center gap-1.5 w-full max-w-[156px]"
                aria-label={`Etapa ${step} de 6`}
              >
                {[2, 3, 4, 5, 6].map((s) => {
                  const filled = step >= s;
                  const isCurrent = step === s;
                  return (
                    <motion.span
                      key={s}
                      className="h-[3px] flex-1 rounded-full origin-left"
                      animate={{
                        backgroundColor: filled ? 'var(--accent)' : 'var(--border-strong)',
                        opacity: filled ? 1 : 0.5,
                        scaleY: isCurrent ? 1.25 : 1,
                      }}
                      transition={{ duration: 0.25, ease: META_EASE }}
                    />
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            {isReplay && onCancelReplay && (
              <button
                type="button"
                onClick={handleCloseReplay}
                aria-label="Fechar boas-vindas"
                className="min-h-[36px] px-2.5 -mr-1.5 rounded-full text-[13px] font-semibold transition-colors hover:opacity-80"
                style={{ color: 'var(--text-secondary)' }}
              >
                Fechar
              </button>
            )}
          </div>
        </header>

        {/* Animated Step Body + Footer */}
        <AnimatePresence mode="wait" custom={direction} initial={false}>
          <motion.div
            key={`onboarding-step-${step}`}
            custom={direction}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{
              duration: prefersReducedMotion ? 0.14 : 0.28,
              ease: META_EASE,
            }}
            className="flex-1 min-h-0 flex flex-col"
          >
            {/* STEP 1 — BOAS-VINDAS */}
            {step === 1 && (
              <div className="flex-1 min-h-0 overflow-y-auto flex flex-col justify-between">
                <div className="px-5 py-2 flex flex-col items-center">
                  {/* Top brand lockup */}
                  <motion.div
                    className="flex items-center justify-center gap-2.5 pt-2"
                    initial={prefersReducedMotion ? false : { opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.32, ease: META_EASE }}
                  >
                    <motion.svg
                      width="24"
                      height="24"
                      viewBox="0 0 512 512"
                      fill="none"
                      aria-hidden="true"
                      animate={
                        prefersReducedMotion
                          ? undefined
                          : { rotate: [0, 3, 0, -2, 0] }
                      }
                      transition={
                        prefersReducedMotion
                          ? undefined
                          : { duration: 7, repeat: Infinity, ease: 'easeInOut' }
                      }
                    >
                      <circle
                        cx="256"
                        cy="256"
                        r="164"
                        stroke="var(--accent)"
                        strokeOpacity="0.3"
                        strokeWidth="36"
                      />
                      <motion.path
                        d="M256 92 A164 164 0 1 1 114 338"
                        stroke="var(--accent)"
                        strokeWidth="38"
                        strokeLinecap="round"
                        initial={prefersReducedMotion ? false : { pathLength: 0.25 }}
                        animate={{ pathLength: 1 }}
                        transition={{ duration: 0.85, ease: META_EASE }}
                      />
                      <motion.path
                        d="M196 260 L238 302 L326 204"
                        stroke="var(--accent)"
                        strokeWidth="38"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        initial={prefersReducedMotion ? false : { pathLength: 0 }}
                        animate={{ pathLength: 1 }}
                        transition={{ duration: 0.55, delay: 0.22, ease: META_EASE }}
                      />
                    </motion.svg>
                    <span
                      className="font-serif-editorial text-[24px] font-semibold tracking-tight"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      META
                    </span>
                  </motion.div>

                  {/* Center morphing work-world illustration + headline */}
                  <div className="my-auto py-3 flex flex-col items-center">
                    <WelcomeMorphIllustration variant="hero" isDark={isDark} />

                    <motion.h1
                      className="font-serif-editorial text-[28px] sm:text-[31px] font-semibold leading-[1.16] text-center max-w-[300px]"
                      style={{ color: 'var(--text-primary)' }}
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.36, delay: 0.14, ease: META_EASE }}
                    >
                      O sistema para quem executa de verdade
                    </motion.h1>
                  </div>

                  <div className="h-1" />
                </div>

                <motion.div
                  className="shrink-0 px-5 pt-2 pb-[max(1.25rem,var(--safe-area-inset-bottom,0px),env(safe-area-inset-bottom,0px))]"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.36, delay: 0.22, ease: META_EASE }}
                >
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="w-full h-[52px] rounded-full text-[15.5px] font-semibold transition-all duration-200 active:scale-[0.985] flex items-center justify-center gap-2"
                    style={getPrimaryPillStyle(true)}
                  >
                    Começar agora
                  </button>

                  <div className="flex items-center gap-3 my-3">
                    <span
                      className="h-px flex-1"
                      style={{ backgroundColor: 'var(--border-strong)' }}
                    />
                    <span
                      className="text-[11px] font-semibold tracking-[0.08em]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      OU
                    </span>
                    <span
                      className="h-px flex-1"
                      style={{ backgroundColor: 'var(--border-strong)' }}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryError(null);
                      setShowRecoveryOptions((v) => !v);
                    }}
                    aria-expanded={showRecoveryOptions}
                    className="w-full min-h-[48px] rounded-[14px] border text-[14.5px] font-medium transition-colors"
                    style={{
                      borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'var(--border-strong)',
                      color: 'var(--text-primary)',
                      backgroundColor: 'transparent',
                    }}
                  >
                    Já tenho conta ou backup
                  </button>

                  <SmoothCollapse open={showRecoveryOptions}>
                    <div
                      className="mt-2.5 rounded-[14px] border p-2.5 space-y-1.5"
                      style={cardSurfaceStyle}
                    >
                      <button
                        type="button"
                        onClick={() => backupFileRef.current?.click()}
                        className="w-full min-h-[42px] px-3 rounded-[10px] text-[13.5px] font-medium flex items-center gap-2.5 text-left transition-colors"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Upload size={15} style={{ color: 'var(--accent)' }} />
                        Importar backup JSON
                      </button>
                      <input
                        ref={backupFileRef}
                        type="file"
                        accept="application/json,.json"
                        onChange={handleBackupFileChange}
                        className="hidden"
                      />

                      <button
                        type="button"
                        disabled={connectingGoogle}
                        onClick={() => {
                          void handleGoogleConnect();
                        }}
                        className="w-full min-h-[42px] px-3 rounded-[10px] text-[13.5px] font-medium flex items-center gap-2.5 text-left transition-colors disabled:opacity-60"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {connectingGoogle ? (
                          <Loader2 size={15} className="animate-spin" style={{ color: 'var(--accent)' }} />
                        ) : (
                          <Chrome size={15} style={{ color: 'var(--accent)' }} />
                        )}
                        {connectingGoogle ? 'Conectando conta Google...' : 'Conectar conta Google'}
                      </button>

                      <button
                        type="button"
                        onClick={onSkipToApp}
                        className="w-full min-h-[40px] px-3 rounded-[10px] text-[13px] font-medium flex items-center gap-2.5 text-left transition-colors"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <SkipForward size={14} />
                        Pular configuração inicial
                      </button>

                      {recoveryError && (
                        <p
                          className="text-[12px] px-2 pt-1 leading-snug"
                          style={{ color: 'var(--pastel-rose-fg)' }}
                        >
                          {recoveryError}
                        </p>
                      )}
                    </div>
                  </SmoothCollapse>

                  <p
                    className="text-[12px] text-center mt-3.5"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Seus dados ficam salvos e seu progresso nunca zera.
                  </p>
                </motion.div>
              </div>
            )}

            {/* STEP 2 — QUAL É O SEU NOME? */}
            {step === 2 && (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-2 flex flex-col justify-center">
                  <div className="w-full max-w-[360px] mx-auto">
                    <h2
                      className="font-serif-editorial text-[28px] font-semibold leading-tight text-center"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      Qual é o seu nome?
                    </h2>
                    <p
                      className="text-[14.5px] text-center mt-2"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      O Orion vai chamar você por este nome
                    </p>

                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && canContinueName) {
                          e.preventDefault();
                          goToStep(3);
                        }
                      }}
                      onFocus={(e) => {
                        const target = e.currentTarget;
                        window.setTimeout(() => {
                          target.scrollIntoView({ block: 'center', behavior: 'smooth' });
                        }, 120);
                      }}
                      placeholder="Digite seu nome"
                      aria-label="Qual é o seu nome?"
                      autoComplete="given-name"
                      enterKeyHint="next"
                      maxLength={48}
                      autoFocus
                      className="mt-7 w-full h-[54px] rounded-[14px] px-4 text-[16px] outline-none transition-colors"
                      style={{
                        backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'var(--bg-card)',
                        border: '1.5px solid var(--accent)',
                        color: 'var(--text-primary)',
                      }}
                    />
                  </div>
                </div>

                <div className="shrink-0 px-5 pt-3 pb-[max(1.25rem,var(--safe-area-inset-bottom,0px),env(safe-area-inset-bottom,0px))]">
                  <button
                    type="button"
                    disabled={!canContinueName}
                    onClick={() => goToStep(3)}
                    className="w-full h-[52px] rounded-full text-[15.5px] font-semibold transition-all duration-200 active:scale-[0.985] flex items-center justify-center"
                    style={getPrimaryPillStyle(canContinueName)}
                  >
                    Continuar
                  </button>
                </div>
              </>
            )}

            {/* STEP 3 — PROFISSÕES (CLAUDE CHROME IDENTICAL IN META COLORS) */}
            {step === 3 && (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-2 flex flex-col justify-start sm:justify-center">
                  <div className="py-4 pb-8">
                    <ProfessionSelector
                      variant="onboarding"
                      selectedProfession={selectedProfession}
                      selectedSuggestionId={selectedSuggestion?.id}
                      customTopic={customTopic}
                      onSelectProfession={handleSelectProfession}
                      onSelectSuggestion={handleSelectSuggestion}
                      onSubmitCustomTopic={handleSubmitCustomTopic}
                      onSkip={() => {
                        setSelectedProfession(undefined);
                        setSelectedSuggestion(null);
                        setCustomTopic('');
                        goToStep(4);
                      }}
                      showHeader={true}
                      customTopicSubmitLabel="Usar este assunto"
                    />
                  </div>
                </div>

                {selectedProfession && (
                  <div className="shrink-0 px-5 pt-3 pb-[max(1.25rem,var(--safe-area-inset-bottom,0px),env(safe-area-inset-bottom,0px))]">
                    <button
                      type="button"
                      onClick={() => goToStep(4)}
                      className="w-full h-[52px] rounded-full text-[15.5px] font-semibold transition-all duration-200 active:scale-[0.985] flex items-center justify-center"
                      style={getPrimaryPillStyle(true)}
                    >
                      Continuar
                    </button>
                  </div>
                )}
              </>
            )}

            {/* STEP 4 — O QUE VOCÊ QUER EVOLUIR? (ÁREAS RPG) */}
            {step === 4 && (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-2 flex flex-col justify-start sm:justify-center">
                  <div className="w-full max-w-[380px] mx-auto py-3">
                    <h2
                      className="font-serif-editorial text-[26px] sm:text-[28px] font-semibold leading-tight text-center"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      O que você quer evoluir?
                    </h2>
                    <p
                      className="text-[14px] text-center mt-2 leading-relaxed"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Escolha seus atributos iniciais de RPG (pode mudar depois)
                    </p>

                    {activeProfLabel && (
                      <p
                        className="text-[11.5px] text-center mt-2 font-medium"
                        style={{ color: 'var(--accent)' }}
                      >
                        Sugestão inicial para {activeProfLabel}
                      </p>
                    )}

                    <div
                      className="mt-5 rounded-[16px] border p-4 space-y-2.5"
                      style={cardSurfaceStyle}
                    >
                      {ONBOARDING_ATTRIBUTE_OPTIONS.map((opt) => {
                        const checked = selectedAttributeIds.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() => toggleAttribute(opt.id)}
                            className="w-full flex items-start gap-3.5 py-2 px-1 text-left min-h-[48px] rounded-[10px] transition-colors"
                          >
                            <span
                              className="w-5 h-5 mt-0.5 rounded-[5px] border-[1.5px] flex items-center justify-center shrink-0 transition-colors"
                              style={{
                                backgroundColor: checked ? 'var(--accent)' : 'transparent',
                                borderColor: checked ? 'var(--accent)' : 'var(--border-strong)',
                              }}
                            >
                              {checked && (
                                <Check
                                  size={13}
                                  strokeWidth={3}
                                  style={{ color: 'var(--accent-fg)' }}
                                />
                              )}
                            </span>
                            <span className="leading-snug text-[14px]">
                              <span
                                className="font-semibold"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {opt.title}
                              </span>
                              <span style={{ color: 'var(--text-secondary)' }}>
                                {' '}
                                — {opt.description}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {attrMinHint && (
                      <p
                        className="text-[12px] text-center mt-2.5"
                        style={{ color: 'var(--accent)' }}
                      >
                        {attrMinHint}
                      </p>
                    )}
                  </div>
                </div>

                <div className="shrink-0 px-5 pt-3 pb-[max(1.25rem,var(--safe-area-inset-bottom,0px),env(safe-area-inset-bottom,0px))]">
                  <button
                    type="button"
                    disabled={selectedAttributeIds.length === 0}
                    onClick={() => goToStep(5)}
                    className="w-full h-[52px] rounded-full text-[15.5px] font-semibold transition-all duration-200 active:scale-[0.985] flex items-center justify-center"
                    style={getPrimaryPillStyle(selectedAttributeIds.length > 0)}
                  >
                    Continuar
                  </button>
                </div>
              </>
            )}

            {/* STEP 5 — QUAL É A SUA JANELA REAL? */}
            {step === 5 && (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-2 flex flex-col justify-start sm:justify-center">
                  <div className="w-full max-w-[380px] mx-auto py-3">
                    <h2
                      className="font-serif-editorial text-[26px] sm:text-[28px] font-semibold leading-tight text-center"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      Qual é a sua janela real?
                    </h2>
                    <p
                      className="text-[14px] text-center mt-2 leading-relaxed"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      O META encaixa missões só no tempo que você realmente tem
                    </p>

                    <div
                      className="mt-5 rounded-[16px] border p-4 sm:p-5 space-y-5"
                      style={cardSurfaceStyle}
                    >
                      {/* Days */}
                      <div className="space-y-2">
                        <span
                          className="block text-[12.5px] font-semibold"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Dias disponíveis
                        </span>
                        <div className="grid grid-cols-7 gap-1.5">
                          {WEEKDAY_PILLS.map((day) => {
                            const active = freeWindowDays.includes(day.dow);
                            return (
                              <button
                                key={day.dow}
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggleDay(day.dow)}
                                className="min-h-[42px] rounded-[12px] text-[12px] font-semibold border transition-colors"
                                style={{
                                  backgroundColor: active ? 'var(--bg-hero)' : 'transparent',
                                  borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                                }}
                              >
                                {day.label}
                              </button>
                            );
                          })}
                        </div>
                        {windowMinHint && (
                          <p className="text-[11.5px]" style={{ color: 'var(--accent)' }}>
                            {windowMinHint}
                          </p>
                        )}
                      </div>

                      {/* Duration */}
                      <div className="space-y-2">
                        <span
                          className="block text-[12.5px] font-semibold"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Tempo médio por dia livre
                        </span>
                        <div className="grid grid-cols-3 gap-2">
                          {DURATION_OPTIONS.map((opt) => {
                            const active = freeWindowDurationMinutes === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  setFreeWindowsEdited(true);
                                  setFreeWindowDurationMinutes(opt.value);
                                }}
                                className="min-h-[44px] rounded-[12px] text-[13.5px] font-semibold border transition-colors"
                                style={{
                                  backgroundColor: active ? 'var(--bg-hero)' : 'transparent',
                                  borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                                  color: active ? 'var(--accent)' : 'var(--text-primary)',
                                }}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Preferred period */}
                      <div className="space-y-2">
                        <span
                          className="block text-[12.5px] font-semibold"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Período preferido
                        </span>
                        <div className="grid grid-cols-3 gap-2">
                          {PERIOD_OPTIONS.map((opt) => {
                            const active = freeWindowPeriod === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-label={opt.label}
                                aria-pressed={active}
                                onClick={() => {
                                  setFreeWindowsEdited(true);
                                  setFreeWindowPeriod(opt.value);
                                }}
                                className="min-h-[50px] rounded-[12px] border flex flex-col items-center justify-center transition-colors"
                                style={{
                                  backgroundColor: active ? 'var(--bg-hero)' : 'transparent',
                                  borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                                }}
                              >
                                <span
                                  className="text-[13.5px] font-semibold leading-tight"
                                  style={{
                                    color: active ? 'var(--accent)' : 'var(--text-primary)',
                                  }}
                                >
                                  {opt.label}
                                </span>
                                <span
                                  className="text-[11px] tabular-nums mt-0.5"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  {opt.timeLabel}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="shrink-0 px-5 pt-3 pb-[max(1.25rem,var(--safe-area-inset-bottom,0px),env(safe-area-inset-bottom,0px))]">
                  <button
                    type="button"
                    disabled={freeWindowDays.length === 0}
                    onClick={() => goToStep(6)}
                    className="w-full h-[52px] rounded-full text-[15.5px] font-semibold transition-all duration-200 active:scale-[0.985] flex items-center justify-center"
                    style={getPrimaryPillStyle(freeWindowDays.length > 0)}
                  >
                    Continuar
                  </button>
                </div>
              </>
            )}

            {/* STEP 6 — DEIXE O META COM A SUA CARA */}
            {step === 6 && (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto px-5 py-2 flex flex-col justify-start sm:justify-center">
                  <div className="w-full max-w-[380px] mx-auto py-3 space-y-5">
                    <div>
                      <h2
                        className="font-serif-editorial text-[26px] sm:text-[28px] font-semibold leading-tight text-center"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        Deixe o META com a sua cara
                      </h2>
                      <p
                        className="text-[14px] text-center mt-2"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Último ajuste antes de entrar no seu painel
                      </p>
                    </div>

                    {/* Optional 30-day goal */}
                    <label className="block space-y-1.5">
                      <span
                        className="block text-[13px] font-semibold"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Qual sua meta principal nos próximos 30 dias?
                      </span>
                      <input
                        type="text"
                        value={primaryGoal}
                        maxLength={160}
                        onChange={(e) => {
                          setHasEditedGoal(true);
                          setPrimaryGoal(e.target.value);
                        }}
                        onFocus={(e) => {
                          const target = e.currentTarget;
                          window.setTimeout(() => {
                            target.scrollIntoView({ block: 'center', behavior: 'smooth' });
                          }, 120);
                        }}
                        placeholder="Ex.: Lançar meu projeto paralelo ou estudar 1h/dia"
                        className="w-full h-[50px] rounded-[14px] px-4 text-[15.5px] outline-none transition-colors"
                        style={{
                          backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'var(--bg-card)',
                          border: '1.5px solid var(--border-strong)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>

                    {/* Theme pills + Sunday Review Toggle Card */}
                    <div
                      className="rounded-[16px] border p-4 space-y-4"
                      style={cardSurfaceStyle}
                    >
                      <div className="space-y-2">
                        <span
                          className="block text-[13px] font-semibold"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Tema do app
                        </span>
                        <div className="grid grid-cols-2 gap-2">
                          {themePills.map((t) => {
                            const active = theme === t.id;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => handleChooseTheme(t.id)}
                                className={`min-h-[44px] rounded-[12px] px-3 border flex items-center gap-2.5 text-left transition-colors ${
                                  t.id === 'glass' ? 'col-span-2' : ''
                                }`}
                                style={{
                                  backgroundColor: active ? 'var(--bg-hero)' : 'transparent',
                                  borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                                }}
                              >
                                <span
                                  className="w-5 h-5 rounded-full border flex items-center justify-center shrink-0"
                                  style={{
                                    backgroundColor: t.bg,
                                    borderColor: 'rgba(128,128,128,0.35)',
                                  }}
                                  aria-hidden="true"
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full"
                                    style={{ backgroundColor: t.accent }}
                                  />
                                </span>
                                <span
                                  className="text-[13px] font-semibold truncate"
                                  style={{
                                    color: active ? 'var(--accent)' : 'var(--text-primary)',
                                  }}
                                >
                                  {t.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div
                        className="h-px"
                        style={{ backgroundColor: 'var(--border-subtle)' }}
                      />

                      {/* Claude 132556 style switch with checkmark inside thumb */}
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className="text-[13.5px] leading-snug"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          Ativar lembrete de revisão semanal no domingo
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={weeklyReviewReminderEnabled}
                          aria-label="Ativar lembrete de revisão semanal no domingo"
                          onClick={() => setWeeklyReviewReminderEnabled((v) => !v)}
                          className="w-[48px] h-[28px] rounded-full p-[3px] flex items-center transition-colors shrink-0"
                          style={{
                            backgroundColor: weeklyReviewReminderEnabled
                              ? 'var(--text-primary)'
                              : 'var(--border-strong)',
                            justifyContent: weeklyReviewReminderEnabled
                              ? 'flex-end'
                              : 'flex-start',
                          }}
                        >
                          <span
                            className="w-[22px] h-[22px] rounded-full flex items-center justify-center shadow-sm transition-transform"
                            style={{ backgroundColor: 'var(--glass-accent-fg, var(--bg-card))' }}
                          >
                            {weeklyReviewReminderEnabled && (
                              <Check
                                size={12}
                                strokeWidth={3}
                                style={{ color: 'var(--text-primary)' }}
                              />
                            )}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="shrink-0 px-5 pt-3 pb-[max(1.25rem,var(--safe-area-inset-bottom,0px),env(safe-area-inset-bottom,0px))]">
                  <button
                    type="button"
                    onClick={handleFinish}
                    className="w-full h-[52px] rounded-full text-[15.5px] font-semibold transition-all duration-200 active:scale-[0.985] flex items-center justify-center"
                    style={getPrimaryPillStyle(true)}
                  >
                    {isReplay ? 'Salvar ajustes' : 'Entrar no META'}
                  </button>
                </div>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
};
