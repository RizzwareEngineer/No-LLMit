import LLMLogo from '@/components/LLMLogo';
import { modelColor } from '@/lib/families';
import { netColor } from '@/lib/stats';
import { MUTED } from '@/lib/tokens';
import type { Frame, PlacedEnd } from './frame';

const HALO = '0 0 1px white, 0 0 2px white, 0 0 2px white, 0 0 3px white, 0 0 4px white';
export const logoSize = (unit: number) => Math.round(15 * unit);

export type Focus = { selected: string; select: (name: string) => void; pointed?: string; point: (name?: string) => void };

const nameFits = ({ label, unit, text }: Frame, place: number, value: string) =>
  label.room - 27 * unit - (String(place).length + value.length) * 0.62 * text - 16 >= 2.6 * text;

export function EndLabels({ ends, frame, focus, light, mini, onEnter }: {
  ends: PlacedEnd[]; frame: Frame; focus: Focus; light: (name: string) => number; mini: boolean; onEnter: () => void;
}) {
  const { label, unit, text } = frame;
  return ends.map(({ name, value, text: valueText, labelX, labelY, opacity }, i) => {
    const selected = focus.selected === name;
    return (
      <button
        key={name}
        data-pill
        onClick={() => focus.select(selected ? '' : name)}
        onPointerMove={e => e.stopPropagation()}
        onPointerEnter={() => { onEnter(); focus.point(name); }}
        onPointerLeave={() => focus.point()}
        onFocus={() => focus.point(name)}
        onBlur={() => focus.point()}
        aria-pressed={selected}
        tabIndex={mini ? -1 : undefined}
        aria-hidden={mini || undefined}
        className={`absolute flex items-center leading-none text-left tabular-nums ${mini ? 'pointer-events-none' : ''}`}
        style={{ left: labelX, top: labelY - label.height / 2, height: label.height, maxWidth: label.most, fontSize: text, textShadow: HALO, color: modelColor(name), opacity: light(name) * opacity }}
      >
        <span className="flex min-w-0 items-center gap-s1">
          <span className="font-semibold" style={{ color: MUTED }}>{i + 1}</span>
          <LLMLogo model={name} size={logoSize(unit)} />
          <span className={`min-w-0 truncate font-semibold ${selected ? 'underline underline-offset-2' : ''} ${nameFits(frame, i + 1, valueText) ? '' : 'sr-only'}`}>{name}</span>
          <span className="ml-s1 shrink-0 font-semibold" style={{ color: netColor(value) }}>{valueText}</span>
        </span>
      </button>
    );
  });
}
