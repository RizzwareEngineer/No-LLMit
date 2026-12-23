import { DATA_COLS, replyText, type ColKey, type DataRow } from './aboutData';
import { actionCode } from './actions';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT } from './systemPrompt';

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

const EXAMPLE_REASON = 'Top pair top kicker is well ahead of a turn probe from the small blind; raising folds out worse and only gets action from better.';
export const EXAMPLE: DataRow = {
  key: 'example', table: '', session: '', hand: 0, turn: 4, seat: 3, street: 'turn', model: 'Player 4', position: 'UTG+1', input: EXAMPLE_USER_PROMPT,
  action: 'CALL', amount: 100, reason: EXAMPLE_REASON, sb: 5, bb: 10, depth: 200,
  legalActions: [{ type: 'FOLD' }, { type: 'CALL', amount: 100 }, { type: 'RAISE', min: 200, max: 1130 }, { type: 'ALL-IN', amount: 1130 }],
  replies: [EXAMPLE_REPLY], parsed: { action: 'CALL', amount: 0, reason: EXAMPLE_REASON }, status: 'ok', retried: false,
  saw: { hole: ['As', 'Kd'], position: 'UTG+1', street: 'turn', board: ['Qh', '7s', '2c', '9d'], pot: 250, toCall: 100, stack: 1130, sized: 'raise' }, net: null,
};

const TITLE = Object.fromEntries(DATA_COLS.map(c => [c.k, c.label])) as Record<ColKey, string>;
const SIZED = ['BET', 'RAISE'];
export function datasetWord(action: string | null | undefined, legalKinds: string[] = []): string | null {
  if (!action) return null;
  const k = actionCode(action);
  if (k === 'RAISE' && legalKinds.includes('BET')) return 'bet';
  return (k === 'ALLIN' ? 'ALL_IN' : k).toLowerCase();
}
function playedWord(r: DataRow): string {
  if (r.action !== 'ALL_IN') return datasetWord(r.action) ?? '';
  if (r.saw.toCall >= r.saw.stack) return 'call';
  return r.saw.sized;
}

export function rowGroups(r: DataRow, real: boolean): RowGroup[] {
  const said = r.parsed;
  const reply = replyText(r);
  const read = real && !!reply;
  const seen = real && !!r.input;
  const bbs = (n: number) => (r.bb > 0 ? Math.round((n / r.bb) * 10) / 10 : n);
  const total = SIZED.includes(r.action) || r.action === 'ALL_IN';
  const kinds = r.legalActions.map(l => l.type);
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
      ['legal_actions', r.legalActions.map(l => ({ type: datasetWord(l.type), amount: l.amount ?? null, min: l.min ?? null, max: l.max ?? null })), real && r.legalActions.length > 0],
      ['user_prompt', shortPrompt(r.input), seen],
      ['prompt_version', EXAMPLE_ROW.prompt_version, false],
    ] },
    { k: 'did', title: TITLE.did, fields: [
      ['parsed_action', datasetWord(said?.action, kinds), read],
      ['parsed_raise_to', said && SIZED.includes(said.action) ? said.amount || null : null, read],
      ['played_action', playedWord(r), real],
      ['is_all_in', r.action === 'ALL_IN', real],
      ['chips_added', r.action === 'CALL' ? r.amount : r.action === 'FOLD' || r.action === 'CHECK' ? 0 : 60, real && !total],
      ['street_total', total ? r.amount : 60, real && total],
      ['status', r.status, real],
      ['retried', r.retried, real],
      ['rejected_reply', r.replies.length > 1 ? r.replies[0] : null, read],
    ] },
    { k: 'why', title: TITLE.why, fields: [
      ['parsed_reason', said?.reason ?? null, read],
      ['raw_reply', reply, read],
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
export const FULL_ROW_COLUMNS = columnCount(rowGroups(EXAMPLE, false));

export type ReplyPart = 'action' | 'amount' | 'reason';
export type ReplySeg = { text: string; part?: ReplyPart };
export const replySegs = (text: string): ReplySeg[][] => text.split('\n').map(l => {
  const m = l.match(/^(ACTION|AMOUNT|REASON)(:\s*)(.*)$/i);
  return m ? [{ text: m[1] + m[2] }, { text: m[3], part: m[1].toLowerCase() as ReplyPart }] : [{ text: l }];
});
