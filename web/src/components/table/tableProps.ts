import type { Win } from './felt';
import type { PokerTableProps } from './PokerTable';
import type { GameStatePayload } from '@/lib/contract';
import type { TableView } from '@/lib/stream';

type Wins = Record<number, Win>;
const NO_PLAYERS: GameStatePayload['players'] = [], NO_CARDS: string[] = [], NO_WINS: Wins = {};

const known = new WeakMap<GameStatePayload, Wins>();

function winsBySeat(game: GameStatePayload): Wins {
  if (!game.winners?.length) return NO_WINS;
  const held = known.get(game);
  if (held) return held;
  const byIdx: Wins = {};
  for (const w of game.winners) (byIdx[w.playerIdx] ??= { amount: 0, handDesc: w.handDesc }).amount += w.amount;
  known.set(game, byIdx);
  return byIdx;
}

export const actorOf = ({ display, gameState }: TableView) => display?.playerIdx ?? gameState?.currentPlayerIdx ?? -1;

export function tableProps(t: TableView) {
  const g = t.gameState, d = t.display, complete = g?.street === 'complete';
  const onClock = d?.phase === 'thinking' || d?.phase === 'reasoning';
  return {
    players: g?.players ?? NO_PLAYERS,
    currentPlayerIdx: actorOf(t),
    communityCards: g?.communityCards ?? NO_CARDS,
    pot: g?.pot ?? 0,
    winnersByIdx: complete ? winsBySeat(g) : NO_WINS,
    nextDealAt: complete ? t.dealAt : null,
    thinkingPlayerIdx: onClock ? d.playerIdx : undefined,
    buttonDetermination: t.buttonDetermination,
    notice: t.notice,
    street: g?.street ?? 'preflop',
    handNumber: g?.handNumber ?? 0,
    display: d,
    clock: onClock ? t.clock : null,
    runOut: !!g?.runOut,
  } satisfies PokerTableProps;
}
