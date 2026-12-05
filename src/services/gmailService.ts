import type { GmailMessageSummary } from '../types/meta';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

function toBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function toBase64Url(str: string): string {
  return toBase64(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function getHeader(
  headers: { name?: string; value?: string }[] | undefined,
  target: string,
): string {
  if (!Array.isArray(headers)) return '';
  const lower = target.toLowerCase();
  return headers.find((h) => h.name?.toLowerCase() === lower)?.value || '';
}

export class GmailAuthError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GmailAuthError';
    this.status = status;
  }
}

export async function fetchRecentGmailMessages(
  accessToken: string,
  maxResults = 15,
  query = 'in:inbox',
): Promise<GmailMessageSummary[]> {
  const listRes = await fetch(
    `${GMAIL_API_BASE}/messages?maxResults=${maxResults}&q=${encodeURIComponent(query)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!listRes.ok) {
    const errBody = await listRes.text().catch(() => '');
    if (listRes.status === 401 || listRes.status === 403) {
      throw new GmailAuthError(
        listRes.status === 401
          ? 'Sessão do Gmail expirada. Reconecte sua conta Google.'
          : 'Sua conta Google atual ainda não tem permissão do Gmail. Toque em Conectar para autorizar o Gmail.',
        listRes.status,
      );
    }
    throw new Error(`Erro ao ler Gmail (${listRes.status}): ${errBody.slice(0, 120)}`);
  }

  const listJson = (await listRes.json()) as {
    messages?: { id: string; threadId?: string }[];
  };
  const refs = listJson.messages || [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.slice(0, maxResults).map(async (ref): Promise<GmailMessageSummary | null> => {
      const detailRes = await fetch(
        `${GMAIL_API_BASE}/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      );
      if (!detailRes.ok) return null;
      const msg = (await detailRes.json()) as {
        id: string;
        threadId?: string;
        snippet?: string;
        labelIds?: string[];
        payload?: { headers?: { name?: string; value?: string }[] };
      };
      const headers = msg.payload?.headers;
      return {
        id: msg.id,
        threadId: msg.threadId,
        from: getHeader(headers, 'From') || 'Remetente desconhecido',
        subject: getHeader(headers, 'Subject') || '(Sem assunto)',
        date: getHeader(headers, 'Date') || '',
        snippet: (msg.snippet || '').trim(),
        unread: Array.isArray(msg.labelIds) ? msg.labelIds.includes('UNREAD') : false,
      };
    }),
  );

  return details.filter((d): d is GmailMessageSummary => d !== null);
}

export async function sendGmailMessage(
  accessToken: string,
  params: { to: string; subject: string; body: string },
): Promise<void> {
  const rawLines = [
    `To: ${params.to.trim()}`,
    `Subject: =?UTF-8?B?${toBase64(params.subject.trim())}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    params.body,
  ];
  const raw = toBase64Url(rawLines.join('\r\n'));

  const res = await fetch(`${GMAIL_API_BASE}/messages/send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403) {
      throw new GmailAuthError(
        'Permissão do Gmail expirada ou ausente. Reconecte sua conta Google.',
        res.status,
      );
    }
    throw new Error(`Não foi possível enviar o e-mail (${res.status}): ${errBody.slice(0, 140)}`);
  }
}

export async function modifyGmailMessage(
  accessToken: string,
  messageId: string,
  action: 'archive' | 'mark_read',
): Promise<void> {
  const removeLabelIds = action === 'archive' ? ['INBOX'] : ['UNREAD'];
  const res = await fetch(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/modify`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ removeLabelIds }),
    },
  );

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403) {
      throw new GmailAuthError(
        'Permissão do Gmail expirada ou ausente. Reconecte sua conta Google.',
        res.status,
      );
    }
    throw new Error(`Erro ao atualizar e-mail (${res.status}): ${errBody.slice(0, 140)}`);
  }
}
