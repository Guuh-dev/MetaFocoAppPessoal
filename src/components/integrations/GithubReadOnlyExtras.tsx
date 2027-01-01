import React, { useEffect, useState } from 'react';
import { ExternalLink, GitBranch, Loader2, Lock, Search } from 'lucide-react';
import {
  formatIntegrationError,
  listGithubBranches,
  searchGithubCode,
  type GithubBranchItem,
  type GithubCodeSearchItem,
} from '../../services/integrationsApi';
import { Btn, Card, inputStyle, PanelHeader } from './ui';

interface GithubReadOnlyExtrasProps {
  authorizedRepos: string[];
  hasToken: boolean;
  disabled?: boolean;
}

export const GithubReadOnlyExtras: React.FC<GithubReadOnlyExtrasProps> = ({
  authorizedRepos,
  hasToken,
  disabled = false,
}) => {
  const [selectedRepo, setSelectedRepo] = useState(authorizedRepos[0] || '');
  const [branches, setBranches] = useState<GithubBranchItem[]>([]);
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GithubCodeSearchItem[]>([]);
  const [searchTotal, setSearchTotal] = useState<number | null>(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    if (!authorizedRepos.length) {
      setSelectedRepo('');
      return;
    }
    if (!authorizedRepos.includes(selectedRepo)) {
      setSelectedRepo(authorizedRepos[0]);
    }
  }, [authorizedRepos, selectedRepo]);

  const handleLoadBranches = async () => {
    if (!selectedRepo) return;
    setBranchBusy(true);
    setBranchError(null);
    try {
      const res = await listGithubBranches(selectedRepo, 30);
      setBranches(res.branches);
    } catch (err) {
      setBranchError(formatIntegrationError(err, 'Não foi possível listar as branches.'));
    } finally {
      setBranchBusy(false);
    }
  };

  const handleSearchCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepo || query.trim().length < 2) return;
    setSearchBusy(true);
    setSearchError(null);
    try {
      const res = await searchGithubCode({ repo: selectedRepo, query: query.trim(), limit: 15 });
      setSearchResults(res.items);
      setSearchTotal(res.totalCount);
    } catch (err) {
      setSearchError(formatIntegrationError(err, 'Não foi possível pesquisar código neste repositório.'));
    } finally {
      setSearchBusy(false);
    }
  };

  if (authorizedRepos.length === 0) {
    return null;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card className="p-4 space-y-3">
        <PanelHeader
          title="Branches (somente leitura)"
          subtitle="Consulta direta apenas nos repositórios da allowlist."
          right={(
            <Btn
              disabled={disabled || branchBusy || !selectedRepo}
              onClick={() => void handleLoadBranches()}
            >
              {branchBusy ? <Loader2 size={13} className="animate-spin" /> : <GitBranch size={13} />}
              Listar branches
            </Btn>
          )}
        />
        <select
          aria-label="Repositório para consultar branches e código"
          value={selectedRepo}
          onChange={(e) => {
            setSelectedRepo(e.target.value);
            setBranches([]);
            setSearchResults([]);
            setSearchTotal(null);
          }}
          style={inputStyle}
        >
          {authorizedRepos.map((repo) => (
            <option key={repo} value={repo}>
              {repo}
            </option>
          ))}
        </select>

        {branchError && (
          <p
            role="alert"
            className="text-[11px] rounded-xl px-3 py-2"
            style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
          >
            {branchError}
          </p>
        )}

        {branches.length > 0 ? (
          <div className="space-y-1.5 max-h-52 overflow-y-auto">
            {branches.map((b) => (
              <div
                key={`${b.name}:${b.sha}`}
                className="flex items-center justify-between gap-2 text-[11px] px-3 py-2 rounded-xl"
                style={{ backgroundColor: 'var(--bg-card-soft)' }}
              >
                <span className="font-medium truncate">{b.name}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {b.protected && (
                    <span
                      className="text-[10px] px-2 py-0.5 rounded-full inline-flex items-center gap-1"
                      style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}
                    >
                      <Lock size={10} /> protegida
                    </span>
                  )}
                  <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {b.sha.slice(0, 7)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Selecione um repositório e clique em “Listar branches”.
          </p>
        )}
      </Card>

      <Card className="p-4 space-y-3">
        <PanelHeader
          title="Busca de código e docs"
          subtitle="Escopo travado na allowlist. Conteúdo externo é exibido apenas como referência."
        />
        {!hasToken && (
          <p
            className="text-[11px] rounded-xl px-3 py-2"
            style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
          >
            A busca de código exige um fine-grained PAT read-only salvo no cofre acima.
          </p>
        )}
        <form onSubmit={(e) => void handleSearchCode(e)} className="flex flex-wrap gap-2">
          <div className="flex-1 min-w-[180px]">
            <input
              aria-label="Buscar código ou documentação no repositório selecionado"
              placeholder="Ex: IntegrationHubPanel, HEALTHCHECK..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={disabled || searchBusy || !hasToken}
              style={inputStyle}
            />
          </div>
          <Btn
            type="submit"
            variant="primary"
            disabled={disabled || searchBusy || !hasToken || query.trim().length < 2}
          >
            {searchBusy ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
            Buscar
          </Btn>
        </form>

        {searchError && (
          <p
            role="alert"
            className="text-[11px] rounded-xl px-3 py-2"
            style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
          >
            {searchError}
          </p>
        )}

        {searchTotal !== null && (
          <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {searchTotal} resultado(s) em <strong>{selectedRepo}</strong> (exibindo até {searchResults.length}).
          </p>
        )}

        {searchResults.length > 0 && (
          <div className="space-y-1.5 max-h-52 overflow-y-auto">
            {searchResults.map((item) => (
              <a
                key={`${item.path}:${item.sha}`}
                href={item.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-2 text-[11px] px-3 py-2 rounded-xl hover:opacity-85 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  backgroundColor: 'var(--bg-card-soft)',
                  color: 'var(--text-primary)',
                  outlineColor: 'var(--accent)',
                }}
              >
                <span className="truncate font-mono">{item.path}</span>
                <ExternalLink size={12} className="shrink-0" style={{ color: 'var(--accent)' }} />
              </a>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
