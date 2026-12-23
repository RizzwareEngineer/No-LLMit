'use client';

import { useRef } from 'react';
import { useMeasured, type Box } from '@/lib/settle';
import { motion, useReducedMotion } from 'motion/react';
import { CONTROL } from '@/lib/controls';
import { stepAtMost } from '@/lib/type';
import { PILL_H, SEAT_BADGE, deskMoveSpot, edgesOf, phoneMoveSpot, type MoveSpot } from '@/components/about/seatMove';
import { LOSS, TEXT } from '@/lib/tokens';

export const BLUNDER_RED = LOSS;
const PHONE_BADGE = CONTROL.sm.h;

type BadgeProps = { size?: number; className?: string; style?: React.CSSProperties } & Record<`data-${string}`, unknown>;

export function BlunderBadge({ size = SEAT_BADGE, className = '', style, ...rest }: BadgeProps) {
  return (
    <span {...rest} role="img" aria-label="Blunder" className={`inline-grid place-items-center shrink-0 rounded-full font-mono font-bold tabular-nums leading-none text-white ${className}`}
      style={{ width: size, height: size, background: BLUNDER_RED, fontSize: stepAtMost(size * 0.6), letterSpacing: '-0.04em', boxShadow: '0 0 0 2px white, 0 1px 3px rgba(15, 15, 15, 0.3)', ...style }}>
      ??
    </span>
  );
}

const drawn = (e: Element | null | undefined) => !!e && e.getBoundingClientRect().width > 0;

function moveSpot(el: HTMLElement, seat: number, pillW: number, place: (r: DOMRect) => Box): MoveSpot | null {
  const box = (e: Element) => place(e.getBoundingClientRect()), edges = (root: Element, sel: string) => [...root.querySelectorAll(sel)].filter(drawn).map(e => edgesOf(box(e)));
  const desk = el.querySelector(`[data-seat="${seat}"][data-desk-seat]`), action = desk?.querySelector('[data-action]'), hole = desk?.querySelector('[data-hole]');
  if (desk && action && hole && drawn(action)) return deskMoveSpot({
    seat: edgesOf(box(desk)), action: box(action), hole: box(hole), table: edges(el, '[data-desk-table]')[0] ?? null,
    others: [...el.querySelectorAll('[data-desk-seat]')].filter(o => o !== desk).map(o => edgesOf(box(o))),
    cards: edges(desk, '[data-hole], [data-seat-top]'), soft: edges(el, '[data-bet], [data-lod-pot], [data-felt-cards] [role=img], [data-pot]'),
  }, pillW, el.offsetHeight);
  const label = el.querySelector(`[data-seat="${seat}"] [data-label]`);
  return label && drawn(label) ? phoneMoveSpot(box(label)) : null;
}

export function SeatMove({ box, seat, move, show }: { box: React.RefObject<HTMLDivElement | null>; seat: number; move: string; show: boolean }) {
  const pill = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const at = useMeasured(box, (el, place) => moveSpot(el, seat, pill.current?.offsetWidth ?? 0, place), show);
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
