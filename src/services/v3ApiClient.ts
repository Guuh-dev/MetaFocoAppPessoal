/**
 * Typed HTTP client for all META 3.0 domain workspaces.
 * Uses `resolveApiUrl` and `buildApiHeaders` from `./apiClient` with `credentials: 'include'`.
 * Never hardcodes credentials and never falls back to localStorage as canonical domain storage.
 */

import { buildApiHeaders, hydrateNativeServerCredential, resolveApiUrl } from './apiClient';

export type CurrencyCode = 'BRL' | 'USD' | 'EUR';

export class V3ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly isAuthError: boolean;
  readonly isOffline: boolean;
  readonly isUnavailable: boolean;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      isOffline?: boolean;
      isUnavailable?: boolean;
    } = {},
  ) {
    super(message);
    this.name = 'V3ApiError';
    this.status = options.status ?? 0;
    this.code = options.code;
    this.isAuthError = this.status === 401 || this.status === 403;
    this.isOffline = Boolean(options.isOffline);
    this.isUnavailable = Boolean(options.isUnavailable) || this.status === 503;
  }
}

export function formatApiError(err: unknown, fallback = 'Não foi possível concluir a operação agora.'): string {
  if (err instanceof V3ApiError) {
    if (err.isAuthError) {
      return 'Sessão não autenticada. Faça login ou configure a conexão com o servidor para acessar seus dados.';
    }
    if (err.isOffline) {
      return 'Sem conexão com o servidor META. Verifique sua internet ou o endereço configurado.';
    }
    return err.message || fallback;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export function formatCurrencyCents(cents: number, currency: CurrencyCode = 'BRL'): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const symbol = currency === 'BRL' ? 'R$' : currency === 'USD' ? 'US$' : '€';
  const wholeFormatted = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${symbol} ${wholeFormatted},${frac}`;
}

export function parseCurrencyToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/[R$US€\s]/gi, '');
  if (!cleaned) return null;
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function pluralizePt(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatShortDatePt(isoDate?: string): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function v3Request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    acceptText?: boolean;
  } = {},
): Promise<T> {
  // Ensure native Keystore credential is loaded before the first domain request
  // (prevents a cold-start 401 race before the secure store finishes hydrating).
  await hydrateNativeServerCredential().catch(() => undefined);
  const url = resolveApiUrl(path);
  const hasBody = options.body !== undefined;
  const headers = buildApiHeaders(
    hasBody ? { 'Content-Type': 'application/json' } : undefined,
  );

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: hasBody ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new V3ApiError('Servidor indisponível ou sem conexão de rede.', {
      status: 0,
      isOffline: true,
    });
  }

  if (options.acceptText) {
    const text = await response.text();
    if (!response.ok) {
      throw new V3ApiError(`Servidor respondeu com erro (${response.status}).`, {
        status: response.status,
      });
    }
    return text as unknown as T;
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new V3ApiError('O servidor retornou HTML em vez de dados JSON. Verifique a URL da API.', {
      status: response.status,
      isUnavailable: true,
    });
  }

  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    message?: string;
    reason?: string;
  };

  if (!response.ok) {
    throw new V3ApiError(
      payload.message || payload.error || `Erro na requisição (${response.status}).`,
      {
        status: response.status,
        code: payload.reason || payload.error,
        isUnavailable: response.status === 503,
      },
    );
  }

  return payload as T;
}

// ============================================================================
// 1. Finance (/api/finance)
// ============================================================================

export type TransactionKind = 'income' | 'expense' | 'transfer';
export type RecordNature = 'real' | 'forecast' | 'simulated';
export type ProjectionScenario = 'conservative' | 'base' | 'aggressive';

export interface FinanceAccount {
  id: string;
  accountId: string;
  name: string;
  type: 'checking' | 'wallet' | 'savings' | 'investment' | 'credit_card';
  currency: CurrencyCode;
  openingBalanceCents: number;
  isReserve?: boolean;
}

export interface FinanceTransaction {
  id: string;
  accountId: string;
  walletId: string;
  toWalletId?: string;
  kind: TransactionKind;
  nature: RecordNature;
  amountCents: number;
  currency: CurrencyCode;
  date: string;
  description: string;
  category: string;
  subcategory?: string;
  sourceTag?: string;
  isSubscription?: boolean;
  settled: boolean;
}

export interface FinanceBudget {
  id: string;
  accountId: string;
  category: string;
  month: string;
  limitCents: number;
  alertThresholdRatio?: number;
}

export interface FinanceGoal {
  id: string;
  accountId: string;
  name: string;
  category:
    | 'equipment'
    | 'setup'
    | 'computer'
    | 'smartphone'
    | 'home_lab'
    | 'travel'
    | 'simulator'
    | 'reserve'
    | 'housing'
    | 'other';
  targetCents: number;
  savedCents: number;
  targetDate?: string;
  priority: 'high' | 'medium' | 'low';
  monthlyContributionCents: number;
}

export interface FinanceBudgetAlert {
  budgetId: string;
  category: string;
  limitCents: number;
  spentCents: number;
  utilizationRatio: number;
  status: 'ok' | 'warning' | 'exceeded';
}

export interface FinanceSummary {
  accountId: string;
  month: string;
  currency: CurrencyCode;
  netWorthCents: number;
  reserveCents: number;
  liabilitiesCents: number;
  realCashFlow: {
    incomeCents: number;
    expenseCents: number;
    netCents: number;
    nature: RecordNature;
  };
  forecastCashFlow: {
    incomeCents: number;
    expenseCents: number;
    netCents: number;
    nature: RecordNature;
  };
  sourceTotals: Record<string, number>;
  budgetAlerts: FinanceBudgetAlert[];
  recurringSubscriptions: Array<{ description: string; amountCents: number; count: number }>;
  walletBalances: Record<string, number>;
}

export interface FinanceSummaryResponse {
  ok: boolean;
  summary: FinanceSummary;
  transactions: FinanceTransaction[];
  accounts?: FinanceAccount[];
  budgets?: FinanceBudget[];
  goals?: FinanceGoal[];
}

export interface FinanceGoalProjection {
  goalId: string;
  goalName: string;
  scenario: ProjectionScenario;
  nature: RecordNature;
  disclaimer: string;
  targetCents: number;
  finalBalanceCents: number;
  reached: boolean;
  monthsToTarget: number | null;
  series: Array<{ month: number; balanceCents: number }>;
}

export async function getFinanceSummary(month?: string): Promise<FinanceSummaryResponse> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  return v3Request<FinanceSummaryResponse>(`/api/finance/summary${qs}`);
}

export async function createFinanceTransaction(
  payload: Partial<FinanceTransaction> & {
    kind: TransactionKind;
    amountCents: number;
    description: string;
    category: string;
    date: string;
  },
): Promise<{ ok: boolean; transaction: FinanceTransaction }> {
  return v3Request('/api/finance/transactions', { method: 'POST', body: payload });
}

export async function updateFinanceTransaction(
  id: string,
  payload: Partial<FinanceTransaction>,
): Promise<{ ok: boolean; transaction: FinanceTransaction }> {
  return v3Request(`/api/finance/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteFinanceTransaction(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/finance/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createFinanceAccount(payload: {
  name: string;
  type: FinanceAccount['type'];
  currency?: CurrencyCode;
  openingBalanceCents?: number;
  isReserve?: boolean;
}): Promise<{ ok: boolean; account: FinanceAccount }> {
  return v3Request('/api/finance/accounts', { method: 'POST', body: payload });
}

export async function createFinanceBudget(payload: {
  category: string;
  month: string;
  limitCents: number;
  alertThresholdRatio?: number;
}): Promise<{ ok: boolean; budget: FinanceBudget }> {
  return v3Request('/api/finance/budgets', { method: 'POST', body: payload });
}

export async function createFinanceGoal(payload: {
  name: string;
  category?: FinanceGoal['category'];
  targetCents: number;
  savedCents?: number;
  targetDate?: string;
  priority?: FinanceGoal['priority'];
  monthlyContributionCents?: number;
}): Promise<{ ok: boolean; goal: FinanceGoal }> {
  return v3Request('/api/finance/goals', { method: 'POST', body: payload });
}

export async function simulateFinanceGoal(payload: {
  goal: FinanceGoal;
  months: number;
  scenario: ProjectionScenario;
}): Promise<{ ok: boolean; projection: FinanceGoalProjection }> {
  return v3Request('/api/finance/goals/simulate', { method: 'POST', body: payload });
}

export async function exportFinanceCsv(): Promise<string> {
  return v3Request<string>('/api/finance/export?format=csv', { acceptText: true });
}

// ============================================================================
// 2. Study (/api/study)
// ============================================================================

export type GradePolicy = 'weighted_average' | 'arithmetic_average' | 'sum_points';

export interface GradeEntry {
  id: string;
  label: string;
  score: number;
  maxScore?: number;
  weight: number;
}

export interface StudySubject {
  id: string;
  accountId: string;
  name: string;
  course?: string;
  term?: string;
  teacher?: string;
  gradePolicy: GradePolicy;
  passingGrade: number;
  attendancePercent?: number;
  weeklyMinutesGoal: number;
}

export interface StudyFlashcard {
  id: string;
  accountId: string;
  subjectId: string;
  deck: string;
  front: string;
  back: string;
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
  lapses: number;
  nextReviewAt: string;
  lastReviewedAt?: string;
  lastQuality?: 0 | 1 | 2 | 3 | 4 | 5;
}

export interface StudySessionBlock {
  id: string;
  accountId: string;
  subjectId: string;
  date: string;
  startMinute: number;
  endMinute: number;
  completed: boolean;
  focusRating?: 1 | 2 | 3 | 4 | 5;
}

export interface StudyDashboardResponse {
  ok: boolean;
  subjects: StudySubject[];
  flashcards: StudyFlashcard[];
  sessions?: StudySessionBlock[];
  retention: {
    totalCards: number;
    reviewedCards: number;
    dueCards: number;
    retentionRate: number | null;
    weakCardIds: string[];
  };
  completedMinutes: number;
}

export async function getStudyDashboard(): Promise<StudyDashboardResponse> {
  return v3Request<StudyDashboardResponse>('/api/study/dashboard');
}

export async function createStudySubject(payload: {
  name: string;
  course?: string;
  term?: string;
  gradePolicy?: GradePolicy;
  passingGrade?: number;
  weeklyMinutesGoal?: number;
}): Promise<{ ok: boolean; subject: StudySubject }> {
  return v3Request('/api/study/subjects', { method: 'POST', body: payload });
}

export async function deleteStudySubject(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/study/subjects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createStudyFlashcard(payload: {
  subjectId?: string;
  deck?: string;
  front: string;
  back: string;
}): Promise<{ ok: boolean; card: StudyFlashcard }> {
  return v3Request('/api/study/flashcards', { method: 'POST', body: payload });
}

export async function deleteStudyFlashcard(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/study/flashcards/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function reviewStudyFlashcard(
  card: StudyFlashcard,
  quality: 0 | 1 | 2 | 3 | 4 | 5,
): Promise<{ ok: boolean; card: StudyFlashcard }> {
  return v3Request('/api/study/flashcards/review', {
    method: 'POST',
    body: { card, cardId: card.id, quality },
  });
}

export async function calculateStudyGradeAverage(payload: {
  entries: GradeEntry[];
  policy: GradePolicy;
  passingGrade: number;
}): Promise<{
  ok: boolean;
  result: { average: number | null; status: 'approved' | 'at_risk' | 'no_data'; totalWeight: number };
}> {
  return v3Request('/api/study/grades/average', { method: 'POST', body: payload });
}

export async function createStudySession(payload: {
  subjectId: string;
  date: string;
  startMinute: number;
  endMinute: number;
  completed?: boolean;
  focusRating?: 1 | 2 | 3 | 4 | 5;
}): Promise<{ ok: boolean; session: StudySessionBlock }> {
  return v3Request('/api/study/sessions', { method: 'POST', body: payload });
}

export async function checkStudySessionConflict(candidate: {
  date: string;
  startMinute: number;
  endMinute: number;
}): Promise<{ ok: boolean; hasConflict: boolean; conflicts: string[] }> {
  return v3Request('/api/study/sessions/check-conflict', {
    method: 'POST',
    body: { candidate },
  });
}

// ============================================================================
// 3. Dev (/api/dev)
// ============================================================================

export type DevProjectStatus = 'idea' | 'active' | 'maintenance' | 'paused' | 'archived';
export type DevTaskKind = 'feature' | 'bug' | 'tech_debt' | 'adr' | 'release';
export type DevTaskStatus = 'backlog' | 'in_progress' | 'blocked' | 'done';

export interface DevProject {
  id: string;
  accountId: string;
  name: string;
  description: string;
  stack: string[];
  repoUrl?: string;
  environments: string[];
  status: DevProjectStatus;
  clientId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DevTask {
  id: string;
  accountId: string;
  projectId: string;
  title: string;
  kind: DevTaskKind;
  status: DevTaskStatus;
  priority: 'high' | 'medium' | 'low';
  milestone?: string;
  blockedBy?: string;
  createdAt: string;
}

export interface DevAiSession {
  id: string;
  accountId: string;
  projectId: string;
  tool: 'antigravity' | 'codex' | 'claude_code' | 'ai_studio' | 'other';
  model?: string;
  objective: string;
  handoffSummary: string;
  nextAction: string;
  durationMinutes: number;
  recordedCostUSD?: number;
  date: string;
  createdAt: string;
}

export interface DevDashboardResponse {
  ok: boolean;
  analytics: {
    totalProjects: number;
    activeProjects: number;
    doneTasks: number;
    resolvedBugs: number;
    openTechDebt: number;
    blockedTasks: number;
    totalAiSessions: number;
    totalDevMinutes: number;
    minutesByProject: Record<string, number>;
    activityHeatmap: Record<string, number>;
    githubSyncStatus: string;
    githubSyncNote: string;
  };
  projects: DevProject[];
  tasks: DevTask[];
  aiSessions: DevAiSession[];
}

export async function getDevDashboard(): Promise<DevDashboardResponse> {
  return v3Request<DevDashboardResponse>('/api/dev/dashboard');
}

export async function createDevProject(payload: {
  name: string;
  description?: string;
  stack?: string[];
  repoUrl?: string;
  environments?: string[];
  status?: DevProjectStatus;
}): Promise<{ ok: boolean; project: DevProject }> {
  return v3Request('/api/dev/projects', { method: 'POST', body: payload });
}

export async function updateDevProject(
  id: string,
  payload: Partial<DevProject>,
): Promise<{ ok: boolean; project: DevProject }> {
  return v3Request(`/api/dev/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteDevProject(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/dev/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createDevTask(payload: {
  projectId: string;
  title: string;
  kind?: DevTaskKind;
  status?: DevTaskStatus;
  priority?: 'high' | 'medium' | 'low';
  milestone?: string;
}): Promise<{ ok: boolean; task: DevTask }> {
  return v3Request('/api/dev/tasks', { method: 'POST', body: payload });
}

export async function updateDevTask(
  id: string,
  payload: Partial<DevTask>,
): Promise<{ ok: boolean; task: DevTask }> {
  return v3Request(`/api/dev/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteDevTask(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/dev/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createDevAiSession(payload: {
  projectId: string;
  tool: DevAiSession['tool'];
  model?: string;
  objective: string;
  handoffSummary?: string;
  nextAction?: string;
  durationMinutes: number;
  date?: string;
}): Promise<{ ok: boolean; session: DevAiSession }> {
  return v3Request('/api/dev/ai-sessions', { method: 'POST', body: payload });
}

export async function getDevProjectHandoff(
  projectId: string,
): Promise<{ ok: boolean; handoff: string }> {
  return v3Request(`/api/dev/projects/${encodeURIComponent(projectId)}/handoff`);
}

// ============================================================================
// 4. Business (/api/business)
// ============================================================================

export type CrmStage = 'lead' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';
export type RevenueStatus = 'contracted' | 'invoiced' | 'received' | 'forecast' | 'simulated';

export interface BusinessLead {
  id: string;
  accountId: string;
  name: string;
  company?: string;
  segment?: string;
  origin?: string;
  stage: CrmStage;
  priority: 'high' | 'medium' | 'low';
  estimatedValueCents: number;
  currency: CurrencyCode;
  nextAction?: string;
  lossReason?: string;
  linkedDevProjectId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessSubscription {
  id: string;
  accountId: string;
  clientId: string;
  offerId: string;
  currency: CurrencyCode;
  monthlyCents: number;
  setupFeeCents: number;
  status: 'active' | 'churned' | 'paused';
  revenueStatus: RevenueStatus;
  mrrMovement?: 'new' | 'expansion' | 'contraction' | 'churned' | 'retained';
  deltaCents?: number;
  operatingCostCents: number;
}

export interface BusinessDashboardResponse {
  ok: boolean;
  metrics: {
    accountId: string;
    currency: CurrencyCode;
    mrrCents: number;
    arrCents: number;
    nonRecurringSetupCents: number;
    newMrrCents: number;
    expansionMrrCents: number;
    contractionMrrCents: number;
    churnedMrrCents: number;
    netNewMrrCents: number;
    operatingCostCents: number;
    grossProfitCents: number;
    grossMarginRatio: number | null;
    arpaCents: number | null;
    churnRate: number | null;
    conversionRate: number | null;
    activeClientCount: number;
    openPipelineCount: number;
  };
  leads: BusinessLead[];
  subscriptions: BusinessSubscription[];
}

export interface FinanceSyncPreviewResponse {
  ok: boolean;
  idempotencyKey: string;
  alreadySynced: boolean;
  requiresApproval: boolean;
  proposedFinanceEntry: {
    accountId: string;
    kind: 'income';
    nature: RecordNature;
    amountCents: number;
    currency: CurrencyCode;
    sourceTag: string;
    description: string;
  };
}

export async function getBusinessDashboard(
  currency: 'BRL' | 'USD' = 'BRL',
): Promise<BusinessDashboardResponse> {
  return v3Request<BusinessDashboardResponse>(
    `/api/business/dashboard?currency=${encodeURIComponent(currency)}`,
  );
}

export async function createBusinessLead(payload: {
  name: string;
  company?: string;
  segment?: string;
  origin?: string;
  stage?: CrmStage;
  priority?: 'high' | 'medium' | 'low';
  estimatedValueCents?: number;
  currency?: CurrencyCode;
  nextAction?: string;
}): Promise<{ ok: boolean; lead: BusinessLead }> {
  return v3Request('/api/business/leads', { method: 'POST', body: payload });
}

export async function updateBusinessLead(
  id: string,
  payload: Partial<BusinessLead>,
): Promise<{ ok: boolean; lead: BusinessLead }> {
  return v3Request(`/api/business/leads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteBusinessLead(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/business/leads/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function createBusinessSubscription(payload: {
  clientId: string;
  offerId?: string;
  currency?: CurrencyCode;
  monthlyCents: number;
  setupFeeCents?: number;
  operatingCostCents?: number;
  status?: BusinessSubscription['status'];
  revenueStatus?: RevenueStatus;
}): Promise<{ ok: boolean; subscription: BusinessSubscription }> {
  return v3Request('/api/business/subscriptions', { method: 'POST', body: payload });
}

export async function updateBusinessSubscription(
  id: string,
  payload: Partial<BusinessSubscription>,
): Promise<{ ok: boolean; subscription: BusinessSubscription }> {
  return v3Request(`/api/business/subscriptions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteBusinessSubscription(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/business/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function previewSubscriptionFinanceSync(
  id: string,
  payload: { month?: string; confirm?: boolean } = {},
): Promise<FinanceSyncPreviewResponse> {
  return v3Request(`/api/business/subscriptions/${encodeURIComponent(id)}/sync-finance-preview`, {
    method: 'POST',
    body: payload,
  });
}

// ============================================================================
// 5. Health (/api/health-module)
// ============================================================================

export interface SleepLog {
  id: string;
  accountId: string;
  date: string;
  durationMinutes: number;
  quality?: 1 | 2 | 3 | 4 | 5;
}

export interface HydrationLog {
  id: string;
  accountId: string;
  date: string;
  amountMl: number;
}

export interface WorkoutExercise {
  name: string;
  sets: number;
  reps: number;
  loadKg?: number;
}

export interface WorkoutSession {
  id: string;
  accountId: string;
  date: string;
  title: string;
  durationMinutes: number;
  exercises: WorkoutExercise[];
  recoveryRating?: 1 | 2 | 3 | 4 | 5;
}

export interface HealthConnectImport {
  id: string;
  accountId: string;
  windowStart: string;
  windowEnd: string;
  importedAt: string;
  steps: number | null;
  exerciseSessions: number | null;
  exerciseMinutes: number | null;
  sleepSessions: number | null;
  sleepMinutes: number | null;
  sourcePackages: string[];
  source: 'health_connect';
}

export interface HealthGoals {
  dailySleepMinutes: number;
  dailyHydrationMl: number;
  weeklyWorkouts: number;
}

export interface HealthDashboardResponse {
  ok: boolean;
  analytics: {
    accountId: string;
    goals: HealthGoals;
    sleepEntries: number;
    avgSleepMinutes: number | null;
    todayHydrationMl: number;
    workoutCount: number;
    totalVolumeKg: number;
    avgRecovery: number | null;
    healthConnectStatus: string;
    healthConnectNote: string;
  };
  sleepLogs: SleepLog[];
  hydrationLogs: HydrationLog[];
  workouts: WorkoutSession[];
  healthConnectImports: HealthConnectImport[];
}

export async function getHealthDashboard(): Promise<HealthDashboardResponse> {
  return v3Request<HealthDashboardResponse>('/api/health-module/dashboard');
}

export async function logHealthSleep(payload: {
  durationMinutes: number;
  date?: string;
  quality?: 1 | 2 | 3 | 4 | 5;
}): Promise<{ ok: boolean; log: SleepLog }> {
  return v3Request('/api/health-module/sleep', { method: 'POST', body: payload });
}

export async function logHealthHydration(payload: {
  amountMl: number;
  date?: string;
}): Promise<{ ok: boolean; log: HydrationLog }> {
  return v3Request('/api/health-module/hydration', { method: 'POST', body: payload });
}

export async function logHealthWorkout(payload: {
  title: string;
  durationMinutes: number;
  date?: string;
  exercises: WorkoutExercise[];
  recoveryRating?: 1 | 2 | 3 | 4 | 5;
}): Promise<{ ok: boolean; workout: WorkoutSession }> {
  return v3Request('/api/health-module/workouts', { method: 'POST', body: payload });
}

export async function deleteHealthWorkout(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/health-module/workouts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function importHealthConnectSummary(payload: {
  consent: true;
  windowStart: string;
  windowEnd: string;
  steps: number | null;
  exerciseSessions: number | null;
  exerciseMinutes: number | null;
  sleepSessions: number | null;
  sleepMinutes: number | null;
  sourcePackages: string[];
}): Promise<{ ok: boolean; duplicate: boolean; record: HealthConnectImport }> {
  return v3Request('/api/health-module/health-connect/import', { method: 'POST', body: payload });
}

export async function deleteHealthConnectImports(): Promise<{ ok: boolean; deleted: number }> {
  return v3Request('/api/health-module/health-connect/imports', { method: 'DELETE' });
}

export async function updateHealthGoals(
  goals: Partial<HealthGoals>,
): Promise<{ ok: boolean; goals: HealthGoals }> {
  return v3Request('/api/health-module/goals', { method: 'PUT', body: goals });
}

// ============================================================================
// 6. Objectives (/api/objectives)
// ============================================================================

export type ObjectiveHorizon = 'annual' | 'quarterly' | 'monthly' | 'long_term';
export type ObjectiveMetricKind =
  | 'quantity'
  | 'percent'
  | 'finance_cents'
  | 'time_minutes'
  | 'frequency'
  | 'checklist'
  | 'milestones'
  | 'manual';
export type LinkedModuleRef =
  | 'finance'
  | 'study'
  | 'dev'
  | 'business'
  | 'health'
  | 'calendar'
  | 'rpg'
  | 'none';

export interface ObjectiveMilestone {
  id: string;
  title: string;
  done: boolean;
}

export interface MetaObjective {
  id: string;
  accountId: string;
  title: string;
  category: string;
  horizon: ObjectiveHorizon;
  priority: 'high' | 'medium' | 'low';
  metricKind: ObjectiveMetricKind;
  targetValue: number;
  currentValue: number;
  targetDate?: string;
  linkedModule: LinkedModuleRef;
  linkedRefId?: string;
  rewardLabel?: string;
  milestones: ObjectiveMilestone[];
  blockedReason?: string;
  updatedAt: string;
  progress?: {
    percent: number;
    status: 'completed' | 'in_progress' | 'blocked' | 'not_started';
    nature: 'observed';
  };
}

export async function getObjectives(): Promise<{ ok: boolean; objectives: MetaObjective[] }> {
  return v3Request('/api/objectives');
}

export async function createObjective(payload: {
  title: string;
  category?: string;
  horizon: ObjectiveHorizon;
  priority?: 'high' | 'medium' | 'low';
  metricKind?: ObjectiveMetricKind;
  targetValue?: number;
  currentValue?: number;
  targetDate?: string;
  linkedModule?: LinkedModuleRef;
  rewardLabel?: string;
  milestones?: Array<{ title: string; done?: boolean }>;
}): Promise<{ ok: boolean; objective: MetaObjective }> {
  return v3Request('/api/objectives', { method: 'POST', body: payload });
}

export async function updateObjective(
  id: string,
  payload: Partial<MetaObjective>,
): Promise<{ ok: boolean; objective: MetaObjective }> {
  return v3Request(`/api/objectives/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function updateObjectiveProgress(
  id: string,
  payload: { currentValue?: number; milestones?: ObjectiveMilestone[] },
): Promise<{ ok: boolean; objective: MetaObjective }> {
  return v3Request(`/api/objectives/${encodeURIComponent(id)}/progress`, {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteObjective(id: string): Promise<{ ok: boolean }> {
  return v3Request(`/api/objectives/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ============================================================================
// 7. Orion Discovery (/api/orion/discovery)
// ============================================================================

export type DiscoveryArea =
  | 'development'
  | 'business'
  | 'study'
  | 'finance'
  | 'health'
  | 'objectives'
  | 'gaming'
  | 'ai'
  | 'productivity'
  | 'custom';

export type KnowledgeKind =
  | 'user_fact'
  | 'preference'
  | 'technical'
  | 'external'
  | 'inference'
  | 'procedure'
  | 'project_context';

export interface KnowledgeEntry {
  id: string;
  accountId: string;
  kind: KnowledgeKind;
  entityKey: string;
  label: string;
  summary: string;
  source?: string;
  sourceUrl?: string;
  confidence: number;
  confirmedByUser: boolean;
  freshness: 'current' | 'stale' | 'unverified';
  updatedAt: string;
}

export interface DiscoveryAccountProfile {
  accountId: string;
  onboardingSkipped: boolean;
  personalizationEnabled: boolean;
  selectedAreas: DiscoveryArea[];
  platforms: string[];
  entries: KnowledgeEntry[];
  edges: Array<{ from: string; relation: string; to: string; createdAt: string }>;
  updatedAt: string;
}

export interface DiscoveryProfileResponse {
  ok: boolean;
  profile: DiscoveryAccountProfile;
  summary: {
    areasCount: number;
    platformsCount: number;
    knowledgeCount: number;
    graphEdgesCount: number;
  };
}

export async function getDiscoveryProfile(): Promise<DiscoveryProfileResponse> {
  return v3Request<DiscoveryProfileResponse>('/api/orion/discovery/profile');
}

export async function updateDiscoveryInterests(payload: {
  areas?: DiscoveryArea[];
  onboardingSkipped?: boolean;
  personalizationEnabled?: boolean;
}): Promise<{ ok: boolean; profile: DiscoveryAccountProfile }> {
  return v3Request('/api/orion/discovery/interests', { method: 'POST', body: payload });
}

export async function saveDiscoveryEntry(payload: {
  label: string;
  summary?: string;
  kind: KnowledgeKind;
  confirmedByUser?: boolean;
  isPlatform?: boolean;
  source?: string;
}): Promise<{ ok: boolean; entry: KnowledgeEntry }> {
  return v3Request('/api/orion/discovery/entries', { method: 'POST', body: payload });
}

export async function deleteDiscoveryEntry(id: string): Promise<{ ok: boolean; forgottenId: string }> {
  return v3Request(`/api/orion/discovery/entries/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface LearnPlatformResult {
  ok: boolean;
  status: string;
  platform: string;
  reason?: string;
  message: string;
}

export async function learnDiscoveryPlatform(platform: string): Promise<LearnPlatformResult> {
  const url = resolveApiUrl('/api/orion/discovery/learn-platform');
  const headers = buildApiHeaders({ 'Content-Type': 'application/json' });
  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers,
      body: JSON.stringify({ platform }),
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<LearnPlatformResult>;
    if (res.status === 401 || res.status === 403) {
      throw new V3ApiError('Sessão não autenticada para consulta pública.', { status: res.status });
    }
    return {
      ok: Boolean(res.ok && payload.ok),
      status: payload.status || (res.ok ? 'ok' : 'unavailable'),
      platform: payload.platform || platform,
      reason: payload.reason,
      message:
        payload.message ||
        'Pesquisa pública indisponível neste ambiente. Nenhuma documentação foi simulada.',
    };
  } catch (err) {
    if (err instanceof V3ApiError) throw err;
    throw new V3ApiError('Não foi possível contatar o servidor para verificar a pesquisa pública.', {
      isOffline: true,
    });
  }
}

export async function exportDiscoveryProfile(): Promise<{
  ok: boolean;
  profile: DiscoveryAccountProfile;
}> {
  return v3Request('/api/orion/discovery/export');
}

// ============================================================================
// 8. RPG & Command Center (/api/rpg, /api/command-center)
// ============================================================================

export type RpgSkillCategory = 'finance' | 'study' | 'dev' | 'business' | 'health' | 'objectives';

export interface RpgProfile {
  accountId: string;
  gamificationEnabled: boolean;
  totalXp: number;
  level: number;
  skillXp: Record<RpgSkillCategory, number>;
  events: Array<{
    idempotencyKey: string;
    category: RpgSkillCategory;
    xp: number;
    reason: string;
    awardedAt: string;
  }>;
}

export interface CommandCenterBriefing {
  ok: boolean;
  accountId: string;
  generatedAt: string;
  source: string;
  recordedFacts: {
    prioritiesCount: number;
    activeObjectivesCount: number;
    activeProjectsCount: number;
    pendingReviewsCount: number;
    workoutsRecordedCount: number;
    searchProviderConfigured: boolean;
    externalIntegrationsConnected: number;
    integrationPendingActions?: number;
    integrationOpenMissions?: number;
  };
  integrationBriefing?: {
    connectedCount: number;
    configuredCount: number;
    pendingActionsCount: number;
    connectedProviders: string[];
    upcomingEvents: Array<{ summary: string; startIso: string; endIso: string; allDay?: boolean; htmlLink?: string; calendarId?: string; eventId?: string }>;
    gmail: { connected: boolean; cachedUnread: number; unreadPreview?: Array<{ id: string; from: string; subject: string; dateIso?: string }> };
    github: { connected: boolean; failedRuns: number; openIssues: number; failedRunsPreview?: Array<{ repo: string; name: string; htmlUrl?: string }> };
    whatsapp: { configured: boolean; connected: boolean; pendingDrafts: number };
    tavily: { configured: boolean; connected: boolean; history: number; library: number; budget?: { remainingUnits?: number; monthlyUnits?: number } };
    openMissionsCount: number;
    openMissions: Array<Record<string, any>>;
    generatedAt: string;
  } | null;
  nextActions: Array<{
    id: string;
    title: string;
    subtitle: string;
    hashTarget: string;
  }>;
}

export async function getRpgProfile(): Promise<{ ok: boolean; profile: RpgProfile }> {
  return v3Request('/api/rpg/profile');
}

export async function awardRpgXp(payload: {
  category: RpgSkillCategory;
  xp: number;
  reason: string;
  idempotencyKey: string;
}): Promise<{ ok: boolean; profile: RpgProfile; awarded: boolean; deduplicated: boolean }> {
  return v3Request('/api/rpg/xp', { method: 'POST', body: payload });
}

export async function updateRpgSettings(payload: {
  gamificationEnabled: boolean;
}): Promise<{ ok: boolean; profile: RpgProfile }> {
  return v3Request('/api/rpg/settings', { method: 'PATCH', body: payload });
}

export async function getCommandCenterBriefing(): Promise<CommandCenterBriefing> {
  return v3Request<CommandCenterBriefing>('/api/command-center/briefing');
}
