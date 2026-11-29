import type { GameState } from './api';
import type { DisplayState } from './stream';
import type { ModelStats } from './stats';

export type DataRow = { key: string; table: string; hand: number; turn: number; street: string; model: string; position: string; input: string; action: string; amount: number; reason: string };
export type LogTable = { key: string; gameState: GameState | null; display: DisplayState | null };
export type DataLog = { rows: DataRow[]; seen: string[] };
export const EMPTY_LOG: DataLog = { rows: [], seen: [] };
export const LOG_MAX = 9;

export function rowOf(t: LogTable, first: boolean): DataRow | null {
  const gs = t.gameState, d = t.display;
  if (!gs || !d || !d.action || d.phase === 'thinking') return null;
  if (d.phase === 'revealed' && (!first || gs.street === 'complete')) return null;
  return {
    key: `${t.key}|${gs.handNumber}:${d.turn}`, table: t.key, hand: gs.handNumber, turn: d.turn, street: gs.street,
    model: d.playerName, position: gs.players[d.playerIdx]?.position ?? '', input: d.prompt ?? '',
    action: d.action, amount: d.amount, reason: d.reason ?? '',
  };
}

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
  if (!fresh.length && !grew) return log;
  return { rows: [...fresh, ...log.rows].slice(0, max), seen: [...seen] };
}

export const newestOn = (log: DataLog, table: string | null): string | null => log.rows.find(r => r.table === table)?.key ?? null;

export const ACTION_WORD: Record<string, string> = { FOLD: 'fold', CHECK: 'check', CALL: 'call', BET: 'bet', RAISE: 'raise', ALL_IN: 'all-in' };
export const actionWord = (a: string) => ACTION_WORD[a] ?? a.toLowerCase().replace('_', '-');
export const amountText = (r: Pick<DataRow, 'action' | 'amount'>) => (r.action === 'FOLD' || r.action === 'CHECK' || r.amount <= 0 ? '' : r.amount.toLocaleString('en-US'));

export type ColKey = 'model' | 'table' | 'hand' | 'input' | 'action' | 'amount' | 'reason';
export const DATA_COLS: { k: ColKey; label: string; field: string }[] = [
  { k: 'model', label: 'Model', field: 'player' },
  { k: 'table', label: 'Table', field: 'table_key' },
  { k: 'hand', label: 'Hand', field: 'hand_number' },
  { k: 'input', label: 'Input', field: 'prompt' },
  { k: 'action', label: 'Action', field: 'applied.type' },
  { k: 'amount', label: 'Amount', field: 'applied.amount' },
  { k: 'reason', label: 'Reason', field: 'parsed.reason' },
];

export function inputPreview(prompt: string): string {
  const hole = prompt.match(/holding ((?:[2-9TJQKA][shdc] ?)+)/)?.[1].trim();
  const pots = [...prompt.matchAll(/\bPot (\d[\d,]*)\./g)];
  const pot = pots.at(-1)?.[1];
  const legal = prompt.match(/^Legal actions:(.*)$/m)?.[1] ?? '';
  const call = legal.match(/\bcall (?:all-in )?(\d(?:[\d,]*\d)?)/)?.[1] ?? (/\bcheck\b/.test(legal) ? '0' : undefined);
  const out = [hole, pot && `pot ${pot}`, call && `call ${call}`].filter(Boolean);
  if (out.length) return out.join(' · ');
  return prompt.split('\n').find(l => l.trim())?.trim() ?? '';
}

export function cellText(r: DataRow, k: ColKey): string {
  switch (k) {
    case 'hand': return String(r.hand);
    case 'table': return r.table;
    case 'model': return r.model;
    case 'input': return inputPreview(r.input);
    case 'action': return actionWord(r.action);
    case 'amount': return amountText(r);
    case 'reason': return r.reason;
  }
}

export function datasetColumns(rows: readonly DataRow[]): ColKey[] {
  const all = DATA_COLS.map(c => c.k);
  if (!rows.length) return all;
  return all.filter(k => rows.some(r => cellText(r, k).trim() !== ''));
}

export const rowLabel = (hand: number | null, turn: number | null): string => (hand === null || turn === null ? '' : `Hand ${hand} · decision ${turn}`);

export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function rowPreview(hand: number | null, turn: number | null, action: string | null, amount: number): string {
  const act = action ? [actionWord(action), amountText({ action, amount })].filter(Boolean).join(' ') : '';
  return [rowLabel(hand, turn) || 'An example', act].filter(Boolean).join(' · ');
}

export function tabStep(at: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight': return (at + 1) % count;
    case 'ArrowLeft': return (at - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

export type BandPoint = { n: number; mid: number; lo: number; hi: number };
type Curve = Pick<ModelStats, 'hands' | 'bb100_ci' | 'cumulative_bb'>;

export const halfWidth = (m: Pick<ModelStats, 'bb100_ci'>) => (m.bb100_ci ? (m.bb100_ci[1] - m.bb100_ci[0]) / 2 : null);

export function rateBand(m: Curve, share = 0.1, least = 20): BandPoint[] {
  const half = halfWidth(m);
  if (half === null || m.hands < 2) return [];
  const from = Math.max(least, Math.ceil(m.hands * share));
  const pts = m.cumulative_bb.filter(([n]) => n >= from || n === m.hands);
  return pts.filter(([n]) => n > 0).map(([n, v]) => {
    const mid = (v / n) * 100, h = half * Math.sqrt(m.hands / n);
    return { n, mid, lo: mid - h, hi: mid + h };
  });
}

export function bandRange(bands: BandPoint[][]): [number, number] {
  const all = bands.flat();
  if (!all.length) return [-1, 1];
  let lo = Math.min(0, ...all.map(p => p.lo)), hi = Math.max(0, ...all.map(p => p.hi));
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const air = (hi - lo) * 0.06;
  return [lo - air, hi + air];
}

export function ticks(lo: number, hi: number, count = 5): number[] {
  const raw = (hi - lo) / count || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw) ?? raw;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(+t.toFixed(6));
  return out;
}

export function chartModels<T extends Pick<ModelStats, 'name' | 'hands' | 'bb100' | 'bb100_ci'>>(models: readonly T[], acting: string | null, least = 500): T[] {
  const ranked = models.filter(m => m.bb100_ci && m.hands >= 2).sort((a, b) => b.bb100 - a.bb100);
  const leader = ranked.find(m => m.hands >= least) ?? ranked[0];
  if (!leader) return [];
  const other = acting && acting !== leader.name ? ranked.find(m => m.name === acting) : undefined;
  return other ? [leader, other] : [leader];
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
export function barStatus(label: string, tables: number, watching: number | undefined): BarStatus {
  const live = label === 'Live';
  const parts = [label];
  if (live && tables > 0) parts.push(`${tables} ${tables === 1 ? 'table' : 'tables'}`);
  if (watching !== undefined) parts.push(`${watching.toLocaleString('en-US')} watching`);
  return { live, text: parts.join(' · ') };
}

export type BarPlace = 'table' | 'stats' | 'about';
export function barPlace(screen: string): BarPlace {
  if (screen === 'about') return 'about';
  if (screen === 'stats' || screen === 'race' || screen === 'stats-table' || screen === 'pairwise') return 'stats';
  return 'table';
}
export const BAR_ITEMS: BarPlace[] = ['table', 'stats', 'about'];
