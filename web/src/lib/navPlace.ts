export type NavDir = 'left' | 'right' | 'up' | 'down';
export type NavForm = 'full' | 'compact' | 'round';
export type Box = { left: number; top: number; right: number; bottom: number };

export const PILL_H = 40;
export const NAV_MIN = 24;
export const NAV_SAFE = 1.5;
export const DRAWN_MIN = 16;
export const SMALLEST_PICTURE_K = 1000 / 1440;
export const FORMS: readonly NavForm[] = ['full', 'compact', 'round'];

export type NavRoom = {
  win: { left: number; right: number };
  clip?: { left: number; right: number };
  head: number;
  table: Box;
  stage: Box;
  k: number;
};

export type NavSpot = { left: number; top: number; width: number; form: NavForm };

export const minGap = (k: number) => (NAV_MIN + NAV_SAFE) / (k > 0 ? k : 1);

export function sideForm(margin: number, widths: Record<NavForm, number>, k: number): NavForm {
  const min = minGap(k);
  return FORMS.find(f => widths[f] + 2 * min <= margin + 1e-6) ?? 'round';
}

export function sideGutter(widths: Record<NavForm, number>, form: NavForm, k: number) {
  return widths[form] + 2 * minGap(k);
}

export function navPlace(dir: NavDir, r: NavRoom, widths: Record<NavForm, number>): NavSpot {
  const cx = (r.table.left + r.table.right) / 2, cy = (r.table.top + r.table.bottom) / 2;
  if (dir === 'left' || dir === 'right') {
    const [a, b] = dir === 'left' ? [r.win.left, r.stage.left] : [r.stage.right, r.win.right];
    const min = minGap(r.k), c = r.clip;
    const at = (w: number) => { const x = (a + b) / 2 - w / 2; return c ? Math.min(Math.max(x, c.left), c.right - w) : x; };
    const clear = (w: number) => (dir === 'left' ? b - (at(w) + w) : at(w) - a) >= min - 1e-6;
    const form = FORMS.find(f => widths[f] + 2 * min <= b - a + 1e-6 && clear(widths[f])) ?? 'round', width = widths[form];
    return { left: at(width), top: cy - PILL_H / 2, width, form };
  }
  const width = widths.full;
  if (dir === 'up') return { left: cx - width / 2, top: (r.head + r.table.top) / 2 - PILL_H / 2, width, form: 'full' };
  return { left: cx - width / 2, top: r.stage.bottom + minGap(r.k), width, form: 'full' };
}

export function upBand(k: number) {
  return PILL_H + 2 * minGap(k);
}

export function downBand(k: number, statsGap: number) {
  return minGap(k) + PILL_H + (statsGap + NAV_SAFE) / (k > 0 ? k : 1);
}

export function clearance(spot: NavSpot, boxes: Box[]) {
  const p = { left: spot.left, right: spot.left + spot.width, top: spot.top, bottom: spot.top + PILL_H };
  return Math.min(...boxes.map(b => {
    const dx = Math.max(b.left - p.right, p.left - b.right, 0), dy = Math.max(b.top - p.bottom, p.top - b.bottom, 0);
    return Math.hypot(dx, dy);
  }));
}
