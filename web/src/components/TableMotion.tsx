"use client";

import { memo, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { animate, motion, useReducedMotion } from "motion/react";
import { PlayerState } from "@/lib/api";
import { RIFFLE, playSound } from "@/lib/sound";
import { deckSize, useCardLook, useCardSize } from "@/lib/tableSwitches";
import { CARD_CLASS } from "@/lib/sizes";
import { CARD_FLIGHT, type MotionFrame, type ViewEntry, animationsFor, dealStart, entryOnView, motionFrame, shuffleHand, shuffleWait, winnersKey } from "@/lib/tableMotion";

export { CARD_FLIGHT };
const FLIGHT = 0.4;

export { dealStart };

export type DeckPhase = 'riffle' | 'ready';

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
const noSubscribe = () => () => {};

type Snapshot = MotionFrame & {
  betAt: Record<string, { x: number; y: number }>;
};

function visibleRect(selector: string): DOMRect | null {
  for (const el of document.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();
    if ((r.width > 0 || r.height > 0) && el.checkVisibility({ visibilityProperty: true })) return r;
  }
  return null;
}

function onScreen() {
  const r = visibleRect('[data-felt]');
  return !document.hidden && !!r && r.bottom > 0 && r.top < window.innerHeight;
}

const BACK = 'rounded card-back shadow-[0_0_0_1px_rgba(255,255,255,0.85),0_1px_2px_rgba(15,15,15,0.25)]';
const FLIGHT_CLASS = {
  card: `absolute left-0 top-0 -ml-3.5 -mt-5 ${CARD_CLASS[0]} opacity-0 will-change-transform ${BACK}`,
  chip: 'absolute left-0 top-0 -ml-[7px] -mt-[4px] w-3.5 h-[7px] rounded-[50%] bg-white opacity-0 will-change-transform shadow-[0_0_0_0.6px_#37352f,0_2px_0_#37352f]',
};

function stageZoom() {
  const felt = [...document.querySelectorAll<HTMLElement>('[data-felt]')].find(e => e.offsetWidth > 0);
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

export function Deck({ phase }: { phase: DeckPhase }) {
  const size = useCardSize(), box = deckSize(size, useCardLook());
  return (
    <motion.div
      data-deck={phase}
      className="relative"
      style={{ width: box.w, height: box.h }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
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

interface TableMotionProps {
  players: PlayerState[];
  handNumber: number;
  boardCount: number;
  winnerIdxs: number[];
  nextDealAt: number | null;
  onDeck: (phase: DeckPhase | null) => void;
  notice?: boolean;
  view?: string | null;
  ended?: boolean;
}

export default function TableMotion({ players, handNumber, boardCount, winnerIdxs, nextDealAt, onDeck, notice = false, view, ended = false }: TableMotionProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const prev = useRef<Snapshot | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const deck = useRef<DeckPhase | null>(null);
  const reduce = useReducedMotion();
  const winners = winnersKey(handNumber, winnerIdxs);
  const showDeck = useEffectEvent((phase: DeckPhase | null) => {
    deck.current = phase;
    onDeck(phase);
  });

  useEffect(() => {
    const before = prev.current;
    const felt = visibleRect('[data-felt]');
    const bet = (idx: number) => visibleRect(`[data-bet="${idx}"]`);
    const now: Snapshot = { ...motionFrame(view, handNumber, players, boardCount, winners), betAt: {} };
    players.forEach((p, idx) => {
      const r = felt && bet(idx);
      if (felt && r) now.betAt[p.id] = { x: r.left + r.width / 2 - felt.left, y: r.top + r.height / 2 - felt.top };
    });
    prev.current = now;
    const plan = animationsFor(before, now);
    if (!before || plan.kind === 'none') return;
    if (plan.kind === 'adopt') {
      timers.current.forEach(clearTimeout);
      timers.current = [];
      layerRef.current?.replaceChildren();
      if (deck.current) showDeck(null);
      return;
    }

    const { newHand } = plan;
    if (newHand) {
      timers.current.forEach(clearTimeout);
      timers.current = [];
      if (deck.current === 'riffle') showDeck('ready');
    }
    if (!onScreen()) {
      if (newHand && deck.current) showDeck(null);
      return;
    }
    const layer = reduce ? null : layerRef.current;
    const z = stageZoom();
    const seat = (idx: number) => visibleRect(`[data-seat="${idx}"]`);

    if (newHand) {
      layer?.replaceChildren();
      if (plan.deal) {
        const from = visibleRect('[data-deck]') ?? visibleRect('[data-felt-cards]');
        let done = 0;
        players.forEach((p, idx) => {
          p.holeCards?.forEach((_, round) => {
            const delay = dealStart(players, idx, round);
            done = Math.max(done, delay + CARD_FLIGHT);
            if (layer) fly(layer, 'card', from, visibleRect(`[data-seat="${idx}"] [data-hole] > :nth-child(${round + 1})`), delay, z);
            timers.current.push(setTimeout(() => playSound('deal'), (delay + CARD_FLIGHT) * 1000));
          });
        });
        if (deck.current) timers.current.push(setTimeout(() => showDeck(null), done * 1000));
      }
    } else if (plan.boardCard) {
      playSound('deal');
    }

    const pot = visibleRect('[data-pot]');
    const betWas = (id: string): Box | null => {
      const at = before.betAt[id];
      return at && felt ? { left: felt.left + at.x, top: felt.top + at.y, width: 0, height: 0 } : null;
    };
    players.forEach((p, idx) => {
      if (layer && plan.chipsOut.includes(p.id)) fly(layer, 'chip', seat(idx), (p.currentBet > 0 && bet(idx)) || pot, 0, z);
      if (layer && plan.betsToPot.includes(p.id)) fly(layer, 'chip', betWas(p.id), pot, 0, z);
    });
    const chips = plan.chipsOut.length > 0 || plan.betsToPot.length > 0;
    if (chips) playSound('chip');

    if (plan.showdown) {
      const after = chips ? FLIGHT : 0;
      winnerIdxs.forEach((idx, i) => {
        if (layer) fly(layer, 'chip', visibleRect('[data-pot]'), seat(idx), after + i * 0.06, z);
      });
      playSound('showdown');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [players, handNumber, boardCount, winners, reduce]);

  const [entry, setEntry] = useState<ViewEntry>(null);
  const seen = entryOnView(entry, view, ended, handNumber);
  if (seen !== entry) setEntry(seen);
  const pauseOf = shuffleHand(entry, view, handNumber, nextDealAt, notice);
  const shuffle = useEffectEvent(() => {
    const wait = shuffleWait(nextDealAt, Date.now(), RIFFLE.length);
    if (wait < 0) return;
    const t = setTimeout(() => {
      if (!onScreen()) return;
      if (reduce) {
        playSound('shuffle');
        return;
      }
      showDeck('riffle');
      requestAnimationFrame(() => playSound('shuffle'));
      timers.current.push(
        setTimeout(() => showDeck('ready'), RIFFLE.length * 1000),
        setTimeout(() => showDeck(null), (RIFFLE.length + 3) * 1000),
      );
    }, wait);
    return () => clearTimeout(t);
  });
  useEffect(() => {
    if (pauseOf) return shuffle();
  }, [pauseOf]);

  useEffect(() => {
    const pending = timers;
    return () => pending.current.forEach(clearTimeout);
  }, []);

  const body = useSyncExternalStore(noSubscribe, () => document.body, () => null);
  return body && createPortal(<div ref={layerRef} aria-hidden className="pointer-events-none fixed inset-0 z-40 overflow-hidden" />, body);
}
