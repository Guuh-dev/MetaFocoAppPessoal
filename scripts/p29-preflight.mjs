#!/usr/bin/env node
/**
 * META 3.0 P29 Environment & Integration Preflight Checker.
 * Local, zero-secret, Windows-portable diagnostics.
 * NEVER prints any secret value — only variable names, states, and safe format diagnostics.
 *
 * Allowed states: ausente | configurado | inválido | validado | indisponível
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

const PRODUCTION_RENDER_HOST = 'metafocoapppessoal.onrender.com';
const SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;
const PLACEHOLDER_RE = /^<.*>$|^SET_IN_|^YOUR_|^REPLACE_ME/i;

function readNonEmpty(env, key) {
  const raw = env[key];
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return trimmed;
}

function parseOrionEnabledFlag(env) {
  const raw = readNonEmpty(env, 'ORION_ENABLED').toLowerCase();
  if (!raw) return 'unspecified';
  if (['false', '0', 'off', 'disabled', 'disable', 'no'].includes(raw)) return 'disabled';
  if (['true', '1', 'on', 'enabled', 'enable', 'yes'].includes(raw)) return 'enabled';
  return 'invalid';
}

function isPlaceholder(value) {
  return PLACEHOLDER_RE.test(value);
}

function parseUrlSafe(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLocalhostHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function isProductionHostUrl(value) {
  const parsed = parseUrlSafe(value);
  if (!parsed) return value.toLowerCase().includes(PRODUCTION_RENDER_HOST);
  return parsed.hostname.toLowerCase() === PRODUCTION_RENDER_HOST;
}

function readProdFirebaseProjectId(rootDir) {
  const filePath = path.join(rootDir, 'firebase-applet-config.json');
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return typeof parsed.projectId === 'string' ? parsed.projectId.trim() : null;
  } catch {
    return null;
  }
}

function checkUrlVar(env, group, name, { required, allowHttpLocalhost }) {
  const value = readNonEmpty(env, name);
  if (!value || isPlaceholder(value)) {
    return {
      group,
      name,
      required,
      state: 'ausente',
      message: isPlaceholder(value) ? 'placeholder não substituído' : 'não definida',
    };
  }
  const parsed = parseUrlSafe(value);
  if (!parsed) {
    return { group, name, required, state: 'inválido', message: 'formato de URL inválido' };
  }
  if (parsed.protocol === 'https:') {
    return { group, name, required, state: 'configurado', message: 'URL HTTPS válida (conectividade não testada)' };
  }
  if (allowHttpLocalhost && parsed.protocol === 'http:' && isLocalhostHost(parsed.hostname)) {
    return { group, name, required, state: 'configurado', message: 'URL HTTP local permitida em dev' };
  }
  return {
    group,
    name,
    required,
    state: 'inválido',
    message: 'deve usar HTTPS neste ambiente',
  };
}

function checkOriginListVar(env, group, name, { required, allowHttpLocalhost }) {
  const value = readNonEmpty(env, name);
  if (!value || isPlaceholder(value)) {
    return {
      group,
      name,
      required,
      state: 'ausente',
      message: isPlaceholder(value) ? 'placeholder não substituído' : 'não definida',
    };
  }
  const origins = value.split(',').map((o) => o.trim()).filter(Boolean);
  if (origins.length === 0) {
    return { group, name, required, state: 'inválido', message: 'lista de origens vazia' };
  }
  for (const origin of origins) {
    const parsed = parseUrlSafe(origin);
    if (!parsed) {
      return { group, name, required, state: 'inválido', message: 'contém origem com URL inválida' };
    }
    if (parsed.protocol !== 'https:' && !(allowHttpLocalhost && parsed.protocol === 'http:' && isLocalhostHost(parsed.hostname))) {
      return { group, name, required, state: 'inválido', message: 'todas as origens devem usar HTTPS neste ambiente' };
    }
  }
  return {
    group,
    name,
    required,
    state: 'configurado',
    message: `${origins.length} origem(ns) com formato válido`,
  };
}

function checkPostgresUrlVar(env, group, name, { required, requireTls }) {
  const value = readNonEmpty(env, name);
  if (!value || isPlaceholder(value)) {
    return {
      group,
      name,
      required,
      state: 'ausente',
      message: isPlaceholder(value) ? 'placeholder não substituído' : 'não definida',
    };
  }
  const parsed = parseUrlSafe(value);
  if (!parsed || (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:')) {
    return {
      group,
      name,
      required,
      state: 'inválido',
      message: 'esquema deve ser postgres:// ou postgresql://',
    };
  }
  if (requireTls) {
    const sslmode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    const rejectUnauth = readNonEmpty(env, 'DATABASE_SSL_REJECT_UNAUTHORIZED').toLowerCase();
    const hasSafeSslMode = ['require', 'verify-ca', 'verify-full'].includes(sslmode);
    const hasRejectUnauth = rejectUnauth === 'true' || rejectUnauth === '1';
    if (sslmode === 'disable') {
      return {
        group,
        name,
        required,
        state: 'inválido',
        message: 'sslmode=disable não é permitido neste ambiente',
      };
    }
    if (!hasSafeSslMode && !hasRejectUnauth) {
      return {
        group,
        name,
        required,
        state: 'inválido',
        message: 'TLS obrigatório (sslmode=require|verify-ca|verify-full ou DATABASE_SSL_REJECT_UNAUTHORIZED=true)',
      };
    }
  }
  return {
    group,
    name,
    required,
    state: 'configurado',
    message: 'URL PostgreSQL com formato válido (conectividade não testada)',
  };
}

function checkSecretMinLen(env, group, name, { required, minLength }) {
  const value = readNonEmpty(env, name);
  if (!value || isPlaceholder(value)) {
    return {
      group,
      name,
      required,
      state: 'ausente',
      message: isPlaceholder(value) ? 'placeholder não substituído' : 'não definida',
    };
  }
  if (value.length < minLength) {
    return {
      group,
      name,
      required,
      state: 'inválido',
      message: `tamanho mínimo exigido: ${minLength} caracteres`,
    };
  }
  return {
    group,
    name,
    required,
    state: 'configurado',
    message: `definida (comprimento >= ${minLength}; valor ocultado)`,
  };
}

function checkPresenceVar(env, group, name, { required }) {
  const value = readNonEmpty(env, name);
  if (!value || isPlaceholder(value)) {
    return {
      group,
      name,
      required,
      state: 'ausente',
      message: isPlaceholder(value) ? 'placeholder não substituído' : 'não definida',
    };
  }
  return {
    group,
    name,
    required,
    state: 'configurado',
    message: 'definida (valor ocultado)',
  };
}

function checkLocalCommand(cmd, args = ['--version']) {
  try {
    let res = spawnSync(cmd, args, {
      encoding: 'utf8',
      timeout: 4000,
      shell: false,
      windowsHide: true,
    });
    if (res.error && process.platform === 'win32' && res.error.code === 'ENOENT') {
      res = spawnSync('cmd.exe', ['/d', '/s', '/c', `${cmd} ${args.join(' ')}`], {
        encoding: 'utf8',
        timeout: 4000,
        shell: false,
        windowsHide: true,
      });
    }
    if (res.error || res.status !== 0) {
      return { name: cmd, state: 'indisponível', detail: 'não encontrado ou falha ao executar' };
    }
    const firstLine = (res.stdout || res.stderr || '').split(/\r?\n/)[0]?.trim() || 'disponível';
    return { name: cmd, state: 'validado', detail: firstLine.slice(0, 80) };
  } catch {
    return { name: cmd, state: 'indisponível', detail: 'não encontrado no PATH' };
  }
}

function checkPg16Dir() {
  const candidates =
    process.platform === 'win32'
      ? ['C:\\Program Files\\PostgreSQL\\16', 'C:\\Program Files\\PostgreSQL\\16\\bin']
      : ['/usr/lib/postgresql/16/bin', '/opt/homebrew/opt/postgresql@16/bin'];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { name: 'postgresql-16', state: 'validado', detail: candidate };
    }
  }
  return { name: 'postgresql-16', state: 'indisponível', detail: 'diretório PG16 padrão não encontrado' };
}

export function runPreflight(options = {}) {
  const rawEnvName = (options.envName || 'staging').toLowerCase();
  const targetEnv = rawEnvName === 'development' ? 'dev' : rawEnvName;
  if (!['staging', 'dev', 'production'].includes(targetEnv)) {
    throw new Error('Invalid --env value. Expected staging, dev, or production.');
  }

  const env = options.env ?? process.env;
  const rootDir = options.rootDir ?? process.cwd();
  const checkLocalDeps = options.checkLocalDeps !== false;
  const isStrictRemote = targetEnv === 'staging' || targetEnv === 'production';
  const allowHttpLocalhost = targetEnv === 'dev';

  const prodFirebaseProjectId =
    options.prodFirebaseProjectId !== undefined
      ? options.prodFirebaseProjectId
      : readProdFirebaseProjectId(rootDir);

  const checks = [];

  // 1. PostgreSQL / Neon
  checks.push(checkPostgresUrlVar(env, 'postgres', 'DATABASE_URL', { required: true, requireTls: isStrictRemote }));
  checks.push(checkPresenceVar(env, 'postgres', 'DATABASE_SSL_REJECT_UNAUTHORIZED', { required: isStrictRemote }));
  checks.push(checkPostgresUrlVar(env, 'postgres', 'META_OWNER_DATABASE_URL', { required: false, requireTls: isStrictRemote }));

  // 2. Server / Render
  checks.push(checkUrlVar(env, 'server', 'APP_URL', { required: isStrictRemote, allowHttpLocalhost }));
  checks.push(checkOriginListVar(env, 'server', 'CORS_ALLOWED_ORIGINS', { required: isStrictRemote, allowHttpLocalhost }));

  // 3. Auth / OAuth
  checks.push(checkPresenceVar(env, 'auth', 'META_AUTH_MODE', { required: false }));
  checks.push(checkSecretMinLen(env, 'auth', 'META_API_KEY', { required: isStrictRemote, minLength: 16 }));
  checks.push(checkPresenceVar(env, 'auth', 'META_OWNER_GOOGLE_CLIENT_ID', { required: false }));
  checks.push(checkPresenceVar(env, 'auth', 'META_OWNER_GOOGLE_SUB', { required: false }));
  checks.push(checkUrlVar(env, 'auth', 'META_OWNER_ORIGIN', { required: false, allowHttpLocalhost }));
  checks.push(checkPresenceVar(env, 'auth', 'GOOGLE_OAUTH_CLIENT_ID', { required: isStrictRemote }));
  checks.push(checkSecretMinLen(env, 'auth', 'GOOGLE_OAUTH_CLIENT_SECRET', { required: isStrictRemote, minLength: 8 }));
  checks.push(checkSecretMinLen(env, 'auth', 'GOOGLE_OAUTH_SESSION_SECRET', { required: isStrictRemote, minLength: 16 }));

  // 4. Cron
  checks.push(checkSecretMinLen(env, 'cron', 'META_CRON_SECRET', { required: isStrictRemote, minLength: 16 }));
  checks.push(checkUrlVar(env, 'cron', 'META_BACKEND_URL', { required: isStrictRemote, allowHttpLocalhost }));

  // 5. Orion / Gemini
  const orionFlag = parseOrionEnabledFlag(env);
  const orionDisabled = orionFlag === 'disabled';
  if (orionFlag === 'disabled' || orionFlag === 'enabled') {
    checks.push({
      group: 'ai',
      name: 'ORION_ENABLED',
      required: false,
      state: 'configurado',
      message: orionDisabled
        ? 'Orion desativado explicitamente; nenhuma chave de IA é exigida e nenhum provedor será chamado'
        : 'Orion habilitado explicitamente; chave do provedor obrigatória em staging/produção',
    });
  } else if (orionFlag === 'invalid') {
    checks.push({
      group: 'ai',
      name: 'ORION_ENABLED',
      required: false,
      state: 'inválido',
      message: 'use explicitamente true ou false (o runtime falha fechado em valor inválido)',
    });
  } else {
    checks.push({
      group: 'ai',
      name: 'ORION_ENABLED',
      required: false,
      state: 'ausente',
      message: 'não definida; comportamento legado exige GEMINI_API_KEY quando houver IA',
    });
  }
  if (orionDisabled) {
    const geminiKey = readNonEmpty(env, 'GEMINI_API_KEY');
    const hasGeminiKey = Boolean(geminiKey) && !isPlaceholder(geminiKey);
    checks.push({
      group: 'ai',
      name: 'GEMINI_API_KEY',
      required: false,
      state: hasGeminiKey ? 'configurado' : 'ausente',
      message: hasGeminiKey
        ? 'definida, porém não será usada enquanto ORION_ENABLED=false'
        : 'não exigida: Orion desativado explicitamente (sem chave fictícia)',
    });
  } else {
    checks.push(checkSecretMinLen(env, 'ai', 'GEMINI_API_KEY', { required: isStrictRemote, minLength: 10 }));
  }
  checks.push(checkPresenceVar(env, 'ai', 'GEMINI_BILLING_TIER', { required: false }));
  checks.push(checkPresenceVar(env, 'ai', 'ORION_ENGINE', { required: false }));
  checks.push(checkPresenceVar(env, 'ai', 'ORION_FAST_MODEL', { required: false }));
  checks.push(checkPresenceVar(env, 'ai', 'ORION_THINKING_MODEL', { required: false }));
  checks.push(checkPresenceVar(env, 'ai', 'ORION_DAILY_TOKEN_BUDGET', { required: false }));

  // 6. Research & GitHub
  checks.push(checkPresenceVar(env, 'research', 'TAVILY_API_KEY', { required: false }));
  checks.push(checkPresenceVar(env, 'github', 'GITHUB_TOKEN', { required: false }));
  checks.push(checkPresenceVar(env, 'github', 'GITHUB_USERNAME', { required: false }));
  checks.push(checkPresenceVar(env, 'github', 'GITHUB_OTA_TOKEN', { required: false }));
  checks.push(checkPresenceVar(env, 'github', 'GITHUB_OTA_REPO', { required: false }));

  // 6.1 Integration Engine vault and provider configuration
  checks.push(checkSecretMinLen(env, 'integrations', 'INTEGRATION_TOKEN_KEY', { required: isStrictRemote, minLength: 32 }));
  checks.push(checkPresenceVar(env, 'integrations', 'INTEGRATION_TOKEN_LEGACY_KEYS', { required: false }));
  for (const name of [
    'GITHUB_INTEGRATION_TOKEN',
    'GITHUB_INTEGRATION_USERNAME',
    'GITHUB_INTEGRATION_REPOS',
    'TAVILY_INTEGRATION_API_KEY',
    'TAVILY_MONTHLY_CREDIT_BUDGET',
    'WHATSAPP_CLOUD_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_BUSINESS_ACCOUNT_ID',
    'WHATSAPP_APP_SECRET',
    'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
    'WHATSAPP_GRAPH_API_VERSION',
    'WHATSAPP_ALLOW_TEMPLATE_SENDS',
    'WHATSAPP_MONTHLY_MESSAGE_BUDGET',
    'WHATSAPP_ESTIMATED_COST_PER_MESSAGE_USD',
  ]) {
    checks.push(checkPresenceVar(env, 'integrations', name, { required: false }));
  }

  // 7. MCP
  checks.push(checkOriginListVar(env, 'mcp', 'MCP_ALLOWED_ORIGINS', { required: false, allowHttpLocalhost }));
  checks.push(checkPresenceVar(env, 'mcp', 'MCP_DATA_DIR', { required: false }));
  const mcpHash = readNonEmpty(env, 'MCP_STATIC_TOKEN_HASH');
  if (!mcpHash || isPlaceholder(mcpHash)) {
    checks.push({
      group: 'mcp',
      name: 'MCP_STATIC_TOKEN_HASH',
      required: false,
      state: 'ausente',
      message: isPlaceholder(mcpHash) ? 'placeholder não substituído' : 'não definida',
    });
  } else if (!SHA256_HEX_RE.test(mcpHash)) {
    checks.push({
      group: 'mcp',
      name: 'MCP_STATIC_TOKEN_HASH',
      required: false,
      state: 'inválido',
      message: 'deve ser hash SHA-256 hexadecimal (64 caracteres)',
    });
  } else {
    checks.push({
      group: 'mcp',
      name: 'MCP_STATIC_TOKEN_HASH',
      required: false,
      state: 'configurado',
      message: 'hash SHA-256 válido (valor ocultado)',
    });
  }

  // 8. Cloudflare R2 (must be an S3 Access Key ID + Secret Access Key pair, never a single generic token)
  const r2Account = readNonEmpty(env, 'CLOUDFLARE_R2_ACCOUNT_ID');
  const r2Bucket = readNonEmpty(env, 'CLOUDFLARE_R2_BUCKET');
  const r2KeyId = readNonEmpty(env, 'CLOUDFLARE_R2_ACCESS_KEY_ID');
  const r2Secret = readNonEmpty(env, 'CLOUDFLARE_R2_SECRET_ACCESS_KEY');
  const hasKeyId = Boolean(r2KeyId) && !isPlaceholder(r2KeyId);
  const hasSecret = Boolean(r2Secret) && !isPlaceholder(r2Secret);

  checks.push(checkPresenceVar(env, 'r2', 'CLOUDFLARE_R2_ACCOUNT_ID', { required: false }));
  checks.push(checkPresenceVar(env, 'r2', 'CLOUDFLARE_R2_BUCKET', { required: false }));
  if (hasKeyId !== hasSecret) {
    checks.push({
      group: 'r2',
      name: 'CLOUDFLARE_R2_ACCESS_KEY_ID/SECRET',
      required: false,
      state: 'inválido',
      message: 'par S3 incompleto: informe ambas CLOUDFLARE_R2_ACCESS_KEY_ID e CLOUDFLARE_R2_SECRET_ACCESS_KEY',
    });
  } else if (hasKeyId && hasSecret) {
    checks.push({
      group: 'r2',
      name: 'CLOUDFLARE_R2_ACCESS_KEY_ID/SECRET',
      required: false,
      state: 'configurado',
      message: 'par S3 completo (conectividade não testada)',
    });
  } else {
    checks.push({
      group: 'r2',
      name: 'CLOUDFLARE_R2_ACCESS_KEY_ID/SECRET',
      required: false,
      state: 'ausente',
      message: 'não definida',
    });
  }
  if (readNonEmpty(env, 'CLOUDFLARE_R2_API_TOKEN') && !(hasKeyId && hasSecret)) {
    checks.push({
      group: 'r2',
      name: 'CLOUDFLARE_R2_API_TOKEN',
      required: false,
      state: 'inválido',
      message: 'token genérico não substitui o par S3 (ACCESS_KEY_ID + SECRET_ACCESS_KEY)',
    });
  }
  checks.push(checkUrlVar(env, 'r2', 'CLOUDFLARE_R2_ENDPOINT', { required: false, allowHttpLocalhost: false }));
  if (r2Account && r2Bucket && !hasKeyId && !hasSecret) {
    checks.push({
      group: 'r2',
      name: 'CLOUDFLARE_R2_PAIR_STATUS',
      required: false,
      state: 'ausente',
      message: 'account/bucket definidos sem par de credenciais S3',
    });
  }

  // 9. Firebase staging isolation
  const fbEnv = readNonEmpty(env, 'VITE_FIREBASE_ENV').toLowerCase();
  if (targetEnv === 'staging') {
    checks.push(
      fbEnv === 'staging'
        ? { group: 'firebase', name: 'VITE_FIREBASE_ENV', required: true, state: 'configurado', message: 'staging explícito' }
        : fbEnv
          ? { group: 'firebase', name: 'VITE_FIREBASE_ENV', required: true, state: 'inválido', message: 'deve ser "staging" neste alvo' }
          : { group: 'firebase', name: 'VITE_FIREBASE_ENV', required: true, state: 'ausente', message: 'não definida' },
    );
    const fbProjectId = readNonEmpty(env, 'VITE_FIREBASE_PROJECT_ID');
    if (!fbProjectId || isPlaceholder(fbProjectId)) {
      checks.push({ group: 'firebase', name: 'VITE_FIREBASE_PROJECT_ID', required: true, state: 'ausente', message: 'não definida' });
    } else if (prodFirebaseProjectId && fbProjectId === prodFirebaseProjectId) {
      checks.push({
        group: 'firebase',
        name: 'VITE_FIREBASE_PROJECT_ID',
        required: true,
        state: 'inválido',
        message: 'FIREBASE_STAGING_MUST_BE_ISOLATED: coincide com projectId de produção',
      });
    } else {
      checks.push({
        group: 'firebase',
        name: 'VITE_FIREBASE_PROJECT_ID',
        required: true,
        state: 'configurado',
        message: 'isolado de produção',
      });
    }
    checks.push(checkPresenceVar(env, 'firebase', 'VITE_FIREBASE_API_KEY', { required: true }));
    checks.push(checkPresenceVar(env, 'firebase', 'VITE_FIREBASE_AUTH_DOMAIN', { required: true }));
    checks.push(checkPresenceVar(env, 'firebase', 'VITE_FIREBASE_APP_ID', { required: true }));
    checks.push(checkPresenceVar(env, 'firebase', 'VITE_FIREBASE_FIRESTORE_DATABASE_ID', { required: false }));
  }
  checks.push(checkUrlVar(env, 'firebase', 'VITE_API_BASE_URL', { required: targetEnv === 'staging', allowHttpLocalhost }));

  // 10. Safe target check (staging MUST NOT point to production host)
  const targetUrlsToCheck = [
    'APP_URL',
    'META_BACKEND_URL',
    'META_OWNER_ORIGIN',
    'VITE_API_BASE_URL',
    'CORS_ALLOWED_ORIGINS',
    'MCP_ALLOWED_ORIGINS',
  ];
  const prodHits = [];
  if (targetEnv === 'staging') {
    for (const key of targetUrlsToCheck) {
      const value = readNonEmpty(env, key);
      if (!value || isPlaceholder(value)) continue;
      const parts = value.split(',').map((p) => p.trim()).filter(Boolean);
      if (parts.some((p) => isProductionHostUrl(p))) {
        prodHits.push(key);
      }
    }
  }
  const targetSafety =
    prodHits.length > 0
      ? {
          ok: false,
          state: 'inválido',
          message: `staging aponta para host de produção (${PRODUCTION_RENDER_HOST}) em: ${prodHits.join(', ')}`,
        }
      : {
          ok: true,
          state: 'validado',
          message: targetEnv === 'staging' ? 'nenhum alvo aponta para produção' : `alvo ${targetEnv} verificado`,
        };

  // 11. Local dependencies
  const localDeps = checkLocalDeps
    ? [
        checkLocalCommand('node', ['--version']),
        checkLocalCommand('bun', ['--version']),
        checkLocalCommand('adb', ['version']),
        checkLocalCommand('yq', ['--version']),
        checkPg16Dir(),
      ]
    : [];

  const summary = {
    ausente: 0,
    configurado: 0,
    inválido: 0,
    validado: 0,
    indisponível: 0,
    missingRequired: 0,
    hasFailures: false,
  };

  for (const c of checks) {
    summary[c.state] += 1;
    if (c.required && c.state === 'ausente') summary.missingRequired += 1;
  }
  if (!targetSafety.ok) {
    summary.inválido += 1;
  }
  summary.hasFailures = summary.inválido > 0 || summary.missingRequired > 0 || !targetSafety.ok;

  return {
    targetEnv,
    checkedAt: new Date().toISOString(),
    summary,
    targetSafety,
    checks,
    localDeps,
  };
}

function formatTextReport(report) {
  const lines = [];
  lines.push(`META 3.0 P29 Preflight — env=${report.targetEnv}`);
  lines.push(`Alvo seguro: [${report.targetSafety.state}] ${report.targetSafety.message}`);
  lines.push('');
  lines.push('Variáveis de ambiente (zero valores exibidos):');
  for (const c of report.checks) {
    const reqTag = c.required ? 'req' : 'opt';
    lines.push(`  [${c.state.padEnd(12)}] (${reqTag}) ${c.name} — ${c.message}`);
  }
  if (report.localDeps.length > 0) {
    lines.push('');
    lines.push('Dependências locais:');
    for (const d of report.localDeps) {
      lines.push(`  [${d.state.padEnd(12)}] ${d.name} — ${d.detail}`);
    }
  }
  lines.push('');
  lines.push(
    `Resumo: ausente=${report.summary.ausente} | configurado=${report.summary.configurado} | inválido=${report.summary.inválido} | validado=${report.summary.validado} | indisponível=${report.summary.indisponível} | req_ausentes=${report.summary.missingRequired}`,
  );
  return lines.join('\n');
}

function parseCliArgs(argv) {
  let envName = 'staging';
  let json = false;
  let envFile = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--env' && argv[i + 1]) {
      envName = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--env=')) {
      envName = arg.slice('--env='.length);
    } else if (arg === '--env-file' && argv[i + 1]) {
      envFile = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--env-file=')) {
      envFile = arg.slice('--env-file='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/p29-preflight.mjs [--env staging|dev|production] [--env-file <path>] [--json]');
      console.log('--env-file loads KEY=VALUE pairs without printing values; existing process env variables take precedence.');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { envName, json, envFile };
}

const isCli =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isCli) {
  let cli;
  try {
    cli = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const { envName, json, envFile } = cli;
  let env = process.env;
  if (envFile) {
    let parsedFile;
    try {
      parsedFile = dotenv.parse(fs.readFileSync(envFile));
    } catch (error) {
      console.error(`Unable to read --env-file: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
    // Existing process environment takes precedence over file values.
    env = { ...parsedFile, ...process.env };
  }
  const report = runPreflight({ envName, env });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTextReport(report));
  }
  if (report.summary.hasFailures) {
    process.exitCode = 1;
  }
}
