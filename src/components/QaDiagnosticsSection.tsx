import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import {
  buildApiHeaders,
  getServerConnectionConfig,
  hydrateNativeServerCredential,
  resolveApiUrl,
} from '../services/apiClient';

interface ProbeResult {
  label: string;
  url: string;
  ok: boolean;
  status: number | null;
  ms: number;
  contentType: string;
  detail: string;
}

interface DiagnosticsSnapshot {
  timestamp: string;
  origin: string;
  native: boolean;
  secureContext: boolean;
  online: boolean;
  viewport: string;
  visualViewport: string;
  dpr: number;
  webViewVersion: string;
  userAgent: string;
  backendUrl: string;
  apiKeyPresent: boolean;
  apiKeyLength: number;
  safeArea: Record<'top' | 'right' | 'bottom' | 'left', string>;
  rawSafeAreaVars: Record<'top' | 'right' | 'bottom' | 'left', string>;
  probes: ProbeResult[];
}

function safeMsg(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? 'erro desconhecido');
  return raw.replace(/\s+/g, ' ').slice(0, 220);
}

function readCssVar(name: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '0px';
  } catch {
    return '?';
  }
}

async function probe(label: string, url: string, headers?: Record<string, string>): Promise<ProbeResult> {
  const started = performance.now();
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      credentials: 'include',
      cache: 'no-store',
    });
    const ms = Math.round(performance.now() - started);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const text = await response.text().catch(() => '');
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    const detail = parsed
      ? JSON.stringify({
          ok: parsed.ok,
          error: typeof parsed.error === 'string' ? parsed.error.slice(0, 120) : undefined,
          authRequired: parsed.authRequired,
          aiConfigured: parsed.aiConfigured,
          status: parsed.status,
          hasSummary: Boolean(parsed.summary),
        })
      : `${text.slice(0, 100).replace(/\s+/g, ' ')}${text ? '…' : ''}`;
    return { label, url, ok: response.ok, status: response.status, ms, contentType, detail };
  } catch (err) {
    return {
      label,
      url,
      ok: false,
      status: null,
      ms: Math.round(performance.now() - started),
      contentType: '',
      detail: safeMsg(err),
    };
  }
}

export const QaDiagnosticsSection: React.FC = () => {
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [copied, setCopied] = useState(false);

  const run = useCallback(async () => {
    setBusy(true);
    setCopied(false);
    try {
      await hydrateNativeServerCredential().catch(() => undefined);
      const cfg = getServerConnectionConfig();
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const webViewMatch = /Chrome\/(\d+(?:\.\d+)?)/i.exec(ua);
      const vv = typeof window !== 'undefined' ? window.visualViewport : null;
      const headers = buildApiHeaders();
      const healthUrl = resolveApiUrl('/api/health');
      const v3Url = resolveApiUrl('/api/finance/summary');
      const [health, v3] = await Promise.all([
        probe('Público /api/health (sem auth)', healthUrl),
        probe('Autenticado /api/finance/summary', v3Url, headers),
      ]);
      const next: DiagnosticsSnapshot = {
        timestamp: new Date().toISOString(),
        origin: typeof window !== 'undefined' ? window.location.origin : '?',
        native: Capacitor.isNativePlatform(),
        secureContext: typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false,
        online: typeof navigator !== 'undefined' ? navigator.onLine : false,
        viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '?',
        visualViewport: vv ? `${Math.round(vv.width)}x${Math.round(vv.height)}@${Math.round(vv.offsetTop)}` : 'n/a',
        dpr: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
        webViewVersion: webViewMatch ? webViewMatch[1] : 'desconhecida',
        userAgent: ua.replace(/\s+/g, ' ').slice(0, 220),
        backendUrl: cfg.backendUrl || '(vazio)',
        apiKeyPresent: Boolean(cfg.apiKey),
        apiKeyLength: cfg.apiKey.length,
        safeArea: {
          top: readCssVar('--sat'),
          right: readCssVar('--sar'),
          bottom: readCssVar('--sab'),
          left: readCssVar('--sal'),
        },
        rawSafeAreaVars: {
          top: readCssVar('--safe-area-inset-top'),
          right: readCssVar('--safe-area-inset-right'),
          bottom: readCssVar('--safe-area-inset-bottom'),
          left: readCssVar('--safe-area-inset-left'),
        },
        probes: [health, v3],
      };
      setSnapshot(next);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void run();
  }, [run]);

  const copy = async () => {
    if (!snapshot) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  };

  const row = (label: string, value: string) => (
    <div className="flex items-start justify-between gap-3 text-[11.5px] leading-snug">
      <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="text-right break-all font-mono" style={{ color: 'var(--text-primary)' }}>{value}</span>
    </div>
  );

  return (
    <div
      data-testid="qa-diagnostics"
      className="rounded-[18px] p-4 border space-y-3"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <ShieldCheck size={18} className="shrink-0" style={{ color: 'var(--accent)' }} />
          <div className="min-w-0">
            <p className="text-[14px] font-semibold">Diagnóstico QA (debug-only)</p>
            <p className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              Dados sanitizados: sem chave, tokens ou conteúdo de conversa.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy}
            aria-label="Executar diagnóstico novamente"
            className="min-h-[40px] min-w-[40px] rounded-full inline-flex items-center justify-center border disabled:opacity-50"
            style={{ backgroundColor: 'var(--bg-card-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            <RefreshCw size={15} className={busy ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={() => void copy()}
            disabled={!snapshot}
            aria-label="Copiar diagnóstico"
            className="min-h-[40px] px-3 rounded-full inline-flex items-center gap-1.5 border text-[11.5px] font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--bg-card-soft)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <Copy size={13} /> {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>
      </div>

      {snapshot ? (
        <div className="space-y-2.5">
          <div className="rounded-[14px] p-3 space-y-1.5" style={{ backgroundColor: 'var(--bg-card-soft)' }}>
            {row('Origem WebView', snapshot.origin)}
            {row('Backend efetivo', snapshot.backendUrl)}
            {row('API key configurada', snapshot.apiKeyPresent ? `sim (${snapshot.apiKeyLength} chars)` : 'NÃO')}
            {row('Plataforma', `${snapshot.native ? 'nativa' : 'web'} · secure=${snapshot.secureContext} · online=${snapshot.online}`)}
            {row('WebView', `${snapshot.webViewVersion} · janela ${snapshot.viewport} · vv ${snapshot.visualViewport}`)}
            {row('Safe area', `T ${snapshot.safeArea.top} · R ${snapshot.safeArea.right} · B ${snapshot.safeArea.bottom} · L ${snapshot.safeArea.left}`)}
            {row('Vars Capacitor', `T ${snapshot.rawSafeAreaVars.top} · B ${snapshot.rawSafeAreaVars.bottom}`)}
          </div>

          {snapshot.probes.map((p) => (
            <div
              key={p.label}
              className="rounded-[14px] p-3 space-y-1 border"
              style={{ backgroundColor: 'var(--bg-card-soft)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold flex items-center gap-1.5">
                  <Activity size={13} style={{ color: p.ok ? 'var(--accent)' : 'var(--pastel-rose-fg)' }} />
                  {p.label}
                </span>
                <span
                  className="text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: p.ok ? 'var(--accent-soft)' : 'var(--pastel-rose-bg)',
                    color: p.ok ? 'var(--accent)' : 'var(--pastel-rose-fg)',
                  }}
                >
                  {p.status === null ? 'REDE' : `HTTP ${p.status}`} · {p.ms}ms
                </span>
              </div>
              <p className="text-[11px] font-mono break-all" style={{ color: 'var(--text-muted)' }}>{p.url}</p>
              <p className="text-[11.5px] leading-snug break-words" style={{ color: 'var(--text-secondary)' }}>
                {p.detail || '(sem corpo)'}
              </p>
            </div>
          ))}
          <p className="text-[10.5px] font-mono break-all" style={{ color: 'var(--text-muted)' }}>
            {snapshot.timestamp} · {snapshot.userAgent}
          </p>
        </div>
      ) : (
        <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>Coletando diagnóstico…</p>
      )}
    </div>
  );
};
