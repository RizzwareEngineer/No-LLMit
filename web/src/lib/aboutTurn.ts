import type { GameState } from './api';
import type { DisplayState } from './stream';

export type Legal = { type: string; amount?: number; min?: number; max?: number };

export type AboutDecision = {
  key: string;
  real: boolean;
  table: string | null;
  hand: number | null;
  turn: number | null;
  street: string;
  seat: number;
  player: string;
  prompt: string;
  reply: string | null;
  action: string | null;
  amount: number;
  reason: string;
  legal: Legal[];
};

export type AboutTurns = { asked: AboutDecision | null; answered: AboutDecision | null };
export const NO_TURNS: AboutTurns = { asked: null, answered: null };

export const exampleDecision = (prompt: string, reply: string): AboutDecision => ({
  key: 'example', real: false, table: null, hand: null, turn: null, street: 'turn', seat: 3, player: 'Player 4',
  prompt, reply, action: 'CALL', amount: 100, reason: reply.match(/^REASON: (.*)$/m)?.[1] ?? '',
  legal: [{ type: 'FOLD' }, { type: 'CALL', amount: 100 }, { type: 'RAISE', min: 200, max: 1130 }, { type: 'ALL-IN', amount: 1130 }],
});

const chips = (s: string) => Number(s.replace(/,/g, ''));

export function legalFromPrompt(prompt: string, streetBet = 0): Legal[] {
  const line = prompt.match(/^Legal actions: (.*)\.$/m)?.[1];
  if (!line) return [];
  return line.split(', ').flatMap((part): Legal[] => {
    let m: RegExpMatchArray | null;
    if (part === 'fold') return [{ type: 'FOLD' }];
    if (part === 'check') return [{ type: 'CHECK' }];
    if ((m = part.match(/^call all-in ([\d,]+)$/))) return [{ type: 'CALL', amount: chips(m[1]) }, { type: 'ALL-IN', amount: chips(m[1]) + streetBet }];
    if ((m = part.match(/^call ([\d,]+)$/))) return [{ type: 'CALL', amount: chips(m[1]) }];
    if ((m = part.match(/^(bet|raise to) ([\d,]+)–([\d,]+)$/))) return [{ type: m[1] === 'bet' ? 'BET' : 'RAISE', min: chips(m[2]), max: chips(m[3]) }];
    if ((m = part.match(/^(?:(?:bet|raise) )?all-in ([\d,]+)$/))) return [{ type: 'ALL-IN', amount: chips(m[1]) }];
    return [];
  });
}

export function aboutTurns(held: AboutTurns, table: string | null, gs: GameState | null, d: DisplayState | null): AboutTurns {
  if (!gs || !d || !d.prompt) return held.asked && held.asked.table !== table ? NO_TURNS : held;
  const key = `${table}|${gs.handNumber}:${d.turn}`;
  const same = held.asked?.key === key ? held.asked : null;
  const asked: AboutDecision = same ?? {
    key, real: true, table, hand: gs.handNumber, turn: d.turn, street: gs.street, seat: d.playerIdx, player: d.playerName,
    prompt: d.prompt, reply: null, action: null, amount: 0, reason: '', legal: d.phase === 'thinking' ? legalFromPrompt(d.prompt, gs.players[d.playerIdx]?.currentBet) : [],
  };
  if (d.phase === 'thinking' || !d.reply) {
    if (same) return held;
    return { asked, answered: held.answered?.table === table ? held.answered : null };
  }
  if (held.answered?.key === key && held.asked === same) return held;
  const answered: AboutDecision = { ...asked, reply: d.reply, action: d.action, amount: d.amount, reason: d.reason ?? '' };
  return { asked: answered, answered };
}

export const promptShown = (t: AboutTurns, example: AboutDecision): AboutDecision => t.asked ?? example;
export const replyShown = (t: AboutTurns, example: AboutDecision): AboutDecision => t.answered ?? example;

export type ReplyParsed = { action: string; amount: number; reason: string };
export function parseReply(reply: string): ReplyParsed | null {
  const last = reply.split('\n\n--- retry ---\n').at(-1) ?? reply;
  const line = (k: string) => last.match(new RegExp(`^${k}:\\s*(.*)$`, 'mi'))?.[1].trim();
  const action = line('ACTION');
  if (!action) return null;
  const amount = parseInt((line('AMOUNT') ?? '0').replace(/[^\d]/g, ''), 10) || 0;
  return { action: action.toUpperCase().replace('-', '_'), amount, reason: line('REASON') ?? '' };
}

export type RowField = [string, unknown, boolean];
export const EXAMPLE_COST = { latency_ms: 1840, tokens_in: 431, tokens_out: 41 };
export function datasetRow(dec: AboutDecision): RowField[] {
  const parsed = (dec.reply && parseReply(dec.reply)) || { action: dec.action ?? '', amount: dec.amount, reason: dec.reason };
  const applied = { type: dec.action, ...(dec.action === 'FOLD' || dec.action === 'CHECK' ? {} : { amount: dec.amount }) };
  return [
    ['table_key', dec.table, dec.table !== null], ['hand_number', dec.hand, dec.hand !== null],
    ...(dec.turn !== null ? [['n', dec.turn, true] as RowField] : []),
    ['street', dec.street, dec.real], ['seat', dec.seat, dec.real], ['player', dec.player, dec.real],
    ['legal_actions', dec.legal, dec.real && dec.legal.length > 0],
    ['parsed', parsed, dec.real],
    ['applied', applied, dec.real],
    ['latency_ms', EXAMPLE_COST.latency_ms, false], ['tokens_in', EXAMPLE_COST.tokens_in, false], ['tokens_out', EXAMPLE_COST.tokens_out, false],
  ];
}

export type ReplyPart = 'action' | 'amount' | 'reason';
export type ReplySeg = { text: string; part?: ReplyPart };
export const replySegs = (text: string): ReplySeg[][] => text.split('\n').map(l => {
  const m = l.match(/^(ACTION|AMOUNT|REASON)(:\s*)(.*)$/i);
  return m ? [{ text: m[1] + m[2] }, { text: m[3], part: m[1].toLowerCase() as ReplyPart }] : [{ text: l }];
});

export type LiveStep = 1 | 2;

export function followStep(last: LiveStep, d: DisplayState | null): LiveStep {
  if (!d) return last;
  return d.phase === 'thinking' ? 1 : 2;
}
