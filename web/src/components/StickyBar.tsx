'use client';

import { memo, useRef, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { SpeakerHigh, SpeakerSlash, SquaresFour } from '@phosphor-icons/react';
import LLMLogo from '@/components/LLMLogo';
import { BLUE, MUTED, TEXT } from '@/lib/stats';
import { backToOverview, useScreen } from '@/components/Section';
import SoundToggle, { UnitToggle } from '@/components/SoundToggle';
import { useFillIn } from '@/lib/boxes';
import { isSoundOn, setSoundOn, subscribeSound } from '@/lib/sound';
import { barItems, barStatus, type BarPlace } from '@/lib/aboutData';

const NAV_LABEL: Record<BarPlace, string> = { table: 'Table', all: 'All tables', stats: 'Stats', about: 'About' };
export const BAR_PILL = 'flex items-center justify-center rounded-full border h-8 px-s3 text-body leading-5 font-semibold whitespace-nowrap shadow-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)]';
const PILL_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' };
const HERE_STYLE = { color: BLUE, borderColor: BLUE, background: 'rgba(35, 131, 226, 0.08)' };

const readAlt = () => new URLSearchParams(location.search).get('bar') === 'alt';
const noSubBar = () => () => {};
export const useBarAlt = () => useSyncExternalStore(noSubBar, readAlt, () => false);

export type LiveStrip = { stakes: string; hand: number; actor: string | null };
export type BarProps = {
  show: boolean;
  slide?: boolean;
  blank?: boolean;
  label: string;
  tables: number;
  watching?: number;
  place: BarPlace;
  go: Record<BarPlace, () => void>;
  strip?: LiveStrip | null;
  width?: string;
};

export function TopBar({ show, slide = true, blank = false, label, tables, watching, place, go, strip, width = 'max-w-[calc(var(--stage-w)/var(--k,1))]' }: BarProps) {
  const alt = useBarAlt();
  const status = barStatus(label, tables, watching);
  const row = useRef<HTMLDivElement>(null);
  useFillIn(row, !blank);
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          data-desk-bar
          data-bar-variant={alt ? 'alt' : 'plain'}
          className="fixed top-0 inset-x-0 z-40 pb-px shadow-[inset_0_-1px_0_rgba(55,53,47,0.09)] bg-white/85 backdrop-blur-md max-md:hidden md:[zoom:var(--k,1)]"
          initial={{ y: slide ? '-100%' : 0, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '-100%', opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="px-3 lg:px-4"><div ref={row} className={`${width} mx-auto h-11 px-3 lg:px-[calc(16px*var(--sz,1)/var(--k,1))] flex items-center gap-s4 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''}`} style={{ color: TEXT }}>
            <span data-brand className="font-bold">No-LLMit</span>
            <span data-bar-status role="status" className="flex items-center gap-s2 tabular-nums min-w-0">
              <span aria-hidden className="inline-block size-2 rounded-full shrink-0" style={{ background: status.live ? 'rgb(220, 38, 38)' : MUTED }} />
              <span className="truncate" style={{ color: status.live ? TEXT : MUTED }}>{status.text}</span>
            </span>
            {alt && strip && (
              <span data-bar-strip className="flex items-center gap-s2 min-w-0 tabular-nums pl-s4 border-l" style={{ color: MUTED, borderColor: 'rgba(55, 53, 47, 0.16)' }}>
                <span>{strip.stakes}</span>
                <span aria-hidden>·</span>
                <span>Hand #{strip.hand}</span>
                {strip.actor && <>
                  <span aria-hidden>·</span>
                  <LLMLogo model={strip.actor} size={16} />
                  <span translate="no" className="font-bold truncate" style={{ color: TEXT }}>{strip.actor}</span>
                </>}
              </span>
            )}
            <nav aria-label="Screens" data-bar-nav className="ml-auto shrink-0 flex items-center gap-s2">
              {barItems(tables).map(k => {
                const here = k === place;
                return (
                  <button key={k} type="button" data-bar-item={k} aria-current={here ? 'page' : undefined} onClick={go[k]}
                    className={`${BAR_PILL} ${here ? '' : 'bg-white hover:bg-[rgba(55,53,47,0.04)]'}`} style={here ? HERE_STYLE : PILL_STYLE}>
                    {NAV_LABEL[k]}
                  </button>
                );
              })}
            </nav>
            <div className="shrink-0"><SoundToggle /></div>
          </div></div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default memo(TopBar, () => document.documentElement.hasAttribute('data-hold'));

// A switch's small button made a 44px tap target: its hit area reaches past it (a pseudo-element), its look stays.
const TAP = "[&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:-inset-y-[11px] [&_button]:after:content-['']";

// Phones: one slim bar always at the top, under the notch: live and how many watch, the hand (not the pot: the table shows
// it right under the bar, owner 2026-11-15: "there's no need to repeat the pot again"), the Chips/BB and
// sound switches (the sound's as its icon alone; page.tsx starts the sound on the first gesture, since a phone does not mount
// the desktop status row), and on a stats card the way back to the overview.
// `show`: false slides it up out of the screen (phone draft A's ?fill=none landing, while the table shows: it carries the
// desktop's header, so the bar comes in only past it, as the desktop's sticky bar does). Until hydrated, globals.css hides
// it on that landing (html[data-fill=none], set before the first paint): the prerender cannot know the landing, and the bar
// showed for a moment on every load, then slid away.
const noSub = () => () => {};
export function PhoneBar({ show = true, blank = false, live, watching, handNumber, bigBlind }: { show?: boolean; blank?: boolean; live: boolean; watching?: number; handNumber: number; pot?: number; bigBlind: number }) {
  const hydrated = useSyncExternalStore(noSub, () => true, () => false);
  const screen = useScreen();
  const detail = screen === 'race' || screen === 'stats-table' || screen === 'pairwise';
  const sound = useSyncExternalStore(subscribeSound, isSoundOn, () => false);
  const row = useRef<HTMLDivElement>(null);
  useFillIn(row, !blank);
  return (
    <div data-phone-bar data-shown={(hydrated && show) || undefined} inert={hydrated && !show} className="md:hidden fixed top-0 inset-x-0 z-40 border-b border-notion bg-white pt-[env(safe-area-inset-top)] motion-safe:transition-transform motion-safe:duration-200" style={hydrated ? { transform: show ? 'none' : 'translateY(-100%)' } : undefined}>
      <div ref={row} className={`h-11 px-3 flex items-center gap-3 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''}`} style={{ color: TEXT }}>
        {/* The site's name, as the desktop header's, then the live dot and how many watch (labelled: a bare number read as nothing). */}
        <span data-brand className="font-bold">No-LLMit</span>
        <span data-watching className="flex items-center gap-1.5 tabular-nums" title={watching === undefined ? undefined : `${watching.toLocaleString('en-US')} watching`}
          aria-label={`${live ? 'Live' : 'Not live'}${watching !== undefined ? `, ${watching.toLocaleString('en-US')} watching` : ''}`} role="status">
          <span aria-hidden className="inline-block w-2 h-2 rounded-full" style={{ background: live ? 'rgb(220, 38, 38)' : MUTED }} />
          {watching !== undefined && <span aria-hidden>{watching.toLocaleString('en-US')}<span className="max-[374px]:hidden"> watching</span></span>}
        </span>
        {/* Under 430px the hand reads "#240" (the desktop bar's form), so a 390px phone keeps "1 watching" whole; under 360px
            (a laptop at 500%) the hand number gives way, so the bar never runs past the window. */}
        {handNumber > 0 && !detail && <span className="tabular-nums max-[359px]:hidden" style={{ color: MUTED }}><span className="max-[429px]:hidden">Hand </span>#{handNumber}</span>}
        {detail && (
          <button onClick={backToOverview} className="shrink-0 flex items-center gap-1 rounded px-2 h-11 font-medium" style={{ color: BLUE }}>
            <SquaresFour size={13} weight="bold" aria-hidden />Overview
          </button>
        )}
        <div className="ml-auto shrink-0 flex items-center gap-1">
          {!detail && <span className={TAP}><UnitToggle bigBlind={bigBlind} /></span>}
          <button type="button" onClick={() => setSoundOn(!sound)} aria-pressed={sound} aria-label="Sound" data-sound className="flex items-center justify-center w-11 h-11 -mr-2" style={{ color: sound ? TEXT : MUTED }}>
            {sound ? <SpeakerHigh size={18} weight="bold" aria-hidden /> : <SpeakerSlash size={18} weight="bold" aria-hidden />}
          </button>
        </div>
      </div>
    </div>
  );
}
