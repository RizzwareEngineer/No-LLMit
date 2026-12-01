import { TABLE_H, TABLE_W } from './sizes';

export function specOfKey(key: string) {
  const m = key.match(/^(\d+)-(\d+)-(\d+)bb$/);
  return m ? { smallBlind: +m[1], bigBlind: +m[2], depth: +m[3] } : null;
}
export function byStakesThenDepth(a: string, b: string) {
  const x = specOfKey(a), y = specOfKey(b);
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  return x.bigBlind - y.bigBlind || x.smallBlind - y.smallBlind || x.depth - y.depth;
}
export const sortKeys = (keys: readonly string[]) => [...keys].sort(byStakesThenDepth);

export { TABLE_W, TABLE_H };
export const LABEL_H = 24, GX = 20, GY = 20;

export type Grid = {
  cols: number; rowsN: number; s: number; tw: number; th: number; cellW: number; cellH: number;
  rows: string[][];
  byStake: boolean;
};

function widthFor(cols: number, rows: number, w: number, h: number) {
  const across = (w - (cols - 1) * GX) / cols, down = (h - (rows - 1) * GY) / rows;
  return Math.floor(Math.min(TABLE_W * 1.6, across, ((down - LABEL_H) / TABLE_H) * TABLE_W));
}

export function gridOf(keys: readonly string[], w: number, h: number): Grid {
  const all = sortKeys(keys), n = all.length;
  let best = { cols: 1, rowsN: Math.max(1, n), tw: 0 };
  for (let cols = 1; cols <= Math.max(1, n); cols++) {
    const rows = Math.ceil(n / cols), tw = widthFor(cols, rows, w, h);
    if (tw < best.tw * 1.02 && !(tw > best.tw * 0.98 && rows > best.rowsN)) continue;
    best = { cols, rowsN: rows, tw };
  }
  let rows: string[][] = [];
  for (let i = 0; i < n; i += best.cols) rows.push(all.slice(i, i + best.cols));
  let byStake = false;
  const groups: string[][] = [];
  for (const k of all) {
    const bb = specOfKey(k)?.bigBlind ?? -1, last = groups.at(-1);
    if (last && (specOfKey(last[0])?.bigBlind ?? -1) === bb) last.push(k); else groups.push([k]);
  }
  const gCols = Math.max(1, ...groups.map(g => g.length));
  if (n > 1 && groups.length > 1) {
    const tw = widthFor(gCols, groups.length, w, h);
    if (tw >= best.tw) { best = { cols: gCols, rowsN: groups.length, tw }; rows = groups; byStake = true; }
  }
  const tw = Math.max(0, best.tw), th = Math.floor(TABLE_H * tw / TABLE_W);
  return { cols: best.cols, rowsN: best.rowsN, s: tw / TABLE_W, tw, th, cellW: tw, cellH: LABEL_H + th, rows, byStake };
}

export function placeOf(rows: readonly (readonly string[])[], key: string): [number, number] | null {
  const cols = Math.max(1, ...rows.map(r => r.length));
  for (let r = 0; r < rows.length; r++) {
    const j = rows[r].indexOf(key);
    if (j >= 0) return [j + (cols - rows[r].length) / 2, r];
  }
  return null;
}

export type Dir = 'left' | 'right' | 'up' | 'down';
export function neighbourKey(rows: readonly (readonly string[])[], key: string, d: Dir): string | null {
  const at = placeOf(rows, key);
  if (!at) return null;
  const [x, r] = at;
  if (d === 'left' || d === 'right') {
    const row = rows[r], j = row.indexOf(key) + (d === 'left' ? -1 : 1);
    return row[j] ?? null;
  }
  const other = rows[r + (d === 'up' ? -1 : 1)];
  if (!other?.length) return null;
  let bestK: string | null = null, bestD = Infinity;
  for (const k of other) {
    const dx = Math.abs(placeOf(rows, k)![0] - x);
    if (dx < bestD - 1e-9) { bestD = dx; bestK = k; }
  }
  return bestK;
}
