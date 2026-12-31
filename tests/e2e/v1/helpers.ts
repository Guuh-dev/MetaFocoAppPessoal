import assert from 'node:assert/strict';
import {
  spawn,
  spawnSync,
  type ChildProcess,
  type SpawnSyncReturns,
} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Real repository root resolved from this helper file location. */
export const WORKSPACE_ROOT = path.resolve(__dirname, '../../..');

/**
 * Active repository root under test.
 * Defaults to WORKSPACE_ROOT, overridable via META_E2E_ROOT for isolated
 * Challenger mutation probes inside temporary directories.
 */
export const REPO_ROOT = path.resolve(
  process.env.META_E2E_ROOT?.trim() || WORKSPACE_ROOT,
);

export const ALL_WORKFLOW_FILES = [
  '.github/workflows/ci.yml',
  '.github/workflows/android-build.yml',
  '.github/workflows/native-change-detector.yml',
  '.github/workflows/ota-preview.yml',
  '.github/workflows/ota-production.yml',
  '.github/workflows/ota-rollback.yml',
  '.github/workflows/release.yml',
  '.github/workflows/security.yml',
  '.github/workflows/model-price-watch.yml',
] as const;

export const READ_ONLY_WORKFLOW_FILES = [
  '.github/workflows/ci.yml',
  '.github/workflows/security.yml',
  '.github/workflows/native-change-detector.yml',
  '.github/workflows/model-price-watch.yml',
] as const;

export const WRITE_WORKFLOW_FILES = [
  '.github/workflows/android-build.yml',
  '.github/workflows/ota-preview.yml',
  '.github/workflows/ota-production.yml',
  '.github/workflows/ota-rollback.yml',
  '.github/workflows/release.yml',
] as const;

export type SubprocessOptions = {
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  input?: string;
};

export type SubprocessResult = {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  error: Error | undefined;
};

export type V1ServerOptions = {
  mode?: 'production' | 'dev';
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  entryScript?: string;
  cwd?: string;
};

export type V1ServerStopResult = {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
};

export type V1ServerHandle = {
  port: number;
  baseUrl: string;
  mode: 'production' | 'dev';
  waAuthDir: string;
  logs: () => string;
  stop: () => Promise<V1ServerStopResult>;
};

export function repoPath(...parts: string[]): string {
  return path.join(REPO_ROOT, ...parts);
}

export function readRepoFile(relPath: string): string {
  const abs = repoPath(relPath);
  assert.ok(fs.existsSync(abs), `Expected repository file to exist: ${relPath} (${abs})`);
  return fs.readFileSync(abs, 'utf8');
}

export function readRepoJson<T = Record<string, unknown>>(relPath: string): T {
  const raw = readRepoFile(relPath);
  try {
    return JSON.parse(raw) as T;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    assert.fail(`Failed to parse JSON in ${relPath}: ${msg}`);
  }
}

export function resolveTsxBin(): string {
  const binName = process.platform === 'win32' ? 'tsx.cmd' : 'tsx';
  const localBin = path.join(WORKSPACE_ROOT, 'node_modules', '.bin', binName);
  if (fs.existsSync(localBin)) {
    return localBin;
  }
  const repoLocalBin = path.join(REPO_ROOT, 'node_modules', '.bin', binName);
  if (fs.existsSync(repoLocalBin)) {
    return repoLocalBin;
  }
  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

export async function loadDynamicModule(
  relOrAbsPath: string,
  bustCache = false,
): Promise<Record<string, unknown>> {
  const absPath = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : repoPath(relOrAbsPath);
  assert.ok(
    fs.existsSync(absPath),
    `Expected module file to exist: ${relOrAbsPath} (${absPath})`,
  );
  const href = pathToFileURL(absPath).href;
  const specifier = bustCache
    ? `${href}?v=${Date.now()}-${Math.random().toString(36).slice(2)}`
    : href;
  return (await import(specifier)) as Record<string, unknown>;
}

/**
 * Resolves a callable function export from a dynamically loaded module.
 * Fails loudly with available exported keys if none of the candidate names exist.
 */
export function pickExportedFunction<T extends (...args: never[]) => unknown>(
  mod: Record<string, unknown>,
  candidates: readonly string[],
  label: string,
): T {
  for (const name of candidates) {
    const val = mod[name];
    if (typeof val === 'function') {
      return val as T;
    }
  }
  const defaultExport = mod.default;
  if (defaultExport && typeof defaultExport === 'object') {
    const record = defaultExport as Record<string, unknown>;
    for (const name of candidates) {
      if (typeof record[name] === 'function') {
        return record[name] as T;
      }
    }
  }
  assert.fail(
    `Missing required exported function for ${label}. Expected one of [${candidates.join(', ')}], found exports: [${Object.keys(mod).join(', ')}]`,
  );
}

export async function withTempDir<T>(
  prefix: string,
  fn: (dir: string) => Promise<T> | T,
): Promise<T> {
  const safePrefix = prefix.endsWith('-') ? prefix : `${prefix}-`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), safePrefix));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function tryBindPort(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', (err: Error) => {
      reject(err);
    });
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to resolve bound TCP port')));
        return;
      }
      const boundPort = addr.port;
      server.close((closeErr?: Error) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        resolve(boundPort);
      });
    });
  });
}

export async function allocateFreePort(minPort = 4300): Promise<number> {
  const floor = Math.max(4300, minPort);
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate = await tryBindPort(0);
    if (candidate >= floor && candidate !== 3000) {
      assert.notEqual(candidate, 3000, 'Port 3000 must never be allocated by tests');
      return candidate;
    }
  }
  for (let port = floor; port < floor + 600; port++) {
    if (port === 3000) continue;
    try {
      const bound = await tryBindPort(port);
      assert.notEqual(bound, 3000, 'Port 3000 must never be allocated by tests');
      return bound;
    } catch {
      // Port busy; keep probing
    }
  }
  throw new Error(`Unable to allocate a free TCP port >= ${floor}`);
}

function buildChildEnv(
  overrides?: Record<string, string | undefined>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) {
        delete env[key];
      } else {
        env[key] = value;
      }
    }
  }
  return env;
}

function findOnPath(
  toolName: string,
  options?: { excludePaths?: readonly string[] },
): string | null {
  const rawPath = process.env.PATH ?? process.env.Path ?? '';
  if (!rawPath) return null;
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .map((e) => e.trim())
          .filter(Boolean)
      : [''];
  const excluded = new Set(
    (options?.excludePaths ?? []).map((p) => path.normalize(p).toLowerCase()),
  );
  for (const dir of rawPath.split(path.delimiter)) {
    const trimmed = dir.trim().replace(/^"(.*)"$/, '$1');
    if (!trimmed) continue;
    const candidates =
      process.platform === 'win32'
        ? [toolName, ...exts.map((ext) => `${toolName}${ext}`)]
        : [toolName];
    for (const candidateName of candidates) {
      const candidate = path.join(trimmed, candidateName);
      if (excluded.has(path.normalize(candidate).toLowerCase())) continue;
      if (fs.existsSync(candidate)) {
        try {
          if (fs.statSync(candidate).isFile()) return candidate;
        } catch {
          // Ignore unreadable entries
        }
      }
    }
  }
  return null;
}

export function resolveYqBin(): string {
  const envBin = process.env.YQ_BIN?.trim();
  if (envBin) return envBin;
  const onPath = findOnPath('yq');
  if (onPath) return onPath;
  if (process.platform === 'win32') {
    const fallbacks = [
      path.resolve(WORKSPACE_ROOT, '..', 'meta-tools', 'yq.exe'),
    ];
    for (const candidate of fallbacks) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return 'yq';
}

export function resolveBashBin(): string {
  const envBin = process.env.BASH_BIN?.trim();
  if (envBin) return envBin;
  if (process.platform === 'win32') {
    // Prefer Git Bash on Windows; never fall back to broken WSL System32\bash.exe.
    const gitBashCandidates = [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ];
    for (const candidate of gitBashCandidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    const winRoot = process.env.SystemRoot ?? 'C:\\Windows';
    const onPath = findOnPath('bash', {
      excludePaths: [
        path.join(winRoot, 'System32', 'bash.exe'),
        path.join(winRoot, 'Sysnative', 'bash.exe'),
      ],
    });
    if (onPath) return onPath;
  } else {
    const onPath = findOnPath('bash');
    if (onPath) return onPath;
  }
  return 'bash';
}

export function runSubprocess(
  cmd: string,
  args: readonly string[],
  options?: SubprocessOptions,
): SubprocessResult {
  let resolvedCmd =
    cmd === 'yq' ? resolveYqBin() : cmd === 'bash' ? resolveBashBin() : cmd;
  let resolvedArgs = [...args];
  if (
    process.platform === 'win32' &&
    /\.cmd$/i.test(resolvedCmd) &&
    path.basename(resolvedCmd).toLowerCase().startsWith('tsx')
  ) {
    const cliMjs = path.resolve(
      path.dirname(resolvedCmd),
      '..',
      'tsx',
      'dist',
      'cli.mjs',
    );
    if (fs.existsSync(cliMjs)) {
      resolvedCmd = process.execPath;
      resolvedArgs = [cliMjs, ...resolvedArgs];
    }
  }
  const result: SpawnSyncReturns<string> = spawnSync(resolvedCmd, resolvedArgs, {
    cwd: options?.cwd ?? REPO_ROOT,
    env: buildChildEnv(options?.env),
    encoding: 'utf8',
    timeout: options?.timeoutMs ?? 60_000,
    maxBuffer: 25 * 1024 * 1024,
    input: options?.input,
    windowsHide: true,
  });
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

async function waitForServerHealth(
  baseUrl: string,
  child: ChildProcess,
  getLogs: () => string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `V1 ephemeral server exited early (code=${child.exitCode}, signal=${child.signalCode}). Logs:\n${getLogs()}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        return;
      }
    } catch {
      // Still booting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${baseUrl}/api/health. Logs:\n${getLogs()}`,
  );
}

const DEFAULT_SERVER_START_TIMEOUT_MS = 20_000;
const MAX_LOCAL_QA_SERVER_START_TIMEOUT_MS = 60_000;

export function resolveServerStartTimeoutMs(explicitTimeoutMs?: number): number {
  if (explicitTimeoutMs !== undefined) {
    return explicitTimeoutMs;
  }
  const isCi = process.env.CI === 'true' || process.env.CI === '1';
  const raw = process.env.META_QA_SERVER_START_TIMEOUT_MS;
  if (isCi || !raw) {
    return DEFAULT_SERVER_START_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SERVER_START_TIMEOUT_MS;
  }
  return Math.min(Math.floor(parsed), MAX_LOCAL_QA_SERVER_START_TIMEOUT_MS);
}

export async function startV1Server(
  options?: V1ServerOptions,
): Promise<V1ServerHandle> {
  const cwd = options?.cwd ?? REPO_ROOT;
  const entryScript = options?.entryScript ?? 'server.ts';
  const entryAbs = path.isAbsolute(entryScript)
    ? entryScript
    : path.join(cwd, entryScript);
  assert.ok(
    fs.existsSync(entryAbs),
    `Server entry script not found: ${entryAbs}`,
  );

  const distIndex = path.join(cwd, 'dist', 'index.html');
  const mode: 'production' | 'dev' =
    options?.mode ?? (fs.existsSync(distIndex) ? 'production' : 'dev');

  const port = await allocateFreePort(4300);
  assert.notEqual(port, 3000, 'Safety guard: test server must never bind port 3000');

  const ownsWaDir = !(options?.env && Object.prototype.hasOwnProperty.call(options.env, 'WA_AUTH_DIR'));
  const waAuthDir = ownsWaDir
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'meta-v1-wa-'))
    : String(options?.env?.WA_AUTH_DIR ?? '');

  // Explicitly default secret envs to empty string so dotenv/config cannot backfill local .env
  const baseOverrides: Record<string, string | undefined> = {
    PORT: String(port),
    NODE_ENV: mode === 'production' ? 'production' : 'development',
    DISABLE_HMR: 'true',
    META_API_KEY: '',
    API_SECRET_KEY: '',
    GOOGLE_OAUTH_CLIENT_SECRET: '',
    GOOGLE_OAUTH_CLIENT_ID: '',
    GITHUB_OTA_TOKEN: '',
    CORS_ALLOWED_ORIGINS: '',
    WA_AUTH_DIR: waAuthDir,
    ...(options?.env ?? {}),
  };
  // Production-mode E2E scenarios need an explicit synthetic API key so they
  // exercise the authenticated route behavior rather than the fail-closed boot guard.
  if (mode === 'production' && !baseOverrides.META_API_KEY && !baseOverrides.API_SECRET_KEY) {
    baseOverrides.META_API_KEY = `meta_v1_e2e_${process.pid}_${port}`;
  }
  const env = buildChildEnv(baseOverrides);

  let cmd: string;
  let spawnArgs: string[];
  if (entryAbs.endsWith('.mjs') || entryAbs.endsWith('.js')) {
    cmd = process.execPath;
    spawnArgs = [entryAbs];
  } else {
    const tsxBin = resolveTsxBin();
    if (process.platform === 'win32' && /\.cmd$/i.test(tsxBin) && path.basename(tsxBin).toLowerCase().startsWith('tsx')) {
      cmd = process.execPath;
      spawnArgs = [path.resolve(path.dirname(tsxBin), '..', 'tsx', 'dist', 'cli.mjs'), entryAbs];
    } else if (path.basename(tsxBin).startsWith('npx')) {
      cmd = tsxBin;
      spawnArgs = ['tsx', entryAbs];
    } else {
      cmd = tsxBin;
      spawnArgs = [entryAbs];
    }
  }

  // V1 integration scenarios exercise the unsigned legacy OTA builder contract.
  // Supply an ephemeral test-only P-256 key when the host vault is not configured.
  const childEnv = { ...env };
  if (!childEnv.META_OTA_SIGNING_KEY_FILE) {
    const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-v1-ota-key-'));
    const keyPath = path.join(keyDir, 'qa-private.pem');
    const { generateKeyPairSync } = await import('node:crypto');
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    fs.writeFileSync(keyPath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    childEnv.META_OTA_SIGNING_KEY_FILE = keyPath;
  }

  const child = spawn(cmd, spawnArgs, {
    cwd,
    env: childEnv,
    detached: process.platform !== 'win32',
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const chunks: string[] = [];
  const appendLog = (chunk: Buffer) => {
    chunks.push(chunk.toString('utf8'));
    if (chunks.length > 100) {
      chunks.shift();
    }
  };
  child.stdout?.on('data', appendLog);
  child.stderr?.on('data', appendLog);

  const getLogs = (): string => chunks.join('');
  const baseUrl = `http://127.0.0.1:${port}`;
  let stopped = false;
  let cachedStopResult: V1ServerStopResult = { exitCode: null, signal: null };

  const stopInternal = async (): Promise<V1ServerStopResult> => {
    if (stopped) {
      return cachedStopResult;
    }
    stopped = true;
    const pid = child.pid;

    const cleanupWaDir = () => {
      if (ownsWaDir && waAuthDir && fs.existsSync(waAuthDir)) {
        fs.rmSync(waAuthDir, { recursive: true, force: true });
      }
    };

    if (!pid) {
      cleanupWaDir();
      return cachedStopResult;
    }

    if (child.exitCode !== null || child.signalCode !== null) {
      cachedStopResult = { exitCode: child.exitCode, signal: child.signalCode };
      cleanupWaDir();
      return cachedStopResult;
    }

    const waitExit = new Promise<V1ServerStopResult>((resolve) => {
      let settled = false;
      const finish = (code: number | null, signal: NodeJS.Signals | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        resolve({ exitCode: code, signal });
      };

      const killTimer = setTimeout(() => {
        try {
          if (process.platform === 'win32') child.kill();
          else process.kill(-pid, 'SIGKILL');
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // Already exited
          }
        }
        setTimeout(() => finish(child.exitCode, child.signalCode ?? 'SIGKILL'), 250);
      }, 3000);

      child.once('exit', (code: number | null, signal: NodeJS.Signals | null) => {
        finish(code, signal);
      });
    });

    try {
      if (process.platform === 'win32') child.kill('SIGTERM');
      else process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // Already exited
      }
    }

    cachedStopResult = await waitExit;
    cleanupWaDir();
    return cachedStopResult;
  };

  const exitFailsafe = () => {
    if (!stopped && child.pid) {
      try {
        if (process.platform === 'win32') child.kill();
        else process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Ignore
      }
    }
    if (ownsWaDir && waAuthDir && fs.existsSync(waAuthDir)) {
      try {
        fs.rmSync(waAuthDir, { recursive: true, force: true });
      } catch {
        // Ignore
      }
    }
  };
  process.once('exit', exitFailsafe);

  try {
    await waitForServerHealth(baseUrl, child, getLogs, options?.timeoutMs ?? resolveServerStartTimeoutMs());
  } catch (err: unknown) {
    process.removeListener('exit', exitFailsafe);
    await stopInternal();
    throw err;
  }

  return {
    port,
    baseUrl,
    mode,
    waAuthDir,
    logs: getLogs,
    stop: async (): Promise<V1ServerStopResult> => {
      process.removeListener('exit', exitFailsafe);
      return await stopInternal();
    },
  };
}

export function parseYamlWithYq(absOrRelPath: string): Record<string, unknown> {
  const absPath = path.isAbsolute(absOrRelPath)
    ? absOrRelPath
    : repoPath(absOrRelPath);
  assert.ok(
    fs.existsSync(absPath),
    `Expected YAML file to exist: ${absOrRelPath} (${absPath})`,
  );
  const res = runSubprocess('yq', ['-o=json', '.', absPath], { timeoutMs: 15_000 });
  assert.equal(
    res.status,
    0,
    `yq failed to parse ${absOrRelPath} (exit=${res.status}): ${res.stderr || res.error?.message || ''}`,
  );
  try {
    const parsed: unknown = JSON.parse(res.stdout);
    assert.ok(
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed),
      `Expected YAML root object in ${absOrRelPath}`,
    );
    return parsed as Record<string, unknown>;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    assert.fail(`Invalid JSON from yq for ${absOrRelPath}: ${msg}`);
  }
}

export function listZipEntries(zipPath: string): string[] {
  assert.ok(fs.existsSync(zipPath), `Expected zip archive to exist: ${zipPath}`);
  const res = runSubprocess('unzip', ['-Z1', zipPath], { timeoutMs: 20_000 });
  assert.equal(
    res.status,
    0,
    `unzip -Z1 failed on ${zipPath}: ${res.stderr || res.error?.message || ''}`,
  );
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function sha256File(filePath: string): string {
  assert.ok(fs.existsSync(filePath), `Expected file for SHA-256 to exist: ${filePath}`);
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function compareSemver(a: string, b: string): number {
  const parse = (raw: string): [number, number, number] => {
    const cleaned = raw.trim().replace(/^[\^~>=<v\s]+/, '');
    const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    if (!match) {
      throw new Error(`Invalid semver string: "${raw}"`);
    }
    return [
      Number(match[1]),
      Number(match[2] ?? 0),
      Number(match[3] ?? 0),
    ];
  };
  const [aMaj, aMin, aPat] = parse(a);
  const [bMaj, bMin, bPat] = parse(b);
  if (aMaj !== bMaj) return aMaj - bMaj;
  if (aMin !== bMin) return aMin - bMin;
  return aPat - bPat;
}

export function findAndroidBuildTool(toolName: string): string {
  const sdkRoot =
    process.env.ANDROID_HOME?.trim() ||
    process.env.ANDROID_SDK_ROOT?.trim() ||
    '/opt/android-sdk';
  const buildToolsRoot = path.join(sdkRoot, 'build-tools');
  assert.ok(
    fs.existsSync(buildToolsRoot),
    `Android SDK build-tools directory not found at ${buildToolsRoot}`,
  );
  const dirs = fs
    .readdirSync(buildToolsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => {
      try {
        return compareSemver(b, a);
      } catch {
        return b.localeCompare(a);
      }
    });

  for (const versionDir of dirs) {
    const candidate = path.join(buildToolsRoot, versionDir, toolName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  assert.fail(
    `Android build tool "${toolName}" not found under ${buildToolsRoot} (searched: ${dirs.join(', ')})`,
  );
}

/**
 * Installs an isolated in-memory Storage shim on globalThis.localStorage
 * (and globalThis.window if missing), always restoring prior descriptors in finally.
 */
export async function withMockLocalStorage<T>(
  initial: Record<string, string>,
  fn: (store: Map<string, string>) => Promise<T> | T,
): Promise<T> {
  const store = new Map<string, string>(Object.entries(initial));
  const storageShim: Storage = {
    get length(): number {
      return store.size;
    },
    clear(): void {
      store.clear();
    },
    getItem(key: string): string | null {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number): string | null {
      const keys = Array.from(store.keys());
      return index >= 0 && index < keys.length ? keys[index] : null;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    setItem(key: string, value: string): void {
      store.set(String(key), String(value));
    },
  };

  const g = globalThis as Record<string, unknown>;
  const hadLocalStorage = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(g, 'localStorage');
  const hadWindow = Object.prototype.hasOwnProperty.call(g, 'window');
  const prevWindowDesc = Object.getOwnPropertyDescriptor(g, 'window');
  const prevWinLocalStorage =
    hadWindow && g.window && typeof g.window === 'object'
      ? Object.getOwnPropertyDescriptor(g.window as Record<string, unknown>, 'localStorage')
      : undefined;

  Object.defineProperty(g, 'localStorage', {
    configurable: true,
    writable: true,
    value: storageShim,
  });

  if (!hadWindow || !g.window || typeof g.window !== 'object') {
    Object.defineProperty(g, 'window', {
      configurable: true,
      writable: true,
      value: {
        localStorage: storageShim,
        location: { origin: 'http://127.0.0.1:4300', href: 'http://127.0.0.1:4300/' },
      },
    });
  } else {
    Object.defineProperty(g.window as Record<string, unknown>, 'localStorage', {
      configurable: true,
      writable: true,
      value: storageShim,
    });
  }

  try {
    return await fn(store);
  } finally {
    if (hadLocalStorage && prevLocalStorageDesc) {
      Object.defineProperty(g, 'localStorage', prevLocalStorageDesc);
    } else {
      delete g.localStorage;
    }
    if (hadWindow && prevWindowDesc) {
      Object.defineProperty(g, 'window', prevWindowDesc);
      if (prevWinLocalStorage && g.window && typeof g.window === 'object') {
        Object.defineProperty(
          g.window as Record<string, unknown>,
          'localStorage',
          prevWinLocalStorage,
        );
      }
    } else {
      delete g.window;
    }
  }
}

export type SampleMissionInput = {
  id: string;
  title: string;
  date: string;
  time?: string;
  durationMin?: number;
  completed?: boolean;
  priority?: boolean;
  reminder?: boolean;
  xp?: number;
  coins?: number;
  attributeId?: string;
};

/**
 * Self-contained realistic AppState factory for opaque-box widget, notification,
 * and backup isolation tests.
 */
export function buildSampleAppState(options?: {
  theme?: 'system' | 'obsidian' | 'sage' | 'claude' | 'terracotta';
  notificationsEnabled?: boolean;
  weeklyReviewReminderEnabled?: boolean;
  totalXp?: number;
  coins?: number;
  missions?: SampleMissionInput[];
}): Record<string, unknown> {
  const missions = (options?.missions ?? []).map((m) => ({
    id: m.id,
    title: m.title,
    attributeId: m.attributeId ?? 'attr-focus',
    date: m.date,
    time: m.time,
    durationMin: m.durationMin ?? 30,
    difficulty: 'M',
    xp: m.xp ?? 45,
    coins: m.coins ?? 25,
    completed: m.completed ?? false,
    completedAt: m.completed ? `${m.date}T12:00:00.000Z` : undefined,
    priority: m.priority ?? false,
    reminder: m.reminder ?? true,
  }));

  return {
    profile: {
      name: 'Gustavo',
      theme: options?.theme ?? 'obsidian',
      notificationsEnabled: options?.notificationsEnabled ?? true,
      dailyReminderTime: '08:30',
      profession: 'software_engineering',
      primaryGoal: 'Entregar META v1.0.0',
      weeklyReviewReminderEnabled: options?.weeklyReviewReminderEnabled ?? true,
    },
    totalXp: options?.totalXp ?? 750,
    coins: options?.coins ?? 320,
    lifetimeCompleted: 14,
    attributes: [
      { id: 'attr-focus', name: 'Foco', color: 'sage', icon: 'target', xp: 400 },
      { id: 'attr-build', name: 'Execução', color: 'amber', icon: 'rocket', xp: 350 },
    ],
    missions,
    habits: [],
    rewards: [],
    redemptions: [],
    freeWindows: [
      { dayOfWeek: 1, enabled: true, start: '09:00', end: '12:00' },
      { dayOfWeek: 3, enabled: true, start: '14:00', end: '18:00' },
    ],
    sundayReviews: [],
    focusSessions: [],
    blockedDistractions: ['Instagram'],
    weeklyHistory: [],
    onboardingCompleted: true,
  };
}

export function formatLocalDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysLocalISO(base: Date, days: number): string {
  const copy = new Date(base.getTime());
  copy.setDate(copy.getDate() + days);
  return formatLocalDateISO(copy);
}

/**
 * Extracts all job step objects from a parsed GitHub Actions workflow YAML.
 */
export function extractWorkflowSteps(
  workflow: Record<string, unknown>,
): Array<{ jobId: string; stepIndex: number; step: Record<string, unknown> }> {
  const jobs = workflow.jobs;
  if (!jobs || typeof jobs !== 'object' || Array.isArray(jobs)) {
    return [];
  }
  const out: Array<{ jobId: string; stepIndex: number; step: Record<string, unknown> }> = [];
  for (const [jobId, jobVal] of Object.entries(jobs as Record<string, unknown>)) {
    if (!jobVal || typeof jobVal !== 'object' || Array.isArray(jobVal)) continue;
    const steps = (jobVal as Record<string, unknown>).steps;
    if (!Array.isArray(steps)) continue;
    steps.forEach((step, idx) => {
      if (step && typeof step === 'object' && !Array.isArray(step)) {
        out.push({ jobId, stepIndex: idx, step: step as Record<string, unknown> });
      }
    });
  }
  return out;
}

/**
 * Creates a synthetic web dist directory suitable for OTA bundling tests,
 * including intentionally excluded bloat/SW/map/secret files.
 */
export function createSyntheticOtaDist(
  distDir: string,
  options?: { indexHtml?: string; appJs?: string; includeIndex?: boolean },
): void {
  fs.mkdirSync(path.join(distDir, 'assets', 'aistudio'), { recursive: true });
  if (options?.includeIndex !== false) {
    fs.writeFileSync(
      path.join(distDir, 'index.html'),
      options?.indexHtml ??
        '<!doctype html><html><head><title>META</title></head><body><div id="root">v1</div></body></html>\n',
      'utf8',
    );
  }
  fs.writeFileSync(
    path.join(distDir, 'assets', 'app.js'),
    options?.appJs ?? 'console.log("META OTA bundle");\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(distDir, 'assets', 'app.css'),
    'body{background:#111312;color:#F5F3EE;}\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(distDir, 'assets', 'aistudio', 'bloat.jpg'),
    Buffer.from('fake-aistudio-screenshot-bloat-data'),
  );
  fs.writeFileSync(
    path.join(distDir, 'sw.js'),
    'self.addEventListener("fetch", () => {});\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(distDir, 'workbox-abc123.js'),
    '// workbox runtime\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(distDir, 'assets', 'app.js.map'),
    '{"version":3,"mappings":""}\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(distDir, '.env.local'),
    'SHOULD_NEVER_BE_BUNDLED=1\n',
    'utf8',
  );
}
