export interface RankTierInfo {
  id: 'bronze' | 'prata' | 'ouro' | 'platina' | 'diamante' | 'mestre';
  name: string;
  minLevel: number;
  tagline: string;
  primary: string;
  secondary: string;
  surface: string;
  border: string;
}

export const RANK_TIERS: RankTierInfo[] = [
  {
    id: 'bronze',
    name: 'Bronze',
    minLevel: 1,
    tagline: 'Primeiros blocos de constância',
    primary: '#A66334',
    secondary: '#D99B66',
    surface: 'rgba(166, 99, 52, 0.12)',
    border: 'rgba(166, 99, 52, 0.28)',
  },
  {
    id: 'prata',
    name: 'Prata',
    minLevel: 5,
    tagline: 'Ritmo firme na semana',
    primary: '#64748B',
    secondary: '#CBD5E1',
    surface: 'rgba(100, 116, 139, 0.13)',
    border: 'rgba(100, 116, 139, 0.28)',
  },
  {
    id: 'ouro',
    name: 'Ouro',
    minLevel: 10,
    tagline: 'Disciplina de alto padrão',
    primary: '#B88116',
    secondary: '#F5CB5C',
    surface: 'rgba(184, 129, 22, 0.14)',
    border: 'rgba(184, 129, 22, 0.32)',
  },
  {
    id: 'platina',
    name: 'Platina',
    minLevel: 15,
    tagline: 'Execução previsível e calma',
    primary: '#0F766E',
    secondary: '#5EEAD4',
    surface: 'rgba(15, 118, 110, 0.13)',
    border: 'rgba(15, 118, 110, 0.30)',
  },
  {
    id: 'diamante',
    name: 'Diamante',
    minLevel: 20,
    tagline: 'Domínio sólido da própria agenda',
    primary: '#2563EB',
    secondary: '#93C5FD',
    surface: 'rgba(37, 99, 235, 0.13)',
    border: 'rgba(37, 99, 235, 0.30)',
  },
  {
    id: 'mestre',
    name: 'Mestre',
    minLevel: 30,
    tagline: 'Consistência de longo prazo',
    primary: '#7C3AED',
    secondary: '#DDD6FE',
    surface: 'rgba(124, 58, 237, 0.14)',
    border: 'rgba(124, 58, 237, 0.32)',
  },
];

export interface RankSummary {
  current: RankTierInfo;
  next: RankTierInfo | null;
  levelsToNext: number;
  currentIndex: number;
}

export function getRankSummary(level: number): RankSummary {
  const safeLevel = Math.max(1, Math.floor(level));
  let currentIndex = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (safeLevel >= RANK_TIERS[i].minLevel) {
      currentIndex = i;
    }
  }
  const current = RANK_TIERS[currentIndex];
  const next = currentIndex < RANK_TIERS.length - 1 ? RANK_TIERS[currentIndex + 1] : null;
  const levelsToNext = next ? Math.max(0, next.minLevel - safeLevel) : 0;
  return { current, next, levelsToNext, currentIndex };
}

export interface RewardTierInfo {
  label: 'Clássica' | 'Especial' | 'Épica';
  accent: string;
  surface: string;
  progressPercent: number;
  canAfford: boolean;
  missingCoins: number;
}

export function getRewardTierInfo(cost: number, currentCoins: number): RewardTierInfo {
  const safeCost = Math.max(1, Math.floor(cost));
  const safeCoins = Math.max(0, Math.floor(currentCoins));
  const canAfford = safeCoins >= safeCost;
  const missingCoins = Math.max(0, safeCost - safeCoins);
  const progressPercent = Math.min(100, Math.round((safeCoins / safeCost) * 100));

  if (safeCost >= 200) {
    return {
      label: 'Épica',
      accent: 'var(--pastel-lavender-fg)',
      surface: 'var(--pastel-lavender-bg)',
      progressPercent,
      canAfford,
      missingCoins,
    };
  }
  if (safeCost >= 100) {
    return {
      label: 'Especial',
      accent: 'var(--pastel-amber-fg)',
      surface: 'var(--pastel-amber-bg)',
      progressPercent,
      canAfford,
      missingCoins,
    };
  }
  return {
    label: 'Clássica',
    accent: 'var(--pastel-sage-fg)',
    surface: 'var(--pastel-sage-bg)',
    progressPercent,
    canAfford,
    missingCoins,
  };
}
