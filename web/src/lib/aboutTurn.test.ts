import { assert, test } from 'vitest';
import type { GameState, PlayerState, ServerMessage } from './api';
import { type Tables, applyMessage } from './stream';
import { type PromptPart, NO_TURNS, exampleDecision, aboutTurns, datasetRow, parseReply, promptParas, promptShown, replySegs, replyShown, segLine } from './aboutTurn';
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

test('the prompt splits into parts without changing its text', () => {
  for (const line of EXAMPLE_USER_PROMPT.split('\n')) assert.strictEqual(segLine(line).map(s => s.text).join(''), line);
  const parts = promptParas(EXAMPLE_USER_PROMPT).flat(2).filter(s => s.part).map(s => s.part);
  for (const p of ['you', 'position', 'stacks', 'hole', 'action', 'board', 'pot', 'legal'] as PromptPart[]) assert.ok(parts.includes(p), p);
  assert.deepEqual(segLine('Turn [Qh 7s 2c] [9d]: Player 1 (SB) bets 100. Pot 250.').filter(s => s.part).map(s => [s.part, s.text]),
    [['board', '[Qh 7s 2c]'], ['board', '[9d]'], ['action', 'Player 1 (SB) bets 100'], ['pot', 'Pot 250.']]);
  assert.deepEqual(replySegs(REPLY).map(l => l.filter(s => s.part).map(s => s.part)), [['action'], ['amount'], ['reason']]);
});
