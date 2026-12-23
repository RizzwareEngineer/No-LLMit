import { readFileSync } from 'node:fs';
import { assert, test } from 'vitest';
import { sawOf, type DataRow, type Saw } from '@/lib/aboutData';
import { actionWord } from '@/lib/actions';
import { DASH } from '@/lib/stats';
import { EXAMPLE_USER_PROMPT } from '@/lib/systemPrompt';
import { MISSED, NO_REASON, bbText, cardText, cardsText, cellText, didOf, moveText, netText, sawText } from './rowWords';

const NO_SAW: Saw = { hole: [], position: '', street: '', board: [], pot: 0, toCall: 0, stack: 0, sized: 'raise' };
const SAW = sawOf(EXAMPLE_USER_PROMPT, NO_SAW);
const said = (action: string, amount: number, reason = '') => ({ action, amount, reason });
const row = (o: Partial<DataRow> = {}): DataRow => ({
  key: 'k', table: '5-10-200bb', session: '', hand: 2, turn: 13, seat: 3, street: 'turn', model: 'M1', position: 'UTG+1', input: EXAMPLE_USER_PROMPT,
  action: 'CALL', amount: 100, sb: 5, bb: 10, depth: 200,
  legalActions: [], replies: ['ACTION: call\nAMOUNT: 0\nREASON: Ahead.'], parsed: said('CALL', 0, 'Ahead.'), status: 'ok', retried: false,
  saw: SAW, net: null, ...o,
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
  assert.deepEqual(SAW, { hole: ['As', 'Qd'], position: 'UTG+1', street: 'turn', board: ['Qh', '7s', '2c', '9d'], pot: 250, toCall: 100, stack: 1130, sized: 'raise' });
  assert.strictEqual(sawText(SAW, 10), 'A♠ Q♦ · under the gun +1 · turn Q♥ 7♠ 2♣ 9♦ · pot 25 BB · to call 10 BB · stack 113 BB');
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

test('a note follows only when the reply was not played or took a second try', () => {
  const missed = (status: string, action: string) => didOf(row({ replies: [], parsed: null, action, amount: 0, status }));
  assert.deepEqual(didOf(row({ replies: ['ACTION: raise\nAMOUNT: 5', 'ACTION: raise\nAMOUNT: 5'], parsed: said('RAISE', 5, 'Min.'), action: 'FOLD', amount: 0, status: 'illegal', retried: true })), { move: 'Fold', note: 'illegal reply, folded' });
  assert.deepEqual(missed('timeout', 'CHECK'), { move: 'Check', note: 'no reply, checked' });
  assert.strictEqual(missed('service_error', 'FOLD').note, 'no reply, folded');
  assert.strictEqual(missed('unparseable', 'FOLD').note, 'unreadable reply, folded');
  assert.deepEqual(['FOLD', 'CHECK', 'CALL', 'BET', 'RAISE', 'ALL_IN'].map(action => missed('timeout', action).note), ['no reply, folded', 'no reply, checked', 'no reply, called', 'no reply, bet', 'no reply, raised', 'no reply, went all-in']);
  assert.deepEqual(didOf(row({ replies: ['nonsense', 'ACTION: check'], parsed: said('CHECK', 0), action: 'CHECK', amount: 0, retried: true })), { move: 'Check', note: 'second try' });
});

test('why is the reason line word for word in quotation marks, or a muted note when there is none', () => {
  assert.strictEqual(cellText(row(), 'why'), '“Ahead.”');
  const long = 'Top pair top kicker is well ahead of a turn probe; raising folds out worse.';
  assert.strictEqual(cellText(row({ parsed: said('CALL', 0, long) }), 'why'), `“${long}”`);
  assert.strictEqual(cellText(row({ replies: [], parsed: null }), 'why'), NO_REASON);
  assert.strictEqual(cellText(row({ replies: ['ACTION: fold'], parsed: said('FOLD', 0) }), 'why'), NO_REASON);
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

test('every status but a played move and an engine refusal has its words', () => {
  const history = readFileSync(new URL('../../../../engine/history/history.go', import.meta.url), 'utf8');
  const statuses = [...history.matchAll(/^\s+Status\w+\s*=\s*"(\w+)"/gm)].map(m => m[1]);
  assert.isAtLeast(statuses.length, 7);
  assert.deepEqual(Object.keys(MISSED).sort(), statuses.filter(s => s !== 'ok' && s !== 'engine_rejected').sort());
});
