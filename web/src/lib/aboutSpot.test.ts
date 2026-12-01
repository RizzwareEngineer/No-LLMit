import { describe, expect, it } from 'vitest';
import type { GameState, PlayerState } from './api';
import type { DisplayState } from './stream';
import { NO_SPOT, sameSpot, seatLight, spotlight } from './aboutSpot';

const player = (i: number, o: Partial<PlayerState> = {}): PlayerState => ({ id: `p${i}`, name: `M${i}`, stack: 2000, status: 'active', currentBet: 0, isButton: false, position: '', winnings: 0, ...o });
const state = (o: Partial<GameState> = {}): GameState => ({
  handNumber: 4, street: 'flop', pot: 60, communityCards: [], currentPlayerIdx: 2, buttonIdx: 0,
  players: [0, 1, 2, 3, 4].map(i => player(i)), stakes: { smallBlind: 5, bigBlind: 10 }, gameStartTime: '', ...o,
});
const shown = (phase: DisplayState['phase'], playerIdx: number): DisplayState => ({ phase, turn: 3, playerIdx, playerName: `M${playerIdx}`, reason: null, action: null, amount: 0 });

describe('the step 1 spotlight', () => {
  it('lights no seat before the table has a state', () => {
    expect(spotlight(null, null)).toBe(NO_SPOT);
    expect(spotlight(null, shown('thinking', 1))).toBe(NO_SPOT);
  });

  it('lights every seated model and puts the spotlight on the model the stream says is thinking', () => {
    expect(spotlight(state(), shown('thinking', 3))).toEqual({ lit: [0, 1, 2, 3, 4], on: 3 });
  });

  it('keeps the spotlight on the model while its reply is being shown', () => {
    expect(spotlight(state({ currentPlayerIdx: 4 }), shown('reasoning', 1))).toEqual({ lit: [0, 1, 2, 3, 4], on: 1 });
  });

  it('moves the spotlight to the next model to act once the reply has been applied', () => {
    expect(spotlight(state({ currentPlayerIdx: 4 }), shown('revealed', 1)).on).toBe(4);
    expect(spotlight(state({ currentPlayerIdx: 2 }), null).on).toBe(2);
  });

  it('lights every model equally when no turn is in progress', () => {
    expect(spotlight(state({ street: 'complete' }), shown('thinking', 3))).toEqual({ lit: [0, 1, 2, 3, 4], on: null });
    expect(spotlight(state({ currentPlayerIdx: -1 }), null)).toEqual({ lit: [0, 1, 2, 3, 4], on: null });
  });

  it('skips empty seats, and never spotlights one', () => {
    const gs = state({ players: [player(0), player(1, { name: '' }), player(2)], currentPlayerIdx: 1 });
    expect(spotlight(gs, null)).toEqual({ lit: [0, 2], on: null });
    expect(spotlight(gs, shown('thinking', 2))).toEqual({ lit: [0, 2], on: 2 });
  });

  it('tells each seat whether it is the spotlight, lit beside it, lit evenly, or not lit', () => {
    const on = { lit: [0, 2, 3], on: 2 }, even = { lit: [0, 2, 3], on: null };
    expect([0, 1, 2, 3].map(i => seatLight(on, i))).toEqual(['lit', null, 'spot', 'lit']);
    expect([0, 1, 2, 3].map(i => seatLight(even, i))).toEqual(['even', null, 'even', 'even']);
  });

  it('compares two spotlights by their seats', () => {
    expect(sameSpot({ lit: [0, 1], on: 1 }, { lit: [0, 1], on: 1 })).toBe(true);
    expect(sameSpot({ lit: [0, 1], on: 1 }, { lit: [0, 1], on: 0 })).toBe(false);
    expect(sameSpot({ lit: [0, 1], on: null }, { lit: [0, 1, 2], on: null })).toBe(false);
    expect(sameSpot({ lit: [0, 2], on: null }, { lit: [0, 1], on: null })).toBe(false);
  });
});
