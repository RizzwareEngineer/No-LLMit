export type NavDir = 'left' | 'right' | 'up' | 'down';
export type NavForm = 'full' | 'compact' | 'round' | 'small';
export type NavWhere = 'margin' | 'gap' | 'status' | 'corner' | 'stats' | 'edge';
export type Box = { left: number; top: number; right: number; bottom: number };

export const PILL_H = 40;
export const SMALL_MIN = 28;
export const GAP = 8;
export const LABEL_FORMS: readonly NavForm[] = ['full', 'compact', 'round'];

export type NavRoom = {
  win: Box;
  table: Box;
  stage: Box;
  head: number;
  status: Box | null;
  corner: Box | null;
  stats: Box | null;
  avoid: Box[];
  k: number;
};

export type NavWidths = { full: number; compact: number };
export type NavSpot = { left: number; top: number; width: number; height: number; form: NavForm; where: NavWhere };

export const gapOf = (k: number) => GAP / (k > 0 ? k : 1);

const widthOf = (form: NavForm, w: NavWidths, size: number) => (form === 'full' ? w.full : form === 'compact' ? w.compact : size);
const boxOf = (s: NavSpot): Box => ({ left: s.left, top: s.top, right: s.left + s.width, bottom: s.top + s.height });
const meets = (a: Box, b: Box) => a.left < b.right - 0.01 && b.left < a.right - 0.01 && a.top < b.bottom - 0.01 && b.top < a.bottom - 0.01;
const inside = (a: Box, w: Box) => a.left >= w.left - 0.01 && a.right <= w.right + 0.01 && a.top >= w.top - 0.01 && a.bottom <= w.bottom + 0.01;

export function distance(a: Box, b: Box) {
  const dx = Math.max(b.left - a.right, a.left - b.right, 0), dy = Math.max(b.top - a.bottom, a.top - b.bottom, 0);
  return Math.hypot(dx, dy);
}

function spot(form: NavForm, w: NavWidths, size: number, cx: number, cy: number, where: NavWhere): NavSpot {
  const width = widthOf(form, w, size), height = form === 'small' ? size : PILL_H;
  return { left: cx - width / 2, top: cy - height / 2, width, height, form, where };
}

function free(s: NavSpot, r: NavRoom, g: number) {
  const b = boxOf(s), win = { left: r.win.left + g, top: r.win.top + g, right: r.win.right - g, bottom: r.win.bottom - g };
  return inside(b, win) && !r.avoid.some(a => meets(b, a)) && distance(b, r.stage) >= g - 0.01;
}

function side(dir: 'left' | 'right', r: NavRoom, w: NavWidths): NavSpot {
  const g = gapOf(r.k), [a, b] = dir === 'left' ? [r.win.left, r.stage.left] : [r.stage.right, r.win.right];
  const m = b - a, cx = (a + b) / 2, cy = (r.table.top + r.table.bottom) / 2;
  for (const form of LABEL_FORMS) {
    const s = spot(form, w, PILL_H, cx, cy, 'margin');
    if (s.width + 2 * g <= m + 1e-6) return s;
  }
  if (m - 2 * g >= SMALL_MIN) return spot('small', w, Math.min(PILL_H, m - 2 * g), cx, cy, 'margin');
  if (m >= SMALL_MIN) return spot('small', w, SMALL_MIN, cx, cy, 'margin');
  const x = dir === 'left' ? r.win.left + SMALL_MIN / 2 : r.win.right - SMALL_MIN / 2;
  const lo = r.table.top + SMALL_MIN / 2, hi = r.table.bottom - SMALL_MIN / 2, step = 2;
  for (let d = 0; cy - d >= lo || cy + d <= hi; d += step) {
    for (const y of [cy - d, cy + d]) {
      if (y < lo || y > hi) continue;
      const s = spot('small', w, SMALL_MIN, x, y, 'edge');
      if (!r.avoid.some(o => meets(boxOf(s), o))) return s;
    }
  }
  return spot('small', w, SMALL_MIN, x, cy, 'edge');
}

function inGap(top: number, bottom: number, cx: number, r: NavRoom, w: NavWidths, where: NavWhere): NavSpot | null {
  const g = gapOf(r.k), room = bottom - top, cy = (top + bottom) / 2;
  if (room >= PILL_H + 2 * g) {
    for (const form of LABEL_FORMS) {
      const s = spot(form, w, PILL_H, cx, cy, where);
      if (free(s, r, 0)) return s;
    }
  }
  if (room - 2 * g >= SMALL_MIN) {
    const s = spot('small', w, Math.min(PILL_H, room - 2 * g), cx, cy, where);
    if (free(s, r, 0)) return s;
  }
  return null;
}

function onLine(line: Box, r: NavRoom, w: NavWidths, where: NavWhere, place: (width: number, height: number) => number[]): NavSpot | null {
  const g = gapOf(r.k), cy = (line.top + line.bottom) / 2;
  for (const form of [...LABEL_FORMS, 'small'] as NavForm[]) {
    const size = form === 'small' ? SMALL_MIN : PILL_H;
    for (const cx of place(widthOf(form, w, size), form === 'small' ? size : PILL_H)) {
      const s = spot(form, w, size, cx, cy, where);
      if (free(s, r, g) && !r.avoid.some(a => distance(boxOf(s), a) < g - 0.01)) return s;
    }
  }
  return null;
}

function past(line: Box, r: NavRoom, g: number, width: number, height: number) {
  const cy = (line.top + line.bottom) / 2, top = cy - height / 2, bottom = cy + height / 2;
  const band = r.avoid.filter(a => a.bottom > top - g && a.top < bottom + g);
  const right = Math.max(line.right, ...band.filter(a => a.right > line.left).map(a => a.right));
  const left = Math.min(line.left, ...band.filter(a => a.left < line.right).map(a => a.left));
  return [line.right + 2 * g + width / 2, right + 2 * g + width / 2, left - 2 * g - width / 2];
}

function up(r: NavRoom, w: NavWidths): NavSpot {
  const g = gapOf(r.k), cx = (r.table.left + r.table.right) / 2;
  const s = inGap(r.head, r.table.top, cx, r, w, 'gap');
  if (s) return s;
  if (r.status) {
    const st = r.status;
    const t = onLine(st, r, w, 'status', (width, height) => past(st, r, g, width, height));
    if (t) return t;
  }
  if (r.corner) {
    const c = r.corner;
    const t = onLine(c, r, w, 'corner', (width, height) => past(c, r, g, width, height).slice(0, 2));
    if (t) return t;
  }
  const line = r.status ?? r.corner ?? { left: cx, right: cx, top: r.head - PILL_H, bottom: r.head };
  return spot('small', w, SMALL_MIN, line.right + 2 * g + SMALL_MIN / 2, (line.top + line.bottom) / 2, r.status ? 'status' : 'corner');
}

function down(r: NavRoom, w: NavWidths): NavSpot {
  const g = gapOf(r.k), cx = (r.table.left + r.table.right) / 2;
  const below = r.stats ? r.stats.top : r.win.bottom;
  const s = inGap(r.stage.bottom, below, cx, r, w, 'gap');
  if (s) return s;
  if (r.stats) {
    const st = r.stats, toLeft = cx <= (st.left + st.right) / 2;
    const t = onLine(st, r, w, 'stats', () => [cx]) ?? onLine(st, r, w, 'stats', width => [toLeft ? st.left - g - width / 2 : st.right + g + width / 2]);
    if (t) return t;
    const x = toLeft ? st.left - g - SMALL_MIN / 2 : st.right + g + SMALL_MIN / 2;
    return spot('small', w, SMALL_MIN, x, (st.top + st.bottom) / 2, 'stats');
  }
  return spot('small', w, SMALL_MIN, cx, r.stage.bottom + g + SMALL_MIN / 2, 'gap');
}

export function navPlace(dir: NavDir, r: NavRoom, w: NavWidths): NavSpot {
  if (dir === 'left' || dir === 'right') return side(dir, r, w);
  return dir === 'up' ? up(r, w) : down(r, w);
}
