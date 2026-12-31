/**
 * Orion runtime availability policy.
 *
 * `ORION_ENABLED=false` (or 0/off/disabled/no) is an explicit fail-closed switch:
 * no provider key is required and no provider client may be constructed or called.
 * Invalid explicit values fail closed as `invalid` instead of enabling a provider.
 */
export type OrionEnabledFlag = 'enabled' | 'disabled' | 'invalid' | 'unspecified';
export type OrionRuntimeStatus = 'disabled' | 'invalid' | 'unconfigured' | 'configured';

export function parseOrionEnabledFlag(env: NodeJS.ProcessEnv | Record<string, string | undefined>): OrionEnabledFlag {
  const raw = typeof env.ORION_ENABLED === 'string' ? env.ORION_ENABLED.trim().toLowerCase() : '';
  if (!raw) return 'unspecified';
  if (['false', '0', 'off', 'disabled', 'disable', 'no'].includes(raw)) return 'disabled';
  if (['true', '1', 'on', 'enabled', 'enable', 'yes'].includes(raw)) return 'enabled';
  return 'invalid';
}

export function isOrionExplicitlyDisabled(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
): boolean {
  return parseOrionEnabledFlag(env) === 'disabled';
}

export function getOrionRuntimeStatus(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
): { status: OrionRuntimeStatus; enabled: boolean; configured: boolean; reason?: string } {
  const flag = parseOrionEnabledFlag(env);
  if (flag === 'disabled') {
    return { status: 'disabled', enabled: false, configured: false, reason: 'ORION_ENABLED=false' };
  }
  if (flag === 'invalid') {
    return { status: 'invalid', enabled: false, configured: false, reason: 'ORION_ENABLED must be true/false' };
  }
  const key = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  const configured = Boolean(key) && key !== 'MY_GEMINI_API_KEY';
  return {
    status: configured ? 'configured' : 'unconfigured',
    enabled: true,
    configured,
    ...(configured ? {} : { reason: 'GEMINI_API_KEY is missing' }),
  };
}
