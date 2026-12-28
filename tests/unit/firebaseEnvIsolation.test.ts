import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  resolveFirebaseConfig,
  resolveFirebaseEnvironment,
  type FirebaseClientConfig,
} from '../../src/services/firebaseConfig.ts';

const PROD_FIXTURE: FirebaseClientConfig = {
  projectId: 'prod-fixture-project-id',
  appId: '1:100000000000:web:prod000000000000000000',
  apiKey: 'fake-prod-web-key-placeholder',
  authDomain: 'prod-fixture-project-id.firebaseapp.com',
  firestoreDatabaseId: 'prod-db-id',
  storageBucket: 'prod-fixture-project-id.firebasestorage.app',
  messagingSenderId: '100000000000',
};

test('resolveFirebaseEnvironment detects staging, production, and development correctly', () => {
  assert.equal(resolveFirebaseEnvironment({ VITE_FIREBASE_ENV: 'staging' }), 'staging');
  assert.equal(resolveFirebaseEnvironment({ VITE_FIREBASE_ENV: 'production' }), 'production');
  assert.equal(resolveFirebaseEnvironment({ VITE_FIREBASE_ENV: 'development' }), 'development');
  assert.equal(resolveFirebaseEnvironment({ MODE: 'staging' }), 'staging');
  assert.equal(resolveFirebaseEnvironment({ MODE: 'production' }), 'production');
  assert.equal(resolveFirebaseEnvironment({ MODE: 'test' }), 'development');
  assert.equal(resolveFirebaseEnvironment({}), 'development');
  assert.throws(
    () => resolveFirebaseEnvironment({ VITE_FIREBASE_ENV: 'unknown-env' }),
    /FIREBASE_ENV_INVALID/,
  );
});

test('staging missing required vars throws FIREBASE_STAGING_CONFIG_MISSING listing names only', () => {
  const sentinelSecret = 'do-not-leak-this-value-12345';
  assert.throws(
    () =>
      resolveFirebaseConfig(
        {
          VITE_FIREBASE_ENV: 'staging',
          VITE_FIREBASE_PROJECT_ID: 'staging-isolated-proj',
          VITE_FIREBASE_API_KEY: sentinelSecret,
        },
        PROD_FIXTURE,
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /FIREBASE_STAGING_CONFIG_MISSING/);
      assert.match(err.message, /VITE_FIREBASE_AUTH_DOMAIN/);
      assert.match(err.message, /VITE_FIREBASE_APP_ID/);
      assert.doesNotMatch(err.message, new RegExp(sentinelSecret));
      assert.doesNotMatch(err.message, /staging-isolated-proj/);
      return true;
    },
  );
});

test('staging matching production projectId throws FIREBASE_STAGING_MUST_BE_ISOLATED', () => {
  assert.throws(
    () =>
      resolveFirebaseConfig(
        {
          VITE_FIREBASE_ENV: 'staging',
          VITE_FIREBASE_PROJECT_ID: PROD_FIXTURE.projectId,
          VITE_FIREBASE_API_KEY: 'fake-staging-web-key',
          VITE_FIREBASE_AUTH_DOMAIN: 'staging.firebaseapp.com',
          VITE_FIREBASE_APP_ID: '1:200000000000:web:staging000000000000',
        },
        PROD_FIXTURE,
      ),
    /FIREBASE_STAGING_MUST_BE_ISOLATED/,
  );
});

test('valid staging env returns completely isolated config without falling back to production', () => {
  const resolved = resolveFirebaseConfig(
    {
      VITE_FIREBASE_ENV: 'staging',
      VITE_FIREBASE_PROJECT_ID: 'meta-staging-isolated',
      VITE_FIREBASE_API_KEY: 'fake-staging-web-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'meta-staging-isolated.firebaseapp.com',
      VITE_FIREBASE_APP_ID: '1:200000000000:web:staging123456',
      VITE_FIREBASE_FIRESTORE_DATABASE_ID: 'staging-db',
      VITE_FIREBASE_STORAGE_BUCKET: 'meta-staging-isolated.firebasestorage.app',
    },
    PROD_FIXTURE,
  );

  assert.equal(resolved.env, 'staging');
  assert.equal(resolved.source, 'env');
  assert.equal(resolved.config.projectId, 'meta-staging-isolated');
  assert.equal(resolved.config.apiKey, 'fake-staging-web-key');
  assert.equal(resolved.config.authDomain, 'meta-staging-isolated.firebaseapp.com');
  assert.equal(resolved.config.appId, '1:200000000000:web:staging123456');
  assert.equal(resolved.firestoreDatabaseId, 'staging-db');
  assert.equal(resolved.config.messagingSenderId, undefined);
});

test('staging defaults firestoreDatabaseId to (default), never to production hardcoded id', () => {
  const resolved = resolveFirebaseConfig(
    {
      MODE: 'staging',
      VITE_FIREBASE_PROJECT_ID: 'meta-staging-no-dbid',
      VITE_FIREBASE_API_KEY: 'fake-staging-web-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'meta-staging-no-dbid.firebaseapp.com',
      VITE_FIREBASE_APP_ID: '1:200000000000:web:staging999999',
    },
    PROD_FIXTURE,
  );

  assert.equal(resolved.env, 'staging');
  assert.equal(resolved.firestoreDatabaseId, '(default)');
  assert.notEqual(resolved.firestoreDatabaseId, PROD_FIXTURE.firestoreDatabaseId);
});

test('production uses firebase-applet-config.json without mutation', () => {
  const realConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const rawBefore = fs.readFileSync(realConfigPath, 'utf8');
  const parsed = JSON.parse(rawBefore) as FirebaseClientConfig;
  const snapshot = structuredClone(parsed);

  const resolved = resolveFirebaseConfig(
    {
      VITE_FIREBASE_ENV: 'production',
      VITE_FIREBASE_PROJECT_ID: 'should-not-override-prod',
    },
    parsed,
  );

  assert.equal(resolved.env, 'production');
  assert.equal(resolved.source, 'applet-config');
  assert.equal(resolved.config.projectId, snapshot.projectId);
  assert.equal(resolved.config.appId, snapshot.appId);
  assert.equal(resolved.firestoreDatabaseId, snapshot.firestoreDatabaseId);
  assert.deepEqual(parsed, snapshot);
  assert.equal(fs.readFileSync(realConfigPath, 'utf8'), rawBefore);
});
