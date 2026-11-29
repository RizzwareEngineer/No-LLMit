// The stream client's reconnect loop and message rules, under plain Node with a fake EventSource.
// Run from web/: node --experimental-strip-types --test src/lib/stream.test.mjs
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { GameStream } from './api.ts';
import { applyMessage, applyStats, clockLeft, clockShare } from './stream.ts';

// Every EventSource the client opens; the test makes each one open or fail.
let opened = [];
globalThis.EventSource = class {
  constructor(url) { this.url = url; this.closed = false; opened.push(this); }
  close() { this.closed = true; }
};
const fail = () => opened.at(-1).onerror(new Event('error'));
const open = () => opened.at(-1).onopen(new Event('open'));

const start = () => {
  opened = [];
  mock.timers.enable({ apis: ['setTimeout'] });
  const s = new GameStream(), statuses = [];
  s.onStatus = st => statuses.push(st);
  s.connect().catch(() => {});
  return { s, statuses };
};
const wait = () => mock.timers.tick(30_000); // longer than any one reconnect delay (2 s x 10 x 1.5)
const message = () => opened.at(-1).onmessage({ data: JSON.stringify({ seq: 1, type: 'snapshot', payload: { tables: {} } }) });

test('two errors, then an open, end at open', () => {
  const { statuses } = start();
  fail(); wait();
  fail(); wait();
  open();
  assert.equal(statuses.at(-1), 'open');
  assert.equal(opened.length, 3);
  assert.ok(opened.slice(0, 2).every(es => es.closed), 'every failed stream is closed by the client');
  mock.timers.reset();
});

test('ten failed reconnects end at gave_up, and Retry starts a fresh round', () => {
  const { s, statuses } = start();
  fail(); // the first connect
  for (let i = 0; i < 10; i++) { assert.equal(statuses.at(-1), 'reconnecting'); wait(); fail(); }
  assert.equal(statuses.at(-1), 'gave_up');
  assert.equal(opened.length, 11);
  wait();
  assert.equal(opened.length, 11, 'nothing more after giving up');
  s.retry(); open();
  assert.equal(statuses.at(-1), 'open');
  mock.timers.reset();
});

test('a stream that opens and ends before any message keeps backing off to gave_up; a message resets the count', () => {
  let { statuses } = start();
  for (let i = 0; i < 10; i++) { open(); fail(); wait(); }
  open(); fail();
  assert.equal(statuses.at(-1), 'gave_up');
  mock.timers.reset();
  ({ statuses } = start());
  for (let i = 0; i < 9; i++) { open(); fail(); wait(); }
  open(); message(); fail(); wait();
  for (let i = 0; i < 9; i++) { fail(); wait(); }
  assert.equal(statuses.at(-1), 'reconnecting', 'after a message the count starts over');
  mock.timers.reset();
});

test('the first reopen waits at most 1 s, later ones 2 s x n x 0.5 to 1.5', () => {
  mock.method(Math, 'random', () => 0.999);
  start();
  fail();
  mock.timers.tick(998); assert.equal(opened.length, 1);
  mock.timers.tick(2); assert.equal(opened.length, 2);
  fail(); // attempt 2: 2 s x 2 x 1.499
  mock.timers.tick(5995); assert.equal(opened.length, 2);
  mock.timers.tick(2); assert.equal(opened.length, 3);
  mock.timers.reset(); mock.restoreAll();
});

const T = 'tbl_0000000000000001';
const state = (handNumber) => ({ handNumber, players: [] });
const snap = (t) => ({ seq: 9, type: 'snapshot', payload: { tables: { [T]: { state: state(4), turn: null, notice: null, buttonCards: [], buttonWinner: null, turnApplied: false, ...t } } } });

test('a snapshot keeps the turn on screen and replaces everything else', () => {
  let t = applyMessage({}, { seq: 1, table: T, type: 'game_state', payload: state(4) }, 0);
  t = applyMessage(t, { seq: 2, table: T, type: 'table_notice', payload: { kind: 'cap', message: 'x' } }, 0);
  t = applyMessage(t, { seq: 3, table: T, type: 'button_card', payload: { playerIdx: 0, playerName: 'A', card: 'Ah' } }, 0);
  const thinking = { type: 'llm_thinking', payload: { turn: 5, playerIdx: 2, playerName: 'B', budgetMs: 45000, elapsedMs: 0 } };
  t = applyMessage(t, { seq: 4, table: T, ...thinking }, 1000);
  const kept = applyMessage(t, snap({ turn: thinking, buttonCards: [{ playerIdx: 0, playerName: 'A', card: 'Ah' }] }), 5000);
  assert.equal(kept[T].display, t[T].display, 'same hand and turn: display kept');
  assert.equal(kept[T].clock, t[T].clock, 'and the clock');
  assert.equal(kept[T].notice, null, 'a null notice clears the one on screen');
  assert.equal(kept[T].buttonDetermination.cards.length, 1, 'button cards replaced, not appended');
  const fresh = applyMessage(t, snap({ turn: { type: 'llm_thinking', payload: { turn: 6, playerIdx: 3, playerName: 'C', budgetMs: 45000, elapsedMs: 20000 } } }), 5000);
  assert.equal(fresh[T].clock.received, 5000, 'another turn: set as if just arrived');
  assert.equal(fresh[T].clock.elapsedMs, 20000, "with the time the turn had already run");
  assert.equal(applyMessage(t, snap({}), 5000)[T].display, null, 'a null turn clears the display');
  assert.deepEqual(Object.keys(applyMessage(t, { seq: 9, type: 'snapshot', payload: { tables: {} } }, 0)), [], 'tables absent are dropped');
});

test('changed stats rows replace held rows by name, in model_names order', () => {
  const full = { generated_at: 'a', seated: [], partial: true, models: [{ name: 'A', hands: 1 }, { name: 'B', hands: 1 }] };
  assert.equal(applyStats(null, full), full);
  const next = applyStats(full, { generated_at: 'b', seated: [], partial: false, model_names: ['C', 'B', 'A'], changed: [{ name: 'C', hands: 1 }, { name: 'A', hands: 2 }] });
  assert.deepEqual(next.models, [{ name: 'C', hands: 1 }, { name: 'B', hands: 1 }, { name: 'A', hands: 2 }]);
  assert.equal(next.partial, false);
  assert.equal('changed' in next, false);
});

test('a snapshot shows thinking, reasoning or revealed, and keeps the very display object of the turn on screen', () => {
  const thinking = { type: 'llm_thinking', payload: { turn: 5, playerIdx: 2, playerName: 'B', budgetMs: 45000, elapsedMs: 0 } };
  const action = { type: 'llm_action', payload: { turn: 5, playerIdx: 2, playerName: 'B', action: 'RAISE', amount: 60, reason: 'strong' } };
  const phase = (t) => t[T].display.phase;
  // A joiner: each phase from the snapshot alone.
  assert.equal(phase(applyMessage({}, snap({ turn: thinking }), 0)), 'thinking');
  assert.equal(phase(applyMessage({}, snap({ turn: action }), 0)), 'reasoning');
  assert.equal(phase(applyMessage({}, snap({ turn: action, turnApplied: true }), 0)), 'revealed');

  let t = applyMessage({}, { seq: 1, table: T, type: 'game_state', payload: state(4) }, 0);
  t = applyMessage(t, { seq: 2, table: T, ...thinking }, 1000);
  const think = t[T];
  // Thinking on screen, the action arrived while the stream was down: the turn's start and clock carry over.
  const acted = applyMessage(t, snap({ turn: action }), 4000)[T];
  assert.equal(acted.display.phase, 'reasoning');
  assert.equal(acted.display.turn, 5);
  assert.deepEqual(acted.clock, { ...think.clock, running: false, stoppedAt: 4000 }, 'the shot clock is kept, stopped: the move has arrived');
  assert.equal(clockLeft(acted.clock, 60000), 42, 'a stopped clock holds the time left when the move arrived, however late it is read');

  t = applyMessage(t, { seq: 3, table: T, ...action }, 3000);
  const reasoning = t[T];
  assert.deepEqual(reasoning.clock, { ...think.clock, running: false, stoppedAt: 3000 }, 'a live llm_action stops the clock (owner, A24)');
  const same = applyMessage(t, snap({ turn: action }), 6000)[T];
  assert.equal(same.display, reasoning.display, 'the same turn keeps the very same display object');
  assert.equal(same.clock, reasoning.clock);
  const applied = applyMessage(t, snap({ turn: action, turnApplied: true }), 6000)[T];
  assert.equal(applied.display.phase, 'revealed', 'applied: reasoning moves to revealed');
  assert.equal(applied.clock.running, false);

  t = applyMessage(t, { seq: 4, table: T, type: 'game_state', payload: state(4) }, 7000);
  const revealed = t[T];
  const again = applyMessage(t, snap({ turn: action, turnApplied: true }), 9000)[T];
  assert.equal(again.display, revealed.display, 'revealed stays the very same object');
  assert.equal(again.clock, revealed.clock);

  // The same seat acting again with the same words is still a new turn: the turn number tells them apart.
  const other = { type: 'llm_action', payload: { ...action.payload, turn: 7 } };
  const replaced = applyMessage(t, snap({ turn: other, turnApplied: true }), 9000)[T];
  assert.notEqual(replaced.display, revealed.display, 'a different turn replaces it');
  assert.equal(replaced.display.turn, 7);
});

test("a snapshot's peeked seats survive into the table view, and the next game_state replaces them", () => {
  const thinking = { type: 'llm_thinking', payload: { turn: 2, playerIdx: 5, playerName: 'E' } };
  let t = applyMessage({}, snap({ state: { ...state(4), peeked: [3, 5] }, turn: thinking }), 1000);
  assert.deepEqual(t[T].gameState.peeked, [3, 5]);
  t = applyMessage(t, { seq: 10, table: T, type: 'game_state', payload: { ...state(4), peeked: [3, 5, 6] } }, 2000);
  assert.deepEqual(t[T].gameState.peeked, [3, 5, 6]);
});

test("the shot clock counts the engine's budget, from the time the turn had already run when it was received", () => {
  const thinking = (budgetMs, elapsedMs) => ({ seq: 2, table: T, type: 'llm_thinking', payload: { turn: 3, playerIdx: 1, playerName: 'A', budgetMs, elapsedMs } });
  let t = applyMessage({}, thinking(45000, 0), 1000);
  assert.equal(clockLeft(t[T].clock, 1000), 45, 'live: the whole budget');
  assert.equal(clockLeft(t[T].clock, 11000), 35, '10 s later');
  assert.equal(clockLeft(t[T].clock, 60000), 0, 'never below 0');
  // A viewer who joins 20.48 s into the turn sees what is really left, not a full clock.
  t = applyMessage({}, snap({ turn: thinking(45000, 20480) }), 7000);
  assert.equal(clockLeft(t[T].clock, 7000), 25);
  assert.equal(clockLeft(t[T].clock, 17000), 15);
  // No budget from the engine: no clock at all.
  assert.equal(applyMessage({}, thinking(undefined, undefined), 1000)[T].clock, null);
  assert.equal(applyMessage({}, snap({ turn: thinking(undefined, 5000) }), 1000)[T].clock, null);
});

test("hand_start clears the last hand's turn, clock and notice, and turn numbers that start over never carry a turn into the next hand", () => {
  const thinking = (turn, playerIdx) => ({ type: 'llm_thinking', payload: { turn, playerIdx, playerName: 'B', budgetMs: 45000, elapsedMs: 0 } });
  let t = applyMessage({}, { seq: 1, table: T, type: 'game_state', payload: state(4) }, 0);
  t = applyMessage(t, { seq: 2, table: T, type: 'table_notice', payload: { kind: 'saving', message: 'x' } }, 0);
  t = applyMessage(t, { seq: 3, table: T, ...thinking(1, 2) }, 1000);
  assert.equal(applyMessage(t, { seq: 4, table: T, type: 'table_notice', payload: { kind: '', message: '' } }, 0)[T].notice, null, 'an empty notice clears it');
  const next = applyMessage(t, { seq: 4, table: T, type: 'hand_start', payload: {} }, 2000)[T];
  assert.deepEqual([next.display, next.clock, next.notice], [null, null, null]);
  // Hand 5's turn 1 by another seat, seen only in a snapshot: it is shown fresh, not as hand 4's turn 1.
  const joined = applyMessage(t, snap({ state: state(5), turn: thinking(1, 3) }), 3000)[T];
  assert.notEqual(joined.display, t[T].display);
  assert.equal(joined.display.playerIdx, 3);
  assert.equal(joined.clock.received, 3000);
});

test('the ring is the share of the budget left, even for a viewer who joins mid-turn', () => {
  const c = { budgetMs: 30_000, elapsedMs: 12_000, received: 1000, running: true }; // joined 12 s into a 30 s turn
  assert.equal(clockShare(clockLeft(c, 1000), c.budgetMs), 0.6);
  assert.equal(clockShare(clockLeft(c, 19_000), c.budgetMs), 0);
  assert.equal(clockShare(clockLeft({ ...c, budgetMs: 29_500, elapsedMs: 0 }, 1000), 29_500), 1); // rounded-up seconds never pass a full ring
});

// The seconds drawn outside React read the clock and the deal time as they arrived, not as last committed: a move
// waiting behind a transition render has already stopped its turn's clock for them.
test('arrivedClock and arrivedDealAt give the state as it arrived, ahead of the commit', async () => {
  const { arrive, arrivedClock, arrivedDealAt } = await import('./stream.ts');
  const T = 'main', go = (t, m, at) => { t = applyMessage(t, { table: T, ...m }, at); arrive(t); return t; };
  let t = go({}, { type: 'game_state', payload: { players: [], street: 'flop', pot: 0, nextHandInMs: 0 } }, 0);
  t = go(t, { type: 'llm_thinking', payload: { turn: 1, playerIdx: 0, playerName: 'A', budgetMs: 45000, elapsedMs: 0 } }, 1000);
  const committed = t[T].clock; // what React last committed: running
  t = go(t, { type: 'llm_action', payload: { turn: 1, playerIdx: 0, playerName: 'A', action: 'CALL', amount: 1, reason: 'r' } }, 15500);
  assert.equal(arrivedClock(committed).running, false, 'the move has arrived: the clock is stopped for the draw');
  assert.equal(clockLeft(arrivedClock(committed), 16000), 31, 'and holds the time left at the move, not the 30 the committed clock reads');
  assert.equal(clockLeft(committed, 16000), 30);
  t = go(t, { type: 'llm_thinking', payload: { turn: 2, playerIdx: 1, playerName: 'B', budgetMs: 30000, elapsedMs: 0 } }, 17000);
  assert.equal(arrivedClock(committed).running, false, 'the next turn arriving too leaves the old turn stopped');
  assert.equal(arrivedClock(t[T].clock), t[T].clock);
  const other = { budgetMs: 1, elapsedMs: 0, received: 5, running: true };
  assert.equal(arrivedClock(other), other, 'a clock never seen is its own');
  t = go(t, { type: 'game_state', payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 7000 } }, 20000);
  t = go(t, { table: 'other', type: 'game_state', payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 9000 } }, 20000);
  go(t, { type: 'game_state', payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 180000 } }, 20000);
  assert.equal(arrivedDealAt(27000), 200000, 'an outage state that moved the deal counts to the new time at once');
  assert.equal(arrivedDealAt(29000), 29000, "another table's deal is its own");
  assert.equal(arrivedDealAt(31000), 31000, 'a deal time never seen is its own');
});

test("tableFor picks the shown table's own view, never another table's numbers", async () => {
  const { tableFor, EMPTY_TABLE } = await import('./stream.ts');
  const t = (key, hand) => ({ ...EMPTY_TABLE, key, gameState: { handNumber: hand } });
  const all = [t('1-2-100bb', 3), t('5-10-200bb', 7), t('25-50-500bb', 9)];
  assert.equal(tableFor(all, '25-50-500bb', '5-10-200bb').gameState.handNumber, 9, 'the focused table');
  assert.equal(tableFor(all, null, '5-10-200bb').key, '5-10-200bb', 'no focus: the default table');
  assert.equal(tableFor(all, null, '100-200-100bb').key, '1-2-100bb', 'no focus and no default: the first');
  assert.equal(tableFor(all, '5-10-500bb', '5-10-200bb'), null, 'a table not in the stream yet: none (placeholders), not the default table');
  assert.equal(tableFor([], null, '5-10-200bb'), null);
  const after = all.map(x => (x.key === '1-2-100bb' ? { ...x, gameState: { handNumber: 4 } } : x));
  assert.equal(tableFor(after, '1-2-100bb', '5-10-200bb').gameState.handNumber, 4, 'the newest state of that table');
});
