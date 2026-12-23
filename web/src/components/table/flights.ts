import type { PlayerStatePayload } from '@/lib/contract';
import type { SoundKind } from '@/lib/sound';

export const DEAL_STAGGER = 0.14;
export const CARD_FLIGHT = 0.28;
export const CHIP_FLIGHT = 0.4;
const NEXT_WINNER = 0.06;
const SHUFFLE_CLEAR_MS = 1100;

type View = string | null | undefined;

export function dealOrder(players: readonly Pick<PlayerStatePayload, 'isButton'>[], idx: number) {
  const button = Math.max(0, players.findIndex(p => p.isButton));
  return (idx - button - 1 + players.length) % players.length;
}

function dealStart(players: readonly Pick<PlayerStatePayload, 'isButton'>[], idx: number, round: number) {
  return (round * players.length + dealOrder(players, idx)) * DEAL_STAGGER;
}

export type Moment = {
  view: View;
  epoch: number;
  hand: number;
  players: readonly Pick<PlayerStatePayload, 'id' | 'stack' | 'currentBet' | 'status' | 'isButton' | 'holeCards'>[];
  winners: readonly number[];
};
export type Place = { on: 'deck' | 'pot' } | { on: 'seat' | 'bet' | 'sweptBet'; seat: number } | { on: 'holeCard'; seat: number; round: number };
export type Flight = { kind: 'card' | 'chip' | 'stack'; from: Place; to: Place; delay: number };
export type Moves = { clear: boolean; flights: Flight[]; sounds: { kind: SoundKind; at: number }[] };

const POT: Place = { on: 'pot' };

export const winnersKey = ({ hand, winners }: Pick<Moment, 'hand' | 'winners'>) => (winners.length ? `${hand}:${winners.join(',')}` : '');

const cardFlights = (players: Moment['players']): Flight[] => players.flatMap((p, seat) =>
  (p.holeCards ?? []).map((_, round) => ({ kind: 'card', from: { on: 'deck' }, to: { on: 'holeCard', seat, round }, delay: dealStart(players, seat, round) })));

function chipFlights(was: Moment, now: Moment): Flight[] {
  const newHand = now.hand !== was.hand, before = new Map(was.players.map(p => [p.id, p]));
  const streetEnds = !newHand && now.players.every(p => p.currentBet === 0);
  return now.players.flatMap((p, seat) => {
    const old = before.get(p.id), from: Place = { on: 'seat', seat }, flights: Flight[] = [];
    const pays = newHand ? p.currentBet > 0 : !!old && p.stack < old.stack;
    const allIn = p.status === 'all-in' && old?.status !== 'all-in' && p.stack === 0;
    const to: Place = p.currentBet > 0 ? { on: 'bet', seat } : POT;
    if (pays && !allIn) flights.push({ kind: 'chip', from, to, delay: 0 });
    if (streetEnds && old && old.currentBet > 0) flights.push({ kind: 'chip', from: { on: 'sweptBet', seat }, to: POT, delay: 0 });
    if (pays && allIn) flights.push({ kind: 'stack', from, to, delay: 0 });
    return flights;
  });
}

export function movesBetween(was: Moment | null, now: Moment): Moves {
  if (!was || !now.players.length) return { clear: false, flights: [], sounds: [] };
  if (was.view !== now.view || was.epoch !== now.epoch) return { clear: true, flights: [], sounds: [] };
  const clear = now.hand !== was.hand;
  const cards = clear && was.hand > 0 ? cardFlights(now.players) : [];
  const chips = chipFlights(was, now), tossed = chips.some(f => f.kind === 'chip'), pushed = chips.some(f => f.kind === 'stack');
  const winners = winnersKey(now) !== winnersKey(was) ? now.winners : [];
  const wins = winners.map((seat, i): Flight => ({ kind: 'chip', from: POT, to: { on: 'seat', seat }, delay: (tossed ? CHIP_FLIGHT : 0) + i * NEXT_WINNER }));
  return {
    clear,
    flights: [...cards, ...chips, ...wins],
    sounds: [
      ...cards.map(f => ({ kind: 'deal' as const, at: f.delay + CARD_FLIGHT })),
      ...(pushed ? [{ kind: 'push' as const, at: 0 }] : []),
      ...(tossed ? [{ kind: 'chip' as const, at: 0 }] : []),
      ...(wins.length ? [{ kind: 'showdown' as const, at: 0 }] : []),
    ],
  };
}

export type Surface = 'table' | 'small' | 'about';
export type Pause = { ended: boolean; dealAt: number | null; notice: boolean; surface: Surface };
export type WatchedFrom = { view: View; epoch: number; hand: number };

export function shuffleOf(watched: WatchedFrom | null, { view, epoch, hand }: Pick<Moment, 'view' | 'epoch' | 'hand'>, { ended, dealAt, notice, surface }: Pause, onScreen: boolean): { watched: WatchedFrom | null; at: string } {
  if (!onScreen || surface !== 'table') return { watched: null, at: '' };
  const from = watched && watched.view === view && watched.epoch === epoch ? watched : { view, epoch, hand: hand + 1 };
  const shuffles = ended && !!dealAt && !notice && hand > 0 && hand >= from.hand;
  return { watched: from, at: shuffles ? `${view ?? ''}#${hand}` : '' };
}

export const shuffleWait = (dealAt: number | null, now: number, riffleS: number) => (dealAt ? dealAt - now - riffleS * 1000 - SHUFFLE_CLEAR_MS : -1);

export type Shown = { layout: 'phone' | 'desk' | null; view: View; epoch: number; hand: number; firstHand: number };

export function shownAfter(was: Shown, now: Omit<Shown, 'firstHand'>, seats: number): Shown {
  const firstHand = was.firstHand || (seats ? now.hand : 0);
  const same = now.layout === was.layout && now.view === was.view && now.epoch === was.epoch;
  if (same) return firstHand === was.firstHand ? was : { ...was, firstHand };
  return { ...now, firstHand };
}

export const broughtIn = (shown: Shown, hand: number) => shown.hand > 0 && hand === shown.hand;
export const isDealt = (shown: Shown, hand: number) => shown.firstHand > 0 && hand !== shown.firstHand && !broughtIn(shown, hand);
export const cardsLandAt = (players: Moment['players']) => players.map((_, seat) => [0, 1].map(round => dealStart(players, seat, round) + CARD_FLIGHT));

export type DeckPhase = 'riffle' | 'ready';
const DECK_HOLD_MS = 3000;
type DeckRun = { view: View; epoch: number; from: number; start: number; ready: number; until: number; leaves: number | null };
export type Deck = { run: DeckRun | null; now: number };
export type DeckChange =
  | { kind: 'shuffle'; at: number; view: View; epoch: number; hand: number; riffleMs: number; dealAt: number | null }
  | { kind: 'deal'; at: number; hand: number; leaves: number }
  | { kind: 'tick'; at: number };
export type DeckTable = { view: View; epoch: number; hand: number; ended: boolean; reduce: boolean };

export const NO_DECK: Deck = { run: null, now: 0 };

export function deckAfter(d: Deck, c: DeckChange): Deck {
  if (c.kind === 'shuffle') {
    const ready = c.at + c.riffleMs;
    return { now: c.at, run: { view: c.view, epoch: c.epoch, from: c.hand, start: c.at, ready, until: Math.max(ready, c.dealAt ?? c.at) + DECK_HOLD_MS, leaves: null } };
  }
  if (c.kind === 'deal') {
    const r = d.run;
    if (!r || r.leaves !== null || c.hand !== r.from + 1) return d;
    return { now: Math.max(d.now, c.at), run: { ...r, leaves: Math.max(c.at, c.leaves) } };
  }
  return c.at > d.now ? { ...d, now: c.at } : d;
}

export function deckOf(d: Deck, t: DeckTable): DeckPhase | null {
  const r = d.run;
  if (!r || t.reduce || r.view !== t.view || r.epoch !== t.epoch || d.now < r.start) return null;
  if (t.hand === r.from) return t.ended && r.leaves === null && d.now < r.until ? (d.now < r.ready ? 'riffle' : 'ready') : null;
  if (t.hand !== r.from + 1 || t.ended) return null;
  return d.now < (r.leaves ?? r.until) ? 'ready' : null;
}

export function deckNext(d: Deck): number {
  const r = d.run;
  if (!r) return Infinity;
  return Math.min(...[r.ready, r.until, r.leaves ?? Infinity].filter(x => x > d.now), Infinity);
}
