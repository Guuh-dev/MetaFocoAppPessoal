import type { AppState, FreeWindow } from '../types/meta';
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
