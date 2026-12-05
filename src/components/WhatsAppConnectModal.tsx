import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  Smartphone,
  X,
} from 'lucide-react';
import {
  connectWhatsApp,
  disconnectWhatsApp,
  fetchWhatsAppStatus,
  type WhatsAppStatusResponse,
} from '../services/whatsappService';
import { BottomSheetModal } from './MotionPrimitives';

interface WhatsAppConnectModalProps {
  open: boolean;
  onClose: () => void;
  onConnected?: (status: WhatsAppStatusResponse) => void;
  onDisconnected?: () => void;
}

export const WhatsAppConnectModal: React.FC<WhatsAppConnectModalProps> = ({
  open,
  onClose,
  onConnected,
  onDisconnected,
}) => {
  const [waState, setWaState] = useState<WhatsAppStatusResponse>({ status: 'disconnected' });
  const [method, setMethod] = useState<'phone' | 'qr'>('phone');
  const [phoneInput, setPhoneInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = async () => {
    try {
      const next = await fetchWhatsAppStatus();
      setWaState(next);
      if (next.error) setError(next.error);
      if (next.status === 'connected') {
        onConnected?.(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível verificar o WhatsApp.');
    }
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCopied(false);
    void loadStatus();
  }, [open]);

  useEffect(() => {
    if (!open || waState.status === 'connected' || waState.status === 'disconnected') return;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [open, waState.status]);

  const handleStartConnect = async (modeOverride?: 'phone' | 'qr') => {
    const activeMethod = modeOverride ?? method;
    if (activeMethod === 'phone') {
      const digits = phoneInput.replace(/\D/g, '');
      if (digits.length < 10) {
        setError('Digite seu número com DDI e DDD (ex: 5511999999999).');
        return;
      }
    }

    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const next = await connectWhatsApp(activeMethod === 'phone' ? phoneInput : undefined);
      setWaState(next);
      if (next.error) setError(next.error);
      if (next.status === 'connected') {
        onConnected?.(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao iniciar conexão com o WhatsApp.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await disconnectWhatsApp();
      setWaState({ status: 'disconnected', qrDataUrl: null, pairingCode: null });
      onDisconnected?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao desconectar WhatsApp.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const formattedCode = waState.pairingCode
    ? waState.pairingCode.length === 8
      ? `${waState.pairingCode.slice(0, 4)}-${waState.pairingCode.slice(4)}`
      : waState.pairingCode
    : null;

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Conectar WhatsApp ao Orion"
      onBackdropClick={onClose}
      backdropClassName="bg-black/55"
      sheetClassName="w-full md:max-w-[430px] max-h-[85dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
      sheetStyle={{
        backgroundColor: 'var(--bg-card)',
        color: 'var(--text-primary)',
        borderTop: '1px solid var(--border-subtle)',
      }}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span
            className="w-9 h-9 rounded-[12px] flex items-center justify-center"
            style={{ backgroundColor: '#25D3661A', color: '#25D366' }}
          >
            {method === 'phone' ? <Smartphone size={18} /> : <QrCode size={18} />}
          </span>
          <div>
            <h2 className="text-[16px] font-semibold leading-tight">WhatsApp · Orion</h2>
            <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
              Integração gratuita via Aparelhos Conectados
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar conexão do WhatsApp"
          className="w-9 h-9 rounded-full flex items-center justify-center"
          style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
        >
          <X size={18} />
        </button>
      </div>

      {waState.status === 'connected' ? (
        <div
          className="rounded-[20px] p-4 border space-y-3"
          style={{ backgroundColor: 'var(--bg-card-soft)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5" style={{ color: '#1E7F5C' }}>
            <CheckCircle2 size={20} />
            <span className="text-[14px] font-semibold">WhatsApp conectado!</span>
          </div>
          <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
            {waState.name ? `${waState.name} · ` : ''}
            {waState.phoneNumber ? `+${waState.phoneNumber}` : 'Sessão ativa'}
          </p>
          <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
            O Orion já pode resumir suas mensagens recentes e preparar envios com sua permissão.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDisconnect()}
            className="w-full min-h-[42px] rounded-full border text-[13px] font-semibold flex items-center justify-center gap-2"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--pastel-rose-fg)' }}
          >
            <LogOut size={15} />
            Desconectar WhatsApp
          </button>
        </div>
      ) : (
        <>
          {/* Two Login Choices: Phone Pairing Code (Mobile) vs QR Code (Desktop/Second Device) */}
          <div
            className="grid grid-cols-2 gap-1.5 p-1 rounded-[16px] border"
            style={{ backgroundColor: 'var(--bg-card-soft)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => {
                setMethod('phone');
                setError(null);
              }}
              className="min-h-[38px] px-2.5 rounded-[12px] text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
              style={{
                backgroundColor: method === 'phone' ? 'var(--bg-card)' : 'transparent',
                color: method === 'phone' ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <Smartphone size={14} />
              Código (Celular)
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod('qr');
                setError(null);
              }}
              className="min-h-[38px] px-2.5 rounded-[12px] text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
              style={{
                backgroundColor: method === 'qr' ? 'var(--bg-card)' : 'transparent',
                color: method === 'qr' ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <QrCode size={14} />
              QR Code
            </button>
          </div>

          {method === 'phone' ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Seu número do WhatsApp (com DDI + DDD)
                </label>
                <input
                  type="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="Ex: 5511999999999"
                  className="w-full min-h-[44px] px-3.5 rounded-[14px] border text-[14px] outline-none"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              {formattedCode && (
                <div
                  className="rounded-[18px] p-4 border text-center space-y-2.5"
                  style={{ backgroundColor: 'var(--bg-card-soft)', borderColor: '#25D36655' }}
                >
                  <p className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Seu código de pareamento:
                  </p>
                  <p className="text-[26px] font-bold tracking-[0.18em] tabular-nums select-all">
                    {formattedCode}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode(waState.pairingCode!)}
                    className="min-h-[36px] px-4 rounded-full border text-[12.5px] font-semibold inline-flex items-center gap-1.5"
                    style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-card)' }}
                  >
                    {copied ? <Check size={14} style={{ color: '#25D366' }} /> : <Copy size={14} />}
                    {copied ? 'Código copiado!' : 'Copiar código'}
                  </button>
                  <div className="text-left text-[12px] space-y-1 pt-1" style={{ color: 'var(--text-secondary)' }}>
                    <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                      No mesmo celular:
                    </p>
                    <p>1. Abra o WhatsApp → ⋮ → Aparelhos conectados</p>
                    <p>2. Toque em Conectar aparelho</p>
                    <p>3. Toque em <strong>Conectar com número de telefone</strong> e digite o código</p>
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={busy || waState.status === 'connecting'}
                onClick={() => void handleStartConnect('phone')}
                className="w-full min-h-[46px] rounded-full text-[14px] font-semibold flex items-center justify-center gap-2"
                style={{ backgroundColor: '#25D366', color: '#0B1410' }}
              >
                {busy || waState.status === 'connecting' ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Gerando código…
                  </>
                ) : (
                  <>
                    <Smartphone size={16} />
                    {formattedCode ? 'Gerar novo código' : 'Gerar código de 8 dígitos'}
                  </>
                )}
              </button>
            </div>
          ) : waState.status === 'qr' && waState.qrDataUrl ? (
            <div className="space-y-3 text-center">
              <div className="inline-block p-3 rounded-[20px] bg-white border border-black/10">
                <img
                  src={waState.qrDataUrl}
                  alt="QR Code para conectar o WhatsApp"
                  className="w-52 h-52 object-contain"
                />
              </div>
              <div
                className="text-left rounded-[16px] p-3.5 text-[12.5px] space-y-1"
                style={{ backgroundColor: 'var(--bg-card-soft)' }}
              >
                <p className="font-semibold">Como conectar com QR Code:</p>
                <p style={{ color: 'var(--text-secondary)' }}>1. Abra o WhatsApp em outro aparelho</p>
                <p style={{ color: 'var(--text-secondary)' }}>2. Toque em ⋮ → Aparelhos conectados</p>
                <p style={{ color: 'var(--text-secondary)' }}>3. Toque em Conectar aparelho e aponte para a tela</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartConnect('qr')}
                className="w-full min-h-[40px] rounded-full border text-[13px] font-semibold flex items-center justify-center gap-1.5"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
                Atualizar QR Code
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Use esta opção se estiver no computador ou com outro celular para escanear a tela.
              </p>
              <button
                type="button"
                disabled={busy || waState.status === 'connecting'}
                onClick={() => void handleStartConnect('qr')}
                className="w-full min-h-[46px] rounded-full text-[14px] font-semibold flex items-center justify-center gap-2"
                style={{ backgroundColor: '#25D366', color: '#0B1410' }}
              >
                {busy || waState.status === 'connecting' ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Gerando QR Code…
                  </>
                ) : (
                  <>
                    <QrCode size={16} />
                    Gerar QR Code do WhatsApp
                  </>
                )}
              </button>
            </div>
          )}
        </>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-[14px] px-3 py-2 text-[12px]"
          style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
        >
          {error}
        </p>
      )}
    </BottomSheetModal>
  );
};
