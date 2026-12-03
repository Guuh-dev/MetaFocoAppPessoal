import type { AppState, Attribute, FreeWindow, Reward } from '../types/meta';
import { addDaysISO, formatDateISO } from './metaEngine';

export const STORAGE_KEY = 'meta_personal_app_state_v2';

export const DEFAULT_FREE_WINDOWS: FreeWindow[] = [
  { dayOfWeek: 1, enabled: true, start: '19:00', end: '21:00' }, // Seg
  { dayOfWeek: 2, enabled: true, start: '19:00', end: '21:00' }, // Ter
  { dayOfWeek: 3, enabled: true, start: '19:00', end: '21:00' }, // Qua
  { dayOfWeek: 4, enabled: true, start: '19:00', end: '21:00' }, // Qui
  { dayOfWeek: 5, enabled: false, start: '19:00', end: '20:30' }, // Sex
  { dayOfWeek: 6, enabled: true, start: '09:00', end: '12:00' }, // Sáb
  { dayOfWeek: 0, enabled: true, start: '17:00', end: '18:30' }, // Dom
];

export const DEFAULT_BLOCKED_DISTRACTIONS = [
  'Instagram',
  'TikTok',
  'YouTube',
  'WhatsApp',
  'Notícias & Feeds',
];

const ONBOARDING_PRESET_ATTRIBUTES: readonly Attribute[] = [
  { id: 'attr-negocio', name: 'Negócio', color: 'lavender', icon: 'briefcase', xp: 0 },
  { id: 'attr-estudo', name: 'Estudo', color: 'amber', icon: 'book', xp: 0 },
  { id: 'attr-saude', name: 'Saúde', color: 'sage', icon: 'heart', xp: 0 },
  { id: 'attr-projetos', name: 'Projetos', color: 'rose', icon: 'rocket', xp: 0 },
];

const ONBOARDING_PRESET_IDS = new Set(ONBOARDING_PRESET_ATTRIBUTES.map((a) => a.id));

const DEFAULT_ONBOARDING_ATTRIBUTE_IDS = [
  'attr-negocio',
  'attr-estudo',
  'attr-saude',
] as const;

const ATTRIBUTE_ALIAS_TO_ID = new Map<string, string>([
  ['attr-negocio', 'attr-negocio'],
  ['negocio', 'attr-negocio'],
  ['negócio', 'attr-negocio'],
  ['carreira', 'attr-negocio'],
  ['negocio / carreira', 'attr-negocio'],
  ['negócio / carreira', 'attr-negocio'],
  ['attr-estudo', 'attr-estudo'],
  ['estudo', 'attr-estudo'],
  ['attr-saude', 'attr-saude'],
  ['saude', 'attr-saude'],
  ['saúde', 'attr-saude'],
  ['attr-projetos', 'attr-projetos'],
  ['projetos', 'attr-projetos'],
  ['projetos pessoais', 'attr-projetos'],
]);

function createDefaultRewards(): Reward[] {
  return [
    {
      id: 'rew-1',
      title: '2 partidas rankeadas sem culpa',
      subtitle: 'Lazer liberado após concluir a janela do dia',
      cost: 120,
      icon: 'flame',
    },
    {
      id: 'rew-2',
      title: 'Episódio de série ou filme à noite',
      subtitle: 'Descanso merecido com mente leve',
      cost: 90,
      icon: 'music',
    },
    {
      id: 'rew-3',
      title: 'Pedir um lanche especial no fim de semana',
      subtitle: 'Recompensa semanal de constância',
      cost: 240,
      icon: 'sparkles',
    },
  ];
}

export function buildOnboardingAttributes(
  selectedIds: string[],
  existing?: Attribute[],
): Attribute[] {
  const resolvedIds: string[] = [];
  const seen = new Set<string>();

  for (const raw of Array.isArray(selectedIds) ? selectedIds : []) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim().toLowerCase();
    const mappedId = ATTRIBUTE_ALIAS_TO_ID.get(normalized);
    if (mappedId && !seen.has(mappedId)) {
      seen.add(mappedId);
      resolvedIds.push(mappedId);
    }
  }

  const finalIds: readonly string[] =
    resolvedIds.length > 0 ? resolvedIds : DEFAULT_ONBOARDING_ATTRIBUTE_IDS;

  const existingById = new Map((existing || []).map((attr) => [attr.id, attr]));
  const result: Attribute[] = [];

  for (const id of finalIds) {
    const existingAttr = existingById.get(id);
    if (existingAttr) {
      result.push({ ...existingAttr });
      continue;
    }
    const preset = ONBOARDING_PRESET_ATTRIBUTES.find((a) => a.id === id);
    if (preset) {
      result.push({ ...preset });
    }
  }

  if (existing && existing.length > 0) {
    for (const attr of existing) {
      if (!ONBOARDING_PRESET_IDS.has(attr.id) && !result.some((r) => r.id === attr.id)) {
        result.push({ ...attr });
      }
    }
  }

  if (result.length === 0) {
    for (const id of DEFAULT_ONBOARDING_ATTRIBUTE_IDS) {
      const preset = ONBOARDING_PRESET_ATTRIBUTES.find((a) => a.id === id);
      if (preset) {
        result.push({ ...preset });
      }
    }
  }

  return result;
}

const WEEK_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const PERIOD_START_MINUTES: Record<'morning' | 'afternoon' | 'evening', number> = {
  morning: 7 * 60 + 30,
  afternoon: 14 * 60,
  evening: 19 * 60,
};

function formatMinutesHHMM(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes)) return '19:00';
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.floor(totalMinutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function buildOnboardingFreeWindows(
  days: number[],
  durationMinutes: 30 | 60 | 120,
  period: 'morning' | 'afternoon' | 'evening',
): FreeWindow[] {
  const validDays = new Set(
    (Array.isArray(days) ? days : []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
  );
  const startMin = Object.hasOwn(PERIOD_START_MINUTES, period)
    ? PERIOD_START_MINUTES[period]
    : PERIOD_START_MINUTES.evening;
  const safeDuration =
    Number.isFinite(durationMinutes) && durationMinutes > 0 ? durationMinutes : 60;
  const start = formatMinutesHHMM(startMin);
  const end = formatMinutesHHMM(startMin + safeDuration);

  return WEEK_DAY_ORDER.map((dayOfWeek) => ({
    dayOfWeek,
    enabled: validDays.has(dayOfWeek),
    start,
    end,
  }));
}

export function createSeedState(referenceDate: Date = new Date()): AppState {
  const today = formatDateISO(referenceDate);
  const tomorrow = addDaysISO(today, 1);
  const inTwoDays = addDaysISO(today, 2);

  return {
    profile: {
      name: 'Gustavo',
      theme: 'sage',
      notificationsEnabled: false,
      dailyReminderTime: '08:30',
    },
    totalXp: 0,
    coins: 0,
    lifetimeCompleted: 0,
    attributes: [
      { id: 'attr-negocio', name: 'Negócio', color: 'lavender', icon: 'briefcase', xp: 0 },
      { id: 'attr-estudo', name: 'Estudo', color: 'amber', icon: 'book', xp: 0 },
      { id: 'attr-saude', name: 'Saúde', color: 'sage', icon: 'heart', xp: 0 },
      { id: 'attr-projetos', name: 'Projetos', color: 'rose', icon: 'rocket', xp: 0 },
    ],
    missions: [
      {
        id: 'm-today-1',
        title: 'Bloco de foco: estruturar página de oferta enxuta',
        attributeId: 'attr-projetos',
        date: today,
        time: '19:00',
        durationMin: 45,
        difficulty: 'G',
        xp: 70,
        coins: 40,
        completed: false,
        priority: true,
        reminder: true,
      },
      {
        id: 'm-today-2',
        title: '30 min de prática ativa de inglês + 10 frases anotadas',
        attributeId: 'attr-estudo',
        date: today,
        time: '20:00',
        durationMin: 30,
        difficulty: 'M',
        xp: 45,
        coins: 25,
        completed: false,
        priority: false,
        reminder: true,
      },
      {
        id: 'm-tomorrow-1',
        title: 'Publicar 1 melhoria real do projeto e coletar feedback',
        attributeId: 'attr-projetos',
        date: tomorrow,
        time: '19:00',
        durationMin: 40,
        difficulty: 'M',
        xp: 45,
        coins: 25,
        completed: false,
        priority: true,
        reminder: true,
      },
      {
        id: 'm-future-1',
        title: 'Revisão semanal de números e ajuste de prioridades',
        attributeId: 'attr-negocio',
        date: inTwoDays,
        time: '10:00',
        durationMin: 20,
        difficulty: 'P',
        xp: 25,
        coins: 15,
        completed: false,
        priority: false,
        reminder: true,
      },
    ],
    habits: [
      {
        id: 'hab-1',
        title: 'Beber 2,5L de água',
        attributeId: 'attr-saude',
        icon: 'heart',
        color: 'sage',
        completedDates: [],
      },
      {
        id: 'hab-2',
        title: '30 min sem celular ao acordar',
        attributeId: 'attr-estudo',
        icon: 'brain',
        color: 'amber',
        completedDates: [],
      },
      {
        id: 'hab-3',
        title: 'Leitura técnica 15 min',
        attributeId: 'attr-estudo',
        icon: 'book',
        color: 'lavender',
        completedDates: [],
      },
    ],
    rewards: [
      {
        id: 'rew-1',
        title: '2 partidas rankeadas sem culpa',
        subtitle: 'Lazer liberado após concluir a janela do dia',
        cost: 120,
        icon: 'flame',
      },
      {
        id: 'rew-2',
        title: 'Episódio de série ou filme à noite',
        subtitle: 'Descanso merecido com mente leve',
        cost: 90,
        icon: 'music',
      },
      {
        id: 'rew-3',
        title: 'Pedir um lanche especial no fim de semana',
        subtitle: 'Recompensa semanal de constância',
        cost: 240,
        icon: 'sparkles',
      },
    ],
    redemptions: [],
    freeWindows: DEFAULT_FREE_WINDOWS,
    sundayReviews: [],
    focusSessions: [],
    blockedDistractions: DEFAULT_BLOCKED_DISTRACTIONS,
    weeklyHistory: [],
    chatMessages: [],
    chatThreads: [],
    orionMemories: [],
  };
}

export function createCleanSlateState(keepStructureFrom?: AppState): AppState {
  const base = createSeedState();
  return {
    profile: keepStructureFrom ? { ...keepStructureFrom.profile } : base.profile,
    totalXp: 0,
    coins: 0,
    lifetimeCompleted: 0,
    attributes: keepStructureFrom
      ? keepStructureFrom.attributes.map((a) => ({ ...a, xp: 0 }))
      : base.attributes.map((a) => ({ ...a, xp: 0 })),
    missions: [],
    habits: keepStructureFrom
      ? keepStructureFrom.habits.map((h) => ({ ...h, completedDates: [] }))
      : [],
    rewards: keepStructureFrom ? keepStructureFrom.rewards : base.rewards,
    redemptions: [],
    freeWindows: keepStructureFrom ? keepStructureFrom.freeWindows : DEFAULT_FREE_WINDOWS,
    sundayReviews: [],
    focusSessions: [],
    blockedDistractions: keepStructureFrom
      ? keepStructureFrom.blockedDistractions
      : DEFAULT_BLOCKED_DISTRACTIONS,
    weeklyHistory: [],
    chatMessages: [],
    chatThreads: keepStructureFrom?.chatThreads || [],
    activeChatId: keepStructureFrom?.activeChatId,
    orionMemories: keepStructureFrom?.orionMemories || [],
  };
}

export function createNewUserInitialState(_refDate: Date = new Date()): AppState {
  return {
    profile: {
      name: '',
      theme: 'system',
      notificationsEnabled: false,
      dailyReminderTime: '08:30',
      weeklyReviewReminderEnabled: true,
    },
    totalXp: 0,
    coins: 0,
    lifetimeCompleted: 0,
    attributes: buildOnboardingAttributes(['attr-negocio', 'attr-estudo', 'attr-saude']),
    missions: [],
    habits: [],
    rewards: createDefaultRewards(),
    redemptions: [],
    freeWindows: DEFAULT_FREE_WINDOWS.map((w) => ({ ...w })),
    sundayReviews: [],
    focusSessions: [],
    blockedDistractions: [...DEFAULT_BLOCKED_DISTRACTIONS],
    weeklyHistory: [],
    chatMessages: [],
    chatThreads: [],
    orionMemories: [],
    onboardingCompleted: false,
    welcomeGoalDismissed: false,
    pendingOrionPrompt: null,
  };
}
