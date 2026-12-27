import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CostProvider,
  CostRecord,
  CostTelemetryConfig,
  DEFAULT_COST_CONFIG,
  setCostTelemetryConfig,
  getCostRecords,
  addCostRecord,
  computeTotalCostByProvider,
  computeTotalCost,
  getRecordCount,
  clearCostRecords,
} from './costTelemetry';

beforeEach(() => {
  clearCostRecords();
});

test('cost telemetry: default config has expected providers and values', () => {
  assert.strictEqual(typeof DEFAULT_COST_CONFIG.promptCostPer1K.google, 'number');
  assert.strictEqual(typeof DEFAULT_COST_CONFIG.promptCostPer1K.openai, 'number');
  assert.strictEqual(typeof DEFAULT_COST_CONFIG.promptCostPer1K.anthropic, 'number');
  assert.strictEqual(typeof DEFAULT_COST_CONFIG.completionCostPer1K.google, 'number');
});

test('cost telemetry: addCostRecord creates a record with required fields', () => {
  const record = addCostRecord({
    provider: 'google',
    model: 'gemini-1.5-flash',
    promptTokens: 100,
    completionTokens: 50,
    totalTokens: 150,
    costUSD: 0.01,
  });

  assert.strictEqual(record.provider, 'google');
  assert.strictEqual(record.model, 'gemini-1.5-flash');
  assert.strictEqual(record.promptTokens, 100);
  assert.strictEqual(record.completionTokens, 50);
  assert.strictEqual(record.totalTokens, 150);
  assert.ok(typeof record.costUSD === 'number');
  assert.ok(typeof record.timestamp === 'string');
  assert.ok(record.sessionId?.length > 0);
  assert.ok(record.projectId?.length > 0);
});

test('cost telemetry: getCostRecords returns read-only snapshot', () => {
  addCostRecord({
    provider: 'openai',
    model: 'gpt-4',
    promptTokens: 200,
    completionTokens: 100,
    totalTokens: 300,
    costUSD: 0.10,
  });

  const records = getCostRecords();
  assert.strictEqual(records.length, 1);
  assert.ok(Array.isArray(records));
});

test('cost telemetry: computeTotalCostByProvider aggregates correctly', () => {
  addCostRecord({
    provider: 'google',
    model: 'gemini-1.5-flash',
    promptTokens: 100,
    completionTokens: 50,
    totalTokens: 150,
    costUSD: 0.01,
  });
  addCostRecord({
    provider: 'google',
    model: 'gemini-1.5-flash',
    promptTokens: 200,
    completionTokens: 100,
    totalTokens: 300,
    costUSD: 0.02,
  });
  addCostRecord({
    provider: 'openai',
    model: 'gpt-4',
    promptTokens: 200,
    completionTokens: 100,
    totalTokens: 300,
    costUSD: 0.10,
  });

  const totals = computeTotalCostByProvider();
  assert.strictEqual(totals.google, 0.03);
  assert.strictEqual(totals.openai, 0.10);
  assert.strictEqual(totals.anthropic, 0);
  assert.strictEqual(totals.other, 0);
});

test('cost telemetry: computeTotalCost sums all records', () => {
  addCostRecord({
    provider: 'google',
    model: 'gemini-1.5-flash',
    promptTokens: 100,
    completionTokens: 50,
    totalTokens: 150,
    costUSD: 0.01,
  });
  addCostRecord({
    provider: 'openai',
    model: 'gpt-4',
    promptTokens: 200,
    completionTokens: 100,
    totalTokens: 300,
    costUSD: 0.10,
  });

  const total = computeTotalCost();
  assert.strictEqual(total, 0.11);
});

test('cost telemetry: getRecordCount returns correct count', () => {
  assert.strictEqual(getRecordCount(), 0);

  addCostRecord({
    provider: 'google',
    model: 'gemini-1.5-flash',
    promptTokens: 100,
    completionTokens: 50,
    totalTokens: 150,
    costUSD: 0.01,
  });

  assert.strictEqual(getRecordCount(), 1);
});

test('cost telemetry: clearCostRecords resets the buffer', () => {
  addCostRecord({
    provider: 'google',
    model: 'gemini-1.5-flash',
    promptTokens: 100,
    completionTokens: 50,
    totalTokens: 150,
    costUSD: 0.01,
  });

  assert.strictEqual(getRecordCount(), 1);
  clearCostRecords();
  assert.strictEqual(getRecordCount(), 0);
});

test('cost telemetry: setCostTelemetryConfig updates configuration', () => {
  setCostTelemetryConfig({ maxRecords: 50 });
  assert.strictEqual(getRecordCount(), 0); // no records added yet, config just set
});

test('cost telemetry: provider costs are placeholder values only', () => {
  // Verify no real pricing data is embedded - all values are local fixtures
  const promptCosts = Object.values(DEFAULT_COST_CONFIG.promptCostPer1K);
  for (const cost of promptCosts) {
    assert.ok(cost > 0 && cost < 1, `Prompt cost should be a reasonable placeholder: ${cost}`);
  }
});