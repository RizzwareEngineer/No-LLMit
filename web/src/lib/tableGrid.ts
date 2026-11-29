// The tables overview's order and grid (owner, round 11): the tables read left to right, top to bottom by stakes
// (1/2, 5/10, 25/50, 100/200), then by starting stack (100, 200, 500, 1000 bb); the live tables and the shells
// (?shells=N, lib/shells) sorted together in that one order. Which tables exist as N grows is lib/tableSet's priority
// order; this is only the order they are drawn in. The neighbours round a table (its arrows, page.tsx) and the slide's
// direction are the grid's, as drawn.

// A table key's stakes and depth ("5-10-200bb": 5, 10, 200); null for a key not in that form.
export function specOfKey(key: string) {
  const m = key.match(/^(\d+)-(\d+)-(\d+)bb$/);
  return m ? { smallBlind: +m[1], bigBlind: +m[2], depth: +m[3] } : null;
}
// Stakes (the big blind) first, then the depth; a key not in the engine's form after the rest, in its own order.
export function byStakesThenDepth(a: string, b: string) {
  const x = specOfKey(a), y = specOfKey(b);
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  return x.bigBlind - y.bigBlind || x.smallBlind - y.smallBlind || x.depth - y.depth;
}
export const sortKeys = (keys: readonly string[]) => [...keys].sort(byStakesThenDepth);

// The desktop table's box in layout px: 1000 across, four rows of 128 and its frame (PokerTable).
export const TABLE_W = 1000, TABLE_H = 514;
// The label line over each table; the gaps between tables, across and down the same.
export const LABEL_H = 24, GX = 20, GY = 20;

export type Grid = {
  cols: number; rowsN: number; s: number; tw: number; th: number; cellW: number; cellH: number;
  rows: string[][]; // the keys, row by row (each row centred under the widest)
  byStake: boolean; // one stake per row
};

// The small table's width for `cols` x `rows` in a `w` x `h` box.
function widthFor(cols: number, rows: number, w: number, h: number) {
  const across = (w - (cols - 1) * GX) / cols, down = (h - (rows - 1) * GY) / rows;
  // One table may be drawn over its own size (seen from far away it is a picture, and it fills the screen); the zoom
  // in then ends a little smaller, on the single-table page's table.
  return Math.floor(Math.min(TABLE_W * 1.6, across, ((down - LABEL_H) / TABLE_H) * TABLE_W));
}

// The overview's grid for the tables `keys` (sorted here) in a `w` x `h` box: the columns and rows, the small table's
// scale `s` and drawn width, each cell's size (the table with its label), and the keys row by row. The largest tables
// win; about as large (2%), the one with more rows. Then, where it draws the tables no smaller: one stake per row (a new
// stake starts a new row), its columns the most tables any stake has.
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
  // One stake per row: the tables of each stake (the big blind) as a row.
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

// Where a key is on the grid: its row and its centre across, in columns (a short row is centred: a row of two under
// three has its tables at 0.5 and 1.5).
export function placeOf(rows: readonly (readonly string[])[], key: string): [number, number] | null {
  const cols = Math.max(1, ...rows.map(r => r.length));
  for (let r = 0; r < rows.length; r++) {
    const j = rows[r].indexOf(key);
    if (j >= 0) return [j + (cols - rows[r].length) / 2, r];
  }
  return null;
}

export type Dir = 'left' | 'right' | 'up' | 'down';
// The neighbour of `key` toward `d` on the grid as drawn: left and right in its own row; up and down in the row above or
// below, the table nearest across (of two as near, the left one). null at the grid's edge.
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
