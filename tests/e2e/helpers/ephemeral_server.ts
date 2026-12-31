import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '../../..');

export interface EphemeralServerHandle {
  port: number;
  baseUrl: string;
  mode: 'production' | 'dev';
  stop: () => Promise<void>;
}

function tryBindPort(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', (err) => {
      reject(err);
    });
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to resolve TCP port')));
        return;
      }
      const boundPort = addr.port;
      server.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        resolve(boundPort);
      });
    });
  });
}

export async function allocateFreePort(minPort = 4173): Promise<number> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = await tryBindPort(0);
    if (candidate >= minPort && candidate !== 3000) {
      return candidate;
    }
  }
  for (let port = minPort; port < minPort + 500; port++) {
    if (port === 3000) continue;
    try {
      return await tryBindPort(port);
    } catch {
      // Port in use; continue probing
    }
  }
  throw new Error(`Unable to allocate a free TCP port >= ${minPort}`);
}

async function waitForHealth(baseUrl: string, child: ChildProcess, logs: () => string, timeoutMs = 25_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Ephemeral server exited early with code ${child.exitCode}. Logs:\n${logs()}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        return;
      }
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health. Logs:\n${logs()}`);
}

export async function startEphemeralServer(options?: {
  mode?: 'production' | 'dev';
  timeoutMs?: number;
  apiKey?: string;
}): Promise<EphemeralServerHandle> {
  const distIndex = path.join(REPO_ROOT, 'dist', 'index.html');
  const requestedMode =
    options?.mode ??
    (process.env.E2E_SERVER_MODE === 'dev'
      ? 'dev'
      : fs.existsSync(distIndex)
        ? 'production'
        : 'dev');

  const port = await allocateFreePort(4173);
  if (port === 3000) {
    throw new Error('Safety violation: test server attempted to bind port 3000');
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    DISABLE_HMR: 'true',
    ...(options?.apiKey ? { META_API_KEY: options.apiKey } : {}),
  };
  if (requestedMode === 'production') {
    env.NODE_ENV = 'production';
    // Contract tests run with production auth semantics. Point them at the disposable local
    // PostgreSQL supplied by CI/QA so the honest production health check can become ready.
    if (!(env.DATABASE_URL || '').trim() && (process.env.MCP_TEST_DATABASE_URL || '').trim()) {
      env.DATABASE_URL = process.env.MCP_TEST_DATABASE_URL;
    }
    if (!(env.INTEGRATION_TOKEN_KEY || '').trim()) {
      env.INTEGRATION_TOKEN_KEY = 'e2e-contract-only-vault-key-0123456789abcdef';
    }
  } else {
    env.NODE_ENV = 'development';
  }

  const tsxCli = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const child = fs.existsSync(tsxCli)
    ? spawn(process.execPath, [tsxCli, 'server.ts'], {
        cwd: REPO_ROOT,
        env,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsx', 'server.ts'], {
        cwd: REPO_ROOT,
        env,
        detached: process.platform !== 'win32',
        shell: process.platform === 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });

  const chunks: string[] = [];
  const appendChunk = (data: Buffer) => {
    chunks.push(data.toString('utf8'));
    if (chunks.length > 60) {
      chunks.shift();
    }
  };
  child.stdout?.on('data', appendChunk);
  child.stderr?.on('data', appendChunk);

  const baseUrl = `http://127.0.0.1:${port}`;
  let stopped = false;

  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    const pid = child.pid;
    if (!pid) return;

    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore already-exited
      }
    }

    const waitExit = new Promise<void>((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore
          }
        }
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    await waitExit;
  };

  const onSig = () => {
    void stop();
  };
  process.once('exit', onSig);

  try {
    await waitForHealth(baseUrl, child, () => chunks.join(''), options?.timeoutMs ?? 25_000);
  } catch (err) {
    await stop();
    throw err;
  }

  return {
    port,
    baseUrl,
    mode: requestedMode,
    stop: async () => {
      process.removeListener('exit', onSig);
      await stop();
    },
  };
}
