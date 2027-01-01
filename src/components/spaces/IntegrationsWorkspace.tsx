import React, { useMemo, useState } from 'react';
import { Plug } from 'lucide-react';
import { IntegrationHubPanel } from '../IntegrationHubPanel';
import type { IntegrationProvider } from '../../services/integrationsApi';
import { PROVIDERS } from '../integrations/ui';
import {
  type SpaceDefinition,
  type SpaceWorkspaceProps,
  WorkspaceShell,
  type WorkspaceTabItem,
} from './WorkspaceShell';

const INTEGRATIONS_SPACE_META: SpaceDefinition = {
  id: 'discovery', // unused for routing; WorkspaceShell uses spaceMeta directly
  label: 'Integrações',
  subtitle: 'Gmail, WhatsApp, Tavily, GitHub e Calendar com permissões granulares',
  hashRoute: '#v3-integrations',
  badgeBg: 'var(--pastel-sage-bg)',
  badgeFg: 'var(--pastel-sage-fg)',
  icon: <Plug size={17} />,
};

const PROVIDER_TAB_LABELS: Record<IntegrationProvider, string> = {
  gmail: 'Gmail',
  whatsapp: 'WhatsApp',
  tavily: 'Tavily',
  github: 'GitHub',
  google_calendar: 'Google Calendar',
};

export const IntegrationsWorkspace: React.FC<SpaceWorkspaceProps> = ({
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const initialProvider = useMemo<IntegrationProvider>(() => {
    if (typeof window === 'undefined') return 'gmail';
    const idx = window.location.hash.indexOf('?');
    const params = new URLSearchParams(idx >= 0 ? window.location.hash.slice(idx + 1) : '');
    const raw = params.get('provider') as IntegrationProvider | null;
    return raw && PROVIDERS.includes(raw) ? raw : 'gmail';
  }, []);

  const [activeProvider, setActiveProvider] = useState<IntegrationProvider>(initialProvider);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const tabs = useMemo<ReadonlyArray<WorkspaceTabItem<IntegrationProvider>>>(
    () =>
      PROVIDERS.map((id) => ({
        id,
        label: PROVIDER_TAB_LABELS[id],
      })),
    [],
  );

  return (
    <WorkspaceShell
      spaceId="integrations"
      spaceMeta={INTEGRATIONS_SPACE_META}
      tabs={tabs}
      activeTab={activeProvider}
      onTabChange={setActiveProvider}
      onBack={onBack}
      onClose={onClose}
      onSelectSpace={onSelectSpace}
      favoriteSpaces={favoriteSpaces}
      onToggleFavorite={onToggleFavorite}
      onRefresh={() => setRefreshSignal((n) => n + 1)}
    >
      <IntegrationHubPanel
        activeProvider={activeProvider}
        onActiveProviderChange={setActiveProvider}
        refreshSignal={refreshSignal}
        hideProviderTabs
      />
    </WorkspaceShell>
  );
};
