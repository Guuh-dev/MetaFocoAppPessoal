import React, { useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  Download,
  Moon,
  RotateCcw,
  Share,
  Smartphone,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type { AppState, FreeWindow, ThemeId } from '../types/meta';
import { DAY_NAMES_FULL, calculateLevelProgress } from '../utils/metaEngine';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { AnimatePresence, motion } from 'motion/react';
import { BottomSheetModal, META_EASE, SPRING_SNAPPY } from './MotionPrimitives';

interface ProfileSettingsModalProps {
  open: boolean;
  initialSection?: 'general' | 'windows';
  state: AppState;
  googleConnected: boolean;
  googleUserEmail?: string | null;
  onClose: () => void;
  onOpenCalendarSync: () => void;
  onUpdateProfile: (patch: Partial<AppState['profile']>) => void;
  onUpdateFreeWindows: (windows: FreeWindow[]) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => void;
  onResetApp: (keepStructure: boolean) => void;
}

const THEMES: { id: ThemeId; name: string; subtitle: string; swatchBg: string; swatchAccent: string }[] = [
  { id: 'claude', name: 'Escuro · Claude', subtitle: 'Carvão quente e terracota', swatchBg: '#141413', swatchAccent: '#D97757' },
  { id: 'sage', name: 'Sálvia & Creme', subtitle: 'Claro editorial padrão', swatchBg: '#FAF8F5', swatchAccent: '#1B6B52' },
  { id: 'obsidian', name: 'Obsidiana & Esmeralda', subtitle: 'Escuro com destaque verde', swatchBg: '#111312', swatchAccent: '#5EEAD4' },
  { id: 'terracotta', name: 'Terracota & Areia', subtitle: 'Claro quente', swatchBg: '#FAF4EC', swatchAccent: '#B84A2C' },
];

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  open,
  initialSection = 'general',
  state,
  googleConnected,
  googleUserEmail,
  onClose,
  onOpenCalendarSync,
  onUpdateProfile,
  onUpdateFreeWindows,
  onExportBackup,
  onImportBackup,
  onResetApp,
}) => {
  const [activeTab, setActiveTab] = useState<'general' | 'windows'>(initialSection);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [notifStatus, setNotifStatus] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  React.useEffect(() => {
    if (open) {
      setActiveTab(initialSection);
      setConfirmReset(false);
      setNotifStatus('');
    }
  }, [open, initialSection]);

  const levelInfo = calculateLevelProgress(state.totalXp);

  const toggleWindow = (dayOfWeek: number) => {
    const updated = state.freeWindows.map((w) =>
      w.dayOfWeek === dayOfWeek ? { ...w, enabled: !w.enabled } : w,
    );
    onUpdateFreeWindows(updated);
  };

  const changeWindowTime = (dayOfWeek: number, field: 'start' | 'end', value: string) => {
    const updated = state.freeWindows.map((w) =>
      w.dayOfWeek === dayOfWeek ? { ...w, [field]: value } : w,
    );
    onUpdateFreeWindows(updated);
  };

  const handleToggleNotifications = async () => {
    if (state.profile.notificationsEnabled) {
      onUpdateProfile({ notificationsEnabled: false });
      setNotifStatus('Lembretes desativados.');
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          onUpdateProfile({ notificationsEnabled: true });
          setNotifStatus('Notificações do navegador e alertas no app ativados.');
          return;
        }
      } catch {
        // Fallback to in-app reminders
      }
    }
    onUpdateProfile({ notificationsEnabled: true });
    setNotifStatus('Lembretes ativos dentro do app nos horários agendados.');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportBackup(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Order Mon..Sun for cleaner UX
  const orderedWindows = [1, 2, 3, 4, 5, 6, 0]
    .map((dow) => state.freeWindows.find((w) => w.dayOfWeek === dow))
    .filter((w): w is FreeWindow => Boolean(w));

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Perfil e Configurações"
      onBackdropClick={onClose}
      sheetClassName="w-full max-w-[430px] max-h-[92dvh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5"
    >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-1 sm:hidden"
          style={{ backgroundColor: 'var(--border-strong)' }}
          aria-hidden="true"
        />

        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-serif-editorial text-[22px] font-semibold">
              Perfil & Ajustes
            </h2>
            <p className="text-[12.5px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              Nível {levelInfo.level} · Rank {levelInfo.rank} · {state.totalXp.toLocaleString('pt-BR')} XP
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Sub-tabs */}
        <div
          className="grid grid-cols-2 rounded-full p-1 border"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-strong)',
          }}
        >
          {([
            { id: 'general', label: 'Perfil & Temas' },
            { id: 'windows', label: 'Janelas Livres' },
          ] as const).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className="relative min-h-[38px] rounded-full text-[13px] font-semibold transition-colors duration-200"
                style={{
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                {active && (
                  <motion.span
                    layoutId="profile-subtab-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-full"
                    style={{ backgroundColor: 'var(--bg-hero)' }}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait" initial={false}>
        {activeTab === 'general' ? (
          <motion.div
            key="profile-general"
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 8 }}
            transition={{ duration: 0.32, ease: META_EASE }}
            className="space-y-5"
          >
            {/* Name */}
            <label className="block space-y-1.5">
              <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Seu nome
              </span>
              <input
                type="text"
                value={state.profile.name}
                onChange={(e) => onUpdateProfile({ name: e.target.value })}
                placeholder="Como prefere ser chamado?"
                className="w-full min-h-[46px] rounded-[16px] px-4 text-[14.5px] border outline-none"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>

            {/* Quick Dark Mode Toggle (Claude Style) */}
            <div
              className="rounded-[18px] p-4 border flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {state.profile.theme === 'claude' || state.profile.theme === 'obsidian' ? (
                  <Moon size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                ) : (
                  <Sun size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold">Modo escuro</p>
                  <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    Estilo Claude em carvão quente
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Alternar modo escuro estilo Claude"
                aria-checked={state.profile.theme === 'claude' || state.profile.theme === 'obsidian'}
                onClick={() => {
                  const currentlyDark =
                    state.profile.theme === 'claude' || state.profile.theme === 'obsidian';
                  onUpdateProfile({ theme: currentlyDark ? 'sage' : 'claude' });
                }}
                className="w-12 h-7 rounded-full p-1 transition-colors flex items-center shrink-0"
                style={{
                  backgroundColor:
                    state.profile.theme === 'claude' || state.profile.theme === 'obsidian'
                      ? 'var(--accent)'
                      : 'var(--border-strong)',
                  justifyContent:
                    state.profile.theme === 'claude' || state.profile.theme === 'obsidian'
                      ? 'flex-end'
                      : 'flex-start',
                }}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
              </button>
            </div>

            {/* Theme Selector */}
            <div className="space-y-2">
              <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Tema visual
              </span>
              <div className="space-y-2">
                {THEMES.map((t) => {
                  const active = state.profile.theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onUpdateProfile({ theme: t.id })}
                      aria-pressed={active}
                      className="w-full min-h-[54px] rounded-[16px] px-4 py-2 border flex items-center justify-between transition-colors text-left"
                      style={{
                        backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card)',
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className="w-7 h-7 rounded-full border flex items-center justify-center shrink-0"
                          style={{ backgroundColor: t.swatchBg, borderColor: 'rgba(128,128,128,0.28)' }}
                          aria-hidden="true"
                        >
                          <span
                            className="w-3 h-3 rounded-full"
                            style={{ backgroundColor: t.swatchAccent }}
                          />
                        </span>
                        <div>
                          <p className="text-[14px] font-semibold leading-tight">{t.name}</p>
                          <p className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                            {t.subtitle}
                          </p>
                        </div>
                      </div>
                      {active && <Check size={17} style={{ color: 'var(--accent)' }} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Reminders */}
            <div
              className="rounded-[18px] p-4 border space-y-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Bell size={18} style={{ color: 'var(--accent)' }} />
                  <div>
                    <p className="text-[14px] font-semibold">Lembretes diários</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      Avisa no horário das missões agendadas
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={state.profile.notificationsEnabled}
                  onClick={handleToggleNotifications}
                  className="w-12 h-7 rounded-full p-1 transition-colors flex items-center"
                  style={{
                    backgroundColor: state.profile.notificationsEnabled
                      ? 'var(--accent)'
                      : 'var(--border-strong)',
                    justifyContent: state.profile.notificationsEnabled ? 'flex-end' : 'flex-start',
                  }}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
                </button>
              </div>
              {notifStatus && (
                <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  {notifStatus}
                </p>
              )}
            </div>

            {/* Calendar Integration Card */}
            <div
              className="rounded-[18px] p-4 border space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Calendar size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold">Google Calendar & Celular</p>
                    <p className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                      {googleConnected
                        ? `Conectado: ${googleUserEmail || 'Conta Google'}`
                        : 'Vincule missões e planos da IA à sua agenda'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCalendarSync();
                  }}
                  className="min-h-[36px] px-3.5 rounded-full text-[12.5px] font-semibold shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-hero)',
                    color: 'var(--accent)',
                  }}
                >
                  {googleConnected ? 'Gerenciar' : 'Conectar'}
                </button>
              </div>
            </div>

            {/* PWA Install Section */}
            {!isInstalled && (
              <div
                className="rounded-[18px] p-4 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-2.5">
                  <Smartphone size={18} style={{ color: 'var(--accent)' }} />
                  <div>
                    <p className="text-[14px] font-semibold">Instalar no celular (App PWA)</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      Abre em tela cheia na tela inicial, mesmo offline.
                    </p>
                  </div>
                </div>
                {isInstallable ? (
                  <button
                    type="button"
                    onClick={() => {
                      void install();
                    }}
                    className="w-full min-h-[42px] rounded-full text-[13.5px] font-semibold"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    Instalar META agora
                  </button>
                ) : isIOS ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowIOSGuide((v) => !v)}
                      className="w-full min-h-[40px] rounded-full text-[13px] font-semibold flex items-center justify-center gap-1.5"
                      style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
                    >
                      <Share size={14} />
                      Como instalar no iPhone / iPad
                    </button>
                    {showIOSGuide && (
                      <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        1. Toque no botão <strong>Compartilhar</strong> na barra do Safari.
                        <br />
                        2. Role para baixo e toque em <strong>Adicionar à Tela de Início</strong>.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    No menu do navegador do celular, toque em &ldquo;Adicionar à tela inicial&rdquo; para usar como app nativo.
                  </p>
                )}
              </div>
            )}

            {/* Backup JSON */}
            <div className="space-y-2">
              <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Segurança dos dados (Backup)
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onExportBackup}
                  className="min-h-[44px] rounded-[16px] px-3 border text-[13px] font-semibold flex items-center justify-center gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <Download size={15} />
                  Exportar JSON
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] rounded-[16px] px-3 border text-[13px] font-semibold flex items-center justify-center gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <Upload size={15} />
                  Importar JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
            </div>

            {/* Start from zero */}
            <div className="pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="w-full min-h-[44px] rounded-full text-[13.5px] font-semibold flex items-center justify-center gap-2"
                  style={{
                    backgroundColor: 'var(--pastel-rose-bg)',
                    color: 'var(--pastel-rose-fg)',
                  }}
                >
                  <RotateCcw size={15} />
                  Começar do zero
                </button>
              ) : (
                <div
                  className="rounded-[18px] p-4 space-y-3"
                  style={{ backgroundColor: 'var(--pastel-rose-bg)' }}
                >
                  <p className="text-[13px] font-semibold" style={{ color: 'var(--pastel-rose-fg)' }}>
                    Escolha como deseja reiniciar seus dados:
                  </p>
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        onResetApp(true);
                        setConfirmReset(false);
                        onClose();
                      }}
                      className="w-full min-h-[40px] rounded-full text-[13px] font-semibold"
                      style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                    >
                      Limpar exemplos (manter atributos e janelas)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetApp(false);
                        setConfirmReset(false);
                        onClose();
                      }}
                      className="w-full min-h-[40px] rounded-full text-[13px] font-semibold"
                      style={{ backgroundColor: 'var(--pastel-rose-fg)', color: '#FFFFFF' }}
                    >
                      Zerar absolutamente tudo
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="w-full min-h-[36px] text-[12.5px] font-medium"
                      style={{ color: 'var(--pastel-rose-fg)' }}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="profile-windows"
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -8 }}
            transition={{ duration: 0.32, ease: META_EASE }}
            className="space-y-3"
          >
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Defina os blocos reais em que você consegue focar na semana. O Planejador IA usa essas janelas automaticamente.
            </p>

            <div className="space-y-2">
              {orderedWindows.map((win) => (
                <div
                  key={win.dayOfWeek}
                  className="rounded-[16px] p-3 border flex items-center justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    opacity: win.enabled ? 1 : 0.6,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => toggleWindow(win.dayOfWeek)}
                    aria-pressed={win.enabled}
                    className="flex items-center gap-2.5 min-h-[36px] text-left"
                  >
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center border shrink-0"
                      style={{
                        backgroundColor: win.enabled ? 'var(--accent)' : 'transparent',
                        borderColor: win.enabled ? 'var(--accent)' : 'var(--border-strong)',
                        color: 'var(--accent-fg)',
                      }}
                    >
                      {win.enabled && <Check size={12} strokeWidth={3} />}
                    </span>
                    <span className="text-[13.5px] font-semibold w-[74px]">
                      {DAY_NAMES_FULL[win.dayOfWeek]}
                    </span>
                  </button>

                  {win.enabled ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="time"
                        value={win.start}
                        aria-label={`Início em ${DAY_NAMES_FULL[win.dayOfWeek]}`}
                        onChange={(e) => changeWindowTime(win.dayOfWeek, 'start', e.target.value)}
                        className="rounded-[10px] px-2 py-1 text-[12.5px] tabular-nums border outline-none"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      />
                      <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                        às
                      </span>
                      <input
                        type="time"
                        value={win.end}
                        aria-label={`Fim em ${DAY_NAMES_FULL[win.dayOfWeek]}`}
                        onChange={(e) => changeWindowTime(win.dayOfWeek, 'end', e.target.value)}
                        className="rounded-[10px] px-2 py-1 text-[12.5px] tabular-nums border outline-none"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </div>
                  ) : (
                    <span className="text-[12px] pr-2" style={{ color: 'var(--text-muted)' }}>
                      Dia livre / pausa
                    </span>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
        </AnimatePresence>
    </BottomSheetModal>
  );
};
