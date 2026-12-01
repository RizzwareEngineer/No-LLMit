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
}

export type Animations =
  | { kind: 'none' }
  | { kind: 'adopt' }
  | { kind: 'events'; newHand: boolean; deal: boolean; boardCard: boolean; chipsOut: string[]; betsToPot: string[]; showdown: boolean };

export const winnersKey = (hand: number, winnerIdxs: readonly number[]) => (winnerIdxs.length ? `${hand}:${winnerIdxs.join(',')}` : '');

export function motionFrame(view: string | null | undefined, hand: number, players: readonly Pick<PlayerState, 'id' | 'stack' | 'currentBet'>[], board: number, winners: string): MotionFrame {
  return {
    view,
    hand,
    ids: players.map(p => p.id),
    stacks: Object.fromEntries(players.map(p => [p.id, p.stack])),
    bets: Object.fromEntries(players.map(p => [p.id, p.currentBet])),
    board,
    winners,
  };
}

export function animationsFor(prev: MotionFrame | null, next: MotionFrame, arrival: Arrival = 'live'): Animations {
  if (!prev || next.ids.length === 0) return { kind: 'none' };
  if (prev.view !== next.view || arrival === 'load' || arrival === 'reconnect') return { kind: 'adopt' };
  const newHand = next.hand !== prev.hand;
  const streetClosed = !newHand && next.ids.every(id => next.bets[id] === 0) && Object.values(prev.bets).some(b => b > 0);
  return {
    kind: 'events',
    newHand,
    deal: newHand && prev.hand > 0,
    boardCard: !newHand && next.board > prev.board,
    chipsOut: next.ids.filter(id => (newHand ? next.bets[id] > 0 : next.stacks[id] < (prev.stacks[id] ?? next.stacks[id]))),
    betsToPot: streetClosed ? next.ids.filter(id => (prev.bets[id] ?? 0) > 0) : [],
    showdown: !!next.winners && next.winners !== prev.winners,
  };
}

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
