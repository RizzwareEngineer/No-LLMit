'use client';

import { memo, useRef, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { SpeakerHigh, SpeakerSlash, SquaresFour } from '@phosphor-icons/react';
import { BLUE, MUTED, TEXT } from '@/lib/stats';
import { backToOverview, useScreen } from '@/components/Section';
import SoundToggle, { UnitToggle } from '@/components/SoundToggle';
import { useFillIn } from '@/lib/boxes';
import { isSoundOn, setSoundOn, subscribeSound } from '@/lib/sound';
import { BAR_ITEMS, barStatus, type BarPlace } from '@/lib/aboutData';

const NAV_LABEL: Record<BarPlace, string> = { table: 'Table', stats: 'Stats', about: 'About' };
export const BAR_PILL = 'flex items-center justify-center rounded-full border h-8 px-s3 text-body leading-5 font-semibold whitespace-nowrap shadow-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)]';
const PILL_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' };
const HERE_STYLE = { color: BLUE, borderColor: BLUE, background: 'rgba(35, 131, 226, 0.08)' };

export type BarProps = {
  show: boolean;
  slide?: boolean;
  blank?: boolean;
  label: string;
  tables: number;
  watching?: number;
  place: BarPlace;
  go: Record<BarPlace, () => void>;
  width?: string;
};

export function TopBar({ show, slide = true, blank = false, label, tables, watching, place, go, width = 'max-w-[calc(var(--col-w,1328px)/var(--k,1))]' }: BarProps) {
  const status = barStatus(label, tables, watching);
  const row = useRef<HTMLDivElement>(null);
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
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="px-3 lg:px-4"><div ref={row} className={`${width} mx-auto h-11 px-3 md:px-0 flex items-center gap-s4 text-body whitespace-nowrap ${blank ? '[&>*]:invisible' : ''}`} style={{ color: TEXT }}>
            <span data-brand className="font-bold">No-LLMit</span>
            <span data-bar-status role="status" className="flex items-center gap-s2 tabular-nums min-w-0">
              <span aria-hidden className="inline-block size-2 rounded-full shrink-0" style={{ background: status.live ? 'rgb(220, 38, 38)' : MUTED }} />
              <span className="truncate" style={{ color: status.live ? TEXT : MUTED }}>{status.text}</span>
            </span>
            <nav aria-label="Screens" data-bar-nav className="ml-auto shrink-0 flex items-center gap-s2">
              {BAR_ITEMS.map(k => {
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

const TAP = "[&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:-inset-y-[11px] [&_button]:after:content-['']";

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
        <span data-brand className="font-bold">No-LLMit</span>
        <span data-watching className="flex items-center gap-1.5 tabular-nums" title={watching === undefined ? undefined : `${watching.toLocaleString('en-US')} watching`}
          aria-label={`${live ? 'Live' : 'Not live'}${watching !== undefined ? `, ${watching.toLocaleString('en-US')} watching` : ''}`} role="status">
          <span aria-hidden className="inline-block w-2 h-2 rounded-full" style={{ background: live ? 'rgb(220, 38, 38)' : MUTED }} />
          {watching !== undefined && <span aria-hidden>{watching.toLocaleString('en-US')}<span className="max-[374px]:hidden"> watching</span></span>}
        </span>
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
