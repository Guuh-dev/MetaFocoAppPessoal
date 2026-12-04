#!/usr/bin/env node
/**
 * Produces a rollback manifest that re-points the channel to a previous bundle.
 * Usage: node scripts/rollback-ota-manifest.mjs --manifest ota-manifest.json [--target bundleId]
 *        [--verify-file bundle.zip] --out-manifest out.json --out-audit audit.json
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const fail = (msg) => {
  console.error(`META OTA rollback: ${msg}`);
  process.exit(1);
};

const manifestPath = opt('--manifest');
if (!manifestPath || !fs.existsSync(manifestPath)) fail('--manifest ausente ou inexistente');
const outManifest = opt('--out-manifest', 'ota-manifest.rollback.json');
const outAudit = opt('--out-audit', 'ota-rollback-audit.json');
const target = opt('--target');
const verifyFile = opt('--verify-file');

const current = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const history = Array.isArray(current.history) ? current.history : [];
const candidate = target ? history.find((h) => h.bundleId === target) : history[0];
if (!candidate) fail(target ? `bundle ${target} não está no histórico` : 'nenhum bundle anterior disponível');

if (verifyFile) {
  if (!fs.existsSync(verifyFile)) fail('--verify-file inexistente');
  const digest = crypto.createHash('sha256').update(fs.readFileSync(verifyFile)).digest('hex');
  if (digest !== candidate.sha256) fail(`sha256 divergente (esperado ${candidate.sha256}, obtido ${digest})`);
}

const remaining = history.filter((h) => h.bundleId !== candidate.bundleId);
const rolledBack = {
  ...current,
  bundleId: candidate.bundleId,
  commitSha: candidate.commitSha ?? current.commitSha,
  assetName: candidate.assetName,
  downloadUrl: candidate.downloadUrl,
  sha256: candidate.sha256,
  sizeBytes: candidate.sizeBytes,
  message: `Rollback para ${candidate.bundleId}`,
  publishedAt: new Date().toISOString(),
  previousBundleId: current.bundleId,
  history: [
    {
      bundleId: current.bundleId,
      commitSha: current.commitSha,
      assetName: current.assetName,
      downloadUrl: current.downloadUrl,
      sha256: current.sha256,
      sizeBytes: current.sizeBytes,
      publishedAt: current.publishedAt,
    },
    ...remaining,
  ].slice(0, 10),
};
fs.writeFileSync(outManifest, `${JSON.stringify(rolledBack, null, 2)}\n`);
fs.writeFileSync(
  outAudit,
  `${JSON.stringify({ channel: current.channel, from: current.bundleId, to: candidate.bundleId, at: rolledBack.publishedAt, verified: Boolean(verifyFile) }, null, 2)}\n`,
);
if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `from_bundle=${current.bundleId}\nto_bundle=${candidate.bundleId}\n`);
}
console.log(`META OTA rollback: ${current.bundleId} -> ${candidate.bundleId}`);
