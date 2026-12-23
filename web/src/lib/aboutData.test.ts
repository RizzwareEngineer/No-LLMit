import { readFileSync, readdirSync } from 'node:fs';
import { assert, test } from 'vitest';
import { frameOf, moveOf, rowOf, turnOf } from '../../tests/fixture/rows';
import type { GameState, PlayerState } from './api';
import type { StreamFrame } from './contract';
import { type Tables, applyTables } from './stream';
import {
  type DataLog, type DataRow, type Saw, DASH, EMPTY_LOG, LOG_MAX, NO_REASON, askedOther, barStatus, bbText, cardText, cardsText, cellText, didOf, moveText, netText, parseReply, reasonOf, sawOf, sawText, tableShape, logDecisions, newestOn, promptOn, promptSections, rankScale, replyOn, sectionOf,
} from './aboutData';
import { actionWord } from './actions';
import { EXAMPLE_USER_PROMPT } from './systemPrompt';

const player = (i: number, o: Partial<PlayerState> = {}): PlayerState => ({ id: `p${i}`, name: `M${i}`, stack: 2000, status: 'active', currentBet: 0, isButton: false, position: '', winnings: 0, ...o });
const state = (hand = 7, street = 'preflop'): GameState => ({
  handNumber: hand, street, pot: 15, communityCards: [], currentPlayerIdx: 2,
  players: Array.from({ length: 9 }, (_, i) => player(i)), stakes: { smallBlind: 5, bigBlind: 10 }, gameStartTime: '',
});
const asList = (tables: Tables) => Object.entries(tables).map(([key, v]) => ({ key, gameState: v.gameState, display: v.display }));

function play(frames: StreamFrame[]) {
  let tables: Tables = {}, log = EMPTY_LOG;
  const logs = [];
  for (const f of frames) {
    tables = applyTables(tables, f, 1000);
    log = logDecisions(log, asList(tables));
    logs.push(log);
  }
  return { log, logs };
}

const dealt = (t: string, gs: GameState) => frameOf({ [t]: rowOf(gs) });
const think = (t: string, gs: GameState, turn: number, idx: number) => frameOf({ [t]: rowOf(gs, { turn: turnOf(turn, idx, `M${idx}`) }) });
const act = (t: string, gs: GameState, turn: number, idx: number, action: string, amount: number, reason = 'why', applied = false) =>
  frameOf({ [t]: rowOf(gs, { turn: turnOf(turn, idx, `M${idx}`, { move: moveOf(action, amount, reason), applied }) }) });

test('a decision becomes a row when its reply arrives, newest first, with the fields the engine records', () => {
  const T = '5-10-200bb';
  const { log, logs } = play([
    dealt(T, state(7)), think(T, state(7), 1, 2), act(T, state(7), 1, 2, 'RAISE', 30, 'Opens.'), act(T, state(7), 1, 2, 'RAISE', 30, 'Opens.', true),
    think(T, state(7), 2, 3), act(T, state(7), 2, 3, 'FOLD', 0, 'Weak.'),
  ]);
  assert.strictEqual(logs[1].rows.length, 0);
  assert.strictEqual(logs[2].rows.length, 1);
  assert.deepEqual(log.rows.map(r => [r.table, r.hand, r.turn, r.street, r.model, r.action, r.amount, r.reason]), [
    [T, 7, 2, 'preflop', 'M3', 'FOLD', 0, 'Weak.'],
    [T, 7, 1, 'preflop', 'M2', 'RAISE', 30, 'Opens.'],
  ]);
  assert.strictEqual(newestOn(log, T), `${T}||7:2`);
  assert.strictEqual(newestOn(log, 'other'), null);
});

test('the reveal of a decision already logged adds nothing, and the same log comes back unchanged', () => {
  const T = 'a';
  const { logs } = play([dealt(T, state(1)), think(T, state(1), 1, 0), act(T, state(1), 1, 0, 'CALL', 10), act(T, state(1), 1, 0, 'CALL', 10, 'why', true), dealt(T, state(2))]);
  assert.strictEqual(logs[2].rows.length, 1);
  assert.strictEqual(logs[3], logs[2]);
  assert.strictEqual(logs[4], logs[3]);
});

test('a decision already revealed when a table is first seen (the first update) is a row; later reveals are not', () => {
  const T = 'b';
  let tables = applyTables({}, act(T, state(4), 3, 1, 'CHECK', 0, 'why', true), 0);
  assert.strictEqual(tables[T].display?.phase, 'revealed');
  const first = logDecisions(EMPTY_LOG, asList(tables));
  assert.strictEqual(first.rows.length, 1);
  tables = applyTables(tables, dealt(T, state(5)), 0);
  assert.strictEqual(logDecisions(first, asList(tables)).rows.length, 1);
  const ended = applyTables({}, act(T, state(4, 'complete'), 3, 1, 'CALL', 10, 'why', true), 0);
  assert.strictEqual(logDecisions(EMPTY_LOG, asList(ended)).rows.length, 0, 'its street is no longer known once the hand is over');
});

test('rows from every table, at most LOG_MAX kept, enough to fill the tallest frame', () => {
  const frames: StreamFrame[] = [];
  for (let i = 0; i < LOG_MAX + 5; i++) {
    const t = i % 2 ? 'x' : 'y';
    frames.push(think(t, state(1), i, 0), act(t, state(1), i, 0, 'BET', 20 + i));
  }
  const { log } = play(frames);
  assert.strictEqual(log.rows.length, LOG_MAX);
  assert.strictEqual(log.rows[0].amount, 20 + LOG_MAX + 4);
  assert.deepEqual(new Set(log.rows.map(r => r.table)), new Set(['x', 'y']));
});

const T1 = '5-10-200bb', T2 = '25-50-200bb';
const answered = (t: string, gs: GameState, turn: number, idx: number, applied = false) => frameOf({ [t]: rowOf(gs, { turn: turnOf(turn, idx, `M${idx}`, {
  prompt: EXAMPLE_USER_PROMPT, applied, move: moveOf('CALL', 100, 'Ahead.', { reply: `ACTION: call\nAMOUNT: 0\nREASON: Ahead ${turn}.` }),
}) }) });
const lastReply = (log: DataLog, table: string) => replyOn(log, table)?.reply.split('\n').at(-1);

function shownAt(frames: StreamFrame[], table = T1) {
  let tables: Tables = {}, log = EMPTY_LOG;
  return frames.map(f => {
    tables = applyTables(tables, f, 1000);
    log = logDecisions(log, asList(tables));
    return { asked: promptOn(log, table, tables[table]?.display ?? null), answered: replyOn(log, table) };
  });
}
const asks = (t: string, gs: GameState, turn: number, idx: number, prompt?: string) => frameOf({ [t]: rowOf(gs, { turn: turnOf(turn, idx, `M${idx}`, { prompt }) }) });

test('before any decision there is no prompt and no reply; a turn gives its prompt at once, its move gives the reply, and the result keeps the same row', () => {
  const seen = shownAt([dealt(T1, state(7)), asks(T1, state(7), 1, 2, EXAMPLE_USER_PROMPT), answered(T1, state(7), 1, 2), answered(T1, state(7), 1, 2, true)]);
  assert.deepEqual(seen[0], { asked: null, answered: null });
  assert.deepEqual(seen[1], { asked: { seat: 2, model: 'M2', input: EXAMPLE_USER_PROMPT }, answered: null });
  assert.deepEqual(seen[2].asked, seen[1].asked);
  const { model, seat, action, reason, reply } = seen[2].answered!;
  assert.deepEqual([model, seat, action, reason, reply.split('\n')[0]], ['M2', 2, 'CALL', 'Ahead.', 'ACTION: call']);
  assert.strictEqual(seen[3].answered, seen[2].answered);
});

test('a prompt that comes only with the move is shown with it', () => {
  const seen = shownAt([dealt(T1, state(7)), asks(T1, state(7), 1, 2), answered(T1, state(7), 1, 2)]);
  assert.strictEqual(seen[1].asked, null);
  assert.strictEqual(seen[2].asked?.input, EXAMPLE_USER_PROMPT);
  assert.strictEqual(seen[2].answered?.model, 'M2');
});

test('the next turn moves the prompt on and keeps the last reply, also over a move without a reply, and between two hands both stay', () => {
  const next = EXAMPLE_USER_PROMPT.replace('Player 4', 'Player 5');
  const seen = shownAt([answered(T1, state(7), 1, 2), asks(T1, state(7), 2, 3, next), frameOf({ [T1]: rowOf(state(7), { turn: turnOf(2, 3, 'M3', { prompt: next, move: moveOf('FOLD', 0, '', { status: 'timeout' }) }) }) }), dealt(T1, state(8))]);
  assert.deepEqual(seen.slice(1).map(s => [s.asked?.model, s.asked?.input, s.answered?.model]), Array(3).fill(['M3', next, 'M2']));
});

test('another table shows its own prompt and reply, never those of the last table', () => {
  const frames = [answered(T1, state(7), 1, 2), dealt(T2, state(3))];
  assert.deepEqual(shownAt(frames, T2).at(-1), { asked: null, answered: null });
  assert.strictEqual(shownAt([...frames, answered(T2, state(3), 4, 5)], T2).at(-1)!.answered?.model, 'M5');
});

test('a move and its result that arrive in one draw still give the reply, with what the model saw before the move', () => {
  const after = state(7, 'river');
  after.pot = 9999;
  after.players[2] = { ...after.players[2], stack: 1 };
  const { log } = play([dealt(T1, state(7)), think(T1, state(7), 1, 2), answered(T1, after, 1, 2, true)]);
  assert.strictEqual(lastReply(log, T1), 'REASON: Ahead 1.');
  assert.deepEqual(log.rows.map(r => [r.key, r.street, r.saw]), [[`${T1}||7:1`, 'turn', SAW]]);
});

test('after a hidden tab missed several decisions, the last one gives its reply, and one without a prompt adds no row', () => {
  const seen = [dealt(T1, state(7)), think(T1, state(7), 1, 2), answered(T1, state(7), 1, 2)];
  assert.strictEqual(lastReply(play([...seen, answered(T1, state(7), 5, 4, true)]).log, T1), 'REASON: Ahead 5.');
  assert.deepEqual(play([...seen, act(T1, state(7), 5, 4, 'CALL', 100, 'why', true)]).log.rows.map(r => r.turn), [1]);
});

test('joining just after a hand has ended shows the last decision of that hand with its result', () => {
  const done = state(4, 'complete');
  done.players[2] = { ...done.players[2], handNet: 120 };
  const { log } = play([answered(T1, done, 9, 2, true)]);
  assert.strictEqual(lastReply(log, T1), 'REASON: Ahead 9.');
  assert.deepEqual(log.rows.map(r => [r.hand, r.turn, r.street, r.net]), [[4, 9, 'turn', 120]]);
});

test('the last row, prompt and reply of a table stay through many decisions at other tables, and its row never comes back as a new one', () => {
  const others = Array.from({ length: 3 * LOG_MAX }, (_, i) => answered(T2, state(1), i + 1, i % 9));
  const silent = (turn: number, prompt?: string, applied = false) => frameOf({ [T1]: rowOf(state(7), { turn: turnOf(turn, 2, 'M2', { prompt, applied, move: moveOf('FOLD', 0, '', { status: 'timeout' }) }) }) });
  const thinks = play([answered(T1, state(7), 1, 2), silent(2, EXAMPLE_USER_PROMPT), silent(3), think(T1, state(7), 4, 3), ...others]).log;
  assert.deepEqual(thinks.rows.filter(r => r.table === T1).map(r => r.turn), [3, 2, 1]);
  assert.strictEqual(promptOn(thinks, T1, null), thinks.rows.find(r => r.turn === 2 && r.table === T1));
  assert.strictEqual(lastReply(thinks, T1), 'REASON: Ahead 1.');
  for (const paused of [answered(T1, state(7, 'complete'), 1, 2, true), silent(1, EXAMPLE_USER_PROMPT, true)]) {
    const { logs } = play([paused, ...others]);
    assert.isTrue(logs.slice(1).every(({ rows }) => rows[0].table === T2 && rows.filter(r => r.table === T1).length === 1));
  }
});

test('after the engine starts again at hand 1, its decisions are new rows, and its results stay off the rows of the session before', () => {
  const session = (gameStartTime: string, street = 'preflop') => {
    const gs = { ...state(1, street), gameStartTime };
    if (street === 'complete') gs.players[2] = { ...gs.players[2], handNet: 50 };
    return gs;
  };
  const { log } = play([
    answered(T1, session('before'), 1, 2), answered(T1, session('before'), 2, 2),
    dealt(T1, session('after')), answered(T1, session('after'), 1, 2), answered(T1, session('after', 'complete'), 1, 2, true),
  ]);
  assert.deepEqual(log.rows.map(r => [r.session, r.turn, r.net]), [['after', 1, 50], ['before', 2, null], ['before', 1, null]]);
  assert.strictEqual(replyOn(log, T1), log.rows[0]);
});

const model = (bb100: number, ci: [number, number] | null) => ({ bb100, bb100_ci: ci });

test('the ranking scale holds zero, every dot and every normal range, and caps an absurd range at 4x the largest |bb/100|', () => {
  const a = model(10, [-5, 25]), b = model(-20, [-60, 20]);
  assert.deepEqual(rankScale([a, b]), [-64.25, 29.25]);
  assert.deepEqual(rankScale([a, b, model(30, [-900, 960])]), [-132, 132]);
  assert.deepEqual(rankScale([model(5, null)]), [-0.25, 5.25]);
  assert.deepEqual(rankScale([]), [-1.1, 1.1]);
});

test('the user prompt splits into the real prompt\'s sections, in order, text unchanged', () => {
  const s = promptSections(EXAMPLE_USER_PROMPT);
  assert.deepEqual(s.map(x => x.id), ['blinds', 'stacks', 'you', 'action', 'legal']);
  assert.strictEqual(s.map(x => x.text).join('\n\n'), EXAMPLE_USER_PROMPT);
  assert.match(s[2].text, /holding As Kd/);
  assert.match(s[3].text, /^Preflop:/);
  assert.strictEqual(sectionOf('Something else'), 'other');
});

const NO_SAW: Saw = { hole: [], position: '', street: '', board: [], pot: 0, toCall: 0, stack: 0, sized: 'raise' };
const SAW = sawOf(EXAMPLE_USER_PROMPT, NO_SAW);
const row = (o: Partial<DataRow> = {}): DataRow => ({
  key: 'k', table: '5-10-200bb', session: '', hand: 2, turn: 13, seat: 3, street: 'turn', model: 'M1', position: 'UTG+1', input: EXAMPLE_USER_PROMPT,
  action: 'CALL', amount: 100, reason: 'Ahead.', sb: 5, bb: 10, depth: 200, reply: 'ACTION: call\nAMOUNT: 0\nREASON: Ahead.', status: 'ok', retried: false,
  saw: SAW, net: null, ...o,
});

test('a row reads its blinds and starting stack from the table key', () => {
  assert.deepEqual(tableShape('5-10-200bb'), { sb: 5, bb: 10, depth: 200 });
  assert.deepEqual(tableShape('100-200-100bb'), { sb: 100, bb: 200, depth: 100 });
  assert.deepEqual(tableShape('odd', { stakes: { smallBlind: 25, bigBlind: 50 } }, 25000), { sb: 25, bb: 50, depth: 500 });
  assert.deepEqual(tableShape(null, null), { sb: 0, bb: 0, depth: null });
});

test('cards read with suit symbols and the ten as 10', () => {
  assert.strictEqual(cardText('Td'), '10♦');
  assert.strictEqual(cardText('7c'), '7♣');
  assert.strictEqual(cardText('As'), 'A♠');
  assert.strictEqual(cardText('Kh'), 'K♥');
  assert.strictEqual(cardsText(['Td', '7c']), '10♦ 7♣');
  assert.strictEqual(cardsText([]), '');
});

test('amounts are big blinds with the unit, one decimal at most and thousands separators', () => {
  assert.strictEqual(bbText(3980, 10), '398 BB');
  assert.strictEqual(bbText(1205, 10), '120.5 BB');
  assert.strictEqual(bbText(16470, 10), '1,647 BB');
  assert.strictEqual(bbText(1234567, 100), '12,345.7 BB');
  assert.strictEqual(bbText(33, 10), '3.3 BB');
  assert.strictEqual(bbText(1, 3), '0.3 BB');
  assert.strictEqual(bbText(0, 10), '0 BB');
});

test('what it saw is read from the prompt it was sent: cards, seat in words, street with the board, pot, the call and the stack', () => {
  assert.deepEqual(SAW, { hole: ['As', 'Kd'], position: 'UTG+1', street: 'turn', board: ['Qh', '7s', '2c', '9d'], pot: 250, toCall: 100, stack: 1130, sized: 'raise' });
  assert.strictEqual(sawText(SAW, 10), 'A♠ K♦ · under the gun +1 · turn Q♥ 7♠ 2♣ 9♦ · pot 25 BB · to call 10 BB · stack 113 BB');
  const pre = 'Blinds 5/10.\n\nOpponents:\nPlayer 1 (SB): 1,075 (107.5 BB)\n\nYou are Player 3 (BB), 2,000 (200 BB), holding Td 7c.\n\nPreflop: Player 1 (SB) posts 5, Player 3 (BB) posts 10, Player 1 (SB) calls 5. Pot 20.\n\nLegal actions: check, raise to 20–2,000, raise all-in 2,000.';
  const p = sawOf(pre, NO_SAW);
  assert.strictEqual(sawText(p, 10), '10♦ 7♣ · big blind · preflop · pot 2 BB · stack 200 BB', 'nothing to call leaves the call out');
  const flop = pre.replace('Pot 20.', 'Pot 20.\nFlop [5d Kh Ts]: Player 1 (SB) bets 1,205. Pot 1,225.').replace('check, raise to 20–2,000, raise all-in 2,000', 'fold, call 1,205, raise to 2,410–2,000');
  assert.strictEqual(sawText(sawOf(flop, NO_SAW), 10), '10♦ 7♣ · big blind · flop 5♦ K♥ 10♠ · pot 122.5 BB · to call 120.5 BB · stack 200 BB');
  const open = pre.replace('Pot 20.', 'Pot 20.\nFlop [5d Kh Ts]: no action yet. Pot 20.').replace('check, raise to 20–2,000, raise all-in 2,000', 'check, bet 10–2,000, bet all-in 2,000');
  assert.strictEqual(sawOf(open, NO_SAW).sized, 'bet');
  assert.strictEqual(sawText(sawOf(pre.replace('check, raise to 20–2,000, raise all-in 2,000', 'fold, call all-in 1,990'), NO_SAW), 10), '10♦ 7♣ · big blind · preflop · pot 2 BB · to call 199 BB · stack 200 BB');
  assert.strictEqual(sawOf('', SAW), SAW, 'no prompt keeps what the table showed');
});

test('a size shows only on a bet or a raise; fold, check, call and all-in are the bare word', () => {
  assert.strictEqual(moveText('FOLD', 0, 10, 'raise'), 'Fold');
  assert.strictEqual(moveText('CHECK', 0, 10, 'raise'), 'Check');
  assert.strictEqual(moveText('CALL', 1205, 10, 'raise'), 'Call');
  assert.strictEqual(moveText('ALL_IN', 16470, 10, 'raise'), 'All-in');
  assert.strictEqual(moveText('RAISE', 900, 10, 'raise'), 'Raise to 90 BB');
  assert.strictEqual(moveText('RAISE', 300, 10, 'bet'), 'Bet 30 BB', 'the engine names a bet a raise; the legal line says bet');
  assert.strictEqual(moveText('BET', 300, 10, 'raise'), 'Bet 30 BB');
  assert.deepEqual(didOf(row()), { move: 'Call', note: '' }, 'a clean row has no note');
});

test('the spoken action word is the lower-case word, all-in hyphenated', () => {
  assert.deepEqual(['FOLD', 'CHECK', 'CALL', 'BET', 'RAISE', 'ALL_IN', 'SMALL_BLIND'].map(actionWord), ['fold', 'check', 'call', 'bet', 'raise', 'all-in', 'small-blind']);
});

test('a note follows only when the reply was not played, took a second try, or the engine played another amount', () => {
  const illegal = row({ reply: 'ACTION: raise\nAMOUNT: 5\nREASON: Min.\n\n--- retry ---\nACTION: raise\nAMOUNT: 5\nREASON: Min.', action: 'FOLD', amount: 0, status: 'illegal', retried: true });
  assert.deepEqual(didOf(illegal), { move: 'Fold', note: 'illegal reply, folded' });
  assert.deepEqual(didOf(row({ reply: '', action: 'CHECK', amount: 0, status: 'timeout' })), { move: 'Check', note: 'no reply, checked' });
  assert.strictEqual(didOf(row({ reply: '', action: 'FOLD', amount: 0, status: 'service_error' })).note, 'no reply, folded');
  assert.strictEqual(didOf(row({ reply: 'blah', action: 'FOLD', amount: 0, status: 'unparseable' })).note, 'unreadable reply, folded');
  assert.deepEqual(['FOLD', 'CHECK', 'CALL', 'BET', 'RAISE', 'ALL_IN'].map(action => didOf(row({ reply: '', action, amount: 0, status: 'timeout' })).note), ['no reply, folded', 'no reply, checked', 'no reply, called', 'no reply, bet', 'no reply, raised', 'no reply, went all-in']);
  const twice = row({ reply: 'nonsense\n\n--- retry ---\nACTION: check\nREASON: Free card.', action: 'CHECK', amount: 0, retried: true });
  assert.deepEqual(didOf(twice), { move: 'Check', note: 'second try' });
  const over = row({ reply: 'ACTION: raise\nAMOUNT: 17770\nREASON: Max pressure.', action: 'ALL_IN', amount: 11300 });
  assert.deepEqual(didOf(over), { move: 'All-in', note: 'asked: raise to 1,777 BB' });
  assert.strictEqual(didOf(row({ reply: 'ACTION: raise\nAMOUNT: 1130\nREASON: Shove.', action: 'ALL_IN', amount: 1130 })).note, '', 'a raise of the whole stack is the all-in it asked for');
  assert.strictEqual(didOf(row({ reply: 'ACTION: raise\nAMOUNT: 300\nREASON: Value.', action: 'RAISE', amount: 300 })).note, '');
  assert.strictEqual(didOf(row({ reply: 'ACTION: raise\nAMOUNT: 250\nREASON: Value.', action: 'RAISE', amount: 300 })).note, 'asked: raise to 25 BB');
  assert.strictEqual(didOf(row({ reply: 'ACTION: call\nAMOUNT: 100\nREASON: Priced.', action: 'CALL', amount: 100 })).note, '', 'a call amount is not a size');
  assert.strictEqual(askedOther(row({ status: 'illegal', action: 'FOLD', amount: 0 })), null, 'a reply not played says so once');
  const covered = { ...SAW, toCall: 500, stack: 400 };
  assert.strictEqual(didOf(row({ reply: 'ACTION: call\nAMOUNT: 0\nREASON: Priced.', action: 'ALL_IN', amount: 400, saw: covered })).note, '', 'a call that covers the stack is the all-in it asked for');
  assert.strictEqual(didOf(row({ reply: 'ACTION: call\nAMOUNT: 0\nREASON: Priced.', action: 'ALL_IN', amount: 1130 })).note, 'asked: call', 'a call the engine made a shove says so');
  const both = row({ reply: 'x\n\n--- retry ---\nACTION: raise\nAMOUNT: 99999\nREASON: All of it.', action: 'ALL_IN', amount: 11300, retried: true });
  assert.strictEqual(didOf(both).note, 'second try · asked: raise to 9,999.9 BB');
});

test('why is the reason line word for word in quotation marks, or a muted note when there is none', () => {
  assert.strictEqual(cellText(row(), 'why'), '“Ahead.”');
  const long = 'Top pair top kicker is well ahead of a turn probe; raising folds out worse.';
  assert.strictEqual(cellText(row({ reply: `ACTION: call\nAMOUNT: 0\nREASON: ${long}`, reason: '' }), 'why'), `“${long}”`);
  assert.strictEqual(reasonOf(row({ reply: 'nonsense\n\n--- retry ---\nACTION: check\nREASON: Free card.' })), 'Free card.', 'the try that was played');
  assert.strictEqual(cellText(row({ reply: '', reason: '' }), 'why'), NO_REASON);
  assert.strictEqual(cellText(row({ reply: 'ACTION: fold', reason: '' }), 'why'), NO_REASON);
});

test('the hand result is the net in big blinds with a sign, and a dash while the hand runs', () => {
  assert.strictEqual(netText(null, 10), DASH);
  assert.strictEqual(netText(-2505, 10), '−250.5 BB');
  assert.strictEqual(netText(310, 10), '+31 BB');
  assert.strictEqual(netText(0, 10), '0 BB');
  assert.strictEqual(netText(123456, 10), '+12,345.6 BB');
  assert.strictEqual(cellText(row(), 'result'), DASH);
  assert.strictEqual(cellText(row({ net: -100 }), 'result'), '−10 BB');
});

test('a finished hand fills the result of every row of that hand still in view, and only that hand', () => {
  const T = '5-10-200bb', U = '25-50-200bb';
  const done = (hand: number, nets: number[]) => {
    const s = state(hand, 'complete');
    s.players = s.players.map((p, i) => ({ ...p, handNet: nets[i] ?? 0 }));
    return s;
  };
  const { log, logs } = play([
    think(T, state(7), 1, 2), act(T, state(7), 1, 2, 'RAISE', 30), act(T, state(7), 1, 2, 'RAISE', 30, 'why', true),
    think(T, state(7), 2, 3), act(T, state(7), 2, 3, 'CALL', 30), act(T, state(7), 2, 3, 'CALL', 30, 'why', true),
    think(U, state(7), 1, 2), act(U, state(7), 1, 2, 'FOLD', 0), act(U, state(7), 1, 2, 'FOLD', 0, 'why', true),
    act(T, done(7, [0, 0, 120, -120]), 2, 3, 'CALL', 30, 'why', true),
  ]);
  const before = logs.at(-2)!;
  assert.deepEqual(before.rows.map(r => r.net), [null, null, null]);
  assert.deepEqual(log.rows.map(r => [r.table, r.turn, r.net]), [[U, 1, null], [T, 2, -120], [T, 1, 120]]);
  assert.strictEqual(cellText(log.rows[2], 'result'), '+12 BB');
  const again = logDecisions(log, [{ key: T, gameState: done(7, [0, 0, 999, 0]), display: null }]);
  assert.strictEqual(again, log, 'a filled result stays and the log is unchanged');
  const other = logDecisions(log, [{ key: U, gameState: done(8, [0, 0, 50]), display: null }]);
  assert.strictEqual(other.rows[0].net, null, 'a later hand at the table does not fill an earlier one');
});

test('parseReply reads the last try of a retried reply', () => {
  assert.deepEqual(parseReply('ACTION: bet\nAMOUNT: 1,500\nREASON: thin value'), { action: 'BET', amount: 1500, reason: 'thin value' });
  assert.deepEqual(parseReply('nonsense\n\n--- retry ---\nACTION: all-in\nAMOUNT: 0\nREASON: shove'), { action: 'ALL_IN', amount: 0, reason: 'shove' });
  assert.strictEqual(parseReply('no lines here'), null);
});

test('a logged row carries the live status and retry of its decision, the seat position and the prompt it was sent, and reads what it saw from that prompt', () => {
  const T = '25-50-200bb';
  const { log } = play([
    think(T, state(3), 1, 2),
    frameOf({ [T]: rowOf(state(3), { turn: turnOf(1, 2, 'M2', { move: moveOf('FOLD', 0, '', { reply: 'ACTION: raise\nAMOUNT: 1', status: 'illegal', retried: true }) }) }) }),
  ]);
  assert.deepEqual([log.rows[0].sb, log.rows[0].bb, log.rows[0].depth, log.rows[0].status, log.rows[0].retried, log.rows[0].reply, log.rows[0].seat], [25, 50, 200, 'illegal', true, 'ACTION: raise\nAMOUNT: 1', 2]);
  assert.strictEqual(cellText(log.rows[0], 'did'), 'Fold · illegal reply, folded');
  const ok = play([think(T, state(3), 1, 2), act(T, state(3), 1, 2, 'CALL', 50)]).log.rows[0];
  assert.deepEqual([ok.status, ok.retried], ['ok', false], 'a move without the fields reads as played');
  const U = '5-10-200bb';
  const st = state(7);
  st.players[2].position = 'UTG';
  const sent = play([
    frameOf({ [U]: rowOf(st, { turn: turnOf(1, 2, 'M2', { prompt: EXAMPLE_USER_PROMPT }) }) }),
    frameOf({ [U]: rowOf(st, { turn: turnOf(1, 2, 'M2', { prompt: EXAMPLE_USER_PROMPT, move: moveOf('CALL', 100, 'Ahead.') }) }) }),
  ]);
  assert.strictEqual(sent.log.rows[0].position, 'UTG');
  assert.strictEqual(sent.log.rows[0].input, EXAMPLE_USER_PROMPT);
  assert.deepEqual(sent.log.rows[0].saw, SAW);
});

test('without a prompt, what it saw comes from the table the stream drew', () => {
  const T = '5-10-200bb';
  const st = state(7, 'flop');
  st.communityCards = ['5d', 'Kh', 'Ts'];
  st.pot = 120;
  st.players[2] = { ...st.players[2], position: 'CO', holeCards: ['Td', '7c'], stack: 1500, currentBet: 0 };
  st.players[3] = { ...st.players[3], currentBet: 40 };
  const { log } = play([think(T, st, 1, 2), act(T, st, 1, 2, 'FOLD', 0)]);
  assert.strictEqual(cellText(log.rows[0], 'saw'), '10♦ 7♣ · cutoff · flop 5♦ K♥ 10♠ · pot 12 BB · to call 4 BB · stack 150 BB');
});

test('without a prompt, a player facing a bet that covers the stack has the stack to call, not more', () => {
  const T = '5-10-200bb';
  const st = state(7, 'flop');
  st.players[2] = { ...st.players[2], stack: 240, currentBet: 10 };
  st.players[3] = { ...st.players[3], currentBet: 1000 };
  const { log } = play([think(T, st, 1, 2), act(T, st, 1, 2, 'FOLD', 0)]);
  assert.strictEqual(log.rows[0].saw.toCall, 240);
  assert.strictEqual(log.rows[0].saw.stack, 240);
});

type EngineRequest = {
  streets: { street: string; board: string[] }[]; position: string; hole_cards: string[]; pot: number; to_call: number; stack: number; legal_actions: { type: string }[];
};
const REQUESTS = new URL('../../../engine/api/testdata/requests/', import.meta.url);
const PROMPTS = new URL('../../../llm/tests/saved_prompts/', import.meta.url);

test('every prompt the model service rendered from a saved engine request reads back as the table state in that request', () => {
  const names = readdirSync(PROMPTS).map(f => f.replace(/\.txt$/, ''));
  assert.isAtLeast(names.length, 8);
  for (const name of names) {
    const asked = JSON.parse(readFileSync(new URL(`${name}.json`, REQUESTS), 'utf8')) as EngineRequest;
    const { street, board } = asked.streets.at(-1)!;
    assert.deepEqual(sawOf(readFileSync(new URL(`${name}.txt`, PROMPTS), 'utf8'), NO_SAW), {
      hole: asked.hole_cards, position: asked.position, street, board, pot: asked.pot, toCall: Math.min(asked.to_call, asked.stack), stack: asked.stack,
      sized: asked.legal_actions.some(a => a.type === 'BET') ? 'bet' : 'raise',
    }, name);
  }
});

test('the bar counts only the tables the engine runs, with one table in the singular', () => {
  const off = { off: true };
  assert.strictEqual(barStatus('Live', [off, {}, off, off], 12).text, 'Live · 1 table · 12 watching');
  assert.strictEqual(barStatus('Live', [{}, {}], undefined).text, 'Live · 2 tables');
  assert.strictEqual(barStatus('Paused', [{}], undefined).text, 'Paused');
});
