'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowCounterClockwise, CaretLeft, CaretRight, Pause, Play } from '@phosphor-icons/react';
import LLMLogo from '@/components/LLMLogo';
import { beatAt, scrubKey, tickAt, whyTicks, type WhyEvent } from '@/components/about/whyPlay';
import type { WhyReplay } from '@/components/about/useWhyReplay';
import { BLUNDER_RED } from '@/components/about/whyBadge';
import { CONTROL } from '@/lib/controls';
import { NO_HAND } from '@/lib/copy';
import type { Box } from '@/lib/settle';
import { WHY_SWITCH_MS, stepTo, type Beat, type WhyHand, type WhyPick } from '@/lib/whyReplay';
import { BLUE, MUTED, TEXT } from '@/lib/tokens';

const CHIP = 'flex items-center justify-center gap-s1 rounded-full border h-ctl-sm px-s2 text-body leading-5 font-semibold whitespace-nowrap bg-white';
const ICON_BUTTON = 'flex items-center justify-center shrink-0 size-ctl rounded-full border bg-white hover:bg-[rgba(55,53,47,0.04)]';

const BUTTON_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' };
const TRACK = 'rgba(55, 53, 47, 0.12)';
const PRESSED = { ...BUTTON_STYLE, background: 'transparent' };
const SLIDE = { '--slide-ms': `${WHY_SWITCH_MS.out + WHY_SWITCH_MS.in}ms`, boxShadow: `inset 0 0 0 1px ${TEXT}`, background: 'rgba(55, 53, 47, 0.06)' } as React.CSSProperties;

export function HandPicks({ picks, at, onPick }: { picks: readonly WhyPick[]; at: number; onPick: (hand: number) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const g = group.current;
    if (!g) return;
    const place = () => {
      const c = g.querySelector<HTMLElement>('[aria-pressed="true"]');
      const next = c && { x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight };
      setMark(m => (m && next && m.x === next.x && m.y === next.y && m.w === next.w && m.h === next.h ? m : next));
    };
    const ro = new ResizeObserver(place);
    ro.observe(g);
    place();
    return () => ro.disconnect();
  }, [at]);
  return (
    <div ref={group} role="group" aria-label="Models" className="relative flex flex-wrap gap-s2 md:w-fit md:flex-col md:flex-nowrap md:items-stretch">
      {picks.map(p => p.hand === null ? (
        <button key={p.player} type="button" disabled data-why-pick={p.player} aria-label={`${p.player}, ${NO_HAND}`}
          className={`${CHIP} cursor-not-allowed opacity-40 grayscale`} style={BUTTON_STYLE}>
          <LLMLogo model={p.player} size={CONTROL.sm.icon} />
          {p.player}
        </button>
      ) : (
        <button key={p.player} type="button" data-why-pick={p.player} aria-pressed={at === p.hand}
          onClick={() => onPick(p.hand!)} className={CHIP}
          style={at === p.hand ? PRESSED : BUTTON_STYLE}>
          <LLMLogo model={p.player} size={CONTROL.sm.icon} />
          {p.player}
        </button>
      ))}
      {mark && (
        <span aria-hidden className="pointer-events-none absolute left-0 top-0 rounded-full motion-safe:transition-[translate,width,height] motion-safe:duration-(--slide-ms) motion-safe:ease-out"
          style={{ ...SLIDE, translate: `${mark.x}px ${mark.y}px`, width: mark.w, height: mark.h }} />
      )}
    </div>
  );
}

function Scrubber({ hand, beats, beat, onEvent }: { hand: WhyHand; beats: readonly Beat[]; beat: number; onEvent: (e: WhyEvent) => void }) {
  const ticks = useMemo(() => whyTicks(hand, beats), [hand, beats]);
  const at = beatAt(beat, beats);
  const i = tickAt(ticks, beat);
  const now = ticks[i];
  const onKey = (e: React.KeyboardEvent) => {
    const to = scrubKey(e.key, ticks);
    if (to === null) return;
    e.preventDefault();
    onEvent(to);
  };
  return (
    <div role="slider" tabIndex={0} data-why-scrubber aria-label="Decisions in this hand" aria-valuemin={0} aria-valuemax={ticks.length} aria-valuenow={i + 1}
      aria-valuetext={now ? `Decision ${i + 1} of ${ticks.length}, ${now.player}${now.featured ? ', the bad move' : ''}` : `Dealing, ${ticks.length} decisions`}
      onKeyDown={onKey} className="relative flex-1 min-w-0 h-ctl-sm rounded-full outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)] focus-visible:outline-offset-2">
      <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full" style={{ background: TRACK }} />
      <span aria-hidden className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full" style={{ width: `${at * 100}%`, background: BLUE }} />
      {ticks.map((t, k) => {
        const played = t.beat <= beat;
        const size = t.featured ? 12 : 8;
        return (
          <button key={t.n} type="button" tabIndex={-1} data-why-tick={t.n} data-featured={t.featured || undefined}
            aria-label={`Decision ${k + 1}, ${t.player}${t.featured ? ', the bad move' : ''}`} title={`${t.player} · ${t.street}`} onClick={() => onEvent({ kind: 'seek', beat: t.beat })}
            className="absolute top-0 h-ctl-sm w-ctl-sm -translate-x-1/2 grid place-items-center cursor-pointer group" style={{ left: `${t.at * 100}%` }}>
            <span aria-hidden className="block rounded-full group-hover:scale-125 motion-safe:transition-transform"
              style={{ width: size, height: size, background: t.featured ? BLUNDER_RED : played ? BLUE : 'white', boxShadow: t.featured ? '0 0 0 2px white' : played ? '0 0 0 2px white' : `inset 0 0 0 1.5px ${MUTED}` }} />
          </button>
        );
      })}
    </div>
  );
}

function IconButton({ label, kind, onClick, Glyph, off = false }: { label: string; kind: string; onClick: () => void; Glyph: typeof Play; off?: boolean }) {
  return (
    <button type="button" data-why-control={kind} aria-label={label} title={label} onClick={onClick} disabled={off}
      className={`${ICON_BUTTON} disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white`} style={BUTTON_STYLE}>
      <Glyph size={CONTROL.md.icon} weight="bold" aria-hidden />
    </button>
  );
}

export function ReplayControls({ replay: { chosen, reduce, send }, className }: { replay: WhyReplay; className: string }) {
  const { play: { playing, beat }, hand, beats } = chosen;
  return (
    <div role="group" aria-label="Replay controls" className={`max-md:order-2 md:mt-s6 flex flex-wrap md:flex-nowrap items-center max-md:justify-between gap-s2 min-w-0 shrink-0 md:w-(--why-tw) ${className}`}>
      <IconButton label="Previous action" kind="previous" onClick={() => send({ kind: 'step', by: -1 })} Glyph={CaretLeft} off={stepTo(beats, beat, -1) === null} />
      {!reduce && <IconButton label={playing ? 'Pause' : 'Play'} kind="toggle" onClick={() => send({ kind: 'toggle' })} Glyph={playing ? Pause : Play} />}
      <div className="flex-1 min-w-0 px-s2 flex max-md:basis-full max-md:order-first"><Scrubber hand={hand} beats={beats} beat={beat} onEvent={send} /></div>
      <IconButton label="Next action" kind="next" onClick={() => send({ kind: 'step', by: 1 })} Glyph={CaretRight} off={stepTo(beats, beat, 1) === null} />
      {!reduce && <IconButton label="Replay" kind="replay" onClick={() => send({ kind: 'replay' })} Glyph={ArrowCounterClockwise} />}
    </div>
  );
}
