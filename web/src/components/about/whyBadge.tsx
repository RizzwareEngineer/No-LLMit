'use client';

import { useRef, useState } from 'react';
import { useSettle } from '@/lib/settle';
import { motion, useReducedMotion } from 'motion/react';
import { CONTROL } from '@/lib/controls';
import { stepAtMost } from '@/lib/type';
import { SEAT_BADGE, badgeSpot, type Edges } from '@/lib/whyReplay';
import { TEXT } from '@/lib/tokens';

export const BLUNDER_RED = 'var(--loss)';
export const BADGE = SEAT_BADGE;
const PILL_H = CONTROL.sm.h;
const PHONE_BADGE = CONTROL.sm.h;

type BadgeProps = { size?: number; className?: string; style?: React.CSSProperties } & Record<`data-${string}`, unknown>;

export function BlunderBadge({ size = BADGE, className = '', style, ...rest }: BadgeProps) {
  return (
    <span {...rest} role="img" aria-label="Blunder" className={`inline-grid place-items-center shrink-0 rounded-full font-mono font-bold tabular-nums leading-none text-white ${className}`}
      style={{ width: size, height: size, background: BLUNDER_RED, fontSize: stepAtMost(size * 0.6), letterSpacing: '-0.04em', boxShadow: '0 0 0 2px white, 0 1px 3px rgba(15, 15, 15, 0.3)', ...style }}>
      ??
    </span>
  );
}

type At = { x: number; y: number; w: number; phone: boolean; badge: { x: number; y: number } | null };
const same = (a: At | null, b: At) => !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.phone === b.phone && a.badge?.x === b.badge?.x && a.badge?.y === b.badge?.y;
const drawn = (e: Element) => e.getBoundingClientRect().width > 0;

export function SeatMove({ box, seat, move, show }: { box: React.RefObject<HTMLDivElement | null>; seat: number; move: string; show: boolean }) {
  const [at, setAt] = useState<At | null>(null);
  const pill = useRef<HTMLDivElement>(null);
  const last = useRef<At | null>(null);
  const reduce = useReducedMotion();
  useSettle(box, () => {
    {
      const el = box.current, b = el?.getBoundingClientRect();
      const desk = el?.querySelector(`[data-seat="${seat}"][data-desk-seat]`), phone = el?.querySelector(`[data-seat="${seat}"] [data-label]`);
      const row = desk?.querySelector('[data-action]')?.getBoundingClientRect(), hole = desk?.querySelector('[data-hole]')?.getBoundingClientRect();
      const label = phone?.getBoundingClientRect();
      if (el && b && el.offsetWidth) {
        const z = b.width / el.offsetWidth;
        const unit = (r: DOMRect): Edges => ({ l: (r.left - b.left) / z, r: (r.right - b.left) / z, t: (r.top - b.top) / z, b: (r.bottom - b.top) / z });
        let next: At | null = null;
        if (desk && row && row.width > 0 && hole) {
          const x = Math.round((hole.left - b.left) / z - PILL_H / 2 - 2), w = Math.max(0, Math.round((hole.left - row.left) / z - PILL_H / 2 + 2));
          next = { x, y: Math.round((row.top + row.height / 2 - b.top) / z), w, phone: false, badge: null };
          const width = Math.max(pill.current?.offsetWidth ?? 0, w), own = unit(desk.getBoundingClientRect());
          const others = [...el.querySelectorAll('[data-desk-seat]')].filter(o => o !== desk).map(o => unit(o.getBoundingClientRect()));
          const clear = (y: number) => {
            const p = { l: x - width, r: x, t: y - PILL_H / 2, b: y + PILL_H / 2 };
            return p.l >= 0 && p.t >= 0 && p.b <= el.offsetHeight && !others.some(o => p.l < o.r && p.r > o.l && p.t < o.b && p.b > o.t);
          };
          const y = [next.y, Math.round(own.b + 4 + PILL_H / 2), Math.round(own.t - 4 - PILL_H / 2)].find(clear);
          if (y !== undefined) next.y = y;
          const table = [...el.querySelectorAll('[data-desk-table]')].find(drawn);
          if (table) {
            const p = { l: next.x - width, r: next.x, t: next.y - PILL_H / 2, b: next.y + PILL_H / 2 };
            const mine = [...desk.querySelectorAll('[data-hole], [data-seat-top]')].filter(drawn).map(e => unit(e.getBoundingClientRect()));
            const soft = [...el.querySelectorAll('[data-bet], [data-lod-pot], [data-felt-cards] [role=img], [data-pot]')].filter(drawn).map(e => unit(e.getBoundingClientRect()));
            next.badge = badgeSpot(own, unit(table.getBoundingClientRect()), BADGE, [...others, ...mine, p], soft, { x: (p.l + p.r) / 2, y: next.y });
          }
        } else if (label && label.width > 0) {
          next = { x: Math.round((label.left + label.width / 2 - b.left) / z), y: Math.round((label.top + label.height / 2 - b.top) / z), w: 0, phone: true, badge: null };
        }
        if (next) { const n = next, moved = !same(last.current, n); last.current = n; setAt(p => (same(p, n) ? p : n)); return moved; }
      }
      return false;
    }
  }, show);
  if (!show || !at) return null;
  const rise = reduce ? false : { opacity: 0, y: 4 };
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30">
      <motion.div ref={pill} data-why-move={seat} className={`absolute ${at.phone ? '-translate-x-1/2' : '-translate-x-full'}`} style={{ left: at.x, top: at.y - PILL_H / 2 }}
        initial={rise} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: 'easeOut' }}>
        <span data-why-move-text className="h-ctl-sm flex items-center justify-center rounded-full bg-white px-s2 text-small font-bold uppercase tracking-wider tabular-nums whitespace-nowrap"
          style={{ minWidth: at.w, color: TEXT, boxShadow: `0 0 0 1.5px ${BLUNDER_RED}, 0 2px 6px rgba(15, 15, 15, 0.12)` }}>{move}</span>
        {at.phone && <BlunderBadge data-why-badge={seat} size={PHONE_BADGE} className="absolute" style={{ right: -PHONE_BADGE / 2, top: -PHONE_BADGE / 2 }} />}
      </motion.div>
      {at.badge && (
        <motion.div className="absolute" style={{ left: at.badge.x, top: at.badge.y }} initial={rise} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: 'easeOut' }}>
          <BlunderBadge data-why-badge={seat} />
        </motion.div>
      )}
    </div>
  );
}
