"use client";

import { memo, useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { animate, motion, useReducedMotion } from "motion/react";
import { PlayerState } from "@/lib/api";
import { RIFFLE, playSound } from "@/lib/sound";
import { deckSize, useCardSize } from "@/lib/tableSwitches";
import { CARD_CLASS } from "@/lib/sizes";
import { checkVisible } from "@/lib/visible";
import { type Arrival, CARD_FLIGHT, type DeckChange, type DeckPhase, PUSH, type MotionFrame, type ShuffleMemo, type Surface, animationsFor, arrivalOf, dealStart, motionFrame, shuffleOf, shuffleWait, winnersKey } from "@/lib/tableMotion";

const FLIGHT = 0.4;

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
const noSubscribe = () => () => {};

type Snapshot = MotionFrame & {
  betAt: Record<string, { x: number; y: number }>;
};

type Root = Pick<ParentNode, 'querySelectorAll'>;

function visibleRect(root: Root, selector: string): DOMRect | null {
  for (const el of root.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();
    if ((r.width > 0 || r.height > 0) && checkVisible(el, { visibilityProperty: true })) return r;
  }
  return null;
}

function betsOf(s: Snapshot, root: Root, felt: DOMRect, players: PlayerState[]) {
  players.forEach((p, idx) => {
    const r = visibleRect(root, `[data-bet="${idx}"]`);
    if (r) s.betAt[p.id] = { x: r.left + r.width / 2 - felt.left, y: r.top + r.height / 2 - felt.top };
  });
}

export function onScreen(root: Root) {
  const r = visibleRect(root, '[data-felt]');
  return !document.hidden && !!r && r.bottom > 0 && r.top < window.innerHeight;
}

const BACK = 'rounded card-back shadow-[0_0_0_1px_rgba(255,255,255,0.85),0_1px_2px_rgba(15,15,15,0.25)]';
const FLIGHT_CLASS = {
  card: `absolute left-0 top-0 -ml-3.5 -mt-5 ${CARD_CLASS[0]} opacity-0 will-change-transform ${BACK}`,
  chip: 'absolute left-0 top-0 -ml-[7px] -mt-[4px] w-3.5 h-[7px] rounded-[50%] bg-white opacity-0 will-change-transform shadow-[0_0_0_0.6px_#37352f,0_2px_0_#37352f]',
};

function stageZoom(root: Root) {
  const felt = [...root.querySelectorAll<HTMLElement>('[data-felt]')].find(e => e.offsetWidth > 0);
  return felt ? felt.getBoundingClientRect().width / felt.offsetWidth : 1;
}

function fly(layer: HTMLElement, kind: 'chip' | 'card', from: Box | null, to: Box | null, delay: number, z: number) {
  if (!from || !to) return;
  const el = document.createElement('div');
  el.className = FLIGHT_CLASS[kind];
  el.dataset.flight = kind;
  layer.appendChild(el);
  const [x0, y0] = [from.left + from.width / 2, from.top + from.height / 2];
  const [x1, y1] = [to.left + to.width / 2, to.top + to.height / 2];
  if (kind === 'card') {
    const card = deckSize();
    Object.assign(el.style, { width: `${card.w}px`, height: `${card.h}px`, marginLeft: `${-card.w / 2}px`, marginTop: `${-card.h / 2}px` });
    animate(el, { x: [x0, x1], y: [y0, y1], scale: [z, z], opacity: [1, 1] }, { duration: CARD_FLIGHT, delay, ease: 'easeOut' }).then(() => el.remove());
    return;
  }
  const lift = Math.min(60 * z, 20 * z + Math.hypot(x1 - x0, y1 - y0) * 0.15);
  animate(el, { x: [x0, x1], y: [y0, (y0 + y1) / 2 - lift, y1], scale: [z, z], opacity: [1, 1, 0] }, {
    x: { duration: FLIGHT, delay, ease: 'easeOut' },
    scale: { duration: FLIGHT, delay },
    y: { duration: FLIGHT, delay, times: [0, 0.4, 1], ease: ['easeOut', 'easeIn'] },
    opacity: { duration: FLIGHT, delay, times: [0, 0.8, 1] },
  }).then(() => el.remove());
}

function push(layer: HTMLElement, from: Box | null, to: Box | null, z: number) {
  if (!from || !to) return;
  const [x0, y0] = [from.left + from.width / 2, from.top + from.height / 2];
  const [x1, y1] = [to.left + to.width / 2, to.top + to.height / 2];
  for (let k = 0; k < PUSH.chips; k++) {
    const el = document.createElement('div');
    el.className = FLIGHT_CLASS.chip;
    el.dataset.flight = 'push';
    layer.appendChild(el);
    const up = k * PUSH.rise * z;
    animate(el, { x: [x0, x1], y: [y0 - up, y1 - up], scale: [z, z], opacity: [1, 1, 1, 0] }, {
      x: { duration: PUSH.duration, ease: [0.45, 0, 0.2, 1] },
      y: { duration: PUSH.duration, ease: [0.45, 0, 0.2, 1] },
      scale: { duration: PUSH.duration },
      opacity: { duration: PUSH.duration + 0.15, times: [0, 0.5, 0.85, 1] },
    }).then(() => el.remove());
  }
}

export function Deck({ phase }: { phase: DeckPhase }) {
  const size = useCardSize(), box = deckSize(size);
  return (
    <motion.div
      data-deck={phase}
      className="relative"
      style={{ width: box.w, height: box.h }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
    >
      {Array.from({ length: RIFFLE.cards }, (_, k) => <RiffleCard key={k} k={k} spread={Math.round((34 * box.w) / 44)} />)}
    </motion.div>
  );
}

const RiffleCard = memo(function RiffleCard({ k, spread }: { k: number; spread: number }) {
  const side = k % 2 ? 1 : -1;
  const at = (s: number) => s / RIFFLE.length;
  const fall = RIFFLE.start + k * RIFFLE.gap;
  const lean = (((k * 7) % 5) - 2) * 1.5;
  return (
    <motion.div
      className={`absolute inset-0 ${BACK}`}
      style={{ zIndex: k, y: -k * 0.5 }}
      animate={{ x: [0, side * spread, side * spread, 0, 0, 0], rotate: [0, side * 8, side * 8, lean, lean, 0] }}
      transition={{ duration: RIFFLE.length, times: [0, at(RIFFLE.start - 0.04), at(fall), at(fall + RIFFLE.land), at(RIFFLE.square), 1], ease: 'easeInOut' }}
    />
  );
});

type Due = { at: string; timer: ReturnType<typeof setTimeout> } | null;
const clearDue = (due: { current: Due }) => { if (due.current) clearTimeout(due.current.timer); due.current = null; };

interface TableMotionProps {
  players: PlayerState[];
  handNumber: number;
  boardCount: number;
  winnerIdxs: number[];
  nextDealAt: number | null;
  onDeck: (change: DeckChange) => void;
  notice?: boolean;
  view?: string | null;
  ended?: boolean;
  surface?: Surface;
  epoch?: number;
}

export default function TableMotion({ players, handNumber, boardCount, winnerIdxs, nextDealAt, onDeck, notice = false, view, ended = false, surface = 'table', epoch = 0 }: TableMotionProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const flightEpoch = useRef<number | null>(null);
  const prev = useRef<Snapshot | null>(null);
  const blind = useRef<PlayerState[] | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const reduce = useReducedMotion();
  const winners = winnersKey(handNumber, winnerIdxs);
  const dealt = useEffectEvent((at: number, leaves: number) => onDeck({ kind: 'deal', at, hand: handNumber, leaves }));

  useEffect(() => {
    const at = Date.now();
    const animateChange = (): number => {
      const root: Root = anchor.current?.parentElement ?? document;
      const before = prev.current;
      const seen = onScreen(root);
      const felt = seen ? visibleRect(root, '[data-felt]') : null;
      const bet = (idx: number) => visibleRect(root, `[data-bet="${idx}"]`);
      const now: Snapshot = { ...motionFrame(view, handNumber, players, boardCount, winners), betAt: {} };
      if (felt) betsOf(now, root, felt, players);
      blind.current = felt ? null : players;
      prev.current = now;
      const arrival: Arrival = flightEpoch.current === null ? 'load' : flightEpoch.current !== epoch ? 'reconnect' : 'live';
      flightEpoch.current = epoch;
      const plan = animationsFor(before, now, arrival);
      if (!before || plan.kind === 'none') return 0;
      if (plan.kind === 'adopt') {
        timers.current.forEach(clearTimeout);
        timers.current = [];
        layerRef.current?.replaceChildren();
        return 0;
      }

      const { newHand } = plan;
      if (newHand) {
        timers.current.forEach(clearTimeout);
        timers.current = [];
      }
      if (!seen) return 0;
      const layer = reduce ? null : layerRef.current;
      const z = stageZoom(root);
      const seat = (idx: number) => visibleRect(root, `[data-seat="${idx}"]`);

      let leaves = 0;
      if (newHand) {
        layer?.replaceChildren();
        if (plan.deal) {
          const from = visibleRect(root, '[data-deck]') ?? visibleRect(root, '[data-felt-cards]');
          players.forEach((p, idx) => {
            p.holeCards?.forEach((_, round) => {
              const delay = dealStart(players, idx, round);
              if (layer) leaves = Math.max(leaves, delay);
              if (layer) fly(layer, 'card', from, visibleRect(root, `[data-seat="${idx}"] [data-hole] > :nth-child(${round + 1})`), delay, z);
              timers.current.push(setTimeout(() => playSound('deal'), (delay + CARD_FLIGHT) * 1000));
            });
          });
        }
      }

      const pot = visibleRect(root, '[data-pot]');
      const betWas = (id: string): Box | null => {
        const at = before.betAt[id];
        return at && felt ? { left: felt.left + at.x, top: felt.top + at.y, width: 0, height: 0 } : null;
      };
      players.forEach((p, idx) => {
        if (layer && plan.chipsOut.includes(p.id)) fly(layer, 'chip', seat(idx), (p.currentBet > 0 && bet(idx)) || pot, 0, z);
        if (layer && plan.betsToPot.includes(p.id)) fly(layer, 'chip', betWas(p.id), pot, 0, z);
        if (layer && plan.pushes.includes(p.id)) push(layer, seat(idx), (p.currentBet > 0 && bet(idx)) || pot, z);
      });
      if (plan.pushes.length) playSound('push');
      const chips = plan.chipsOut.length > 0 || plan.betsToPot.length > 0;
      if (chips) playSound('chip');

      if (plan.showdown) {
        const after = chips ? FLIGHT : 0;
        winnerIdxs.forEach((idx, i) => {
          if (layer) fly(layer, 'chip', visibleRect(root, '[data-pot]'), seat(idx), after + i * 0.06, z);
        });
        playSound('showdown');
      }
      return leaves;
    };
    dealt(at, at + animateChange() * 1000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [players, handNumber, boardCount, winners, reduce, epoch]);

  const memo = useRef<ShuffleMemo | null>(null);
  const shuffleEpoch = useRef<number | null>(null);
  const away = useRef(false);
  const due = useRef<Due>(null);
  const played = useRef('');
  const riffle = useEffectEvent((at: string, deckToo: boolean) => {
    due.current = null;
    played.current = at;
    if (away.current || !onScreen(anchor.current?.parentElement ?? document)) return;
    if (!deckToo) {
      playSound('shuffle');
      return;
    }
    onDeck({ kind: 'shuffle', at: Date.now(), view, epoch, hand: handNumber, riffleMs: RIFFLE.length * 1000, dealAt: nextDealAt });
    requestAnimationFrame(() => playSound('shuffle'));
  });
  useEffect(() => {
    const root: Root = anchor.current?.parentElement ?? document;
    const shown = onScreen(root);
    const arrival = arrivalOf(memo.current !== null, shuffleEpoch.current !== epoch, away.current);
    shuffleEpoch.current = epoch;
    away.current = !shown;
    const { memo: next, deck: deckToo, at } = shuffleOf(memo.current, { view, hand: handNumber, ended, dealAt: nextDealAt, notice, onScreen: shown, reduce: !!reduce }, surface, arrival);
    memo.current = next;
    if (due.current?.at === at) return;
    clearDue(due);
    const wait = at && at !== played.current ? shuffleWait(nextDealAt, Date.now(), RIFFLE.length) : -1;
    if (wait >= 0) due.current = { at, timer: setTimeout(() => riffle(at, deckToo), wait) };
  }, [players, handNumber, ended, nextDealAt, notice, view, epoch, surface, reduce]);
  useEffect(() => {
    const root = anchor.current?.parentElement;
    const leave = () => { away.current = true; clearDue(due); };
    const look = () => {
      const felt = blind.current && prev.current && root && onScreen(root) ? visibleRect(root, '[data-felt]') : null;
      if (felt) { betsOf(prev.current!, root!, felt, blind.current!); blind.current = null; }
    };
    const onVisibility = () => { if (document.hidden) leave(); else look(); };
    document.addEventListener('visibilitychange', onVisibility);
    const seen = new Map<Element, boolean>();
    const io = new IntersectionObserver(es => {
      for (const e of es) seen.set(e.target, e.isIntersecting);
      if (![...seen.values()].some(Boolean)) leave();
      else look();
    });
    root?.querySelectorAll('[data-felt]').forEach(f => io.observe(f));
    return () => { document.removeEventListener('visibilitychange', onVisibility); io.disconnect(); clearDue(due); };
  }, []);

  useEffect(() => {
    const pending = timers;
    return () => pending.current.forEach(clearTimeout);
  }, []);

  const body = useSyncExternalStore(noSubscribe, () => document.body, () => null);
  return (
    <>
      <span ref={anchor} hidden />
      {body && createPortal(<div ref={layerRef} aria-hidden className="pointer-events-none fixed inset-0 z-40 overflow-hidden" />, body)}
    </>
  );
}
