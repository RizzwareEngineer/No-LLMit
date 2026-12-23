'use client';

import { useLayoutEffect, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import DonateButton from '@/components/DonateButton';
import LiveDot from '@/components/live/LiveDot';
import { type Status, watchingText } from '@/components/live/status';
import SoundToggle, { SoundButton, UnitToggle } from '@/components/SoundToggle';
import { BAR_ITEMS, barPlace, barStatus, type BarPlace } from '@/components/about/barStatus';
import { useFillIn } from '@/lib/boxes';
import { PILL } from '@/lib/controls';
import { grouped } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/layout';
import { closeTile } from '@/components/stats/tileMoves';
import { pageTo, useScreen } from '@/lib/paging';
import { approach } from '@/lib/screenGate';
import { BLUE, EASE_CURVE, MUTED, TEXT } from '@/lib/tokens';

const NAV_LABEL: Record<BarPlace, string> = { table: 'Tables', stats: 'Stats', about: 'About' };
const TRAVEL = { duration: 0.3, ease: EASE_CURVE };
function wordmarkFrom(home: DOMRect, bar: DOMRect, zoom: number, scrollY: number) {
  const top = home.bottom < 0 ? home.top + scrollY : home.top;
  return { x: (home.left - bar.left) / zoom, y: (top - bar.top) / zoom, scale: home.width / bar.width };
}
const PILL_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' };
const HERE_STYLE = { color: BLUE, borderColor: BLUE, background: 'rgba(35, 131, 226, 0.08)' };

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
            className={`${PILL.md} shrink-0 ${here ? '' : 'bg-white hover:bg-[rgba(55,53,47,0.04)]'}`} style={here ? HERE_STYLE : PILL_STYLE}>
            {NAV_LABEL[k]}
          </button>
        );
      })}
      {place !== 'table' && <DonateButton />}
    </nav>
  );
}

type BarProps = { show: boolean; slide: boolean; blank: boolean; status: Status; tables: readonly { off?: boolean }[] };

export default function TopBar({ show, slide, blank, status, tables }: BarProps) {
  const screen = useScreen(), said = barStatus(status.label, tables, status.watching);
  const row = useRef<HTMLDivElement>(null), brand = useWordmarkFlight(show);
  useFillIn(row, !blank);
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          data-desk-bar
          className="fixed top-0 inset-x-0 z-40 pb-px shadow-[inset_0_-1px_0_rgba(55,53,47,0.09)] bg-white/85 backdrop-blur-md max-md:hidden md:[zoom:var(--k,1)]"
          initial={{ y: slide ? '-100%' : 0, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '-100%', opacity: 0 }}
          transition={TRAVEL}
        >
          <div className="page-gutter"><div ref={row} className={`max-w-[calc(var(--col-w,1328px)/var(--k,1))] mx-auto h-bar grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-s4 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''}`} style={{ color: TEXT }}>
            <div data-bar-left className="flex items-center gap-s3 min-w-0">
              <span data-bar-status role="status" className="flex items-center gap-s2 tabular-nums min-w-0">
                <LiveDot live={said.live} className="size-2 shrink-0" />
                <span className="truncate" style={{ color: said.live ? TEXT : MUTED }}>{said.text}</span>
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

const TAP = "[&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:-inset-y-[11px] [&_button]:after:content-['']";

export function PhoneBar({ blank, status: { live, watching }, handNumber }: { blank: boolean; status: Status; handNumber: number }) {
  const row = useRef<HTMLDivElement>(null);
  useFillIn(row, !blank);
  const seen = watching === undefined ? undefined : watchingText(watching);
  return (
    <div data-phone-bar className="md:hidden fixed top-0 inset-x-0 z-40 border-b border-notion bg-white pt-[env(safe-area-inset-top)]">
      <div ref={row} className={`h-11 px-s3 flex items-center gap-s3 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''}`} style={{ color: TEXT }}>
        <span data-brand className="font-bold">No-LLMit</span>
        <span data-watching className="flex items-center gap-s2 tabular-nums" title={seen} aria-label={[live ? 'Live' : 'Not live', seen].filter(Boolean).join(', ')} role="status">
          <LiveDot live={live} className="w-2 h-2" />
          {watching !== undefined && <span aria-hidden>{grouped(watching)}<span className="max-[374px]:hidden"> watching</span></span>}
        </span>
        {handNumber > 0 && <span className="tabular-nums max-[359px]:hidden" style={{ color: MUTED }}><span className="max-[429px]:hidden">Hand </span>#{handNumber}</span>}
        <div className="ml-auto shrink-0 flex items-center gap-s1">
          <span className={TAP}><UnitToggle /></span>
          <SoundButton size={18} aria-label="Sound" className="flex items-center justify-center w-11 h-11 -mr-s2" />
        </div>
      </div>
    </div>
  );
}
