/**
 * META 3.0 (P5) — Authenticated AES-256-GCM Encrypted Backup Cryptography,
 * Dual-Slot Recovery Key Wrapping, Strict Secret Sanitization & Legacy Migration.
 *
 * Zero third-party crypto dependencies: uses standard Web Crypto API
 * (`crypto.subtle` + `crypto.getRandomValues`) compatible with modern browsers,
 * Android WebView, and Node.js >= 20.
 */

import type { AppState, OrionMemory } from '../../types/meta';
import type { AutomationRule } from '../../../server/proactivity/scheduler';
import {
  type BackupEnvelope,
  type EncryptedBackupEnvelope,
  decryptBackupPayload as decryptLegacyV1Envelope,
  sha256Utf8,
  verifyBackupEnvelope as verifyLegacyV1Envelope,
} from '../../utils/backupIntegrity';
import { validateBackupState } from '../../utils/metaEngine';

export const ENCRYPTED_BACKUP_FORMAT = 'META_ENCRYPTED_BACKUP_V2' as const;
export const BACKUP_SCHEMA_VERSION = 2 as const;
export const DEFAULT_PBKDF2_ITERATIONS = 250_000;
export const MIN_PBKDF2_ITERATIONS = 100_000;
export const MIN_PASSPHRASE_LENGTH = 8;

export type BackupDomainId =
  | 'profile'
  | 'settings_themes'
  | 'habits'
  | 'missions'
  | 'internal_calendar'
  | 'projects'
  | 'conversations'
  | 'orion_memories'
  | 'rpg'
  | 'objectives'
  | 'automations'
  | 'operational_history'
  | 'future_modules';

export interface BackupDomainDescriptor {
  id: BackupDomainId;
  label: string;
  description: string;
}

export const BACKUP_DOMAINS: readonly BackupDomainDescriptor[] = [
  { id: 'profile', label: 'Perfil', description: 'Nome, profissão, objetivo principal e onboarding' },
  { id: 'settings_themes', label: 'Configurações e Temas', description: 'Tema ativo, fonte do chat, sons e lembretes' },
  { id: 'habits', label: 'Hábitos', description: 'Rotinas diárias, constância e histórico de hábitos' },
  { id: 'missions', label: 'Missões', description: 'Tarefas, prazos, checklists e estados de conclusão' },
  { id: 'internal_calendar', label: 'Calendário Interno', description: 'Janelas livres, sessões de foco e agenda interna' },
  { id: 'projects', label: 'Projetos', description: 'Projetos ativos, áreas e tópicos personalizados' },
  { id: 'conversations', label: 'Conversas Orion', description: 'Histórico de threads e mensagens com o Orion' },
  { id: 'orion_memories', label: 'Memórias do Orion', description: 'Memórias persistidas por camada e categoria' },
  { id: 'rpg', label: 'Sistema RPG', description: 'XP, nível, moedas, atributos, conquistas e loja' },
  { id: 'objectives', label: 'Objetivos', description: 'Metas de longo prazo e marcos pessoais' },
  { id: 'automations', label: 'Automações', description: 'Regras proativas do Orion e quiet hours' },
  { id: 'operational_history', label: 'Histórico Operacional', description: 'Execuções recentes e metadados de revisão' },
  { id: 'future_modules', label: 'Módulos Pessoais Futuros', description: 'Finance, Study, Dev, Business e Health' },
] as const;

export const ALL_BACKUP_DOMAIN_IDS: readonly BackupDomainId[] = BACKUP_DOMAINS.map((d) => d.id);

export interface BackupOperationalHistory {
  persistenceRevision?: number;
  recentRunsCount?: number;
  exportedFromVersion: string;
}

export interface BackupFutureModulesPayload {
  finance?: Record<string, unknown>;
  study?: Record<string, unknown>;
  dev?: Record<string, unknown>;
  business?: Record<string, unknown>;
  health?: Record<string, unknown>;
}

export interface BackupSnapshotPayload {
  schemaVersion: number;
  backupId: string;
  accountId: string;
  exportedAtIso: string;
  appVersion: string;
  sanitizedFieldsRemoved: number;
  domainsIncluded: BackupDomainId[];
  appState: Partial<AppState>;
  orionMemories: OrionMemory[];
  automationRules: AutomationRule[];
  operationalHistory: BackupOperationalHistory;
  futureModules: BackupFutureModulesPayload;
}

export interface WrappedKeySlot {
  type: 'passphrase' | 'recovery_key';
  kdf: 'PBKDF2-SHA-256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  wrappedKeyBase64: string;
}

export interface EncryptedBackupV2Envelope {
  format: typeof ENCRYPTED_BACKUP_FORMAT;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  backupId: string;
  accountId: string;
  label: string;
  kind: 'manual' | 'auto' | 'pre_restore';
  createdAtIso: string;
  appVersion: string;
  domains: BackupDomainId[];
  algorithm: 'AES-256-GCM';
  ivBase64: string;
  ciphertextBase64: string;
  /** SHA-256 of ciphertextBase64 + metadata header for fast tamper detection before unlock */
  outerSha256: string;
  /** Byte size of the serialized plaintext snapshot */
  plaintextByteSize: number;
  keySlots: WrappedKeySlot[];
}

export interface DecryptedBackupInner {
  innerSha256: string;
  payload: BackupSnapshotPayload;
}

export type BackupCryptoErrorCode =
  | 'INVALID_FORMAT'
  | 'CORRUPTED_DATA'
  | 'TAMPERED_OR_WRONG_SECRET'
  | 'UNSUPPORTED_VERSION'
  | 'ACCOUNT_MISMATCH'
  | 'WEAK_SECRET';

export class BackupCryptoError extends Error {
  public readonly code: BackupCryptoErrorCode;

  constructor(code: BackupCryptoErrorCode, message: string) {
    super(message);
    this.name = 'BackupCryptoError';
    this.code = code;
  }
}

export interface BackupRestorePreview {
  backupId: string;
  schemaVersion: number;
  migratedFromLegacy: boolean;
  sourceAccountId: string;
  accountMatchesCurrent: boolean;
  exportedAtIso: string;
  encrypted: boolean;
  sanitizedFieldsRemoved: number;
  availableDomains: BackupDomainId[];
  domainSummary: Record<
    BackupDomainId,
    {
      label: string;
      presentInBackup: boolean;
      backupCount: number;
      currentCount: number;
    }
  >;
}

const SECRET_KEY_RE =
  /(^|_|-)(token|access_?token|refresh_?token|id_?token|cookie|session_?token|secret|password|passphrase|api_?key|authorization|credential|private_?key|oauth|baileys|cron_?secret|master_?key|recovery_?key)($|_|-)/i;

const SECRET_VALUE_PREFIX_RE =
  /^(ya29\.|AIza[0-9A-Za-z\-_]{16,}|ghp_[0-9A-Za-z]{20,}|gho_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z\-_]{20,}|meta_session_[0-9A-Za-z\-_]{20,}|Bearer\s+\S{16,})/i;

/**
 * Recursively strips OAuth tokens, cookies, API keys, and credential-like fields
 * so secrets are never exported into backups.
 */
export function sanitizeBackupValue<T>(
  input: T,
  counter: { removed: number } = { removed: 0 },
): T {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    if (SECRET_VALUE_PREFIX_RE.test(input.trim())) {
      counter.removed += 1;
      return '[REDACTED_SECRET]' as unknown as T;
    }
    return input;
  }
  if (typeof input !== 'object') return input;

  if (Array.isArray(input)) {
    return input.map((item) => sanitizeBackupValue(item, counter)) as unknown as T;
  }

  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (SECRET_KEY_RE.test(key)) {
      counter.removed += 1;
      continue;
    }
    output[key] = sanitizeBackupValue(value, counter);
  }
  return output as T;
}

function getCryptoApi(): Crypto {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new BackupCryptoError(
      'INVALID_FORMAT',
      'Web Crypto API (AES-256-GCM) não está disponível neste ambiente.',
    );
  }
  return globalThis.crypto;
}

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return globalThis.btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof b64 !== 'string' || !b64.trim()) {
    throw new BackupCryptoError('CORRUPTED_DATA', 'Dados Base64 ausentes ou corrompidos.');
  }
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(b64, 'base64');
      const copy = new Uint8Array(new ArrayBuffer(buf.length));
      copy.set(buf);
      return copy;
    }
    const binary = globalThis.atob(b64);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    throw new BackupCryptoError('CORRUPTED_DATA', 'Arquivo de backup corrompido (Base64 inválido).');
  }
}

function buildAad(backupId: string, accountId: string, schemaVersion: number): Uint8Array<ArrayBuffer> {
  const raw = new TextEncoder().encode(
    `${ENCRYPTED_BACKUP_FORMAT}|v${schemaVersion}|${backupId}|${accountId}`,
  );
  const out = new Uint8Array(new ArrayBuffer(raw.byteLength));
  out.set(raw);
  return out;
}

async function computeOuterFingerprint(params: {
  backupId: string;
  accountId: string;
  schemaVersion: number;
  ivBase64: string;
  ciphertextBase64: string;
  keySlots: WrappedKeySlot[];
}): Promise<string> {
  const canonical = JSON.stringify({
    backupId: params.backupId,
    accountId: params.accountId,
    schemaVersion: params.schemaVersion,
    ivBase64: params.ivBase64,
    ciphertextBase64: params.ciphertextBase64,
    keySlots: params.keySlots.map((s) => ({
      type: s.type,
      iterations: s.iterations,
      saltBase64: s.saltBase64,
      ivBase64: s.ivBase64,
      wrappedKeyBase64: s.wrappedKeyBase64,
    })),
  });
  return sha256Utf8(canonical);
}

async function deriveKek(
  secret: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const cryptoApi = getCryptoApi();
  const safeIterations = Math.max(MIN_PBKDF2_ITERATIONS, Math.round(iterations));
  const rawSecret = new TextEncoder().encode(secret);
  const keyMaterial = await cryptoApi.subtle.importKey('raw', rawSecret, 'PBKDF2', false, ['deriveKey']);
  return cryptoApi.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: safeIterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  );
}

async function wrapDekWithSecret(
  rawDek: Uint8Array<ArrayBuffer>,
  secret: string,
  type: 'passphrase' | 'recovery_key',
  iterations: number,
  aad: Uint8Array<ArrayBuffer>,
): Promise<WrappedKeySlot> {
  const cryptoApi = getCryptoApi();
  const salt = cryptoApi.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = cryptoApi.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const kek = await deriveKek(secret, salt, iterations, ['encrypt']);
  const wrappedBuf = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    kek,
    rawDek,
  );
  return {
    type,
    kdf: 'PBKDF2-SHA-256',
    iterations: Math.max(MIN_PBKDF2_ITERATIONS, Math.round(iterations)),
    saltBase64: toBase64(salt),
    ivBase64: toBase64(iv),
    wrappedKeyBase64: toBase64(new Uint8Array(wrappedBuf)),
  };
}

async function tryUnwrapDek(
  slot: WrappedKeySlot,
  secret: string,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const cryptoApi = getCryptoApi();
  try {
    const salt = fromBase64(slot.saltBase64);
    const iv = fromBase64(slot.ivBase64);
    const wrapped = fromBase64(slot.wrappedKeyBase64);
    const kek = await deriveKek(secret, salt, slot.iterations, ['decrypt']);
    const rawBuf = await cryptoApi.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      kek,
      wrapped,
    );
    const out = new Uint8Array(new ArrayBuffer(rawBuf.byteLength));
    out.set(new Uint8Array(rawBuf));
    return out;
  } catch {
    return null;
  }
}

/**
 * Generates a high-entropy 256-bit portable Recovery Key (`META-XXXX-XXXX-...`).
 * Storing this key in an external password manager ensures backups remain recoverable
 * even if the user loses their device and forgets their backup passphrase.
 */
export function generateBackupRecoveryKey(): string {
  const cryptoApi = getCryptoApi();
  const bytes = cryptoApi.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  const groups: string[] = [];
  for (let i = 0; i < hex.length; i += 8) {
    groups.push(hex.slice(i, i + 8));
  }
  return `META-${groups.join('-')}`;
}

export function normalizeSecretInput(secret: string): string {
  return String(secret || '').trim();
}

export function isRecoveryKeyFormat(secret: string): boolean {
  return /^META-[A-F0-9]{8}(?:-[A-F0-9]{8}){7}$/i.test(secret.trim());
}

export function buildBackupSnapshotPayload(params: {
  backupId?: string;
  accountId: string;
  appState: AppState;
  orionMemories?: OrionMemory[];
  automationRules?: AutomationRule[];
  operationalHistory?: Partial<BackupOperationalHistory>;
  futureModules?: BackupFutureModulesPayload;
  domains?: readonly BackupDomainId[];
  appVersion?: string;
  exportedAtIso?: string;
}): BackupSnapshotPayload {
  const counter = { removed: 0 };
  const domainsIncluded =
    params.domains && params.domains.length > 0
      ? Array.from(new Set(params.domains))
      : [...ALL_BACKUP_DOMAIN_IDS];

  const sanitizedState = sanitizeBackupValue(structuredClone(params.appState), counter);
  const sanitizedMemories = sanitizeBackupValue(
    structuredClone(params.orionMemories ?? []),
    counter,
  );
  const sanitizedRules = sanitizeBackupValue(
    structuredClone(params.automationRules ?? []),
    counter,
  );
  const sanitizedFuture = sanitizeBackupValue(
    structuredClone(params.futureModules ?? {}),
    counter,
  );

  const backupId =
    params.backupId?.trim() ||
    `bkp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    backupId,
    accountId: params.accountId.trim() || 'local',
    exportedAtIso: params.exportedAtIso || new Date().toISOString(),
    appVersion: params.appVersion || '2.0.0',
    sanitizedFieldsRemoved: counter.removed,
    domainsIncluded,
    appState: sanitizedState,
    orionMemories: sanitizedMemories,
    automationRules: sanitizedRules,
    operationalHistory: {
      persistenceRevision: params.operationalHistory?.persistenceRevision,
      recentRunsCount: params.operationalHistory?.recentRunsCount,
      exportedFromVersion: params.appVersion || '2.0.0',
    },
    futureModules: sanitizedFuture,
  };
}

export async function encryptBackupV2(params: {
  payload: BackupSnapshotPayload;
  passphrase?: string;
  recoveryKey?: string;
  label?: string;
  kind?: 'manual' | 'auto' | 'pre_restore';
  iterations?: number;
}): Promise<EncryptedBackupV2Envelope> {
  const passphrase = normalizeSecretInput(params.passphrase ?? '');
  const recoveryKey = normalizeSecretInput(params.recoveryKey ?? '');

  if (!passphrase && !recoveryKey) {
    throw new BackupCryptoError(
      'WEAK_SECRET',
      'Informe uma senha forte (mín. 8 caracteres) ou uma Chave de Recuperação para criptografar o backup.',
    );
  }
  if (passphrase && passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new BackupCryptoError(
      'WEAK_SECRET',
      `A senha do backup precisa ter pelo menos ${MIN_PASSPHRASE_LENGTH} caracteres.`,
    );
  }
  if (recoveryKey && recoveryKey.length < 16) {
    throw new BackupCryptoError(
      'WEAK_SECRET',
      'Chave de Recuperação inválida ou muito curta.',
    );
  }

  const cryptoApi = getCryptoApi();
  const iterations = Math.max(
    MIN_PBKDF2_ITERATIONS,
    Math.round(params.iterations ?? DEFAULT_PBKDF2_ITERATIONS),
  );

  // Re-sanitize defensively right before encryption
  const cleanPayload = sanitizeBackupValue(params.payload);
  const payloadJson = JSON.stringify(cleanPayload);
  const innerSha256 = await sha256Utf8(payloadJson);
  const innerObj: DecryptedBackupInner = {
    innerSha256,
    payload: cleanPayload,
  };
  const plaintextBytes = new TextEncoder().encode(JSON.stringify(innerObj));

  const rawDek = cryptoApi.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const dekKey = await cryptoApi.subtle.importKey('raw', rawDek, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const iv = cryptoApi.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const aad = buildAad(cleanPayload.backupId, cleanPayload.accountId, BACKUP_SCHEMA_VERSION);

  const cipherBuf = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    dekKey,
    plaintextBytes,
  );

  const keySlots: WrappedKeySlot[] = [];
  if (passphrase) {
    keySlots.push(await wrapDekWithSecret(rawDek, passphrase, 'passphrase', iterations, aad));
  }
  if (recoveryKey) {
    keySlots.push(
      await wrapDekWithSecret(rawDek, recoveryKey.toUpperCase(), 'recovery_key', iterations, aad),
    );
  }
  // Zero out raw DEK material in memory after wrapping
  rawDek.fill(0);

  const ivBase64 = toBase64(iv);
  const ciphertextBase64 = toBase64(new Uint8Array(cipherBuf));
  const outerSha256 = await computeOuterFingerprint({
    backupId: cleanPayload.backupId,
    accountId: cleanPayload.accountId,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    ivBase64,
    ciphertextBase64,
    keySlots,
  });

  return {
    format: ENCRYPTED_BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    backupId: cleanPayload.backupId,
    accountId: cleanPayload.accountId,
    label: (params.label || '').trim() || `Backup ${cleanPayload.exportedAtIso.slice(0, 10)}`,
    kind: params.kind ?? 'manual',
    createdAtIso: cleanPayload.exportedAtIso,
    appVersion: cleanPayload.appVersion,
    domains: [...cleanPayload.domainsIncluded],
    algorithm: 'AES-256-GCM',
    ivBase64,
    ciphertextBase64,
    outerSha256,
    plaintextByteSize: plaintextBytes.byteLength,
    keySlots,
  };
}

export async function verifyEncryptedEnvelopeOuterIntegrity(
  envelope: unknown,
): Promise<{ ok: true; envelope: EncryptedBackupV2Envelope } | { ok: false; code: BackupCryptoErrorCode; message: string }> {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { ok: false, code: 'INVALID_FORMAT', message: 'Envelope de backup inválido.' };
  }
  const env = envelope as Partial<EncryptedBackupV2Envelope>;
  if (env.format !== ENCRYPTED_BACKUP_FORMAT) {
    return { ok: false, code: 'INVALID_FORMAT', message: 'Formato de backup criptografado não reconhecido.' };
  }
  if (env.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      message: `Versão de backup não suportada: v${String(env.schemaVersion)}.`,
    };
  }
  if (
    env.algorithm !== 'AES-256-GCM' ||
    typeof env.backupId !== 'string' ||
    !env.backupId ||
    typeof env.accountId !== 'string' ||
    !env.accountId ||
    typeof env.ivBase64 !== 'string' ||
    typeof env.ciphertextBase64 !== 'string' ||
    typeof env.outerSha256 !== 'string' ||
    !Array.isArray(env.keySlots) ||
    env.keySlots.length === 0
  ) {
    return { ok: false, code: 'CORRUPTED_DATA', message: 'Estrutura interna do backup está incompleta ou corrompida.' };
  }

  const computed = await computeOuterFingerprint({
    backupId: env.backupId,
    accountId: env.accountId,
    schemaVersion: env.schemaVersion,
    ivBase64: env.ivBase64,
    ciphertextBase64: env.ciphertextBase64,
    keySlots: env.keySlots,
  });

  if (computed.toLowerCase() !== env.outerSha256.toLowerCase()) {
    return {
      ok: false,
      code: 'CORRUPTED_DATA',
      message: 'Integridade comprometida: o arquivo de backup foi adulterado ou corrompido (SHA-256 divergente).',
    };
  }

  return { ok: true, envelope: env as EncryptedBackupV2Envelope };
}

export async function decryptBackupV2(
  envelope: EncryptedBackupV2Envelope,
  secret: string,
  options?: { expectedAccountId?: string },
): Promise<BackupSnapshotPayload> {
  const outer = await verifyEncryptedEnvelopeOuterIntegrity(envelope);
  if (!outer.ok) {
    throw new BackupCryptoError(outer.code, outer.message);
  }
  const validEnv = outer.envelope;

  if (
    options?.expectedAccountId &&
    options.expectedAccountId.trim() &&
    validEnv.accountId !== options.expectedAccountId.trim()
  ) {
    throw new BackupCryptoError(
      'ACCOUNT_MISMATCH',
      `Este backup pertence à conta "${validEnv.accountId}" e não pode ser restaurado silenciosamente em "${options.expectedAccountId}".`,
    );
  }

  const cleanSecret = normalizeSecretInput(secret);
  if (!cleanSecret) {
    throw new BackupCryptoError(
      'TAMPERED_OR_WRONG_SECRET',
      'Informe a senha ou a Chave de Recuperação para abrir este backup.',
    );
  }

  const aad = buildAad(validEnv.backupId, validEnv.accountId, validEnv.schemaVersion);

  let rawDek: Uint8Array<ArrayBuffer> | null = null;
  const candidateSecrets = isRecoveryKeyFormat(cleanSecret)
    ? [cleanSecret.toUpperCase(), cleanSecret]
    : [cleanSecret, cleanSecret.toUpperCase()];

  for (const slot of validEnv.keySlots) {
    for (const candidate of candidateSecrets) {
      rawDek = await tryUnwrapDek(slot, candidate, aad);
      if (rawDek) break;
    }
    if (rawDek) break;
  }

  if (!rawDek) {
    throw new BackupCryptoError(
      'TAMPERED_OR_WRONG_SECRET',
      'Senha ou Chave de Recuperação incorreta (ou arquivo adulterado).',
    );
  }

  const cryptoApi = getCryptoApi();
  try {
    const dekKey = await cryptoApi.subtle.importKey('raw', rawDek, { name: 'AES-GCM' }, false, [
      'decrypt',
    ]);
    const iv = fromBase64(validEnv.ivBase64);
    const ciphertext = fromBase64(validEnv.ciphertextBase64);
    const plainBuf = await cryptoApi.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      dekKey,
      ciphertext,
    );
    const decoded = JSON.parse(new TextDecoder().decode(plainBuf)) as Partial<DecryptedBackupInner>;
    if (!decoded || typeof decoded.innerSha256 !== 'string' || !decoded.payload) {
      throw new BackupCryptoError('CORRUPTED_DATA', 'Conteúdo interno do backup está corrompido.');
    }
    const actualInnerSha = await sha256Utf8(JSON.stringify(decoded.payload));
    if (actualInnerSha.toLowerCase() !== decoded.innerSha256.toLowerCase()) {
      throw new BackupCryptoError(
        'CORRUPTED_DATA',
        'Falha na verificação de integridade interna (SHA-256 divergente).',
      );
    }
    return decoded.payload;
  } catch (err) {
    if (err instanceof BackupCryptoError) throw err;
    throw new BackupCryptoError(
      'TAMPERED_OR_WRONG_SECRET',
      'Falha na autenticação AES-256-GCM: arquivo adulterado ou chave inválida.',
    );
  } finally {
    rawDek.fill(0);
  }
}

export interface ParsedBackupInput {
  payload: BackupSnapshotPayload;
  encrypted: boolean;
  migratedFromLegacy: boolean;
  schemaVersion: number;
}

/**
 * Parses and migrates any supported META backup format:
 * 1) META_ENCRYPTED_BACKUP_V2 (AES-256-GCM dual-slot)
 * 2) Legacy v1 EncryptedBackupEnvelope
 * 3) Legacy v1 BackupEnvelope (SHA-256 signed JSON)
 * 4) Legacy raw AppState JSON export
 */
export async function parseAndMigrateBackupText(
  rawText: string,
  secret?: string,
  options?: { expectedAccountId?: string },
): Promise<ParsedBackupInput> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new BackupCryptoError('CORRUPTED_DATA', 'Arquivo JSON inválido ou corrompido.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BackupCryptoError('INVALID_FORMAT', 'Estrutura raiz do arquivo de backup inválida.');
  }

  const obj = parsed as Record<string, unknown>;

  // 1) META v2 Encrypted Backup
  if (obj.format === ENCRYPTED_BACKUP_FORMAT) {
    const payload = await decryptBackupV2(
      obj as unknown as EncryptedBackupV2Envelope,
      secret ?? '',
      options,
    );
    return {
      payload,
      encrypted: true,
      migratedFromLegacy: false,
      schemaVersion: BACKUP_SCHEMA_VERSION,
    };
  }

  // 2) Legacy v1 EncryptedBackupEnvelope
  if (obj.encrypted === true && obj.algorithm === 'AES-256-GCM') {
    if (!secret?.trim()) {
      throw new BackupCryptoError(
        'TAMPERED_OR_WRONG_SECRET',
        'Informe a senha do backup criptografado v1 para descriptografar.',
      );
    }
    let decryptedLegacy: unknown;
    try {
      decryptedLegacy = await decryptLegacyV1Envelope(
        obj as unknown as EncryptedBackupEnvelope,
        secret.trim(),
      );
    } catch {
      throw new BackupCryptoError(
        'TAMPERED_OR_WRONG_SECRET',
        'Senha incorreta ou backup criptografado v1 adulterado.',
      );
    }
    const migratedState = validateBackupState(decryptedLegacy);
    if (!migratedState) {
      throw new BackupCryptoError('CORRUPTED_DATA', 'Estado legado v1 inválido após descriptografia.');
    }
    return {
      payload: buildBackupSnapshotPayload({
        accountId: options?.expectedAccountId || 'local',
        appState: migratedState,
        appVersion: 'legacy-v1-encrypted',
      }),
      encrypted: true,
      migratedFromLegacy: true,
      schemaVersion: 1,
    };
  }

  // 3) Legacy v1 Signed BackupEnvelope
  if ('schemaVersion' in obj && 'sha256' in obj && 'payload' in obj) {
    const verified = await verifyLegacyV1Envelope(obj as unknown as BackupEnvelope);
    if (!verified.ok) {
      throw new BackupCryptoError(
        verified.code === 'UNSUPPORTED_VERSION' ? 'UNSUPPORTED_VERSION' : 'CORRUPTED_DATA',
        verified.message,
      );
    }
    const migratedState = validateBackupState(verified.payload);
    if (!migratedState) {
      throw new BackupCryptoError('CORRUPTED_DATA', 'Payload de backup v1 incompatível.');
    }
    return {
      payload: buildBackupSnapshotPayload({
        accountId: options?.expectedAccountId || 'local',
        appState: migratedState,
        appVersion: 'legacy-v1',
        exportedAtIso:
          typeof obj.exportedAtIso === 'string' ? obj.exportedAtIso : new Date().toISOString(),
      }),
      encrypted: false,
      migratedFromLegacy: true,
      schemaVersion: 1,
    };
  }

  // 4) Legacy raw AppState JSON export
  const rawMigrated = validateBackupState(obj);
  if (!rawMigrated) {
    throw new BackupCryptoError(
      'INVALID_FORMAT',
      'Arquivo não reconhecido como backup válido do META.',
    );
  }
  return {
    payload: buildBackupSnapshotPayload({
      accountId: options?.expectedAccountId || 'local',
      appState: rawMigrated,
      appVersion: 'legacy-raw-json',
    }),
    encrypted: false,
    migratedFromLegacy: true,
    schemaVersion: 1,
  };
}

function countItemsForDomain(
  domain: BackupDomainId,
  state: Partial<AppState>,
  memories: OrionMemory[],
  rules: AutomationRule[],
  futureModules?: BackupFutureModulesPayload,
): number {
  const s = state as Record<string, unknown>;
  switch (domain) {
    case 'profile':
      return state.profile?.name ? 1 : 0;
    case 'settings_themes':
      return state.profile?.theme ? 1 : 0;
    case 'habits':
      return Array.isArray(state.habits) ? state.habits.length : 0;
    case 'missions':
      return Array.isArray(state.missions) ? state.missions.length : 0;
    case 'internal_calendar':
      return (
        (Array.isArray(state.freeWindows) ? state.freeWindows.length : 0) +
        (Array.isArray(state.focusSessions) ? state.focusSessions.length : 0)
      );
    case 'projects':
      return Array.isArray(s.projects) ? (s.projects as unknown[]).length : state.profile?.professionCustomTopic ? 1 : 0;
    case 'conversations':
      return Array.isArray(state.chatThreads) ? state.chatThreads.length : Array.isArray(state.chatMessages) ? state.chatMessages.length : 0;
    case 'orion_memories':
      return memories.length;
    case 'rpg':
      return (
        (typeof state.totalXp === 'number' && state.totalXp > 0 ? 1 : 0) +
        (Array.isArray(state.attributes) ? state.attributes.length : 0) +
        (Array.isArray(state.rewards) ? state.rewards.length : 0)
      );
    case 'objectives':
      return Array.isArray(s.objectives)
        ? (s.objectives as unknown[]).length
        : state.profile?.primaryGoal
          ? 1
          : 0;
    case 'automations':
      return rules.length;
    case 'operational_history':
      return (
        (Array.isArray(state.sundayReviews) ? state.sundayReviews.length : 0) +
        (Array.isArray(state.weeklyHistory) ? state.weeklyHistory.length : 0)
      );
    case 'future_modules':
      return futureModules ? Object.keys(futureModules).length : 0;
  }
}

export function buildBackupRestorePreview(params: {
  parsed: ParsedBackupInput;
  currentState: AppState;
  currentAccountId: string;
  currentMemories?: OrionMemory[];
  currentAutomationRules?: AutomationRule[];
}): BackupRestorePreview {
  const { payload } = params.parsed;
  const domainSummary = {} as BackupRestorePreview['domainSummary'];
  const availableDomains: BackupDomainId[] = [];

  for (const desc of BACKUP_DOMAINS) {
    const present = payload.domainsIncluded.includes(desc.id);
    if (present) availableDomains.push(desc.id);
    domainSummary[desc.id] = {
      label: desc.label,
      presentInBackup: present,
      backupCount: countItemsForDomain(
        desc.id,
        payload.appState,
        payload.orionMemories,
        payload.automationRules,
        payload.futureModules,
      ),
      currentCount: countItemsForDomain(
        desc.id,
        params.currentState,
        params.currentMemories ?? [],
        params.currentAutomationRules ?? [],
      ),
    };
  }

  return {
    backupId: payload.backupId,
    schemaVersion: params.parsed.schemaVersion,
    migratedFromLegacy: params.parsed.migratedFromLegacy,
    sourceAccountId: payload.accountId,
    accountMatchesCurrent:
      payload.accountId === params.currentAccountId ||
      params.parsed.migratedFromLegacy,
    exportedAtIso: payload.exportedAtIso,
    encrypted: params.parsed.encrypted,
    sanitizedFieldsRemoved: payload.sanitizedFieldsRemoved,
    availableDomains,
    domainSummary,
  };
}

/**
 * Applies either all domains or a user-selected subset of domains onto `currentState`,
 * leaving all unselected domains strictly untouched.
 */
export function applyBackupDomainsToState(params: {
  currentState: AppState;
  backupPayload: BackupSnapshotPayload;
  selectedDomains: readonly BackupDomainId[];
}): {
  nextState: AppState;
  nextMemories?: OrionMemory[];
  nextAutomationRules?: AutomationRule[];
} {
  const selected = new Set(params.selectedDomains);
  const next = structuredClone(params.currentState);
  const src = params.backupPayload.appState;

  if (selected.has('profile') && src.profile) {
    next.profile = {
      ...next.profile,
      name: src.profile.name ?? next.profile.name,
      profession: src.profile.profession ?? next.profile.profession,
      professionCustomTopic: src.profile.professionCustomTopic ?? next.profile.professionCustomTopic,
      primaryGoal: src.profile.primaryGoal ?? next.profile.primaryGoal,
    };
    if (typeof src.onboardingCompleted === 'boolean') {
      next.onboardingCompleted = src.onboardingCompleted;
    }
    if (typeof src.welcomeGoalDismissed === 'boolean') {
      next.welcomeGoalDismissed = src.welcomeGoalDismissed;
    }
  }

  if (selected.has('settings_themes') && src.profile) {
    next.profile = {
      ...next.profile,
      theme: src.profile.theme ?? next.profile.theme,
      notificationsEnabled: src.profile.notificationsEnabled ?? next.profile.notificationsEnabled,
      dailyReminderTime: src.profile.dailyReminderTime ?? next.profile.dailyReminderTime,
      missionReminderLeadMinutes:
        src.profile.missionReminderLeadMinutes ?? next.profile.missionReminderLeadMinutes,
      focusEndAlertEnabled: src.profile.focusEndAlertEnabled ?? next.profile.focusEndAlertEnabled,
      chatResponseFont: src.profile.chatResponseFont ?? next.profile.chatResponseFont,
      weeklyReviewReminderEnabled:
        src.profile.weeklyReviewReminderEnabled ?? next.profile.weeklyReviewReminderEnabled,
    };
  }

  if (selected.has('habits') && Array.isArray(src.habits)) {
    next.habits = structuredClone(src.habits);
  }

  if (selected.has('missions') && Array.isArray(src.missions)) {
    next.missions = structuredClone(src.missions);
  }

  if (selected.has('internal_calendar')) {
    if (Array.isArray(src.freeWindows)) {
      next.freeWindows = structuredClone(src.freeWindows);
    }
    if (Array.isArray(src.focusSessions)) {
      next.focusSessions = structuredClone(src.focusSessions);
    }
    if (Array.isArray(src.blockedDistractions)) {
      next.blockedDistractions = structuredClone(src.blockedDistractions);
    }
  }

  if (selected.has('projects')) {
    const srcAny = src as unknown as Record<string, unknown>;
    const nextAny = next as unknown as Record<string, unknown>;
    if (srcAny.projects !== undefined) {
      nextAny.projects = structuredClone(srcAny.projects);
    }
    if (src.profile?.professionCustomTopic !== undefined) {
      next.profile = { ...next.profile, professionCustomTopic: src.profile.professionCustomTopic };
    }
  }

  if (selected.has('conversations')) {
    if (Array.isArray(src.chatThreads)) {
      next.chatThreads = structuredClone(src.chatThreads);
    }
    if (Array.isArray(src.chatMessages)) {
      next.chatMessages = structuredClone(src.chatMessages);
    }
    if (typeof src.activeChatId === 'string') {
      next.activeChatId = src.activeChatId;
    }
  }

  if (selected.has('rpg')) {
    if (typeof src.totalXp === 'number') {
      next.totalXp = src.totalXp;
    }
    if (typeof src.coins === 'number') {
      next.coins = src.coins;
    }
    if (typeof src.lifetimeCompleted === 'number') {
      next.lifetimeCompleted = src.lifetimeCompleted;
    }
    if (Array.isArray(src.attributes)) {
      next.attributes = structuredClone(src.attributes);
    }
    if (Array.isArray(src.rewards)) {
      next.rewards = structuredClone(src.rewards);
    }
    if (Array.isArray(src.redemptions)) {
      next.redemptions = structuredClone(src.redemptions);
    }
  }

  if (selected.has('objectives')) {
    const srcAny = src as unknown as Record<string, unknown>;
    const nextAny = next as unknown as Record<string, unknown>;
    if (srcAny.objectives !== undefined) {
      nextAny.objectives = structuredClone(srcAny.objectives);
    }
    if (src.profile?.primaryGoal !== undefined) {
      next.profile = { ...next.profile, primaryGoal: src.profile.primaryGoal };
    }
  }

  if (selected.has('operational_history')) {
    if (Array.isArray(src.sundayReviews)) {
      next.sundayReviews = structuredClone(src.sundayReviews);
    }
    if (Array.isArray(src.weeklyHistory)) {
      next.weeklyHistory = structuredClone(src.weeklyHistory);
    }
  }

  if (selected.has('orion_memories')) {
    const restoredMem = params.backupPayload.orionMemories.length > 0
      ? params.backupPayload.orionMemories
      : Array.isArray(src.orionMemories)
        ? src.orionMemories
        : [];
    next.orionMemories = structuredClone(restoredMem);
  }

  const nextMemories = selected.has('orion_memories')
    ? structuredClone(params.backupPayload.orionMemories)
    : undefined;
  const nextAutomationRules = selected.has('automations')
    ? structuredClone(params.backupPayload.automationRules)
    : undefined;

  return {
    nextState: next,
    ...(nextMemories !== undefined ? { nextMemories } : {}),
    ...(nextAutomationRules !== undefined ? { nextAutomationRules } : {}),
  };
}
