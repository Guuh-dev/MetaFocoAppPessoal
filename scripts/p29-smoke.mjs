#!/usr/bin/env node
/**
 * META 3.0 P29 staging smoke test (public endpoints only; no secrets required).
 *
 * Usage:
 *   node scripts/p29-smoke.mjs --base-url https://meta-v3-staging.onrender.com
 *   node scripts/p29-smoke.mjs --base-url https://meta-v3-staging.onrender.com --origin https://meta-v3-staging.onrender.com --json
 *
 * Local self-test only:
 *   node scripts/p29-smoke.mjs --base-url http://127.0.0.1:4406 --allow-http-loopback --expect-auth-mode api_key
 *
 * Refuses the production Render host unless --allow-production is explicitly supplied
 * (never recommended). It never reads or prints API keys, cookies, or database URLs.
 */
const PRODUCTION_RENDER_HOST = 'metafocoapppessoal.onrender.com';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function parseArgs(argv) {
  const options = {
    baseUrl: (process.env.META_STAGING_URL || '').trim(),
    origin: '',
    expectAuthMode: 'owner_session',
    allowHttpLoopback: false,
    allowProduction: false,
    json: false,
    timeoutMs: 15000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base-url' && argv[i + 1]) options.baseUrl = argv[++i];
    else if (arg === '--origin' && argv[i + 1]) options.origin = argv[++i];
    else if (arg === '--expect-auth-mode' && argv[i + 1]) options.expectAuthMode = argv[++i];
    else if (arg === '--timeout-ms' && argv[i + 1]) options.timeoutMs = Number(argv[++i]);
    else if (arg === '--allow-http-loopback') options.allowHttpLoopback = true;
    else if (arg === '--allow-production') options.allowProduction = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/p29-smoke.mjs --base-url <url> [--origin <url>] [--expect-auth-mode owner_session|api_key|any] [--json]');
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return options;
}

function normalizeBaseUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('A valid --base-url (or META_STAGING_URL) is required.');
  }
  if (parsed.username || parsed.password) throw new Error('Base URL must not contain credentials.');
  if (parsed.search || parsed.hash) throw new Error('Base URL must not contain query string or fragment.');
  return parsed;
}

const options = parseArgs(process.argv.slice(2));
let target;
try {
  target = normalizeBaseUrl(options.baseUrl);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
const baseUrl = target.origin;
const results = [];
const record = (name, status, detail = '') => {
  results.push({ name, status, detail });
  if (!options.json) console.log(`[${status}] ${name}${detail ? ` — ${String(detail).slice(0, 240)}` : ''}`);
};
const timeout = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 15000;

async function request(pathname, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeout}ms`)), timeout);
  try {
    const response = await fetch(`${baseUrl}${pathname}`, { redirect: 'manual', signal: controller.signal, ...init });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text };
  } finally {
    clearTimeout(timer);
  }
}

// ---- Target safety ----
const hostLower = target.hostname.toLowerCase();
const loopback = LOOPBACK_HOSTS.has(hostLower);
const safeProtocol = target.protocol === 'https:' || (options.allowHttpLoopback && target.protocol === 'http:' && loopback);
const safeHost = hostLower !== PRODUCTION_RENDER_HOST || options.allowProduction;
record('Alvo de staging válido (HTTPS e fora de produção)', safeProtocol && safeHost ? 'PASS' : 'FAIL', `${baseUrl}${loopback ? ' (loopback self-test)' : ''}`);

if (!safeProtocol || !safeHost) {
  const failed = results.some((item) => item.status === 'FAIL');
  if (options.json) console.log(JSON.stringify({ baseUrl, startedAt: new Date().toISOString(), results, ok: !failed }, null, 2));
  process.exit(failed ? 1 : 0);
}

const startedAt = new Date().toISOString();
try {
  // ---- Health ----
  let health = null;
  try {
    const response = await request('/api/health');
    health = JSON.parse(response.text);
    record('GET /api/health responde 200 com JSON', response.status === 200 && health?.ok === true ? 'PASS' : 'FAIL', `HTTP ${response.status}`);
    record('Health confirma PostgreSQL V3/MCP e autenticação obrigatória', health?.v3PostgresStorage === 'postgres' && health?.mcpStorage === 'postgres' && health?.authRequired === true ? 'PASS' : 'FAIL', JSON.stringify({ v3PostgresStorage: health?.v3PostgresStorage, mcpStorage: health?.mcpStorage, authRequired: health?.authRequired, version: health?.version }));
    record('Health reporta versão 2.0.0', health?.version === '2.0.0' ? 'PASS' : 'FAIL', String(health?.version));
  } catch (error) {
    record('GET /api/health responde 200 com JSON', 'FAIL', error.message);
  }

  try {
    const response = await request('/healthz');
    const parsed = JSON.parse(response.text);
    record('GET /healthz responde 200 e ok', response.status === 200 && parsed?.ok === true ? 'PASS' : 'FAIL', `HTTP ${response.status}`);
  } catch (error) {
    record('GET /healthz responde 200 e ok', 'FAIL', error.message);
  }

  // ---- Shell / PWA ----
  try {
    const response = await request('/');
    const html = response.text;
    const hasMount = /<div id="root">/.test(html);
    const hasManifest = /rel="manifest"/i.test(html);
    record('App shell servido com mount e manifest', response.status === 200 && hasMount && hasManifest ? 'PASS' : 'FAIL', `HTTP ${response.status}; mount=${hasMount}; manifest=${hasManifest}`);
  } catch (error) {
    record('App shell servido com mount e manifest', 'FAIL', error.message);
  }
  try {
    const response = await request('/manifest.webmanifest');
    const manifest = JSON.parse(response.text);
    record('Manifest PWA disponível (standalone)', response.status === 200 && manifest?.display === 'standalone' && manifest?.name ? 'PASS' : 'FAIL', JSON.stringify({ name: manifest?.name, display: manifest?.display, icons: manifest?.icons?.length ?? 0 }));
  } catch (error) {
    record('Manifest PWA disponível (standalone)', 'FAIL', error.message);
  }
  try {
    const response = await request('/sw.js');
    record('Service Worker servido', response.status === 200 && response.text.length > 100 ? 'PASS' : 'FAIL', `HTTP ${response.status}; ${response.text.length} chars`);
  } catch (error) {
    record('Service Worker servido', 'FAIL', error.message);
  }

  // ---- Session config and unauthenticated denial ----
  let authMode = null;
  try {
    const response = await request('/api/auth/session/config');
    const config = JSON.parse(response.text);
    authMode = config?.authMode || null;
    const expected = options.expectAuthMode === 'any' || authMode === options.expectAuthMode;
    const ownerReady = options.expectAuthMode !== 'owner_session' || config?.ownerSessionConfigured === true;
    record('Configuração pública de autenticação coerente com staging', response.status === 200 && config?.ok === true && expected && ownerReady ? 'PASS' : 'FAIL', JSON.stringify({ authMode, ownerSessionConfigured: config?.ownerSessionConfigured ?? false }));
  } catch (error) {
    record('Configuração pública de autenticação coerente com staging', 'FAIL', error.message);
  }

  try {
    const response = await request('/api/mcp/capabilities');
    record('Rota protegida recusa acesso sem credencial (401)', response.status === 401 ? 'PASS' : 'FAIL', `HTTP ${response.status}`);
  } catch (error) {
    record('Rota protegida recusa acesso sem credencial (401)', 'FAIL', error.message);
  }

  // ---- CORS: same staging origin allowed with credentials; hostile origin gets no CORS grant ----
  try {
    const allowedOrigin = (options.origin || baseUrl).replace(/\/+$/, '');
    const allowed = await request('/api/mcp/capabilities', {
      method: 'OPTIONS',
      headers: { Origin: allowedOrigin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    const allowOrigin = allowed.headers.get('access-control-allow-origin');
    const allowCredentials = allowed.headers.get('access-control-allow-credentials');
    record('CORS permite origem de staging com credenciais', allowed.status === 204 && allowOrigin === allowedOrigin && allowCredentials === 'true' ? 'PASS' : 'FAIL', `HTTP ${allowed.status}; allowOrigin=${allowOrigin === allowedOrigin}; credentials=${allowCredentials}`);
  } catch (error) {
    record('CORS permite origem de staging com credenciais', 'FAIL', error.message);
  }
  try {
    const denied = await request('/api/mcp/capabilities', {
      method: 'OPTIONS',
      headers: { Origin: 'https://cors-probe.invalid', 'Access-Control-Request-Method': 'POST' },
    });
    const allowOrigin = denied.headers.get('access-control-allow-origin');
    const allowCredentials = denied.headers.get('access-control-allow-credentials');
    record('CORS não concede origem não autorizada', !allowOrigin && !allowCredentials ? 'PASS' : 'FAIL', `HTTP ${denied.status}; allowOrigin=${allowOrigin || 'ausente'}; credentials=${allowCredentials || 'ausente'}`);
  } catch (error) {
    record('CORS não concede origem não autorizada', 'FAIL', error.message);
  }
} catch (error) {
  record('Smoke de staging', 'FAIL', error.message.split('\n')[0]);
}

const failed = results.filter((item) => item.status === 'FAIL');
const report = { startedAt, finishedAt: new Date().toISOString(), baseUrl, expectAuthMode: options.expectAuthMode, ok: failed.length === 0, results };
if (options.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Staging smoke: ${results.length - failed.length}/${results.length} passed`);
}
process.exit(failed.length ? 1 : 0);
