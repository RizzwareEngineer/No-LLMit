'use client';

import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { chipColumns, type Column } from '@/lib/chips';

// ?tables=1&stacks=1 (a draft, the overview only): each seat's stack drawn as real chips without numbers, seen from far
// away (PokerTable's lod), in the room the faded name and stack leave: the fewest chips for the stack in dollars, one
// stepped column per denomination, the highest value on the left (lib/chips). The felt's bets and the pot's chips are
// drawn the same way. Without the switch, or on the page's own (near) table, nothing here is drawn.

export type StackDraft = { bb: number } | null;
// PokerTable provides it when it is drawn far (or zooming) and the switch is on.
export const StackDraftContext = createContext<StackDraft>(null);
export const useStackDraft = () => useContext(StackDraftContext);
// The table's big blind in chips (the overview's SmallTable, the page's stage).
export const TableDepth = createContext<{ bb: number } | null>(null);
// ?stacks=1 with ?tables=1 (lib/tableSwitches), drawn far: the draft PokerTable provides.
export const useStackDraftFor = (on: boolean, far: boolean): StackDraft => {
  const t = useContext(TableDepth);
  return on && far && t && t.bb > 0 ? { bb: t.bb } : null;
};

// A chip seen from above at an angle: radius R, its top an ellipse half as tall, T thick; columns PITCH apart (closer
// than a chip is wide, so they read as one pile, as the felt's ChipStack does). In px of the table.
const R = 7, RY = R / 2, T = 3, PITCH = 10, SW = 0.8;
export const columnsSize = (cols: number, tall: number) => ({ w: (Math.max(1, cols) - 1) * PITCH + R * 2 + 2, h: Math.max(1, tall) * T + R + 2 });

// One chip: its edge band (the side colour, with the light edge spots casino chips have), its top face outlined in the
// denomination's rim colour and an inner ring.
function Chip({ cx, cy, c }: { cx: number; cy: number; c: Column['denom'] }) {
  return (
    <g data-chip>
      <path d={`M ${cx - R} ${cy} v ${T} a ${R} ${RY} 0 0 0 ${2 * R} 0 v ${-T}`} fill={c.side} stroke={c.rim} strokeWidth={SW} />
      <path d={`M ${cx - R + 2} ${cy + RY * 0.55} v ${T} M ${cx} ${cy + RY} v ${T} M ${cx + R - 2} ${cy + RY * 0.55} v ${T}`} stroke="#ffffff" strokeOpacity={0.85} strokeWidth={1.4} />
      <ellipse data-face cx={cx} cy={cy} rx={R} ry={RY} fill={c.face} stroke={c.rim} strokeWidth={SW} />
      <ellipse cx={cx} cy={cy} rx={R - 2.6} ry={RY - 1.3} fill="none" stroke="#ffffff" strokeOpacity={0.7} strokeWidth={SW} strokeDasharray="2 1.6" />
    </g>
  );
}

// The columns for `amount` dollars, bottom-aligned. 0: one chip's dashed outline (a busted seat shows an empty place, not
// nothing). `was`: the amount before a real change of the same seat; the chips it did not have drop in.
export function ChipColumns({ amount, was }: { amount: number; was?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const { cols, capped } = chipColumns(amount);
  useLayoutEffect(() => {
    if (was === undefined || !ref.current) return;
    const before = new Map(chipColumns(was).cols.map(c => [c.denom.value, c.n]));
    ref.current.querySelectorAll<SVGGElement>('[data-col]').forEach(col => {
      const from = before.get(+col.dataset.denom!) ?? 0;
      col.querySelectorAll<SVGGElement>('[data-chip]').forEach((g, i) => {
        if (i >= from) g.animate([{ opacity: 0, transform: 'translateY(-3px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
      });
    });
  }, [was, amount]);
  const { w, h } = columnsSize(cols.length, Math.max(0, ...cols.map(c => c.n)));
  const base = h - T - RY - 1; // the bottom chip's top face
  return (
    <svg ref={ref} data-chip-columns={cols.length} data-value={amount} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="block shrink-0 overflow-visible">
      {!cols.length && <ellipse data-glyph-empty cx={1 + R} cy={base + T} rx={R} ry={RY} fill="none" stroke="#37352f" strokeOpacity={0.75} strokeWidth={SW} strokeDasharray="2.5 1.5" />}
      {/* Drawn right to left, so the highest value's column is in front of the pile. */}
      {cols.map((col, k) => ({ col, k })).reverse().map(({ col, k }) => {
        const cx = 1 + R + k * PITCH;
        return (
          <g key={col.denom.value} data-col data-denom={col.denom.value}>
            {Array.from({ length: col.n }, (_, i) => <Chip key={i} cx={cx} cy={base - i * T} c={col.denom} />)}
            {/* Over what CAP-high columns hold: an up chevron on the top chip of the highest column. */}
            {capped && k === 0 && <path data-glyph-cap d={`M ${cx - 3} ${base - (col.n - 1) * T + 1.2} l 3 -2.2 l 3 2.2`} fill="none" stroke="#ffffff" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" />}
          </g>
        );
      })}
    </svg>
  );
}

// A change of the same seat's stack (the same player at the same table): its value before, else undefined. A first draw
// (a view change, a table drawn anew) has none, so it never animates.
function usePrevious(id: string, v: number) {
  const [r, setR] = useState<{ id: string; v: number; prev?: number }>({ id, v });
  if (r.id !== id) setR({ id, v });
  else if (r.v !== v) setR({ id, v, prev: r.v });
  return r.id === id ? r.prev : undefined;
}

// The seat's glyph, inside its 200x128 box (Player's inner box; px of the table). Seen far, the logo has grown to fill
// the seat's top-left and the hole cards its right (from x 78): the glyph stands in the free room under the logo, its
// foot at FOOT, its left at the logo's edge (or further left, so its right stays CARDS_X clear of the cards); as the
// zoom grows the table it travels up to the stack number's place, shrinking to the number's height, and fades into it
// (--lod-t, --lod-o): the glyph becomes the number. At the cap it is CAP chips tall, under the logo seen farther.
const FOOT = 125, LEFT = 12, CARDS_X = 76;
export function SeatStack({ stack, name }: { stack: number; name: string }) {
  const d = useStackDraft();
  const prev = usePrevious(`${name}|${d?.bb}`, stack);
  if (!d) return null;
  const { cols } = chipColumns(stack), { w, h } = columnsSize(cols.length, Math.max(0, ...cols.map(c => c.n)));
  const left = Math.min(LEFT, CARDS_X - w);
  return (
    <div data-stack-glyph="1" data-bbs={Math.round(stack / d.bb)} aria-hidden className="absolute pointer-events-none origin-top-left"
      // Far: at `left`, its foot at FOOT. Near: on the stack number (left 40, top 28), at its height.
      style={{ opacity: 'calc(1 - var(--lod-o))', left: `calc(${left}px + ${40 - left}px * var(--lod-t))`, top: `calc(${FOOT - h}px + ${28 - FOOT + h}px * var(--lod-t))`, transform: `scale(calc(1 - ${1 - 14 / h} * var(--lod-t)))` }}>
      <ChipColumns amount={stack} was={prev} />
    </div>
  );
}
// A bet's or the pot's chips seen far, by the same rule, over the felt's own pile (which the zoom fades back in).
export function FarChips({ amount }: { amount: number }) {
  const d = useStackDraft();
  if (!d) return null;
  return (
    <span data-far-chips={amount} aria-hidden className="absolute left-1/2 bottom-0 -translate-x-1/2 pointer-events-none" style={{ opacity: 'calc(1 - var(--lod-o))' }}>
      <ChipColumns amount={amount} />
    </span>
  );
}
