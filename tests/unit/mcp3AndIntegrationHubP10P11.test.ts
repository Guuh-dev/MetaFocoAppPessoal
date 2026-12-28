import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMcpCapabilitiesManifest,
  MCP_CLIENT_COMPATIBILITY,
  MCP_RESOURCES_REGISTRY,
} from '../../server/mcp/capabilitiesRegistry';
import {
  IntegrationRegistry,
  type IntegrationId,
} from '../../server/integrations/integrationHub';
import {
  validateAttachment,
  validateSafeExternalUrl,
} from '../../server/orion/intelligence/researchEngine';

describe('P10 — MCP 3.0 Capabilities & Compatibility', () => {
  it('exposes canonical security guarantees, tools, resources, and honest client matrix', () => {
    const manifest = buildMcpCapabilitiesManifest();
    assert.equal(manifest.security.auth, 'bearer_sha256_timing_safe');
    assert.equal(manifest.security.hitlDefaultForWrites, true);
    assert.equal(manifest.security.idempotencyEnforced, true);
    assert.equal(manifest.security.undoSupported, true);
    assert.equal(manifest.security.externalContentCanGrantPermissions, false);
    assert.ok(manifest.tools.length >= 4);
    assert.equal(manifest.resources.length, MCP_RESOURCES_REGISTRY.length);
    assert.equal(manifest.clients.length, MCP_CLIENT_COMPATIBILITY.length);

    const clientIds = manifest.clients.map((c) => c.id);
    assert.ok(clientIds.includes('muse'));
    assert.ok(clientIds.includes('chatgpt'));
    assert.ok(clientIds.includes('claude'));
    assert.ok(clientIds.includes('generic_mcp'));
  });
});

describe('P11 — Integration Hub', () => {
  it('registers all 9 canonical connectors with honest non-simulated statuses and env ref names only', () => {
    const registry = new IntegrationRegistry({});
    const connectors = registry.list();
    assert.equal(connectors.length, 9);

    const expectedIds: IntegrationId[] = [
      'google_calendar',
      'gmail',
      'google_drive',
      'google_tasks',
      'github',
      'telegram',
      'whatsapp',
      'health_connect',
      'home_assistant',
    ];
    for (const id of expectedIds) {
      const c = connectors.find((x) => x.id === id);
      assert.ok(c, `Missing connector: ${id}`);
      assert.equal(c.configured, false);
      assert.equal(c.requiresHitlForWrites, true);
      assert.ok(c.status === 'implemented' || c.status === 'unavailable');
    }

    const withGithub = new IntegrationRegistry({ GITHUB_TOKEN: 'dummy-present-only' });
    const gh = withGithub.get('github');
    assert.equal(gh?.configured, true);
    assert.equal(gh?.status, 'configurable');
    // Ensure secret values are never exposed in descriptor
    assert.ok(!JSON.stringify(gh).includes('dummy-present-only'));
  });

  it('supports revocation and idempotent webhook delivery admission with sanitized audit', () => {
    const registry = new IntegrationRegistry({ GITHUB_TOKEN: 'dummy-present-only' });
    const first = registry.admitWebhookDelivery('github', 'del_001');
    assert.equal(first.accepted, true);
    const replay = registry.admitWebhookDelivery('github', 'del_001');
    assert.equal(replay.accepted, false);
    assert.equal(replay.reason, 'duplicate_delivery');
    const missing = registry.admitWebhookDelivery('github', '');
    assert.equal(missing.accepted, false);

    assert.equal(registry.revoke('github'), true);
    assert.equal(registry.get('github')?.status, 'unavailable');
    assert.equal(registry.get('github')?.configured, false);
    assert.ok(registry.getAuditLog().length >= 3);
  });
});

describe('P9 Hardening — SSRF obfuscation & magic bytes validation', () => {
  it('blocks numeric, hex, octal, and IPv4-mapped IPv6 SSRF bypasses', () => {
    const bypasses = [
      'http://2130706433/',
      'http://0x7f000001/',
      'http://0177.0.0.1/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:169.254.169.254]/',
      'http://[::]/',
    ];
    for (const url of bypasses) {
      assert.equal(validateSafeExternalUrl(url).ok, false, `Expected blocked: ${url}`);
    }
  });

  it('rejects spoofed binary MIME types when magic bytes do not match', () => {
    const fakePng = validateAttachment({
      fileName: 'evil.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      headerBytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), // MZ executable header
    });
    assert.equal(fakePng.ok, false);

    const validPng = validateAttachment({
      fileName: 'shot.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      headerBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    assert.equal(validPng.ok, true);

    const validPdf = validateAttachment({
      fileName: 'doc.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 512,
      headerBytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
    });
    assert.equal(validPdf.ok, true);
  });
});
