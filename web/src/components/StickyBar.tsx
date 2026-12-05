'use client';

import { useLayoutEffect, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import SoundToggle from '@/components/SoundToggle';
import DonateButton from '@/components/DonateButton';
import { PILL } from '@/lib/controls';
import { useFillIn } from '@/lib/boxes';
import { prefersReducedMotion } from '@/lib/layout';
import { BAR_ITEMS, barStatus, type BarPlace } from '@/lib/aboutData';
import { BLUE, EASE_CURVE, MUTED, TEXT } from '@/lib/tokens';

const NAV_LABEL: Record<BarPlace, string> = { table: 'Tables', stats: 'Stats', about: 'About' };
const TRAVEL = { duration: 0.3, ease: EASE_CURVE };
function wordmarkFrom(home: DOMRect, bar: DOMRect, zoom: number, scrollY: number) {
  const top = home.bottom < 0 ? home.top + scrollY : home.top;
  return { x: (home.left - bar.left) / zoom, y: (top - bar.top) / zoom, scale: home.width / bar.width };
}
const PILL_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' };
const HERE_STYLE = { color: BLUE, borderColor: BLUE, background: 'rgba(35, 131, 226, 0.08)' };

type BarProps = {
  show: boolean;
  slide?: boolean;
  blank?: boolean;
  label: string;
  tables: number;
  watching?: number;
  place: BarPlace;
  go: Record<BarPlace, () => void>;
};

export default function TopBar({ show, slide = true, blank = false, label, tables, watching, place, go }: BarProps) {
  const status = barStatus(label, tables, watching);
  const row = useRef<HTMLDivElement>(null), brand = useRef<HTMLSpanElement>(null);
  useFillIn(row, !blank);
  useLayoutEffect(() => {
    const el = brand.current, home = document.querySelector('[data-wordmark]');
    if (!show || !el || !home) return;
    if (prefersReducedMotion()) {
      const fade = animate(el, { opacity: [0, 1] }, { duration: 0.22 });
      return () => fade.stop();
    }
    const b = el.getBoundingClientRect(), from = wordmarkFrom(home.getBoundingClientRect(), b, b.width / el.offsetWidth || 1, window.scrollY);
    const fly = animate(el, { x: [from.x, 0], y: [from.y, 0], scale: [from.scale, 1] }, TRAVEL);
    return () => fly.stop();
  }, [show]);
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          data-desk-bar
          className="fixed top-0 inset-x-0 z-40 pb-px shadow-[inset_0_-1px_0_rgba(55,53,47,0.09)] bg-white/85 backdrop-blur-md [zoom:var(--k,1)]"
          initial={{ y: slide ? '-100%' : 0, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '-100%', opacity: 0 }}
          transition={TRAVEL}
        >
          <div className="page-gutter"><div ref={row} className={`max-w-[calc(var(--col-w,1328px)/var(--k,1))] mx-auto h-bar grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-s4 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''}`} style={{ color: TEXT }}>
            <div data-bar-left className="flex items-center gap-s3 min-w-0">
              <span data-bar-status role="status" className="flex items-center gap-s2 tabular-nums min-w-0">
                <span aria-hidden className="inline-block size-2 rounded-full shrink-0" style={{ background: status.live ? 'rgb(220, 38, 38)' : MUTED }} />
                <span className="truncate" style={{ color: status.live ? TEXT : MUTED }}>{status.text}</span>
              </span>
              <SoundToggle />
            </div>
            <span ref={brand} data-brand className="text-lead leading-none font-bold justify-self-center origin-top-left">No-LLMit</span>
            <nav aria-label="Screens" data-bar-nav className="min-w-0 flex items-center justify-end gap-s2">
              {BAR_ITEMS.map(k => {
                const here = k === place;
                return (
                  <button key={k} type="button" data-bar-item={k} aria-current={here ? 'page' : undefined} onClick={go[k]}
                    className={`${PILL.md} shrink-0 ${here ? '' : 'bg-white hover:bg-[rgba(55,53,47,0.04)]'}`} style={here ? HERE_STYLE : PILL_STYLE}>
                    {NAV_LABEL[k]}
                  </button>
                );
              })}
              {place !== 'table' && <DonateButton />}
            </nav>
          </div></div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
