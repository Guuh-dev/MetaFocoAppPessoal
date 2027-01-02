import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');

test('R4-SEC-17: Dockerfile installs deterministically from bun.lock and keeps a non-root node runner', () => {
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const stages = dockerfile.split(/^FROM /m).filter(Boolean);

  const builder = stages.find((stage) => /^[^\n]+ AS builder\b/.test(stage));
  const prodDeps = stages.find((stage) => /^[^\n]+ AS prod-deps\b/.test(stage));
  const runner = stages.find((stage) => /^[^\n]+ AS runner\b/.test(stage));
  assert.ok(builder, 'builder stage must exist');
  assert.ok(prodDeps, 'prod-deps stage must exist');
  assert.ok(runner, 'runner stage must exist');

  assert.match(builder!, /^oven\/bun:1(?:\.\d+)*(?:-slim)? /);
  assert.match(prodDeps!, /^oven\/bun:1(?:\.\d+)*(?:-slim)? /);
  assert.match(builder!, /COPY package\.json bun\.lock \.\//);
  assert.match(prodDeps!, /COPY package\.json bun\.lock \.\//);
  assert.match(builder!, /RUN bun install --frozen-lockfile\b/);
  assert.match(prodDeps!, /RUN bun install --frozen-lockfile --production\b/);
  assert.doesNotMatch(dockerfile, /\bnpm install\b/);
  assert.doesNotMatch(dockerfile, /\bnpm ci\b/);

  assert.match(runner!, /^node:22-slim AS runner\b/);
  assert.match(runner!, /^USER node$/m);
  assert.match(runner!, /^HEALTHCHECK /m);
  assert.match(runner!, /^CMD \["node", "server\.mjs"\]$/m);

  assert.equal(fs.existsSync(path.join(root, 'bun.lock')), true, 'bun.lock must be versioned');
  // bun.lock is JSONC-style (trailing commas are valid for Bun).
  const lockRaw = fs.readFileSync(path.join(root, 'bun.lock'), 'utf8').replace(/,\s*([}\]])/g, '$1');
  const lock = JSON.parse(lockRaw) as {
    workspaces?: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
  };
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const lockedRoot = lock.workspaces?.[''];
  assert.ok(lockedRoot, 'bun.lock must contain the root workspace');
  assert.deepEqual(lockedRoot.dependencies, pkg.dependencies);
  assert.deepEqual(lockedRoot.devDependencies, pkg.devDependencies);
});
