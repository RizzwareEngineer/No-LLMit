import type { GameState } from './api';
import type { DisplayState } from './stream';
import type { ModelStats } from './stats';

export type DataRow = { key: string; table: string; hand: number; turn: number; street: string; model: string; action: string; amount: number; reason: string };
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
    model: d.playerName, action: d.action, amount: d.amount, reason: d.reason ?? '',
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

export type BarPlace = 'table' | 'all' | 'stats' | 'about';
export function barPlace(screen: string): BarPlace {
  if (screen === 'about') return 'about';
  if (screen === 'stats' || screen === 'race' || screen === 'stats-table' || screen === 'pairwise') return 'stats';
  return 'table';
}
export const barItems = (tables: number): BarPlace[] => (tables > 1 ? ['table', 'all', 'stats', 'about'] : ['table', 'stats', 'about']);
