'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, X } from '@phosphor-icons/react';
import type { Point } from './onScreen';
import LLMLogo from '@/components/LLMLogo';
import { pageTo } from '@/components/paging/paging';
import { Caps } from '@/components/ui';
import { DASH, ModelStats, chips, ciHalf, netColor } from '@/lib/stats';
import { grouped, signed } from '@/lib/format';

type Size = { width: number; height: number };
const EDGE = 8;

export const cornerInView = (middle: Point, card: Size, view: Size) => ({
  left: Math.max(EDGE, Math.min(middle.x - card.width / 2, view.width - card.width - EDGE)),
  top: Math.max(EDGE, Math.min(middle.y - card.height / 2, view.height - card.height - EDGE)),
});

function useFocusWhileOpen(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => back?.focus?.({ preventScroll: true });
  }, [ref]);
}

function useCloseOnEscapeOrScroll(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onClose, { passive: true });
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('scroll', onClose); };
  }, [onClose]);
}

function useCentredAt(ref: React.RefObject<HTMLElement | null>, at: Point) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { left, top } = cornerInView(at, { width: el.offsetWidth, height: el.offsetHeight }, { width: document.documentElement.clientWidth, height: window.innerHeight });
    el.style.top = `${top}px`;
    el.style.left = `${left}px`;
  }, [ref, at]);
}

function Fact({ label, color, children }: { label: string; color?: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="caps"><Caps text={label} /></dt>
      <dd className="text-body leading-5 font-bold tabular-nums text-ink" style={{ color }}>{children}</dd>
    </div>
  );
}

export default function SeatStats({ name, stats: m, at, onClose }: { name: string; stats?: ModelStats; at: Point; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusWhileOpen(ref);
  useCloseOnEscapeOrScroll(onClose);
  useCentredAt(ref, at);
  return createPortal(
    <>
      <button type="button" aria-label="Close stats" tabIndex={-1} className="fixed inset-0 z-50 cursor-default bg-shade/30 motion-safe:animate-[fade-in_200ms_ease-out]" onClick={onClose} />
      <div
        ref={ref}
        data-seat-stats
        role="dialog"
        aria-labelledby="seat-stats-title"
        tabIndex={-1}
        className="fixed z-50 w-[min(300px,calc(100vw-48px))] max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain rounded bg-white p-s3 outline-none motion-safe:animate-[pop_160ms_ease-out] shadow-popup"
        style={{ left: at.x - 150, top: at.y - 100 }}
      >
        <div className="flex items-center gap-s2">
          <LLMLogo model={name} size={24} />
          <h2 id="seat-stats-title" className="flex-1 min-w-0 truncate text-body font-bold text-ink">{name}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-s2 -my-s2 w-11 h-11 flex items-center justify-center rounded text-muted">
            <X size={18} weight="bold" aria-hidden />
          </button>
        </div>
        {m ? (
          <dl className="mt-s2 grid grid-cols-2 max-[260px]:grid-cols-1 gap-x-s4 gap-y-s2">
            <Fact label="bb/100" color={netColor(m.bb100)}>{signed(m.bb100)}{ciHalf(m) !== null && <span className="font-normal text-small text-muted"> ±{grouped(ciHalf(m)!, 1)}</span>}</Fact>
            <Fact label="Hands">{grouped(m.hands)}</Fact>
            <Fact label="Net" color={netColor(m.net_chips)}>{chips(m.net_chips)}</Fact>
            <Fact label="All-in EV bb/100">{m.aiev_bb100 === null ? DASH : signed(m.aiev_bb100)}</Fact>
          </dl>
        ) : (
          <p className="mt-s2 text-body text-muted">No stats yet.</p>
        )}
        <button
          type="button"
          onClick={() => { onClose(); pageTo('phone-stats'); }}
          className="sticky bottom-0 mt-s3 w-full h-11 flex items-center justify-center gap-s2 rounded bg-white text-body font-bold text-link inset-ring-1! inset-ring-shade/10"
        >
          More stats <ArrowRight size={14} weight="bold" aria-hidden />
        </button>
      </div>
    </>,
    document.body,
  );
}
