/**
 * Shared credential resolvers for server integrations and Orion research tools.
 * Lightweight module (no WhatsApp/Baileys imports) so Orion modules stay decoupled.
 * Values are never logged or returned by telemetry; only presence/usage matters.
 */

/**
 * INT-04: accept both legacy and vault-aligned env names for the Tavily key.
 */
export function resolveTavilyApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.TAVILY_API_KEY?.trim() || env.TAVILY_INTEGRATION_API_KEY?.trim() || '';
}

/**
 * INT-05: accept both legacy and vault-aligned env names for the GitHub token.
 */
export function resolveGitHubToken(env: NodeJS.ProcessEnv = process.env): string {
  return env.GITHUB_TOKEN?.trim() || env.GITHUB_INTEGRATION_TOKEN?.trim() || '';
}
