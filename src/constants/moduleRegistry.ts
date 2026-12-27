/**
 * Canonical Module Registry preparing incremental workspace migration for P20/P21
 * without premature global refactoring.
 */

export interface MetaModuleDescriptor {
  id: string;
  phase: string;
  label: string;
  group: 'core' | 'workspace' | 'intelligence' | 'infra';
  hashRoute: string;
  persistenceTarget: 'indexeddb+postgres' | 'firestore' | 'atomic_json_staging';
}

export const META_MODULE_REGISTRY: readonly MetaModuleDescriptor[] = [
  { id: 'finance', phase: 'P12', label: 'Finanças', group: 'workspace', hashRoute: '#v3-finance', persistenceTarget: 'atomic_json_staging' },
  { id: 'study', phase: 'P13', label: 'Estudos', group: 'workspace', hashRoute: '#v3-study', persistenceTarget: 'atomic_json_staging' },
  { id: 'dev', phase: 'P14', label: 'Dev', group: 'workspace', hashRoute: '#v3-dev', persistenceTarget: 'atomic_json_staging' },
  { id: 'business', phase: 'P15', label: 'Negócios', group: 'workspace', hashRoute: '#v3-business', persistenceTarget: 'atomic_json_staging' },
  { id: 'health', phase: 'P16', label: 'Saúde', group: 'workspace', hashRoute: '#v3-health', persistenceTarget: 'atomic_json_staging' },
  { id: 'objectives', phase: 'P17', label: 'Objetivos', group: 'workspace', hashRoute: '#v3-objectives', persistenceTarget: 'atomic_json_staging' },
  { id: 'rpg', phase: 'P18', label: 'RPG', group: 'core', hashRoute: '#v3-rpg', persistenceTarget: 'atomic_json_staging' },
  { id: 'command', phase: 'P19', label: 'Command Center', group: 'core', hashRoute: '#v3-command', persistenceTarget: 'indexeddb+postgres' },
  { id: 'discovery', phase: 'P6-P11+', label: 'Meu Universo (Discovery)', group: 'intelligence', hashRoute: '#v3-discovery', persistenceTarget: 'atomic_json_staging' },
  { id: 'integrations', phase: 'P10-P11', label: 'Conectores & MCP', group: 'infra', hashRoute: '#v3-integrations', persistenceTarget: 'indexeddb+postgres' },
];
