import type { GameState } from '@/lib/api';
import type { LegalAction, ParsedAction } from '@/lib/contract';
import type { DisplayState } from '@/lib/stream';
import { specOfKey } from '@/components/overview/tableGrid';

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

function tableSaw(gs: GameState, seat: number): Saw {
  const me = gs.players[seat], stack = me?.stack ?? 0, top = Math.max(0, ...gs.players.map(p => p.currentBet));
  return {
    hole: me?.holeCards ?? [], position: me?.position ?? '', street: gs.street, board: gs.communityCards, pot: gs.pot,
    toCall: Math.min(stack, Math.max(0, top - (me?.currentBet ?? 0))), stack, sized: gs.street === 'preflop' || top > 0 ? 'raise' : 'bet',
  };
}

export function rowOf(t: LogTable, first: boolean): DataRow | null {
  const gs = t.gameState, d = t.display;
  if (!gs || !d || !d.action || d.phase === 'thinking') return null;
  if (d.phase === 'revealed' && !d.prompt && (!first || gs.street === 'complete')) return null;
  const saw = sawOf(d.prompt ?? '', tableSaw(gs, d.playerIdx));
  return {
    key: `${t.key}|${gs.gameStartTime}|${gs.handNumber}:${d.turn}`, table: t.key, session: gs.gameStartTime, hand: gs.handNumber, turn: d.turn, seat: d.playerIdx, street: saw.street,
    model: d.playerName, position: gs.players[d.playerIdx]?.position ?? '', input: d.prompt ?? '',
    action: d.action, amount: d.amount, ...tableShape(t.key, gs, t.startingStack),
    legalActions: d.legalActions ?? [], replies: d.replies ?? [], parsed: d.parsed ?? null, status: d.status ?? 'ok', retried: !!d.retried, saw: { ...saw, toCall: d.toCall ?? saw.toCall }, net: null,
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

export type ColKey = 'model' | 'saw' | 'did' | 'why' | 'result';
export const DATA_COLS: { k: ColKey; label: string }[] = [
  { k: 'model', label: 'Model' },
  { k: 'saw', label: 'What it saw' },
  { k: 'did', label: 'What it did' },
  { k: 'why', label: 'Why, in its words' },
  { k: 'result', label: 'Hand result' },
];
