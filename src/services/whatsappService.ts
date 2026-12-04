import type { WhatsAppMessageSummary } from '../types/meta';
import { apiFetch } from './apiClient';

export interface WhatsAppStatusResponse {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl?: string | null;
  pairingCode?: string | null;
  phoneNumber?: string | null;
  name?: string | null;
  error?: string | null;
  recentMessages?: WhatsAppMessageSummary[];
}

export async function fetchWhatsAppStatus(): Promise<WhatsAppStatusResponse> {
  const res = await apiFetch('/api/whatsapp/status');
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Erro ao consultar WhatsApp (${res.status})`);
  }
  return (await res.json()) as WhatsAppStatusResponse;
}

export async function connectWhatsApp(phoneNumber?: string): Promise<WhatsAppStatusResponse> {
  const res = await apiFetch('/api/whatsapp/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(phoneNumber ? { phoneNumber } : {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Erro ao iniciar WhatsApp (${res.status})`);
  }
  return (await res.json()) as WhatsAppStatusResponse;
}

export async function disconnectWhatsApp(): Promise<void> {
  const res = await apiFetch('/api/whatsapp/disconnect', { method: 'POST' });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `Erro ao desconectar WhatsApp (${res.status})`);
  }
}

export async function fetchWhatsAppMessages(): Promise<WhatsAppMessageSummary[]> {
  const res = await apiFetch('/api/whatsapp/messages');
  if (!res.ok) return [];
  const data = (await res.json()) as { messages?: WhatsAppMessageSummary[] };
  return Array.isArray(data.messages) ? data.messages : [];
}

export async function sendWhatsAppMessage(
  to: string,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await apiFetch('/api/whatsapp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, text }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Falha ao enviar mensagem (${res.status})`);
  }
  return { ok: Boolean(data.ok), error: data.error };
}
