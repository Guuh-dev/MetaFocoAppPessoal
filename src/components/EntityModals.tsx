import React, { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Attribute, ColorToken, Habit, IconKey, Reward } from '../types/meta';
import { COLOR_STYLES, ICON_OPTIONS, renderMetaIcon } from './IconBadge';
import { BottomSheetModal } from './MotionPrimitives';

/* ── Attribute Modal ── */
interface AttributeModalProps {
  open: boolean;
  initial: Attribute | null;
  canDelete: boolean;
  onClose: () => void;
  onSave: (data: { name: string; color: ColorToken; icon: IconKey }, existingId?: string) => void;
  onDelete?: (id: string) => void;
}

export const AttributeModal: React.FC<AttributeModalProps> = ({
  open,
  initial,
  canDelete,
  onClose,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState<ColorToken>('sage');
  const [icon, setIcon] = useState<IconKey>('target');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setName(initial?.name || '');
    setColor(initial?.color || 'sage');
    setIcon(initial?.icon || 'target');
  }, [open, initial]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Informe o nome do atributo.');
      return;
    }
    onSave({ name: name.trim(), color, icon }, initial?.id);
    onClose();
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel={initial ? 'Editar atributo' : 'Novo atributo'}
      onBackdropClick={onClose}
      sheetClassName="w-full md:max-w-[430px] rounded-t-[28px] sm:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
    >
        <div className="flex items-center justify-between">
          <h2 className="font-serif-editorial text-[22px] font-semibold">
            {initial ? 'Editar atributo' : 'Novo atributo'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Nome do atributo
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError('');
              }}
              placeholder="Ex.: Finanças, Inglês, Criatividade"
              className="w-full min-h-[46px] rounded-[16px] px-4 text-[14.5px] border outline-none"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: error
                  ? 'var(--pastel-rose-fg)'
                  : 'var(--glass-rim-side, var(--border-subtle))',
                color: 'var(--text-primary)',
              }}
            />
            {error && (
              <p className="text-[12px]" style={{ color: 'var(--pastel-rose-fg)' }}>
                {error}
              </p>
            )}
          </label>

          <div className="space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Cor pastel
            </span>
            <div className="flex gap-2">
              {(Object.keys(COLOR_STYLES) as ColorToken[]).map((tok) => {
                const st = COLOR_STYLES[tok];
                const active = color === tok;
                return (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => setColor(tok)}
                    aria-label={st.label}
                    aria-pressed={active}
                    className="flex-1 min-h-[40px] rounded-[14px] flex items-center justify-center border-2 transition-transform"
                    style={{
                      backgroundColor: st.bg,
                      borderColor: active ? st.fg : 'transparent',
                      color: st.fg,
                    }}
                  >
                    <span className="text-[11.5px] font-semibold">{st.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Ícone
            </span>
            <div className="grid grid-cols-6 gap-2">
              {ICON_OPTIONS.map((opt) => {
                const active = icon === opt.key;
                const st = COLOR_STYLES[color];
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setIcon(opt.key)}
                    aria-label={opt.label}
                    aria-pressed={active}
                    className="h-11 rounded-[14px] flex items-center justify-center border"
                    style={{
                      backgroundColor: active ? st.bg : 'var(--glass-surface, var(--bg-card))',
                      borderColor: active
                        ? st.fg
                        : 'var(--glass-rim-side, var(--border-subtle))',
                      color: active ? st.fg : 'var(--text-secondary)',
                    }}
                  >
                    {renderMetaIcon(opt.key, 18)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex gap-2 pt-1">
            {initial && canDelete && onDelete && (
              <button
                type="button"
                onClick={() => {
                  onDelete(initial.id);
                  onClose();
                }}
                className="min-h-[46px] px-4 rounded-full text-[13.5px] font-semibold flex items-center gap-1.5"
                style={{ backgroundColor: 'var(--pastel-rose-bg)', color: 'var(--pastel-rose-fg)' }}
              >
                <Trash2 size={15} />
                Excluir
              </button>
            )}
            <button
              type="submit"
              className="flex-1 min-h-[46px] rounded-full text-[14.5px] font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              {initial ? 'Salvar atributo' : 'Criar atributo'}
            </button>
          </div>
        </form>
    </BottomSheetModal>
  );
};

/* ── Reward Modal ── */
interface RewardModalProps {
  open: boolean;
  onClose: () => void;
  onSave: (reward: Omit<Reward, 'id'>) => void;
}

export const RewardModal: React.FC<RewardModalProps> = ({ open, onClose, onSave }) => {
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('Lazer liberado sem culpa');
  const [cost, setCost] = useState('120');
  const [icon, setIcon] = useState<IconKey>('sparkles');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setSubtitle('Lazer liberado sem culpa');
    setCost('120');
    setIcon('sparkles');
    setError('');
  }, [open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Dê um nome para sua recompensa.');
      return;
    }
    const parsedCost = Number(cost);
    onSave({
      title: title.trim(),
      subtitle: subtitle.trim() || 'Lazer liberado',
      cost: Math.max(
        10,
        Number.isFinite(parsedCost) && parsedCost > 0 ? Math.round(parsedCost) : 100,
      ),
      icon,
    });
    onClose();
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Nova recompensa"
      onBackdropClick={onClose}
      sheetClassName="w-full md:max-w-[430px] rounded-t-[28px] sm:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
    >
        <div className="flex items-center justify-between">
          <h2 className="font-serif-editorial text-[22px] font-semibold">Nova recompensa</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Recompensa
            </span>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError('');
              }}
              placeholder="Ex.: Jogar 1h de videogame, pedir pizza"
              className="w-full min-h-[46px] rounded-[16px] px-4 text-[14.5px] border outline-none"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: error
                  ? 'var(--pastel-rose-fg)'
                  : 'var(--glass-rim-side, var(--border-subtle))',
                color: 'var(--text-primary)',
              }}
            />
            {error && (
              <p className="text-[12px]" style={{ color: 'var(--pastel-rose-fg)' }}>
                {error}
              </p>
            )}
          </label>

          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Descrição curta
            </span>
            <input
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              className="w-full min-h-[44px] rounded-[16px] px-4 text-[14px] border outline-none"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Preço em moedas
            </span>
            <input
              type="number"
              min={10}
              step={10}
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              className="w-full min-h-[46px] rounded-[16px] px-4 text-[15px] tabular-nums border outline-none"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <button
            type="submit"
            className="w-full min-h-[48px] rounded-full text-[15px] font-semibold"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            Adicionar à loja
          </button>
        </form>
    </BottomSheetModal>
  );
};

/* ── Habit Modal ── */
interface HabitModalProps {
  open: boolean;
  habits: Habit[];
  attributes: Attribute[];
  onClose: () => void;
  onAddHabit: (habit: Omit<Habit, 'id' | 'completedDates'>) => void;
  onDeleteHabit: (id: string) => void;
}

export const HabitModal: React.FC<HabitModalProps> = ({
  open,
  habits,
  attributes,
  onClose,
  onAddHabit,
  onDeleteHabit,
}) => {
  const [title, setTitle] = useState('');
  const [attributeId, setAttributeId] = useState(attributes[0]?.id || '');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setAttributeId(attributes[0]?.id || '');
    setError('');
  }, [open, attributes]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Digite o nome do hábito diário.');
      return;
    }
    const attr = attributes.find((a) => a.id === attributeId) || attributes[0];
    onAddHabit({
      title: title.trim(),
      attributeId: attr?.id || 'attr-saude',
      icon: attr?.icon || 'heart',
      color: attr?.color || 'sage',
    });
    setTitle('');
  };

  return (
    <BottomSheetModal
      open={open}
      ariaLabel="Gerenciar hábitos diários"
      onBackdropClick={onClose}
      sheetClassName="w-full md:max-w-[430px] max-h-[88dvh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
    >
        <div className="flex items-center justify-between">
          <h2 className="font-serif-editorial text-[22px] font-semibold">Hábitos diários</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-10 h-10 rounded-full flex items-center justify-center"
            style={{ backgroundColor: 'var(--bg-card-soft)', color: 'var(--text-secondary)' }}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="block space-y-1">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Novo hábito (+10 XP · +5 moedas por dia)
            </span>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError('');
              }}
              placeholder="Ex.: Dormir antes das 23h, Meditar 10 min"
              className="w-full min-h-[44px] rounded-[14px] px-3.5 text-[14px] border outline-none"
              style={{
                backgroundColor: 'var(--glass-surface, var(--bg-card))',
                borderColor: error
                  ? 'var(--pastel-rose-fg)'
                  : 'var(--glass-rim-side, var(--border-subtle))',
                color: 'var(--text-primary)',
              }}
            />
            {error && (
              <p className="text-[12px]" style={{ color: 'var(--pastel-rose-fg)' }}>
                {error}
              </p>
            )}
          </label>

          <div className="flex flex-wrap gap-2">
            {attributes.map((attr) => {
              const selected = attr.id === attributeId;
              return (
                <button
                  key={attr.id}
                  type="button"
                  onClick={() => setAttributeId(attr.id)}
                  className="min-h-[34px] px-3 rounded-full text-[12px] font-semibold border"
                  style={{
                    backgroundColor: selected
                      ? 'var(--bg-hero)'
                      : 'var(--glass-surface, var(--bg-card))',
                    borderColor: selected
                      ? 'var(--accent)'
                      : 'var(--glass-rim-side, var(--border-subtle))',
                    color: selected ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {attr.name}
                </button>
              );
            })}
          </div>

          <button
            type="submit"
            className="w-full min-h-[44px] rounded-full text-[14px] font-semibold"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            Adicionar hábito
          </button>
        </form>

        {habits.length > 0 && (
          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Seus hábitos atuais
            </p>
            {habits.map((h) => (
              <div
                key={h.id}
                className="rounded-[14px] px-3.5 py-2.5 border flex items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--glass-surface, var(--bg-card))',
                  borderColor: 'var(--glass-rim-side, var(--border-subtle))',
                }}
              >
                <span className="text-[13.5px] font-medium truncate">{h.title}</span>
                <button
                  type="button"
                  onClick={() => onDeleteHabit(h.id)}
                  aria-label={`Remover hábito ${h.title}`}
                  className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                  style={{ color: 'var(--pastel-rose-fg)' }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
    </BottomSheetModal>
  );
};
