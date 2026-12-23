import { assert, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { frameOf, moveOf, rowOf, turnOf } from '../../tests/fixture/rows';
import type { GameState, PlayerState } from './api';
import type { MovePayload, TablePayload, TurnPayload } from './contract';
import { type Tables, applyTables } from './stream';
import { EXAMPLE, EXAMPLE_ROW, datasetWord, rowGroups, shortPrompt, PROMPT_SHOWN } from './aboutTurn';
import { EMPTY_LOG, cellText, didOf, logDecisions, reasonOf, replyText, sawOf, type DataRow } from './aboutData';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT } from './systemPrompt';

const T = '5-10-200bb';
const PROMPT = 'Blinds 5/10.\n\nYou are Player 3 (UTG), 2,000 (200 BB), holding Ah Kd.\n\nLegal actions: fold, call 10, raise to 20–2,000, raise all-in 2,000.';
const REPLY = 'ACTION: raise\nAMOUNT: 30\nREASON: Ace-king opens from early position.';
const player = (i: number, o: Partial<PlayerState> = {}): PlayerState => ({ id: `p${i}`, name: `M${i}`, stack: 2000, status: 'active', currentBet: 0, isButton: false, position: '', winnings: 0, ...o });
const state = (hand = 7): GameState => ({
  handNumber: hand, street: 'preflop', pot: 15, communityCards: [], currentPlayerIdx: 2,
  players: [player(0, { currentBet: 5 }), player(1, { currentBet: 10 }), player(2), player(3), player(4), player(5), player(6), player(7), player(8)],
  stakes: { smallBlind: 5, bigBlind: 10 }, gameStartTime: '',
});
const raised = moveOf('RAISE', 30, 'Ace-king opens from early position.', { replies: [REPLY], parsed: { action: 'RAISE', amount: 30, reason: 'Ace-king opens from early position.' } });
const LEGAL = [{ type: 'FOLD' }, { type: 'CALL', amount: 10 }, { type: 'RAISE', min: 20, max: 2000 }, { type: 'ALL-IN', amount: 2000 }];

function logged(rows: TablePayload[]): DataRow {
  let tables: Tables = {}, log = EMPTY_LOG;
  for (const row of rows) {
    tables = applyTables(tables, frameOf({ [T]: row }), 0);
    log = logDecisions(log, Object.entries(tables).map(([key, v]) => ({ key, gameState: v.gameState, display: v.display })));
  }
  return log.rows[0];
}
const flat = (r: DataRow, real: boolean) => Object.fromEntries(rowGroups(r, real).flatMap(g => g.fields).map(([k, v, live]) => [k, { v, live }]));

test('the full row derives every field it can from the live decision, and greys the ones the stream never sends', () => {
  const st = state(12);
  st.players[2] = { ...st.players[2], position: 'UTG', stack: 1990 };
  const r = logged([
    rowOf(st),
    rowOf(st, { turn: turnOf(4, 2, 'M2', { prompt: PROMPT, legalActions: LEGAL }) }),
    rowOf(st, { turn: turnOf(4, 2, 'M2', { prompt: PROMPT, legalActions: LEGAL, move: { ...raised, status: 'ok' } }) }),
  ]);
  const row = flat(r, true);
  assert.deepEqual(row.decision_number, { v: 4, live: true });
  assert.deepEqual(row.street, { v: 'preflop', live: true });
  assert.deepEqual(row.player, { v: 'M2', live: true });
  assert.deepEqual(row.position, { v: 'UTG', live: true });
  assert.deepEqual(row.hole_cards, { v: ['Ah', 'Kd'], live: true });
  assert.deepEqual([row.small_blind, row.big_blind, row.table_buy_in, row.table_key], [{ v: 5, live: true }, { v: 10, live: true }, { v: 2000, live: true }, { v: T, live: true }]);
  assert.deepEqual([row.to_call, row.stack_before], [{ v: 10, live: true }, { v: 2000, live: true }]);
  assert.deepEqual(row.raw_reply, { v: REPLY, live: true });
  assert.deepEqual([row.parsed_action.v, row.parsed_raise_to.v, row.parsed_reason.v], ['raise', 30, 'Ace-king opens from early position.']);
  assert.deepEqual([row.played_action.v, row.street_total.v, row.is_all_in.v], ['raise', 30, false]);
  assert.deepEqual([row.status, row.retried, row.rejected_reply], [{ v: 'ok', live: true }, { v: false, live: true }, { v: null, live: true }]);
  assert.deepEqual(row.legal_actions.v, [
    { type: 'fold', amount: null, min: null, max: null }, { type: 'call', amount: 10, min: null, max: null },
    { type: 'raise', amount: null, min: 20, max: 2000 }, { type: 'all_in', amount: 2000, min: null, max: null },
  ]);
  assert.strictEqual(row.user_prompt.v, shortPrompt(PROMPT));
  assert.ok((row.user_prompt.v as string).endsWith('…') && (row.user_prompt.v as string).length <= PROMPT_SHOWN + 1);
  assert.deepEqual(row.hand_net_bb, { v: 18, live: false }, 'the hand is still running: an example, greyed');
  assert.deepEqual(flat({ ...r, net: -125 }, true).hand_net_bb, { v: -12.5, live: true });
  for (const k of ['hand_id', 'model_requested', 'turn_latency_ms', 'tokens_in', 'tokens_out', 'cost_usd', 'reasoning_text', 'hand_all_in_ev_net_bb']) assert.strictEqual(row[k].live, false, `${k} is never on the stream: an example, greyed`);
});

const decided = (move: MovePayload, more: Partial<TurnPayload> = {}) => logged([rowOf(state(3)), rowOf(state(3), { turn: turnOf(1, 2, 'M2', { prompt: PROMPT, legalActions: LEGAL, move, ...more }) })]);
const values = (r: DataRow) => Object.fromEntries(rowGroups(r, true).flatMap(g => g.fields).map(([k, v]) => [k, v]));

test('to_call is the full amount the engine sends, while the sentence names what the player can pay; an older engine leaves the old number', () => {
  const covered = PROMPT.replace('fold, call 10, raise to 20–2,000, raise all-in 2,000', 'fold, call all-in 2,000');
  const facing = (toCall?: number, prompt = covered) => decided(moveOf('ALL_IN', 2000, 'Call.', { replies: [REPLY], status: 'ok' }), { prompt, toCall });
  assert.deepEqual([values(facing(3984)).to_call, values(facing(3984)).stack_before, values(facing(3984)).played_action], [3984, 2000, 'call']);
  assert.match(cellText(facing(3984), 'saw'), / · to call 200 BB · stack 200 BB$/);
  assert.strictEqual(values(facing()).to_call, 2000);
  assert.strictEqual(values(facing(0, PROMPT)).to_call, 0, 'a sent 0 is not a missing number');
});

test('a reply the engine did not play shows its status, retry, the rejected try and the fallback it applied', () => {
  const r = decided(moveOf('FOLD', 0, '', { replies: ['ACTION: raise\nAMOUNT: 7', 'ACTION: call\nAMOUNT: 7'], parsed: { action: 'CALL', amount: 0, reason: '' }, status: 'illegal', retried: true }));
  const row = values(r);
  assert.deepEqual([row.parsed_action, row.parsed_raise_to, row.status, row.retried, row.played_action, row.chips_added, row.rejected_reply], ['call', null, 'illegal', true, 'fold', 0, 'ACTION: raise\nAMOUNT: 7']);
  assert.strictEqual(row.raw_reply, 'ACTION: call\nAMOUNT: 7');
});

test('an accepted reply in odd dress shows the move without a note, and its parsed move in the full row', () => {
  for (const [reply, action, amount, parsed, did, word, raiseTo] of [
    ['ACTION: raise all-in\nREASON: Jam.', 'ALL_IN', 2000, 0, 'All-in', 'all_in', null],
    ['ACTION: raise to 300\nREASON: Jam.', 'RAISE', 300, 300, 'Raise to 30 BB', 'raise', 300],
    ['ACTION: call 100\nREASON: Jam.', 'CALL', 10, 0, 'Call', 'call', null],
    ['ACTION: raise\nAMOUNT: 300 chips (3x)\nREASON: Jam.', 'RAISE', 300, 300, 'Raise to 30 BB', 'raise', 300],
    ['**ACTION:** raise\n**AMOUNT:** 300\n**REASON:** Jam.', 'RAISE', 300, 300, 'Raise to 30 BB', 'raise', 300],
  ] as const) {
    const r = decided(moveOf(action, amount, 'Jam.', { replies: [reply], parsed: { action, amount: parsed, reason: 'Jam.' }, status: 'ok' }));
    const row = values(r);
    assert.deepEqual(didOf(r), { move: did, note: '' }, reply);
    assert.deepEqual([row.parsed_action, row.parsed_raise_to, row.parsed_reason, row.raw_reply], [word, raiseTo, 'Jam.', reply]);
  }
});

test('a decision with two tries shows the first as the rejected one and the reason of the last one that was read', () => {
  const r = decided(moveOf('CALL', 10, 'Priced in.', { replies: ['ACTION: check\nREASON: Free card.', 'ACTION: call\nREASON: Priced in.'], parsed: { action: 'CALL', amount: 0, reason: 'Priced in.' }, status: 'ok', retried: true }));
  const row = values(r);
  assert.deepEqual([row.rejected_reply, row.parsed_action, row.parsed_reason, reasonOf(r)], ['ACTION: check\nREASON: Free card.', 'call', 'Priced in.', 'Priced in.']);
});

test('a second try without an answer leaves the parsed columns and the raw reply empty and puts the first reply under rejected_reply, as the dataset does', () => {
  const r = decided(moveOf('FOLD', 0, '', { replies: ['ACTION: check\nREASON: Free card.'], status: 'illegal', retried: true }));
  const row = values(r);
  assert.deepEqual(didOf(r), { move: 'Fold', note: 'illegal reply, folded' });
  assert.deepEqual([row.parsed_action, row.parsed_raise_to, row.parsed_reason, row.raw_reply], [null, null, null, null]);
  assert.deepEqual([row.rejected_reply, row.retried, row.played_action, row.status], ['ACTION: check\nREASON: Free card.', true, 'fold', 'illegal']);
  assert.strictEqual(reasonOf(r), '');
  assert.strictEqual(replyText(r), 'ACTION: check\nREASON: Free card.');
});

test('a raise whose size could not be read has no parsed size', () => {
  const r = decided(moveOf('FOLD', 0, '', { replies: ['ACTION: raise\nAMOUNT: 3 BB'], parsed: { action: 'RAISE', amount: 0, reason: '' }, status: 'illegal' }));
  assert.deepEqual([values(r).parsed_action, values(r).parsed_raise_to], ['raise', null]);
});

test('a raise that can only be the all-in keeps its size, and a first bet is called a bet', () => {
  const parsedOf = (action: string, amount: number, legalActions: TurnPayload['legalActions']) => {
    const row = values(decided(moveOf(action, amount, 'Jam.', { replies: ['ACTION: raise'], parsed: { action, amount, reason: 'Jam.' }, status: 'ok' }), { legalActions }));
    return [row.parsed_action, row.parsed_raise_to];
  };
  assert.deepEqual(parsedOf('ALL_IN', 300, [{ type: 'FOLD' }, { type: 'CALL', amount: 200 }, { type: 'ALL-IN', amount: 300 }]), ['all_in', 300]);
  assert.deepEqual(parsedOf('RAISE', 60, [{ type: 'CHECK' }, { type: 'BET', min: 10, max: 2000 }]), ['bet', 60]);
});

test('a decision without a reply or a prompt shows the legal moves the engine sent and empty reply columns, all as its own', () => {
  const row = flat(decided(moveOf('FOLD', 0, '', { status: 'service_error' }), { prompt: undefined }), true);
  assert.strictEqual((row.legal_actions.v as unknown[]).length, 4);
  assert.deepEqual([row.legal_actions.live, row.user_prompt.live, row.parsed_action, row.raw_reply, row.rejected_reply], [true, true, { v: null, live: true }, { v: null, live: true }, { v: null, live: true }]);
});

test('grey marks exactly the values that are not this decision\'s own, and they are the same examples on every row', () => {
  const NEVER_SENT = {
    model_requested: 'openai/gpt-oss-20b', model_served: 'openai/gpt-oss-20b', upstream_provider: 'DeepInfra', effective_stack: 1075, stacks_behind: EXAMPLE_ROW.stacks_behind,
    actions_before: EXAMPLE_ROW.actions_before, prompt_version: 'a1b2c3d', reasoning_text: EXAMPLE_ROW.reasoning, hand_all_in_ev_net_bb: 18, tokens_in: 431, tokens_out: 41,
    reasoning_tokens: 0, cost_usd: 0.000021, turn_latency_ms: 1840, decision_id: EXAMPLE_ROW.decision_id, hand_id: EXAMPLE_ROW.hand_id, decided_at: EXAMPLE_ROW.decided_at,
  };
  const grey = (r: DataRow) => Object.fromEntries(rowGroups(r, true).flatMap(g => g.fields).filter(([, , live]) => !live).map(([k, v]) => [k, v]));
  const raise = decided(raised), call = decided(moveOf('CALL', 10, 'Priced in.', { replies: [REPLY], status: 'ok' }));
  const jam = decided(moveOf('ALL_IN', 2000, 'Jam.', { replies: [REPLY], status: 'ok' })), down = decided(moveOf('FOLD', 0, '', { status: 'service_error' }), { prompt: undefined });
  const running = { hand_net_bb: 18 };
  assert.deepEqual(grey(raise), { ...NEVER_SENT, ...running, chips_added: 100 });
  assert.deepEqual(grey(jam), { ...NEVER_SENT, ...running, chips_added: 100 });
  assert.deepEqual(grey(call), { ...NEVER_SENT, ...running, street_total: 100 });
  assert.deepEqual(grey(down), { ...NEVER_SENT, ...running, street_total: 100 });
  assert.deepEqual(grey({ ...raise, net: -125 }), { ...NEVER_SENT, chips_added: 100 }, 'the hand is over');
  assert.deepEqual(grey({ ...raise, net: -125, depth: null }), { ...NEVER_SENT, chips_added: 100, table_buy_in: 2000 }, 'a table whose buy-in is not known');
  assert.deepEqual([values(EXAMPLE).chips_added, values(EXAMPLE).street_total], [100, 100]);
});

test('the example reads as its own prompt and reply', () => {
  assert.deepEqual(EXAMPLE.saw, sawOf(EXAMPLE_USER_PROMPT, { ...EXAMPLE.saw, hole: [], board: [] }));
  assert.strictEqual(EXAMPLE_REPLY, `ACTION: call\nAMOUNT: 0\nREASON: ${EXAMPLE.parsed!.reason}`);
  assert.deepEqual([EXAMPLE.parsed!.action, EXAMPLE.parsed!.amount, EXAMPLE.action, EXAMPLE.amount], ['CALL', 0, 'CALL', EXAMPLE.saw.toCall]);
  assert.strictEqual(EXAMPLE.toCall, EXAMPLE.saw.toCall);
  assert.deepEqual(values(EXAMPLE).legal_actions, [
    { type: 'fold', amount: null, min: null, max: null }, { type: 'call', amount: 100, min: null, max: null },
    { type: 'raise', amount: null, min: 200, max: 1130 }, { type: 'all_in', amount: 1130, min: null, max: null },
  ]);
});

test('action words are the exporter\'s: lower case, all_in, and a raise with nothing to call is a bet', () => {
  assert.deepEqual(['FOLD', 'ALL-IN', 'ALL_IN', 'RAISE', 'CALL'].map(a => datasetWord(a)), ['fold', 'all_in', 'all_in', 'raise', 'call']);
  assert.equal(datasetWord('RAISE', ['FOLD', 'CHECK', 'BET']), 'bet');
  assert.equal(datasetWord(null), null);
});

test('an all-in is played as a call, a bet or a raise as the exporter names it', () => {
  const played = (saw: Partial<DataRow['saw']>) => Object.fromEntries(rowGroups({ ...EXAMPLE, action: 'ALL_IN', saw: { ...EXAMPLE.saw, ...saw } }, true).flatMap(g => g.fields).map(([k, v]) => [k, v])).played_action;
  assert.deepEqual([played({ toCall: 500, stack: 300 }), played({ toCall: 0, stack: 300, sized: 'bet' }), played({ toCall: 100, stack: 300, sized: 'raise' })], ['call', 'bet', 'raise']);
});

test('every field in the full row is a column of the exporter\'s decisions table', () => {
  const py = readFileSync(join(__dirname, '../../../dataset/schema.py'), 'utf8');
  const block = py.slice(py.indexOf('DECISIONS = pa.schema(['), py.indexOf('HANDS = pa.schema(['));
  const cols = [...block.matchAll(/\("([a-z_]+)", /g)].map(m => m[1]);
  assert.ok(cols.length > 50);
  for (const g of rowGroups(EXAMPLE, false)) {
    for (const [k] of g.fields) assert.ok(cols.includes(k), `${k} is not an exporter column`);
  }
});
