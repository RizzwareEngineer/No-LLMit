import { CONTROL } from '@/lib/controls';
import type { Box } from './useMeasured';

export type Edges = { l: number; t: number; r: number; b: number };
export const SEAT_BADGE = 48;
const BADGE_GAP = 4;
export const PILL_H = CONTROL.sm.h;
export const edgesOf = ({ x, y, w, h }: Box): Edges => ({ l: x, t: y, r: x + w, b: y + h });
const meets = (a: Edges, b: Edges) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

export function badgeSpot(seat: Edges, table: Edges, size: number, blocked: readonly Edges[], soft: readonly Edges[] = [], along?: { x: number; y: number }): { x: number; y: number } | null {
  const sx = (seat.l + seat.r) / 2, sy = (seat.t + seat.b) / 2, tx = (table.l + table.r) / 2, ty = (table.t + table.b) / 2;
  const across = Math.abs(ty - sy) / (table.b - table.t || 1) >= Math.abs(tx - sx) / (table.r - table.l || 1);
  const v = ty >= sy ? 'below' : 'above', h = tx >= sx ? 'right' : 'left';
  const sides = across ? [v, h, h === 'right' ? 'left' : 'right', v === 'below' ? 'above' : 'below'] : [h, v, v === 'below' ? 'above' : 'below', h === 'right' ? 'left' : 'right'];
  const half = size / 2;
  const spots = sides.flatMap(side => {
    if (side === 'below' || side === 'above') {
      const y = side === 'below' ? seat.b + BADGE_GAP : seat.t - BADGE_GAP - size;
      return [along?.x, sx, seat.l + half, seat.r - half].filter((x): x is number => x !== undefined).map(x => ({ x: x - half, y }));
    }
    const x = side === 'right' ? seat.r + BADGE_GAP : seat.l - BADGE_GAP - size;
    return [along?.y, sy, seat.t + half, seat.b - half].filter((y): y is number => y !== undefined).map(y => ({ x, y: y - half }));
  });
  const box = (p: { x: number; y: number }): Edges => ({ l: p.x, t: p.y, r: p.x + size, b: p.y + size });
  const inside = (e: Edges) => e.l >= table.l && e.t >= table.t && e.r <= table.r && e.b <= table.b;
  const free = (p: { x: number; y: number }, also: readonly Edges[]) => { const e = box(p); return inside(e) && ![...blocked, ...also].some(o => meets(e, o)); };
  const at = spots.find(p => free(p, soft)) ?? spots.find(p => free(p, []));
  return at ? { x: Math.round(at.x), y: Math.round(at.y) } : null;
}

export type SeatLook = { seat: Edges; action: Box; hole: Box; table: Edges | null; others: Edges[]; cards: Edges[]; soft: Edges[] };
export type MoveSpot = { x: number; y: number; w: number; phone: boolean; badge: { x: number; y: number } | null };

export function deskMoveSpot({ seat, action, hole, table, others, cards, soft }: SeatLook, pillW: number, frameH: number): MoveSpot {
  const x = Math.round(hole.x - PILL_H / 2 - 2), w = Math.max(0, Math.round(hole.x - action.x - PILL_H / 2 + 2));
  const pillAt = (y: number): Edges => ({ l: x - Math.max(pillW, w), r: x, t: y - PILL_H / 2, b: y + PILL_H / 2 });
  const beside = Math.round(action.y + action.h / 2);
  const free = (y: number) => { const p = pillAt(y); return p.l >= 0 && p.t >= 0 && p.b <= frameH && !others.some(o => meets(p, o)); };
  const y = [beside, Math.round(seat.b + 4 + PILL_H / 2), Math.round(seat.t - 4 - PILL_H / 2)].find(free) ?? beside;
  const pill = pillAt(y);
  return { x, y, w, phone: false, badge: table && badgeSpot(seat, table, SEAT_BADGE, [...others, ...cards, pill], soft, { x: (pill.l + pill.r) / 2, y }) };
}

export const phoneMoveSpot = (label: Box): MoveSpot => ({ x: Math.round(label.x + label.w / 2), y: Math.round(label.y + label.h / 2), w: 0, phone: true, badge: null });
