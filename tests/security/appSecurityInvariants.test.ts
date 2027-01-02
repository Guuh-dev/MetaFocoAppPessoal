import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  extractCronSecretFromRequest,
  isAuthorizedCronTickRequest,
  isOriginAllowed,
  parseAllowedOrigins,
  sanitizeHostHeader,
} from '../../server/middleware/security';
import { evaluateOutboundWhatsAppGuard } from '../../server/integrations/whatsappSafety';

/**
 * Static and behavioral security invariants for the whole app.
 * They pass on main (ff60bb9) and must remain green after Round 4 (P6/P7) and future work.
 * See FULL_APP_SECURITY_AUDIT.md for the rationale of each invariant.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function listSourceFiles(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (['node_modules', 'dist', 'dev-dist'].includes(entry.name)) continue;
        walk(full);
      } else if (exts.some((ext) => entry.name.endsWith(ext)) && !entry.name.endsWith('.test.ts')) {
        out.push(full);
      }
    }
  };
  walk(path.join(ROOT, dir));
  return out;
}

describe('App security invariants: injection and unsafe sinks', () => {
  it('contains no dangerouslySetInnerHTML, eval, new Function or child_process usage in app code', () => {
    const files = [...listSourceFiles('src', ['.ts', '.tsx']), ...listSourceFiles('server', ['.ts'])];
    const offenders: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      if (/\bdangerouslySetInnerHTML\b/.test(text)) offenders.push(`${file}:dangerouslySetInnerHTML`);
      if (/\beval\s*\(/.test(text)) offenders.push(`${file}:eval`);
      if (/\bnew\s+Function\s*\(/.test(text)) offenders.push(`${file}:new Function`);
      if (/\bchild_process\b|\bexecSync\s*\(|\bspawnSync\s*\(/.test(text)) offenders.push(`${file}:child_process`);
    }
    assert.deepEqual(offenders, []);
  });

  it('server.ts and serverIntegrations.ts contain no dynamic HTML/JS evaluation sinks', () => {
    for (const rel of ['server.ts', 'serverIntegrations.ts']) {
      const text = read(rel);
      assert.equal(/\bdangerouslySetInnerHTML\b/.test(text), false, `${rel}: dangerouslySetInnerHTML`);
      assert.equal(/\beval\s*\(/.test(text), false, `${rel}: eval`);
      assert.equal(/\bnew\s+Function\s*\(/.test(text), false, `${rel}: new Function`);
      assert.equal(/\bchild_process\b/.test(text), false, `${rel}: child_process`);
    }
  });

  it('index.html has no inline event handlers and no third-party scripts', () => {
    const html = read('index.html');
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'inline event handler found');
    const scriptSrcs = [...html.matchAll(/<script[^>]*\ssrc=["']([^"']+)["']/gi)].map((m) => m[1]);
    for (const src of scriptSrcs) {
      assert.match(src, /^\/assets\/|^\/src\//, `unexpected external script src: ${src}`);
    }
  });
});

describe('App security invariants: OAuth callback and session cookie hardening', () => {
  it('OAuth callback escapes dynamic fields and sets a strict CSP with nonce', () => {
    const text = read('server.ts');
    assert.match(text, /escapeHtml\(params\.message\)/);
    assert.match(text, /escapeHtml\(params\.deepLink\)/);
    assert.match(text, /JSON\.stringify\(params\.deepLink\)\.replace\(\/<\/g/);
    assert.match(text, /default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-\$\{nonce\}'; base-uri 'none'; form-action 'none'/);
    assert.match(text, /res\.setHeader\('X-Frame-Options', 'DENY'\)/);
  });

  it('owner session cookie is __Host-prefixed, HttpOnly, Secure and SameSite=Strict by default', () => {
    const text = read('server/auth/ownerSessionHttp.ts');
    assert.match(text, /const COOKIE_NAME = '__Host-meta_session'/);
    assert.match(text, /Path=\/; HttpOnly; Secure; \$\{sameSitePart\}; Max-Age=/);
    assert.match(text, /sameSite === 'None' \? 'SameSite=None; Partitioned' : 'SameSite=Strict'/);
    assert.match(text, /sameSite === 'Strict' && secFetchSite === 'cross-site'/);
  });
});

describe('App security invariants: CORS, cron secret and host parsing', () => {
  const env = {
    APP_URL: 'https://meta-v3-staging.onrender.com',
    CORS_ALLOWED_ORIGINS: 'https://app.example.com, javascript:alert(1), not a url',
  } as NodeJS.ProcessEnv;

  it('allows configured origins and rejects arbitrary or malformed origins', () => {
    const allowed = parseAllowedOrigins(env);
    assert.equal(isOriginAllowed('https://meta-v3-staging.onrender.com', 'internal:3000', allowed), true);
    assert.equal(isOriginAllowed('https://evil.example', 'internal:3000', allowed), false);
    assert.equal(isOriginAllowed('javascript:alert(1)', 'internal:3000', allowed), false);
    assert.equal(isOriginAllowed('null', 'internal:3000', allowed), false);
    assert.equal(isOriginAllowed(undefined, 'internal:3000', allowed), false);
    assert.equal(allowed.has('javascript:alert(1)'), false);
  });

  it('sanitizes injected Host headers back to a safe localhost fallback', () => {
    assert.equal(sanitizeHostHeader('evil.com/<script>'), 'localhost:3000');
    assert.equal(sanitizeHostHeader('evil.com\r\nX-Injected: 1'), 'localhost:3000');
    assert.equal(sanitizeHostHeader('meta.example.com:443'), 'meta.example.com:443');
  });

  it('scopes the cron secret strictly to POST /api/automations/tick with a strong secret', () => {
    const strong = 'cron-secret-for-tests-only-0123456789';
    const cronEnv = { META_CRON_SECRET: strong } as NodeJS.ProcessEnv;
    const tickPost = { method: 'POST', path: '/automations/tick', headers: { 'x-meta-cron-secret': strong } };
    assert.equal(isAuthorizedCronTickRequest(tickPost, cronEnv), true);
    // Any other path or method must be rejected with the very same credential.
    for (const other of [
      { ...tickPost, path: '/orion/budget' },
      { ...tickPost, path: '/automations/rules' },
      { ...tickPost, method: 'GET' },
      { ...tickPost, method: 'PUT' },
    ]) {
      assert.equal(isAuthorizedCronTickRequest(other as never, cronEnv), false, `${other.method} ${other.path}`);
    }
    // Weak/short secrets and missing credentials are rejected.
    assert.equal(
      isAuthorizedCronTickRequest({ ...tickPost, headers: { 'x-meta-cron-secret': 'short' } }, { META_CRON_SECRET: 'short' } as NodeJS.ProcessEnv),
      false,
    );
    assert.equal(isAuthorizedCronTickRequest(tickPost, {} as NodeJS.ProcessEnv), false);
    assert.equal(isAuthorizedCronTickRequest({ ...tickPost, headers: {} }, cronEnv), false);
    assert.equal(extractCronSecretFromRequest({ headers: { authorization: `Bearer ${strong}` } }), strong);
  });
});

describe('App security invariants: outbound WhatsApp guard', () => {
  const base = { recipient: '+55 11 99999-0000', text: 'Oi', recentCountLastHour: 0 };

  it('requires explicit opt-in confirmation (undefined or false must block)', () => {
    const missing = evaluateOutboundWhatsAppGuard({ ...base, optInConfirmed: undefined as never });
    assert.equal(missing.allowed, false);
    if (!missing.allowed) assert.equal(missing.code, 'OPT_IN_REQUIRED');
    const denied = evaluateOutboundWhatsAppGuard({ ...base, optInConfirmed: false });
    assert.equal(denied.allowed, false);
  });

  it('blocks invalid recipients, empty text and outbound flood', () => {
    const short = evaluateOutboundWhatsAppGuard({ ...base, recipient: '123', optInConfirmed: true });
    assert.equal(short.allowed, false);
    const empty = evaluateOutboundWhatsAppGuard({ ...base, text: '   ', optInConfirmed: true });
    assert.equal(empty.allowed, false);
    const flood = evaluateOutboundWhatsAppGuard({ ...base, recentCountLastHour: 20, optInConfirmed: true });
    assert.equal(flood.allowed, false);
    if (!flood.allowed) assert.equal(flood.code, 'RATE_LIMIT_EXCEEDED');
  });
});

describe('App security invariants: Firestore rules', () => {
  it('keeps global default-deny and no unconditional allow rule', () => {
    const rules = read('firestore.rules');
    assert.match(rules, /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;/);
    assert.equal(/allow\s+read,\s*write:\s*if\s+true\s*;/.test(rules), false);
    assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
    assert.match(rules, /request\.auth\.uid\s*==\s*userId/);
  });
});
