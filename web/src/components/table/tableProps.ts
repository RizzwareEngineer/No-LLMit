import type { PokerTableProps } from './PokerTable';
import type { GameStatePayload } from '@/lib/contract';
import type { TableView } from '@/lib/stream';

type Winners = Record<number, { amount: number; handDesc: string }>;
const NO_PLAYERS: GameStatePayload['players'] = [], NO_CARDS: string[] = [], NO_WINNERS: Winners = {};

const known = new WeakMap<GameStatePayload, Winners>();

function winnersOf(game: GameStatePayload): Winners {
  if (!game.winners?.length) return NO_WINNERS;
  const held = known.get(game);
  if (held) return held;
  const byIdx: Winners = {};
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
    winnersByIdx: complete ? winnersOf(g) : NO_WINNERS,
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
