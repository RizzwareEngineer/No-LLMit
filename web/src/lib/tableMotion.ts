import type { PlayerState } from '@/lib/api';

export const DEAL_STAGGER = 0.14;
export const CARD_FLIGHT = 0.28;
export const SHUFFLE_CLEAR_MS = 1100;

export function dealOrder(players: readonly Pick<PlayerState, 'isButton'>[], idx: number) {
  const button = Math.max(0, players.findIndex(p => p.isButton));
  return (idx - button - 1 + players.length) % players.length;
}

export function dealStart(players: readonly Pick<PlayerState, 'isButton'>[], idx: number, round: number) {
  return (round * players.length + dealOrder(players, idx)) * DEAL_STAGGER;
}

export interface MotionFrame {
  view: string | null | undefined;
  hand: number;
  ids: string[];
  stacks: Record<string, number>;
  bets: Record<string, number>;
  board: number;
  winners: string;
  allIn: string[];
}

export type Animations =
  | { kind: 'none' }
  | { kind: 'adopt' }
  | { kind: 'events'; newHand: boolean; deal: boolean; boardCard: boolean; chipsOut: string[]; pushes: string[]; betsToPot: string[]; showdown: boolean };

export const PUSH = { duration: 0.75, chips: 6, rise: 2.5 } as const;

export const winnersKey = (hand: number, winnerIdxs: readonly number[]) => (winnerIdxs.length ? `${hand}:${winnerIdxs.join(',')}` : '');

export function motionFrame(view: string | null | undefined, hand: number, players: readonly (Pick<PlayerState, 'id' | 'stack' | 'currentBet'> & Partial<Pick<PlayerState, 'status'>>)[], board: number, winners: string): MotionFrame {
  return {
    view,
    hand,
    ids: players.map(p => p.id),
    stacks: Object.fromEntries(players.map(p => [p.id, p.stack])),
    bets: Object.fromEntries(players.map(p => [p.id, p.currentBet])),
    board,
    winners,
    allIn: players.filter(p => p.status === 'all-in').map(p => p.id),
  };
}

export function animationsFor(prev: MotionFrame | null, next: MotionFrame, arrival: Arrival = 'live'): Animations {
  if (!prev || next.ids.length === 0) return { kind: 'none' };
  if (prev.view !== next.view || arrival === 'load' || arrival === 'reconnect') return { kind: 'adopt' };
  const newHand = next.hand !== prev.hand;
  const streetClosed = !newHand && next.ids.every(id => next.bets[id] === 0) && Object.values(prev.bets).some(b => b > 0);
  const chipsOut = next.ids.filter(id => (newHand ? next.bets[id] > 0 : next.stacks[id] < (prev.stacks[id] ?? next.stacks[id])));
  return {
    kind: 'events',
    newHand,
    deal: newHand && prev.hand > 0,
    boardCard: !newHand && next.board > prev.board,
    chipsOut: chipsOut.filter(id => !pushed(prev, next, id)),
    pushes: chipsOut.filter(id => pushed(prev, next, id)),
    betsToPot: streetClosed ? next.ids.filter(id => (prev.bets[id] ?? 0) > 0) : [],
    showdown: !!next.winners && next.winners !== prev.winners,
  };
}

const pushed = (prev: MotionFrame, next: MotionFrame, id: string) => next.allIn.includes(id) && !prev.allIn.includes(id) && next.stacks[id] === 0;

export type Surface = 'table' | 'small' | 'about';
export type Arrival = 'live' | 'load' | 'reconnect' | 'shown';
export type ShuffleFrame = { view: string | null | undefined; hand: number; ended: boolean; dealAt: number | null; notice: boolean; onScreen: boolean; reduce: boolean };
export type ShuffleMemo = { view: string | null | undefined; from: number };

export const arrivalOf = (seen: boolean, epochChanged: boolean, away: boolean): Arrival =>
  !seen ? 'load' : epochChanged ? 'reconnect' : away ? 'shown' : 'live';

export function shuffleOf(prev: ShuffleMemo | null, next: ShuffleFrame, surface: Surface, arrival: Arrival): { memo: ShuffleMemo; hand: number; deck: boolean; at: string } {
  const fresh = !prev || arrival !== 'live' || surface !== 'table' || !next.onScreen || prev.view !== next.view;
  const from = fresh ? next.hand + 1 : prev.from;
  const hand = surface === 'table' && next.onScreen && next.ended && !!next.dealAt && !next.notice && next.hand > 0 && next.hand >= from ? next.hand : 0;
  return { memo: { view: next.view, from }, hand, deck: hand > 0 && !next.reduce, at: hand ? `${next.view ?? ''}#${hand}` : '' };
}

export const shuffleWait = (nextDealAt: number | null, now: number, riffleS: number) => (nextDealAt ? nextDealAt - now - riffleS * 1000 - SHUFFLE_CLEAR_MS : -1);

export type ShownAt<M> = { mounted: M; view: string | null | undefined; epoch: number; hand: number };

export const shownAtOf = <M>(shownAt: ShownAt<M>, mounted: M, view: string | null | undefined, epoch: number, hand: number): ShownAt<M> =>
  mounted !== shownAt.mounted || view !== shownAt.view || epoch !== shownAt.epoch ? { mounted, view, epoch, hand } : shownAt;

export const firstHandOf = (firstHand: number, hand: number, seats: number) => (!firstHand && hand && seats ? hand : firstHand);

export function holeCardsDealt({ reduce, still, firstHand, hand, shownAtHand }: { reduce: boolean | null; still: boolean; firstHand: number; hand: number; shownAtHand: number }) {
  const switched = shownAtHand > 0 && hand === shownAtHand;
  return { switched, dealt: !reduce && !still && firstHand > 0 && hand !== firstHand && !switched };
}

export type ViewReason = { key: string | null; reason: string | null };

export const viewReasonOf = (seen: ViewReason, overviewOn: boolean, stageKey: string | null, animating: boolean, reasonKey: string): ViewReason =>
  overviewOn && stageKey !== seen.key ? { key: stageKey, reason: animating ? reasonKey : null } : seen;

export const reasonWholeOf = (seen: ViewReason, overviewOn: boolean, stageKey: string | null, reasonKey: string) =>
  overviewOn && seen.key === stageKey && !!reasonKey && seen.reason === reasonKey;

export type DeckPhase = 'riffle' | 'ready';
export const DECK_HOLD_MS = 3000;
export type DeckRun = { view: string | null | undefined; epoch: number; from: number; start: number; ready: number; until: number; leaves: number | null };
export type Deck = { run: DeckRun | null; now: number };
export type DeckChange =
  | { kind: 'shuffle'; at: number; view: string | null | undefined; epoch: number; hand: number; riffleMs: number; dealAt: number | null }
  | { kind: 'deal'; at: number; hand: number; leaves: number }
  | { kind: 'tick'; at: number };
export type DeckTable = { view: string | null | undefined; epoch: number; hand: number; ended: boolean; reduce: boolean };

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
