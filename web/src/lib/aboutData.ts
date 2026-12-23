import type { GameState } from './api';
import type { LegalAction, ParsedAction } from './contract';
import { type DisplayState, runningTables } from './stream';
import type { ModelStats } from './stats';
import { END_SCREEN } from './statsScreens';
import { positionOf } from './positions';
import { specOfKey } from './tableGrid';
import { APPLIED, SAY, actionWord } from './actions';

export type Saw = { hole: string[]; position: string; street: string; board: string[]; pot: number; toCall: number; stack: number; sized: 'bet' | 'raise' };
export type DataRow = {
  key: string; table: string; session: string; hand: number; turn: number; seat: number; street: string; model: string; position: string; input: string;
  action: string; amount: number; sb: number; bb: number; depth: number | null;
  legalActions: LegalAction[]; replies: string[]; parsed: ParsedAction | null; status: string; retried: boolean;
  saw: Saw; net: number | null;
};
export type LogTable = { key: string; gameState: GameState | null; display: DisplayState | null; startingStack?: number };
export type DataLog = { rows: DataRow[]; seen: string[] };
export const EMPTY_LOG: DataLog = { rows: [], seen: [] };
export const LOG_MAX = 16;

export type TableShape = { sb: number; bb: number; depth: number | null };
export function tableShape(key: string | null, gs?: Pick<GameState, 'stakes'> | null, startingStack?: number): TableShape {
  const spec = key && specOfKey(key);
  if (spec) return { sb: spec.smallBlind, bb: spec.bigBlind, depth: spec.depth };
  const sb = gs?.stakes.smallBlind ?? 0, bb = gs?.stakes.bigBlind ?? 0;
  return { sb, bb, depth: startingStack && bb ? Math.round(startingStack / bb) : null };
}

export function rowOf(t: LogTable, first: boolean): DataRow | null {
  const gs = t.gameState, d = t.display;
  if (!gs || !d || !d.action || d.phase === 'thinking') return null;
  if (d.phase === 'revealed' && !d.prompt && (!first || gs.street === 'complete')) return null;
  const me = gs.players[d.playerIdx];
  const top = Math.max(0, ...gs.players.map(p => p.currentBet));
  const stack = me?.stack ?? 0;
  const held: Saw = {
    hole: me?.holeCards ?? [], position: me?.position ?? '', street: gs.street, board: gs.communityCards, pot: gs.pot,
    toCall: Math.min(stack, Math.max(0, top - (me?.currentBet ?? 0))), stack, sized: gs.street === 'preflop' || top > 0 ? 'raise' : 'bet',
  };
  const saw = sawOf(d.prompt ?? '', held);
  const replies = d.replies ?? [], retried = !!d.retried;
  return {
    key: `${t.key}|${gs.gameStartTime}|${gs.handNumber}:${d.turn}`, table: t.key, session: gs.gameStartTime, hand: gs.handNumber, turn: d.turn, seat: d.playerIdx, street: saw.street,
    model: d.playerName, position: me?.position ?? '', input: d.prompt ?? '',
    action: d.action, amount: d.amount, ...tableShape(t.key, gs, t.startingStack),
    legalActions: d.legalActions ?? [], replies, parsed: d.parsed ?? null, status: d.status ?? 'ok', retried, saw: { ...saw, toCall: d.toCall ?? saw.toCall }, net: null,
  };
}

const settled = (rows: DataRow[], tables: readonly LogTable[]): DataRow[] => {
  let changed = false;
  const out = rows.map(r => {
    if (r.net !== null) return r;
    const gs = tables.find(t => t.key === r.table)?.gameState;
    const net = gs && gs.gameStartTime === r.session && gs.handNumber === r.hand && gs.street === 'complete' ? gs.players[r.seat]?.handNet : null;
    if (net === null || net === undefined) return r;
    changed = true;
    return { ...r, net };
  });
  return changed ? out : rows;
};

export const replyText = (r: Pick<DataRow, 'replies'>) => r.replies.join('\n\n--- retry ---\n');

const SAID = { key: (r: DataRow) => r.key, input: (r: DataRow) => r.input, reply: replyText };
type Said = keyof typeof SAID;
const lastOn = (rows: readonly DataRow[], table: string | null, said: Said) => rows.find(r => r.table === table && SAID[said](r)) ?? null;
const newest = (rows: DataRow[], max: number) =>
  rows.filter((r, i) => i < max || (['key', 'input', 'reply'] as const).some(said => lastOn(rows, r.table, said) === r));

export function logDecisions(log: DataLog, tables: readonly LogTable[], max = LOG_MAX): DataLog {
  const fresh: DataRow[] = [];
  const seen = new Set(log.seen);
  let grew = false;
  for (const t of tables) {
    if (!t.gameState) continue;
    if (!seen.has(t.key)) { seen.add(t.key); grew = true; }
    const r = rowOf(t, !log.seen.includes(t.key));
    if (r && !log.rows.some(x => x.key === r.key) && !fresh.some(x => x.key === r.key)) fresh.push(r);
  }
  const rows = settled(log.rows, tables);
  if (!fresh.length && !grew && rows === log.rows) return log;
  return { rows: newest(settled([...fresh, ...rows], tables), max), seen: [...seen] };
}

export const newestOn = (log: DataLog, table: string | null): string | null => lastOn(log.rows, table, 'key')?.key ?? null;
export const replyOn = (log: DataLog, table: string | null): DataRow | null => lastOn(log.rows, table, 'reply');
export const promptOn = (log: DataLog, table: string | null, d: DisplayState | null): Pick<DataRow, 'seat' | 'model' | 'input'> | null =>
  (d?.prompt ? { seat: d.playerIdx, model: d.playerName, input: d.prompt } : lastOn(log.rows, table, 'input'));

export type ColKey = 'model' | 'saw' | 'did' | 'why' | 'result';
export const DATA_COLS: { k: ColKey; label: string }[] = [
  { k: 'model', label: 'Model' },
  { k: 'saw', label: 'What it saw' },
  { k: 'did', label: 'What it did' },
  { k: 'why', label: 'Why, in its words' },
  { k: 'result', label: 'Hand result' },
];
export const moreColumns = (fullRow: number) => Math.max(0, fullRow - DATA_COLS.length);
export const moreLabel = (fullRow: number) => `${moreColumns(fullRow)} more columns`;
export const MORE_HINT = 'Each row also keeps the exact prompt, the raw reply and reasoning, the legal moves, tokens, cost and time.';

const SUIT: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };
export const RED_SUITS = '♥♦';
export const cardText = (c: string) => `${c[0] === 'T' ? '10' : c[0]}${SUIT[c[1]] ?? c[1] ?? ''}`;
export const cardsText = (cs: readonly string[]) => cs.map(cardText).join(' ');
export const CARD_RE = /(?:10|[2-9JQKA])[♠♥♦♣]/g;

export const positionWords = (p: string) => positionOf(p.toUpperCase())?.word ?? p.toLowerCase();

const MINUS = '\u2212';
const oneDecimal = (n: number) => (Math.round(Math.abs(n) * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 });
export const bbText = (chips: number, bb: number) => `${bb > 0 ? oneDecimal(chips / bb) : Math.abs(chips).toLocaleString('en-US')} BB`;

const chipsOf = (s: string) => Number(s.replace(/,/g, ''));

export function sawOf(prompt: string, held: Saw): Saw {
  const you = prompt.match(/^You are Player \d+ \(([^)]+)\), ([\d,]+) \([^)]*\), holding ((?:[2-9TJQKA][shdc] ?)+)\./m);
  const streets = [...prompt.matchAll(/^(Preflop|Flop|Turn|River)((?: \[[^\]]*\])*):.*?Pot ([\d,]+)\.$/gm)];
  const last = streets.at(-1);
  const legal = prompt.match(/^Legal actions: (.*)\.$/m)?.[1];
  if (!you) return held;
  const call = legal?.match(/\bcall (?:all-in )?([\d,]+)/)?.[1];
  return {
    hole: you[3].trim().split(' '),
    position: you[1],
    street: last ? last[1].toLowerCase() : held.street,
    board: last ? [...last[2].matchAll(/\[([^\]]*)\]/g)].flatMap(m => m[1].split(' ').filter(Boolean)) : held.board,
    pot: last ? chipsOf(last[3]) : held.pot,
    toCall: legal === undefined ? held.toCall : call ? chipsOf(call) : 0,
    stack: chipsOf(you[2]),
    sized: legal && /\bbet\b/.test(legal) ? 'bet' : legal && /\braise\b/.test(legal) ? 'raise' : held.sized,
  };
}

export function sawText(s: Saw, bb: number): string {
  const street = s.street === 'preflop' || !s.board.length ? s.street : `${s.street} ${cardsText(s.board)}`;
  return [
    cardsText(s.hole), s.position && positionWords(s.position), street,
    `pot ${bbText(s.pot, bb)}`, s.toCall > 0 && `to call ${bbText(Math.min(s.toCall, s.stack), bb)}`, `stack ${bbText(s.stack, bb)}`,
  ].filter(Boolean).join(' · ');
}

export function moveText(action: string, amount: number, bb: number, sized: Saw['sized']): string {
  if (action === 'BET' || action === 'RAISE') {
    const word = action === 'BET' || sized === 'bet' ? SAY.BET : `${SAY.RAISE} to`;
    return amount > 0 ? `${word} ${bbText(amount, bb)}` : word.replace(' to', '');
  }
  return SAY[action] ?? actionWord(action);
}

export const MISSED: Record<string, string> = { illegal: 'illegal reply', unparseable: 'unreadable reply', timeout: 'no reply', api_error: 'no reply', service_error: 'no reply' };

export type Did = { move: string; note: string };
export function didOf(r: Pick<DataRow, 'status' | 'action' | 'amount' | 'retried' | 'bb' | 'saw'>): Did {
  const note = r.status !== 'ok' ? `${MISSED[r.status] ?? 'unplayable reply'}, ${APPLIED[r.action] ?? actionWord(r.action)}` : r.retried ? 'second try' : '';
  return { move: moveText(r.action, r.amount, r.bb, r.saw.sized), note };
}

export const reasonOf = (r: Pick<DataRow, 'parsed'>) => r.parsed?.reason ?? '';
export const NO_REASON = 'no readable reason';
export const quoted = (s: string) => `“${s}”`;

export const DASH = '—';
export function netText(net: number | null, bb: number): string {
  if (net === null) return DASH;
  const sign = net > 0 ? '+' : net < 0 ? MINUS : '';
  return `${sign}${bbText(net, bb)}`;
}

export function cellText(r: DataRow, k: ColKey): string {
  switch (k) {
    case 'model': return r.model;
    case 'saw': return sawText(r.saw, r.bb);
    case 'did': { const d = didOf(r); return [d.move, d.note].filter(Boolean).join(' · '); }
    case 'why': { const w = reasonOf(r); return w ? quoted(w) : NO_REASON; }
    case 'result': return netText(r.net, r.bb);
  }
}

export const rowLabel = (hand: number | null, turn: number | null): string => (hand === null || turn === null ? '' : `Hand ${hand} · decision ${turn}`);

export function rankScale(rows: readonly Pick<ModelStats, 'bb100' | 'bb100_ci'>[]): [number, number] {
  const cap = Math.max(100, 4 * Math.max(0, ...rows.map(m => Math.abs(m.bb100))));
  let lo = Math.max(-cap, Math.min(0, ...rows.flatMap(m => [m.bb100, m.bb100_ci?.[0] ?? 0])));
  let hi = Math.min(cap, Math.max(0, ...rows.flatMap(m => [m.bb100, m.bb100_ci?.[1] ?? 0])));
  if (hi - lo < 1e-9) { lo = -1; hi = 1; }
  const air = (hi - lo) / 20;
  return [lo - air, hi + air];
}

export type PromptSection = 'blinds' | 'stacks' | 'you' | 'action' | 'legal' | 'other';
export const SECTION_LABEL: Record<PromptSection, string> = {
  blinds: 'Blinds',
  stacks: 'Stacks',
  you: 'Player, position and hole cards',
  action: 'Action so far and the board',
  legal: 'Legal actions',
  other: 'More',
};
export function sectionOf(para: string): PromptSection {
  if (/^Blinds /.test(para)) return 'blinds';
  if (/^Opponents:/.test(para)) return 'stacks';
  if (/^You are /.test(para)) return 'you';
  if (/^(Preflop|Flop|Turn|River)\b/.test(para)) return 'action';
  if (/^Legal actions:/.test(para)) return 'legal';
  return 'other';
}
export const promptSections = (prompt: string): { id: PromptSection; text: string }[] =>
  prompt.split('\n\n').filter(p => p.trim()).map(text => ({ id: sectionOf(text), text }));

export type BarStatus = { live: boolean; text: string };
export function barStatus(label: string, tables: readonly { off?: boolean }[], watching: number | undefined): BarStatus {
  const live = label === 'Live';
  const parts = [label];
  const running = runningTables(tables).length;
  if (live && running > 0) parts.push(`${running} ${running === 1 ? 'table' : 'tables'}`);
  if (watching !== undefined) parts.push(`${watching.toLocaleString('en-US')} watching`);
  return { live, text: parts.join(' · ') };
}

export type BarPlace = 'table' | 'stats' | 'about';
export function barPlace(screen: string): BarPlace {
  if (screen === END_SCREEN) return 'about';
  if (screen === 'stats' || screen === 'race' || screen === 'stats-table' || screen === 'pairwise') return 'stats';
  return 'table';
}
export const BAR_ITEMS: BarPlace[] = ['table', 'stats', 'about'];
