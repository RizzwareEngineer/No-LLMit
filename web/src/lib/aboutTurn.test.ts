import { assert, test } from 'vitest';
import type { GameState, PlayerState, ServerMessage } from './api';
import { type DisplayState, type Tables, applyMessage } from './stream';
import { NO_TURNS, followStep, exampleDecision, aboutTurns, datasetRow, legalFromPrompt, parseReply, promptShown, replySegs, replyShown } from './aboutTurn';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT } from './systemPrompt';

const EXAMPLE_DECISION = exampleDecision(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);

const T = '5-10-200bb';
const PROMPT = 'Blinds 5/10.\n\nYou are Player 3 (UTG), 2,000 (200 BB), holding Ah Kd.\n\nLegal actions: fold, call 10, raise to 20–2,000, raise all-in 2,000.';
const REPLY = 'ACTION: raise\nAMOUNT: 30\nREASON: Ace-king opens from early position.';
const player = (i: number, o: Partial<PlayerState> = {}): PlayerState => ({ id: `p${i}`, name: `M${i}`, stack: 2000, status: 'active', currentBet: 0, isButton: false, position: '', winnings: 0, ...o });
const state = (hand = 7): GameState => ({
  handNumber: hand, street: 'preflop', pot: 15, communityCards: [], currentPlayerIdx: 2, buttonIdx: 9 - 1,
  players: [player(0, { currentBet: 5 }), player(1, { currentBet: 10 }), player(2), player(3), player(4), player(5), player(6), player(7), player(8)],
  stakes: { smallBlind: 5, bigBlind: 10 }, gameStartTime: '',
});
const msg = (type: string, payload: unknown) => ({ seq: 1, table: T, type, payload }) as ServerMessage;

function run(messages: ServerMessage[]) {
  let tables: Tables = {}, turns = NO_TURNS;
  const seen = [];
  for (const m of messages) {
    tables = applyMessage(tables, m, 1000);
    const v = tables[T];
    turns = aboutTurns(turns, T, v.gameState, v.display);
    seen.push({ prompt: promptShown(turns, EXAMPLE_DECISION), reply: replyShown(turns, EXAMPLE_DECISION) });
  }
  return { turns, seen };
}

test('before any decision, steps 2 and 3 show the example prompt and reply', () => {
  const { seen } = run([msg('game_state', state())]);
  assert.strictEqual(seen[0].prompt, EXAMPLE_DECISION);
  assert.strictEqual(seen[0].prompt.prompt, EXAMPLE_USER_PROMPT);
  assert.strictEqual(seen[0].reply.reply, EXAMPLE_REPLY);
  assert.strictEqual(seen[0].prompt.real, false);
});

test('llm_thinking with its prompt: step 2 shows that real prompt; llm_action: step 3 shows its real reply, same action and reason as the caption', () => {
  const { seen, turns } = run([
    msg('game_state', state()),
    msg('llm_thinking', { turn: 4, playerIdx: 2, playerName: 'M2', budgetMs: 45000, elapsedMs: 0, prompt: PROMPT }),
    msg('llm_action', { turn: 4, playerIdx: 2, playerName: 'M2', action: 'RAISE', amount: 30, reason: 'Ace-king opens from early position.', reply: REPLY }),
    msg('game_state', state()),
  ]);
  assert.strictEqual(seen[1].prompt.prompt, PROMPT);
  assert.strictEqual(seen[1].prompt.real, true);
  assert.strictEqual(seen[1].prompt.player, 'M2');
  assert.strictEqual(seen[1].reply, EXAMPLE_DECISION, 'no reply yet: the example');
  assert.strictEqual(seen[2].reply.reply, REPLY);
  assert.strictEqual(seen[2].reply.action, 'RAISE');
  assert.strictEqual(seen[2].reply.reason, 'Ace-king opens from early position.');
  assert.strictEqual(seen[2].prompt.prompt, PROMPT, 'the prompt the reply answers');
  assert.strictEqual(seen[3].reply, seen[2].reply, 'the revealed turn keeps the same decision object');
  assert.deepEqual(turns.answered!.legal.map(l => l.type), ['FOLD', 'CALL', 'RAISE', 'ALL-IN']);
});

test('a prompt that comes only with the action (no prompt before the reply) still fills step 2', () => {
  const { seen } = run([
    msg('game_state', state()),
    msg('llm_thinking', { turn: 1, playerIdx: 2, playerName: 'M2', budgetMs: 45000, elapsedMs: 0 }),
    msg('llm_action', { turn: 1, playerIdx: 2, playerName: 'M2', action: 'FOLD', amount: 0, reason: 'x', prompt: PROMPT, reply: 'ACTION: fold\nAMOUNT: 0\nREASON: x' }),
  ]);
  assert.strictEqual(seen[1].prompt, EXAMPLE_DECISION);
  assert.strictEqual(seen[2].prompt.prompt, PROMPT);
  assert.strictEqual(seen[2].reply.action, 'FOLD');
});

test('the next turn: step 2 moves to the new prompt, step 3 keeps the last reply until the new one comes', () => {
  const next = PROMPT.replace('Player 3 (UTG)', 'Player 4 (UTG+1)');
  const { seen } = run([
    msg('game_state', state()),
    msg('llm_thinking', { turn: 4, playerIdx: 2, playerName: 'M2', prompt: PROMPT }),
    msg('llm_action', { turn: 4, playerIdx: 2, playerName: 'M2', action: 'RAISE', amount: 30, reason: 'r', reply: REPLY }),
    msg('llm_thinking', { turn: 5, playerIdx: 3, playerName: 'M3', prompt: next }),
  ]);
  assert.strictEqual(seen[3].prompt.prompt, next);
  assert.strictEqual(seen[3].prompt.player, 'M3');
  assert.strictEqual(seen[3].reply.reply, REPLY);
  assert.strictEqual(seen[3].reply.player, 'M2');
});

test('another table shown: nothing of the last table is kept', () => {
  let turns = NO_TURNS;
  const gs = state();
  turns = aboutTurns(turns, T, gs, { phase: 'reasoning', turn: 1, playerIdx: 2, playerName: 'M2', reason: 'r', action: 'FOLD', amount: 0, prompt: PROMPT, reply: REPLY });
  assert.strictEqual(turns.answered!.table, T);
  turns = aboutTurns(turns, '1-2-100bb', gs, null);
  assert.strictEqual(replyShown(turns, EXAMPLE_DECISION), EXAMPLE_DECISION);
});

test('the dataset row is the real decision: table, hand, turn, the parsed reply and the applied move', () => {
  const { turns } = run([
    msg('game_state', state(12)),
    msg('llm_thinking', { turn: 4, playerIdx: 2, playerName: 'M2', prompt: PROMPT }),
    msg('llm_action', { turn: 4, playerIdx: 2, playerName: 'M2', action: 'RAISE', amount: 30, reason: 'Ace-king opens from early position.', reply: REPLY }),
  ]);
  const row = Object.fromEntries(datasetRow(turns.answered!).map(([k, v, live]) => [k, { v, live }]));
  assert.deepEqual(row.table_key, { v: T, live: true });
  assert.deepEqual(row.hand_number, { v: 12, live: true });
  assert.deepEqual(row.n, { v: 4, live: true });
  assert.deepEqual(row.player, { v: 'M2', live: true });
  assert.deepEqual(row.parsed, { v: { action: 'RAISE', amount: 30, reason: 'Ace-king opens from early position.' }, live: true });
  assert.deepEqual(row.applied, { v: { type: 'RAISE', amount: 30 }, live: true });
  assert.strictEqual(row.latency_ms.live, false, 'never on the stream: the example, greyed');
});

test('parseReply reads the last try of a retried reply', () => {
  assert.deepEqual(parseReply('ACTION: bet\nAMOUNT: 1,500\nREASON: thin value'), { action: 'BET', amount: 1500, reason: 'thin value' });
  assert.deepEqual(parseReply('nonsense\n\n--- retry ---\nACTION: all-in\nAMOUNT: 0\nREASON: shove'), { action: 'ALL_IN', amount: 0, reason: 'shove' });
  assert.strictEqual(parseReply('no lines here'), null);
});

test('the reply splits into its action, amount and reason', () => {
  assert.deepEqual(replySegs(REPLY).map(l => l.filter(s => s.part).map(s => s.part)), [['action'], ['amount'], ['reason']]);
});

test('following the live hand shows the prompts while a model thinks and the reply after, and keeps the last one with no turn', () => {
  const d = (phase: DisplayState['phase']): DisplayState => ({ phase, turn: 1, playerIdx: 0, playerName: 'M0', reason: null, action: null, amount: 0 });
  assert.equal(followStep(2, d('thinking')), 1);
  assert.equal(followStep(1, d('reasoning')), 2);
  assert.equal(followStep(1, d('revealed')), 2);
  assert.equal(followStep(1, null), 1);
  assert.equal(followStep(2, null), 2);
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

test('the About decision takes the minimum raise the engine sent, never one of its own', () => {
  const bets = [5, 10, 90, 90, 0, 0, 0, 0, 0];
  const gs: GameState = { ...state(), currentPlayerIdx: 1, players: state().players.map((p, i) => ({ ...p, currentBet: bets[i] })) };
  const prompt = 'Blinds 5/10.\n\nLegal actions: fold, call 80, raise to 150–2,000, raise all-in 2,000.';
  const d: DisplayState = { phase: 'thinking', turn: 9, playerIdx: 1, playerName: 'M1', reason: null, action: null, amount: 0, prompt };
  assert.deepEqual(aboutTurns(NO_TURNS, T, gs, d).asked!.legal, [{ type: 'FOLD' }, { type: 'CALL', amount: 80 }, { type: 'RAISE', min: 150, max: 2000 }, { type: 'ALL-IN', amount: 2000 }]);
  const closed = { ...d, turn: 10, prompt: 'Blinds 5/10.\n\nLegal actions: fold, call 80.' };
  assert.deepEqual(aboutTurns(NO_TURNS, T, gs, closed).asked!.legal, [{ type: 'FOLD' }, { type: 'CALL', amount: 80 }]);
});
