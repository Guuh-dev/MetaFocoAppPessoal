import React from 'react';
import {
  BookOpen,
  Brain,
  Briefcase,
  Code2,
  Dumbbell,
  Flame,
  Heart,
  Music,
  Rocket,
  Sparkles,
  Target,
  Wallet,
} from 'lucide-react';
import type { ColorToken, IconKey } from '../types/meta';

export const COLOR_STYLES: Record<ColorToken, { bg: string; fg: string; label: string }> = {
  lavender: {
    bg: 'var(--pastel-lavender-bg)',
    fg: 'var(--pastel-lavender-fg)',
    label: 'Lavanda',
  },
  amber: {
    bg: 'var(--pastel-amber-bg)',
    fg: 'var(--pastel-amber-fg)',
    label: 'Âmbar',
  },
  sage: {
    bg: 'var(--pastel-sage-bg)',
    fg: 'var(--pastel-sage-fg)',
    label: 'Sálvia',
  },
  rose: {
    bg: 'var(--pastel-rose-bg)',
    fg: 'var(--pastel-rose-fg)',
    label: 'Rosa',
  },
  slate: {
    bg: 'var(--pastel-slate-bg)',
    fg: 'var(--pastel-slate-fg)',
    label: 'Azul',
  },
};

export const ICON_OPTIONS: { key: IconKey; label: string }[] = [
  { key: 'briefcase', label: 'Negócio' },
  { key: 'book', label: 'Estudo' },
  { key: 'heart', label: 'Saúde' },
  { key: 'rocket', label: 'Projetos' },
  { key: 'dumbbell', label: 'Treino' },
  { key: 'code', label: 'Código' },
  { key: 'brain', label: 'Foco' },
  { key: 'target', label: 'Meta' },
  { key: 'flame', label: 'Energia' },
  { key: 'sparkles', label: 'Criativo' },
  { key: 'wallet', label: 'Finanças' },
  { key: 'music', label: 'Lazer' },
];

export function renderMetaIcon(icon: IconKey, size = 20): React.ReactNode {
  const props = { size, strokeWidth: 1.8 };
  switch (icon) {
    case 'briefcase':
      return <Briefcase {...props} />;
    case 'book':
      return <BookOpen {...props} />;
    case 'heart':
      return <Heart {...props} />;
    case 'rocket':
      return <Rocket {...props} />;
    case 'dumbbell':
      return <Dumbbell {...props} />;
    case 'code':
      return <Code2 {...props} />;
    case 'brain':
      return <Brain {...props} />;
    case 'target':
      return <Target {...props} />;
    case 'flame':
      return <Flame {...props} />;
    case 'sparkles':
      return <Sparkles {...props} />;
    case 'wallet':
      return <Wallet {...props} />;
    case 'music':
      return <Music {...props} />;
    default:
      return <Target {...props} />;
  }
}

interface IconBadgeProps {
  icon: IconKey;
  color: ColorToken;
  size?: 'sm' | 'md' | 'lg';
}

export const IconBadge: React.FC<IconBadgeProps> = ({ icon, color, size = 'md' }) => {
  const token = COLOR_STYLES[color] || COLOR_STYLES.sage;
  const dims =
    size === 'sm'
      ? 'w-9 h-9 rounded-[12px]'
      : size === 'lg'
        ? 'w-12 h-12 rounded-[16px]'
        : 'w-11 h-11 rounded-[14px]';
  const iconPx = size === 'sm' ? 17 : size === 'lg' ? 22 : 20;

  return (
    <div
      className={`${dims} shrink-0 flex items-center justify-center`}
      style={{ backgroundColor: token.bg, color: token.fg }}
      aria-hidden="true"
    >
      {renderMetaIcon(icon, iconPx)}
    </div>
  );
};
