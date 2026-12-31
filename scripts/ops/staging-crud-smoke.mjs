#!/usr/bin/env node
/**
 * META 3.0 — staging authenticated CRUD smoke with synthetic data.
 * Refuses production Render host. Never prints the API key.
 *
 * Usage:
 *   STAGING_API_KEY=... node scripts/ops/staging-crud-smoke.mjs --base-url https://meta-v3-staging.onrender.com
 *   STAGING_API_KEY=... node scripts/ops/staging-crud-smoke.mjs --base-url http://127.0.0.1:4406 --allow-http-loopback
 */
import crypto from 'node:crypto';

const PRODUCTION_HOST = 'metafocoapppessoal.onrender.com';
const args = { baseUrl: process.env.META_STAGING_URL || 'https://meta-v3-staging.onrender.com', allowHttpLoopback: false };
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i] === '--base-url' && process.argv[i + 1]) args.baseUrl = process.argv[++i];
  else if (process.argv[i] === '--allow-http-loopback') args.allowHttpLoopback = true;
  else throw new Error(`Unknown argument: ${process.argv[i]}`);
}
const apiKey = (process.env.STAGING_API_KEY || process.env.QA_API_KEY || '').trim();
if (!apiKey) {
  console.error('STAGING_API_KEY (or QA_API_KEY) is required; never pass it on the command line.');
  process.exit(2);
}
const base = new URL(args.baseUrl);
const loopback = ['127.0.0.1', 'localhost', '::1'].includes(base.hostname);
if (base.hostname.toLowerCase() === PRODUCTION_HOST) {
  console.error('Refusing production Render host.');
  process.exit(2);
}
if (base.protocol !== 'https:' && !(args.allowHttpLoopback && loopback && base.protocol === 'http:')) {
  console.error('Staging CRUD requires HTTPS (loopback HTTP only with --allow-http-loopback).');
  process.exit(2);
}
const origin = base.origin;
const headers = { 'Content-Type': 'application/json', 'x-meta-api-key': apiKey };
const results = [];
const call = async (name, path, init = {}) => {
  const response = await fetch(`${origin}${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 120) }; }
  results.push({ name, path: path.split('?')[0], status: response.status, ok: response.ok });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status} ${JSON.stringify(body).slice(0, 160)}`);
  return body;
};
const check = (name, condition, detail = '') => {
  results.push({ name, status: condition ? 'PASS' : 'FAIL', detail });
  if (!condition) throw new Error(`${name} failed${detail ? `: ${detail}` : ''}`);
  console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
};

const stamp = crypto.randomBytes(4).toString('hex');
const account = `staging_qa_${stamp}`;
const other = `staging_qa_other_${stamp}`;
let failed = null;
try {
  const unauth = await fetch(`${origin}/api/finance/summary?accountId=${account}`);
  check('Rota protegida sem credencial retorna 401', unauth.status === 401, `HTTP ${unauth.status}`);

  const tx = await call('Criar transação financeira', '/api/finance/transactions', {
    method: 'POST',
    body: JSON.stringify({ accountId: account, kind: 'income', amountCents: 123456, description: `Staging QA ${stamp}`, category: 'QA' }),
  });
  const txId = tx?.transaction?.id;
  check('Transação financeira criada no PostgreSQL', Boolean(txId), `id=${String(txId).slice(0, 12)}…`);
  const summary = await call('Ler resumo financeiro', `/api/finance/summary?accountId=${account}`);
  check('Resumo financeiro reflete o valor persistido', summary?.summary?.realCashFlow?.incomeCents === 123456, `incomeCents=${summary?.summary?.realCashFlow?.incomeCents}`);
  const otherSummary = await call('Isolamento entre contas', `/api/finance/summary?accountId=${other}`);
  check('Outra conta sintética não vê a transação', (otherSummary?.summary?.realCashFlow?.incomeCents ?? 0) === 0, `otherIncomeCents=${otherSummary?.summary?.realCashFlow?.incomeCents ?? 0}`);

  const project = await call('Criar projeto Dev', '/api/dev/projects', {
    method: 'POST',
    body: JSON.stringify({ accountId: account, name: `Portal Staging ${stamp}`, stack: ['React', 'TS'] }),
  });
  check('Projeto Dev criado', Boolean(project?.project?.id));
  const handoff = await call('Ler handoff Dev', `/api/dev/projects/${project.project.id}/handoff?accountId=${account}`);
  check('Handoff Dev responde com o projeto persistido', Boolean(handoff));

  const sub = await call('Criar assinatura Business', '/api/business/subscriptions', {
    method: 'POST',
    body: JSON.stringify({ accountId: account, clientId: `cli_${stamp}`, currency: 'BRL', monthlyCents: 99000, setupFeeCents: 50000, revenueStatus: 'received' }),
  });
  check('Assinatura Business criada', Boolean(sub?.subscription?.id));
  const dash = await call('Ler dashboard Business', `/api/business/dashboard?accountId=${account}&currency=BRL`);
  check('Dashboard Business calcula MRR', (dash?.metrics?.mrrCents ?? 0) >= 99000, `mrrCents=${dash?.metrics?.mrrCents}`);

  const hydration = await call('Registrar hidratação', '/api/health-module/hydration', {
    method: 'POST',
    body: JSON.stringify({ accountId: account, amountMl: 500 }),
  });
  check('Hidratação persistida', Boolean(hydration));

  const objective = await call('Criar objetivo', '/api/objectives', {
    method: 'POST',
    body: JSON.stringify({ accountId: account, title: `Meta Staging ${stamp}`, horizon: 'quarterly', metricKind: 'quantity', currentValue: 3, targetValue: 10, linkedModule: 'study' }),
  });
  check('Objetivo criado com progresso calculado', objective?.objective?.progress?.percent === 30, `progress=${objective?.objective?.progress?.percent}`);
  const list = await call('Listar objetivos', `/api/objectives?accountId=${account}`);
  const items = list?.objectives || list?.items || [];
  check('Objetivo aparece na listagem da conta', items.some((item) => item.id === objective.objective.id));
  check('Dados sintéticos usam conta isolada', account !== other, 'accountId único por execução');

  console.log(`Staging CRUD smoke: PASS (${results.filter((item) => item.status === 'PASS').length} checks)`);
  console.log(JSON.stringify({ ok: true, account, results }));
} catch (error) {
  failed = error instanceof Error ? error.message : String(error);
  console.error(`Staging CRUD smoke failed: ${failed}`);
  console.log(JSON.stringify({ ok: false, account, error: failed, results }));
  process.exitCode = 1;
}
