import { readFileSync, readdirSync } from 'node:fs';
import { assert, test } from 'vitest';
import { frameOf, moveOf, rowOf, turnOf } from '../../tests/fixture/rows';
import type { GameState, PlayerState } from './api';
import type { StreamFrame } from './contract';
import { type Tables, applyTables } from './stream';
import { cellText, reasonOf } from '@/components/about/rowWords';
import { type DataLog, type Saw, EMPTY_LOG, LOG_MAX, logDecisions, newestOn, promptOn, replyOn, replyText, sawOf, tableShape } from './aboutData';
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
  frameOf({ [t]: rowOf(gs, { turn: turnOf(turn, idx, `M${idx}`, { move: moveOf(action, amount, reason, { replies: [`REASON: ${reason}`], parsed: { action, amount, reason } }), applied }) }) });

test('a decision becomes a row when its reply arrives, newest first, with the fields the engine records', () => {
  const T = '5-10-200bb';
  const { log, logs } = play([
    dealt(T, state(7)), think(T, state(7), 1, 2), act(T, state(7), 1, 2, 'RAISE', 30, 'Opens.'), act(T, state(7), 1, 2, 'RAISE', 30, 'Opens.', true),
    think(T, state(7), 2, 3), act(T, state(7), 2, 3, 'FOLD', 0, 'Weak.'),
  ]);
  assert.strictEqual(logs[1].rows.length, 0);
  assert.strictEqual(logs[2].rows.length, 1);
  assert.deepEqual(log.rows.map(r => [r.table, r.hand, r.turn, r.street, r.model, r.action, r.amount, reasonOf(r)]), [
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
  prompt: EXAMPLE_USER_PROMPT, applied, move: moveOf('CALL', 100, 'Ahead.', { replies: [`ACTION: call\nAMOUNT: 0\nREASON: Ahead ${turn}.`], parsed: { action: 'CALL', amount: 0, reason: `Ahead ${turn}.` } }),
}) }) });
const lastReply = (log: DataLog, table: string) => replyOn(log, table)?.replies.at(-1)?.split('\n').at(-1);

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
  const { model, seat, action, replies } = seen[2].answered!;
  assert.deepEqual([model, seat, action, reasonOf(seen[2].answered!), replies[0].split('\n')[0]], ['M2', 2, 'CALL', 'Ahead 1.', 'ACTION: call']);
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

test('a reply that is empty text shows as no reply, and one after an empty first try shows with it', () => {
  const said = (turn: number, replies: string[]) => frameOf({ [T1]: rowOf(state(7), { turn: turnOf(turn, 2, 'M2', { prompt: EXAMPLE_USER_PROMPT, move: moveOf('FOLD', 0, '', { replies }) }) }) });
  const seen = shownAt([said(1, ['ACTION: fold']), said(2, ['']), said(3, ['', 'ACTION: call'])]);
  assert.deepEqual(seen.map(s => replyText(s.answered!)), ['ACTION: fold', 'ACTION: fold', '\n\n--- retry ---\nACTION: call']);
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

const NO_SAW: Saw = { hole: [], position: '', street: '', board: [], pot: 0, toCall: 0, stack: 0, sized: 'raise' };
const SAW = sawOf(EXAMPLE_USER_PROMPT, NO_SAW);

test('a row reads its blinds and starting stack from the table key', () => {
  assert.deepEqual(tableShape('5-10-200bb'), { sb: 5, bb: 10, depth: 200 });
  assert.deepEqual(tableShape('100-200-100bb'), { sb: 100, bb: 200, depth: 100 });
  assert.deepEqual(tableShape('odd', { stakes: { smallBlind: 25, bigBlind: 50 } }, 25000), { sb: 25, bb: 50, depth: 500 });
  assert.deepEqual(tableShape(null, null), { sb: 0, bb: 0, depth: null });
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

test('a logged row carries the live status and retry of its decision, the seat position and the prompt it was sent, and reads what it saw from that prompt', () => {
  const T = '25-50-200bb';
  const { log } = play([
    think(T, state(3), 1, 2),
    frameOf({ [T]: rowOf(state(3), { turn: turnOf(1, 2, 'M2', { move: moveOf('FOLD', 0, '', { replies: ['ACTION: raise\nAMOUNT: 1'], status: 'illegal', retried: true }) }) }) }),
  ]);
  assert.deepEqual([log.rows[0].sb, log.rows[0].bb, log.rows[0].depth, log.rows[0].status, log.rows[0].retried, log.rows[0].replies, log.rows[0].seat], [25, 50, 200, 'illegal', true, ['ACTION: raise\nAMOUNT: 1'], 2]);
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

