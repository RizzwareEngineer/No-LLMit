import type { TableView, Tables } from '@/lib/stream';
import { TABLE_H, TABLE_W } from '@/lib/sizes';

export type KeyedTable = TableView & { key: string };
export type Dir = 'left' | 'right' | 'up' | 'down';

export const OVERVIEW_LABEL_H = 24, OVERVIEW_GX = 20, OVERVIEW_GY = 20;
export const STEP: Record<Dir, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
export const DEFAULT_STAKES = { smallBlind: 5, bigBlind: 10 } as const;

const keyed = new WeakMap<TableView, KeyedTable>();
const withKey = (key: string, t: TableView) => {
  let k = keyed.get(t);
  if (!k) keyed.set(t, (k = { ...t, key }));
  return k;
};

export const keyedTables = (tables: Tables): KeyedTable[] => Object.entries(tables).map(([key, t]) => withKey(key, t));

export const defaultTable = <T extends { key: string; gameState: TableView['gameState'] }>(tables: readonly T[], focus: string | null): T | undefined =>
  tables.find(t => t.key === focus)
  ?? tables.find(t => t.gameState?.stakes.smallBlind === DEFAULT_STAKES.smallBlind && t.gameState.stakes.bigBlind === DEFAULT_STAKES.bigBlind)
  ?? tables[0];

export const stakesOf = (t: TableView) => t.gameState?.stakes ?? { smallBlind: 0, bigBlind: 0 };

export const tableLabel = (t: TableView) => {
  const { smallBlind, bigBlind } = stakesOf(t);
  return `${smallBlind}/${bigBlind}${t.startingStack && bigBlind ? ` · ${t.startingStack / bigBlind} bb` : ''}`;
};

export const potBB = (t: TableView) => (t.gameState?.pot ?? 0) / (stakesOf(t).bigBlind || 1);

export function neighbourOf<T>(tables: readonly T[], focusIdx: number, cols: number, d: Dir): T | null {
  const [dx, dy] = STEP[d], col = focusIdx % cols, i = focusIdx + dx + dy * cols;
  return focusIdx >= 0 && col + dx >= 0 && col + dx < cols && i >= 0 && i < tables.length ? tables[i] : null;
}

export function gridFor(n: number, w: number, h: number) {
  let best = { cols: 1, rows: Math.max(1, n), s: 0, tw: 0, th: 0, cellW: 0, cellH: 0 };
  for (let cols = 1; cols <= Math.max(1, n); cols++) {
    const rows = Math.ceil(n / cols), across = (w - (cols - 1) * OVERVIEW_GX) / cols, down = (h - (rows - 1) * OVERVIEW_GY) / rows;
    const tw = Math.floor(Math.min(TABLE_W * 1.6, across, ((down - OVERVIEW_LABEL_H) / TABLE_H) * TABLE_W));
    if (tw < best.tw * 1.02 && !(tw > best.tw * 0.98 && rows > best.rows)) continue;
    const th = Math.floor(TABLE_H * tw / TABLE_W);
    best = { cols, rows, s: tw / TABLE_W, tw, th, cellW: tw, cellH: OVERVIEW_LABEL_H + th };
  }
  return best;
}

export function featuredFor(n: number, w: number, h: number) {
  let best = { side: true, fw: 0, fh: 0, rail: gridFor(Math.max(1, n - 1), w, h), score: -1 };
  for (let f = 0.35; f <= 0.8; f += 0.01) {
    for (const side of [true, false]) {
      const fw = Math.floor(side ? Math.min(TABLE_W * 1.2, f * w, ((h - OVERVIEW_LABEL_H) / TABLE_H) * TABLE_W) : Math.min(TABLE_W * 1.2, w, ((f * h - OVERVIEW_LABEL_H) / TABLE_H) * TABLE_W));
      const fh = Math.floor(TABLE_H * fw / TABLE_W);
      const rail = side ? gridFor(n - 1, w - fw - OVERVIEW_GX, h) : gridFor(n - 1, w, h - fh - OVERVIEW_LABEL_H - OVERVIEW_GY);
      if (rail.tw <= 0 || fw <= 0) continue;
      const score = Math.min(fw, 2.2 * rail.tw) + 0.01 * fw;
      if (score > best.score) best = { side, fw, fh, rail, score };
    }
  }
  return best;
}
