'use client';

import { useEffect, useRef } from 'react';
import { Pause, Play } from '@phosphor-icons/react';
import { checkVisible } from '@/lib/visible';
import { pauseReplay, playReplay, resumeReplay, seekReplay, skipReplay, useReplayHand, useReplayHeld } from '@/lib/replayPlayer';
import { Timeline, replayable } from '@/lib/timeline';
import { BLUE, MUTED, TEXT } from '@/lib/tokens';


const ROW = 'flex items-center justify-between gap-s3 h-ctl-sm min-w-0 text-body whitespace-nowrap tabular-nums';
const PILL = 'flex shrink-0 items-center gap-s2 h-ctl-sm rounded-full px-s3 font-semibold bg-white hover:bg-[rgba(55,53,47,0.04)] disabled:opacity-40';
const PILL_STYLE = { color: TEXT, boxShadow: 'rgba(15, 15, 15, 0.12) 0px 0px 0px 1px, rgba(15, 15, 15, 0.06) 0px 1px 2px' };
const fmt = (n: number) => n.toLocaleString('en-US');

function useKeys(replaying: boolean, held: boolean) {
  return (e: React.KeyboardEvent) => {
    if (!replaying) return;
    const t = e.target as Element;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); skipReplay(); }
    else if (e.key === ' ' && !t.closest('button:not([data-replay-play])')) { e.preventDefault(); e.stopPropagation(); if (held) resumeReplay(); else pauseReplay(); }
  };
}

function useFocusBack(replaying: boolean) {
  const bar = useRef<HTMLDivElement>(null);
  const was = useRef(replaying);
  useEffect(() => {
    const el = bar.current, r = el?.getBoundingClientRect();
    const seen = !!el && !!r && r.width > 0 && r.bottom > 0 && r.top < innerHeight && checkVisible(el, { opacityProperty: true });
    const inside = !!el && (el.contains(document.activeElement) || (document.activeElement === document.body && seen));
    if (inside && was.current !== replaying) bar.current!.querySelector<HTMLElement>(replaying ? '[data-replay-play]' : '[data-stats-replay]')?.focus({ preventScroll: true });
    was.current = replaying;
  }, [replaying]);
  return bar;
}

function PlayButton({ held }: { held: boolean }) {
  return (
    <button
      type="button"
      data-replay-play
      aria-label={held ? 'Play' : 'Pause'}
      onClick={() => (held ? resumeReplay() : pauseReplay())}
      className="flex size-6 shrink-0 items-center justify-center rounded-full text-white hover:opacity-90"
      style={{ background: BLUE }}
    >
      {held ? <Play size={14} weight="fill" aria-hidden /> : <Pause size={14} weight="fill" aria-hidden />}
    </button>
  );
}

function Scrubber({ hand, total }: { hand: number; total: number }) {
  return (
    <input
      type="range"
      aria-label="Replay hand"
      aria-valuetext={`Hand ${fmt(hand)} of ${fmt(total)}`}
      min={0}
      max={total}
      step={1}
      value={hand}
      onChange={e => seekReplay(+e.target.value / total)}
      className="replay-scrubber w-0 min-w-0 flex-1"
      style={{ '--at': `${(hand / Math.max(1, total)) * 100}%` } as React.CSSProperties}
    />
  );
}

function Count({ hand, total, short = false }: { hand: number; total: number; short?: boolean }) {
  const text = (n: number) => <>{!short && 'Hand '}<b style={{ color: TEXT }}>{fmt(n)}</b>{short ? '/' : ' of '}{fmt(total)}</>;
  return (
    <span data-replay-count className="grid shrink-0 text-right" style={{ color: MUTED }}>
      <span aria-hidden className="invisible col-start-1 row-start-1">{text(total)}</span>
      <span className="col-start-1 row-start-1">{text(hand)}</span>
    </span>
  );
}

export function StatsReplayBar({ tl, phone = false }: { tl: Timeline | null; phone?: boolean }) {
  const hand = useReplayHand(tl);
  const held = useReplayHeld();
  const replaying = hand !== null;
  const total = tl?.hands ?? 0;
  const bar = useFocusBack(replaying);
  const keys = useKeys(replaying, held);
  return (
    <div className={`shrink-0 ${phone ? 'mb-s2 px-s1' : '-mt-s1 mb-s2'}`}>
      <div ref={bar} data-stats-replay-bar role="group" aria-label="Stats replay" onKeyDown={keys} className={`${ROW} ${replaying ? '' : 'justify-end'}`}>
        {!replaying ? <>
          <button type="button" data-stats-replay disabled={!replayable(tl)} onClick={playReplay} className={PILL} style={PILL_STYLE}>
            <Play size={14} weight="fill" aria-hidden style={{ color: BLUE }} /> Replay
          </button>
        </> : <>
          <PlayButton held={held} />
          {!phone && <span className="shrink-0 font-semibold" style={{ color: BLUE }}>Replay</span>}
          <Scrubber hand={hand} total={total} />
          <Count hand={hand} total={total} short={phone} />
          <button type="button" data-stats-live onClick={skipReplay} className={PILL} style={PILL_STYLE}>
            Exit replay
          </button>
        </>}
      </div>
    </div>
  );
}
