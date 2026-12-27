/**
 * P10 — MCP 3.0 Canonical Capabilities & Client Compatibility Manifest.
 * Builds directly on top of MCP_TOOL_CATALOG without duplicating tool definitions.
 */

import { MCP_TOOL_CATALOG } from './toolCatalog';

export type McpClientId = 'muse' | 'chatgpt' | 'claude' | 'generic_mcp';

export interface McpClientCompatibility {
  id: McpClientId;
  name: string;
  transport: 'streamable_http';
  authMode: 'bearer_sha256';
  status: 'supported_protocol' | 'requires_https_endpoint';
  requirements: string[];
}

export interface McpCapabilitiesManifest {
  protocolVersion: string;
  serverVersion: string;
  security: {
    auth: 'bearer_sha256_timing_safe';
    scopesEnforced: boolean;
    hitlDefaultForWrites: boolean;
    idempotencyEnforced: boolean;
    dryRunSupported: boolean;
    undoSupported: boolean;
    executionReceipts: boolean;
    killSwitchSupported: boolean;
    accountIsolation: boolean;
    externalContentCanGrantPermissions: false;
  };
  tools: Array<{
    name: string;
    title: string;
    domain: string;
    requiredScope: string;
    defaultPolicy: string;
    readOnly: boolean;
    destructive: boolean;
    idempotent: boolean;
  }>;
  resources: Array<{
    uri: string;
    description: string;
    requiredScope: string;
  }>;
  clients: McpClientCompatibility[];
}

export const MCP_RESOURCES_REGISTRY: McpCapabilitiesManifest['resources'] = [
  {
    uri: 'meta://today',
    description: 'Snapshot da rotina de hoje ancorado no fuso do usuário.',
    requiredScope: 'routine:read',
  },
  {
    uri: 'meta://missions',
    description: 'Lista de missões pendentes, atrasadas e concluídas.',
    requiredScope: 'routine:read',
  },
  {
    uri: 'meta://calendar/today',
    description: 'Eventos do dia (somente leitura quando autorizado).',
    requiredScope: 'calendar:read',
  },
  {
    uri: 'meta://receipts/recent',
    description: 'Execution Receipts recentes sanitizados.',
    requiredScope: 'meta:admin',
  },
];

export const MCP_CLIENT_COMPATIBILITY: McpClientCompatibility[] = [
  {
    id: 'muse',
    name: 'Muse AI',
    transport: 'streamable_http',
    authMode: 'bearer_sha256',
    status: 'supported_protocol',
    requirements: ['Endpoint HTTPS /mcp', 'Token Bearer com escopos mínimos', 'Aprovação HITL para escritas'],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT (MCP / Connectors)',
    transport: 'streamable_http',
    authMode: 'bearer_sha256',
    status: 'requires_https_endpoint',
    requirements: ['Endpoint HTTPS público válido', 'Validação manual de conector na conta OpenAI'],
  },
  {
    id: 'claude',
    name: 'Claude (Remote MCP)',
    transport: 'streamable_http',
    authMode: 'bearer_sha256',
    status: 'requires_https_endpoint',
    requirements: ['Endpoint HTTPS público válido', 'OAuth/Bearer configurado no cliente Anthropic'],
  },
  {
    id: 'generic_mcp',
    name: 'Generic Streamable HTTP MCP Client',
    transport: 'streamable_http',
    authMode: 'bearer_sha256',
    status: 'supported_protocol',
    requirements: ['Header Authorization: Bearer <token>', 'Compatível com MCP Streamable HTTP'],
  },
];

export function buildMcpCapabilitiesManifest(): McpCapabilitiesManifest {
  return {
    protocolVersion: '2025-03-26',
    serverVersion: '3.0.0-local',
    security: {
      auth: 'bearer_sha256_timing_safe',
      scopesEnforced: true,
      hitlDefaultForWrites: true,
      idempotencyEnforced: true,
      dryRunSupported: true,
      undoSupported: true,
      executionReceipts: true,
      killSwitchSupported: true,
      accountIsolation: true,
      externalContentCanGrantPermissions: false,
    },
    tools: MCP_TOOL_CATALOG.map((t) => ({
      name: t.name,
      title: t.title,
      domain: t.domain,
      requiredScope: t.requiredScope,
      defaultPolicy: t.defaultPolicy,
      readOnly: Boolean(t.annotations?.readOnlyHint),
      destructive: Boolean(t.annotations?.destructiveHint),
      idempotent: Boolean(t.annotations?.idempotentHint),
    })),
    resources: [...MCP_RESOURCES_REGISTRY],
    clients: [...MCP_CLIENT_COMPATIBILITY],
  };
}
