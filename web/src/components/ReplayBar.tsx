'use client';

import { useEffect, useRef } from 'react';
import { Pause, Play } from '@phosphor-icons/react';
import { BLUE, MUTED, TEXT } from '@/lib/stats';
import type { ReplayBarAt } from '@/lib/replayDraft';
import { Timeline, pauseReplay, playReplay, resumeReplay, seekReplay, skipReplay, useReplayHand, useReplayHeld } from '@/lib/timeline';

// The Stats screen's replay bar (?replay=a, lib/replayDraft): replay is a mode of the whole screen, on the one clock that
// Trends, Profiles and Matchups already share (lib/timeline). One row, above the tiles or under them (`at`):
//   live:      "Live" with the red dot and the hand count, and a Replay button with a play icon;
//   replaying: play/pause, "Replay", the scrubber over the hands, "Hand N of M", Back to live.
// The replay's state and its hand show here only (no tile carries them). Live is the default: nothing plays until the
// viewer presses play. Space toggles play inside the bar, Escape goes back to live.

const LIVE_RED = 'rgb(220, 38, 38)'; // the page's Live dot (StickyBar)
// 32px tall; with its 8px gap to the tiles, the 40px the stats' block reserves for it (StatsSections' --rb).
const ROW = 'flex items-center justify-between gap-3 h-8 min-w-0 text-[14px] whitespace-nowrap tabular-nums';
// A pill as the page's other small buttons in a header (white, hairline ring), 28px tall in the 32px row.
const PILL = 'flex shrink-0 items-center gap-1.5 h-7 rounded-full px-3 font-medium bg-white hover:bg-[rgba(55,53,47,0.04)] disabled:opacity-40';
const PILL_STYLE = { color: TEXT, boxShadow: 'rgba(15, 15, 15, 0.12) 0px 0px 0px 1px, rgba(15, 15, 15, 0.06) 0px 1px 2px' };
const fmt = (n: number) => n.toLocaleString('en-US');

function Dot({ on }: { on: boolean }) {
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={on ? { background: LIVE_RED } : { boxShadow: `inset 0 0 0 1.5px ${MUTED}` }} />;
}

// Escape goes back to live; Space toggles play (except on a button of its own: Space presses it).
function useKeys(replaying: boolean, held: boolean) {
  return (e: React.KeyboardEvent) => {
    if (!replaying) return;
    const t = e.target as Element;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); skipReplay(); }
    else if (e.key === ' ' && !t.closest('button:not([data-replay-play])')) { e.preventDefault(); e.stopPropagation(); if (held) resumeReplay(); else pauseReplay(); }
  };
}

// With focus inside the bar, entering replay focuses its play button (Space plays and pauses at once), and leaving it
// (Back to live, or the replay ending) the button that plays it again.
function useFocusBack(replaying: boolean) {
  const bar = useRef<HTMLDivElement>(null);
  const was = useRef(replaying);
  useEffect(() => {
    const el = bar.current, r = el?.getBoundingClientRect();
    const seen = !!el && !!r && r.width > 0 && r.bottom > 0 && r.top < innerHeight && el.checkVisibility({ opacityProperty: true });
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
      className="flex size-7 shrink-0 items-center justify-center rounded-full text-white hover:opacity-90"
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
      data-replay-scrubber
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

// "Hand N of M" (a phone: "N/M"), right-aligned in the box "Hand M of M" takes, so the row never shifts as N grows a digit.
function Count({ hand, total, short = false }: { hand: number; total: number; short?: boolean }) {
  const text = (n: number) => <>{!short && 'Hand '}<b style={{ color: TEXT }}>{fmt(n)}</b>{short ? '/' : ' of '}{fmt(total)}</>;
  return (
    <span data-replay-count className="grid shrink-0 text-right" style={{ color: MUTED }}>
      <span aria-hidden className="invisible col-start-1 row-start-1">{text(total)}</span>
      <span className="col-start-1 row-start-1">{text(hand)}</span>
    </span>
  );
}

// The bar, `at` the top of the stats' block (above the tiles) or its foot (under them): the block is a flex column, so
// the one element moves by its order alone, and keeps its 8px gap on the tiles' side.
export function StatsReplayBar({ tl, at = 'top', phone = false }: { tl: Timeline | null; at?: ReplayBarAt; phone?: boolean }) {
  const hand = useReplayHand(tl);
  const held = useReplayHeld();
  const replaying = hand !== null;
  const total = tl?.hands ?? 0;
  const bar = useFocusBack(replaying);
  const keys = useKeys(replaying, held);
  return (
    <div className={`shrink-0 ${at === 'foot' ? 'order-1 mt-2' : 'mb-2'} ${phone ? 'px-1' : ''}`}>
      <div ref={bar} data-stats-replay-bar data-at={at} role="group" aria-label="Stats: live or replay" onKeyDown={keys} className={ROW}>
        {!replaying ? <>
          <span className="flex min-w-0 items-center gap-2" style={{ color: TEXT }}>
            <Dot on />
            <span className="font-semibold">Live</span>
            <span className="truncate" style={{ color: MUTED }}>{tl ? `${fmt(total)} hands` : ''}</span>
          </span>
          <button type="button" data-stats-replay disabled={!tl} onClick={playReplay} className={PILL} style={PILL_STYLE}>
            <Play size={14} weight="fill" aria-hidden style={{ color: BLUE }} /> Replay
          </button>
        </> : <>
          <PlayButton held={held} />
          {!phone && <span className="shrink-0 font-semibold" style={{ color: BLUE }}>Replay</span>}
          <Scrubber hand={hand} total={total} />
          <Count hand={hand} total={total} short={phone} />
          <button type="button" data-stats-live aria-label={phone ? 'Back to live' : undefined} onClick={skipReplay} className={PILL} style={PILL_STYLE}>
            <Dot on={false} /> {phone ? 'Live' : 'Back to live'}
          </button>
        </>}
      </div>
    </div>
  );
}
