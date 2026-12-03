import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, LogOut, QrCode, RefreshCw, X } from 'lucide-react';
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
    void loadStatus();
  }, [open]);

  useEffect(() => {
    if (!open || waState.status === 'connected' || waState.status === 'disconnected') return;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [open, waState.status]);

  const handleStartConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await connectWhatsApp();
      setWaState(next);
      if (next.status === 'connected') {
        onConnected?.(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao gerar QR Code do WhatsApp.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await disconnectWhatsApp();
      setWaState({ status: 'disconnected', qrDataUrl: null });
      onDisconnected?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao desconectar WhatsApp.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Conectar WhatsApp ao Orion"
      onBackdropClick={onClose}
      backdropClassName="bg-black/55"
      sheetClassName="w-full max-w-[430px] max-h-[85dvh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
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
            <QrCode size={18} />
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
      ) : waState.status === 'qr' && waState.qrDataUrl ? (
        <div className="space-y-3 text-center">
          <div className="inline-block p-3 rounded-[20px] bg-white border border-black/10">
            <img
              src={waState.qrDataUrl}
              alt="QR Code para conectar o WhatsApp"
              className="w-52 h-52 object-contain"
            />
          </div>
          <div className="text-left rounded-[16px] p-3.5 text-[12.5px] space-y-1" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
            <p className="font-semibold">Como conectar:</p>
            <p style={{ color: 'var(--text-secondary)' }}>1. Abra o WhatsApp no seu celular</p>
            <p style={{ color: 'var(--text-secondary)' }}>2. Toque em Mais opções (⋮) → Aparelhos conectados</p>
            <p style={{ color: 'var(--text-secondary)' }}>3. Toque em Conectar aparelho e aponte para o QR Code</p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStartConnect()}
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
            Conecte seu WhatsApp pessoal sem pagar nenhuma API. A sessão fica salva apenas localmente neste servidor.
          </p>
          <button
            type="button"
            disabled={busy || waState.status === 'connecting'}
            onClick={() => void handleStartConnect()}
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
