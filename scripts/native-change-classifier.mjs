#!/usr/bin/env node
/**
 * Classifies changed repository file paths into native APK vs web OTA vs backend changes.
 */

const NATIVE_EXACT_FILES = new Set([
  'capacitor.config.ts',
  'capacitor.config.json',
  'public/icon.svg',
  'public/apple-touch-icon.png',
  'public/pwa-192x192.png',
  'public/pwa-512x512.png',
  'public/pwa-maskable-512x512.png',
]);

const BACKEND_EXACT_FILES = new Set([
  'server.ts',
  'serverIntegrations.ts',
  'Dockerfile',
  'docker-compose.yml',
  '.dockerignore',
  'firestore.rules',
  'firebase-blueprint.json',
]);

const OTA_EXACT_FILES = new Set([
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
  'metadata.json',
]);

function normalizeRepoPath(raw) {
  return String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '');
}

export function classifyChangedFiles(files = []) {
  const normalized = (Array.isArray(files) ? files : [])
    .map(normalizeRepoPath)
    .filter(Boolean);

  const nativeFiles = [];
  const otaFiles = [];
  const backendFiles = [];
  const otherFiles = [];

  for (const file of normalized) {
    if (file.startsWith('android/') || NATIVE_EXACT_FILES.has(file)) {
      nativeFiles.push(file);
      continue;
    }

    if (BACKEND_EXACT_FILES.has(file) || file.startsWith('skills/')) {
      backendFiles.push(file);
      continue;
    }

    if (
      OTA_EXACT_FILES.has(file) ||
      (file.startsWith('src/') && !file.endsWith('.test.ts') && !file.endsWith('.test.tsx')) ||
      (file.startsWith('public/') && !file.startsWith('public/assets/aistudio/'))
    ) {
      otaFiles.push(file);
      continue;
    }

    otherFiles.push(file);
  }

  const nativeChanged = nativeFiles.length > 0;
  const backendChanged = backendFiles.length > 0;
  // When native changes exist, a new APK build takes precedence over an OTA-only bundle
  const otaChanged = !nativeChanged && otaFiles.length > 0;

  let decision = 'none';
  if (nativeChanged) {
    decision = 'native_apk_required';
  } else if (otaChanged) {
    decision = 'ota_bundle_eligible';
  } else if (backendChanged) {
    decision = 'backend_only';
  }

  return {
    nativeChanged,
    otaChanged,
    backendChanged,
    decision,
    nativeFiles,
    otaFiles,
    backendFiles,
    otherFiles,
  };
}

export const classifyNativeChanges = classifyChangedFiles;
export const classifyChanges = classifyChangedFiles;
