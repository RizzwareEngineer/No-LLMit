import { assert, test } from 'vitest';
import type { GameState, PlayerState, ServerMessage } from './api';
import type { ModelStats } from './stats';
import { type Tables, applyMessage } from './stream';
import {
  type DataRow, BAR_ITEMS, DATA_COLS, EMPTY_LOG, LOG_MAX, amountText, actionWord, bandRange, barPlace, cellText, datasetColumns, inputPreview, oneLine, rowLabel, rowPreview, tabStep, barStatus, chartModels, halfWidth, logDecisions, newestOn,
  promptSections, rateBand, sectionOf, ticks,
} from './aboutData';
import { EXAMPLE_USER_PROMPT } from './systemPrompt';

const player = (i: number, o: Partial<PlayerState> = {}): PlayerState => ({ id: `p${i}`, name: `M${i}`, stack: 2000, status: 'active', currentBet: 0, isButton: false, position: '', winnings: 0, ...o });
const state = (hand = 7, street = 'preflop'): GameState => ({
  handNumber: hand, street, pot: 15, communityCards: [], currentPlayerIdx: 2, buttonIdx: 8,
  players: Array.from({ length: 9 }, (_, i) => player(i)), stakes: { smallBlind: 5, bigBlind: 10 }, gameStartTime: '',
});
const msg = (table: string, type: string, payload: unknown) => ({ seq: 1, table, type, payload }) as ServerMessage;
const asList = (tables: Tables) => Object.entries(tables).map(([key, v]) => ({ key, gameState: v.gameState, display: v.display }));

function play(messages: ServerMessage[]) {
  let tables: Tables = {}, log = EMPTY_LOG;
  const logs = [];
  for (const m of messages) {
    tables = applyMessage(tables, m, 1000);
    log = logDecisions(log, asList(tables));
    logs.push(log);
  }
  return { log, logs };
}

const think = (t: string, turn: number, idx: number) => msg(t, 'llm_thinking', { turn, playerIdx: idx, playerName: `M${idx}` });
const act = (t: string, turn: number, idx: number, action: string, amount: number, reason = 'why') => msg(t, 'llm_action', { turn, playerIdx: idx, playerName: `M${idx}`, action, amount, reason });

test('a decision becomes a row when its reply arrives, newest first, with the fields the engine records', () => {
  const T = '5-10-200bb';
  const { log, logs } = play([
    msg(T, 'game_state', state(7)), think(T, 1, 2), act(T, 1, 2, 'RAISE', 30, 'Opens.'), msg(T, 'game_state', state(7)),
    think(T, 2, 3), act(T, 2, 3, 'FOLD', 0, 'Weak.'),
  ]);
  assert.strictEqual(logs[1].rows.length, 0);
  assert.strictEqual(logs[2].rows.length, 1);
  assert.deepEqual(log.rows.map(r => [r.table, r.hand, r.turn, r.street, r.model, r.action, r.amount, r.reason]), [
    [T, 7, 2, 'preflop', 'M3', 'FOLD', 0, 'Weak.'],
    [T, 7, 1, 'preflop', 'M2', 'RAISE', 30, 'Opens.'],
  ]);
  assert.strictEqual(newestOn(log, T), `${T}|7:2`);
  assert.strictEqual(newestOn(log, 'other'), null);
});

test('the reveal of a decision already logged adds nothing, and the same log comes back unchanged', () => {
  const T = 'a';
  const { logs } = play([msg(T, 'game_state', state(1)), think(T, 1, 0), act(T, 1, 0, 'CALL', 10), msg(T, 'game_state', state(1)), msg(T, 'game_state', state(2))]);
  assert.strictEqual(logs[2].rows.length, 1);
  assert.strictEqual(logs[3], logs[2]);
  assert.strictEqual(logs[4], logs[3]);
});

test('a decision already revealed when a table is first seen (the snapshot) is a row; later reveals are not', () => {
  const T = 'b';
  let tables = applyMessage({}, msg(T, 'game_state', state(4)), 0);
  tables = applyMessage(tables, act(T, 3, 1, 'CHECK', 0), 0);
  tables = applyMessage(tables, msg(T, 'game_state', state(4)), 0);
  assert.strictEqual(tables[T].display?.phase, 'revealed');
  const first = logDecisions(EMPTY_LOG, asList(tables));
  assert.strictEqual(first.rows.length, 1);
  tables = applyMessage(tables, msg(T, 'game_state', state(5)), 0);
  assert.strictEqual(logDecisions(first, asList(tables)).rows.length, 1);
  let ended = applyMessage({}, msg(T, 'game_state', state(4)), 0);
  ended = applyMessage(ended, act(T, 3, 1, 'CALL', 10), 0);
  ended = applyMessage(ended, msg(T, 'game_state', state(4, 'complete')), 0);
  assert.strictEqual(logDecisions(EMPTY_LOG, asList(ended)).rows.length, 0, 'its street is no longer known once the hand is over');
});

test('rows from every table, at most LOG_MAX kept', () => {
  const ms: ServerMessage[] = [];
  for (let i = 0; i < 14; i++) {
    const t = i % 2 ? 'x' : 'y';
    ms.push(msg(t, 'game_state', state(1)), think(t, i, 0), act(t, i, 0, 'BET', 20 + i));
  }
  const { log } = play(ms);
  assert.strictEqual(log.rows.length, LOG_MAX);
  assert.strictEqual(log.rows[0].amount, 33);
  assert.deepEqual(new Set(log.rows.map(r => r.table)), new Set(['x', 'y']));
});

test('action words and amounts as the table reads them', () => {
  assert.strictEqual(actionWord('ALL_IN'), 'all-in');
  assert.strictEqual(actionWord('RAISE'), 'raise');
  assert.strictEqual(amountText({ action: 'CHECK', amount: 0 }), '');
  assert.strictEqual(amountText({ action: 'FOLD', amount: 40 }), '');
  assert.strictEqual(amountText({ action: 'RAISE', amount: 1200 }), '1,200');
});

const model = (name: string, hands: number, bb100: number, ci: [number, number] | null, curve: [number, number][]) => ({ name, hands, bb100, bb100_ci: ci, cumulative_bb: curve }) as unknown as ModelStats;

test('the band is the engine interval at the last hand and wider earlier, by the square root of the hands', () => {
  const curve: [number, number][] = [[0, 0], [10, 1], [100, 5], [400, 20], [1600, 64]];
  const m = model('A', 1600, 4, [-6, 14], curve);
  assert.strictEqual(halfWidth(m), 10);
  const b = rateBand(m);
  assert.deepEqual(b.map(p => p.n), [400, 1600]);
  const last = b[b.length - 1], early = b[0];
  assert.strictEqual(last.mid, 4);
  assert.strictEqual(last.lo, -6);
  assert.strictEqual(last.hi, 14);
  assert.strictEqual(early.hi - early.lo, 2 * 10 * 2);
  assert.ok(early.hi - early.lo > last.hi - last.lo);
  assert.deepEqual(rateBand(model('B', 1, 0, null, [[0, 0], [1, 1]])), []);
});

test('the chart range holds every band and zero; ticks are round and inside it', () => {
  const [lo, hi] = bandRange([[{ n: 1, mid: 5, lo: 2, hi: 8 }]]);
  assert.ok(lo < 0 && hi > 8);
  assert.deepEqual(bandRange([]), [-1, 1]);
  assert.deepEqual(ticks(-12, 38), [-10, 0, 10, 20, 30]);
  for (const t of ticks(lo, hi)) assert.ok(t >= lo && t <= hi);
});

test('the chart shows the leader by bb/100 among 500+ hands, and the acting model when it is another', () => {
  const ms = [model('A', 900, 3, [0, 6], []), model('B', 200, 50, [10, 90], []), model('C', 700, 9, [1, 17], []), model('D', 1, 0, null, [])];
  assert.deepEqual(chartModels(ms, null).map(m => m.name), ['C']);
  assert.deepEqual(chartModels(ms, 'A').map(m => m.name), ['C', 'A']);
  assert.deepEqual(chartModels(ms, 'C').map(m => m.name), ['C']);
  assert.deepEqual(chartModels(ms, 'D').map(m => m.name), ['C']);
  assert.deepEqual(chartModels([ms[1]], null).map(m => m.name), ['B']);
  assert.deepEqual(chartModels([], 'A'), []);
});

test('the user prompt splits into the real prompt\'s sections, in order, text unchanged', () => {
  const s = promptSections(EXAMPLE_USER_PROMPT);
  assert.deepEqual(s.map(x => x.id), ['blinds', 'stacks', 'you', 'action', 'legal']);
  assert.strictEqual(s.map(x => x.text).join('\n\n'), EXAMPLE_USER_PROMPT);
  assert.match(s[2].text, /holding As Kd/);
  assert.match(s[3].text, /^Preflop:/);
  assert.strictEqual(sectionOf('Something else'), 'other');
});

test('the top bar reads Live with every table and the watching count; closed reads the closed state', () => {
  assert.deepEqual(barStatus('Live', 4, 12), { live: true, text: 'Live · 4 tables · 12 watching' });
  assert.deepEqual(barStatus('Live', 1, 1200), { live: true, text: 'Live · 1 table · 1,200 watching' });
  assert.deepEqual(barStatus('Live', 4, undefined), { live: true, text: 'Live · 4 tables' });
  assert.deepEqual(barStatus('Closed', 4, 3), { live: false, text: 'Closed · 3 watching' });
  assert.deepEqual(barStatus('Offline', 0, undefined), { live: false, text: 'Offline' });
});

test('the top bar marks the screen the page is on and lists only Table, Stats and About', () => {
  assert.strictEqual(barPlace('about'), 'about');
  for (const s of ['stats', 'race', 'stats-table', 'pairwise']) assert.strictEqual(barPlace(s), 'stats');
  assert.strictEqual(barPlace(''), 'table');
  assert.deepEqual(BAR_ITEMS, ['table', 'stats', 'about']);
});

const row = (o: Partial<DataRow> = {}): DataRow => ({
  key: 'k', table: '5-10-200bb', hand: 2, turn: 13, street: 'turn', model: 'M1', position: 'CO', input: EXAMPLE_USER_PROMPT,
  action: 'CALL', amount: 100, reason: 'Ahead.', ...o,
});

test('the dataset has seven columns: model, table, hand, input, action, amount, reason', () => {
  assert.deepEqual(DATA_COLS.map(c => c.k), ['model', 'table', 'hand', 'input', 'action', 'amount', 'reason']);
  assert.deepEqual(DATA_COLS.map(c => c.label), ['Model', 'Table', 'Hand', 'Input', 'Action', 'Amount', 'Reason']);
  assert.deepEqual(datasetColumns([row()]), DATA_COLS.map(c => c.k));
  assert.deepEqual(datasetColumns([]), DATA_COLS.map(c => c.k), 'no rows yet: every header');
  for (const gone of ['turn', 'street', 'position']) assert.ok(!(datasetColumns([row()]) as string[]).includes(gone), gone);
});

test('a column empty in every row is dropped, one filled in any row is kept, and the order stays', () => {
  const quiet = [row({ action: 'CHECK', amount: 0 }), row({ action: 'FOLD', amount: 0, input: '' })];
  assert.deepEqual(datasetColumns(quiet), ['model', 'table', 'hand', 'input', 'action', 'reason']);
  assert.deepEqual(datasetColumns([...quiet, row({ input: '' })]), ['model', 'table', 'hand', 'input', 'action', 'amount', 'reason']);
  assert.strictEqual(cellText(row({ action: 'ALL_IN', amount: 1130 }), 'amount'), '1,130');
  assert.strictEqual(cellText(row(), 'model'), 'M1');
  assert.strictEqual(cellText(row(), 'hand'), '2');
});

test('the input preview is the hole cards, the latest pot and the amount to call, read from the prompt sent', () => {
  assert.strictEqual(inputPreview(EXAMPLE_USER_PROMPT), 'As Kd · pot 250 · call 100');
  const pre = 'Blinds 5/10.\n\nYou are Player 3 (UTG), 2,000 (200 BB), holding Ah 7d.\n\nPreflop: Player 1 (SB) posts 5, Player 2 (BB) posts 10. Pot 15.\n\nLegal actions: fold, call 10, raise to 20–2,000, raise all-in 2,000.';
  assert.strictEqual(inputPreview(pre), 'Ah 7d · pot 15 · call 10');
  assert.strictEqual(inputPreview(pre.replace('call 10, raise to 20–2,000, raise all-in 2,000', 'check, bet 10–2,000, bet all-in 2,000')), 'Ah 7d · pot 15 · call 0');
  assert.strictEqual(inputPreview(pre.replace('call 10, raise to 20–2,000, raise all-in 2,000', 'call all-in 1,990')), 'Ah 7d · pot 15 · call 1,990');
  assert.strictEqual(inputPreview('Something else.\nMore.'), 'Something else.');
  assert.strictEqual(inputPreview(''), '');
  assert.strictEqual(cellText(row(), 'input'), 'As Kd · pot 250 · call 100');
});

test('the highlighted row is labelled with its real hand and decision numbers', () => {
  assert.strictEqual(rowLabel(2, 13), 'Hand 2 · decision 13');
  assert.strictEqual(rowLabel(null, null), '');
  assert.strictEqual(rowLabel(2, null), '');
});

test('a collapsed row previews its text on one line', () => {
  assert.strictEqual(oneLine('You are an expert.\n\nEach message   is one decision.'), 'You are an expert. Each message is one decision.');
  assert.strictEqual(oneLine('  \n '), '');
  assert.ok(!oneLine(EXAMPLE_USER_PROMPT).includes('\n'));
  assert.ok(oneLine(EXAMPLE_USER_PROMPT).startsWith('Blinds 5/10. Opponents: Player 1 (SB)'));
});

test('the dataset row previews its label and the action', () => {
  assert.strictEqual(rowPreview(2, 13, 'CALL', 100), 'Hand 2 · decision 13 · call 100');
  assert.strictEqual(rowPreview(2, 13, 'RAISE', 1250), 'Hand 2 · decision 13 · raise 1,250');
  assert.strictEqual(rowPreview(2, 13, 'CHECK', 0), 'Hand 2 · decision 13 · check');
  assert.strictEqual(rowPreview(2, 13, 'FOLD', 40), 'Hand 2 · decision 13 · fold');
  assert.strictEqual(rowPreview(2, 13, 'ALL_IN', 900), 'Hand 2 · decision 13 · all-in 900');
  assert.strictEqual(rowPreview(2, 13, null, 0), 'Hand 2 · decision 13');
  assert.strictEqual(rowPreview(null, null, 'CALL', 100), 'An example · call 100');
});

test('arrow keys move between tabs and wrap, Home and End go to the ends', () => {
  assert.strictEqual(tabStep(0, 'ArrowRight', 3), 1);
  assert.strictEqual(tabStep(2, 'ArrowRight', 3), 0);
  assert.strictEqual(tabStep(0, 'ArrowLeft', 3), 2);
  assert.strictEqual(tabStep(1, 'Home', 3), 0);
  assert.strictEqual(tabStep(0, 'End', 3), 2);
  assert.strictEqual(tabStep(1, 'Enter', 3), null);
  assert.strictEqual(tabStep(0, 'ArrowRight', 0), null);
});

test('a logged row keeps the seat position and the prompt the decision was sent', () => {
  const T = '5-10-200bb';
  const st = state(7);
  st.players[2].position = 'UTG';
  const { log } = play([
    msg(T, 'game_state', st),
    msg(T, 'llm_thinking', { turn: 1, playerIdx: 2, playerName: 'M2', prompt: EXAMPLE_USER_PROMPT }),
    act(T, 1, 2, 'CALL', 100, 'Ahead.'),
  ]);
  assert.strictEqual(log.rows[0].position, 'UTG');
  assert.strictEqual(log.rows[0].input, EXAMPLE_USER_PROMPT);
});
