'use client';

import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { ARMS, INLAY, R0, SEAT_GLYPH, SW, T, chipColumns, columnsLayout, radius, roomColumns, seatGlyphAt, type Denom } from '@/lib/chips';
import { useAmountTexts } from '@/lib/amounts';
import { Held } from '@/components/ui';

export const FarContext = createContext(false);
export const useFar = () => useContext(FarContext);

const rimOf = (d: Denom) => (d.value === 100 ? '#b9b9b9' : '#37352f');

const BANDS = 12, BAND = 360 / BANDS, rad = (a: number) => (a * Math.PI) / 180, f = (n: number) => +n.toFixed(2);
const arc = (cx: number, cy: number, r: number, a: number, b: number, dy = 0) =>
  [a, (a + b) / 2, b].map(t => `${f(cx + r * Math.cos(rad(t)))} ${f(cy + dy + (r / 2) * Math.sin(rad(t)))}`);
const ARM_W = 30, SWEEP = 44, INLAY_K = 0.5;
const pt = (r: number, a: number) => `${f(r * Math.cos(rad(a)))} ${f(r * Math.sin(rad(a)))}`;
function armPath(R: number, a: number) {
  const ro = R - SW / 2, ri = R * (INLAY_K - 0.08), mid = (ro + ri) / 2;
  return `M ${pt(ro, a)} A ${f(ro)} ${f(ro)} 0 0 1 ${pt(ro, a + ARM_W)} Q ${pt(mid * 1.12, a + ARM_W + SWEEP * 0.55)} ${pt(ri, a + ARM_W + SWEEP)}`
    + ` L ${pt(ri, a + SWEEP)} Q ${pt(mid * 1.04, a + SWEEP * 0.45)} ${pt(ro, a)} Z`;
}

function Chip({ cx, cy, d, turn, top }: { cx: number; cy: number; d: Denom; turn: number; top: boolean }) {
  const R = radius(d), RY = R / 2, rim = rimOf(d);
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
const TURN = 17, turnOf = (i: number, k: number) => (11 + k * 23 + i * TURN) % 360;

export function ChipColumns({ amount, was, room }: { amount: number; was?: number; room?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const { cols, capped } = room ? roomColumns(amount, room) : chipColumns(amount);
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
  const top = cols.reduce((k, c, i) => (c.denom.value === cols[k]?.denom.value && c.n > cols[k].n ? i : k), 0);
  return (
    <svg ref={ref} data-chip-columns={cols.length} data-value={amount} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="block shrink-0 overflow-visible">
      {!cols.length && <ellipse data-glyph-empty cx={1 + R0} cy={base + T} rx={R0} ry={R0 / 2} fill="none" stroke="#37352f" strokeOpacity={0.75} strokeWidth={SW} strokeDasharray="2.5 1.5" />}
      {cols.map((col, k) => ({ col, k })).reverse().map(({ col, k }) => (
        <g key={k} data-col data-denom={col.denom.value}>
          {Array.from({ length: col.n }, (_, i) => <Chip key={i} cx={cx[k]} cy={base - i * T} d={col.denom} turn={turnOf(i, k)} top={i === col.n - 1} />)}
          {capped && k === top && <path data-glyph-cap d={`M ${cx[k] - 2.4} ${base - (col.n - 1) * T + 1} l 2.4 -1.8 l 2.4 1.8`} fill="none" stroke="#ffffff" strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" />}
        </g>
      ))}
    </svg>
  );
}

function usePrevious(id: string, v: number) {
  const [r, setR] = useState<{ id: string; v: number; prev?: number }>({ id, v });
  if (r.id !== id) setR({ id, v });
  else if (r.v !== v) setR({ id, v, prev: r.v });
  return r.id === id ? r.prev : undefined;
}

const FOOT = 125, LEFT = 12, CARDS_X = 76;
export function SeatStack({ stack, name }: { stack: number; name: string }) {
  const far = useFar();
  const prev = usePrevious(name, stack);
  if (!far) return null;
  const { cols } = chipColumns(stack), { w, h } = columnsLayout(cols, Math.max(0, ...cols.map(c => c.n)));
  const left = Math.min(LEFT, CARDS_X - w);
  return (
    <div data-stack-glyph="far" aria-hidden className="absolute pointer-events-none origin-top-left"
      style={{ opacity: 'calc(1 - var(--lod-o))', left: `calc(${left}px + ${40 - left}px * var(--lod-t))`, top: `calc(${FOOT - h}px + ${28 - FOOT + h}px * var(--lod-t))`, transform: `scale(calc(1 - ${1 - 14 / h} * var(--lod-t)))` }}>
      <ChipColumns amount={stack} was={prev} />
    </div>
  );
}

export function SeatChips({ stack, name, text }: { stack: number; name: string; text: string }) {
  const texts = useAmountTexts(stack);
  const prev = usePrevious(name, stack);
  const g = roomColumns(stack, SEAT_GLYPH.room), at = seatGlyphAt(0, g);
  return (
    <span data-seat-chips aria-hidden className="absolute left-0 top-0 flex items-start pointer-events-none">
      <Held now={text} all={texts} className="invisible text-fine tabular-nums whitespace-nowrap" />
      <span data-stack-glyph="near" data-value={stack} className="block" style={{ marginLeft: at.left, width: g.w, height: g.h }}>
        <ChipColumns amount={stack} was={prev} room={SEAT_GLYPH.room} />
      </span>
    </span>
  );
}

