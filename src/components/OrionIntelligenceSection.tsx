import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Clock,
  FolderLock,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { MemoryLayer, OrionMemory } from '../types/meta';
import {
  classifyMemoryLayer,
  MEMORY_CATEGORY_LABELS,
  normalizeMemoryCategory,
  normalizeMemoryLayer,
} from '../utils/orionMemoryHelpers';
import {
  fetchOrionMemories,
  type OrionMemoryRecordDto,
} from '../services/apiClient';

export const PROJECT_FILTER_ALL = '__all__';
export const PROJECT_FILTER_GENERAL = '__general__';

const LAYER_LABELS: Record<MemoryLayer, string> = {
  semantic: 'Semântica',
  episodic: 'Episódica',
  procedural: 'Procedural',
};

const LAYER_HALF_LIFE_DAYS: Record<MemoryLayer, number> = {
  episodic: 14,
  semantic: 90,
  procedural: 180,
};

export interface OrionMemoryViewItem {
  id: string;
  content: string;
  category: string;
  layer: MemoryLayer;
  projectId: string | null;
  source: 'orion' | 'usuario';
  createdAt: string;
  updatedAt: string;
  relevanceScore: number;
  ageLabel: string;
  contradictionDetected: boolean;
  supersededBy: string | null;
}

/**
 * Formats relative memory age in pt-BR without external date dependencies.
 */
export function formatMemoryAgeLabel(isoDate: string, nowMs = Date.now()): string {
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return 'Recente';
  const diffDays = Math.max(0, Math.floor((nowMs - ts) / 86_400_000));
  if (diffDays === 0) return 'Hoje';
  if (diffDays === 1) return 'Ontem';
  if (diffDays < 7) return `Há ${diffDays} dias`;
  if (diffDays < 30) {
    const weeks = Math.floor(diffDays / 7);
    return weeks === 1 ? 'Há 1 semana' : `Há ${weeks} semanas`;
  }
  const months = Math.floor(diffDays / 30);
  return months === 1 ? 'Há 1 mês' : `Há ${months} meses`;
}

/**
 * Computes temporal relevance decay (0..1) using layer-specific half-life when backend
 * does not return an explicit semantic similarity score.
 */
export function computeTemporalRelevance(
  isoDate: string,
  layer: MemoryLayer,
  nowMs = Date.now(),
): number {
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return 0.75;
  const ageDays = Math.max(0, (nowMs - ts) / 86_400_000);
  const halfLife = LAYER_HALF_LIFE_DAYS[layer] ?? 90;
  const decayed = Math.pow(0.5, ageDays / halfLife);
  return Math.max(0.15, Math.min(1, Number(decayed.toFixed(2))));
}

function normalizeSearchText(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function normalizeMemoryItems(
  records: ReadonlyArray<OrionMemory | OrionMemoryRecordDto>,
  nowMs = Date.now(),
): OrionMemoryViewItem[] {
  return records
    .filter((m) => typeof m?.content === 'string' && m.content.trim().length > 0)
    .map((m) => {
      const rec = m as OrionMemoryRecordDto;
      const layer =
        normalizeMemoryLayer(rec.layer) ?? classifyMemoryLayer(m.content, m.category);
      const updatedAt = rec.updatedAt || rec.createdAt || new Date(nowMs).toISOString();
      const projectId =
        typeof rec.projectId === 'string' && rec.projectId.trim() ? rec.projectId.trim() : null;
      const relevanceScore =
        typeof rec.relevanceScore === 'number' && Number.isFinite(rec.relevanceScore)
          ? Math.max(0, Math.min(1, rec.relevanceScore))
          : computeTemporalRelevance(updatedAt, layer, nowMs);

      return {
        id: m.id,
        content: m.content.trim(),
        category: m.category || 'rotina',
        layer,
        projectId,
        source: rec.source === 'usuario' ? 'usuario' : 'orion',
        createdAt: m.createdAt || updatedAt,
        updatedAt,
        relevanceScore,
        ageLabel: formatMemoryAgeLabel(updatedAt, nowMs),
        contradictionDetected: Boolean(rec.contradictionDetected),
        supersededBy: rec.supersededBy ?? null,
      };
    });
}

/**
 * Applies strict project isolation, layer filter, and accent-insensitive text search.
 */
export function filterOrionMemoryItems(
  items: ReadonlyArray<OrionMemoryViewItem>,
  options: {
    projectFilter: string;
    layerFilter: 'all' | MemoryLayer;
    query: string;
  },
): OrionMemoryViewItem[] {
  const normQuery = normalizeSearchText(options.query);
  return items
    .filter((item) => {
      if (options.projectFilter === PROJECT_FILTER_GENERAL) {
        if (item.projectId !== null) return false;
      } else if (options.projectFilter !== PROJECT_FILTER_ALL) {
        if (item.projectId !== options.projectFilter) return false;
      }
      if (options.layerFilter !== 'all' && item.layer !== options.layerFilter) {
        return false;
      }
      if (normQuery) {
        const hay = normalizeSearchText(
          `${item.content} ${item.category} ${item.projectId ?? 'geral'} ${LAYER_LABELS[item.layer]}`,
        );
        if (!hay.includes(normQuery)) return false;
      }
      return true;
    })
    .sort((a, b) => b.relevanceScore - a.relevanceScore);
}

export interface OrionIntelligenceSectionProps {
  localMemories?: OrionMemory[];
  onDeleteMemory?: (memoryId: string) => void;
}

export const OrionIntelligenceSection: React.FC<OrionIntelligenceSectionProps> = ({
  localMemories = [],
  onDeleteMemory,
}) => {
  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>(PROJECT_FILTER_ALL);
  const [layerFilter, setLayerFilter] = useState<'all' | MemoryLayer>('all');
  const [syncBusy, setSyncBusy] = useState(false);
  const [dataSource, setDataSource] = useState<'local' | 'remote'>('local');
  const [remoteStorageLabel, setRemoteStorageLabel] = useState<string | null>(null);
  const [remoteMemories, setRemoteMemories] = useState<OrionMemoryRecordDto[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSyncRemote = async () => {
    setSyncBusy(true);
    setNotice(null);
    try {
      const scopedProject =
        projectFilter !== PROJECT_FILTER_ALL && projectFilter !== PROJECT_FILTER_GENERAL
          ? projectFilter
          : undefined;
      const res = await fetchOrionMemories({
        projectId: scopedProject,
        layer: layerFilter === 'all' ? undefined : layerFilter,
        query: query.trim() || undefined,
        limit: 50,
      });
      if (res.ok && !res.fallback) {
        setRemoteMemories(res.memories);
        setDataSource('remote');
        setRemoteStorageLabel(res.storage ?? 'postgres');
      } else {
        setDataSource('local');
        setRemoteStorageLabel(null);
        setNotice(
          res.error ||
            'Exibindo memórias locais do navegador (fallback enquanto o endpoint remoto não responde).',
        );
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const normalizedItems = useMemo(
    () => normalizeMemoryItems(dataSource === 'remote' ? remoteMemories : localMemories),
    [dataSource, remoteMemories, localMemories],
  );

  const discoveredProjects = useMemo(() => {
    const set = new Set<string>();
    for (const item of normalizedItems) {
      if (item.projectId) set.add(item.projectId);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [normalizedItems]);

  const filteredItems = useMemo(
    () =>
      filterOrionMemoryItems(normalizedItems, {
        projectFilter,
        layerFilter,
        query,
      }),
    [normalizedItems, projectFilter, layerFilter, query],
  );

  const hasActiveFilters =
    query.trim().length > 0 ||
    layerFilter !== 'all' ||
    projectFilter !== PROJECT_FILTER_ALL;

  const activeScopeLabel =
    projectFilter === PROJECT_FILTER_ALL
      ? 'Todos os projetos'
      : projectFilter === PROJECT_FILTER_GENERAL
        ? 'Geral (sem projeto)'
        : projectFilter;

  const resetFilters = () => {
    setQuery('');
    setLayerFilter('all');
    setProjectFilter(PROJECT_FILTER_ALL);
  };

  return (
    <div className="space-y-3">
      <p
        className="pt-1 text-[11px] font-semibold uppercase tracking-[0.1em]"
        style={{ color: 'var(--text-muted)' }}
      >
        Orion Intelligence (P6)
      </p>

      <div
        className="rounded-[18px] p-4 border space-y-3 meta-glass-surface"
        style={{
          backgroundColor: 'var(--glass-surface, var(--bg-card))',
          borderColor: 'var(--glass-rim-side, var(--border-subtle))',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <Brain size={18} style={{ color: 'var(--accent)' }} className="shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold">Memória Semântica & Temporal</p>
              <p
                className="text-[11.5px] leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                Busque e filtre o contexto lembrado pelo Orion com isolamento explícito por projeto.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncBusy}
            onClick={() => {
              void handleSyncRemote();
            }}
            className="min-h-[36px] px-3 rounded-full text-[11.5px] font-semibold border shrink-0 inline-flex items-center gap-1.5"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
              opacity: syncBusy ? 0.65 : 1,
            }}
            aria-label="Sincronizar memórias semânticas do servidor"
          >
            <RefreshCw size={13} className={syncBusy ? 'animate-spin' : ''} />
            Atualizar
          </button>
        </div>

        {/* Source & isolation status */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold"
            style={{
              backgroundColor: dataSource === 'remote' ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
              color: dataSource === 'remote' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <FolderLock size={11} />
            Isolamento: {activeScopeLabel}
          </span>
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              color: 'var(--text-muted)',
            }}
          >
            {dataSource === 'remote'
              ? `Servidor (${remoteStorageLabel || 'postgres'})`
              : 'Memórias locais (fallback)'}
          </span>
          <span
            className="ml-auto tabular-nums font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            {filteredItems.length} / {normalizedItems.length}
          </span>
        </div>

        {/* Search input */}
        <div className="relative">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar memória por assunto, projeto ou categoria..."
            aria-label="Buscar memórias do Orion"
            className="w-full min-h-[38px] rounded-[12px] pl-9 pr-8 text-[12.5px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg-card)]"
            style={{
              backgroundColor: 'var(--glass-surface-strong, var(--bg-card-soft))',
              borderColor: 'var(--glass-rim-side, var(--border-subtle))',
              color: 'var(--text-primary)',
            }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Limpar busca"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Project filter pills */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por projeto">
          {[
            { id: PROJECT_FILTER_ALL, label: 'Todos' },
            { id: PROJECT_FILTER_GENERAL, label: 'Geral' },
            ...discoveredProjects.map((pid) => ({ id: pid, label: pid })),
          ].map((proj) => {
            const active = projectFilter === proj.id;
            return (
              <button
                key={proj.id}
                type="button"
                aria-pressed={active}
                onClick={() => setProjectFilter(proj.id)}
                className="min-h-[32px] max-w-full truncate px-2.5 rounded-full text-[11.5px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                style={{
                  backgroundColor: active ? 'var(--bg-hero)' : 'var(--bg-card-soft)',
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  color: active ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                {proj.label}
              </button>
            );
          })}
        </div>

        {/* Memory layer filter pills */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por camada">
          {(['all', 'semantic', 'episodic', 'procedural'] as const).map((layer) => {
            const active = layerFilter === layer;
            return (
              <button
                key={layer}
                type="button"
                aria-pressed={active}
                onClick={() => setLayerFilter(layer)}
                className="min-h-[30px] px-2.5 rounded-full text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                style={{
                  backgroundColor: active ? 'var(--accent)' : 'transparent',
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  color: active ? 'var(--accent-fg)' : 'var(--text-muted)',
                }}
              >
                {layer === 'all' ? 'Todas camadas' : LAYER_LABELS[layer]}
              </button>
            );
          })}
        </div>

        {notice && (
          <p
            role="status"
            className="text-[11.5px] leading-snug rounded-[11px] px-2.5 py-2"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              color: 'var(--text-secondary)',
            }}
          >
            {notice}
          </p>
        )}

        {/* Memory list / empty states */}
        {filteredItems.length === 0 ? (
          <div
            className="rounded-[14px] p-4 border text-center space-y-2"
            style={{
              backgroundColor: 'var(--bg-card-soft)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Brain size={20} className="mx-auto" style={{ color: 'var(--text-muted)' }} />
            <p className="text-[12.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              {normalizedItems.length === 0
                ? 'Nenhuma memória registrada ainda'
                : 'Nenhuma memória encontrada com esses filtros'}
            </p>
            <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {normalizedItems.length === 0
                ? 'Conforme você conversa com o Orion, preferências, rotinas e contexto de projetos aparecem aqui isolados por escopo.'
                : 'Tente outro termo de busca ou altere o filtro de projeto/camada.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold"
                style={{
                  backgroundColor: 'var(--bg-hero)',
                  color: 'var(--accent)',
                }}
              >
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          <ul className="space-y-2 max-h-[320px] overflow-y-auto pr-0.5">
            {filteredItems.map((item) => {
              const relevancePct = Math.round(item.relevanceScore * 100);
              const categoryLabel =
                MEMORY_CATEGORY_LABELS[normalizeMemoryCategory(item.category)] ?? item.category;
              return (
                <li
                  key={item.id}
                  className="rounded-[14px] p-3 border space-y-2"
                  style={{
                    backgroundColor: 'var(--bg-card-soft)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p
                      className="text-[12.5px] leading-relaxed min-w-0 break-words"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.content}
                    </p>
                    {dataSource === 'local' && onDeleteMemory && (
                      <button
                        type="button"
                        onClick={() => onDeleteMemory(item.id)}
                        aria-label="Excluir memória"
                        className="shrink-0 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <span
                      className="rounded-full px-2 py-0.5 font-semibold"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {LAYER_LABELS[item.layer]}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {categoryLabel}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 font-medium"
                      style={{
                        backgroundColor: item.projectId ? 'var(--bg-hero)' : 'var(--bg-card)',
                        color: item.projectId ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      {item.projectId ? `Projeto: ${item.projectId}` : 'Geral'}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 ml-auto"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Clock size={10} />
                      {item.ageLabel}
                    </span>
                  </div>

                  {/* Relevance decay bar */}
                  <div className="flex items-center gap-2">
                    <div
                      className="flex-1 h-1 rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--bg-card)' }}
                      aria-hidden="true"
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${relevancePct}%`,
                          backgroundColor: 'var(--accent)',
                          opacity: Math.max(0.35, item.relevanceScore),
                        }}
                      />
                    </div>
                    <span
                      className="text-[10px] tabular-nums shrink-0"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Relevância {relevancePct}%
                    </span>
                  </div>

                  {(item.contradictionDetected || item.supersededBy) && (
                    <div
                      className="rounded-[9px] px-2 py-1 text-[10.5px] flex items-center gap-1.5"
                      style={{
                        backgroundColor: 'var(--pastel-amber-bg)',
                        color: 'var(--pastel-amber-fg)',
                      }}
                    >
                      <AlertCircle size={12} className="shrink-0" />
                      <span>
                        {item.supersededBy
                          ? 'Memória substituída por registro mais recente.'
                          : 'Possível contradição detectada — revise o contexto.'}
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};
