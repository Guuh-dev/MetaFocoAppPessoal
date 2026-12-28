export type FirebaseEnvironment = 'development' | 'staging' | 'production';

export interface FirebaseClientConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

export type FirebaseEnvInput = Record<string, string | boolean | undefined>;

export interface ResolvedFirebaseConfig {
  env: FirebaseEnvironment;
  source: 'env' | 'applet-config' | 'applet-config-with-dev-overrides';
  config: FirebaseClientConfig;
  firestoreDatabaseId: string;
}

const REQUIRED_STAGING_FIELDS: ReadonlyArray<{
  envKey:
    | 'VITE_FIREBASE_PROJECT_ID'
    | 'VITE_FIREBASE_API_KEY'
    | 'VITE_FIREBASE_AUTH_DOMAIN'
    | 'VITE_FIREBASE_APP_ID';
  configKey: 'projectId' | 'apiKey' | 'authDomain' | 'appId';
}> = [
  { envKey: 'VITE_FIREBASE_PROJECT_ID', configKey: 'projectId' },
  { envKey: 'VITE_FIREBASE_API_KEY', configKey: 'apiKey' },
  { envKey: 'VITE_FIREBASE_AUTH_DOMAIN', configKey: 'authDomain' },
  { envKey: 'VITE_FIREBASE_APP_ID', configKey: 'appId' },
];

function readEnvString(env: FirebaseEnvInput, key: string): string | undefined {
  const raw = env[key];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveFirebaseEnvironment(env: FirebaseEnvInput): FirebaseEnvironment {
  const explicit = readEnvString(env, 'VITE_FIREBASE_ENV')?.toLowerCase();
  if (explicit) {
    if (explicit === 'development' || explicit === 'staging' || explicit === 'production') {
      return explicit;
    }
    throw new Error(
      'FIREBASE_ENV_INVALID: VITE_FIREBASE_ENV must be one of development, staging, or production.',
    );
  }

  const mode = readEnvString(env, 'MODE')?.toLowerCase();
  if (mode === 'staging') return 'staging';
  if (mode === 'production') return 'production';
  return 'development';
}

function readFirebaseEnvOverrides(env: FirebaseEnvInput): Partial<FirebaseClientConfig> {
  const overrides: Partial<FirebaseClientConfig> = {};
  const projectId = readEnvString(env, 'VITE_FIREBASE_PROJECT_ID');
  const apiKey = readEnvString(env, 'VITE_FIREBASE_API_KEY');
  const authDomain = readEnvString(env, 'VITE_FIREBASE_AUTH_DOMAIN');
  const appId = readEnvString(env, 'VITE_FIREBASE_APP_ID');
  const firestoreDatabaseId = readEnvString(env, 'VITE_FIREBASE_FIRESTORE_DATABASE_ID');
  const storageBucket = readEnvString(env, 'VITE_FIREBASE_STORAGE_BUCKET');
  const messagingSenderId = readEnvString(env, 'VITE_FIREBASE_MESSAGING_SENDER_ID');
  const measurementId = readEnvString(env, 'VITE_FIREBASE_MEASUREMENT_ID');

  if (projectId) overrides.projectId = projectId;
  if (apiKey) overrides.apiKey = apiKey;
  if (authDomain) overrides.authDomain = authDomain;
  if (appId) overrides.appId = appId;
  if (firestoreDatabaseId) overrides.firestoreDatabaseId = firestoreDatabaseId;
  if (storageBucket) overrides.storageBucket = storageBucket;
  if (messagingSenderId) overrides.messagingSenderId = messagingSenderId;
  if (measurementId) overrides.measurementId = measurementId;

  return overrides;
}

export function resolveFirebaseConfig(
  env: FirebaseEnvInput,
  productionFallback: FirebaseClientConfig,
): ResolvedFirebaseConfig {
  const firebaseEnv = resolveFirebaseEnvironment(env);
  const prodCopy: FirebaseClientConfig = { ...productionFallback };
  const prodProjectId = prodCopy.projectId.trim();

  if (firebaseEnv === 'production') {
    const dbId = prodCopy.firestoreDatabaseId?.trim() || '(default)';
    return {
      env: 'production',
      source: 'applet-config',
      config: prodCopy,
      firestoreDatabaseId: dbId,
    };
  }

  const overrides = readFirebaseEnvOverrides(env);

  if (firebaseEnv === 'staging') {
    const missingKeys = REQUIRED_STAGING_FIELDS.filter(({ configKey }) => !overrides[configKey]).map(
      ({ envKey }) => envKey,
    );

    if (missingKeys.length > 0) {
      throw new Error(
        `FIREBASE_STAGING_CONFIG_MISSING: missing required staging variables (${missingKeys.join(', ')}).`,
      );
    }

    if (overrides.projectId === prodProjectId) {
      throw new Error(
        'FIREBASE_STAGING_MUST_BE_ISOLATED: VITE_FIREBASE_PROJECT_ID must differ from the production Firebase projectId.',
      );
    }

    const dbId = overrides.firestoreDatabaseId?.trim() || '(default)';
    const stagingConfig: FirebaseClientConfig = {
      projectId: overrides.projectId!,
      apiKey: overrides.apiKey!,
      authDomain: overrides.authDomain!,
      appId: overrides.appId!,
      firestoreDatabaseId: dbId,
      ...(overrides.storageBucket ? { storageBucket: overrides.storageBucket } : {}),
      ...(overrides.messagingSenderId ? { messagingSenderId: overrides.messagingSenderId } : {}),
      ...(overrides.measurementId ? { measurementId: overrides.measurementId } : {}),
    };

    return {
      env: 'staging',
      source: 'env',
      config: stagingConfig,
      firestoreDatabaseId: dbId,
    };
  }

  // development: allow full env override or fall back to applet-config with optional dev overrides
  const hasAllRequired = REQUIRED_STAGING_FIELDS.every(({ configKey }) => Boolean(overrides[configKey]));
  const hasAnyOverride = Object.keys(overrides).length > 0;

  if (hasAllRequired) {
    const dbId = overrides.firestoreDatabaseId?.trim() || '(default)';
    const devConfig: FirebaseClientConfig = {
      projectId: overrides.projectId!,
      apiKey: overrides.apiKey!,
      authDomain: overrides.authDomain!,
      appId: overrides.appId!,
      firestoreDatabaseId: dbId,
      ...(overrides.storageBucket ? { storageBucket: overrides.storageBucket } : {}),
      ...(overrides.messagingSenderId ? { messagingSenderId: overrides.messagingSenderId } : {}),
      ...(overrides.measurementId ? { measurementId: overrides.measurementId } : {}),
    };
    return {
      env: 'development',
      source: 'env',
      config: devConfig,
      firestoreDatabaseId: dbId,
    };
  }

  const mergedConfig: FirebaseClientConfig = {
    ...prodCopy,
    ...overrides,
  };
  const dbId =
    overrides.firestoreDatabaseId?.trim() || prodCopy.firestoreDatabaseId?.trim() || '(default)';
  return {
    env: 'development',
    source: hasAnyOverride ? 'applet-config-with-dev-overrides' : 'applet-config',
    config: mergedConfig,
    firestoreDatabaseId: dbId,
  };
}
