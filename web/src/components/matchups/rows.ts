import { signed } from '@/lib/format';
import { MIN_HANDS, MIN_PAIR_HANDS, type ModelStats, bb100Among, bb100Of, netColor, plural } from '@/lib/stats';
import { INK, LOSS, MUTED, WIN } from '@/lib/tokens';

export const NEVER_MET = 'never sat together';
export const FAINT = 0.4;

type Meeting = { bb: number; hands: number; chips: number; pots: number | null; few: boolean };
export type Cell = { key: string; row: string; col: string; itself: boolean; met: Meeting | null; spoken: string | null; title?: string; color: string; background: string };
export type Total = { key: string; bb: number; hands: number; none: boolean; few: boolean; spoken: string; color: string };
export type MatchupRow = { name: string; joins: boolean; cells: Cell[]; total: Total };

function totalOf(m: ModelStats, shown: Set<string>, bigBlind: number): Total {
  const { hands, net } = bb100Among(m, shown, bigBlind);
  const bb = Object.keys(m.vs).every(name => shown.has(name)) ? m.bb100 : bb100Of(net, bigBlind, m.hands) ?? 0;
  const none = m.hands === 0 || hands === 0;
  return {
    key: `${m.name}|`, bb, hands, none, few: !none && m.hands < MIN_HANDS, color: none ? MUTED : netColor(bb),
    spoken: `${m.name} ${signed(bb)} bb/100 against the models shown, over ${plural(m.hands, 'hand')} played`,
  };
}

function meetingOf(m: ModelStats, col: string, bigBlind: number): Meeting | null {
  const v = m.vs[col], bb = v ? bb100Of(v.net_chips, bigBlind, v.hands) : null;
  return bb === null ? null : { bb, hands: v.hands, chips: v.net_chips, pots: v.pots, few: v.hands < MIN_PAIR_HANDS };
}

function tintOf(met: Meeting[]) {
  const sure = met.filter(m => !m.few);
  const most = Math.max(1, ...(sure.length ? sure : met).map(m => Math.abs(m.bb)));
  return ({ bb, few }: Meeting) => {
    const strength = 0.08 + 0.5 * Math.sqrt(Math.min(1, Math.abs(bb) / most));
    return `color-mix(in srgb, ${bb > 0 ? WIN : LOSS} ${(100 * strength * (few ? FAINT : 1)).toFixed(1)}%, transparent)`;
  };
}

export function matchupOrder(models: readonly ModelStats[], seats: readonly string[] = []) {
  const seat = (m: ModelStats) => { const i = seats.indexOf(m.name); return i < 0 ? seats.length : i; };
  const played = models.filter(m => m.hands > 0).sort((a, b) => b.bb100 - a.bb100);
  return [...played, ...models.filter(m => !(m.hands > 0)).sort((a, b) => seat(a) - seat(b))];
}

function cellOf(row: string, col: string, met: Meeting | null, tint: (m: Meeting) => string): Cell {
  const cell = { key: `${row}|${col}`, row, col, itself: false, met, color: MUTED };
  if (row === col) return { ...cell, itself: true, spoken: null, background: 'var(--color-rule)' };
  if (!met) return { ...cell, spoken: `${row} and ${col} ${NEVER_MET}`, background: 'var(--color-wash)' };
  const rate = `${signed(met.bb)} bb/100 vs ${col}`, hands = `${plural(met.hands, 'hand')} together`, pots = met.pots ? `, ${plural(met.pots, 'pot')}` : '';
  return { ...cell, spoken: `${rate} over ${hands}${pots}`, title: `${row} ${rate}, ${hands}`, color: met.few ? MUTED : INK, background: tint(met) };
}

export function matchupsOf(models: ModelStats[], bigBlind: number, seats?: string[]): MatchupRow[] {
  const shown = new Set(models.map(m => m.name));
  const ranked = matchupOrder(models, seats).map(m => ({ m, total: totalOf(m, shown, bigBlind) }))
    .sort((a, b) => Number(a.total.none) - Number(b.total.none) || b.total.bb - a.total.bb);
  const met = ranked.map(({ m }) => ranked.map(col => (col.m === m ? null : meetingOf(m, col.m.name, bigBlind))));
  const tint = tintOf(met.flat().filter(x => x !== null));
  return ranked.map(({ m: { name }, total }, r) => ({
    name, total, joins: seats?.includes(name) === false, cells: ranked.map((col, c) => cellOf(name, col.m.name, met[r][c], tint)),
  }));
}

export const bestOpponent = (row: MatchupRow | undefined) =>
  row?.cells.reduce<Cell | null>((best, cell) => (cell.met && !cell.met.few && cell.met.bb > (best?.met!.bb ?? -Infinity) ? cell : best), null)?.col;

const STEPS: Record<string, readonly [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
export function nextPlace(key: string, row: number, col: number, models: number): { row: number; col: number } | null {
  const step = STEPS[key], within = (i: number) => i >= 0 && i < models;
  if (!step) return null;
  do { row += step[0]; col += step[1]; } while (row === col && within(row));
  return within(row) && within(col) ? { row, col } : null;
}
export const isStep = (key: string) => key in STEPS;
