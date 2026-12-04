import type { GameState } from './api';
import type { DisplayState } from './stream';
import { DATA_COLS, RETRY, askedOther, parseReply, sawOf, type ColKey, type DataRow } from './aboutData';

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
  status: string;
};

export type AboutTurns = { asked: AboutDecision | null; answered: AboutDecision | null };
export const NO_TURNS: AboutTurns = { asked: null, answered: null };

export const exampleDecision = (prompt: string, reply: string): AboutDecision => ({
  key: 'example', real: false, table: null, hand: null, turn: null, street: 'turn', seat: 3, player: 'Player 4',
  prompt, reply, action: 'CALL', amount: 100, reason: reply.match(/^REASON: (.*)$/m)?.[1] ?? '', status: 'ok',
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
    prompt: d.prompt, reply: null, action: null, amount: 0, reason: '', status: 'ok',
  };
  if (d.phase === 'thinking' || !d.reply) {
    if (same) return held;
    return { asked, answered: held.answered?.table === table ? held.answered : null };
  }
  if (held.answered?.key === key && held.asked === same) return held;
  const answered: AboutDecision = { ...asked, reply: d.reply, action: d.action, amount: d.amount, reason: d.reason ?? '', status: d.status ?? 'ok' };
  return { asked: answered, answered };
}

export const promptShown = (t: AboutTurns, example: AboutDecision): AboutDecision => t.asked ?? example;
export const replyShown = (t: AboutTurns, example: AboutDecision): AboutDecision => t.answered ?? example;

export type RowField = [string, unknown, boolean];
export type RowGroup = { k: ColKey | 'cost' | 'table'; title: string; fields: RowField[] };
export const EXAMPLE_ROW = {
  model: 'openai/gpt-oss-20b', provider: 'DeepInfra', prompt_version: 'a1b2c3d', reasoning: 'The small blind checked the flop and now leads the turn…',
  effective_stack: 1075,
  stacks_behind: [{ seat: 2, position: 'UTG+1', stack: 1130, in_hand: true }, { seat: 1, position: 'BB', stack: 1075, in_hand: true }],
  actions_before: [
    { street: 'preflop', seat: 0, position: 'SB', action: 'small_blind', street_total: 5, is_all_in: false },
    { street: 'preflop', seat: 1, position: 'BB', action: 'big_blind', street_total: 10, is_all_in: false },
  ], tokens_in: 431, tokens_out: 41, reasoning_tokens: 0, cost_usd: 0.000021, latency_ms: 1840,
  all_in_ev: null, decision_id: 'tbl_3f9a1c2e7b4d5a60-000042-07', hand_id: 'tbl_3f9a1c2e7b4d5a60-000042', decided_at: '2026-12-07T14:03:22Z',
};
export const PROMPT_SHOWN = 72;
export const shortPrompt = (p: string) => {
  const flat = p.replace(/\s+/g, ' ').trim();
  return flat.length > PROMPT_SHOWN ? `${flat.slice(0, PROMPT_SHOWN).trimEnd()}…` : flat;
};
const ROW_KINDS: Record<string, string> = { 'ALL-IN': 'ALL_IN' };
const kind = (t: string) => ROW_KINDS[t] ?? t;

export function exampleRow(prompt: string, reply: string): DataRow {
  const blinds = prompt.match(/\bBlinds (\d[\d,]*)\/(\d[\d,]*)/);
  const sb = blinds ? +blinds[1].replace(/,/g, '') : 0, bb = blinds ? +blinds[2].replace(/,/g, '') : 0;
  const saw = sawOf(prompt, { hole: [], position: '', street: '', board: [], pot: 0, toCall: 0, stack: 0, sized: 'raise' });
  const said = parseReply(reply);
  return {
    key: 'example', table: '', hand: 0, turn: 4, seat: 3, street: saw.street, model: 'Player 4', position: saw.position, input: prompt,
    action: said?.action ?? 'FOLD', amount: said?.action === 'CALL' ? saw.toCall : said?.amount ?? 0, reason: said?.reason ?? '', sb, bb, depth: 200,
    reply, status: 'ok', retried: false, saw, net: null,
  };
}

const TITLE = Object.fromEntries(DATA_COLS.map(c => [c.k, c.label])) as Record<ColKey, string>;
const SIZED = ['BET', 'RAISE'];
export function datasetWord(action: string | null | undefined, legalKinds: string[] = []): string | null {
  if (!action) return null;
  const k = action.toUpperCase().replace(/[- ]/g, '_');
  if (k === 'RAISE' && legalKinds.includes('BET')) return 'bet';
  return (k === 'ALLIN' ? 'ALL_IN' : k).toLowerCase();
}
function playedWord(r: DataRow): string {
  if (r.action !== 'ALL_IN') return datasetWord(r.action) ?? '';
  if (r.saw.toCall >= r.saw.stack) return 'call';
  return r.saw.sized;
}

export function rowGroups(r: DataRow, real: boolean): RowGroup[] {
  const said = r.reply ? parseReply(r.reply) : null;
  const read = real && !!r.reply;
  const seen = real && !!r.input;
  const tries = r.reply.split(RETRY);
  const bbs = (n: number) => (r.bb > 0 ? Math.round((n / r.bb) * 10) / 10 : n);
  const total = SIZED.includes(r.action) || r.action === 'ALL_IN';
  const legal = legalFromPrompt(r.input);
  const kinds = legal.map(l => kind(l.type));
  return [
    { k: 'model', title: TITLE.model, fields: [
      ['player', r.model, real],
      ['model_requested', EXAMPLE_ROW.model, false],
      ['model_served', EXAMPLE_ROW.model, false],
      ['upstream_provider', EXAMPLE_ROW.provider, false],
    ] },
    { k: 'saw', title: TITLE.saw, fields: [
      ['street', r.saw.street, real],
      ['position', r.saw.position, real && r.saw.position !== ''],
      ['hole_cards', r.saw.hole, real && r.saw.hole.length > 0],
      ['board', r.saw.board, real],
      ['pot_before', r.saw.pot, real],
      ['to_call', r.saw.toCall, real],
      ['stack_before', r.saw.stack, real],
      ['effective_stack', EXAMPLE_ROW.effective_stack, false],
      ['stacks_behind', EXAMPLE_ROW.stacks_behind, false],
      ['actions_before', EXAMPLE_ROW.actions_before, false],
      ['legal_actions', legal.map(l => ({ type: datasetWord(l.type), amount: l.amount ?? null, min: l.min ?? null, max: l.max ?? null })), seen],
      ['user_prompt', shortPrompt(r.input), seen],
      ['prompt_version', EXAMPLE_ROW.prompt_version, false],
    ] },
    { k: 'did', title: TITLE.did, fields: [
      ['parsed_action', datasetWord(said?.action, kinds), read],
      ['parsed_raise_to', said && SIZED.includes(said.action) ? said.amount : null, read],
      ['played_action', playedWord(r), real],
      ['is_all_in', r.action === 'ALL_IN', real],
      ['chips_added', r.action === 'CALL' ? r.amount : r.action === 'FOLD' || r.action === 'CHECK' ? 0 : 60, real && !total],
      ['street_total', total ? r.amount : 60, real && total],
      ['status', r.status, real],
      ['retried', r.retried, real],
      ['rejected_reply', r.retried && tries.length > 1 ? tries[0] : null, read],
      ['amount_adjusted', askedOther(r) !== null, read],
    ] },
    { k: 'why', title: TITLE.why, fields: [
      ['parsed_reason', said?.reason ?? null, read],
      ['raw_reply', r.reply, read],
      ['reasoning_text', EXAMPLE_ROW.reasoning, false],
    ] },
    { k: 'result', title: TITLE.result, fields: [
      ['hand_net_bb', r.net === null ? null : bbs(r.net), real && r.net !== null],
      ['hand_all_in_ev_net_bb', EXAMPLE_ROW.all_in_ev, false],
    ] },
    { k: 'cost', title: 'Cost', fields: [
      ['tokens_in', EXAMPLE_ROW.tokens_in, false],
      ['tokens_out', EXAMPLE_ROW.tokens_out, false],
      ['reasoning_tokens', EXAMPLE_ROW.reasoning_tokens, false],
      ['cost_usd', EXAMPLE_ROW.cost_usd, false],
      ['turn_latency_ms', EXAMPLE_ROW.latency_ms, false],
    ] },
    { k: 'table', title: 'Table', fields: [
      ['decision_id', EXAMPLE_ROW.decision_id, false],
      ['hand_id', EXAMPLE_ROW.hand_id, false],
      ['decision_number', r.turn, real],
      ['table_key', r.table, real && r.table !== ''],
      ['small_blind', r.sb, real && r.bb > 0],
      ['big_blind', r.bb, real && r.bb > 0],
      ['table_buy_in', r.depth !== null ? r.depth * r.bb : 2000, real && r.depth !== null],
      ['decided_at', EXAMPLE_ROW.decided_at, false],
    ] },
  ];
}

export const columnCount = (groups: readonly RowGroup[]) => groups.reduce((n, g) => n + g.fields.length, 0);
export const FULL_ROW_COLUMNS = columnCount(rowGroups(exampleRow('', ''), false));

export type ReplyPart = 'action' | 'amount' | 'reason';
export type ReplySeg = { text: string; part?: ReplyPart };
export const replySegs = (text: string): ReplySeg[][] => text.split('\n').map(l => {
  const m = l.match(/^(ACTION|AMOUNT|REASON)(:\s*)(.*)$/i);
  return m ? [{ text: m[1] + m[2] }, { text: m[3], part: m[1].toLowerCase() as ReplyPart }] : [{ text: l }];
});
