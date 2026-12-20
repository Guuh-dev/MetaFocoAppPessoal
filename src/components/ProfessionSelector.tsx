import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  BarChart3,
  BookOpen,
  Brain,
  Calendar,
  CalendarPlus,
  Check,
  CheckSquare,
  ChevronDown,
  Clock,
  Code2,
  Compass,
  Database,
  FileText,
  Flame,
  FlaskConical,
  GraduationCap,
  Handshake,
  HeartPulse,
  Layers,
  LayoutGrid,
  Lightbulb,
  type LucideIcon,
  Megaphone,
  MessageSquare,
  Palette,
  PenTool,
  Pencil,
  Presentation,
  Rocket,
  Scale,
  Search,
  Send,
  Settings,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  Video,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { ProfessionId } from '../types/meta';
import {
  PROFESSIONS_CATALOG,
  type ProfessionEntry,
  type ProfessionSuggestion,
  getProfessionById,
} from '../utils/professionsData';
import { META_EASE } from './MotionPrimitives';
import { WelcomeMorphIllustration } from './WelcomeMorphIllustration';

const PROFESSION_ICON_MAP: Record<string, LucideIcon> = {
  BarChart3,
  BookOpen,
  Brain,
  Calendar,
  CalendarPlus,
  CheckSquare,
  Clock,
  Code2,
  Compass,
  Database,
  FileText,
  Flame,
  FlaskConical,
  GraduationCap,
  Handshake,
  HeartPulse,
  Layers,
  LayoutGrid,
  Lightbulb,
  Megaphone,
  MessageSquare,
  Palette,
  PenTool,
  Pencil,
  Presentation,
  Rocket,
  Scale,
  Search,
  Settings,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  Video,
  Wallet,
  Wrench,
};

function getSuggestionIcon(iconKey: string): LucideIcon {
  if (Object.hasOwn(PROFESSION_ICON_MAP, iconKey)) {
    return PROFESSION_ICON_MAP[iconKey];
  }
  return Sparkles;
}

export interface ProfessionSelectorProps {
  /** Visual/behavioral mode */
  variant?: 'onboarding' | 'settings';
  /** Currently selected profession ID (controlled) */
  selectedProfession?: ProfessionId;
  /** Currently highlighted suggestion ID (for onboarding focus selection) */
  selectedSuggestionId?: string;
  /** Saved custom topic value (optional) */
  customTopic?: string;
  /** Called whenever user picks a profession from the 21-item dropdown */
  onSelectProfession: (profession: ProfessionEntry) => void;
  /** Called when user clicks one of the 3 mini-suggestion cards */
  onSelectSuggestion: (suggestion: ProfessionSuggestion, profession: ProfessionEntry) => void;
  /** Called when user submits a custom topic via "Tenho meu próprio assunto" */
  onSubmitCustomTopic?: (topic: string, profession?: ProfessionEntry) => void;
  /** Called when user clicks "Configurar depois" in unselected state (omit to hide) */
  onSkip?: () => void;
  /** Show centered headline + subtitle ("Que tipo de trabalho você faz?") */
  showHeader?: boolean;
  /** Override CTA label on the inline custom topic submit button */
  customTopicSubmitLabel?: string;
  /** Optional extra wrapper classes */
  className?: string;
}

export const ProfessionSelector: React.FC<ProfessionSelectorProps> = ({
  variant = 'onboarding',
  selectedProfession,
  selectedSuggestionId,
  customTopic = '',
  onSelectProfession,
  onSelectSuggestion,
  onSubmitCustomTopic,
  onSkip,
  showHeader = true,
  customTopicSubmitLabel,
  className = '',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [hoveredIndex, setHoveredIndex] = useState<number>(-1);
  const [customTopicOpen, setCustomTopicOpen] = useState(false);
  const [customTopicDraft, setCustomTopicDraft] = useState(customTopic);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  const listboxId = useId();
  const getOptionId = (idx: number) => `${listboxId}-opt-${idx}`;

  const activeProfession = getProfessionById(selectedProfession);
  const selectedIndex = activeProfession
    ? PROFESSIONS_CATALOG.findIndex((p) => p.id === activeProfession.id)
    : -1;

  // Keep draft synced when external customTopic prop changes while inline editor is closed
  useEffect(() => {
    if (!customTopicOpen) {
      setCustomTopicDraft(customTopic);
    }
  }, [customTopic, customTopicOpen]);

  // Outside pointerdown dismissal when dropdown is open
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  // Scroll highlighted option into view inside the 260px listbox
  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) return;
    const el = optionRefs.current[highlightedIndex];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, highlightedIndex]);

  // Focus inline custom topic input when opened
  useEffect(() => {
    if (!customTopicOpen) return;
    const timer = window.setTimeout(() => {
      customInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [customTopicOpen]);

  // Close inline custom topic form on Escape even during the 60ms autofocus window
  useEffect(() => {
    if (!customTopicOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setCustomTopicOpen(false);
      }
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [customTopicOpen]);

  const openDropdown = () => {
    setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setHoveredIndex(-1);
    setIsOpen(true);
  };

  const closeDropdown = (restoreFocus = false) => {
    setIsOpen(false);
    setHoveredIndex(-1);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  };

  const handleChooseProfession = (profession: ProfessionEntry) => {
    onSelectProfession(profession);
    setCustomTopicOpen(false);
    closeDropdown(true);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const total = PROFESSIONS_CATALOG.length;

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDropdown();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setHighlightedIndex((prev) => (prev + 1 + total) % total);
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex((prev) => (prev - 1 + total) % total);
        break;
      case 'Home':
        e.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        setHighlightedIndex(total - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (highlightedIndex >= 0 && highlightedIndex < total) {
          handleChooseProfession(PROFESSIONS_CATALOG[highlightedIndex]);
        }
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        closeDropdown(true);
        break;
      case 'Tab':
        closeDropdown(false);
        break;
      default:
        break;
    }
  };

  const trimmedCustomDraft = customTopicDraft.trim();
  const canSubmitCustomTopic = trimmedCustomDraft.length >= 2;
  const resolvedSubmitLabel =
    customTopicSubmitLabel ?? (variant === 'settings' ? 'Conversar com Orion' : 'Usar assunto');

  const handleSubmitCustom = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!canSubmitCustomTopic) return;
    onSubmitCustomTopic?.(trimmedCustomDraft, activeProfession);
    setCustomTopicOpen(false);
  };

  return (
    <div className={`w-full max-w-[360px] mx-auto text-center ${className}`}>
      {showHeader && (
        <div className="mb-4">
          {variant === 'onboarding' && (
            <div className="mb-1.5 flex justify-center">
              <WelcomeMorphIllustration
                variant="compact"
                activeProfessionId={activeProfession?.id}
              />
            </div>
          )}
          <h2
            className="font-serif-editorial text-[24px] sm:text-[26px] font-semibold leading-[1.2]"
            style={{ color: 'var(--text-primary)' }}
          >
            Que tipo de trabalho você faz?
          </h2>
          <p
            className="text-[13px] leading-[1.45] mt-1.5"
            style={{ color: 'var(--text-secondary)' }}
          >
            Escolha uma função para que o Orion personalize sua experiência.
          </p>
        </div>
      )}

      {/* Dropdown Trigger + Floating Popover */}
      <div ref={wrapperRef} className="relative text-left">
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-label="Área de atuação"
          aria-activedescendant={
            isOpen && highlightedIndex >= 0 ? getOptionId(highlightedIndex) : undefined
          }
          onClick={() => (isOpen ? closeDropdown(false) : openDropdown())}
          onKeyDown={handleTriggerKeyDown}
          className="w-full min-h-[46px] px-3.5 rounded-[12px] border flex items-center justify-between gap-2 text-left text-[14px] transition-colors outline-none"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: isOpen ? 'var(--accent)' : 'var(--border-strong)',
            boxShadow: isOpen ? '0 0 0 2px var(--ring-track)' : 'none',
            color: activeProfession ? 'var(--text-primary)' : 'var(--text-secondary)',
          }}
        >
          <span className="truncate font-normal">
            {activeProfession ? activeProfession.label : 'Selecione sua área de atuação'}
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            style={{ color: 'var(--text-secondary)' }}
          />
        </button>

        <AnimatePresence>
          {isOpen && (
            <motion.div
              id={listboxId}
              role="listbox"
              aria-label="Lista de áreas de atuação"
              initial={{ opacity: 0, y: -4, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.985 }}
              transition={{ duration: 0.16, ease: META_EASE }}
              className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 max-h-[260px] overflow-y-auto rounded-[12px] border py-1.5 text-left shadow-[0_14px_34px_rgba(0,0,0,0.28)]"
              style={{
                backgroundColor: 'var(--claude-popover-bg, var(--bg-card))',
                backdropFilter: 'blur(20px) saturate(160%)',
                WebkitBackdropFilter: 'blur(20px) saturate(160%)',
                borderColor: 'var(--glass-rim-side, var(--border-strong))',
                scrollbarWidth: 'thin',
                scrollbarColor: 'var(--border-strong) transparent',
              }}
            >
              {PROFESSIONS_CATALOG.map((profession, index) => {
                const isSelected = activeProfession?.id === profession.id;
                const isActive = index === highlightedIndex || index === hoveredIndex;

                return (
                  <button
                    key={profession.id}
                    ref={(el) => {
                      optionRefs.current[index] = el;
                    }}
                    id={getOptionId(index)}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => {
                      setHoveredIndex(index);
                      setHighlightedIndex(index);
                    }}
                    onMouseLeave={() => setHoveredIndex(-1)}
                    onClick={() => handleChooseProfession(profession)}
                    className={`w-full px-3.5 py-2.5 text-[13.5px] leading-snug flex items-center justify-between gap-2 transition-colors text-left ${
                      isSelected ? 'font-medium' : 'font-normal'
                    }`}
                    style={{
                      backgroundColor: isSelected
                        ? 'var(--bg-hero)'
                        : isActive
                          ? 'var(--bg-card-soft)'
                          : 'transparent',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <span className="truncate">{profession.label}</span>
                    {isSelected && (
                      <Check
                        size={15}
                        aria-hidden="true"
                        className="shrink-0"
                        style={{ color: 'var(--accent)' }}
                      />
                    )}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Unselected State: "Configurar depois" link (matches Chrome 133354) */}
      {!activeProfession && onSkip && (
        <button
          type="button"
          onClick={onSkip}
          className="mt-5 inline-flex items-center justify-center min-h-[36px] px-3 text-[13px] font-medium transition-colors hover:opacity-80"
          style={{ color: 'var(--text-secondary)' }}
        >
          Configurar depois
        </button>
      )}

      {/* Selected State: 3 Stacked Mini-Suggestion Cards + "Tenho meu próprio assunto" */}
      {activeProfession && (
        <div className="mt-3">
          <div className="space-y-2.5 text-left">
            {activeProfession.suggestions.map((suggestion, idx) => {
              const SuggestionIcon = getSuggestionIcon(suggestion.iconKey);
              const isSuggestionSelected = selectedSuggestionId === suggestion.id;

              return (
                <motion.button
                  key={suggestion.id}
                  type="button"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: prefersReducedMotion ? 0.1 : 0.24,
                    delay: prefersReducedMotion ? 0 : idx * 0.045,
                    ease: META_EASE,
                  }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                  onClick={() => {
                    setCustomTopicOpen(false);
                    onSelectSuggestion(suggestion, activeProfession);
                  }}
                  aria-pressed={isSuggestionSelected}
                  className="w-full min-h-[50px] px-4 py-3 rounded-[12px] border flex items-center justify-between gap-3 text-left transition-colors"
                  style={{
                    backgroundColor: isSuggestionSelected ? 'var(--bg-hero)' : 'var(--bg-card)',
                    borderColor: isSuggestionSelected ? 'var(--accent)' : 'var(--border-subtle)',
                    boxShadow: isSuggestionSelected ? '0 0 0 1px var(--ring-track)' : 'none',
                  }}
                >
                  <span className="flex items-center gap-3.5 min-w-0">
                    <SuggestionIcon
                      size={17}
                      strokeWidth={1.8}
                      aria-hidden="true"
                      className="shrink-0"
                      style={{
                        color: isSuggestionSelected ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
                    />
                    <span
                      className="text-[13.5px] sm:text-[14px] font-medium leading-snug"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {suggestion.label}
                    </span>
                  </span>

                  {isSuggestionSelected && (
                    <Check
                      size={16}
                      aria-hidden="true"
                      className="shrink-0"
                      style={{ color: 'var(--accent)' }}
                    />
                  )}
                </motion.button>
              );
            })}
          </div>

          {!customTopicOpen ? (
            <div className="mt-4 flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCustomTopicOpen(true)}
                className="inline-flex items-center justify-center min-h-[36px] px-3 text-[13px] font-medium transition-colors hover:opacity-80"
                style={{ color: 'var(--text-secondary)' }}
              >
                Tenho meu próprio assunto
              </button>
              {customTopic.trim().length > 0 && !selectedSuggestionId && (
                <p
                  className="text-[11.5px] px-3 py-1 rounded-full max-w-full truncate"
                  style={{
                    backgroundColor: 'var(--bg-hero)',
                    color: 'var(--accent)',
                  }}
                >
                  Assunto ativo: {customTopic.trim()}
                </p>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleSubmitCustom}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setCustomTopicOpen(false);
                }
              }}
              className="mt-3 rounded-[12px] border p-3 text-left space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--accent)',
                boxShadow: '0 0 0 2px var(--ring-track)',
              }}
            >
              <label
                htmlFor={`${listboxId}-custom-topic`}
                className="block text-[12px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Sobre o que você quer conversar com o Orion?
              </label>
              <input
                ref={customInputRef}
                id={`${listboxId}-custom-topic`}
                type="text"
                value={customTopicDraft}
                maxLength={140}
                onChange={(e) => setCustomTopicDraft(e.target.value)}
                placeholder="Ex.: Organizar entregas da semana ou estudar um tema"
                className="w-full min-h-[42px] rounded-[10px] border px-3 text-[15px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setCustomTopicOpen(false)}
                  className="min-h-[34px] px-2.5 text-[12.5px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!canSubmitCustomTopic}
                  className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-opacity"
                  style={
                    canSubmitCustomTopic
                      ? { backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }
                      : {
                          backgroundColor: 'var(--border-strong)',
                          color: 'var(--text-secondary)',
                          cursor: 'not-allowed',
                          opacity: 0.7,
                        }
                  }
                >
                  <Send size={13} aria-hidden="true" />
                  {resolvedSubmitLabel}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
