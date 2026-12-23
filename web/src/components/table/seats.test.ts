import { describe, expect, it } from 'vitest';
import type { PlayerStatePayload } from '@/lib/contract';
import type { DisplayState } from '@/lib/stream';
import { type Said, NOTHING_SAID, chanceText, saidAfter, seatsOf, statusWord } from './seats';

const player = (more: Partial<PlayerStatePayload> = {}): PlayerStatePayload => ({ id: 'p', name: 'Kimi', stack: 100, status: 'active', currentBet: 0, isButton: false, position: 'BTN', winnings: 0, ...more });
const hand = { number: 7, fillIn: true, cardsLandAt: undefined };
const table = (players: PlayerStatePayload[], more: Partial<Parameters<typeof seatsOf>[0]> = {}) =>
  seatsOf({ players, currentPlayerIdx: 0, winnersByIdx: {}, buttonDetermination: null, ended: false, runOut: false, dealing: false, ...more }, hand);

describe('the seats', () => {
  it('are as many as there are players, with the one whose turn it is, until the hand is over', () => {
    for (const n of [0, 2, 9]) expect(table(Array.from({ length: n }, () => player())).map(s => s.active)).toEqual(Array.from({ length: n }, (_, i) => i === 0));
    expect(table([player()], { ended: true })[0].active).toBe(false);
  });

  it('show no position while the button is drawn', () => {
    expect(table([player()])[0].position).toBe('BTN');
    expect(table([player()], { buttonDetermination: { cards: [], winnerName: null, isComplete: false } })[0].position).toBe('');
  });

  it('show all-in until the hand is over, and a win only with chips', () => {
    const allIn = player({ status: 'all-in', stack: 0 }), win = { amount: 50, handDesc: 'Flush' };
    expect([table([allIn])[0].allIn, table([allIn], { ended: true })[0].allIn, table([player({ stack: 0, status: 'out' })])[0].allIn]).toEqual([true, false, false]);
    expect(table([player(), player(), player()], { winnersByIdx: { 0: win, 1: { ...win, amount: 0 } } }).map(s => s.win)).toEqual([win, undefined, undefined]);
  });

  it('show the chance to win only once nobody can bet any more, a dash until it has arrived and while the board is dealt, and none for a player who is out', () => {
    const players = [player({ status: 'all-in', winChance: 62 }), player(), player({ status: 'folded', winChance: 0 })];
    const chances = (more: Parameters<typeof table>[1]) => table(players, more).map(s => s.chance);
    expect(chances({})).toEqual([undefined, undefined, undefined]);
    expect(chances({ runOut: true })).toEqual([62, null, undefined]);
    expect(chances({ runOut: true, dealing: true })).toEqual([null, null, undefined]);
    expect([chanceText(62), chanceText(0), chanceText(null)]).toEqual(['62%', '0%', '—']);
  });

  it('say what a player without a move does', () => {
    expect([statusWord('folded', true), statusWord('all-in', true), statusWord('active', true), statusWord('active', false)]).toEqual(['FOLD', 'ALL-IN', 'THINKING', 'WAITING']);
  });
});

describe('the bubble over a seat', () => {
  const now = (phase: DisplayState['phase'], more: Partial<DisplayState> = {}): DisplayState => ({ phase, turn: 3, playerIdx: 4, playerName: 'Kimi', reason: null, action: 'RAISE', amount: 40, ...more });
  const walk = (steps: (DisplayState | null)[], bb: number | null = null, handNumber = 7) => steps.reduce<Said>((said, d) => saidAfter(said, d, handNumber, bb), NOTHING_SAID).bubble;

  it('says the move once it is played after its reason was seen, with the amount in chips or big blinds', () => {
    expect(walk([now('thinking'), now('reasoning')])).toBeNull();
    expect(walk([now('reasoning'), now('revealed')])).toEqual({ seat: 4, text: 'Raise 40' });
    expect(walk([now('reasoning'), now('revealed')], 10)?.text).toBe('Raise 4 BB');
    expect(walk([now('reasoning'), now('revealed', { action: 'CHECK', amount: 0 })])?.text).toBe('Check');
  });

  it('says nothing for a move that was already played when the table came, and stays while the next player thinks', () => {
    expect(walk([now('revealed')])).toBeNull();
    expect(walk([now('reasoning', { turn: 2 }), now('revealed')])).toBeNull();
    expect(walk([now('reasoning'), now('revealed'), now('thinking', { turn: 4 })])?.text).toBe('Raise 40');
    const said = saidAfter(NOTHING_SAID, now('reasoning'), 7, null);
    expect(saidAfter(said, now('reasoning'), 7, null)).toBe(said);
  });
});
