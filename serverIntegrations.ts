import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export function getWhatsAppAuthDir(): string {
  const envDir = process.env.WA_AUTH_DIR?.trim();
  return envDir ? path.resolve(envDir) : path.resolve(__dirname, '.whatsapp-auth');
}

export function clearWhatsAppAuthDir(dir: string = getWhatsAppAuthDir()): void {
  try {
    const entries = fs.readdirSync(dir);
    for (const entry of entries) {
      try {
        fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
      } catch {
        // Ignore individual entry cleanup errors
      }
    }
  } catch (err) {
    // Gracefully ignore ENOENT/ENOTDIR; never rmdir the mount point itself (prevents Docker EBUSY)
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code && code !== 'ENOENT' && code !== 'ENOTDIR') {
      // Best-effort silent cleanup
    }
  }
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WhatsAppMessageItem {
  id: string;
  chatJid: string;
  senderName: string;
  fromMe: boolean;
  text: string;
  timestamp: string;
}

export interface WhatsAppStatusSnapshot {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl: string | null;
  pairingCode: string | null;
  phoneNumber: string | null;
  name: string | null;
  error: string | null;
  recentMessages: WhatsAppMessageItem[];
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function shouldTriggerWebSearch(prompt: string, mode: string): boolean {
  const lower = prompt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (
    /\b(pesquis\w*|busc\w*\s+na\s+(web|internet)|procur\w*\s+na\s+(web|internet)|web\s*search|not[ií]cia\w*|atualizad[oa]s?|hoje\s+em\s+dia|cota[cç][aã]o|pre[cç]o\s+de|documenta[cç][aã]o\s+oficial|lan[cç]amento)\b/.test(
      lower,
    )
  ) {
    return true;
  }

  if (
    mode === 'professor' &&
    /\b(o\s+que\s+e|como\s+funciona|diferenca\s+entre|resuma|explique|estudar|aprender)\b/.test(
      lower,
    )
  ) {
    return true;
  }

  return false;
}

export async function runFreeWebSearch(query: string, limit = 10): Promise<WebSearchResult[]> {
  const cleanQuery = query.trim().slice(0, 220);
  if (!cleanQuery) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);

  try {
    const htmlRes = await fetch(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        },
      },
    );

    if (htmlRes.ok) {
      const html = await htmlRes.text();
      const results: WebSearchResult[] = [];
      const linkRegex =
        /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snippetRegex =
        /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

      const links: { url: string; title: string }[] = [];
      let m: RegExpExecArray | null;
      while ((m = linkRegex.exec(html)) !== null && links.length < limit) {
        let rawUrl = m[1];
        const uddgMatch = rawUrl.match(/uddg=([^&]+)/);
        if (uddgMatch) {
          try {
            rawUrl = decodeURIComponent(uddgMatch[1]);
          } catch {
            // keep rawUrl
          }
        }
        const title = decodeHtmlEntities(m[2]);
        if (title && rawUrl.startsWith('http')) {
          links.push({ url: rawUrl, title });
        }
      }

      const snippets: string[] = [];
      while ((m = snippetRegex.exec(html)) !== null && snippets.length < limit) {
        snippets.push(decodeHtmlEntities(m[1] || m[2] || ''));
      }

      for (let i = 0; i < links.length; i += 1) {
        results.push({
          title: links[i].title,
          url: links[i].url,
          snippet: snippets[i] || '',
        });
      }

      if (results.length > 0) {
        return results;
      }
    }

    // Fallback: DuckDuckGo Instant Answer JSON API (100% free)
    const iaRes = await fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`,
      { signal: controller.signal },
    );
    if (iaRes.ok) {
      const ia = (await iaRes.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };
      const out: WebSearchResult[] = [];
      if (ia.AbstractText && ia.AbstractURL) {
        out.push({
          title: ia.Heading || cleanQuery,
          url: ia.AbstractURL,
          snippet: ia.AbstractText,
        });
      }
      if (Array.isArray(ia.RelatedTopics)) {
        for (const topic of ia.RelatedTopics) {
          if (out.length >= limit) break;
          if (topic.Text && topic.FirstURL) {
            out.push({
              title: topic.Text.split(' - ')[0]?.slice(0, 90) || cleanQuery,
              url: topic.FirstURL,
              snippet: topic.Text,
            });
          }
        }
      }
      return out;
    }
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }

  return [];
}

// ============================================================================
// WhatsApp Free Bridge via @whiskeysockets/baileys (Aparelhos Conectados)
// ============================================================================

let waSocket: WASocket | null = null;
let waStatus: WhatsAppStatusSnapshot['status'] = 'disconnected';
let waQrDataUrl: string | null = null;
let waPairingCode: string | null = null;
let waPhoneNumber: string | null = null;
let waName: string | null = null;
let waError: string | null = null;
let waConnectingPromise: Promise<WhatsAppStatusSnapshot> | null = null;
const waMessages: WhatsAppMessageItem[] = [];

function pushWaMessage(item: WhatsAppMessageItem): void {
  if (!item.text.trim()) return;
  if (waMessages.some((m) => m.id === item.id)) return;
  waMessages.unshift(item);
  if (waMessages.length > 50) {
    waMessages.length = 50;
  }
}

export function getWhatsAppStatus(): WhatsAppStatusSnapshot {
  return {
    status: waStatus,
    qrDataUrl: waQrDataUrl,
    pairingCode: waPairingCode,
    phoneNumber: waPhoneNumber,
    name: waName,
    error: waError,
    recentMessages: [...waMessages],
  };
}

export function getWhatsAppMessages(): WhatsAppMessageItem[] {
  return [...waMessages];
}

export async function connectWhatsAppSocket(phoneNumber?: string): Promise<WhatsAppStatusSnapshot> {
  if (waStatus === 'connected' && waSocket) {
    return getWhatsAppStatus();
  }
  const cleanDigits = phoneNumber ? phoneNumber.replace(/\D/g, '') : '';

  if (waConnectingPromise && !cleanDigits) {
    return waConnectingPromise;
  }

  waConnectingPromise = (async () => {
    try {
      waStatus = 'connecting';
      waError = null;
      waPairingCode = null;
      const authDir = getWhatsAppAuthDir();
      if (!fs.existsSync(authDir)) {
        fs.mkdirSync(authDir, { recursive: true });
      }

      // If switching to pairing code with a phone number and not yet registered, reset stale unauthenticated creds
      if (cleanDigits && waSocket) {
        try {
          waSocket.end(undefined);
        } catch {
          // ignore
        }
        waSocket = null;
      }

      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const { version } = await fetchLatestBaileysVersion();

      if (waSocket) {
        try {
          waSocket.end(undefined);
        } catch {
          // ignore
        }
        waSocket = null;
      }

      const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['META Orion', 'Chrome', '126.0.0'],
      });
      waSocket = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('messages.upsert', ({ messages }) => {
        for (const msg of messages) {
          const jid = msg.key.remoteJid;
          if (!jid || jid === 'status@broadcast') continue;
          const text =
            msg.message?.conversation ||
            msg.message?.extendedTextMessage?.text ||
            msg.message?.imageMessage?.caption ||
            msg.message?.videoMessage?.caption ||
            '';
          if (!text.trim()) continue;
          const tsSec = Number(msg.messageTimestamp || Math.floor(Date.now() / 1000));
          pushWaMessage({
            id: msg.key.id || `${jid}-${tsSec}`,
            chatJid: jid,
            senderName: msg.pushName || jid.split('@')[0] || 'Contato',
            fromMe: Boolean(msg.key.fromMe),
            text: text.trim().slice(0, 500),
            timestamp: new Date(tsSec * 1000).toISOString(),
          });
        }
      });

      await new Promise<void>((resolve) => {
        let settled = false;
        let pairingRequested = false;
        const finish = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        const timer = setTimeout(finish, 9000);

        sock.ev.on('connection.update', async (update) => {
          const { connection, lastDisconnect, qr } = update;

          if (qr) {
            if (cleanDigits && !state.creds.registered && !pairingRequested) {
              pairingRequested = true;
              try {
                const code = await sock.requestPairingCode(cleanDigits);
                waPairingCode = code;
                waQrDataUrl = null;
                waStatus = 'qr';
                waError = null;
              } catch (err) {
                waError =
                  err instanceof Error
                    ? `Falha ao gerar código para +${cleanDigits}: ${err.message}`
                    : 'Falha ao gerar código de pareamento.';
              }
              clearTimeout(timer);
              finish();
              return;
            }

            try {
              waQrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 1 });
              waStatus = 'qr';
              waError = null;
            } catch {
              waError = 'Falha ao gerar imagem do QR Code.';
            }
            clearTimeout(timer);
            finish();
          }

          if (connection === 'open') {
            waStatus = 'connected';
            waQrDataUrl = null;
            waPairingCode = null;
            waError = null;
            const rawId = sock.user?.id || '';
            waPhoneNumber = rawId.split(':')[0]?.split('@')[0] || null;
            waName = sock.user?.name || null;
            clearTimeout(timer);
            finish();
          } else if (connection === 'close') {
            const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })
              ?.output?.statusCode;
            const loggedOut = statusCode === DisconnectReason.loggedOut;
            if (loggedOut) {
              waStatus = 'disconnected';
              waQrDataUrl = null;
              waPairingCode = null;
              waPhoneNumber = null;
              waName = null;
              waSocket = null;
              clearWhatsAppAuthDir(authDir);
            } else if (waStatus !== 'qr') {
              waStatus = 'disconnected';
              waError = 'Conexão com WhatsApp encerrada. Tente reconectar.';
            }
            clearTimeout(timer);
            finish();
          }
        });
      });

      return getWhatsAppStatus();
    } catch (err) {
      waStatus = 'disconnected';
      waError = err instanceof Error ? err.message : 'Erro ao iniciar sessão do WhatsApp.';
      return getWhatsAppStatus();
    } finally {
      waConnectingPromise = null;
    }
  })();

  return waConnectingPromise;
}

export async function disconnectWhatsAppSocket(): Promise<void> {
  if (waSocket) {
    try {
      await waSocket.logout();
    } catch {
      try {
        waSocket.end(undefined);
      } catch {
        // ignore
      }
    }
    waSocket = null;
  }
  waStatus = 'disconnected';
  waQrDataUrl = null;
  waPairingCode = null;
  waPhoneNumber = null;
  waName = null;
  waError = null;
  waMessages.length = 0;
  clearWhatsAppAuthDir();
}

export async function sendWhatsAppText(to: string, text: string): Promise<void> {
  if (!waSocket || waStatus !== 'connected') {
    throw new Error('WhatsApp não está conectado. Escaneie o QR Code primeiro.');
  }
  const cleanText = text.trim();
  if (!cleanText) {
    throw new Error('A mensagem está vazia.');
  }

  let targetJid = to.trim();
  if (!targetJid.includes('@')) {
    const digits = targetJid.replace(/\D/g, '');
    if (!digits) {
      throw new Error('Número de WhatsApp inválido.');
    }
    targetJid = `${digits}@s.whatsapp.net`;
  }

  await waSocket.sendMessage(targetJid, { text: cleanText });
  pushWaMessage({
    id: `out-${Date.now().toString(36)}`,
    chatJid: targetJid,
    senderName: 'Você (via Orion)',
    fromMe: true,
    text: cleanText.slice(0, 500),
    timestamp: new Date().toISOString(),
  });
}

export function tryRestoreWhatsAppOnBoot(): void {
  const credsPath = path.join(getWhatsAppAuthDir(), 'creds.json');
  if (fs.existsSync(credsPath)) {
    void connectWhatsAppSocket();
  }
}
