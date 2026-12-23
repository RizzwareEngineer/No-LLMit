import { readFileSync, readdirSync } from 'node:fs';
import { assert, test } from 'vitest';
import type { GameState, PlayerState, ServerMessage } from './api';
import { type Tables, applyMessage } from './stream';
import {
  type DataRow, type Saw, DASH, EMPTY_LOG, LOG_MAX, NO_REASON, askedOther, barStatus, bbText, cardText, cardsText, cellText, didOf, moveText, netText, parseReply, reasonOf, sawOf, sawText, tableShape, logDecisions, newestOn, promptSections, rankScale, sectionOf,
} from './aboutData';
import { actionWord } from './actions';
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

test('rows from every table, at most LOG_MAX kept, enough to fill the tallest frame', () => {
  const ms: ServerMessage[] = [];
  for (let i = 0; i < LOG_MAX + 5; i++) {
    const t = i % 2 ? 'x' : 'y';
    ms.push(msg(t, 'game_state', state(1)), think(t, i, 0), act(t, i, 0, 'BET', 20 + i));
  }
  const { log } = play(ms);
  assert.strictEqual(log.rows.length, LOG_MAX);
  assert.strictEqual(log.rows[0].amount, 20 + LOG_MAX + 4);
  assert.deepEqual(new Set(log.rows.map(r => r.table)), new Set(['x', 'y']));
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
  key: 'k', table: '5-10-200bb', hand: 2, turn: 13, seat: 3, street: 'turn', model: 'M1', position: 'UTG+1', input: EXAMPLE_USER_PROMPT,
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
    msg(T, 'game_state', state(7)), think(T, 1, 2), act(T, 1, 2, 'RAISE', 30), msg(T, 'game_state', state(7)),
    think(T, 2, 3), act(T, 2, 3, 'CALL', 30), msg(T, 'game_state', state(7)),
    msg(U, 'game_state', state(7)), think(U, 1, 2), act(U, 1, 2, 'FOLD', 0), msg(U, 'game_state', state(7)),
    msg(T, 'game_state', done(7, [0, 0, 120, -120])),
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
    msg(T, 'game_state', state(3)), think(T, 1, 2),
    msg(T, 'llm_action', { turn: 1, playerIdx: 2, playerName: 'M2', action: 'FOLD', amount: 0, reason: '', reply: 'ACTION: raise\nAMOUNT: 1', status: 'illegal', retried: true }),
  ]);
  assert.deepEqual([log.rows[0].sb, log.rows[0].bb, log.rows[0].depth, log.rows[0].status, log.rows[0].retried, log.rows[0].reply, log.rows[0].seat], [25, 50, 200, 'illegal', true, 'ACTION: raise\nAMOUNT: 1', 2]);
  assert.strictEqual(cellText(log.rows[0], 'did'), 'Fold · illegal reply, folded');
  const ok = play([msg(T, 'game_state', state(3)), think(T, 1, 2), act(T, 1, 2, 'CALL', 50)]).log.rows[0];
  assert.deepEqual([ok.status, ok.retried], ['ok', false], 'an older engine without the fields reads as played');
  const U = '5-10-200bb';
  const st = state(7);
  st.players[2].position = 'UTG';
  const sent = play([
    msg(U, 'game_state', st),
    msg(U, 'llm_thinking', { turn: 1, playerIdx: 2, playerName: 'M2', prompt: EXAMPLE_USER_PROMPT }),
    act(U, 1, 2, 'CALL', 100, 'Ahead.'),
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
  const { log } = play([msg(T, 'game_state', st), think(T, 1, 2), act(T, 1, 2, 'FOLD', 0)]);
  assert.strictEqual(cellText(log.rows[0], 'saw'), '10♦ 7♣ · cutoff · flop 5♦ K♥ 10♠ · pot 12 BB · to call 4 BB · stack 150 BB');
});

test('without a prompt, a player facing a bet that covers the stack has the stack to call, not more', () => {
  const T = '5-10-200bb';
  const st = state(7, 'flop');
  st.players[2] = { ...st.players[2], stack: 240, currentBet: 10 };
  st.players[3] = { ...st.players[3], currentBet: 1000 };
  const { log } = play([msg(T, 'game_state', st), think(T, 1, 2), act(T, 1, 2, 'FOLD', 0)]);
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
