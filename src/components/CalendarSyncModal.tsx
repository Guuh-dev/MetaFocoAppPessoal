import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarCheck,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  HelpCircle,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type {
  GoogleCalendarEvent,
  GoogleCalendarSyncDiagnostics,
  Mission,
} from '../types/meta';
import {
  getCalendarAccessToken,
  isNativeGoogleAuthPlatform,
  openExternalUrl,
  type GoogleCalendarUser,
} from '../services/googleCalendarService';
import {
  buildGoogleCalendarTemplateUrl,
  GOOGLE_CALENDAR_COLORS,
  isBrokenCalendarMetadataTitle,
  isValidGoogleColorId,
} from '../utils/calendarHelpers';
import { BottomSheetModal } from './MotionPrimitives';

interface CalendarSyncModalProps {
  open: boolean;
  googleUser: GoogleCalendarUser | null;
  googleEvents: GoogleCalendarEvent[];
  diagnostics?: GoogleCalendarSyncDiagnostics | null;
  loadingEvents: boolean;
  syncing: boolean;
  authError: string | null;
  pendingSyncMissions: Mission[] | null;
  weekPendingMissions: Mission[];
  onClose: () => void;
  onClearPendingSync: () => void;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onAddExtraAccount?: () => Promise<void>;
  onRemoveExtraAccount?: (email: string) => Promise<void>;
  onDeleteBrokenEvents?: () => Promise<void>;
  onRefreshEvents: () => Promise<void>;
  onRequestSyncMissions: (missions: Mission[]) => void;
  onConfirmSyncMissions: (missions: Mission[]) => Promise<void>;
  onExportMissionsICS: (missions: Mission[], filenameLabel?: string) => void;
  onConnectExternalToken?: (token: string) => Promise<void>;
}

/**
 * Official Google Sign-In button styled after Google's Material Sign-In guidelines.
 */
const GoogleSignInButton: React.FC<{ onClick: () => void; loading?: boolean }> = ({
  onClick,
  loading,
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={loading}
    className="w-full min-h-[48px] px-4 rounded-full border flex items-center justify-center gap-3 text-[14.5px] font-semibold transition-opacity disabled:opacity-60 shadow-sm"
    style={{
      backgroundColor: '#FFFFFF',
      borderColor: '#DADCE0',
      color: '#1F1F1F',
    }}
  >
    {loading ? (
      <Loader2 size={18} className="animate-spin text-[#1F1F1F]" />
    ) : (
      <svg
        version="1.1"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        width="20"
        height="20"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l7.98-6.19C6.51 42.62 14.62 48 24 48z"
        />
        <path fill="none" d="M0 0h48v48H0z" />
      </svg>
    )}
    <span>{loading ? 'Conectando...' : 'Entrar com Google'}</span>
  </button>
);

export const CalendarSyncModal: React.FC<CalendarSyncModalProps> = ({
  open,
  googleUser,
  googleEvents,
  diagnostics,
  loadingEvents,
  syncing,
  authError,
  pendingSyncMissions,
  weekPendingMissions,
  onClose,
  onClearPendingSync,
  onGoogleSignIn,
  onGoogleSignOut,
  onAddExtraAccount,
  onRemoveExtraAccount,
  onDeleteBrokenEvents,
  onRefreshEvents,
  onRequestSyncMissions,
  onConfirmSyncMissions,
  onExportMissionsICS,
  onConnectExternalToken,
}) => {
  const isNative = isNativeGoogleAuthPlatform();
  const [signingIn, setSigningIn] = useState(false);
  const [addingExtra, setAddingExtra] = useState(false);
  const [show403Help, setShow403Help] = useState(false);
  const [showColorLegend, setShowColorLegend] = useState(false);
  const [showTokenFallback, setShowTokenFallback] = useState(false);
  const [externalTokenInput, setExternalTokenInput] = useState('');
  const [connectingToken, setConnectingToken] = useState(false);

  useEffect(() => {
    if (!open) {
      setExternalTokenInput('');
      setShowTokenFallback(false);
      setShow403Help(false);
      setShowColorLegend(false);
    }
  }, [open]);

  const handleSignInClick = async () => {
    setSigningIn(true);
    try {
      await onGoogleSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  const handleConnectExternalTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onConnectExternalToken || !externalTokenInput.trim()) return;
    setConnectingToken(true);
    try {
      await onConnectExternalToken(externalTokenInput);
      setExternalTokenInput('');
      setShowTokenFallback(false);
    } catch {
      // Error surfaced via authError banner
    } finally {
      setConnectingToken(false);
    }
  };

  const hasActiveToken = Boolean(googleUser && getCalendarAccessToken());
  const isConfirmationMode = Boolean(pendingSyncMissions && pendingSyncMissions.length > 0);
  const newCount = (pendingSyncMissions || []).filter((m) => !m.googleEventId).length;
  const updateCount = (pendingSyncMissions || []).filter((m) => Boolean(m.googleEventId)).length;
  const singlePending =
    pendingSyncMissions && pendingSyncMissions.length === 1 ? pendingSyncMissions[0] : null;
  const brokenEventsCount = googleEvents.filter(
    (ev) => ev.canEdit !== false && isBrokenCalendarMetadataTitle(ev.summary),
  ).length;
  const editableEventsCount = googleEvents.filter((ev) => ev.canEdit !== false).length;

  const handleAddExtraClick = async () => {
    if (!onAddExtraAccount || addingExtra) return;
    setAddingExtra(true);
    try {
      await onAddExtraAccount();
    } finally {
      setAddingExtra(false);
    }
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Sincronizar Calendários"
      onBackdropClick={() => {
        onClearPendingSync();
        onClose();
      }}
      sheetClassName="w-full md:max-w-[430px] max-h-[92dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
    >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-1 sm:hidden"
          style={{ backgroundColor: 'var(--border-strong)' }}
          aria-hidden="true"
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              className="w-9 h-9 rounded-[12px] flex items-center justify-center"
              style={{ backgroundColor: 'var(--bg-hero)', color: 'var(--accent)' }}
              aria-hidden="true"
            >
              <Calendar size={18} strokeWidth={2} />
            </span>
            <div>
              <h2 className="font-serif-editorial text-[21px] font-semibold leading-tight">
                {isConfirmationMode ? 'Confirmar envio à agenda' : 'Vincular Calendários'}
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                Google Calendar e calendário nativo do celular
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              onClearPendingSync();
              onClose();
            }}
            aria-label="Fechar janela de calendários"
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        {authError && (
          <div
            role="alert"
            className="rounded-[16px] p-3.5 text-[12.5px] leading-relaxed"
            style={{
              backgroundColor: 'var(--pastel-rose-bg)',
              color: 'var(--pastel-rose-fg)',
            }}
          >
            {authError}
          </div>
        )}

        {/* EXPLICIT CONFIRMATION VIEW BEFORE MUTATING GOOGLE CALENDAR */}
        {isConfirmationMode && pendingSyncMissions ? (
          <div className="space-y-4">
            <div
              className="rounded-[18px] p-4 border space-y-2"
              style={{
                backgroundColor: 'var(--bg-hero)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <p className="text-[13.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {newCount > 0 && updateCount > 0
                  ? `Criar ${newCount} e atualizar ${updateCount} eventos no seu Google Calendar?`
                  : updateCount > 0
                    ? `Atualizar ${updateCount} ${updateCount === 1 ? 'evento' : 'eventos'} no seu Google Calendar?`
                    : `Adicionar ${newCount} ${newCount === 1 ? 'evento' : 'eventos'} ao seu Google Calendar?`}
              </p>
              <p className="text-[12px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Cada missão será criada na sua agenda principal com lembrete de 15 minutos antes. Nada é alterado sem a sua confirmação.
              </p>
            </div>

            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-0.5">
              {pendingSyncMissions.map((m) => (
                <div
                  key={m.id}
                  className="rounded-[16px] p-3 border flex items-start justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-semibold truncate">{m.title}</p>
                    <p
                      className="text-[12px] tabular-nums mt-0.5"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {m.date} · {m.time || '19:00'} ({m.durationMin} min)
                    </p>
                  </div>
                  <span
                    className="text-[11px] font-semibold shrink-0"
                    style={{
                      color: m.googleEventId ? 'var(--pastel-amber-fg)' : 'var(--accent)',
                    }}
                  >
                    {m.googleEventId ? 'Atualizar' : 'Novo'}
                  </span>
                </div>
              ))}
            </div>

            {!googleUser ? (
              <div className="space-y-2.5">
                <p className="text-[12.5px] text-center" style={{ color: 'var(--text-secondary)' }}>
                  Conecte sua conta Google autorizada ou use o envio direto sem login:
                </p>
                <GoogleSignInButton onClick={() => void handleSignInClick()} loading={signingIn} />
                {singlePending && (
                  <a
                    href={buildGoogleCalendarTemplateUrl(singlePending, 'META')}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (isNative) {
                        e.preventDefault();
                        void openExternalUrl(buildGoogleCalendarTemplateUrl(singlePending, 'META'));
                      }
                    }}
                    className="w-full min-h-[44px] rounded-full border text-[13px] font-semibold flex items-center justify-center gap-2"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent)',
                    }}
                  >
                    <ExternalLink size={15} />
                    Abrir direto no Google Calendar (qualquer conta)
                  </a>
                )}
              </div>
            ) : (
              <button
                type="button"
                disabled={syncing}
                onClick={() => void onConfirmSyncMissions(pendingSyncMissions)}
                className="w-full min-h-[48px] rounded-full text-[14.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-fg)',
                }}
              >
                {syncing ? (
                  <>
                    <Loader2 size={17} className="animate-spin" />
                    Sincronizando com Google Calendar...
                  </>
                ) : (
                  <>
                    <CalendarCheck size={17} />
                    Confirmar e enviar ao Google Calendar
                  </>
                )}
              </button>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onExportMissionsICS(pendingSyncMissions, 'plano-meta');
                }}
                className="min-h-[42px] rounded-full px-3 border text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Download size={14} />
                Calendário celular
              </button>

              <button
                type="button"
                onClick={() => {
                  onClearPendingSync();
                  onClose();
                }}
                className="min-h-[42px] rounded-full px-3 border text-[12.5px] font-semibold"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          /* STANDARD CALENDAR HUB VIEW */
          <div className="space-y-4">
            {/* Google Calendar Section */}
            <section
              aria-label="Google Calendar"
              className="rounded-[20px] p-4 border space-y-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-[15px] font-semibold">Google Calendar</h3>
                  <p className="text-[12px] mt-0.5 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {googleUser
                      ? hasActiveToken
                        ? `Conectado como ${googleUser.email || googleUser.displayName || 'Conta Google'}`
                        : `Conta ${googleUser.email || googleUser.displayName || 'Google'} precisa renovar a permissão da agenda nesta sessão.`
                      : isNative
                        ? 'No Android, abre o login seguro do Google no navegador (Chrome Custom Tabs) e retorna ao META automaticamente.'
                        : 'Veja seus compromissos reais na aba Semana e envie missões direto para sua agenda.'}
                  </p>
                </div>
                {googleUser && (
                  <span
                    className="inline-flex items-center gap-1 text-[11.5px] font-semibold shrink-0"
                    style={{ color: hasActiveToken ? 'var(--accent)' : 'var(--pastel-amber-fg)' }}
                  >
                    {hasActiveToken && <Check size={13} strokeWidth={2.8} />}
                    {hasActiveToken ? 'Ativo' : 'Reconectar'}
                  </span>
                )}
              </div>

              {!googleUser || !hasActiveToken ? (
                <div className="space-y-2.5">
                  <GoogleSignInButton onClick={() => void handleSignInClick()} loading={signingIn} />

                  {isNative && weekPendingMissions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        void openExternalUrl(
                          buildGoogleCalendarTemplateUrl(weekPendingMissions[0], 'META'),
                        );
                      }}
                      className="w-full min-h-[42px] rounded-full border text-[12.5px] font-semibold flex items-center justify-center gap-2"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--accent)',
                      }}
                    >
                      <ExternalLink size={14} />
                      Abrir próxima missão no Google Calendar
                    </button>
                  )}

                  {/* Error 403 troubleshooting disclosure */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShow403Help((v) => !v)}
                      aria-expanded={show403Help}
                      className="w-full min-h-[34px] flex items-center justify-between text-[12px] font-medium"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <span className="flex items-center gap-1.5">
                        <HelpCircle size={13} />
                        Deu &ldquo;Erro 403: acesso bloqueado&rdquo;?
                      </span>
                      {show403Help ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    {show403Help && (
                      <div
                        className="mt-2 rounded-[14px] p-3 text-[12px] leading-relaxed space-y-1.5"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <p>
                          Enquanto o app está em <strong>modo de teste</strong> no Google Cloud, só as contas listadas como testadoras podem fazer login automático:
                        </p>
                        <p>
                          1. Ao clicar em <strong>Entrar com Google</strong>, escolha a conta principal dona do projeto; ou
                        </p>
                        <p>
                          2. Adicione seu outro Gmail em <strong>Google Cloud Console → Google Auth Platform → Público-alvo → Usuários de teste</strong>.
                        </p>
                        <p>
                          3. Se preferir usar qualquer conta agora mesmo sem login, use o botão <strong>Exportar agenda (.ics)</strong> abaixo.
                        </p>
                        {isNative && (
                          <p>
                            4. No app Android, confirme se a URL do servidor do META está configurada em Configurações (com GOOGLE_OAUTH_CLIENT_SECRET no backend), ou abra direto no Google Calendar / exporte .ics abaixo.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {onConnectExternalToken && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowTokenFallback((v) => !v)}
                        aria-expanded={showTokenFallback}
                        className="w-full min-h-[34px] flex items-center justify-between text-[12px] font-medium"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <span>Conectar com token externo (avançado)</span>
                        {showTokenFallback ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>

                      {showTokenFallback && (
                        <form
                          onSubmit={(e) => void handleConnectExternalTokenSubmit(e)}
                          className="mt-2 rounded-[14px] p-3 space-y-2.5"
                          style={{ backgroundColor: 'var(--bg-card-soft)' }}
                        >
                          <input
                            type="password"
                            value={externalTokenInput}
                            onChange={(e) => setExternalTokenInput(e.target.value)}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="Cole o access token OAuth (ya29...)"
                            aria-label="Access token OAuth do Google"
                            className="w-full min-h-[40px] rounded-[12px] px-3 text-[12.5px] border outline-none"
                            style={{
                              backgroundColor: 'var(--bg-card)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)',
                            }}
                          />
                          <p className="text-[11px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                            Armazenado apenas na memória desta sessão (nunca salvo em disco).
                          </p>
                          <button
                            type="submit"
                            disabled={connectingToken || !externalTokenInput.trim()}
                            className="w-full min-h-[38px] rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
                            style={{
                              backgroundColor: 'var(--accent)',
                              color: 'var(--accent-fg)',
                            }}
                          >
                            {connectingToken ? (
                              <>
                                <Loader2 size={14} className="animate-spin" />
                                Validando token...
                              </>
                            ) : (
                              'Validar e conectar'
                            )}
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {diagnostics?.calendarListMissingScope403 && (
                    <div
                      role="alert"
                      className="rounded-[14px] p-3 text-[12px] leading-snug flex items-start gap-2 border"
                      style={{
                        backgroundColor: 'var(--pastel-amber-bg)',
                        borderColor: 'var(--pastel-amber-fg)',
                        color: 'var(--pastel-amber-fg)',
                      }}
                    >
                      <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                      <span>
                        Este login só liberou a agenda Principal (permissão antiga sem acesso às agendas secundárias). Toque em{' '}
                        <strong>Desconectar conta Google</strong> e entre novamente para ler todas as agendas e o Gmail.
                      </span>
                    </div>
                  )}

                  <div
                    className="rounded-[14px] px-3.5 py-2.5 flex items-center justify-between text-[12.5px]"
                    style={{
                      backgroundColor: 'var(--bg-card-soft)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <div className="min-w-0 pr-2">
                      <span className="block">
                        {loadingEvents
                          ? 'Buscando eventos em todas as agendas...'
                          : `${googleEvents.length} ${googleEvents.length === 1 ? 'evento encontrado' : 'eventos encontrados'} na sua agenda`}
                      </span>
                      {!loadingEvents && diagnostics && diagnostics.calendars.length > 0 && (
                        <span className="block text-[11px] opacity-80 leading-relaxed break-words mt-0.5">
                          Agendas lidas (±30 dias):{' '}
                          {diagnostics.calendars
                            .map((c) => `${c.summary} (${c.eventCount})`)
                            .join(' · ')}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={loadingEvents}
                      onClick={() => void onRefreshEvents()}
                      aria-label="Atualizar eventos do Google Calendar"
                      className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                      style={{ color: 'var(--accent)' }}
                    >
                      <RefreshCw size={15} className={loadingEvents ? 'animate-spin' : ''} />
                    </button>
                  </div>

                  {!loadingEvents && editableEventsCount === 0 && !diagnostics?.calendarListMissingScope403 && (
                    <div
                      className="rounded-[14px] p-3 text-[11.5px] leading-relaxed border"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      Nenhum evento editável foi retornado por{' '}
                      <strong>{googleUser?.email || 'esta conta Google'}</strong> nos últimos/próximos 30 dias.
                      Se seus compromissos aparecem no app Agenda do celular, verifique se eles pertencem a{' '}
                      <strong>outra conta Gmail</strong> (use <strong>+ Conectar outra conta Google</strong> abaixo) ou se estão salvos apenas no{' '}
                      <strong>calendário local do celular</strong> (&ldquo;Meu calendário&rdquo; / Samsung).
                    </div>
                  )}

                  {diagnostics && diagnostics.extraAccountEmails.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {diagnostics.extraAccountEmails.map((email) => (
                        <span
                          key={email}
                          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border"
                          style={{
                            backgroundColor: 'var(--bg-card-soft)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <span className="truncate max-w-[180px]">{email}</span>
                          {onRemoveExtraAccount && (
                            <button
                              type="button"
                              onClick={() => void onRemoveExtraAccount(email)}
                              aria-label={`Remover conta ${email}`}
                              className="min-w-[28px] min-h-[28px] -mr-1 rounded-full flex items-center justify-center opacity-75 hover:opacity-100"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}

                  {googleEvents.length > 0 && (
                    <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-0.5">
                      {googleEvents.slice(0, 400).map((ev) => {
                        const colorInfo = isValidGoogleColorId(ev.colorId)
                          ? GOOGLE_CALENDAR_COLORS[ev.colorId]
                          : undefined;
                        return (
                          <div
                            key={`${ev.accountEmail || 'main'}::${ev.calendarId || 'primary'}::${ev.id}`}
                            className="rounded-[12px] px-3 py-2 border flex items-center justify-between gap-2"
                            style={{
                              backgroundColor: 'var(--bg-card-soft)',
                              borderColor: 'var(--border-subtle)',
                            }}
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: colorInfo ? colorInfo.hex : 'var(--border-strong)' }}
                                title={colorInfo ? `${colorInfo.name} (${colorInfo.category})` : 'Sem cor'}
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="text-[12.5px] font-medium truncate">{ev.summary}</p>
                                <p className="text-[11px] tabular-nums truncate" style={{ color: 'var(--text-secondary)' }}>
                                  {ev.allDay
                                    ? `${ev.date} · Dia todo`
                                    : `${ev.date} · ${ev.startTime || ''}${ev.endTime ? `–${ev.endTime}` : ''}`}
                                  {!ev.calendarPrimary && ev.calendarName ? ` · ${ev.calendarName}` : ''}
                                  {ev.accountEmail && googleUser?.email && ev.accountEmail !== googleUser.email
                                    ? ` · ${ev.accountEmail}`
                                    : ''}
                                  {ev.location ? ` · ${ev.location}` : ''}
                                </p>
                              </div>
                            </div>
                            {colorInfo && (
                              <span
                                className="inline-flex items-center gap-1.5 text-[10.5px] font-medium px-2 py-0.5 rounded-full shrink-0 border"
                                style={{
                                  backgroundColor: `${colorInfo.hex}22`,
                                  borderColor: 'var(--border-subtle)',
                                  color: 'var(--text-primary)',
                                }}
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: colorInfo.hex }}
                                  aria-hidden="true"
                                />
                                {colorInfo.name}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {brokenEventsCount > 0 && onDeleteBrokenEvents && (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => void onDeleteBrokenEvents()}
                      className="w-full min-h-[38px] rounded-full border text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--pastel-rose-bg)',
                        borderColor: 'var(--pastel-rose-fg)',
                        color: 'var(--pastel-rose-fg)',
                      }}
                    >
                      <Trash2 size={13} />
                      Limpar {brokenEventsCount}{' '}
                      {brokenEventsCount === 1
                        ? 'evento vazio (Data:/Horário:)'
                        : 'eventos vazios (Data:/Horário:)'}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={weekPendingMissions.length === 0}
                    onClick={() => onRequestSyncMissions(weekPendingMissions)}
                    className="w-full min-h-[44px] rounded-full text-[13.5px] font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-fg)',
                    }}
                  >
                    <CalendarPlus size={16} />
                    Sincronizar pendentes ({weekPendingMissions.length})
                  </button>

                  {onAddExtraAccount && (
                    <button
                      type="button"
                      disabled={addingExtra || loadingEvents}
                      onClick={() => void handleAddExtraClick()}
                      className="w-full min-h-[38px] rounded-full border text-[12.5px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {addingExtra ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Plus size={14} />
                      )}
                      {addingExtra
                        ? 'Conectando outra conta...'
                        : 'Conectar outra conta Google (ler todas agendas)'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void onGoogleSignOut()}
                    className="w-full min-h-[38px] rounded-full text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <LogOut size={14} />
                    Desconectar conta Google
                  </button>
                </div>
              )}

              {/* Compact Google Calendar 11-color legend */}
              <div className="pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => setShowColorLegend((v) => !v)}
                  aria-expanded={showColorLegend}
                  className="w-full min-h-[32px] flex items-center justify-between text-[12px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span>Paleta de cores do Orion no Google Calendar (11 categorias)</span>
                  {showColorLegend ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {showColorLegend && (
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {Object.values(GOOGLE_CALENDAR_COLORS).map((c) => (
                      <div
                        key={c.id}
                        className="rounded-[10px] px-2.5 py-1.5 flex items-center gap-2 text-[11px]"
                        style={{ backgroundColor: 'var(--bg-card-soft)' }}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: c.hex }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <span className="font-semibold">{c.name}</span>
                          <span className="block text-[10px] truncate" style={{ color: 'var(--text-secondary)' }}>
                            {c.category}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Native Phone Calendar (.ics) Section */}
            <section
              aria-label="Calendário nativo do celular"
              className="rounded-[20px] p-4 border space-y-3"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
                  aria-hidden="true"
                >
                  <Smartphone size={17} />
                </span>
                <div>
                  <h3 className="text-[15px] font-semibold">Calendário do celular (qualquer conta)</h3>
                  <p className="text-[12px] mt-0.5 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    Funciona sem login no iPhone, Samsung e Android. Baixe o arquivo .ics com lembretes de 15 min e toque para importar.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={weekPendingMissions.length === 0}
                onClick={() => onExportMissionsICS(weekPendingMissions, 'meta-semana')}
                className="w-full min-h-[44px] rounded-full text-[13.5px] font-semibold flex items-center justify-center gap-2 border disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent)',
                }}
              >
                <Download size={16} />
                Exportar agenda pendente (.ics)
              </button>
            </section>
          </div>
        )}
    </BottomSheetModal>
  );
};
