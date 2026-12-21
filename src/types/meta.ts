export type ResolvedThemeId = 'obsidian' | 'sage' | 'claude' | 'terracotta' | 'glass';

export type ThemeId = 'system' | ResolvedThemeId;

export type ProfessionId =
  | 'product_management'
  | 'software_engineering'
  | 'engineering'
  | 'human_resources'
  | 'finance'
  | 'marketing'
  | 'sales'
  | 'operations'
  | 'data_science'
  | 'design'
  | 'scientist'
  | 'legal'
  | 'student'
  | 'founder'
  | 'writer'
  | 'content_creation'
  | 'educator'
  | 'consultant'
  | 'researcher'
  | 'healthcare'
  | 'other';

export type ColorToken = 'lavender' | 'amber' | 'sage' | 'rose' | 'slate';

export type IconKey =
  | 'briefcase'
  | 'book'
  | 'heart'
  | 'rocket'
  | 'dumbbell'
  | 'code'
  | 'brain'
  | 'target'
  | 'flame'
  | 'sparkles'
  | 'wallet'
  | 'music';

export type Difficulty = 'P' | 'M' | 'G';

export type TabId = 'home' | 'chat' | 'rpg' | 'week' | 'insights' | 'mcp';

export interface Attribute {
  id: string;
  name: string;
  color: ColorToken;
  icon: IconKey;
  xp: number;
}

export interface Mission {
  id: string;
  title: string;
  attributeId: string;
  date: string; // YYYY-MM-DD
  time?: string; // HH:MM
  durationMin: number;
  difficulty: Difficulty;
  xp: number;
  coins: number;
  completed: boolean;
  completedAt?: string; // ISO
  priority?: boolean;
  reminder?: boolean;
  notificationEnabled?: boolean;
  notificationSymbol?: string;
  notificationLeadMinutes?: 0 | 5 | 10 | 15 | 30;
  notificationNote?: string;
  notes?: string;
  googleEventId?: string;
  googleEventLink?: string;
}

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  date: string; // YYYY-MM-DD
  startTime?: string; // HH:MM
  endTime?: string; // HH:MM
  allDay?: boolean;
  htmlLink?: string;
  fromMeta?: boolean;
  colorId?: string;
  description?: string;
  location?: string;
  calendarId?: string;
  calendarName?: string;
  calendarPrimary?: boolean;
  canEdit?: boolean;
  eventType?: string;
  accountEmail?: string;
}

export interface GoogleCalendarSyncDiagnostics {
  calendars: Array<{
    id: string;
    summary: string;
    primary: boolean;
    accountEmail?: string;
    accessRole?: string;
    eventCount: number;
    error?: string;
  }>;
  calendarListMissingScope403: boolean;
  extraAccountEmails: string[];
}

export interface Habit {
  id: string;
  title: string;
  attributeId: string;
  icon: IconKey;
  color: ColorToken;
  completedDates: string[]; // YYYY-MM-DD[]
}

export interface Reward {
  id: string;
  title: string;
  subtitle: string;
  cost: number;
  icon: IconKey;
}

export interface Redemption {
  id: string;
  rewardId: string;
  rewardTitle: string;
  cost: number;
  redeemedAt: string; // ISO
}

export interface FreeWindow {
  dayOfWeek: number; // 0 = Dom, 1 = Seg, ..., 6 = Sáb
  enabled: boolean;
  start: string; // HH:MM
  end: string; // HH:MM
}

export interface SundayReview {
  id: string;
  weekStart: string; // YYYY-MM-DD (Monday)
  createdAt: string; // ISO
  conversations: number;
  deliveries: number;
  fixedCost: string;
  marginPerSale: string;
  whatWorked: string;
  whatBlocked: string;
}

export interface FocusSession {
  id: string;
  missionId?: string;
  missionTitle: string;
  durationMin: number;
  distractionsBlocked: number;
  completedAt: string; // ISO
}

export interface WeeklyHistoryEntry {
  weekLabel: string; // S1..S8
  weekStart: string; // YYYY-MM-DD
  xp: number;
  completedMissions: number;
  focusMinutes: number;
}

export interface UserProfile {
  name: string;
  theme: ThemeId;
  notificationsEnabled: boolean;
  dailyReminderTime: string; // HH:MM
  missionReminderLeadMinutes?: 0 | 5 | 10 | 15;
  focusEndAlertEnabled?: boolean;
  profession?: ProfessionId;
  professionCustomTopic?: string;
  primaryGoal?: string;
  weeklyReviewReminderEnabled?: boolean;
  chatResponseFont?: 'sans' | 'serif';
}

export interface PendingOrionPrompt {
  text: string;
  mode?: ChatMode;
  autoSend?: boolean;
}

export interface AppState {
  profile: UserProfile;
  totalXp: number;
  coins: number;
  lifetimeCompleted: number;
  attributes: Attribute[];
  missions: Mission[];
  habits: Habit[];
  rewards: Reward[];
  redemptions: Redemption[];
  freeWindows: FreeWindow[];
  sundayReviews: SundayReview[];
  focusSessions: FocusSession[];
  blockedDistractions: string[];
  weeklyHistory: WeeklyHistoryEntry[];
  aiDeviationDismissedDate?: string;
  chatMessages?: ChatMessage[];
  chatThreads?: ChatThread[];
  activeChatId?: string;
  orionMemories?: OrionMemory[];
  onboardingCompleted?: boolean;
  welcomeGoalDismissed?: boolean;
  pendingOrionPrompt?: PendingOrionPrompt | null;
}

export interface SuggestedMission {
  titulo: string;
  atributo: string;
  data: string;
  horario: string;
  duracaoMin: number;
  xp: number;
  moedas: number;
  prioridade?: boolean;
}

export interface AIPlanResponse {
  resumo: string;
  missoes: SuggestedMission[];
  adicionarAoCalendario?: boolean;
  motivoCalendario?: string;
}

export interface AIWeeklyDiagnostic {
  resumo: string;
  pontoForte: string;
  ajustePrincipal: string;
  acaoImediata: string;
}

export type ChatMode = 'geral' | 'grill_me' | 'professor' | 'agenda';

export type MemoryCategory = 'rotina' | 'objetivo' | 'preferencia' | 'estudo' | 'restricao';

export type MemoryLayer = 'semantic' | 'episodic' | 'procedural';

export interface OrionMemory {
  id: string;
  content: string;
  category: MemoryCategory;
  layer?: MemoryLayer;
  source: 'orion' | 'usuario';
  createdAt: string;
  updatedAt: string;
}

export interface ChatThread {
  id: string;
  title: string;
  mode: ChatMode;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatDeleteItem {
  missionId: string;
  titulo: string;
  motivo?: string;
}

export interface GoogleCalendarCreateItem {
  accountEmail?: string;
  titulo: string;
  data: string; // YYYY-MM-DD
  horario: string; // HH:MM
  duracaoMin: number;
  calendarId?: string;
  descricao?: string;
  colorId?: string;
  local?: string;
  lembreteMinutos?: number;
  diaTodo?: boolean;
  recorrencia?: string[];
}

export interface GoogleCalendarUpdateItem {
  googleEventId: string;
  calendarId?: string;
  accountEmail?: string;
  tituloAtual: string;
  novoTitulo?: string;
  novaData?: string; // YYYY-MM-DD
  novoHorario?: string; // HH:MM
  novaDuracaoMin?: number;
  novaDescricao?: string;
  colorId?: string;
  novoLocal?: string;
  lembreteMinutos?: number;
  motivo?: string;
}

export interface GoogleCalendarDeleteItem {
  googleEventId: string;
  calendarId?: string;
  accountEmail?: string;
  titulo: string;
  data?: string;
  horario?: string;
  motivo?: string;
}

export interface OrionTraceStep {
  id: string;
  kind: 'thought' | 'tool' | 'calendar' | 'gmail' | 'whatsapp' | 'web' | 'memory' | 'thinking';
  title: string;
  detail?: string;
  items?: string[];
  sources?: WebSearchResultItem[];
  status: 'running' | 'done' | 'needs_auth';
}

export type AppMutationType =
  | 'limpar_missoes'
  | 'deduplicar_missoes'
  | 'excluir_missoes'
  | 'editar_missoes'
  | 'adicionar_missoes'
  | 'concluir_missoes'
  | 'limpar_habitos'
  | 'excluir_habitos'
  | 'adicionar_habitos'
  | 'editar_habitos'
  | 'concluir_habitos'
  | 'excluir_atributos'
  | 'adicionar_atributos'
  | 'editar_atributos'
  | 'limpar_foco'
  | 'registrar_foco'
  | 'limpar_recompensas'
  | 'excluir_recompensas'
  | 'adicionar_recompensas'
  | 'editar_recompensas'
  | 'resgatar_recompensas'
  | 'atualizar_janelas'
  | 'salvar_revisao'
  | 'limpar_revisoes'
  | 'atualizar_perfil'
  | 'limpar_tudo_rotina';

export interface MissionEditItem {
  missionId?: string;
  tituloAtual: string;
  novoTitulo?: string;
  novaData?: string; // YYYY-MM-DD
  novoHorario?: string; // HH:MM
  novaDuracaoMin?: number;
  prioridade?: boolean;
  atributo?: string;
  notas?: string;
  lembrete?: boolean;
  notificationEnabled?: boolean;
  notificationSymbol?: string;
  notificationLeadMinutes?: 0 | 5 | 10 | 15 | 30;
  notificationNote?: string;
  motivo?: string;
}

export interface HabitEditItem {
  habitId?: string;
  tituloAtual: string;
  novoTitulo?: string;
  atributo?: string;
  cor?: ColorToken;
  icone?: IconKey;
}

export interface AttributeEditItem {
  attributeId?: string;
  nomeAtual: string;
  novoNome?: string;
  cor?: ColorToken;
  icone?: IconKey;
}

export interface RewardEditItem {
  rewardId?: string;
  tituloAtual: string;
  novoTitulo?: string;
  novoSubtitulo?: string;
  novoCusto?: number;
  icone?: IconKey;
}

export interface FocusSessionRecordItem {
  missionId?: string;
  titulo: string;
  duracaoMin: number;
  distracoesBloqueadas?: number;
  concluirMissao?: boolean;
}

export interface SundayReviewInput {
  weekStart?: string;
  conversas?: number;
  entregas?: number;
  custoFixo?: string;
  margemVenda?: string;
  funcionou?: string;
  atrapalhou?: string;
}

export interface ProfileRoutineUpdate {
  metaPrincipal?: string;
  profissaoTema?: string;
  lembreteDomingo?: boolean;
  horarioLembrete?: string;
  notificacoesAtivas?: boolean;
}

export interface AppMutationOperation {
  tipo: AppMutationType;
  motivo?: string;
  escopo?: 'todas' | 'pendentes' | 'concluidas' | 'atrasadas' | 'hoje' | 'data';
  data?: string; // YYYY-MM-DD (used by limpar_missoes escopo 'hoje'/'data' and deduplicar_missoes)
  ids?: string[];
  titulos?: string[];
  concluida?: boolean;
  incluirDistracoes?: boolean;
  distracoes?: string[];
  missoes?: (SuggestedMission & {
    notas?: string;
    lembrete?: boolean;
    notificationEnabled?: boolean;
    notificationSymbol?: string;
    notificationLeadMinutes?: 0 | 5 | 10 | 15 | 30;
    notificationNote?: string;
  })[];
  edicoesMissoes?: MissionEditItem[];
  habitos?: { titulo: string; atributo?: string; cor?: ColorToken; icone?: IconKey }[];
  edicoesHabitos?: HabitEditItem[];
  atributos?: { nome: string; cor?: ColorToken; icone?: IconKey }[];
  edicoesAtributos?: AttributeEditItem[];
  recompensas?: { titulo: string; subtitulo?: string; custo?: number; icone?: IconKey }[];
  edicoesRecompensas?: RewardEditItem[];
  sessoesFoco?: FocusSessionRecordItem[];
  revisao?: SundayReviewInput;
  perfil?: ProfileRoutineUpdate;
  janelas?: FreeWindow[];
}

export interface ChatActionPayload {
  tipo:
    | 'nenhuma'
    | 'adicionar_missoes'
    | 'excluir_missoes'
    | 'recomendar_horarios'
    | 'gerenciar_google_calendar';
  tituloCard?: string;
  adicionarAoCalendario?: boolean;
  missoesParaAdicionar?: SuggestedMission[];
  missoesParaExcluir?: ChatDeleteItem[];
  janelasSugeridas?: FreeWindow[];
  eventosGoogleParaCriar?: GoogleCalendarCreateItem[];
  eventosGoogleParaEditar?: GoogleCalendarUpdateItem[];
  eventosGoogleParaExcluir?: GoogleCalendarDeleteItem[];
  aplicado?: boolean;
  recusado?: boolean;
}

export interface GmailMessageSummary {
  id: string;
  threadId?: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  unread?: boolean;
}

export interface WhatsAppMessageSummary {
  id: string;
  chatJid: string;
  senderName: string;
  fromMe: boolean;
  text: string;
  timestamp: string;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

export interface GmailActionPayload {
  tipo: 'nenhuma' | 'enviar_email' | 'arquivar_email' | 'marcar_lido';
  para?: string;
  assunto?: string;
  corpo?: string;
  messageId?: string;
  motivo?: string;
  aplicado?: boolean;
  recusado?: boolean;
}

export interface WhatsAppActionPayload {
  tipo: 'nenhuma' | 'enviar_mensagem';
  para?: string; // phone or JID
  nomeContato?: string;
  mensagem?: string;
  motivo?: string;
  aplicado?: boolean;
  recusado?: boolean;
}

export interface ProposedBlock {
  title: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  category: string;
  isFocus: boolean;
  notificationMinutes?: number;
}

export interface OrionRenderReceipt {
  visible: boolean;
  statusBadge:
    | 'Concluído'
    | 'Parcial'
    | 'Proposta Pronta'
    | 'Nenhuma Alteração'
    | 'Atenção';
  headline: string;
  bullets: string[];
  metaCardSummary?: string;
  calendarCardSummary?: string;
  warnings: string[];
}

export interface OrionExecutionAudit {
  requestId: string;
  engine: 'v2' | 'legacy';
  lane: 'fast_crud' | 'plan_schedule' | 'research_recommend' | 'chat_qa';
  modelUsed: string;
  fallbackTriggered: boolean;
  mutationRequestedByUser: boolean;
  toolCallsCount: number;
  mutationToolCallsCount: number;
  overallStatus: 'applied' | 'partial' | 'noop' | 'failed' | 'staged' | 'advisory';
  warnings: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  mode?: ChatMode;
  grillMeProgresso?: number;
  sugestoesRapidas?: string[];
  acao?: ChatActionPayload;
  acaoGmail?: GmailActionPayload;
  acaoWhatsApp?: WhatsAppActionPayload;
  memoriasSalvas?: string[];
  etapasPensamento?: OrionTraceStep[];
  precisaConectarGoogleCalendar?: boolean;
  precisaConectarGmail?: boolean;
  precisaConectarWhatsApp?: boolean;
  pesquisaWebRealizada?: string;
  webSearchResults?: WebSearchResultItem[];
  resumoExecucaoApp?: string[];
  operacoesAppPropostas?: AppMutationOperation[];
  operacoesAppStatus?: 'pendente' | 'aplicado' | 'recusado' | 'desfeito';
  missionsUndoSnapshot?: Mission[];
  proposedBlocks?: ProposedBlock[];
  lastSuggestedItems?: SuggestedMission[];
  lastCreatedItems?: { missionId: string; title: string; date: string; time?: string }[];
  lastTargetDate?: string;
  lastTargetPlatform?: 'meta' | 'google_calendar' | 'gmail' | 'whatsapp';
  renderReceipt?: OrionRenderReceipt;
  executionAudit?: OrionExecutionAudit;
}

export interface OrionTelemetry {
  engine?: 'v2' | 'legacy';
  lane?: string;
  modelUsed: string;
  route: 'fast' | 'thinking';
  fallbackUsed: boolean;
  fallbackReason?: string;
  latencyMs: number;
  searchProvider: string;
}

export interface AIChatResponse {
  resposta: string;
  modoAtual: ChatMode;
  pensamentoCurto?: string;
  grillMeProgresso?: number;
  sugestoesRapidas?: string[];
  acao?: Omit<ChatActionPayload, 'aplicado' | 'recusado'>;
  acaoGmail?: Omit<GmailActionPayload, 'aplicado' | 'recusado'>;
  acaoWhatsApp?: Omit<WhatsAppActionPayload, 'aplicado' | 'recusado'>;
  operacoesApp?: AppMutationOperation[];
  proposedBlocks?: ProposedBlock[];
  precisaConectarGoogleCalendar?: boolean;
  precisaConectarGmail?: boolean;
  precisaConectarWhatsApp?: boolean;
  pesquisaWebRealizada?: string;
  webSearchResults?: WebSearchResultItem[];
  memoriasParaSalvar?: { content: string; category: MemoryCategory }[];
  orionTelemetry?: OrionTelemetry;
  renderReceipt?: OrionRenderReceipt;
  executionAudit?: OrionExecutionAudit;
}

