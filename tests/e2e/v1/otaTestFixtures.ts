import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  OTA_SIGNING_KEY_ID,
  signOtaPayload,
  verifyOtaEnvelope,
} from '../../../scripts/ota-manifest-signing.mjs';

export { OTA_SIGNING_KEY_ID };

export type OtaSigningEnvelope = {
  algorithm: 'ES256';
  keyId: string;
  payload: string;
  signature: string;
};

export type SignedOtaManifest = {
  signing: OtaSigningEnvelope;
};

export type EphemeralOtaSigningEnv = {
  dir: string;
  keyFile: string;
  verifyKeyFile: string;
  privateKeyPem: string;
  publicKeyPem: string;
  keyId: string;
  env: {
    META_OTA_SIGNING_KEY_FILE: string;
    META_OTA_VERIFY_KEY_FILE: string;
  };
  cleanup: () => void;
};

/**
 * Generates an ephemeral ECDSA P-256 (ES256) keypair strictly inside os.tmpdir()
 * for QA/E2E OTA tests. Never touches ~/.meta-vault or the repository tree.
 */
export function createEphemeralOtaSigningEnv(
  prefix = 'meta-ota-ephemeral-',
): EphemeralOtaSigningEnv {
  const safePrefix = prefix.endsWith('-') ? prefix : `${prefix}-`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), safePrefix));
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const keyFile = path.join(dir, 'ota-private.pem');
  const verifyKeyFile = path.join(dir, 'ota-public.pem');
  fs.writeFileSync(keyFile, privateKey, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(verifyKeyFile, publicKey, { encoding: 'utf8', mode: 0o644 });

  return {
    dir,
    keyFile,
    verifyKeyFile,
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    keyId: OTA_SIGNING_KEY_ID,
    env: {
      META_OTA_SIGNING_KEY_FILE: keyFile,
      META_OTA_VERIFY_KEY_FILE: verifyKeyFile,
    },
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Builds a canonical schemaVersion 1 OTA manifest payload with fresh issuedAt/expiresAt.
 */
export function buildValidOtaPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const now = Date.now();
  return {
    schemaVersion: 1,
    channel: 'production',
    appVersion: '2.0.0',
    minNativeVersion: '1.0.0',
    bundleId: 'v2.0.0-20261228-abc1234',
    commitSha: 'abc1234',
    message: 'Valid QA OTA update',
    assetName: 'meta-ota-production-v2.0.0-abc1234.zip',
    downloadUrl:
      'https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/download/ota-production/meta-ota-production-v2.0.0-abc1234.zip',
    sha256: 'a'.repeat(64),
    sizeBytes: 1024,
    publishedAt: new Date(now).toISOString(),
    previousBundleId: null,
    history: [],
    sequence: 1,
    issuedAt: now,
    expiresAt: now + 7 * 24 * 60 * 60 * 1000,
    rollbackOf: null,
    ...overrides,
  };
}

/**
 * Signs an OTA manifest payload using canonical JSON + ES256 and wraps it in `{ signing }`,
 * matching the exact format emitted by `scripts/build-ota-bundle.mjs` and verified by
 * `src/services/otaService.ts` and `scripts/ota-manifest-signing.mjs`.
 */
export function signOtaManifest(
  manifest: Record<string, unknown>,
  privateKeyPem: string,
  keyId: string = OTA_SIGNING_KEY_ID,
): SignedOtaManifest {
  const { signing: _ignored, ...payload } = manifest;
  return {
    signing: signOtaPayload(payload, privateKeyPem, keyId) as OtaSigningEnvelope,
  };
}

/**
 * Verifies an OTA manifest envelope (`{ signing }` or raw `signing`) with the given ES256 public key.
 * Returns the verified canonical payload or `null` if invalid/tampered/wrong key.
 */
export function verifyOtaManifestEnvelope(
  envelopeOrManifest: unknown,
  publicKeyPem: string,
  expectedKeyId: string = OTA_SIGNING_KEY_ID,
): Record<string, unknown> | null {
  if (!envelopeOrManifest || typeof envelopeOrManifest !== 'object') return null;
  const record = envelopeOrManifest as Record<string, unknown>;
  const signing =
    record.signing && typeof record.signing === 'object' ? record.signing : record;
  return verifyOtaEnvelope(signing, publicKeyPem, expectedKeyId) as Record<string, unknown> | null;
}

/**
 * Decodes `signing.payload` (base64url JSON) without verifying the signature.
 * Prefer `verifyOtaManifestEnvelope` whenever verifying trust.
 */
export function decodeOtaManifestPayload(
  envelopeOrManifest: unknown,
): Record<string, unknown> {
  if (!envelopeOrManifest || typeof envelopeOrManifest !== 'object') {
    throw new Error('Expected OTA manifest object');
  }
  const record = envelopeOrManifest as Record<string, unknown>;
  const signing =
    record.signing && typeof record.signing === 'object'
      ? (record.signing as Record<string, unknown>)
      : record;
  if (typeof signing.payload !== 'string' || !signing.payload) {
    throw new Error('Missing signing.payload string in OTA manifest envelope');
  }
  const bytes = Buffer.from(signing.payload, 'base64url');
  return JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
}

/**
 * Lists zip archive entries portably across Linux/macOS (`unzip -Z1`) and Windows (`python` zipfile).
 */
export function listZipEntriesPortable(zipPath: string): string[] {
  try {
    const out = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    const out = execFileSync(
      pyBin,
      ['-c', 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); print("\\n".join(z.namelist()))', zipPath],
      { encoding: 'utf8' },
    );
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
}
