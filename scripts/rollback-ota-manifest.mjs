#!/usr/bin/env node
/**
 * Produces a rollback manifest that re-points the channel to a previous bundle.
 * Usage: node scripts/rollback-ota-manifest.mjs --manifest ota-manifest.json [--target previous|bundleId]
 *        [--verify-file bundle.zip] [--message "text"] --out-manifest out.json --out-audit audit.json
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { signOtaPayload, verifyOtaEnvelope } from './ota-manifest-signing.mjs';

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
const customMessage = opt('--message');

const envelope = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const verifyKeyPath = process.env.META_OTA_VERIFY_KEY_FILE;
const signingKeyPath = process.env.META_OTA_SIGNING_KEY_FILE;
if (!verifyKeyPath || !fs.existsSync(verifyKeyPath) || !signingKeyPath || !fs.existsSync(signingKeyPath)) {
  fail('META_OTA_VERIFY_KEY_FILE e META_OTA_SIGNING_KEY_FILE protegidas são obrigatórias');
}
const current = verifyOtaEnvelope(envelope.signing, fs.readFileSync(verifyKeyPath, 'utf8'));
if (!current) fail('manifesto atual sem assinatura confiável');
const history = Array.isArray(current.history) ? current.history : [];
const useImmediatePrevious = !target || target === 'previous';
const candidate = useImmediatePrevious
  ? history[0]
  : history.find((h) => h && h.bundleId === target);

if (!candidate) {
  fail(
    useImmediatePrevious
      ? 'nenhum bundle anterior disponível no histórico'
      : `bundle ${target} não está no histórico`,
  );
}

if (verifyFile) {
  if (!fs.existsSync(verifyFile)) fail('--verify-file inexistente');
  const digest = crypto.createHash('sha256').update(fs.readFileSync(verifyFile)).digest('hex');
  if (digest !== candidate.sha256) {
    fail(`sha256 divergente (esperado ${candidate.sha256}, obtido ${digest})`);
  }
}

const remaining = history.filter((h) => h && h.bundleId !== candidate.bundleId);
const publishedAt = new Date().toISOString();
const rolledBack = {
  ...current,
  bundleId: candidate.bundleId,
  commitSha: candidate.commitSha ?? current.commitSha,
  assetName: candidate.assetName,
  downloadUrl: candidate.downloadUrl,
  sha256: candidate.sha256,
  sizeBytes: candidate.sizeBytes,
  message: customMessage
    ? String(customMessage).replace(/[\r\n]+/g, ' ').slice(0, 200)
    : `Rollback para ${candidate.bundleId}`,
  publishedAt,
  previousBundleId: current.bundleId,
  appVersion: candidate.appVersion || current.appVersion,
  minNativeVersion: candidate.minNativeVersion || current.minNativeVersion,
  sequence: Number(current.sequence) + 1,
  issuedAt: Date.now(),
  expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  rollbackOf: current.bundleId,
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
fs.writeFileSync(outManifest, `${JSON.stringify({ signing: signOtaPayload(rolledBack, fs.readFileSync(signingKeyPath, 'utf8')) }, null, 2)}\n`);

const auditPayload = {
  channel: current.channel,
  from: current.bundleId,
  to: candidate.bundleId,
  fromBundleId: current.bundleId,
  toBundleId: candidate.bundleId,
  at: publishedAt,
  verified: Boolean(verifyFile),
};
fs.writeFileSync(outAudit, `${JSON.stringify(auditPayload, null, 2)}\n`);

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `from_bundle=${current.bundleId}\nto_bundle=${candidate.bundleId}\n`,
  );
}
console.log(`META OTA rollback: ${current.bundleId} -> ${candidate.bundleId}`);
