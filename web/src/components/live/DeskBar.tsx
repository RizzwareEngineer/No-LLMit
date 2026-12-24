'use client';

import { useLayoutEffect, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import { DonateButton } from '@/components/Donation';
import LiveDot from './LiveDot';
import type { Status } from './status';
import SoundToggle from './SoundToggle';
import { BAR_ITEMS, barPlace, barStatus, type BarPlace } from './barStatus';
import { useFillIn } from '@/lib/boxes';
import { PILL } from '@/lib/controls';
import { prefersReducedMotion } from '@/lib/layout';
import { closeTile } from '@/components/paging/tileMoves';
import { pageTo, useScreen } from '@/components/paging/paging';
import { approach } from '@/components/paging/screenGate';
import { EASE_CURVE } from '@/lib/tokens';

const NAV_LABEL: Record<BarPlace, string> = { table: 'Tables', stats: 'Stats', about: 'About' };
const TRAVEL = { duration: 0.3, ease: EASE_CURVE };
function wordmarkFrom(home: DOMRect, bar: DOMRect, zoom: number, scrollY: number) {
  const top = home.bottom < 0 ? home.top + scrollY : home.top;
  return { x: (home.left - bar.left) / zoom, y: (top - bar.top) / zoom, scale: home.width / bar.width };
}

function goTo(item: BarPlace, screen: string) {
  if (item === 'table') { approach(0); window.scrollTo({ top: 0 }); }
  else if (item === 'about' || barPlace(screen) !== 'stats') pageTo(item);
  else if (screen !== 'stats') closeTile();
}

function useWordmarkFlight(show: boolean) {
  const brand = useRef<HTMLSpanElement>(null);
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
  return brand;
}

function BarNav({ screen }: { screen: string }) {
  const place = barPlace(screen);
  return (
    <nav aria-label="Screens" data-bar-nav className="min-w-0 flex items-center justify-end gap-s2">
      {BAR_ITEMS.map(k => {
        const here = k === place;
        return (
          <button key={k} type="button" data-bar-item={k} aria-current={here ? 'page' : undefined} onClick={() => goTo(k, screen)}
            className={`${PILL.md} shrink-0 ${here ? 'border-link bg-picked text-link' : 'border-edge bg-white text-ink hover:bg-wash'}`}>
            {NAV_LABEL[k]}
          </button>
        );
      })}
      {place !== 'table' && <DonateButton />}
    </nav>
  );
}

export default function DeskBar({ show, slide, blank, status, tables }: { show: boolean; slide: boolean; blank: boolean; status: Status; tables: readonly { off?: boolean }[] }) {
  const screen = useScreen(), said = barStatus(status.label, tables, status.watching);
  const row = useRef<HTMLDivElement>(null), brand = useWordmarkFlight(show);
  useFillIn(row, !blank);
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          data-desk-bar
          className="fixed top-0 inset-x-0 z-40 pb-px shadow-[inset_0_-1px_0_var(--color-line)] bg-white/85 backdrop-blur-md max-md:hidden md:[zoom:var(--k,1)]"
          initial={{ y: slide ? '-100%' : 0, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '-100%', opacity: 0 }}
          transition={TRAVEL}
        >
          <div className="page-gutter"><div ref={row} className={`max-w-[calc(var(--col-w,1328px)/var(--k,1))] mx-auto h-bar grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-s4 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''} text-ink`}>
            <div data-bar-left className="flex items-center gap-s3 min-w-0">
              <span data-bar-status role="status" className="flex items-center gap-s2 tabular-nums min-w-0">
                <LiveDot live={said.live} className="size-2 shrink-0" />
                <span className={`truncate ${said.live ? 'text-ink' : 'text-muted'}`}>{said.text}</span>
              </span>
              <SoundToggle />
            </div>
            <span ref={brand} data-brand className="text-lead leading-none font-bold justify-self-center origin-top-left">No-LLMit</span>
            <BarNav screen={screen} />
          </div></div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
