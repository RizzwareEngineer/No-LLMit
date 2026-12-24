import { assert, test } from 'vitest';
import { frameOf, moveOf, playerOf, rowOf, stateOf, turnOf } from '../../../tests/fixture/rows';
import type { TablePayload, WinnerPayload } from '@/lib/contract';
import { EMPTY_TABLE, applyTables } from '@/lib/stream';
import { drawnOf } from './drawn';

const drawn = (row: TablePayload) => drawnOf(applyTables({}, frameOf({ t: row }), 0).t);
const won = (playerIdx: number, amount: number): WinnerPayload => ({ playerIdx, amount, handDesc: 'Straight to the king' });

test('an all-in with no more betting is a run-out before any win chance is known', () => {
  const allIn = [playerOf(0, { status: 'all-in', stack: 0 }), playerOf(1, { status: 'all-in', stack: 0 }), playerOf(2, { status: 'folded' })];
  const props = drawn(rowOf(stateOf({ players: allIn, currentPlayerIdx: -1, runOut: true })));
  assert.isTrue(props.players.every(p => p.winChance === undefined));
  assert.strictEqual(props.runOut, true);
  assert.strictEqual(drawn(rowOf(stateOf())).runOut, false);
});

test('a split pot is added up per winner, and only once the hand is complete', () => {
  const winners = [won(0, 1500), won(1, 1500), won(0, 1000)];
  assert.deepEqual(drawn(rowOf(stateOf({ winners }))).winnersByIdx, {});
  assert.deepEqual(drawn(rowOf(stateOf({ winners, street: 'complete' }))).winnersByIdx, {
    0: { amount: 2500, handDesc: 'Straight to the king' },
    1: { amount: 1500, handDesc: 'Straight to the king' },
  });
});

test('the clock and the thinking player are there only while a move is awaited or explained, and the next deal only once the hand is complete', () => {
  const turn = turnOf(4, 1, 'M1'), move = moveOf('CALL', 10, 'Odds.');
  const asked = drawn(rowOf(stateOf(), { turn })), said = drawn(rowOf(stateOf(), { turn: { ...turn, move } })), played = drawn(rowOf(stateOf(), { turn: { ...turn, move, applied: true } }));
  assert.deepEqual([asked, said, played].map(p => [p.currentPlayerIdx, p.thinkingPlayerIdx, !!p.clock]), [[1, 1, true], [1, 1, true], [1, undefined, false]]);
  assert.strictEqual(drawn(rowOf(stateOf({ nextHandAt: 9000 }))).nextDealAt, null);
  assert.strictEqual(drawn(rowOf(stateOf({ nextHandAt: 9000, street: 'complete' }))).nextDealAt, 9000);
});

test('a quiet table lights no seat and runs no clock, and shows the rest as it is', () => {
  const { t } = applyTables({}, frameOf({ t: rowOf(stateOf(), { turn: turnOf(4, 1, 'M1') }) }), 0);
  assert.deepEqual(drawnOf(t, true), { ...drawnOf(t), currentPlayerIdx: -1, thinkingPlayerIdx: undefined, clock: null });
  assert.strictEqual(drawnOf(t).currentPlayerIdx, 1);
});

test('a table without a state is blank, and its empty inputs are the same objects every time', () => {
  const a = drawnOf(EMPTY_TABLE), b = drawnOf({ ...EMPTY_TABLE });
  assert.deepEqual([a.players, a.communityCards, a.winnersByIdx, a.currentPlayerIdx, a.street, a.handNumber, a.pot], [[], [], {}, -1, 'preflop', 0, 0]);
  assert.strictEqual(a.players, b.players);
  assert.strictEqual(a.communityCards, b.communityCards);
  assert.strictEqual(a.winnersByIdx, b.winnersByIdx);
});

test('the winners of a finished hand stay the same objects while a notice comes and goes, so no seat is drawn again', () => {
  const finished = rowOf(stateOf({ street: 'complete', winners: [won(1, 4000)] })), notice = { kind: 'closed' as const, message: 'The table is closed.' };
  const before = applyTables({}, frameOf({ t: finished }), 0), after = applyTables(before, frameOf({ t: { ...finished, notice } }), 0);
  assert.strictEqual(drawnOf(after.t).winnersByIdx, drawnOf(before.t).winnersByIdx);
});

test('a notice and the draw for the button are passed on', () => {
  const notice = { kind: 'closed' as const, message: 'The table is closed.' };
  const props = drawn(rowOf(stateOf({ handNumber: 0 }), { notice, buttonCards: [{ playerName: 'M1', card: 'As' }] }));
  assert.deepEqual(props.notice, notice);
  assert.deepEqual(props.buttonDetermination, { cards: [{ playerName: 'M1', card: 'As' }], winnerName: null, isComplete: false });
});
