import { assert, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { frameOf, moveOf, rowOf, turnOf } from '../../tests/fixture/rows';
import type { GameState, PlayerState } from './api';
import type { TablePayload } from './contract';
import { type Tables, applyTables } from './stream';
import { datasetWord, exampleRow, legalFromPrompt, rowGroups, shortPrompt, PROMPT_SHOWN } from './aboutTurn';
import { EMPTY_LOG, logDecisions, type DataRow } from './aboutData';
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
const raised = moveOf('RAISE', 30, 'Ace-king opens from early position.', { reply: REPLY });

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
    rowOf(st, { turn: turnOf(4, 2, 'M2', { prompt: PROMPT }) }),
    rowOf(st, { turn: turnOf(4, 2, 'M2', { prompt: PROMPT, move: { ...raised, status: 'ok' } }) }),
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
  assert.deepEqual([row.played_action.v, row.street_total.v, row.is_all_in.v, row.amount_adjusted.v], ['raise', 30, false, false]);
  assert.deepEqual([row.status, row.retried, row.rejected_reply], [{ v: 'ok', live: true }, { v: false, live: true }, { v: null, live: true }]);
  assert.deepEqual(row.legal_actions.v, [
    { type: 'fold', amount: null, min: null, max: null }, { type: 'call', amount: 10, min: null, max: null },
    { type: 'raise', amount: null, min: 20, max: 2000 }, { type: 'all_in', amount: 2000, min: null, max: null },
  ]);
  assert.strictEqual(row.user_prompt.v, shortPrompt(PROMPT));
  assert.ok((row.user_prompt.v as string).endsWith('…') && (row.user_prompt.v as string).length <= PROMPT_SHOWN + 1);
  assert.deepEqual(row.hand_net_bb, { v: null, live: false }, 'the hand is still running');
  assert.deepEqual(flat({ ...r, net: -125 }, true).hand_net_bb, { v: -12.5, live: true });
  for (const k of ['hand_id', 'model_requested', 'turn_latency_ms', 'tokens_in', 'tokens_out', 'cost_usd', 'reasoning_text', 'hand_all_in_ev_net_bb']) assert.strictEqual(row[k].live, false, `${k} is never on the stream: an example, greyed`);
});

test('a reply the engine did not play shows its status, retry, the rejected try and the fallback it applied', () => {
  const r = logged([
    rowOf(state(3)),
    rowOf(state(3), { turn: turnOf(1, 2, 'M2', { prompt: PROMPT }) }),
    rowOf(state(3), { turn: turnOf(1, 2, 'M2', { prompt: PROMPT, move: moveOf('FOLD', 0, '', { reply: 'ACTION: raise\nAMOUNT: 7\n\n--- retry ---\nACTION: call\nAMOUNT: 7', status: 'illegal', retried: true }) }) }),
  ]);
  const row = Object.fromEntries(rowGroups(r, true).flatMap(g => g.fields).map(([k, v]) => [k, v]));
  assert.deepEqual([row.parsed_action, row.parsed_raise_to, row.status, row.retried, row.played_action, row.chips_added, row.rejected_reply], ['call', null, 'illegal', true, 'fold', 0, 'ACTION: raise\nAMOUNT: 7']);
});

test('action words are the exporter\'s: lower case, all_in, and a raise with nothing to call is a bet', () => {
  assert.deepEqual(['FOLD', 'ALL-IN', 'ALL_IN', 'RAISE', 'CALL'].map(a => datasetWord(a)), ['fold', 'all_in', 'all_in', 'raise', 'call']);
  assert.equal(datasetWord('RAISE', ['FOLD', 'CHECK', 'BET']), 'bet');
  assert.equal(datasetWord(null), null);
});

test('an all-in is played as a call, a bet or a raise as the exporter names it', () => {
  const ex = exampleRow(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);
  const played = (saw: Partial<DataRow['saw']>) => Object.fromEntries(rowGroups({ ...ex, action: 'ALL_IN', saw: { ...ex.saw, ...saw } }, true).flatMap(g => g.fields).map(([k, v]) => [k, v])).played_action;
  assert.deepEqual([played({ toCall: 500, stack: 300 }), played({ toCall: 0, stack: 300, sized: 'bet' }), played({ toCall: 100, stack: 300, sized: 'raise' })], ['call', 'bet', 'raise']);
});

const legalLine = (line: string, streetBet?: number) => legalFromPrompt(`Blinds 5/10.\n\nLegal actions: ${line}.`, streetBet);

test("the legal actions are read from the engine's own line in the prompt", () => {
  assert.deepEqual(legalLine('fold, check, bet 10–1,930, bet all-in 1,930'), [{ type: 'FOLD' }, { type: 'CHECK' }, { type: 'BET', min: 10, max: 1930 }, { type: 'ALL-IN', amount: 1930 }]);
  assert.deepEqual(legalLine('fold, call 100, raise to 200–1,130, raise all-in 1,130'), [{ type: 'FOLD' }, { type: 'CALL', amount: 100 }, { type: 'RAISE', min: 200, max: 1130 }, { type: 'ALL-IN', amount: 1130 }]);
  assert.deepEqual(legalLine('fold, call 100, all-in 150'), [{ type: 'FOLD' }, { type: 'CALL', amount: 100 }, { type: 'ALL-IN', amount: 150 }]);
  assert.deepEqual(legalLine('fold, call all-in 60', 5), [{ type: 'FOLD' }, { type: 'CALL', amount: 60 }, { type: 'ALL-IN', amount: 65 }], 'call all-in: the call of the whole stack and the all-in to the street total');
  assert.deepEqual(legalLine('fold, call 50'), [{ type: 'FOLD' }, { type: 'CALL', amount: 50 }], 'raising closed: no raise and no all-in');
  assert.deepEqual(legalFromPrompt('no legal line here'), []);
});

test('every field in the full row is a column of the exporter\'s decisions table', () => {
  const py = readFileSync(join(__dirname, '../../../dataset/schema.py'), 'utf8');
  const block = py.slice(py.indexOf('DECISIONS = pa.schema(['), py.indexOf('HANDS = pa.schema(['));
  const cols = [...block.matchAll(/\("([a-z_]+)", /g)].map(m => m[1]);
  assert.ok(cols.length > 50);
  const ex = exampleRow(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);
  for (const g of rowGroups(ex, false)) {
    for (const [k] of g.fields) assert.ok(cols.includes(k), `${k} is not an exporter column`);
  }
});
