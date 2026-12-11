import type { McpStore } from './store';
import {
  ALL_MCP_DOMAINS,
  DEFAULT_MCP_POLICIES,
  DOMAIN_REQUIRED_SCOPE,
  type McpDomainId,
  type McpPermissionMode,
  type McpPolicyMap,
  type McpScope,
} from './types';

export interface McpDomainMeta {
  id: McpDomainId;
  label: string;
  description: string;
  requiredScope: McpScope;
  defaultPolicy: McpPermissionMode;
  risk: 'low' | 'medium' | 'high';
}

export const MCP_DOMAIN_METADATA: readonly McpDomainMeta[] = [
  {
    id: 'routine_read',
    label: 'Rotina (Leitura)',
    description: 'Consultar missões do dia, hábitos, status RPG e recibos.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_read,
    risk: 'low',
  },
  {
    id: 'routine_write',
    label: 'Rotina & Missões (Escrita)',
    description: 'Criar, editar, concluir ou excluir missões no META.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.routine_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.routine_write,
    risk: 'medium',
  },
  {
    id: 'habits_write',
    label: 'Hábitos (Escrita)',
    description: 'Marcar, criar, editar ou remover hábitos diários.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.habits_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.habits_write,
    risk: 'medium',
  },
  {
    id: 'rpg_write',
    label: 'RPG, Foco & Recompensas',
    description: 'Registrar sessões de foco e resgatar recompensas com moedas.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.rpg_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.rpg_write,
    risk: 'medium',
  },
  {
    id: 'calendar_read',
    label: 'Google Calendar (Leitura)',
    description: 'Listar eventos sincronizados da sua agenda.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.calendar_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.calendar_read,
    risk: 'low',
  },
  {
    id: 'calendar_write',
    label: 'Google Calendar (Escrita)',
    description: 'Criar ou remover eventos reais no Google Calendar.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.calendar_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.calendar_write,
    risk: 'high',
  },
  {
    id: 'memory_read',
    label: 'Memórias & Preferências (Leitura)',
    description: 'Ler memórias permanentes e preferências do Orion.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.memory_read,
    defaultPolicy: DEFAULT_MCP_POLICIES.memory_read,
    risk: 'low',
  },
  {
    id: 'memory_write',
    label: 'Memórias & Preferências (Escrita)',
    description: 'Salvar ou atualizar fatos permanentes sobre sua rotina.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.memory_write,
    defaultPolicy: DEFAULT_MCP_POLICIES.memory_write,
    risk: 'medium',
  },
  {
    id: 'system_undo',
    label: 'Desfazer Ações (Undo)',
    description: 'Reverter mutações anteriores executadas via MCP.',
    requiredScope: DOMAIN_REQUIRED_SCOPE.system_undo,
    defaultPolicy: DEFAULT_MCP_POLICIES.system_undo,
    risk: 'high',
  },
] as const;

const VALID_MODES = new Set<string>(['allow', 'ask', 'deny']);
const VALID_DOMAINS = new Set<string>(ALL_MCP_DOMAINS);

export function isMcpPermissionMode(value: unknown): value is McpPermissionMode {
  return typeof value === 'string' && VALID_MODES.has(value);
}

export function isMcpDomainId(value: unknown): value is McpDomainId {
  return typeof value === 'string' && VALID_DOMAINS.has(value);
}

export function sanitizePoliciesPatch(raw: unknown): Partial<McpPolicyMap> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Partial<McpPolicyMap> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (isMcpDomainId(key) && isMcpPermissionMode(val)) {
      result[key] = val;
    }
  }
  return result;
}

export function sanitizeToolOverridesPatch(
  raw: unknown,
): Record<string, McpPermissionMode | null> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, McpPermissionMode | null> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey || cleanKey.length > 80) continue;
    if (val === null) {
      result[cleanKey] = null;
    } else if (isMcpPermissionMode(val)) {
      result[cleanKey] = val;
    }
  }
  return result;
}

export class McpPolicyEngine {
  constructor(private readonly store: McpStore) {}

  public getPolicies(): {
    policies: McpPolicyMap;
    toolOverrides: Record<string, McpPermissionMode>;
  } {
    return this.store.getPolicies();
  }

  public updatePolicies(input: {
    policies?: Record<string, unknown>;
    toolOverrides?: Record<string, unknown>;
  }): {
    policies: McpPolicyMap;
    toolOverrides: Record<string, McpPermissionMode>;
  } {
    const policyPatch = sanitizePoliciesPatch(input.policies);
    const overridePatch = sanitizeToolOverridesPatch(input.toolOverrides);

    this.store.update((draft) => {
      for (const [domain, mode] of Object.entries(policyPatch)) {
        if (isMcpDomainId(domain) && isMcpPermissionMode(mode)) {
          draft.policies[domain] = mode;
        }
      }
      for (const [toolName, mode] of Object.entries(overridePatch)) {
        if (mode === null) {
          delete draft.toolOverrides[toolName];
        } else {
          draft.toolOverrides[toolName] = mode;
        }
      }
    });

    return this.store.getPolicies();
  }

  public resolveEffectiveMode(domain: McpDomainId, toolName?: string): McpPermissionMode {
    const { policies, toolOverrides } = this.store.getPolicies();
    if (toolName && isMcpPermissionMode(toolOverrides[toolName])) {
      return toolOverrides[toolName];
    }
    if (isMcpPermissionMode(policies[domain])) {
      return policies[domain];
    }
    return DEFAULT_MCP_POLICIES[domain] ?? 'ask';
  }
}
