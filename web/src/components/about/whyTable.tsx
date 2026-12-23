'use client';

import { useRef } from 'react';
import ReasoningPanel, { Caption } from '@/components/ReasoningPanel';
import { fade } from '@/components/about/content';
import { useNewHandFadesIn, useOldHandFadesOut, useTableShownAtOnce } from '@/components/about/handChange';
import { LiveTable } from '@/components/about/live';
import type { WhyReplay } from '@/components/about/useWhyReplay';
import { BlunderBadge, SeatMove } from '@/components/about/whyBadge';
import { seatCard, useLift } from '@/components/about/whyLift';
import { TableBigBlind, inBB } from '@/lib/amounts';
import { useLayout } from '@/lib/layout';
import { useMeasured } from '@/lib/settle';
import { useStore } from '@/lib/store';
import { actorOf } from '@/lib/tableProps';
import { BLUE, MUTED, TEXT } from '@/lib/tokens';
import { panelState, pillLabel, sourceLine, type WhyHand } from '@/lib/whyReplay';

const RAISED = `0 0 0 1px ${TEXT}, rgba(15, 15, 15, 0.12) 0px 0px 0px 1px, rgba(15, 15, 15, 0.12) 0px 6px 20px`;
const REPLY_BADGE = 32;

type Frame = React.RefObject<HTMLDivElement | null>;

function Raised({ frame, seat }: { frame: Frame; seat: number }) {
  const at = useMeasured(frame, (el, place) => {
    const card = seatCard(el, seat), b = card && place(card.getBoundingClientRect());
    return b && { seat, box: { left: Math.round(b.x), top: Math.round(b.y), width: Math.round(b.w), height: Math.round(b.h) } };
  }, true);
  if (at?.seat !== seat) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-20">
      <div className="absolute rounded" style={{ ...at.box, boxShadow: RAISED }} />
    </div>
  );
}

function SourceLine({ hand }: { hand: WhyHand }) {
  const [first, ...rest] = sourceLine(hand).split(' · ');
  return (
    <p data-why-source className="min-w-0 md:truncate text-lead leading-6 tabular-nums" style={{ color: MUTED }}>
      <span className="font-semibold" style={{ color: TEXT }}>{first}</span>
      {rest.map(x => <span key={x}> · {x}</span>)}
    </p>
  );
}

function ReplayTag({ hidden }: { hidden: boolean }) {
  return (
    <span className={`inline-flex items-center gap-s2 shrink-0 text-body whitespace-nowrap ${hidden ? 'opacity-0' : 'motion-safe:transition-opacity motion-safe:duration-(--fade-ms)'}`} style={{ color: MUTED }}>
      <span aria-hidden className="size-1.5 rounded-full" style={{ background: BLUE }} />
      <span className="font-semibold uppercase tracking-wider">Replay</span>
    </span>
  );
}

function Reasoning({ replay: { table, hand, beat, round } }: { replay: WhyReplay }) {
  const layout = useLayout();
  const bad = hand.featured, display = panelState(table.display, bad);
  const turnKey = display ? `${round}:${hand.handNumber}:${display.turn}` : '';
  const blunder = beat.kind === 'stop' && display?.turn === bad.turn && display.phase !== 'thinking';
  const badge = (className: string) => blunder && <BlunderBadge size={REPLY_BADGE} className={className} />;
  return (
    <div data-why-panel data-actor-name={display?.playerName ?? ''}>
      {layout !== 'phone' && <div className="max-md:hidden md:-mb-s6"><ReasoningPanel displayState={display} clock={null} turnKey={turnKey} mark={badge('-mt-s3 -mb-s1')} /></div>}
      {layout !== 'desk' && <div className="md:hidden"><Caption displayState={display} turnKey={turnKey} mark={badge('-mt-s2 -mb-s1 ml-s1')} /></div>}
    </div>
  );
}

function ReplayedTable({ replay, frame, tagHidden }: { replay: WhyReplay; frame: Frame; tagHidden: boolean }) {
  const { hand, beat, table, round, arrived, lifting, next, watched, send } = replay;
  const bad = hand.featured, seat = bad.playerIdx;
  const useBB = useStore(inBB, false);
  useTableShownAtOnce(frame, round);
  useOldHandFadesOut(frame, !!next && !lifting, send);
  useNewHandFadesIn(frame, arrived);
  useLift(frame, seat, lifting && watched ? round : null, !!next, send);
  return (
    <>
      <div data-why-table className="h-full flex flex-col min-h-0">
        <TableBigBlind.Provider value={hand.bigBlind}>
          <LiveTable live={{ table, tableKey: hand.table, wake: round }} quiet={actorOf(table) === seat} under={<Reasoning replay={replay} />}
            status={<div className="mb-s1 flex items-center justify-between gap-s3 h-8 shrink-0 min-w-0"><SourceLine hand={hand} /><ReplayTag hidden={tagHidden} /></div>} />
        </TableBigBlind.Provider>
      </div>
      {!lifting && !next?.lifted && <Raised frame={frame} seat={seat} />}
      <SeatMove box={frame} seat={seat} move={pillLabel(bad, useBB ? hand.bigBlind : null)} show={beat.kind === 'stop'} />
    </>
  );
}

export function WhyTable({ replay, shown, instant, tagHidden }: { replay: WhyReplay | null; shown: boolean; instant: boolean; tagHidden: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  return (
    <div ref={frame} data-why-frame data-why-group className={`max-md:order-1 relative z-40 min-w-0 md:w-(--why-tw) md:h-(--why-th) ${fade(shown, instant)} ${shown ? 'visible' : ''}`}>
      {replay ? <ReplayedTable replay={replay} frame={frame} tagHidden={tagHidden} /> : <div data-why-table className="h-full flex flex-col min-h-0" />}
    </div>
  );
}
