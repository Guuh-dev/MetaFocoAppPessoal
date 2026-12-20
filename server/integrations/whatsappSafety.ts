export const WHATSAPP_MAX_OUTBOUND_PER_HOUR = 20;

export const WHATSAPP_RISK_DISCLOSURE =
  'A integração WhatsApp via Baileys não é oficial e viola os Termos de Serviço da Meta, havendo risco real de banimento permanente do número. Use apenas em modo pessoal/baixo volume ou prefira Telegram Bot API / WhatsApp Business Cloud API oficial.';

export interface OutboundGuardInput {
  recipient: string;
  text: string;
  recentCountLastHour: number;
  optInConfirmed: boolean;
}

export type OutboundGuardDecision =
  | { allowed: true; normalizedRecipient: string; warning: string }
  | {
      allowed: false;
      code: 'OPT_IN_REQUIRED' | 'INVALID_RECIPIENT' | 'EMPTY_TEXT' | 'RATE_LIMIT_EXCEEDED';
      message: string;
    };

export function normalizeWhatsAppRecipient(raw: string): string {
  return String(raw || '').replace(/[^\d]/g, '');
}

export function evaluateOutboundWhatsAppGuard(input: OutboundGuardInput): OutboundGuardDecision {
  if (!input.optInConfirmed) {
    return {
      allowed: false,
      code: 'OPT_IN_REQUIRED',
      message: 'Confirmação explícita do usuário necessária antes de enviar via Baileys.',
    };
  }
  const normalizedRecipient = normalizeWhatsAppRecipient(input.recipient);
  if (normalizedRecipient.length < 10 || normalizedRecipient.length > 15) {
    return {
      allowed: false,
      code: 'INVALID_RECIPIENT',
      message: 'Número de destinatário inválido (esperado DDI + DDD + número).',
    };
  }
  if (!String(input.text || '').trim()) {
    return {
      allowed: false,
      code: 'EMPTY_TEXT',
      message: 'Texto da mensagem não pode ser vazio.',
    };
  }
  if (input.recentCountLastHour >= WHATSAPP_MAX_OUTBOUND_PER_HOUR) {
    return {
      allowed: false,
      code: 'RATE_LIMIT_EXCEEDED',
      message: `Limite de segurança atingido (${WHATSAPP_MAX_OUTBOUND_PER_HOUR}/hora) para reduzir risco de bloqueio.`,
    };
  }
  return {
    allowed: true,
    normalizedRecipient,
    warning: WHATSAPP_RISK_DISCLOSURE,
  };
}
