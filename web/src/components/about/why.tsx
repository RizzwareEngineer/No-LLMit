'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useReducedMotion } from 'motion/react';
import { ArrowCounterClockwise, CaretLeft, CaretRight, Pause, Play } from '@phosphor-icons/react';
import LLMLogo from '@/components/LLMLogo';
import ReasoningPanel, { Caption } from '@/components/ReasoningPanel';
import { LiveCtx, LiveTable, liveValueOf } from '@/components/about/live';
import { BLUNDER_RED, BlunderBadge, SeatMove } from '@/components/about/whyBadge';
import { useSettle } from '@/lib/settle';
import { useTabVisible } from '@/lib/visible';
import { TableBigBlind, isBB, subscribeAmounts } from '@/lib/amounts';
import { NO_HAND, WHY } from '@/lib/copy';
import { CONTROL } from '@/lib/controls';
import { EMPTY_TABLE, applyMessage, arrive, tableFor, type Tables } from '@/lib/stream';
import { keyedTables } from '@/lib/tables';
import { useLayout } from '@/lib/tableSwitches';
import {
  REPLY_BADGE, TABLE_CHROME, beatAt, liftMs, hiddenFrames, holdFrames, zoomFrames, zoomOf, panelState, pillLabel, featuredOf, WHY_MS, WHY_SWITCH_MS, resultLine, scrubKey, sideShift, sourceLine, stepTo, stopOf, tickAt, whyAfter, whyBeats, whyFrames, whyJump, whyLoads, whyPicks, whyStart, whyTicks,
  type Beat, type WhyEvent, type WhyHand, type WhyIndexEntry, type WhyPick, type WhyPlay, type WhyTick,
} from '@/lib/whyReplay';
import { BLUE, MUTED, TEXT } from '@/lib/tokens';

type Game = Parameters<typeof liveValueOf>[0];
type Next = { play: WhyPlay; e: WhyEvent; eased: boolean };
type State = { play: WhyPlay; tables: Tables; round: number; load: number; lifting: boolean; next: Next | null; swap: number };
const CHIP = 'flex items-center justify-center gap-s1 rounded-full border h-ctl-sm px-s2 text-body leading-5 font-semibold whitespace-nowrap bg-white';
const ICON_BUTTON = 'flex items-center justify-center shrink-0 size-ctl rounded-full border bg-white hover:bg-[rgba(55,53,47,0.04)]';

const BUTTON_STYLE = { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' };
const TRACK = 'rgba(55, 53, 47, 0.12)';
export const RAISED = `0 0 0 1px ${TEXT}, rgba(15, 15, 15, 0.12) 0px 0px 0px 1px, rgba(15, 15, 15, 0.12) 0px 6px 20px`;

type Rect = { x: number; y: number; w: number; h: number };
type Seats = { size: { w: number; h: number }; rects: Record<number, Rect> };

function seatEl(el: HTMLElement, seat: number): HTMLElement | null {
  const desk = el.querySelector<HTMLElement>(`[data-seat="${seat}"][data-desk-seat]`);
  const any = desk ?? [...el.querySelectorAll<HTMLElement>(`[data-seat="${seat}"]`)].find(e => e.getBoundingClientRect().width > 0);
  return any && any.getBoundingClientRect().width > 0 ? any : null;
}

function seatRect(el: HTMLElement, seat: number): DOMRect | null {
  return seatEl(el, seat)?.getBoundingClientRect() ?? null;
}

function shown(el: HTMLElement, sel: string): HTMLElement | null {
  return [...el.querySelectorAll<HTMLElement>(sel)].find(e => e.getBoundingClientRect().width > 0) ?? null;
}

const boxOf = (e: HTMLElement) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };

function useSeats(box: React.RefObject<HTMLDivElement | null>, seats: readonly number[], on: boolean): Seats | null {
  const [at, setAt] = useState<Seats | null>(null);
  const key = seats.join(',');
  const last = useRef('');
  useSettle(box, () => {
    const el = box.current, b = el?.getBoundingClientRect();
    if (!el || !b || !el.offsetWidth) return false;
    const z = b.width / el.offsetWidth;
    const rects: Record<number, Rect> = {};
    for (const i of key.split(',').filter(Boolean).map(Number)) {
      const r = seatRect(el, i);
      if (r) rects[i] = { x: Math.round((r.left - b.left) / z), y: Math.round((r.top - b.top) / z), w: Math.round(r.width / z), h: Math.round(r.height / z) };
    }
    const next = { size: { w: el.offsetWidth, h: el.offsetHeight }, rects }, text = JSON.stringify(next);
    if (text === last.current) return false;
    last.current = text;
    setAt(p => (p && JSON.stringify(p) === text ? p : next));
    return true;
  }, on);
  return on ? at : null;
}

function useNoFade(box: React.RefObject<HTMLDivElement | null>, key: number | undefined) {
  useLayoutEffect(() => {
    let raf = 0;
    const until = performance.now() + WHY_MS.shown + WHY_MS.out;
    const tick = () => {
      box.current?.querySelector('[data-why-table]')?.getAnimations({ subtree: true }).forEach(a => {
        const k = a.effect instanceof KeyframeEffect ? a.effect.getKeyframes() : [];
        if (a.effect?.getComputedTiming().iterations !== Infinity && k.some(f => f.opacity !== undefined) && !k.some(f => f.translate !== undefined)) a.finish();
      });
      if (performance.now() < until) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [box, key]);
}

function Raised({ box, seat }: { box: React.RefObject<HTMLDivElement | null>; seat: number }) {
  const at = useSeats(box, [seat], seat >= 0);
  const me = at?.rects[seat];
  if (!at || !me) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-20">
      <div className="absolute rounded" style={{ left: me.x, top: me.y, width: me.w, height: me.h, boxShadow: RAISED }} />
    </div>
  );
}

const TIMING = new Set(['offset', 'computedOffset', 'easing', 'composite']);
const kebab = (k: string) => k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

function easeBack(anims: readonly Animation[]): Animation[] {
  const moves = anims.flatMap(a => {
    const fx = a.effect;
    if (!(fx instanceof KeyframeEffect) || !fx.target) return [];
    const rest = fx.getKeyframes()[0], look = getComputedStyle(fx.target), keys = Object.keys(rest).filter(k => !TIMING.has(k));
    return [{ el: fx.target, from: Object.fromEntries(keys.map(k => [k, look.getPropertyValue(kebab(k))])), to: Object.fromEntries(keys.map(k => [k, rest[k]])) }];
  });
  anims.forEach(a => a.cancel());
  return moves.map(m => m.el.animate([m.from, m.to], { duration: WHY_SWITCH_MS.back, easing: 'ease-out' }));
}

function Zoom({ box, seat, back, onDone }: { box: React.RefObject<HTMLDivElement | null>; seat: number; back: boolean; onDone: () => void }) {
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  const home = useRef(() => {});
  useEffect(() => {
    let raf = 0, anims: Animation[] = [], card: HTMLElement | null = null, gone = false;
    const settle = () => { card?.removeAttribute('data-why-lift'); };
    const land = () => { if (gone) return; settle(); done.current(); };
    const start = () => {
      const root = box.current, c = root && seatEl(root, seat), t = root && shown(root, '[data-desk-table], [data-oval]');
      if (!c || !t) { raf = requestAnimationFrame(start); return; }
      card = c;
      c.setAttribute('data-why-lift', String(seat));
      const ms = { duration: liftMs() }, hidden = hiddenFrames(), look = getComputedStyle(t);
      const anim = t.animate(zoomFrames(zoomOf(boxOf(c), boxOf(t))), ms);
      anims = [anim];
      for (let e: Element = c; e !== t && e.parentElement; e = e.parentElement) for (const o of e.parentElement.children) if (o !== e) anims.push(o.animate(hidden, ms));
      for (const td of t.querySelectorAll('td')) anims.push(td.animate(holdFrames({ borderColor: getComputedStyle(td).borderColor }, { borderColor: 'transparent' }), ms));
      anims.push(t.animate(holdFrames({ backgroundColor: look.backgroundColor, boxShadow: look.boxShadow }, { backgroundColor: 'transparent', boxShadow: 'none' }), ms));
      anim.finished.then(land, () => {});
    };
    const wait = window.setTimeout(() => { raf = requestAnimationFrame(start); }, WHY_MS.shown);
    home.current = () => {
      clearTimeout(wait);
      cancelAnimationFrame(raf);
      if (!anims.length) return land();
      anims = easeBack(anims);
      Promise.all(anims.map(a => a.finished)).then(land, () => {});
    };
    return () => {
      gone = true;
      clearTimeout(wait);
      cancelAnimationFrame(raf);
      anims.forEach(a => a.cancel());
      settle();
    };
  }, [box, seat]);
  useEffect(() => { if (back) home.current(); }, [back]);
  return null;
}

const FADED = ':scope > :not([data-why-table]), [data-why-table] :is([data-seat], [data-felt] > *, [data-bet], [data-reasoning-panel] > *, [data-caption] > *, [data-why-source])';
const FADE_OUT: Keyframe[] = [{ filter: 'opacity(0)' }];
const FADE_IN: Keyframe[] = [{ filter: 'opacity(0)' }, { filter: 'opacity(1)' }];

function useSwap(box: React.RefObject<HTMLDivElement | null>, leaving: boolean, swap: number, onOut: () => void) {
  const out = useRef(onOut);
  useEffect(() => { out.current = onOut; });
  useLayoutEffect(() => {
    const el = box.current;
    if (!leaving || !el) return;
    const anims = [...el.querySelectorAll(FADED)].map(e => e.animate(FADE_OUT, { duration: WHY_SWITCH_MS.out, easing: 'ease-in', fill: 'forwards' }));
    Promise.all(anims.map(a => a.finished)).then(() => out.current(), () => {});
    return () => anims.forEach(a => a.cancel());
  }, [box, leaving]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!swap || !el) return;
    const anims = [...el.querySelectorAll(FADED)].map(e => e.animate(FADE_IN, { duration: WHY_SWITCH_MS.in, easing: 'ease-out' }));
    return () => anims.forEach(a => a.cancel());
  }, [box, swap]);
}

const PRESSED = { ...BUTTON_STYLE, background: 'transparent' };
const SLIDE = { '--slide-ms': `${WHY_SWITCH_MS.out + WHY_SWITCH_MS.in}ms`, boxShadow: `inset 0 0 0 1px ${TEXT}`, background: 'rgba(55, 53, 47, 0.06)' } as React.CSSProperties;

function Picks({ picks, at, onPick }: { picks: readonly WhyPick[]; at: number; onPick: (hand: number) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<Rect | null>(null);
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

function Scrubber({ ticks, beat, beats, onEvent }: { ticks: WhyTick[]; beat: number; beats: readonly Beat[]; onEvent: (e: WhyEvent) => void }) {
  const at = beatAt(beat, beats);
  const i = tickAt(ticks, beat);
  const now = ticks[i];
  const onSeek = (b: number) => onEvent({ kind: 'seek', beat: b });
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
            aria-label={`Decision ${k + 1}, ${t.player}${t.featured ? ', the bad move' : ''}`} title={`${t.player} · ${t.street}`} onClick={() => onSeek(t.beat)}
            className="absolute top-0 h-ctl-sm w-ctl-sm -translate-x-1/2 grid place-items-center cursor-pointer group" style={{ left: `${t.at * 100}%` }}>
            <span aria-hidden className="block rounded-full group-hover:scale-125 motion-safe:transition-transform"
              style={{ width: size, height: size, background: t.featured ? BLUNDER_RED : played ? BLUE : 'white', boxShadow: t.featured ? '0 0 0 2px white' : played ? '0 0 0 2px white' : `inset 0 0 0 1.5px ${MUTED}` }} />
          </button>
        );
      })}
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


function tablesAt(hands: readonly WhyHand[], beats: readonly (readonly Beat[])[], play: WhyPlay, now: number): Tables {
  const h = hands[play.hand];
  const t = whyFrames(h, beats[play.hand][play.beat]).reduce<Tables>((acc, m) => applyMessage(acc, m, now), {});
  arrive(t);
  return t;
}

function gameOf(tables: Tables, key: string): Game {
  const all = keyedTables(tables);
  const table = tableFor(all, key, key) ?? EMPTY_TABLE;
  return {
    gameState: table.gameState, dealAt: table.dealAt, connection: 'open', gaveUp: false, tableNotice: table.notice, displayState: table.display,
    clock: table.clock, buttonDetermination: table.buttonDetermination, stats: null, tables: all, epoch: 0, retry: () => {},
  };
}

async function loadHands(): Promise<{ picks: WhyPick[]; hands: WhyHand[] }> {
  const index = (await (await fetch('/why/index.json')).json()) as WhyIndexEntry[];
  const hands = await Promise.all(index.flatMap(e => (e.file ? [e.file] : [])).map(async f => (await (await fetch(`/why/${f}`)).json()) as WhyHand));
  return { picks: whyPicks(index), hands };
}

export type WhySlot = { w: number; h: number };

const fade = (on: boolean, instant = false) => `${instant ? '' : `motion-safe:duration-(--fade-ms) ${on ? 'motion-safe:transition-opacity' : 'motion-safe:transition-[opacity,visibility]'}`} ${on ? '' : 'opacity-0 invisible'}`;

const SIDE = { paddingTop: TABLE_CHROME.above, paddingBottom: TABLE_CHROME.below } as const;

type WhyProps = { shown: boolean; on: boolean; instant: boolean; late: boolean; slot: WhySlot | null; warm?: boolean };

function useSideShift(side: React.RefObject<HTMLDivElement | null>, block: React.RefObject<HTMLDivElement | null>) {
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

export default function WhyReplay({ shown: viewShown, on, instant, late, slot, warm = false }: WhyProps) {
  const after = late ? 'motion-safe:delay-(--fade-ms)' : '';
  const reduce = !!useReducedMotion();
  const visible = useTabVisible();
  const layout = useLayout();
  const [data, setData] = useState<{ picks: WhyPick[]; hands: WhyHand[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const beats = useMemo(() => data?.hands.map(whyBeats) ?? [], [data]);

  const [wanted, setWanted] = useState(viewShown || warm);
  if (!wanted && (viewShown || warm)) setWanted(true);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    loadHands().then(d => {
      if (!live) return;
      const b = d.hands.map(whyBeats), play = whyStart(reduce, b);
      setData(d);
      setState({ play, tables: tablesAt(d.hands, b, play, Date.now()), round: 0, load: 0, lifting: !reduce, next: null, swap: 0 });
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [reduce, wanted]);

  const send = (e: WhyEvent) => {
    if (!data) return;
    setState(s => {
      if (!s) return s;
      if (s.next || (!reduce && e.kind === 'pick')) {
        const from = s.next?.play ?? s.play, play = whyAfter(from, e, beats, reduce);
        return play === from ? s : { ...s, next: { play, e, eased: s.next?.eased ?? s.lifting } };
      }
      const play = whyAfter(s.play, e, beats, reduce);
      if (play === s.play) return s;
      const same = play.hand === s.play.hand && play.beat === s.play.beat;
      const loads = !reduce && whyLoads(s.play, play, e);
      return {
        play, tables: same ? s.tables : tablesAt(data.hands, beats, play, Date.now()), next: null, swap: s.swap,
        round: s.round + (loads || whyJump(s.play, play, e) ? 1 : 0), load: s.load + (loads ? 1 : 0), lifting: loads || (same && s.lifting),
      };
    });
  };
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });
  const swapIn = () => {
    if (!data) return;
    setState(s => {
      if (!s?.next) return s;
      const { play, e } = s.next, loads = whyLoads(s.play, play, e);
      return { play, tables: tablesAt(data.hands, beats, play, Date.now()), round: s.round + 1, load: s.load + (loads ? 1 : 0), lifting: loads, next: null, swap: s.swap + 1 };
    });
  };

  const box = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const block = useRef<HTMLDivElement>(null);
  const shift = useSideShift(side, block);
  useNoFade(box, state?.round);
  const hand = data && state ? data.hands[state.play.hand] : null;
  const d = hand ? featuredOf(hand) : null;
  const handBeats = state ? beats[state.play.hand] : undefined;
  const stop = handBeats ? stopOf(handBeats) : -1;
  const atMoment = !!state && state.play.beat === stop && stop >= 0;
  const atResult = !!state && !!handBeats && handBeats[state.play.beat]?.kind === 'result';
  const game = useMemo(() => (state && hand ? gameOf(state.tables, hand.table) : null), [state, hand]);
  const round = state?.round ?? 0;
  const value = useMemo(() => (game && hand ? { ...liveValueOf(game, hand.table), wake: round } : null), [game, hand, round]);
  const bb = hand?.bigBlind ?? 10;
  const useBB = useSyncExternalStore(subscribeAmounts, isBB, () => false);
  const move = d ? pillLabel(d, useBB ? bb : null) : '';
  const liftKey = state && !reduce && state.lifting ? state.load : null;
  const lifting = liftKey !== null;
  const running = !!state && state.play.playing && on && visible && !reduce && !lifting && !state.next;
  useSwap(box, !!state?.next && !lifting, state?.swap ?? 0, swapIn);
  const beat = state && beats[state.play.hand]?.[state.play.beat];
  const beatKey = state ? `${state.round}:${state.play.hand}:${state.play.beat}` : '';
  useEffect(() => {
    if (!running || !beat) return;
    const t = setTimeout(() => sendRef.current({ kind: 'elapsed' }), beat.ms);
    return () => clearTimeout(t);
  }, [running, beat, beatKey]);
  const landed = useCallback(() => setState(s => (s && s.load === liftKey ? { ...s, lifting: false } : s)), [liftKey]);
  const shown = useMemo(() => panelState(game?.displayState ?? null, d), [game, d]);
  const turnKey = shown && hand && state ? `${state.round}:${hand.handNumber}:${shown.turn}` : '';
  const chosen = state ? state.next?.play ?? state.play : null;
  const chosenBeats = chosen ? beats[chosen.hand] : undefined;
  const ticks = useMemo(() => (data && chosen && chosenBeats ? whyTicks(data.hands[chosen.hand], chosenBeats) : []), [data, chosen, chosenBeats]);
  const icon = (label: string, kind: string, onClick: () => void, Glyph: typeof Play, off = false) => (
    <button type="button" data-why-control={kind} aria-label={label} title={label} onClick={onClick} disabled={off}
      className={`${ICON_BUTTON} disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white`} style={BUTTON_STYLE}>
      <Glyph size={CONTROL.md.icon} weight="bold" aria-hidden />
    </button>
  );

  const blunder = atMoment && !!d && !!shown && shown.turn === d.turn && shown.phase !== 'thinking';
  const blank = !game?.gameState?.players.length;
  const badge = (className: string) => (blunder ? <BlunderBadge size={REPLY_BADGE} className={className} /> : null);
  const under = (
    <div data-why-panel data-actor-name={shown?.playerName ?? ''}>
      {layout !== 'phone' && <div className="max-md:hidden md:-mb-s6"><ReasoningPanel displayState={shown} clock={null} turnKey={turnKey} blank={blank} mark={badge('-mt-s3 -mb-s1')} /></div>}
      {layout !== 'desk' && <div className="md:hidden"><Caption displayState={shown} turnKey={turnKey} blank={blank} mark={badge('-mt-s2 -mb-s1 ml-s1')} /></div>}
    </div>
  );
  const head = (
    <div className="mb-s1 flex items-center justify-between gap-s3 h-8 shrink-0 min-w-0">
      {hand ? <SourceLine hand={hand} /> : <span />}
      <ReplayTag hidden={late} />
    </div>
  );
  const size = slot ? { '--why-tw': `${slot.w}px`, '--why-th': `${slot.h}px` } as React.CSSProperties : undefined;

  return (
    <section data-why-replay aria-label="Real bad hands, replayed" data-hand={hand?.handNumber} data-beat={state?.play.beat}
      data-playing={state?.play.playing ? '' : undefined} data-lift={lifting ? 'on' : 'done'}
      className="self-stretch min-w-0 flex flex-col gap-s4 md:grid md:items-start md:gap-x-0 md:grid-cols-[var(--why-tw,minmax(0,1fr))_minmax(0,1fr)]" style={size}>
      <div className="max-md:contents md:flex md:flex-col md:gap-s3 min-w-0">
        <div ref={box} data-why-frame data-why-group className={`max-md:order-1 relative z-40 min-w-0 md:w-(--why-tw) md:h-(--why-th) ${fade(viewShown, instant)} ${viewShown ? 'visible' : ''}`}>
          <div data-why-table className="h-full flex flex-col min-h-0">
            {value && (
              <TableBigBlind.Provider value={bb}>
                <LiveCtx.Provider value={value}>
                  <LiveTable fill status={head} under={under} quiet={!!d && value.actor === d.seat} />
                </LiveCtx.Provider>
              </TableBigBlind.Provider>
            )}
          </div>
          {d && !lifting && !state?.next?.eased && <Raised box={box} seat={d.seat} />}
          {d && <SeatMove box={box} seat={d.seat} move={move} show={atMoment} />}
          {d && lifting && on && visible && <Zoom key={liftKey} box={box} seat={d.seat} back={!!state?.next} onDone={landed} />}
        </div>
        {chosen && chosenBeats && (
          <div role="group" aria-label="Replay controls" className={`max-md:order-2 md:mt-s6 flex flex-wrap md:flex-nowrap items-center max-md:justify-between gap-s2 min-w-0 shrink-0 md:w-(--why-tw) ${fade(viewShown)} ${after}`}>
            {icon('Previous action', 'previous', () => send({ kind: 'step', by: -1 }), CaretLeft, stepTo(chosenBeats, chosen.beat, -1) === null)}
            {!reduce && icon(chosen.playing ? 'Pause' : 'Play', 'toggle', () => send({ kind: 'toggle' }), chosen.playing ? Pause : Play)}
            <div className="flex-1 min-w-0 px-s2 flex max-md:basis-full max-md:order-first"><Scrubber ticks={ticks} beat={chosen.beat} beats={chosenBeats} onEvent={send} /></div>
            {icon('Next action', 'next', () => send({ kind: 'step', by: 1 }), CaretRight, stepTo(chosenBeats, chosen.beat, 1) === null)}
            {!reduce && icon('Replay', 'replay', () => send({ kind: 'replay' }), ArrowCounterClockwise)}
          </div>
        )}
      </div>
      <div ref={side} className={`max-md:contents md:self-start md:h-(--why-th) md:flex md:items-center md:justify-center min-w-0 ${fade(viewShown)} ${after}`} style={SIDE}>
        <div ref={block} className="max-md:contents md:relative md:flex md:flex-col md:items-center md:gap-s6" style={shift ? { left: shift } : undefined}>
          <div className="max-md:order-0 flex flex-col gap-s2 text-title leading-8 font-bold shrink-0 md:text-center">{WHY.map(line => <p key={line} className="whitespace-nowrap">{line}</p>)}</div>
          {data && chosen && (
            <div className="max-md:order-5 flex flex-col min-w-0">
              <Picks picks={data.picks} at={chosen.hand} onPick={hand => send({ kind: 'pick', hand })} />
            </div>
          )}
          {hand && d && (
            <div className="max-md:order-3 flex flex-col gap-s1 min-w-0 shrink-0 md:absolute md:top-full md:inset-x-0 md:mt-s4 md:items-center">
              <p data-why-result data-shown={atResult ? '' : undefined} className={`text-lead leading-6 font-bold tabular-nums whitespace-nowrap ${atResult ? '' : 'invisible'}`} style={{ color: BLUNDER_RED }}>
                {resultLine(hand, d)}
              </p>
            </div>
          )}
          {failed && <p className="max-md:order-1 text-body" style={{ color: MUTED }}>The hands could not be loaded.</p>}
        </div>
      </div>
    </section>
  );
}
