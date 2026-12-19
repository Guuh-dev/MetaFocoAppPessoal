import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Archive,
  Camera,
  FileText,
  Globe,
  Image as ImageIcon,
  Link2,
  MoreHorizontal,
  Video,
  X,
} from 'lucide-react';

export interface ClaudeAttachmentPayload {
  id: string;
  kind: 'camera' | 'photo' | 'file' | 'project' | 'video_note';
  name: string;
  sizeBytes?: number;
  mimeType?: string;
  previewUrl?: string;
  textContent?: string;
  projectId?: string;
}

export interface ClaudePlusPopoverProps {
  open: boolean;
  onClose: () => void;
  onAddAttachments: (items: ClaudeAttachmentPayload[]) => void;
  onSelectProject?: () => void;
  onOpenConnectors?: () => void;
  onOpenMore: () => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
  className?: string;
}

export interface ClaudeMoreBottomSheetProps {
  open: boolean;
  onClose: () => void;
  webSearchEnabled: boolean;
  onToggleWebSearch: (enabled: boolean) => void;
  memoryEnabled: boolean;
  onToggleMemory: (enabled: boolean) => void;
  onRecordVideoOrRoutineNote?: () => void;
  onAddAttachments?: (items: ClaudeAttachmentPayload[]) => void;
  videoActionLabel?: string;
}

const IOS_SHEET_DRAWER_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const CMD_PALETTE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];
const CLEAR_GLASS_TOGGLE_SPRING = {
  type: 'spring' as const,
  stiffness: 310,
  damping: 27,
  mass: 1,
};

const TEXT_FILE_EXTENSIONS = /\.(txt|md|markdown|csv|json|ts|tsx|js|jsx|html|css|yml|yaml|xml|sql|py|log)$/i;
const MAX_TEXT_PREVIEW_CHARS = 16000;
const MAX_IMAGE_DATA_URL_BYTES = 8 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string | undefined> {
  if (file.size > MAX_IMAGE_DATA_URL_BYTES) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : undefined);
    };
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(file);
  });
}

function readFileAsTextSnippet(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        resolve(undefined);
        return;
      }
      resolve(reader.result.slice(0, MAX_TEXT_PREVIEW_CHARS));
    };
    reader.onerror = () => resolve(undefined);
    reader.readAsText(file);
  });
}

async function convertFilesToPayloads(
  fileList: FileList | null,
  kind: ClaudeAttachmentPayload['kind'],
): Promise<ClaudeAttachmentPayload[]> {
  if (!fileList || fileList.length === 0) return [];
  const files = Array.from(fileList);
  const now = Date.now();

  const items = await Promise.all(
    files.map(async (file, idx): Promise<ClaudeAttachmentPayload> => {
      const isImage = file.type.startsWith('image/');
      const isText =
        file.type.startsWith('text/') ||
        file.type === 'application/json' ||
        TEXT_FILE_EXTENSIONS.test(file.name);

      const previewUrl = isImage ? await readFileAsDataUrl(file) : undefined;
      const textContent = !isImage && isText ? await readFileAsTextSnippet(file) : undefined;

      return {
        id: `att-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        name: file.name || (kind === 'camera' ? 'Captura.jpg' : 'Anexo'),
        sizeBytes: file.size,
        mimeType: file.type || undefined,
        previewUrl,
        textContent,
      };
    }),
  );

  return items;
}

interface AnchorPlacement {
  mode: 'fixed' | 'absolute';
  left?: number;
  top?: number;
  bottom?: number;
  origin: string;
}

const ClaudePlusPopoverInner: React.FC<ClaudePlusPopoverProps> = ({
  open,
  onClose,
  onAddAttachments,
  onSelectProject,
  onOpenConnectors,
  onOpenMore,
  anchorRef,
  className = '',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const photosInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);

  const [placement, setPlacement] = useState<AnchorPlacement>({
    mode: 'absolute',
    origin: 'bottom left',
  });

  const updateAnchorPlacement = useCallback(() => {
    const anchorEl = anchorRef?.current;
    if (!anchorEl || typeof window === 'undefined') {
      setPlacement({ mode: 'absolute', origin: 'bottom left' });
      return;
    }

    const rect = anchorEl.getBoundingClientRect();
    const popoverWidth = 210;
    const estimatedHeight = 276;
    const clampedLeft = Math.max(
      12,
      Math.min(rect.left, window.innerWidth - popoverWidth - 12),
    );

    const spaceAbove = rect.top - 12;
    const spaceBelow = window.innerHeight - rect.bottom - 12;

    if (spaceAbove >= estimatedHeight || spaceAbove >= spaceBelow) {
      setPlacement({
        mode: 'fixed',
        left: clampedLeft,
        bottom: Math.max(12, window.innerHeight - rect.top + 10),
        origin: 'bottom left',
      });
    } else {
      setPlacement({
        mode: 'fixed',
        left: clampedLeft,
        top: Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - estimatedHeight - 12)),
        origin: 'top left',
      });
    }
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    updateAnchorPlacement();
  }, [open, updateAnchorPlacement]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    const handleViewportChange = () => updateAnchorPlacement();

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [open, onClose, updateAnchorPlacement]);

  const handleFileChange = useCallback(
    async (
      e: React.ChangeEvent<HTMLInputElement>,
      kind: ClaudeAttachmentPayload['kind'],
    ) => {
      const items = await convertFilesToPayloads(e.target.files, kind);
      e.target.value = '';
      if (items.length > 0) {
        onAddAttachments(items);
      }
    },
    [onAddAttachments],
  );

  const menuRows: {
    id: string;
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
  }[] = [
    {
      id: 'camera',
      label: 'Câmera',
      icon: <Camera size={19} strokeWidth={1.8} />,
      onClick: () => {
        onClose();
        cameraInputRef.current?.click();
      },
    },
    {
      id: 'photos',
      label: 'Fotos',
      icon: <ImageIcon size={19} strokeWidth={1.8} />,
      onClick: () => {
        onClose();
        photosInputRef.current?.click();
      },
    },
    {
      id: 'files',
      label: 'Arquivos',
      icon: <FileText size={19} strokeWidth={1.8} />,
      onClick: () => {
        onClose();
        filesInputRef.current?.click();
      },
    },
    {
      id: 'project',
      label: 'Projeto',
      icon: <Archive size={19} strokeWidth={1.8} />,
      onClick: () => {
        onClose();
        onSelectProject?.();
      },
    },
    {
      id: 'connectors',
      label: 'Conectores',
      icon: <Link2 size={19} strokeWidth={1.8} />,
      onClick: () => {
        onClose();
        onOpenConnectors?.();
      },
    },
    {
      id: 'more',
      label: 'Mais',
      icon: <MoreHorizontal size={19} strokeWidth={1.9} />,
      onClick: () => {
        onClose();
        onOpenMore();
      },
    },
  ];

  const popoverPositionStyle: React.CSSProperties =
    placement.mode === 'fixed'
      ? {
          position: 'fixed',
          left: placement.left,
          top: placement.top,
          bottom: placement.bottom,
          transformOrigin: placement.origin,
        }
      : {
          transformOrigin: placement.origin,
        };

  return (
    <>
      {/* Hidden File Inputs stay mounted so file selection fires reliably after popover closes */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(e) => void handleFileChange(e, 'camera')}
      />
      <input
        ref={photosInputRef}
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(e) => void handleFileChange(e, 'photo')}
      />
      <input
        ref={filesInputRef}
        type="file"
        accept=".txt,.md,.csv,.json,.pdf,.doc,.docx,.ts,.tsx,.js,.py,image/*,*/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(e) => void handleFileChange(e, 'file')}
      />

      <AnimatePresence>
        {open && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.05 : 0.16 }}
              className="fixed inset-0 z-40"
              aria-hidden="true"
              onClick={onClose}
            />

            <motion.div
              role="menu"
              aria-label="Opções de anexo e ferramentas"
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.92, y: placement.top !== undefined ? -6 : 6 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.95, y: placement.top !== undefined ? -4 : 4 }
              }
              transition={
                prefersReducedMotion
                  ? { duration: 0.08 }
                  : { duration: 0.28, ease: CMD_PALETTE_EASE }
              }
              style={{
                ...popoverPositionStyle,
                willChange: 'transform, opacity',
                backgroundColor: 'var(--glass-surface-strong, var(--claude-popover-bg, #262624))',
                borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.12)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.16)), var(--glass-shadow, 0 20px 44px -10px rgba(0, 0, 0, 0.68))',
              }}
              className={`${
                placement.mode === 'fixed' ? '' : 'absolute bottom-full left-0 mb-2.5'
              } z-50 w-[210px] rounded-[18px] border py-1.5 overflow-hidden meta-glass-surface ${className}`}
            >
              {menuRows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  role="menuitem"
                  onClick={row.onClick}
                  style={{ color: 'var(--text-primary, #F2F0EA)' }}
                  className="w-full px-4 py-2.5 flex items-center gap-3.5 text-left text-[15px] font-normal transition-[background-color,transform] duration-150 hover:bg-white/[0.06] active:bg-white/[0.1] active:scale-[0.97]"
                >
                  <span
                    className="shrink-0 flex items-center justify-center"
                    style={{ color: 'var(--text-secondary, #B5B2AA)' }}
                  >
                    {row.icon}
                  </span>
                  <span className="truncate">{row.label}</span>
                </button>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
};

export const ClaudePlusPopover = React.memo(ClaudePlusPopoverInner);
ClaudePlusPopover.displayName = 'ClaudePlusPopover';

const MemoryOrbitalGlyph: React.FC = () => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 20 20"
    fill="none"
    aria-hidden="true"
  >
    <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth="1.6" />
    <ellipse cx="10" cy="10" rx="3.4" ry="7.25" stroke="currentColor" strokeWidth="1.5" />
    <path d="M3.1 10H16.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <circle cx="13.2" cy="7.1" r="1.15" fill="currentColor" />
  </svg>
);

interface ClaudeIosSwitchProps {
  checked: boolean;
  onChange: (nextChecked: boolean) => void;
  ariaLabel: string;
  reducedMotion: boolean;
}

const ClaudeIosSwitch: React.FC<ClaudeIosSwitchProps> = ({
  checked,
  onChange,
  ariaLabel,
  reducedMotion,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    style={{
      backgroundColor: checked
        ? 'var(--glass-accent, var(--claude-blue-focus, #3B82F6))'
        : 'var(--glass-surface, color-mix(in srgb, var(--text-primary, #F2F0EA) 16%, transparent))',
      borderColor: checked
        ? 'var(--glass-accent, var(--claude-blue-focus, #3B82F6))'
        : 'var(--glass-rim-side, rgba(255, 255, 255, 0.12))',
      boxShadow:
        'inset 0 1px 1px var(--glass-specular, rgba(255, 255, 255, 0.22)), inset 0 -1px 0 rgba(0, 0, 0, 0.14)',
    }}
    className="relative inline-flex h-[30px] w-[50px] shrink-0 items-center rounded-full border p-[2px] transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] active:scale-[0.97]"
  >
    <motion.span
      animate={{ x: checked ? 20 : 0 }}
      transition={reducedMotion ? { duration: 0 } : CLEAR_GLASS_TOGGLE_SPRING}
      style={{
        willChange: 'transform',
        boxShadow:
          'inset 0 1px 1px rgba(255, 255, 255, 0.8), 0 2px 6px rgba(0, 0, 0, 0.24)',
      }}
      className="pointer-events-none block h-[24px] w-[24px] rounded-full bg-white"
    />
  </button>
);

const ClaudeMoreBottomSheetInner: React.FC<ClaudeMoreBottomSheetProps> = ({
  open,
  onClose,
  webSearchEnabled,
  onToggleWebSearch,
  memoryEnabled,
  onToggleMemory,
  onRecordVideoOrRoutineNote,
  onAddAttachments,
  videoActionLabel = 'Gravar nota de vídeo / rotina',
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const handleVideoFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const items = await convertFilesToPayloads(e.target.files, 'video_note');
      e.target.value = '';
      if (items.length > 0 && onAddAttachments) {
        onAddAttachments(items);
      }
    },
    [onAddAttachments],
  );

  return (
    <>
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        capture="user"
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(e) => void handleVideoFileChange(e)}
      />

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Mais opções"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.2 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                onClose();
              }
            }}
            style={{ backgroundColor: 'rgba(0, 0, 0, 0.62)' }}
            className="fixed inset-0 z-50 flex items-end justify-center"
          >
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
              animate={prefersReducedMotion ? { opacity: 1 } : { y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { y: '100%' }}
              transition={
                prefersReducedMotion
                  ? { duration: 0.1 }
                  : { duration: 0.66, ease: IOS_SHEET_DRAWER_EASE }
              }
              style={{
                willChange: 'transform',
                backgroundColor: 'var(--glass-surface-strong, var(--claude-sheet-bg, #171716))',
                borderColor: 'var(--glass-rim-top, var(--claude-border, rgba(255, 255, 255, 0.12)))',
                boxShadow:
                  'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.16)), 0 -16px 40px -12px rgba(0, 0, 0, 0.55)',
                color: 'var(--text-primary, #F2F0EA)',
              }}
              className="w-full max-w-[520px] rounded-t-[24px] border-t px-4 pt-3.5 pb-[max(1.75rem,env(safe-area-inset-bottom))] meta-glass-surface"
            >
              {/* Header: [✕] left, "Mais" centered (00:05) */}
              <div className="relative flex items-center justify-center min-h-[38px] mb-3">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar Mais"
                  style={{ color: 'var(--text-primary, #F2F0EA)' }}
                  className="absolute left-0 w-9 h-9 rounded-full flex items-center justify-center transition-opacity hover:opacity-80 active:scale-95"
                >
                  <X size={20} strokeWidth={2} />
                </button>
                <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
                  Mais
                </h2>
              </div>

              <div className="space-y-3">
                {/* Card 1: Gravar nota de vídeo / rotina */}
                <div
                  style={{
                    backgroundColor: 'var(--glass-surface, var(--claude-settings-card, #222220))',
                    borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.08)))',
                    boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.12))',
                  }}
                  className="rounded-[16px] border overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      if (onRecordVideoOrRoutineNote) {
                        onRecordVideoOrRoutineNote();
                      } else {
                        videoInputRef.current?.click();
                      }
                    }}
                    className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left text-[15px] font-normal transition-[background-color,transform] duration-150 hover:bg-white/[0.04] active:bg-white/[0.08] active:scale-[0.99]"
                  >
                    <span
                      className="shrink-0"
                      style={{ color: 'var(--text-secondary, #B5B2AA)' }}
                    >
                      <Video size={20} strokeWidth={1.8} />
                    </span>
                    <span className="truncate">{videoActionLabel}</span>
                  </button>
                </div>

                {/* Card 2: Busca na web & Memória toggles */}
                <div
                  style={{
                    backgroundColor: 'var(--glass-surface, var(--claude-settings-card, #222220))',
                    borderColor: 'var(--glass-rim-side, var(--claude-border, rgba(255, 255, 255, 0.08)))',
                    boxShadow: 'inset 0 1px 0 var(--glass-specular, rgba(255, 255, 255, 0.12))',
                  }}
                  className="rounded-[16px] border overflow-hidden"
                >
                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span
                        className="shrink-0"
                        style={{ color: 'var(--text-secondary, #B5B2AA)' }}
                      >
                        <Globe size={20} strokeWidth={1.8} />
                      </span>
                      <span className="text-[15px] font-normal truncate">
                        Busca na web
                      </span>
                    </div>
                    <ClaudeIosSwitch
                      checked={webSearchEnabled}
                      onChange={onToggleWebSearch}
                      ariaLabel="Busca na web"
                      reducedMotion={prefersReducedMotion}
                    />
                  </div>

                  <div
                    style={{
                      borderColor: 'var(--claude-border, rgba(255, 255, 255, 0.07))',
                    }}
                    className="px-4 py-3.5 flex items-center justify-between gap-3 border-t"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span
                        className="shrink-0"
                        style={{ color: 'var(--text-secondary, #B5B2AA)' }}
                      >
                        <MemoryOrbitalGlyph />
                      </span>
                      <span className="text-[15px] font-normal truncate">
                        Memória
                      </span>
                    </div>
                    <ClaudeIosSwitch
                      checked={memoryEnabled}
                      onChange={onToggleMemory}
                      ariaLabel="Memória"
                      reducedMotion={prefersReducedMotion}
                    />
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export const ClaudeMoreBottomSheet = React.memo(ClaudeMoreBottomSheetInner);
ClaudeMoreBottomSheet.displayName = 'ClaudeMoreBottomSheet';
