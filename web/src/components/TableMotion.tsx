"use client";

import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { animate, useReducedMotion } from "motion/react";
import { playSound } from "@/lib/sound";
import { HOLE_CARD, PHONE_CARD } from "@/lib/sizes";
import { CARD_BACK } from "@/lib/tokens";
import { isPhone, noSub } from "@/lib/layout";
import { CARD_FLIGHT, CHIP_FLIGHT, type DeckChange, type Flight, type Moment, type Pause, type Place, movesBetween, winnersKey } from "@/lib/tableMotion";
import { type Root, onScreen, rootOf, visibleRect } from "@/components/table/onScreen";
import { useOnScreenChange } from "@/components/table/useOnScreenChange";
import { useShuffle } from "@/components/table/useShuffle";

type Point = { x: number; y: number };
type Route = { from: Point; to: Point; delay: number; zoom: number };

const CARD_CLASS = `absolute left-0 top-0 opacity-0 will-change-transform ${CARD_BACK}`;
const CHIP_CLASS = 'absolute left-0 top-0 -ml-[7px] -mt-[4px] w-3.5 h-[7px] rounded-[50%] bg-white opacity-0 will-change-transform shadow-[0_0_0_0.6px_#37352f,0_2px_0_#37352f]';
const STACK = { duration: 0.75, chips: 6, rise: 2.5 } as const;
const STACK_EASE = [0.45, 0, 0.2, 1] as const;

const middleOf = (r: DOMRect | null): Point | null => r && { x: r.left + r.width / 2, y: r.top + r.height / 2 };

function launch(layer: HTMLElement, name: string, className: string) {
  const el = document.createElement('div');
  el.className = className;
  el.dataset.flight = name;
  layer.appendChild(el);
  return el;
}

function flyCard(layer: HTMLElement, { from, to, delay, zoom }: Route) {
  const el = launch(layer, 'card', CARD_CLASS), card = isPhone() ? PHONE_CARD : HOLE_CARD;
  Object.assign(el.style, { width: `${card.w}px`, height: `${card.h}px`, marginLeft: `${-card.w / 2}px`, marginTop: `${-card.h / 2}px` });
  animate(el, { x: [from.x, to.x], y: [from.y, to.y], scale: [zoom, zoom], opacity: [1, 1] }, { duration: CARD_FLIGHT, delay, ease: 'easeOut' }).then(() => el.remove());
}

function tossChip(layer: HTMLElement, { from, to, delay, zoom }: Route) {
  const el = launch(layer, 'chip', CHIP_CLASS), duration = CHIP_FLIGHT;
  const lift = Math.min(60 * zoom, 20 * zoom + Math.hypot(to.x - from.x, to.y - from.y) * 0.15);
  animate(el, { x: [from.x, to.x], y: [from.y, (from.y + to.y) / 2 - lift, to.y], scale: [zoom, zoom], opacity: [1, 1, 0] }, {
    x: { duration, delay, ease: 'easeOut' },
    scale: { duration, delay },
    y: { duration, delay, times: [0, 0.4, 1], ease: ['easeOut', 'easeIn'] },
    opacity: { duration, delay, times: [0, 0.8, 1] },
  }).then(() => el.remove());
}

function pushStack(layer: HTMLElement, { from, to, zoom }: Route) {
  const { duration } = STACK;
  for (let k = 0; k < STACK.chips; k++) {
    const el = launch(layer, 'push', CHIP_CLASS), up = k * STACK.rise * zoom;
    animate(el, { x: [from.x, to.x], y: [from.y - up, to.y - up], scale: [zoom, zoom], opacity: [1, 1, 1, 0] }, {
      x: { duration, ease: STACK_EASE },
      y: { duration, ease: STACK_EASE },
      scale: { duration },
      opacity: { duration: duration + 0.15, times: [0, 0.5, 0.85, 1] },
    }).then(() => el.remove());
  }
}

const FLY = { card: flyCard, chip: tossChip, stack: pushStack } satisfies Record<Flight['kind'], (layer: HTMLElement, route: Route) => void>;

function feltZoom(root: Root) {
  const felt = [...root.querySelectorAll<HTMLElement>('[data-felt]')].find(e => e.offsetWidth > 0);
  return felt ? felt.getBoundingClientRect().width / felt.offsetWidth : 1;
}

function betsOnFelt(root: Root, seats: number): (Point | null)[] {
  const felt = visibleRect(root, '[data-felt]');
  return Array.from({ length: seats }, (_, seat) => {
    const bet = felt && middleOf(visibleRect(root, `[data-bet="${seat}"]`));
    return bet && { x: bet.x - felt.left, y: bet.y - felt.top };
  });
}

function pointOf(root: Root, place: Place, bets: (Point | null)[]): Point | null {
  const middle = (selector: string) => middleOf(visibleRect(root, selector));
  switch (place.on) {
    case 'deck': return middle('[data-deck]') ?? middle('[data-felt-cards]');
    case 'pot': return middle('[data-pot]');
    case 'seat': return middle(`[data-seat="${place.seat}"]`);
    case 'bet': return middle(`[data-bet="${place.seat}"]`) ?? middle('[data-pot]');
    case 'holeCard': return middle(`[data-seat="${place.seat}"] [data-hole] > :nth-child(${place.round + 1})`);
    case 'sweptBet': {
      const felt = visibleRect(root, '[data-felt]'), bet = bets[place.seat];
      return felt && bet && { x: felt.left + bet.x, y: felt.top + bet.y };
    }
  }
}

function fly(layer: HTMLElement, root: Root, flights: Flight[], bets: (Point | null)[]) {
  const zoom = feltZoom(root);
  for (const { kind, from, to, delay } of flights) {
    const start = pointOf(root, from, bets), end = pointOf(root, to, bets);
    if (start && end) FLY[kind](layer, { from: start, to: end, delay, zoom });
  }
}

const lastCardLeaves = (flights: Flight[]) => Math.max(0, ...flights.filter(f => f.kind === 'card').map(f => f.delay)) * 1000;

function useFlights(now: Moment, reduce: boolean, anchor: React.RefObject<HTMLElement | null>, onDeck: (change: DeckChange) => void) {
  const layer = useRef<HTMLDivElement>(null);
  const last = useRef<{ moment: Moment; bets: (Point | null)[] | null } | null>(null);
  const sounds = useRef<ReturnType<typeof setTimeout>[]>([]);
  const play = useEffectEvent(() => {
    const at = Date.now(), root = rootOf(anchor), was = last.current;
    const { clear, flights, sounds: heard } = movesBetween(was?.moment ?? null, now);
    if (clear) {
      sounds.current.forEach(clearTimeout);
      sounds.current = [];
      layer.current?.replaceChildren();
    }
    const seen = root && onScreen(root) ? root : null, flown = seen && !reduce ? flights : [];
    last.current = { moment: now, bets: seen && betsOnFelt(seen, now.players.length) };
    if (seen && layer.current) fly(layer.current, seen, flown, was?.bets ?? []);
    if (seen) for (const { kind, at } of heard) {
      if (at) sounds.current.push(setTimeout(() => playSound(kind), at * 1000));
      else playSound(kind);
    }
    onDeck({ kind: 'deal', at, hand: now.hand, leaves: at + lastCardLeaves(flown) });
  });
  const winners = winnersKey(now);
  useEffect(() => { play(); }, [now.players, now.hand, winners, reduce, now.epoch]);
  useOnScreenChange(anchor, here => {
    const root = rootOf(anchor);
    if (here && root && last.current && !last.current.bets) last.current.bets = betsOnFelt(root, last.current.moment.players.length);
  });
  useEffect(() => () => sounds.current.forEach(clearTimeout), []);
  return layer;
}

export default function TableMotion({ now, pause, anchor, onDeck }: { now: Moment; pause: Pause; anchor: React.RefObject<HTMLElement | null>; onDeck: (change: DeckChange) => void }) {
  const reduce = !!useReducedMotion();
  const layer = useFlights(now, reduce, anchor, onDeck);
  useShuffle(now, pause, reduce, anchor, onDeck);
  const body = useSyncExternalStore(noSub, () => document.body, () => null);
  return body && createPortal(<div ref={layer} aria-hidden className="pointer-events-none fixed inset-0 z-40 overflow-hidden" />, body);
}
