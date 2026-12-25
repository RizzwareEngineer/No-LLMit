import { type Saw, sawOf } from '../../src/components/about/log';
import { EXAMPLE_USER_PROMPT } from '../../src/components/about/systemPrompt';
import type { GameStatePayload, MovePayload, PlayerStatePayload, StreamFrame, TablePayload, TurnPayload } from '../../src/lib/contract';

export const playerOf = (i: number, more: Partial<PlayerStatePayload> = {}): PlayerStatePayload => ({ id: `p${i}`, name: `M${i}`, stack: 2000, status: 'active', currentBet: 0, isButton: false, position: '', winnings: 0, ...more });

export const stateOf = (more: Partial<GameStatePayload> = {}): GameStatePayload => ({
  handNumber: 7, street: 'preflop', pot: 15, communityCards: [], currentPlayerIdx: 2,
  players: Array.from({ length: 9 }, (_, i) => playerOf(i)), stakes: { smallBlind: 5, bigBlind: 10 }, gameStartTime: '', ...more,
});

export const rowOf = (state: unknown, more: Partial<TablePayload> = {}): TablePayload => ({ startingStack: 0, state: state as GameStatePayload, turn: null, notice: null, buttonCards: [], buttonWinner: null, ...more });

export const turnOf = (turn: number, playerIdx: number, playerName: string, more: Partial<TurnPayload> = {}): TurnPayload => ({ turn, playerIdx, playerName, budgetMs: 45_000, startedAt: 0, ...more });

export const moveOf = (action: string, amount: number, reason: string, more: Partial<MovePayload> = {}): MovePayload => ({ at: 0, action, amount, reason, ...more });

export const frameOf = (tables: Record<string, TablePayload>, now = 0, more: Partial<StreamFrame> = {}): StreamFrame => ({ now, tables, ...more });

export const NO_SAW: Saw = { hole: [], position: '', street: '', board: [], pot: 0, toCall: 0, stack: 0, sized: 'raise' };
export const SAW = sawOf(EXAMPLE_USER_PROMPT, NO_SAW);
