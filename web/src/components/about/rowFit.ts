import { CONTROL } from '@/lib/controls';
import { SPACE } from '@/lib/spacing';

const ROW_H = 40, EDGE = 1;

export function rowsThatFit(roomH: number, footH: number, held: number) {
  if (roomH <= 0) return { count: held, rowH: ROW_H };
  const free = roomH - footH - SPACE.s2 - CONTROL.md.h - 2 * EDGE, count = Math.max(1, Math.floor(free / ROW_H));
  return { count, rowH: held >= count ? Math.min(ROW_H + SPACE.s2, Math.floor(free / count)) : ROW_H };
}
