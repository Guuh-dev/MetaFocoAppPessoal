import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Globe,
  Pencil,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteDiscoveryEntry,
  type DiscoveryAccountProfile,
  type DiscoveryArea,
  exportDiscoveryProfile,
  formatApiError,
  getDiscoveryProfile,
  getTodayIsoDate,
  type KnowledgeKind,
  learnDiscoveryPlatform,
  type LearnPlatformResult,
  pluralizePt,
  saveDiscoveryEntry,
  updateDiscoveryInterests,
} from '../../services/v3ApiClient';
import {
  type SpaceWorkspaceProps,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingState,
  WorkspaceShell,
  workspaceInputStyle,
} from './WorkspaceShell';

type DiscoveryTab = 'guided' | 'library' | 'research';

interface ProposedMemoryDraft {
  id: string;
  label: string;
  summary: string;
  kind: KnowledgeKind;
  editing?: boolean;
}

interface GuidedChatMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
}

const QUICK_REPLY_CHIPS: ReadonlyArray<string> = [
  'Trabalho com React, TypeScript e PostgreSQL',
  'Prefiro respostas curtas e diretas',
  'Estou construindo e lançando um projeto próprio',
  'Quero organizar finanças, estudos e rotina',
];

const DISCOVERY_AREAS: ReadonlyArray<{ id: DiscoveryArea; label: string }> = [
  { id: 'development', label: 'Desenvolvimento' },
  { id: 'business', label: 'Negócios' },
  { id: 'study', label: 'Estudos' },
  { id: 'finance', label: 'Finanças' },
  { id: 'health', label: 'Saúde' },
  { id: 'objectives', label: 'Objetivos' },
  { id: 'ai', label: 'Inteligência Artificial' },
  { id: 'productivity', label: 'Produtividade' },
  { id: 'gaming', label: 'Jogos' },
];

const KNOWLEDGE_KIND_LABELS: Record<KnowledgeKind, string> = {
  preference: 'Preferência',
  technical: 'Ferramenta ou tecnologia',
  user_fact: 'Fato pessoal',
  project_context: 'Contexto de projeto',
  procedure: 'Rotina ou processo',
  external: 'Referência externa',
  inference: 'Sugestão',
};

function proposeMemoriesFromPrompt(rawText: string): ProposedMemoryDraft[] {
  const parts = rawText
    .split(/[\n.;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
    .slice(0, 4);

  return parts.map((chunk, idx) => {
    const lower = chunk.toLowerCase();
    const kind: KnowledgeKind =
      /(react|typescript|postgres|python|figma|node|docker|git|next|tailwind|sql|linux|api)/.test(lower)
        ? 'technical'
        : /(prefiro|gosto|evito|manhã|noite|curto|direto)/.test(lower)
          ? 'preference'
          : /(projeto|construindo|lançando|cliente|empresa|app)/.test(lower)
            ? 'project_context'
            : 'user_fact';

    const label = chunk.length > 48 ? `${chunk.slice(0, 48).trim()}...` : chunk;
    return {
      id: `prop_${Date.now()}_${idx}`,
      label,
      summary: chunk,
      kind,
    };
  });
}

interface OrionDiscoveryViewProps extends SpaceWorkspaceProps {
  initialTab?: DiscoveryTab;
}

export const OrionDiscoveryView: React.FC<OrionDiscoveryViewProps> = ({
  initialTab = 'guided',
  onBack,
  onClose,
  onSelectSpace,
  favoriteSpaces,
  onToggleFavorite,
}) => {
  const [activeTab, setActiveTab] = useState<DiscoveryTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [profile, setProfile] = useState<DiscoveryAccountProfile | null>(null);
  const [selectedAreas, setSelectedAreas] = useState<DiscoveryArea[]>([]);

  // Guided mini-chat step state
  const [contextPrompt, setContextPrompt] = useState('');
  const [proposals, setProposals] = useState<ProposedMemoryDraft[]>([]);
  const [chatMessages, setChatMessages] = useState<GuidedChatMessage[]>([
    {
      id: 'msg_welcome',
      role: 'assistant',
      text: 'Este é um espaço opcional para me contar em quais áreas você atua, quais ferramentas usa e como prefere receber respostas. Tudo aqui roda em modo guiado local e nada é salvo sem sua confirmação.',
    },
  ]);
  const [allowPublicResearch, setAllowPublicResearch] = useState(false);

  // Manual entry sheet
  const [sheetOpen, setSheetOpen] = useState(false);
  const [manualLabel, setManualLabel] = useState('');
  const [manualSummary, setManualSummary] = useState('');
  const [manualKind, setManualKind] = useState<KnowledgeKind>('preference');

  // Research state
  const [platformQuery, setPlatformQuery] = useState('');
  const [researchResult, setResearchResult] = useState<LearnPlatformResult | null>(null);
  const [researchLoading, setResearchLoading] = useState(false);

  // Library filter
  const [libraryQuery, setLibraryQuery] = useState('');

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getDiscoveryProfile();
      setProfile(res.profile);
      setSelectedAreas(res.profile.selectedAreas ?? []);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível carregar seu contexto pessoal.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const entries = profile?.entries ?? [];

  const filteredEntries = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) =>
      `${e.label} ${e.summary} ${KNOWLEDGE_KIND_LABELS[e.kind]}`.toLowerCase().includes(q),
    );
  }, [entries, libraryQuery]);

  const handleToggleArea = async (area: DiscoveryArea) => {
    const next = selectedAreas.includes(area)
      ? selectedAreas.filter((a) => a !== area)
      : [...selectedAreas, area];
    setSelectedAreas(next);
    setError(null);
    try {
      const res = await updateDiscoveryInterests({
        areas: next,
        onboardingSkipped: false,
      });
      setProfile(res.profile);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível salvar seus interesses.'));
    }
  };

  const handleTogglePersonalization = async () => {
    if (!profile) return;
    setError(null);
    try {
      const res = await updateDiscoveryInterests({
        personalizationEnabled: !profile.personalizationEnabled,
      });
      setProfile(res.profile);
      setFeedback(
        res.profile.personalizationEnabled
          ? 'Personalização do Orion ativada.'
          : 'Personalização do Orion pausada.',
      );
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível atualizar a preferência.'));
    }
  };

  const handleSkipOnboarding = async () => {
    setError(null);
    try {
      const res = await updateDiscoveryInterests({ onboardingSkipped: true });
      setProfile(res.profile);
      setFeedback('Você pode retomar o preenchimento guiado quando quiser.');
      setActiveTab('library');
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível atualizar esta preferência.'));
    }
  };

  const processGuidedMessage = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const drafts = proposeMemoriesFromPrompt(clean);
    const stamp = Date.now();
    setChatMessages((prev) => [
      ...prev,
      { id: `u_${stamp}`, role: 'user', text: clean },
      {
        id: `a_${stamp}`,
        role: 'assistant',
        text:
          drafts.length > 0
            ? `Organizei localmente ${pluralizePt(drafts.length, 'proposta de memória', 'propostas de memória')} a partir do que você escreveu. Revise abaixo para confirmar, editar ou rejeitar.`
            : 'Não identifiquei itens claros para propor. Tente separar cada preferência ou ferramenta com ponto ou nova linha.',
      },
    ]);
    if (drafts.length > 0) {
      setProposals((prev) => [...prev, ...drafts]);
    }
    setContextPrompt('');
  };

  const handleGenerateProposals = (e: React.FormEvent) => {
    e.preventDefault();
    processGuidedMessage(contextPrompt);
  };

  const handleConfirmProposal = async (draft: ProposedMemoryDraft) => {
    if (!draft.label.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await saveDiscoveryEntry({
        label: draft.label.trim(),
        summary: draft.summary.trim(),
        kind: draft.kind,
        confirmedByUser: true,
        isPlatform: draft.kind === 'technical',
      });
      setProposals((prev) => prev.filter((p) => p.id !== draft.id));
      setFeedback(`"${draft.label.trim()}" confirmado e salvo na sua biblioteca.`);
      await loadProfile();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível salvar a memória.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualEntrySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualLabel.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await saveDiscoveryEntry({
        label: manualLabel.trim(),
        summary: manualSummary.trim(),
        kind: manualKind,
        confirmedByUser: true,
        isPlatform: manualKind === 'technical',
      });
      setManualLabel('');
      setManualSummary('');
      setSheetOpen(false);
      setFeedback('Informação salva na Biblioteca de Conhecimento.');
      await loadProfile();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível salvar a informação.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgetEntry = async (id: string, label: string) => {
    setError(null);
    try {
      await deleteDiscoveryEntry(id);
      setFeedback(`"${label}" removido da sua biblioteca.`);
      await loadProfile();
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível esquecer esta informação.'));
    }
  };

  const handleLearnPlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = platformQuery.trim();
    if (!clean) return;
    setResearchLoading(true);
    setError(null);
    try {
      const res = await learnDiscoveryPlatform(clean);
      setResearchResult(res);
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível verificar a pesquisa pública.'));
    } finally {
      setResearchLoading(false);
    }
  };

  const handleExportContext = async () => {
    setError(null);
    try {
      const res = await exportDiscoveryProfile();
      const blob = new Blob([JSON.stringify(res.profile, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meta-meu-universo-${getTodayIsoDate()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback('Contexto pessoal exportado em JSON.');
    } catch (err) {
      setError(formatApiError(err, 'Não foi possível exportar seu contexto.'));
    }
  };

  const tabs: Array<{ id: DiscoveryTab; label: string; count?: number }> = [
    { id: 'guided', label: 'Descoberta guiada' },
    { id: 'library', label: 'Biblioteca', count: entries.length },
    { id: 'research', label: 'Pesquisa pública' },
  ];

  return (
    <WorkspaceShell
      spaceId="discovery"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBack={onBack}
      onClose={onClose}
      onSelectSpace={onSelectSpace}
      favoriteSpaces={favoriteSpaces}
      onToggleFavorite={onToggleFavorite}
      onRefresh={() => void loadProfile()}
      loading={loading}
      primaryAction={
        <button
          type="button"
          data-testid="discovery-add-entry"
          aria-label="Nova memória"
          title="Nova memória"
          onClick={() => setSheetOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] md:min-h-[36px] rounded-full text-xs font-medium transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          <Sparkles size={14} />
          <span className="hidden sm:inline">Nova memória</span>
        </button>
      }
      sheetOpen={sheetOpen}
      sheetTitle="Adicionar à Biblioteca"
      onCloseSheet={() => setSheetOpen(false)}
      sheetContent={
        <form onSubmit={handleManualEntrySubmit} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Título ou ferramenta
            </label>
            <input
              required
              placeholder="Ex: TypeScript, Prefiro respostas diretas"
              value={manualLabel}
              onChange={(e) => setManualLabel(e.target.value)}
              style={workspaceInputStyle}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Tipo de contexto
            </label>
            <select
              value={manualKind}
              onChange={(e) => setManualKind(e.target.value as KnowledgeKind)}
              style={workspaceInputStyle}
            >
              {(
                ['preference', 'technical', 'user_fact', 'project_context', 'procedure'] as KnowledgeKind[]
              ).map((k) => (
                <option key={k} value={k}>
                  {KNOWLEDGE_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Detalhes (opcional)
            </label>
            <textarea
              rows={3}
              placeholder="Como o Orion deve considerar esta informação..."
              value={manualSummary}
              onChange={(e) => setManualSummary(e.target.value)}
              style={{ ...workspaceInputStyle, minHeight: '84px' }}
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-full text-xs font-semibold"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {submitting ? 'Salvando...' : 'Confirmar e salvar'}
          </button>
        </form>
      }
    >
      {error && <WorkspaceErrorBanner message={error} onRetry={() => void loadProfile()} />}

      {feedback && (
        <div
          className="px-4 py-2.5 rounded-2xl text-xs flex items-center justify-between"
          style={{ backgroundColor: 'var(--pastel-sage-bg)', color: 'var(--pastel-sage-fg)' }}
        >
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-semibold ml-3">
            Fechar
          </button>
        </div>
      )}

      {loading && !profile ? (
        <WorkspaceLoadingState label="Carregando seu universo pessoal..." />
      ) : (
        <>
          {activeTab === 'guided' && (
            <div className="space-y-4">
              {/* Honest Mode Banner */}
              <section className="meta-glass-card-hero p-4 sm:p-5 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full inline-flex items-center gap-1"
                      style={{ backgroundColor: 'var(--pastel-amber-bg)', color: 'var(--pastel-amber-fg)' }}
                    >
                      <ShieldCheck size={12} /> Modo guiado local
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      Opcional · Sem IA externa ativa nesta etapa
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    Suas respostas são organizadas localmente para revisão. Nenhuma memória é gravada sem você confirmar explicitamente.
                  </p>
                </div>

                {!profile?.onboardingSkipped && (
                  <button
                    type="button"
                    onClick={() => void handleSkipOnboarding()}
                    className="meta-glass-pill text-xs font-medium px-3.5 py-1.5 shrink-0"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Pular por enquanto
                  </button>
                )}
              </section>

              {/* Guided Interest Areas */}
              <section className="meta-glass-card p-5 space-y-3">
                <div className="space-y-0.5">
                  <h2
                    className="text-lg font-normal tracking-tight"
                    style={{ fontFamily: 'var(--font-editorial)' }}
                  >
                    O que faz parte do seu momento atual?
                  </h2>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Toque nas áreas relevantes para o seu contexto pessoal.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {DISCOVERY_AREAS.map((area) => {
                    const active = selectedAreas.includes(area.id);
                    return (
                      <button
                        key={area.id}
                        type="button"
                        data-testid={`discovery-pill-${area.id}`}
                        aria-pressed={active}
                        onClick={() => void handleToggleArea(area.id)}
                        className="meta-glass-pill px-3.5 min-h-[38px] text-xs font-medium transition-transform active:scale-[0.96]"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-card-soft)',
                          color: active ? 'var(--accent-fg)' : 'var(--text-secondary)',
                        }}
                      >
                        {area.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Claude / NotebookLM-style Mini-Chat Stream */}
              <section className="meta-glass-card p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  <div className="flex items-center gap-2">
                    <Sparkles size={15} style={{ color: 'var(--accent)' }} />
                    <span className="text-sm font-semibold">Conversa guiada</span>
                  </div>
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Organização local determinística
                  </span>
                </div>

                {/* Chat Thread */}
                <div className="space-y-3">
                  {chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[88%] sm:max-w-[78%] px-4 py-3 text-sm leading-relaxed ${
                          msg.role === 'user'
                            ? 'rounded-2xl rounded-br-md'
                            : 'rounded-2xl rounded-bl-md'
                        }`}
                        style={{
                          backgroundColor:
                            msg.role === 'user' ? 'var(--bg-user-message)' : 'var(--bg-card-soft)',
                          color: 'var(--text-primary)',
                          border: '1px solid var(--border-subtle)',
                          fontFamily:
                            msg.role === 'assistant' ? 'var(--font-editorial)' : 'var(--font-interface)',
                          fontSize: msg.role === 'assistant' ? '15.5px' : '13.5px',
                        }}
                      >
                        {msg.text}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Reviewable Proposed Memory Cards */}
                {proposals.length > 0 && (
                  <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                    <p className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      Propostas para revisão ({pluralizePt(proposals.length, 'item', 'itens')})
                    </p>
                    {proposals.map((draft) => (
                      <div
                        key={draft.id}
                        className="p-4 rounded-2xl space-y-2.5"
                        style={{
                          backgroundColor: 'var(--bg-card-soft)',
                          border: '1px solid var(--border-strong)',
                        }}
                      >
                        {draft.editing ? (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                aria-label="Editar título da memória proposta"
                                value={draft.label}
                                onChange={(e) =>
                                  setProposals((prev) =>
                                    prev.map((p) =>
                                      p.id === draft.id ? { ...p, label: e.target.value } : p,
                                    ),
                                  )
                                }
                                className="sm:col-span-2"
                                style={workspaceInputStyle}
                              />
                              <select
                                aria-label="Editar categoria da memória proposta"
                                value={draft.kind}
                                onChange={(e) =>
                                  setProposals((prev) =>
                                    prev.map((p) =>
                                      p.id === draft.id
                                        ? { ...p, kind: e.target.value as KnowledgeKind }
                                        : p,
                                    ),
                                  )
                                }
                                style={workspaceInputStyle}
                              >
                                {(
                                  ['preference', 'technical', 'user_fact', 'project_context', 'procedure'] as KnowledgeKind[]
                                ).map((k) => (
                                  <option key={k} value={k}>
                                    {KNOWLEDGE_KIND_LABELS[k]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <textarea
                              rows={2}
                              aria-label="Editar resumo da memória proposta"
                              value={draft.summary}
                              onChange={(e) =>
                                setProposals((prev) =>
                                  prev.map((p) =>
                                    p.id === draft.id ? { ...p, summary: e.target.value } : p,
                                  ),
                                )
                              }
                              style={{ ...workspaceInputStyle, minHeight: '64px' }}
                            />
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-semibold">{draft.label}</p>
                              <span
                                className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                                style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                              >
                                {KNOWLEDGE_KIND_LABELS[draft.kind]}
                              </span>
                            </div>
                            {draft.summary && (
                              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                {draft.summary}
                              </p>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setProposals((prev) => prev.filter((p) => p.id !== draft.id))
                            }
                            className="inline-flex items-center gap-1 px-3 min-h-[34px] rounded-full text-xs font-medium"
                            style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                          >
                            <X size={12} /> Rejeitar
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setProposals((prev) =>
                                prev.map((p) =>
                                  p.id === draft.id ? { ...p, editing: !p.editing } : p,
                                ),
                              )
                            }
                            className="inline-flex items-center gap-1 px-3 min-h-[34px] rounded-full text-xs font-medium"
                            style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                          >
                            <Pencil size={12} /> {draft.editing ? 'Concluir edição' : 'Editar'}
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleConfirmProposal(draft)}
                            className="meta-glass-pill inline-flex items-center gap-1 px-3.5 min-h-[34px] text-xs font-semibold"
                            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                          >
                            <Check size={12} /> Confirmar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Quick-reply Chips */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {QUICK_REPLY_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => processGuidedMessage(chip)}
                      className="px-3 py-1.5 rounded-full text-[11px] font-medium transition-opacity hover:opacity-85 active:scale-[0.97]"
                      style={{
                        backgroundColor: 'var(--bg-card-soft)',
                        color: 'var(--text-secondary)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      + {chip}
                    </button>
                  ))}
                </div>

                {/* Chat Composer */}
                <form onSubmit={handleGenerateProposals} className="space-y-2.5 pt-1">
                  <div
                    className="flex items-end gap-2 p-2.5 rounded-2xl"
                    style={{
                      backgroundColor: 'var(--bg-card-soft)',
                      border: '1px solid var(--border-strong)',
                    }}
                  >
                    <textarea
                      rows={2}
                      aria-label="Descreva seu contexto para o Orion"
                      placeholder="Ex: Trabalho com React e PostgreSQL. Prefiro respostas diretas..."
                      value={contextPrompt}
                      onChange={(e) => setContextPrompt(e.target.value)}
                      className="flex-1 bg-transparent outline-none text-sm resize-none px-1.5 py-1"
                      style={{ color: 'var(--text-primary)' }}
                    />
                    <button
                      type="submit"
                      disabled={!contextPrompt.trim()}
                      aria-label="Preparar sugestões para revisão"
                      className="meta-glass-pill inline-flex items-center justify-center w-10 h-10 shrink-0 disabled:opacity-40 active:scale-[0.95]"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      <Send size={15} />
                    </button>
                  </div>

                  {/* Explicit Public Research Authorization Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                      <input
                        type="checkbox"
                        checked={allowPublicResearch}
                        onChange={(e) => setAllowPublicResearch(e.target.checked)}
                        className="rounded accent-current"
                      />
                      <span>Autorizar consulta pública de documentação quando houver provedor configurado</span>
                    </label>
                    {allowPublicResearch && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('research')}
                        className="text-[11px] font-medium hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        Ir para pesquisa pública
                      </button>
                    )}
                  </div>
                </form>
              </section>
            </div>
          )}

          {activeTab === 'library' && (
            <div className="space-y-4">
              {/* Controls bar */}
              <div
                className="meta-glass-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="relative flex-1">
                  <Search
                    size={15}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <input
                    aria-label="Buscar na biblioteca"
                    placeholder="Buscar memórias, ferramentas ou preferências..."
                    value={libraryQuery}
                    onChange={(e) => setLibraryQuery(e.target.value)}
                    style={{ ...workspaceInputStyle, paddingLeft: '38px' }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleTogglePersonalization()}
                    className="px-3.5 min-h-[44px] rounded-xl text-xs font-medium"
                    style={{
                      backgroundColor: profile?.personalizationEnabled
                        ? 'var(--pastel-sage-bg)'
                        : 'var(--bg-card-soft)',
                      color: profile?.personalizationEnabled
                        ? 'var(--pastel-sage-fg)'
                        : 'var(--text-muted)',
                    }}
                  >
                    {profile?.personalizationEnabled
                      ? 'Personalização ligada'
                      : 'Personalização pausada'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportContext()}
                    className="inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-xl text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--bg-card-soft)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <Download size={14} /> Exportar JSON
                  </button>
                </div>
              </div>

              {filteredEntries.length === 0 ? (
                <WorkspaceEmptyState
                  title="Sua Biblioteca de Conhecimento está vazia"
                  description="Use a Descoberta guiada ou adicione preferências e ferramentas manualmente. Você pode revisar, exportar ou esquecer qualquer item."
                  actionLabel="Adicionar memória"
                  onAction={() => setSheetOpen(true)}
                />
              ) : (
                <div className="meta-glass-card overflow-hidden">
                  <ul>
                    {filteredEntries.map((entry, idx) => (
                      <li
                        key={entry.id}
                        className="p-4 sm:p-5 flex items-start justify-between gap-3"
                        style={idx > 0 ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold">{entry.label}</p>
                            <span
                              className="text-[11px] font-medium px-2.5 py-0.5 rounded-full"
                              style={{
                                backgroundColor: 'var(--bg-card-soft)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {KNOWLEDGE_KIND_LABELS[entry.kind]}
                            </span>
                          </div>
                          {entry.summary && (
                            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                              {entry.summary}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={`Esquecer ${entry.label}`}
                          onClick={() => void handleForgetEntry(entry.id, entry.label)}
                          className="inline-flex items-center gap-1 px-3 min-h-[38px] rounded-full text-xs font-medium shrink-0"
                          style={{
                            backgroundColor: 'var(--pastel-rose-bg)',
                            color: 'var(--pastel-rose-fg)',
                          }}
                        >
                          <Trash2 size={13} /> Esquecer
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'research' && (
            <section className="meta-glass-card p-5 sm:p-6 space-y-4">
              <div className="flex items-start gap-3">
                <span
                  className="w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--pastel-slate-bg)', color: 'var(--pastel-slate-fg)' }}
                >
                  <Globe size={18} />
                </span>
                <div>
                  <h2 className="text-sm font-semibold">Verificação de documentação pública</h2>
                  <p className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    Consulte se há um provedor de pesquisa pública disponível no servidor para aprender sobre uma ferramenta ou plataforma. Nenhuma fonte ou documentação é inventada quando o provedor não está configurado.
                  </p>
                </div>
              </div>

              <form onSubmit={handleLearnPlatform} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  required
                  aria-label="Nome da plataforma ou ferramenta"
                  placeholder="Ex: PostgreSQL, Capacitor, Cloudflare Pages"
                  value={platformQuery}
                  onChange={(e) => setPlatformQuery(e.target.value)}
                  style={workspaceInputStyle}
                />
                <button
                  type="submit"
                  disabled={researchLoading}
                  className="px-5 min-h-[44px] rounded-xl text-xs font-semibold shrink-0 disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {researchLoading ? 'Verificando...' : 'Consultar plataforma'}
                </button>
              </form>

              {researchResult && (
                <div
                  role="status"
                  className="p-4 rounded-2xl space-y-1.5"
                  style={{
                    backgroundColor: researchResult.ok
                      ? 'var(--pastel-sage-bg)'
                      : 'var(--pastel-amber-bg)',
                    color: researchResult.ok
                      ? 'var(--pastel-sage-fg)'
                      : 'var(--pastel-amber-fg)',
                  }}
                >
                  <p className="text-xs font-semibold">
                    {researchResult.platform} ·{' '}
                    {researchResult.ok ? 'Pesquisa concluída' : 'Pesquisa pública indisponível'}
                  </p>
                  <p className="text-xs leading-relaxed">{researchResult.message}</p>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </WorkspaceShell>
  );
};
