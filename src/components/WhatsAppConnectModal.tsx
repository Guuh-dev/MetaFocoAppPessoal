import React from 'react';
import { ArrowRight, Lock, MessageCircle, ShieldCheck, X } from 'lucide-react';
import type { WhatsAppStatusResponse } from '../services/whatsappService';
import { BottomSheetModal } from './MotionPrimitives';

interface WhatsAppConnectModalProps {
  open: boolean;
  onClose: () => void;
  onConnected?: (status: WhatsAppStatusResponse) => void;
  onDisconnected?: () => void;
}

/**
 * META 3.0 compliance modal: legacy WhatsApp Web QR Code and pairing-code
 * sessions were removed. WhatsApp is managed exclusively through the official
 * WhatsApp Business Platform (Cloud API) inside the Integration Hub.
 */
export const WhatsAppConnectModal: React.FC<WhatsAppConnectModalProps> = ({
  open,
  onClose,
}) => {
  const handleOpenHub = () => {
    if (typeof window !== 'undefined') {
      window.location.hash = '#v3-integrations?provider=whatsapp';
    }
    onClose();
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="WhatsApp Business Platform oficial"
      onBackdropClick={onClose}
      backdropClassName="bg-black/55"
      sheetClassName="meta-glass-card w-full md:max-w-[440px] max-h-[85dvh] overflow-y-auto rounded-t-[28px] md:rounded-[28px] p-5 pb-[max(1.5rem,calc(var(--sab)+1rem))] space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className="w-10 h-10 shrink-0 rounded-[14px] flex items-center justify-center"
            style={{
              backgroundColor: 'var(--pastel-sage-bg)',
              color: 'var(--pastel-sage-fg)',
            }}
          >
            <MessageCircle size={18} />
          </span>
          <div className="min-w-0">
            <h2
              className="text-base font-semibold leading-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              WhatsApp Business oficial
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Cloud API da Meta · sem QR Code
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar janela do WhatsApp"
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{
            backgroundColor: 'var(--bg-card-soft)',
            color: 'var(--text-primary)',
            outlineColor: 'var(--accent)',
          }}
        >
          <X size={16} />
        </button>
      </div>

      <div
        className="rounded-2xl p-3.5 space-y-2"
        style={{
          backgroundColor: 'var(--bg-card-soft)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <p
          className="text-xs font-semibold flex items-center gap-1.5"
          style={{ color: 'var(--text-primary)' }}
        >
          <ShieldCheck size={14} style={{ color: 'var(--accent)' }} />
          Conexões por QR Code foram desativadas
        </p>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          Para proteger sua conta e seguir as regras da Meta, o META 3.0 aceita
          exclusivamente a WhatsApp Business Platform oficial. Não usamos Baileys,
          sessões frágeis nem código de pareamento.
        </p>
      </div>

      <div
        className="rounded-2xl p-3.5 flex items-start gap-2.5"
        style={{
          backgroundColor: 'var(--pastel-amber-bg)',
          color: 'var(--pastel-amber-fg)',
        }}
      >
        <Lock size={14} className="shrink-0 mt-0.5" />
        <p className="text-[11.5px] leading-relaxed">
          Nenhum envio real ou cobrança é ativado sem sua autorização explícita.
          Configure contatos autorizados, webhooks e rascunhos direto no
          Integration Hub.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row gap-2 pt-1">
        <button
          type="button"
          onClick={handleOpenHub}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold transition-opacity hover:opacity-90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{
            backgroundColor: 'var(--accent)',
            color: 'var(--accent-fg)',
            outlineColor: 'var(--accent)',
          }}
        >
          Abrir no Integration Hub
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-xs font-medium transition-opacity hover:opacity-85 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{
            backgroundColor: 'var(--bg-card-soft)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-subtle)',
            outlineColor: 'var(--accent)',
          }}
        >
          Fechar
        </button>
      </div>
    </BottomSheetModal>
  );
};
