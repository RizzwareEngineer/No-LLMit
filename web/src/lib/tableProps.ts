import type { PokerTableProps } from '@/components/PokerTable';
import type { GameState } from './api';
import type { TableView } from './stream';

type Winners = Record<number, { amount: number; handDesc: string }>;
const NO_PLAYERS: GameState['players'] = [], NO_CARDS: string[] = [], NO_WINNERS: Winners = {};

function winnersOf({ winners }: GameState): Winners {
  if (!winners?.length) return NO_WINNERS;
  const byIdx: Winners = {};
  for (const w of winners) (byIdx[w.playerIdx] ??= { amount: 0, handDesc: w.handDesc || w.handType }).amount += w.amount;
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
