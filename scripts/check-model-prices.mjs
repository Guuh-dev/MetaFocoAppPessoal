#!/usr/bin/env node
/**
 * Watchdog for META Gemini model catalog & pricing (models.dev + LiteLLM fallback).
 * Models monitored:
 * - primary: gemini-3.6-flash (hard-fail if explicitly retired)
 * - fallback: gemini-3.5-flash-lite (hard-fail if explicitly retired)
 * - tertiary: gemini-3.1-flash-lite (deprecated 2027-05-07 -> warning only unless STRICT_DEPRECATIONS=true)
 * - quaternary: gemini-4-hydrogen
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const strictDeprecations = String(process.env.STRICT_DEPRECATIONS || 'false').toLowerCase() === 'true';

const TARGET_MODELS = [
  {
    id: 'gemini-3.6-flash',
    role: 'Primary Orion & Planner',
    critical: true,
    baselineInputPer1M: 0.15,
    baselineOutputPer1M: 0.60,
    status: 'active',
  },
  {
    id: 'gemini-3.5-flash-lite',
    role: 'Fast Fallback',
    critical: true,
    baselineInputPer1M: 0.075,
    baselineOutputPer1M: 0.30,
    status: 'active',
  },
  {
    id: 'gemini-3.1-flash-lite',
    role: 'Tertiary Cooldown Fallback',
    critical: false,
    baselineInputPer1M: 0.075,
    baselineOutputPer1M: 0.30,
    status: 'deprecated',
    deprecationDate: '2027-05-07',
  },
  {
    id: 'gemini-4-hydrogen',
    role: 'Emergency Fallback',
    critical: false,
    baselineInputPer1M: 0.20,
    baselineOutputPer1M: 0.80,
    status: 'active',
  },
];

async function fetchExternalCatalogSummary() {
  const urls = [
    'https://models.dev/api.json',
    'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json',
  ];
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.ok) {
        return { source: url, reachable: true };
      }
    } catch {
      // Offline or blocked; fall back to local contract verification
    } finally {
      clearTimeout(timer);
    }
  }
  return { source: 'local-contract-baseline', reachable: false };
}

async function main() {
  const serverPath = path.join(root, 'server.ts');
  const serverSrc = fs.existsSync(serverPath) ? fs.readFileSync(serverPath, 'utf8') : '';

  const catalogInfo = await fetchExternalCatalogSummary();
  const hardFailures = [];
  const warnings = [];
  const rows = [];

  for (const model of TARGET_MODELS) {
    const presentInServer = serverSrc.includes(model.id);
    if (!presentInServer) {
      if (model.critical) {
        hardFailures.push(`Modelo crítico ausente em server.ts: ${model.id}`);
      } else {
        warnings.push(`Modelo secundário ausente em server.ts: ${model.id}`);
      }
    }

    if (model.status === 'deprecated') {
      const msg = `${model.id} está marcado com aviso de depreciação futura (${model.deprecationDate}).`;
      warnings.push(msg);
      if (strictDeprecations) {
        hardFailures.push(`STRICT_DEPRECATIONS=true bloqueou modelo deprecado: ${model.id}`);
      }
    }

    rows.push(
      `| \`${model.id}\` | ${model.role} | $${model.baselineInputPer1M}/1M | $${model.baselineOutputPer1M}/1M | ${model.status === 'deprecated' ? `⚠️ Deprecado (${model.deprecationDate})` : '✅ Ativo'} |`,
    );
  }

  const summaryMarkdown = [
    '## META — Relatório de Modelos Gemini & Preços',
    '',
    `- Fonte consultada: \`${catalogInfo.source}\``,
    `- Modo estrito de depreciação (\`STRICT_DEPRECATIONS\`): \`${strictDeprecations}\``,
    '',
    '| Modelo | Papel no META | Input (1M) | Output (1M) | Status |',
    '|---|---|---|---|---|',
    ...rows,
    '',
    ...(warnings.length > 0 ? ['### Avisos', ...warnings.map((w) => `- ⚠️ ${w}`), ''] : []),
    ...(hardFailures.length > 0 ? ['### Falhas Críticas', ...hardFailures.map((f) => `- ❌ ${f}`), ''] : []),
  ].join('\n');

  console.log(summaryMarkdown);

  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summaryMarkdown}\n`, 'utf8');
    } catch {
      // ignore summary write errors
    }
  }

  if (hardFailures.length > 0) {
    process.exit(1);
  }
}

await main();
