'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { afterSlide, fade, hold, tabPanel } from '@/components/about/content';
import { TABLE_CHROME } from '@/components/about/sizes';
import type { Slide, TableRoom } from '@/components/about/slide';
import { useWhyReplay, type WhyReplay } from '@/components/about/useWhyReplay';
import { BLUNDER_RED } from '@/components/about/whyBadge';
import { HandPicks, ReplayControls } from '@/components/about/whyControls';
import { WhyTable } from '@/components/about/whyTable';
import { WHY } from '@/lib/copy';
import { MUTED } from '@/lib/tokens';
import { resultLine } from '@/lib/whyReplay';

const SIDE = { paddingTop: TABLE_CHROME.above, paddingBottom: TABLE_CHROME.below } as const;

export function sideShift(left: number, right: number, view: number, width: number): number {
  if (width >= right - left) return 0;
  const want = Math.max(left, Math.min((left + view - width) / 2, right - width));
  return want - (left + right - width) / 2;
}

function useSideShift(side: React.RefObject<HTMLElement | null>, block: React.RefObject<HTMLElement | null>) {
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const s = side.current, b = block.current;
    if (!s || !b) return;
    const place = () => {
      if (getComputedStyle(s).display === 'contents' || !s.offsetWidth) return setShift(0);
      const r = s.getBoundingClientRect(), w = b.getBoundingClientRect().width, k = r.width / s.offsetWidth;
      setShift(sideShift(r.left, r.right, document.documentElement.clientWidth, w) / k);
    };
    const ro = new ResizeObserver(place);
    for (const e of [s, b, document.documentElement]) ro.observe(e);
    addEventListener('resize', place);
    place();
    return () => { ro.disconnect(); removeEventListener('resize', place); };
  }, [side, block]);
  return shift;
}

function BesideTheTable({ replay, failed, className }: { replay: WhyReplay | null; failed: boolean; className: string }) {
  const side = useRef<HTMLDivElement>(null), block = useRef<HTMLDivElement>(null);
  const shift = useSideShift(side, block);
  const ended = replay?.beat.kind === 'result';
  return (
    <div ref={side} className={`max-md:contents md:self-start md:h-(--why-th) md:flex md:items-center md:justify-center min-w-0 ${className}`} style={SIDE}>
      <div ref={block} className="max-md:contents md:relative md:flex md:flex-col md:items-center md:gap-s6" style={shift ? { left: shift } : undefined}>
        <div className="max-md:order-0 flex flex-col gap-s2 text-title leading-8 font-bold shrink-0 md:text-center">{WHY.map(line => <p key={line} className="whitespace-nowrap">{line}</p>)}</div>
        {replay && <>
          <div className="max-md:order-5 flex flex-col min-w-0">
            <HandPicks picks={replay.picks} at={replay.chosen.play.hand} onPick={hand => replay.send({ kind: 'pick', hand })} />
          </div>
          <div className="max-md:order-3 flex flex-col gap-s1 min-w-0 shrink-0 md:absolute md:top-full md:inset-x-0 md:mt-s4 md:items-center">
            <p data-why-result data-shown={ended ? '' : undefined} className={`text-lead leading-6 font-bold tabular-nums whitespace-nowrap ${ended ? '' : 'invisible'}`} style={{ color: BLUNDER_RED }}>
              {resultLine(replay.hand)}
            </p>
          </div>
        </>}
        {failed && <p className="max-md:order-1 text-body" style={{ color: MUTED }}>The hands could not be loaded.</p>}
      </div>
    </div>
  );
}

export default function WhyPoker({ shown, slide, room, near }: { shown: boolean; slide: Slide | null; room: TableRoom | null; near: boolean }) {
  const { replay, failed } = useWhyReplay(near, shown && !slide);
  const slidesIn = slide === 'why', beside = `${fade(shown)} ${afterSlide(slidesIn)}`;
  const size = room ? { '--why-tw': `${room.w}px`, '--why-th': `${room.h}px` } as React.CSSProperties : undefined;
  return (
    <section {...tabPanel('why', shown)} tabIndex={shown ? 0 : -1}
      className={`[grid-area:1/1] flex flex-col items-start min-h-0 min-w-0 outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)] ${hold(shown)}`}>
      <section data-why-replay aria-label="Real bad hands, replayed" data-hand={replay?.hand.handNumber} data-beat={replay?.play.beat}
        data-playing={replay?.play.playing ? '' : undefined} data-lift={replay?.lifting ? 'on' : 'done'}
        className="self-stretch min-w-0 flex flex-col gap-s4 md:grid md:items-start md:gap-x-0 md:grid-cols-[var(--why-tw,minmax(0,1fr))_minmax(0,1fr)]" style={size}>
        <div className="max-md:contents md:flex md:flex-col md:gap-s3 min-w-0">
          <WhyTable replay={replay} shown={shown} instant={slide !== null} tagHidden={slidesIn} />
          {replay && <ReplayControls replay={replay} className={beside} />}
        </div>
        <BesideTheTable replay={replay} failed={failed} className={beside} />
      </section>
    </section>
  );
}
