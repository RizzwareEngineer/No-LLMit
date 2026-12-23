'use client';

import { useReducedMotion } from 'motion/react';
import type { TableMarks } from '@/components/about/highlight';
import type { Mark } from '@/components/about/promptMarks';
import { useMeasured, type Box } from '@/lib/settle';
import { BLUE, EASE } from '@/lib/tokens';

const VEIL = 0.6;
const SEAT_RING: React.CSSProperties = { boxShadow: `0 0 0 1.5px ${BLUE}, 0 0 0 3px rgba(35, 131, 226, 0.15)` };
const LOOKS: Record<Mark['look'], (b: Box) => React.CSSProperties> = {
  spot: b => ({ left: b.x - 3, top: b.y - 3, width: b.w + 6, height: b.h + 6, boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 24px 8px rgba(35, 131, 226, 0.45)`, background: 'rgba(35, 131, 226, 0.1)' }),
  part: b => ({ left: b.x - 3, top: b.y - 1, width: b.w + 6, height: b.h + 2, boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.25)`, background: 'rgba(35, 131, 226, 0.1)' }),
};
const seatSel = (i: number) => `[data-seat="${i}"] [data-lod-logo], [data-seat="${i}"] [data-seat-top] [data-lod-text] > :first-child`;
const union = (rs: DOMRect[]): DOMRect | null => {
  if (!rs.length) return null;
  const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), r = Math.max(...rs.map(x => x.right)), b = Math.max(...rs.map(x => x.bottom));
  return new DOMRect(l, t, r - l, b - t);
};

export function Marks({ box, marks, dim, seats }: { box: React.RefObject<HTMLDivElement | null> } & Omit<TableMarks, 'step'>) {
  const reduce = useReducedMotion();
  const at = useMeasured(box, (el, place) => {
    const drawn = (sel: string) => [...el.querySelectorAll(sel)].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    return {
      w: el.offsetWidth, h: el.offsetHeight,
      parts: marks.flatMap(({ sel, part, look }) => drawn(sel).map(r => ({ part, look, ...place(r) }))),
      seats: seats.flatMap(seat => { const r = union(drawn(seatSel(seat))); return r ? [{ seat, ...place(r) }] : []; }),
    };
  }, marks.length > 0 || seats.length > 0);
  if (!at) return null;
  const parts = marks.length ? at.parts : [], rings = seats.length ? at.seats : [];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30">
      {(dim || rings.length > 0) && (
        <svg width={at.w} height={at.h} className="absolute inset-0">
          <mask id="about-veil">
            <rect width={at.w} height={at.h} fill="white" />
            {parts.map((m, i) => <rect key={`m${i}`} x={m.x - 4} y={m.y - 4} width={m.w + 8} height={m.h + 8} rx={6} fill="black" />)}
            {rings.map(s => <rect key={`s${s.seat}`} x={s.x - 4} y={s.y - 3} width={s.w + 8} height={s.h + 6} rx={6} fill="black" />)}
          </mask>
          <rect width={at.w} height={at.h} fill="var(--page)" fillOpacity={VEIL} mask="url(#about-veil)" />
        </svg>
      )}
      {rings.map(s => (
        <div key={`s${s.seat}`} data-spot-seat={s.seat} className="absolute rounded-md" style={{ left: s.x - 3, top: s.y - 2, width: s.w + 6, height: s.h + 4, ...SEAT_RING }} />
      ))}
      {parts.map((m, i) => (
        <div key={i} data-mark-part={m.part} className={`absolute rounded-md ${reduce ? '' : 'transition-[left,top,width,height,opacity] duration-300'}`}
          style={{ ...LOOKS[m.look](m), transitionTimingFunction: EASE }} />
      ))}
    </div>
  );
}
