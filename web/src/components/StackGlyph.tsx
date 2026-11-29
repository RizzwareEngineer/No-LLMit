'use client';

import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { ARMS, INLAY, chipColumns, type Column, type Denom } from '@/lib/chips';

// ?tables=1&stacks=1 (a draft, the overview only): each seat's stack drawn as the Lodge Card Club's chips without
// numbers, seen from far away (PokerTable's lod), in the room the faded name and stack leave: the fewest chips for the
// stack in dollars, one stepped column per denomination, the highest value on the left, each chip the Lodge's new-set
// design in its base and pattern colours, at its size (lib/chips' one table). The felt's bets and the pot's chips are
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

// A chip seen from above at an angle: a 39mm chip's radius R0, its top an ellipse half as tall, T thick (every chip the
// same thickness; a larger chip only wider); columns PITCH apart (closer than a chip is wide, so they read as one pile, as
// the felt's ChipStack does). In px of the table. MAX_W: the widest the columns may draw (a seat's glyph stays inside its
// box, clear of the hole cards: SeatStack); seven or eight columns with large chips squeeze the pitch to keep to it.
const R0 = 7, T = 3, PITCH = 10, SW = 0.8, MAX_W = 74;
const radius = (d: Denom) => (R0 * d.diameter) / 39;
// Its outline: black's is light so it keeps an edge on anything dark behind it; the rest are outlined dark so yellow
// and pink keep theirs on the white seat.
const rimOf = (d: Denom) => (d.value === 100 ? '#b9b9b9' : '#37352f');
// Each column's centre, the drawing's width and height, and the bottom chip's top face (y), for these columns.
export function columnsLayout(cols: Column[], tall: number) {
  const rs = cols.length ? cols.map(c => radius(c.denom)) : [R0];
  const ry = Math.max(...rs) / 2, last = rs.length - 1;
  const pitch = last > 0 ? Math.min(PITCH, (MAX_W - 2 - rs[0] - rs[last]) / last) : PITCH;
  const cx = rs.map((_, k) => 1 + rs[0] + k * pitch);
  const w = Math.max(...cx.map((x, k) => x + rs[k])) + 1, h = Math.max(1, tall) * T + 2 * ry + 2;
  return { cx, rs, w, h, base: h - T - ry - 1 };
}

// The edge: BANDS segments round it, alternately the pattern colour and the base, each BAND degrees; the chip turned by
// `turn` (so a pile's bands do not line up). rad, f: degrees to radians, px rounded for the path.
const BANDS = 12, BAND = 360 / BANDS, rad = (a: number) => (a * Math.PI) / 180, f = (n: number) => +n.toFixed(2);
// A run of points along the ellipse (radius r, its height half that) from angle a to b, in degrees (0 the right, 90 the
// front).
const arc = (cx: number, cy: number, r: number, a: number, b: number, dy = 0) =>
  [a, (a + b) / 2, b].map(t => `${f(cx + r * Math.cos(rad(t)))} ${f(cy + dy + (r / 2) * Math.sin(rad(t)))}`);
// One arm of the face's camera-aperture swirl, on a round face of radius R (the face's group squashes it to the
// ellipse): a curved wedge ARM_W degrees wide at the rim that sweeps SWEEP degrees on to where it meets the inlay.
const ARM_W = 30, SWEEP = 44, INLAY_K = 0.5;
const pt = (r: number, a: number) => `${f(r * Math.cos(rad(a)))} ${f(r * Math.sin(rad(a)))}`;
function armPath(R: number, a: number) {
  const ro = R - SW / 2, ri = R * (INLAY_K - 0.08), mid = (ro + ri) / 2;
  return `M ${pt(ro, a)} A ${f(ro)} ${f(ro)} 0 0 1 ${pt(ro, a + ARM_W)} Q ${pt(mid * 1.12, a + ARM_W + SWEEP * 0.55)} ${pt(ri, a + ARM_W + SWEEP)}`
    + ` L ${pt(ri, a + SWEEP)} Q ${pt(mid * 1.04, a + SWEEP * 0.45)} ${pt(ro, a)} Z`;
}

// One chip: its edge band in the base colour with the pattern colour's segments that face the viewer on it; the top chip
// of a column also shows its face: ARMS pattern-colour arms on the base and the black inlay disc (no value: no numbers).
// The spades between the arms are under a pixel here and not drawn.
function Chip({ cx, cy, d, turn, top }: { cx: number; cy: number; d: Denom; turn: number; top: boolean }) {
  const R = radius(d), RY = R / 2, rim = rimOf(d);
  // On the band: each pattern segment's part on the front half (0 to 180 degrees), a strip T tall under the face's edge.
  const side = Array.from({ length: BANDS / 2 }, (_, k) => turn + 2 * k * BAND).flatMap(a => [a, a - 360, a + 360])
    .map(a => [Math.max(a, 0), Math.min(a + BAND, 180)]).filter(([a, b]) => b - a > 1);
  return (
    <g data-chip data-turn={turn % 360}>
      <path data-band d={`M ${cx - R} ${cy} v ${T} a ${R} ${RY} 0 0 0 ${2 * R} 0 v ${-T}`} fill={d.base} stroke={rim} strokeWidth={SW} />
      {side.map(([a, b], i) => {
        const up = arc(cx, cy, R, a, b), down = arc(cx, cy, R, b, a, T);
        return <path key={i} data-side-band d={`M ${up.join(' L ')} L ${down.join(' L ')} Z`} fill={d.pattern} />;
      })}
      <ellipse data-face cx={cx} cy={cy} rx={R} ry={RY} fill={d.base} stroke={rim} strokeWidth={SW} />
      {top && (
        <g transform={`translate(${f(cx)} ${f(cy)}) scale(1 0.5)`}>
          {Array.from({ length: ARMS }, (_, k) => <path key={k} data-face-arm d={armPath(R, turn + (k * 360) / ARMS)} fill={d.pattern} />)}
          <circle data-inlay r={f(R * INLAY_K)} fill={INLAY} />
        </g>
      )}
    </g>
  );
}
// Each chip of a column turned a little (TURN degrees) from the one under it, as a stacked pile is; each column starts
// elsewhere.
const TURN = 17, turnOf = (i: number, k: number) => (11 + k * 23 + i * TURN) % 360;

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
  const { cx, w, h, base } = columnsLayout(cols, Math.max(0, ...cols.map(c => c.n)));
  return (
    <svg ref={ref} data-chip-columns={cols.length} data-value={amount} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="block shrink-0 overflow-visible">
      {!cols.length && <ellipse data-glyph-empty cx={1 + R0} cy={base + T} rx={R0} ry={R0 / 2} fill="none" stroke="#37352f" strokeOpacity={0.75} strokeWidth={SW} strokeDasharray="2.5 1.5" />}
      {/* Drawn right to left, so the highest value's column is in front of the pile. */}
      {cols.map((col, k) => ({ col, k })).reverse().map(({ col, k }) => (
        <g key={col.denom.value} data-col data-denom={col.denom.value}>
          {Array.from({ length: col.n }, (_, i) => <Chip key={i} cx={cx[k]} cy={base - i * T} d={col.denom} turn={turnOf(i, k)} top={i === col.n - 1} />)}
          {/* Over what CAP-high columns hold: an up chevron on the top chip of the highest column, white on its black inlay. */}
          {capped && k === 0 && <path data-glyph-cap d={`M ${cx[k] - 2.4} ${base - (col.n - 1) * T + 1} l 2.4 -1.8 l 2.4 1.8`} fill="none" stroke="#ffffff" strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" />}
        </g>
      ))}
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
  const { cols } = chipColumns(stack), { w, h } = columnsLayout(cols, Math.max(0, ...cols.map(c => c.n)));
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
