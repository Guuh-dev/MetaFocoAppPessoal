import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createOrionIntelligenceRouter } from '../../server/orion/intelligence/runtimeBridge';
import { createObservabilityEngine } from '../../server/observability/observabilityEngine';

function authenticatedApp(router: express.Router) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as express.Request & { ownerSession?: { sub: string } }).ownerSession = { sub: 'qa-owner' };
    next();
  });
  app.use('/api/orion/intelligence', router);
  const server = app.listen(0);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server failed to bind');
  return { server, url: `http://127.0.0.1:${address.port}/api/orion/intelligence` };
}

test('runtime context tool scopes memories to authenticated account and records Orion activity', async (t) => {
  const observability = createObservabilityEngine({ env: 'test' });
  const { server, url } = authenticatedApp(createOrionIntelligenceRouter({ observability }));
  t.after(() => server.close());
  const response = await fetch(`${url}/classify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: 'Planeje meu estudo de TypeScript para esta semana',
      memories: [
        { id: 'owned', accountId: 'qa-owner', content: 'Estudo TypeScript', category: 'estudo', layer: 'semantic', validity: 'valid', confidence: 0.9, provenance: { source: 'user', triggeredAt: new Date().toISOString() }, temporal: { createdAt: new Date().toISOString(), lastAccessedAt: new Date().toISOString(), accessCount: 0, relevanceScore: 1 } },
        { id: 'foreign', accountId: 'other-owner', content: 'Other account memory', category: 'estudo', layer: 'semantic', validity: 'valid', confidence: 0.9, provenance: { source: 'user', triggeredAt: new Date().toISOString() }, temporal: { createdAt: new Date().toISOString(), lastAccessedAt: new Date().toISOString(), accessCount: 0, relevanceScore: 1 } },
      ],
      billingTier: 'paid',
    }),
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { context: { memoryCount: number } };
  assert.equal(body.context.memoryCount, 1);
  assert.equal(observability.getMetricsSnapshot().orion.toolCallsTotal, 1);
});

test('runtime P6/P7 pipeline requires explicit consent and honestly reports absent provider', async (t) => {
  const { server, url } = authenticatedApp(createOrionIntelligenceRouter());
  t.after(() => server.close());
  const noConsent = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Explique um conceito de programação' }),
  });
  assert.equal(noConsent.status, 428);
  const noProvider = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Explique um conceito de programação', externalAiConsent: true }),
  });
  assert.equal(noProvider.status, 503);
});

test('runtime P6/P7 pipeline invokes an injected mock after explicit consent', async (t) => {
  let invoked = false;
  const { server, url } = authenticatedApp(createOrionIntelligenceRouter({
    invokeProvider: async ({ model, prompt, signal }) => {
      assert.equal(signal?.aborted, false);
      invoked = true;
      return { text: `mock response for ${prompt}`, promptTokens: 30, completionTokens: 8, costUSD: 0, provider: 'google', model };
    },
  }));
  t.after(() => server.close());
  const response = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'Explique um conceito de programação', externalAiConsent: true }),
  });
  assert.equal(response.status, 200);
  const body = await response.json() as { text: string; tokensUsed: number };
  assert.match(body.text, /^mock response/);
  assert.equal(body.tokensUsed, 38);
  assert.equal(invoked, true);
});
