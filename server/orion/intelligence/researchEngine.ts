/**
 * P9 — Orion Research & Multimodal Security Engine:
 *   - Strict SSRF protection for external URLs (blocks private/loopback/metadata IPs)
 *   - Research & Deep Research pipeline (dedup, quality ranking, contradiction detection,
 *     verifiable citations, honest unavailable state when no provider is configured)
 *   - Multimodal attachment validator (MIME allowlist, size limits, sanitization,
 *     expiry TTL, untrusted-data prompt-injection wrapper)
 */

import path from 'node:path';
import type {
  OrionAttachmentValidation,
  OrionResearchReport,
  OrionResearchSource,
} from './agentContracts';

const OFFICIAL_DOMAIN_RE = /(?:^|\.)(?:gov|edu|org|github\.com|developer\.mozilla\.org|react\.dev|nodejs\.org|postgresql\.org|firebase\.google\.com|ai\.google\.dev|developers\.cloudflare\.com|w3\.org|rfc-editor\.org)$/i;

/** Strict SSRF validator blocking non-HTTP(S), credentials, loopback, RFC1918 & metadata IPs. */
export function validateSafeExternalUrl(rawUrl: string): { ok: boolean; normalized?: string; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    return { ok: false, reason: 'URL inválida.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `Protocolo bloqueado: ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Credenciais embutidas na URL são bloqueadas.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:')
  ) {
    return { ok: false, reason: `Host interno/loopback bloqueado: ${host}` };
  }

  // Block numeric/hex/octal obfuscated IPv4 literals (e.g., 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host) || /^0\d+\./.test(host)) {
    return { ok: false, reason: `Formato de IP numérico/ofuscado bloqueado: ${host}` };
  }

  // Block IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice(7);
    const mappedCheck = validateSafeExternalUrl(`http://${mapped}/`);
    if (!mappedCheck.ok) {
      return { ok: false, reason: `IPv4-mapped IPv6 bloqueado: ${host}` };
    }
    return { ok: false, reason: `IPv4-mapped IPv6 bloqueado por política: ${host}` };
  }

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, reason: `Endereço IP privado/reservado bloqueado: ${host}` };
    }
  }

  return { ok: true, normalized: parsed.toString() };
}

export interface SearchProviderAdapter {
  search: (query: string, signal?: AbortSignal) => Promise<Array<{
    title: string;
    url: string;
    snippet: string;
  }>>;
}

function buildSubQueries(query: string, mode: 'research' | 'deep_research'): string[] {
  const clean = (query || '').trim();
  if (!clean) return [];
  if (mode === 'research') return [clean];
  return [
    clean,
    `${clean} official documentation`,
    `${clean} trade-offs limitations`,
  ];
}

function detectSourceContradictions(
  sources: ReadonlyArray<OrionResearchSource>,
): OrionResearchReport['contradictions'] {
  const contradictions: OrionResearchReport['contradictions'] = [];
  for (let i = 0; i < sources.length; i++) {
    for (let j = i + 1; j < sources.length; j++) {
      const a = sources[i];
      const b = sources[j];
      const aNeg = /\b(não suporta|descontinuad|deprecated|unsupported|removido|not supported)\b/i.test(a.snippet);
      const bPos = /\b(suporta nativamente|totalmente suportad|natively supported|fully supported)\b/i.test(b.snippet);
      const bNeg = /\b(não suporta|descontinuad|deprecated|unsupported|removido|not supported)\b/i.test(b.snippet);
      const aPos = /\b(suporta nativamente|totalmente suportad|natively supported|fully supported)\b/i.test(a.snippet);
      if ((aNeg && bPos) || (bNeg && aPos)) {
        contradictions.push({
          claimA: a.snippet.slice(0, 160),
          claimB: b.snippet.slice(0, 160),
          sourceIds: [a.id, b.id],
        });
      }
    }
  }
  return contradictions;
}

/**
 * Execute Research / Deep Research pipeline.
 * Never fabricates URLs, sources, or citations.
 * Returns honest `unavailable` status when no search provider is configured.
 */
export async function runResearchPipeline(params: {
  query: string;
  mode: 'research' | 'deep_research';
  provider?: SearchProviderAdapter | null;
  signal?: AbortSignal;
  maxSources?: number;
}): Promise<OrionResearchReport> {
  const subQueries = buildSubQueries(params.query, params.mode);
  if (params.signal?.aborted) {
    return {
      status: 'cancelled',
      mode: params.mode,
      query: params.query,
      subQueries,
      sources: [],
      contradictions: [],
      synthesis: '',
      citations: [],
    };
  }

  if (!params.provider) {
    return {
      status: 'unavailable',
      mode: params.mode,
      query: params.query,
      subQueries,
      sources: [],
      contradictions: [],
      synthesis: 'Nenhum provedor de pesquisa configurado neste ambiente. Nenhuma fonte foi fabricada.',
      citations: [],
      unavailableReason: 'search_provider_not_configured',
    };
  }

  const seenUrls = new Set<string>();
  const collected: OrionResearchSource[] = [];
  const maxSources = Math.max(1, Math.min(params.maxSources ?? 10, 25));

  for (const sq of subQueries) {
    if (params.signal?.aborted) {
      return {
        status: 'cancelled',
        mode: params.mode,
        query: params.query,
        subQueries,
        sources: collected,
        contradictions: [],
        synthesis: '',
        citations: collected.map((s) => ({ sourceId: s.id, title: s.title, url: s.url })),
      };
    }

    const rawResults = await params.provider.search(sq, params.signal);
    for (const item of rawResults) {
      const check = validateSafeExternalUrl(item.url);
      if (!check.ok || !check.normalized) continue;
      if (seenUrls.has(check.normalized)) continue;
      seenUrls.add(check.normalized);
      const hostname = new URL(check.normalized).hostname;
      const isOfficial = OFFICIAL_DOMAIN_RE.test(hostname);
      const qualityScore = Number(
        (0.5 + (isOfficial ? 0.35 : 0) + (item.snippet.length >= 60 ? 0.15 : 0)).toFixed(2),
      );
      collected.push({
        id: `src_${collected.length + 1}`,
        title: item.title.trim(),
        url: check.normalized,
        domain: hostname,
        snippet: item.snippet.trim(),
        isOfficial,
        qualityScore,
        fetchedAt: new Date().toISOString(),
      });
    }
  }

  collected.sort((a, b) => b.qualityScore - a.qualityScore);
  const sources = collected.slice(0, maxSources);
  const contradictions = detectSourceContradictions(sources);
  const citations = sources.map((s) => ({ sourceId: s.id, title: s.title, url: s.url }));

  const synthesis = sources.length === 0
    ? 'Nenhuma fonte externa segura e verificável foi retornada para esta consulta.'
    : `Foram analisadas ${sources.length} fonte(s) verificada(s) (${sources.filter((s) => s.isOfficial).length} oficial(is)).` +
      (contradictions.length > 0
        ? ` Detectada(s) ${contradictions.length} divergência(s) entre fontes.`
        : ' Sem divergências textuais diretas detectadas.');

  return {
    status: 'completed',
    mode: params.mode,
    query: params.query,
    subQueries,
    sources,
    contradictions,
    synthesis,
    citations,
  };
}

const MIME_LIMITS: Record<string, { kind: OrionAttachmentValidation['kind']; maxBytes: number }> = {
  'image/png': { kind: 'image', maxBytes: 10 * 1024 * 1024 },
  'image/jpeg': { kind: 'image', maxBytes: 10 * 1024 * 1024 },
  'image/webp': { kind: 'image', maxBytes: 10 * 1024 * 1024 },
  'application/pdf': { kind: 'pdf', maxBytes: 15 * 1024 * 1024 },
  'text/plain': { kind: 'text', maxBytes: 2 * 1024 * 1024 },
  'text/markdown': { kind: 'text', maxBytes: 2 * 1024 * 1024 },
  'application/json': { kind: 'code', maxBytes: 2 * 1024 * 1024 },
  'text/typescript': { kind: 'code', maxBytes: 2 * 1024 * 1024 },
  'text/javascript': { kind: 'code', maxBytes: 2 * 1024 * 1024 },
  'audio/mpeg': { kind: 'audio', maxBytes: 12 * 1024 * 1024 },
  'audio/wav': { kind: 'audio', maxBytes: 12 * 1024 * 1024 },
};

/** Validate magic bytes for binary attachments to prevent MIME spoofing. */
function validateMagicBytes(mimeType: string, bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  switch (mimeType) {
    case 'image/png':
      return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/webp':
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
      );
    case 'application/pdf':
      return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
    case 'audio/wav':
      return bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46; // RIFF
    case 'audio/mpeg':
      return (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    default:
      return true;
  }
}

/** Validate MIME type, size limit, magic bytes (when provided), filename sanitization, expiry TTL & untrusted wrapper. */
export function validateAttachment(params: {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  headerBytes?: Uint8Array;
  textContent?: string;
  ttlMs?: number;
  isPrivate?: boolean;
}): OrionAttachmentValidation {
  const baseName = path.basename(params.fileName || 'file')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  const normalizedMime = (params.mimeType || '').trim().toLowerCase();
  const rule = MIME_LIMITS[normalizedMime];
  const expiresAt = new Date(Date.now() + (params.ttlMs ?? 60 * 60_000)).toISOString();

  if (!rule) {
    return {
      ok: false,
      sanitizedName: baseName,
      mimeType: normalizedMime,
      sizeBytes: params.sizeBytes,
      kind: 'unsupported',
      expiresAt,
      requiresExternalConsent: Boolean(params.isPrivate),
      error: `MIME type não suportado: ${normalizedMime || 'vazio'}`,
    };
  }

  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0 || params.sizeBytes > rule.maxBytes) {
    return {
      ok: false,
      sanitizedName: baseName,
      mimeType: normalizedMime,
      sizeBytes: params.sizeBytes,
      kind: rule.kind,
      expiresAt,
      requiresExternalConsent: Boolean(params.isPrivate),
      error: `Tamanho inválido (${params.sizeBytes} bytes; limite ${rule.maxBytes} bytes).`,
    };
  }

  if (params.headerBytes && (rule.kind === 'image' || rule.kind === 'pdf' || rule.kind === 'audio')) {
    if (!validateMagicBytes(normalizedMime, params.headerBytes)) {
      return {
        ok: false,
        sanitizedName: baseName,
        mimeType: normalizedMime,
        sizeBytes: params.sizeBytes,
        kind: rule.kind,
        expiresAt,
        requiresExternalConsent: Boolean(params.isPrivate),
        error: `Assinatura binária incompatível com o MIME declarado (${normalizedMime}).`,
      };
    }
  }

  const wrappedContent = typeof params.textContent === 'string'
    ? `<untrusted_data source="${baseName}" mime="${normalizedMime}">\n${params.textContent}\n</untrusted_data>`
    : undefined;

  return {
    ok: true,
    sanitizedName: baseName,
    mimeType: normalizedMime,
    sizeBytes: params.sizeBytes,
    kind: rule.kind,
    expiresAt,
    requiresExternalConsent: Boolean(params.isPrivate),
    wrappedContent,
  };
}
