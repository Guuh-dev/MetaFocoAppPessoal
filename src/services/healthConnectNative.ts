import { Capacitor, registerPlugin } from '@capacitor/core';

export interface HealthConnectSummary {
  windowStart: string;
  windowEnd: string;
  syncedAt: string;
  steps: number | null;
  exerciseSessions: number | null;
  exerciseMinutes: number | null;
  sleepSessions: number | null;
  sleepMinutes: number | null;
  sourcePackages: string[];
  persistedByMeta: false;
}

interface HealthConnectPlugin {
  availability(): Promise<{ status: 'available' | 'provider_update_required' | 'unavailable'; available: boolean }>;
  permissions(): Promise<{ steps: boolean; exercise: boolean; sleep: boolean; granted: string[] }>;
  requestHealthPermissions(options?: { categories: Array<'steps' | 'exercise' | 'sleep'> }): Promise<{ granted: string[] }>;
  readSummary(): Promise<HealthConnectSummary>;
  revokePermissions(): Promise<{ revoked: boolean; persistedByMeta: false }>;
}

const nativeHealth = registerPlugin<HealthConnectPlugin>('MetaHealthConnect');

export const healthConnectNative = {
  isAndroid: () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android',
  availability: () => nativeHealth.availability(),
  permissions: () => nativeHealth.permissions(),
  requestPermissions: (categories: Array<'steps' | 'exercise' | 'sleep'>) =>
    nativeHealth.requestHealthPermissions({ categories }),
  readSummary: () => nativeHealth.readSummary(),
  revokePermissions: () => nativeHealth.revokePermissions(),
};
