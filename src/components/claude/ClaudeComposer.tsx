import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUp,
  BookOpen,
  Calendar,
  Camera,
  Check,
  Compass,
  FileText,
  FolderClosed,
  Image as ImageIcon,
  Mic,
  Plus,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import type { ChatMode } from '../../types/meta';

export interface ClaudeComposerAttachment {
  id: string;
  kind: 'camera' | 'photo' | 'file' | 'project' | 'video_note';
  name: string;
  sizeBytes?: number;
  mimeType?: string;
  previewUrl?: string;
  textContent?: string;
  projectId?: string;
}

export interface ClaudeModelModeOption {
  mode: ChatMode;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ClaudeComposerProps {
  value: string;
  onChange: (nextValue: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  isLoading?: boolean;
  disabled?: boolean;
  mode?: ChatMode;
  onModeChange?: (nextMode: ChatMode) => void;
  modelLabel?: string;
  modelOptions?: ClaudeModelModeOption[];
  placeholder?: string;
  attachments?: ClaudeComposerAttachment[];
  onRemoveAttachment?: (attachmentId: string) => void;
  isPlusMenuOpen?: boolean;
  onTogglePlusMenu?: () => void;
  plusButtonRef?: React.RefObject<HTMLButtonElement | null>;
  onVoiceModeClick?: () => void;
  isDictating?: boolean;
  onToggleDictation?: () => void;
  autoFocus?: boolean;
  forceExpanded?: boolean;
  onFocusChange?: (focused: boolean) => void;
  className?: string;
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly 0: {
    readonly transcript: string;
  };
}

interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognitionInstance;

const DEFAULT_MODEL_MODE_OPTIONS: ClaudeModelModeOption[] = [
  {
    mode: 'geral',
    label: 'Orion 2.5 Médio',
    shortLabel: 'Orion 2.5 Médio',
    description: 'Equilíbrio rápido para conversas e tarefas do dia a dia',
  },
  {
    mode: 'agenda',
    label: 'Orion 2.5 · Agenda',
    shortLabel: 'Orion 2.5 Agenda',
    description: 'Planejamento de rotina, missões META e Google Calendar',
  },
  {
    mode: 'grill_me',
    label: 'Orion 2.5 · Estratégico',
    shortLabel: 'Orion 2.5 Estratégico',
    description: 'Perguntas diretas de alinhamento antes de agir',
  },
  {
    mode: 'professor',
    label: 'Orion 2.5 · Professor',
    shortLabel: 'Orion 2.5 Professor',
    description: 'Explicações didáticas passo a passo com prática',
  },
];

const CAPSULE_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const CMD_PALETTE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

function formatAttachmentBytes(bytes?: number): string | null {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function getModeIcon(mode: ChatMode): React.ReactNode {
  switch (mode) {
    case 'agenda':
      return <Calendar size={16} strokeWidth={1.85} />;
    case 'grill_me':
      return <Compass size={16} strokeWidth={1.85} />;
    case 'professor':
      return <BookOpen size={16} strokeWidth={1.85} />;
    case 'geral':
    default:
      return <Sparkles size={16} strokeWidth={1.85} />;
  }
}

function getAttachmentIcon(kind: ClaudeComposerAttachment['kind']): React.ReactNode {
  switch (kind) {
    case 'camera':
      return <Camera size={15} strokeWidth={1.85} />;
    case 'photo':
      return <ImageIcon size={15} strokeWidth={1.85} />;
    case 'project':
      return <FolderClosed size={15} strokeWidth={1.85} />;
    case 'video_note':
      return <Video size={15} strokeWidth={1.85} />;
    case 'file':
    default:
      return <FileText size={15} strokeWidth={1.85} />;
  }
}

const WaveformBarsGlyph: React.FC = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
  >
    <rect x="1.6" y="6.2" width="1.75" height="3.6" rx="0.875" fill="currentColor" />
    <rect x="4.5" y="3.8" width="1.75" height="8.4" rx="0.875" fill="currentColor" />
    <rect x="7.4" y="2.1" width="1.75" height="11.8" rx="0.875" fill="currentColor" />
    <rect x="10.3" y="4.2" width="1.75" height="7.6" rx="0.875" fill="currentColor" />
    <rect x="13.2" y="5.9" width="1.75" height="4.2" rx="0.875" fill="currentColor" />
  </svg>
);

const ClaudeComposerInner: React.FC<ClaudeComposerProps> = ({
  value,
  onChange,
  onSubmit,
  onStop,
  isLoading = false,
  disabled = false,
  mode = 'geral',
  onModeChange,
  modelLabel,
  modelOptions = DEFAULT_MODEL_MODE_OPTIONS,
  placeholder = 'Pergunte ao Orion',
  attachments = [],
  onRemoveAttachment,
  isPlusMenuOpen = false,
  onTogglePlusMenu,
  plusButtonRef,
  onVoiceModeClick,
  isDictating: externalIsDictating,
  onToggleDictation: externalOnToggleDictation,
  autoFocus = false,
  forceExpanded = false,
  onFocusChange,
  className = '',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  const [isFocused, setIsFocused] = useState(Boolean(autoFocus));
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const [internalDictating, setInternalDictating] = useState(false);

  const activeDictating =
    typeof externalIsDictating === 'boolean' ? externalIsDictating : internalDictating;

  const hasText = value.trim().length > 0;
  const hasAttachments = attachments.length > 0;
  const canSend = (hasText || hasAttachments) && !disabled && !isLoading;

  const isExpanded = Boolean(
    forceExpanded ||
      isFocused ||
      hasText ||
      hasAttachments ||
      isPlusMenuOpen ||
      isModelMenuOpen ||
      activeDictating,
  );

  const activeOption =
    modelOptions.find((opt) => opt.mode === mode) ?? modelOptions[0] ?? DEFAULT_MODEL_MODE_OPTIONS[0];

  const resolvedSelectorLabel =
    modelLabel && mode === 'geral' ? modelLabel : activeOption.shortLabel;

  // Auto-resize textarea height in expanded state (max 160px)
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || !isExpanded) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 26), 160);
    el.style.height = `${nextHeight}px`;
  }, [value, isExpanded]);

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [autoFocus]);

  // Clean up Web Speech API session on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore browser stop errors on unmount
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  // Dismiss model selector on Escape or outside click
  useEffect(() => {
    if (!isModelMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsModelMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModelMenuOpen]);

  const focusComposerTextarea = useCallback(() => {
    setIsFocused(true);
    onFocusChange?.(true);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, [onFocusChange]);

  const handleToggleDictation = useCallback(() => {
    if (externalOnToggleDictation) {
      externalOnToggleDictation();
      return;
    }

    if (internalDictating && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop race
      }
      recognitionRef.current = null;
      setInternalDictating(false);
      return;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      focusComposerTextarea();
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = 'pt-BR';
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
        let transcriptChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          if (res && res[0]?.transcript) {
            transcriptChunk += res[0].transcript;
          }
        }
        const cleaned = transcriptChunk.trim();
        if (cleaned) {
          const current = latestValueRef.current;
          const separator = current.length > 0 && !/\s$/.test(current) ? ' ' : '';
          onChange(`${current}${separator}${cleaned}`);
        }
      };

      recognition.onerror = () => {
        setInternalDictating(false);
        recognitionRef.current = null;
      };

      recognition.onend = () => {
        setInternalDictating(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      setInternalDictating(true);
      setIsFocused(true);
      onFocusChange?.(true);
      recognition.start();
    } catch {
      setInternalDictating(false);
      recognitionRef.current = null;
      focusComposerTextarea();
    }
  }, [externalOnToggleDictation, focusComposerTextarea, internalDictating, onChange, onFocusChange]);

  const handleSubmitAction = useCallback(() => {
    if (!canSend) return;
    setIsModelMenuOpen(false);
    onSubmit();
  }, [canSend, onSubmit]);

  const handleContainerBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && containerRef.current?.contains(nextTarget)) {
        return;
      }
      setIsFocused(false);
      onFocusChange?.(false);
    },
    [onFocusChange],
  );

  return (
    <div
      ref={containerRef}
      onBlur={handleContainerBlur}
      className={`relative w-full ${className}`}
    >
      {/* Inline Compact Model / Mode Selector Popover */}
      <AnimatePresence>
        {isModelMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              aria-hidden="true"
              onClick={() => setIsModelMenuOpen(false)}
            />
            <motion.div
              role="listbox"
              aria-label="Selecionar modelo ou modo"
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.95, y: 8 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 6 }
              }
              transition={
                prefersReducedMotion
                  ? { duration: 0.08 }
                  : { duration: 0.28, ease: CMD_PALETTE_EASE }
              }
              style={{
                transformOrigin: 'bottom left',
                willChange: 'transform, opacity',
                backgroundColor: 'var(--claude-popover-bg, #262624)',
                borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.12)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.16)), var(--glass-shadow, 0 18px 42px -8px rgba(0, 0, 0, 0.62))',
              }}
              className="meta-glass-surface absolute bottom-full left-9 mb-2.5 z-50 w-[268px] rounded-[18px] border p-1.5"
            >
              {modelOptions.map((opt) => {
                const selected = opt.mode === mode;
                const displayTitle =
                  modelLabel && opt.mode === 'geral' ? modelLabel : opt.label;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onModeChange?.(opt.mode);
                      setIsModelMenuOpen(false);
                      requestAnimationFrame(() => {
                        textareaRef.current?.focus();
                      });
                    }}
                    className="w-full px-3 py-2.5 rounded-[13px] flex items-start gap-2.5 text-left transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06] active:bg-black/[0.08] dark:active:bg-white/[0.09]"
                    style={{ color: 'var(--text-primary, #F2F0EA)' }}
                  >
                    <span
                      className="mt-0.5 shrink-0"
                      style={{
                        color: selected
                          ? 'var(--claude-coral, #D97757)'
                          : 'var(--text-secondary, #A6A39B)',
                      }}
                    >
                      {getModeIcon(opt.mode)}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[14px] font-medium leading-snug truncate">
                        {displayTitle}
                      </span>
                      <span
                        className="block text-[12px] leading-snug mt-0.5"
                        style={{ color: 'var(--text-muted, #8E8A82)' }}
                      >
                        {opt.description}
                      </span>
                    </span>
                    {selected && (
                      <Check
                        size={16}
                        strokeWidth={2.3}
                        className="mt-0.5 shrink-0"
                        style={{ color: 'var(--claude-blue-focus, #3B82F6)' }}
                      />
                    )}
                  </button>
                );
              })}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Glass Search & Composer Capsule (480ms) + Subtle Specular Border Sheen (3200ms) when thinking */}
      <div
        style={{
          backgroundColor: isExpanded
            ? 'var(--glass-surface-strong, var(--claude-composer-focused, var(--claude-composer-bg, #252523)))'
            : 'var(--glass-surface, var(--claude-composer-bg, #222220))',
          borderColor: isLoading
            ? 'var(--glass-accent, var(--claude-coral, #D97757))'
            : isFocused
              ? 'var(--glass-rim-top, var(--claude-border, rgba(255, 255, 255, 0.16)))'
              : 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.09)))',
          boxShadow: isLoading
            ? 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.22)), 0 8px 24px -6px var(--glass-accent-soft, rgba(217, 119, 87, 0.26))'
            : isFocused
              ? 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.2)), var(--glass-shadow, 0 10px 26px -10px rgba(0, 0, 0, 0.38))'
              : 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.14)), inset 0 -1px 0 var(--glass-rim-side, rgba(255, 255, 255, 0.06)), var(--glass-shadow, 0 8px 22px -12px rgba(0, 0, 0, 0.34))',
        }}
        className={`relative w-full border meta-glass-surface transition-[background-color,border-color] duration-300 ${
          isLoading ? 'orion-thinking-sheen' : ''
        } ${
          isExpanded
            ? 'rounded-[22px] px-3.5 pt-3 pb-2.5'
            : 'rounded-full min-h-[50px] px-2 py-1.5 flex items-center gap-1.5'
        }`}
      >
        {!isExpanded ? (
          /* COLLAPSED 1-ROW PILL (00:00, 00:06, 00:18) */
          <>
            <button
              ref={plusButtonRef}
              type="button"
              disabled={disabled}
              onClick={() => onTogglePlusMenu?.()}
              aria-label="Adicionar anexo ou ferramenta"
              aria-expanded={isPlusMenuOpen}
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-[opacity,transform] duration-150 hover:opacity-80 active:scale-[0.97] disabled:opacity-40"
              style={{ color: 'var(--text-secondary, #A6A39B)' }}
            >
              <Plus size={20} strokeWidth={1.9} />
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={focusComposerTextarea}
              className="flex-1 min-w-0 py-1.5 px-1 text-left text-[15.5px] font-normal truncate cursor-text select-none"
              style={{ color: 'var(--text-muted, #8E8A82)' }}
            >
              {placeholder}
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={handleToggleDictation}
              aria-label="Ditar mensagem por voz"
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-[opacity,transform] duration-150 hover:opacity-80 active:scale-[0.97] disabled:opacity-40"
              style={{ color: 'var(--text-secondary, #A6A39B)' }}
            >
              <Mic size={19} strokeWidth={1.85} />
            </button>

            {isLoading ? (
              <button
                type="button"
                onClick={() => onStop?.()}
                aria-label="Parar geração"
                className="w-[34px] h-[34px] rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--text-primary, #F2F0EA)',
                  color: 'var(--claude-cta-fg, #141413)',
                }}
              >
                <span className="w-3 h-3 rounded-[2.5px] bg-current block" />
              </button>
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  if (onVoiceModeClick) {
                    onVoiceModeClick();
                  } else {
                    handleToggleDictation();
                  }
                }}
                aria-label="Modo de voz"
                className="w-[34px] h-[34px] rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--text-primary, #F2F0EA)',
                  color: 'var(--claude-cta-fg, #141413)',
                }}
              >
                <WaveformBarsGlyph />
              </button>
            )}
          </>
        ) : (
          /* EXPANDED 2-ROW CARD (Glass Search & Composer Capsule 480ms) */
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0.72, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { duration: 0.48, ease: CAPSULE_EASE }
            }
            style={{ willChange: 'transform, opacity' }}
            className="flex flex-col"
          >
            {/* Optional Removable Attachment Chips Row */}
            {hasAttachments && (
              <div
                className="flex flex-wrap items-center gap-2 pb-2.5"
                aria-label="Anexos selecionados"
              >
                {attachments.map((att) => {
                  const sizeLabel = formatAttachmentBytes(att.sizeBytes);
                  return (
                    <div
                      key={att.id}
                      className="flex items-center gap-2 max-w-[220px] pl-2 pr-1.5 py-1.5 rounded-[12px] border"
                      style={{
                        backgroundColor:
                          'color-mix(in srgb, var(--text-primary, #F2F0EA) 6%, transparent)',
                        borderColor: 'var(--claude-border, rgba(255, 255, 255, 0.09))',
                        color: 'var(--text-primary, #F2F0EA)',
                      }}
                    >
                      {att.previewUrl ? (
                        <img
                          src={att.previewUrl}
                          alt={att.name}
                          className="w-7 h-7 rounded-[7px] object-cover shrink-0"
                        />
                      ) : (
                        <span
                          className="w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor:
                              'color-mix(in srgb, var(--text-primary, #F2F0EA) 8%, transparent)',
                            color: 'var(--text-secondary, #A6A39B)',
                          }}
                        >
                          {getAttachmentIcon(att.kind)}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium leading-tight truncate">
                          {att.name}
                        </p>
                        {sizeLabel && (
                          <p
                            className="text-[11px] leading-tight mt-0.5 tabular-nums"
                            style={{ color: 'var(--text-muted, #8E8A82)' }}
                          >
                            {sizeLabel}
                          </p>
                        )}
                      </div>
                      {onRemoveAttachment && (
                        <button
                          type="button"
                          onClick={() => onRemoveAttachment(att.id)}
                          aria-label={`Remover anexo ${att.name}`}
                          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-opacity hover:opacity-80"
                          style={{ color: 'var(--text-secondary, #A6A39B)' }}
                        >
                          <X size={14} strokeWidth={2.1} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Row 1: Auto-growing Textarea with warm coral caret (#D97757) */}
            <textarea
              ref={textareaRef}
              value={value}
              disabled={disabled}
              rows={1}
              placeholder={placeholder}
              onFocus={() => {
                setIsFocused(true);
                onFocusChange?.(true);
              }}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.currentTarget.blur();
                  return;
                }
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  typeof window !== 'undefined' &&
                  !window.matchMedia('(pointer: coarse)').matches
                ) {
                  e.preventDefault();
                  handleSubmitAction();
                }
              }}
              style={{
                color: 'var(--text-primary, #F2F0EA)',
                caretColor: 'var(--claude-coral, #D97757)',
              }}
              className="w-full max-h-[160px] min-h-[26px] resize-none bg-transparent outline-none border-0 p-0 text-[15.5px] leading-[1.45] placeholder:text-[var(--text-muted,#88857E)] overflow-y-auto"
            />

            {/* Row 2 Toolbar: [+] [Orion 2.5 Médio]  ...  [🎙️] [(|||) / ↑ / ■] */}
            <div className="flex items-center justify-between gap-2 pt-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  ref={plusButtonRef}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setIsModelMenuOpen(false);
                    onTogglePlusMenu?.();
                  }}
                  aria-label="Abrir menu de anexos e ferramentas"
                  aria-expanded={isPlusMenuOpen}
                  style={{
                    backgroundColor:
                      'color-mix(in srgb, var(--text-primary, #F2F0EA) 7%, var(--claude-composer-focused, #252523))',
                    color: 'var(--text-primary, #F2F0EA)',
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform duration-150 active:scale-[0.97] disabled:opacity-40"
                >
                  <span
                    className={`flex items-center justify-center transition-transform duration-150 ${
                      isPlusMenuOpen ? 'rotate-45' : 'rotate-0'
                    }`}
                  >
                    <Plus size={18} strokeWidth={2} />
                  </span>
                </button>

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setIsModelMenuOpen((prev) => !prev)}
                  aria-haspopup="listbox"
                  aria-expanded={isModelMenuOpen}
                  style={{ color: 'var(--text-secondary, #9E9B93)' }}
                  className="px-1.5 py-1 rounded-[10px] text-[13.5px] font-normal leading-none truncate transition-opacity hover:opacity-85 active:opacity-70"
                >
                  {resolvedSelectorLabel}
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Dictation Microphone Button with Live Pulse */}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleToggleDictation}
                  aria-label={activeDictating ? 'Parar ditado' : 'Ditar por voz'}
                  aria-pressed={activeDictating}
                  style={{
                    color: activeDictating
                      ? 'var(--claude-coral, #D97757)'
                      : 'var(--text-secondary, #A6A39B)',
                  }}
                  className="relative w-8 h-8 rounded-full flex items-center justify-center transition-opacity hover:opacity-85 active:scale-95 disabled:opacity-40"
                >
                  {activeDictating && !prefersReducedMotion && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full animate-ping opacity-45"
                      style={{
                        backgroundColor:
                          'color-mix(in srgb, var(--claude-coral, #D97757) 32%, transparent)',
                      }}
                    />
                  )}
                  <Mic size={19} strokeWidth={1.85} className="relative z-10" />
                </button>

                {/* Primary 34px Circular Action Button (Stop ■ | Send ↑ | Voice Waveform |||) */}
                <AnimatePresence mode="wait" initial={false}>
                  {isLoading ? (
                    <motion.button
                      key="stop"
                      type="button"
                      onClick={() => onStop?.()}
                      aria-label="Parar resposta"
                      initial={prefersReducedMotion ? false : { scale: 0.85, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.85, opacity: 0 }}
                      transition={{ duration: 0.14 }}
                      style={{
                        backgroundColor: 'var(--text-primary, #F2F0EA)',
                        color: 'var(--claude-cta-fg, #141413)',
                      }}
                      className="w-[34px] h-[34px] rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95"
                    >
                      <span className="w-3 h-3 rounded-[2.5px] bg-current block" />
                    </motion.button>
                  ) : hasText || hasAttachments ? (
                    <motion.button
                      key="send"
                      type="button"
                      disabled={!canSend}
                      onClick={handleSubmitAction}
                      aria-label="Enviar mensagem"
                      initial={prefersReducedMotion ? false : { scale: 0.82, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.82, opacity: 0 }}
                      transition={{ duration: 0.14 }}
                      style={{
                        backgroundColor: 'var(--claude-coral, #D97757)',
                        color: 'var(--glass-accent-fg, var(--accent-fg, #FFFFFF))',
                      }}
                      className="w-[34px] h-[34px] rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 disabled:opacity-45"
                    >
                      <ArrowUp size={18} strokeWidth={2.5} />
                    </motion.button>
                  ) : (
                    <motion.button
                      key="voice"
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        if (onVoiceModeClick) {
                          onVoiceModeClick();
                        } else {
                          handleToggleDictation();
                        }
                      }}
                      aria-label="Modo de voz"
                      initial={prefersReducedMotion ? false : { scale: 0.85, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.85, opacity: 0 }}
                      transition={{ duration: 0.2, ease: CAPSULE_EASE }}
                      style={{
                        willChange: 'transform, opacity',
                        backgroundColor: 'var(--text-primary, #F2F0EA)',
                        color: 'var(--claude-cta-fg, #141413)',
                      }}
                      className="w-[34px] h-[34px] rounded-full flex items-center justify-center shrink-0 transition-transform duration-150 active:scale-[0.97] disabled:opacity-40"
                    >
                      <WaveformBarsGlyph />
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
};

export const ClaudeComposer = React.memo(ClaudeComposerInner);
ClaudeComposer.displayName = 'ClaudeComposer';
