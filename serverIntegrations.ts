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

export interface WhatsAppContactItem {
  jid: string;
  name: string;
}

export interface WhatsAppStatusSnapshot {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl: string | null;
  pairingCode: string | null;
  phoneNumber: string | null;
  name: string | null;
  error: string | null;
  recentMessages: WhatsAppMessageItem[];
  knownContacts?: WhatsAppContactItem[];
}

let waSocket: WASocket | null = null;
let waStatus: WhatsAppStatusSnapshot['status'] = 'disconnected';
let waQrDataUrl: string | null = null;
let waPairingCode: string | null = null;
let waPhoneNumber: string | null = null;
let waName: string | null = null;
let waError: string | null = null;
let waConnectingPromise: Promise<WhatsAppStatusSnapshot> | null = null;
let waReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let waReconnectAttempts = 0;
const waMessages: WhatsAppMessageItem[] = [];
const waContacts = new Map<string, string>(); // jid -> display name

function clearReconnectTimer(): void {
  if (waReconnectTimer) {
    clearTimeout(waReconnectTimer);
    waReconnectTimer = null;
  }
}

function upsertWaContact(jid?: string | null, name?: string | null): void {
  if (!jid || jid === 'status@broadcast' || !name) return;
  const cleanName = name.trim();
  if (!cleanName || cleanName === jid.split('@')[0]) return;
  waContacts.set(jid, cleanName.slice(0, 80));
  if (waContacts.size > 300) {
    const firstKey = waContacts.keys().next().value;
    if (firstKey) waContacts.delete(firstKey);
  }
}

function extractWaMessageText(msg: {
  message?: {
    conversation?: string | null;
    extendedTextMessage?: { text?: string | null } | null;
    imageMessage?: { caption?: string | null } | null;
    videoMessage?: { caption?: string | null } | null;
    documentWithCaptionMessage?: { message?: { documentMessage?: { caption?: string | null } | null } | null } | null;
  } | null;
}): string {
  return (
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    msg.message?.imageMessage?.caption ||
    msg.message?.videoMessage?.caption ||
    msg.message?.documentWithCaptionMessage?.message?.documentMessage?.caption ||
    ''
  );
}

function pushWaMessage(item: WhatsAppMessageItem): void {
  if (!item.text.trim()) return;
  if (waMessages.some((m) => m.id === item.id)) return;
  waMessages.push(item);
  waMessages.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  if (waMessages.length > 60) {
    waMessages.length = 60;
  }
}

export function getWhatsAppStatus(): WhatsAppStatusSnapshot {
  const knownContacts: WhatsAppContactItem[] = Array.from(waContacts.entries())
    .slice(-25)
    .map(([jid, name]) => ({ jid, name }));
  return {
    status: waStatus,
    qrDataUrl: waQrDataUrl,
    pairingCode: waPairingCode,
    phoneNumber: waPhoneNumber,
    name: waName,
    error: waError,
    recentMessages: [...waMessages],
    knownContacts,
  };
}

export function getWhatsAppMessages(): WhatsAppMessageItem[] {
  return [...waMessages];
}

export async function connectWhatsAppSocket(
  phoneNumber?: string,
  options?: { isReconnect?: boolean },
): Promise<WhatsAppStatusSnapshot> {
  if (waStatus === 'connected' && waSocket) {
    return getWhatsAppStatus();
  }
  const cleanDigits = phoneNumber ? phoneNumber.replace(/\D/g, '') : '';
  const isReconnect = Boolean(options?.isReconnect);

  if (waConnectingPromise && !cleanDigits && !isReconnect) {
    return waConnectingPromise;
  }

  clearReconnectTimer();

  waConnectingPromise = (async () => {
    try {
      waStatus = 'connecting';
      waError = null;
      if (!isReconnect) {
        waPairingCode = null;
        waQrDataUrl = null;
      }

      const authDir = getWhatsAppAuthDir();
      if (!fs.existsSync(authDir)) {
        fs.mkdirSync(authDir, { recursive: true });
      }

      if (waSocket) {
        try {
          waSocket.end(undefined);
        } catch {
          // ignore
        }
        waSocket = null;
      }

      // If starting a fresh pairing code/QR attempt while unregistered, reset partial Noise keys
      if (!isReconnect) {
        const credsPath = path.join(authDir, 'creds.json');
        if (fs.existsSync(credsPath)) {
          try {
            const rawCreds = JSON.parse(fs.readFileSync(credsPath, 'utf8')) as {
              registered?: boolean;
            };
            if (!rawCreds?.registered) {
              clearWhatsAppAuthDir(authDir);
            }
          } catch {
            clearWhatsAppAuthDir(authDir);
          }
        }
      }

      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const { version } = await fetchLatestBaileysVersion();

      const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['META Orion', 'Chrome', '126.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: false,
      });
      waSocket = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('contacts.upsert', (contacts) => {
        for (const c of contacts) {
          upsertWaContact(c.id, c.notify || c.name || c.verifiedName);
        }
      });

      sock.ev.on('contacts.update', (updates) => {
        for (const c of updates) {
          upsertWaContact(c.id, c.notify || c.name || c.verifiedName);
        }
      });

      sock.ev.on('chats.upsert', (chats) => {
        for (const ch of chats) {
          upsertWaContact(ch.id, ch.name);
        }
      });

      const recordWaMessages = (incoming: Parameters<typeof extractWaMessageText>[0] extends never ? never : any[]) => {
        for (const msg of incoming) {
          const jid = msg.key?.remoteJid;
          if (!jid || jid === 'status@broadcast') continue;
          const text = extractWaMessageText(msg);
          if (!text.trim()) continue;
          const tsSec = Number(msg.messageTimestamp || Math.floor(Date.now() / 1000));
          const resolvedName =
            msg.pushName || waContacts.get(jid) || jid.split('@')[0] || 'Contato';
          if (!msg.key?.fromMe && msg.pushName) upsertWaContact(jid, msg.pushName);
          pushWaMessage({
            id: msg.key?.id || `${jid}-${tsSec}`,
            chatJid: jid,
            senderName: resolvedName,
            fromMe: Boolean(msg.key?.fromMe),
            text: text.trim().slice(0, 500),
            timestamp: new Date(tsSec * 1000).toISOString(),
          });
        }
      };

      sock.ev.on('messaging-history.set', ({ contacts, chats, messages }) => {
        for (const c of contacts || []) {
          upsertWaContact(c.id, c.notify || c.name || c.verifiedName);
        }
        for (const ch of chats || []) {
          upsertWaContact(ch.id, ch.name);
        }
        recordWaMessages((messages || []).slice(-40));
      });

      sock.ev.on('messages.upsert', ({ messages }) => {
        recordWaMessages(messages);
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
        const timer = setTimeout(finish, 12000);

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
            waReconnectAttempts = 0;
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
            const loggedOut =
              statusCode === DisconnectReason.loggedOut ||
              statusCode === DisconnectReason.forbidden;

            if (loggedOut) {
              waReconnectAttempts = 0;
              waStatus = 'disconnected';
              waQrDataUrl = null;
              waPairingCode = null;
              waPhoneNumber = null;
              waName = null;
              waSocket = null;
              clearWhatsAppAuthDir(authDir);
            } else {
              // Baileys ALWAYS triggers DisconnectReason.restartRequired (515) right after QR/pairing code scan!
              const hasRegisteredCreds =
                fs.existsSync(path.join(authDir, 'creds.json')) &&
                (() => {
                  try {
                    return Boolean(
                      JSON.parse(fs.readFileSync(path.join(authDir, 'creds.json'), 'utf8'))
                        ?.registered,
                    );
                  } catch {
                    return false;
                  }
                })();
              const shouldAutoReconnect =
                statusCode === DisconnectReason.restartRequired ||
                hasRegisteredCreds ||
                (waReconnectAttempts < 3 && statusCode !== DisconnectReason.connectionReplaced);

              if (shouldAutoReconnect && waReconnectAttempts < 4) {
                waReconnectAttempts += 1;
                waStatus = 'connecting';
                waQrDataUrl = null;
                waPairingCode = null;
                waError = null;
                waSocket = null;
                clearReconnectTimer();
                waReconnectTimer = setTimeout(() => {
                  void connectWhatsAppSocket(undefined, { isReconnect: true });
                }, 800);
              } else if (waStatus !== 'qr') {
                waStatus = 'disconnected';
                waError = 'Conexão com WhatsApp encerrada. Tente reconectar.';
              }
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
  clearReconnectTimer();
  waReconnectAttempts = 0;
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
  waContacts.clear();
  clearWhatsAppAuthDir();
}

function normalizeWaKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function resolveWhatsAppTargetJid(to: string): string | null {
  const raw = to.trim();
  if (!raw) return null;
  if (raw.includes('@')) return raw;

  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 8) {
    return `${digits}@s.whatsapp.net`;
  }

  const normTarget = normalizeWaKey(raw);
  for (const [jid, name] of waContacts.entries()) {
    const normName = normalizeWaKey(name);
    if (normName === normTarget || normName.includes(normTarget) || normTarget.includes(normName)) {
      return jid;
    }
  }

  for (const msg of waMessages) {
    const normSender = normalizeWaKey(msg.senderName);
    if (normSender && (normSender === normTarget || normSender.includes(normTarget))) {
      return msg.chatJid;
    }
  }

  return null;
}

export async function sendWhatsAppText(to: string, text: string): Promise<void> {
  if (!waSocket || waStatus !== 'connected') {
    throw new Error('WhatsApp não está conectado. Conecte em Aparelhos Conectados primeiro.');
  }
  const cleanText = text.trim();
  if (!cleanText) {
    throw new Error('A mensagem está vazia.');
  }

  const targetJid = resolveWhatsAppTargetJid(to);
  if (!targetJid) {
    throw new Error(
      `Contato ou número "${to}" não encontrado. Informe o número com DDI+DDD (ex: 5511999999999).`,
    );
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
    void connectWhatsAppSocket(undefined, { isReconnect: true });
  }
}

const HIGH_AUTHORITY_DOMAINS = [
  'docs.docker.com',
  'docs.github.com',
  'developer.mozilla.org',
  'react.dev',
  'postgresql.org',
  'roadmap.sh',
  'kubernetes.io',
  'nodejs.org',
  'typescriptlang.org',
  'stackoverflow.com',
  'en.wikipedia.org',
  'pt.wikipedia.org',
];

const AUTHORITATIVE_TECH_REFERENCES: Array<{
  pattern: RegExp;
  title: string;
  url: string;
  snippet: string;
}> = [
  {
    pattern: /\bdocker\b/i,
    title: 'Docker Official Documentation — Containers, Dockerfile & Compose',
    url: 'https://docs.docker.com/get-started/',
    snippet: 'Guias oficiais de imagens, multi-stage builds, Docker Compose, volumes, redes e boas práticas de produção.',
  },
  {
    pattern: /\b(ci\/?cd|github\s*actions|pipeline|deploy\s*automatizado)\b/i,
    title: 'GitHub Actions Documentation — CI/CD Workflows & Automation',
    url: 'https://docs.github.com/en/actions',
    snippet: 'Documentação oficial para workflows de CI/CD, testes automatizados, cache de dependências, secrets e deploy contínuo.',
  },
  {
    pattern: /\b(api|rest|restful|oauth2?|jwt|http)\b/i,
    title: 'MDN Web Docs — HTTP & REST API Guides',
    url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP',
    snippet: 'Referência oficial sobre verbos HTTP, status codes, headers, CORS, autenticação e segurança em APIs.',
  },
  {
    pattern: /\b(sql|postgres|postgresql|banco\s+de\s+dados)\b/i,
    title: 'PostgreSQL Official Documentation — Queries, Indexes & Modeling',
    url: 'https://www.postgresql.org/docs/current/',
    snippet: 'Documentação oficial sobre modelagem relacional, índices, EXPLAIN ANALYZE e otimização de consultas SQL.',
  },
  {
    pattern: /\b(react|hooks|frontend)\b/i,
    title: 'React Official Documentation',
    url: 'https://react.dev/learn',
    snippet: 'Documentação oficial do React com padrões modernos de componentes, hooks, estado e performance.',
  },
  {
    pattern: /\b(typescript|ts)\b/i,
    title: 'TypeScript Handbook — Official Docs',
    url: 'https://www.typescriptlang.org/docs/handbook/intro.html',
    snippet: 'Guia oficial de tipagem estática, generics, narrowing e boas práticas em TypeScript.',
  },
  {
    pattern: /\b(kubernetes|k8s)\b/i,
    title: 'Kubernetes Official Documentation',
    url: 'https://kubernetes.io/docs/home/',
    snippet: 'Referência oficial para pods, deployments, services, ingress e orquestração de containers.',
  },
  {
    pattern: /\b(roadmap|trilha|carreira|plano\s+de\s+estudo)\b/i,
    title: 'roadmap.sh — Developer Roadmaps & Study Paths',
    url: 'https://roadmap.sh/',
    snippet: 'Trilhas atualizadas de engenharia de software, backend, frontend, DevOps e arquitetura.',
  },
];

export function buildOrionSearchQueries(userText: string): string[] {
  const clean = (userText || '').trim();
  if (!clean) return [];

  const searchText = clean.normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const stripped = searchText
    .replace(/^\s*(?:por favor\s+)?(?:me\s+)?(?:sugere|sugira|recomenda|recomende|monta|monte|cria|crie|faz|faca|quero)\b/gi, ' ')
    .replace(/\b(?:plano|roteiro|trilha|blocos?\s+de\s+estudo|dicas?|ideias?)\b/gi, ' ')
    .replace(/\b(?:um|uma|uns|umas|\d+)\s+blocos?\b/gi, ' ')
    .replace(
      /\b(?:pra|para)\s+(?:hoje|amanha|amanhã|depois\s+de\s+amanha|depois\s+de\s+amanhã|esta\s+semana|essa\s+semana)\b/gi,
      ' ',
    )
    .replace(/\b(?:de\s+manha|de\s+manhã|de\s+tarde|a\s+tarde|à\s+tarde|de\s+noite|a\s+noite|à\s+noite|por\s+favor)\b/gi, ' ')
    .replace(/\b(?:estudando|estudar|estude|aprendendo|aprender)\b/gi, ' ')
    .replace(/\b(?:no\s+app|no\s+meta)\b/gi, ' ')
    .replace(/\b(?:de|do|da|dos|das|no|na|nos|nas|e|o|a|os|as|um|uma|uns|umas)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bpostgres\b/gi, 'PostgreSQL');

  const coreTopic = stripped.length >= 3 ? stripped : searchText;
  return [coreTopic];
}

export function shouldTriggerOrionWebSearch(userText: string, mode?: string): boolean {
  const clean = (userText || '').trim();
  if (!clean) return false;
  if (
    /\b(google\s*calendar|calend[aá]rio|gmail|e-?mail|whatsapp|\bwpp\b|\bzap\b)\b/i.test(
      clean,
    )
  ) {
    return false;
  }
  // Pure personal routine CRUD commands without advisory/study/research intent should not search the web
  const isPureRoutineCrud =
    /\b(exclua|excluir|apague|apagar|limpe|limpar|remova|remover|deduplique|muda\s+os|cria\s+os|conclui\s+as|marca\s+como)\b/i.test(
      clean,
    ) &&
    !/\b(suger\w*|sugest\w*|pesquis\w*|busqu\w*|estud\w*|roteir\w*|boas\s+praticas|melhores\s+praticas|como\s+funciona)\b/i.test(
      clean,
    );
  if (isPureRoutineCrud) {
    return false;
  }
  if (mode === 'professor') {
    return clean.length >= 12;
  }
  return /\b(pesquis\w*|busqu\w*|procur\w*|google|internet|not[ií]cia|atualizad[oa]|pre[cç]o|cota[cç][aã]o|quem\s+[eé]|o\s+que\s+[eé]|como\s+funciona|quando\s+foi|vers[aã]o\s+mais\s+recente|expliqu\w*|ensin\w*|estud\w*|resumo\s+sobre|diferen[cç]a\s+entre|tutorial|suger\w*|sugest\w*|recomen\w*|roteir\w*|roadmap|trilha|boas\s+pr[aá]ticas|melhores\s+pr[aá]ticas|arquitetura|stack|compara\w*|documenta[cç][aã]o|ferramenta\w*|docker|ci\/?cd|kubernetes|api|sql|react|typescript|node|python|devops|cloud|2025|2026)\b/i.test(
    clean,
  );
}

export const shouldTriggerWebSearch = shouldTriggerOrionWebSearch;

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function getDomainAuthorityScore(url: string): number {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    const idx = HIGH_AUTHORITY_DOMAINS.findIndex(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    );
    return idx >= 0 ? HIGH_AUTHORITY_DOMAINS.length - idx + 10 : 1;
  } catch {
    return 0;
  }
}

export interface WebSearchRunStatus {
  results: WebSearchResult[];
  externalAvailable: boolean;
  timedOut: boolean;
}

export const ORION_WEB_SEARCH_TIMEOUT_MS = 1_500;
export const ORION_WEB_SEARCH_CACHE_TTL_MS = 15 * 60 * 1_000;
const ORION_WEB_SEARCH_CACHE_MAX_ENTRIES = 100;
const orionWebSearchCache = new Map<
  string,
  { expiresAt: number; status: WebSearchRunStatus }
>();

export function clearOrionWebSearchCache(): void {
  orionWebSearchCache.clear();
}

function cloneWebSearchStatus(status: WebSearchRunStatus): WebSearchRunStatus {
  return { ...status, results: status.results.map((result) => ({ ...result })) };
}

function cacheWebSearchStatus(cacheKey: string, status: WebSearchRunStatus): void {
  if (orionWebSearchCache.size >= ORION_WEB_SEARCH_CACHE_MAX_ENTRIES) {
    const oldestKey = orionWebSearchCache.keys().next().value;
    if (oldestKey) orionWebSearchCache.delete(oldestKey);
  }
  orionWebSearchCache.set(cacheKey, {
    expiresAt: Date.now() + ORION_WEB_SEARCH_CACHE_TTL_MS,
    status: cloneWebSearchStatus(status),
  });
}

export async function runFreeWebSearchWithStatus(
  query: string,
  maxResults = 6,
  timeoutMs = ORION_WEB_SEARCH_TIMEOUT_MS,
): Promise<WebSearchRunStatus> {
  const queries = buildOrionSearchQueries(query);
  const cleanQuery = queries[0] || query.trim();
  if (!cleanQuery) return { results: [], externalAvailable: true, timedOut: false };
  const limit = Math.max(1, Math.min(10, maxResults));
  const cacheKey = `${cleanQuery.toLocaleLowerCase()}|${limit}`;
  const cached = orionWebSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cloneWebSearchStatus(cached.status);
  if (cached) orionWebSearchCache.delete(cacheKey);

  const results: WebSearchResult[] = [];
  const pushUnique = (item: WebSearchResult) => {
    if (!item.url || !item.title) return;
    if (results.some((r) => r.url === item.url)) return;
    results.push(item);
  };

  // Seed with matching official authoritative documentation references
  for (const ref of AUTHORITATIVE_TECH_REFERENCES) {
    if (ref.pattern.test(query) || ref.pattern.test(cleanQuery)) {
      pushUnique({ title: ref.title, url: ref.url, snippet: ref.snippet });
    }
  }

  if (results.length > 0) {
    const status: WebSearchRunStatus = {
      results: results.slice(0, limit),
      externalAvailable: false,
      timedOut: false,
    };
    cacheWebSearchStatus(cacheKey, status);
    return status;
  }

  const budgetMs = Math.max(1, Math.min(ORION_WEB_SEARCH_TIMEOUT_MS, timeoutMs));
  const controller = new AbortController();
  let didTimeout = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`;
    const wikiUrls = [
      `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&srlimit=${limit}&format=json&utf8=1`,
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&srlimit=${limit}&format=json&utf8=1`,
    ];
    const externalRequests = [
      fetch(ddgUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }).then(async (response) => ({
        ok: response.ok,
        data: response.ok ? await response.json() : null,
      })),
      ...wikiUrls.map((url) =>
        fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'METAFocoApp/1.0 (https://metafocoapppessoal.onrender.com)' },
        }).then(async (response) => ({
          ok: response.ok,
          data: response.ok ? await response.json() : null,
        })),
      ),
    ];
    const timeoutResult = new Promise<null>((resolve) => {
      timeout = setTimeout(() => {
        didTimeout = true;
        controller.abort();
        resolve(null);
      }, budgetMs);
    });
    const settledResults = await Promise.race([
      Promise.allSettled(externalRequests),
      timeoutResult,
    ]);
    const settled = settledResults || [];
    const externalAvailable = settled.some(
      (result) => result.status === 'fulfilled' && result.value.ok,
    );

    const ddgResult = settled[0];
    if (ddgResult?.status === 'fulfilled' && ddgResult.value.ok) {
      const ddg = ddgResult.value.data as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{
          Text?: string;
          FirstURL?: string;
          Topics?: Array<{ Text?: string; FirstURL?: string }>;
        }>;
      } | null;

      if (ddg?.AbstractText && ddg?.AbstractURL) {
        pushUnique({
          title: ddg.Heading || cleanQuery,
          url: ddg.AbstractURL,
          snippet: ddg.AbstractText.slice(0, 260),
        });
      }

      for (const topic of ddg?.RelatedTopics || []) {
        if (results.length >= limit + 4) break;
        if (topic.FirstURL && topic.Text) {
          pushUnique({
            title: topic.Text.split(' - ')[0]?.slice(0, 90) || cleanQuery,
            url: topic.FirstURL,
            snippet: topic.Text.slice(0, 240),
          });
        } else if (Array.isArray(topic.Topics)) {
          for (const sub of topic.Topics) {
            if (results.length >= limit + 4) break;
            if (sub.FirstURL && sub.Text) {
              pushUnique({
                title: sub.Text.split(' - ')[0]?.slice(0, 90) || cleanQuery,
                url: sub.FirstURL,
                snippet: sub.Text.slice(0, 240),
              });
            }
          }
        }
      }
    }

    for (let wIdx = 0; wIdx < 2; wIdx++) {
      const wikiResult = settled[wIdx + 1];
      if (wikiResult?.status !== 'fulfilled' || !wikiResult.value.ok) continue;
      const lang = wIdx === 0 ? 'pt' : 'en';
      const wikiJson = wikiResult.value.data as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      } | null;
      for (const entry of wikiJson?.query?.search || []) {
        if (results.length >= limit + 4) break;
        if (!entry.title) continue;
        const url = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(entry.title.replace(/\s+/g, '_'))}`;
        pushUnique({
          title: entry.title,
          url,
          snippet: stripHtmlTags(entry.snippet || '').slice(0, 240) || entry.title,
        });
      }
    }

    const status: WebSearchRunStatus = {
      results: results
        .sort((a, b) => getDomainAuthorityScore(b.url) - getDomainAuthorityScore(a.url))
        .slice(0, limit),
      externalAvailable,
      timedOut: didTimeout,
    };
    if (!didTimeout && externalAvailable) {
      cacheWebSearchStatus(cacheKey, status);
    }
    return status;
  } catch {
    return {
      results: results
        .sort((a, b) => getDomainAuthorityScore(b.url) - getDomainAuthorityScore(a.url))
        .slice(0, limit),
      externalAvailable: false,
      timedOut: didTimeout,
    };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export async function runFreeWebSearch(
  query: string,
  maxResults = 6,
): Promise<WebSearchResult[]> {
  const { results } = await runFreeWebSearchWithStatus(query, maxResults);
  return results;
}

