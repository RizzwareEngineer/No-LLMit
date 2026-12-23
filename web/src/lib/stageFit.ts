import { TABLE_FRAME, TABLE_H, TABLE_W } from './tableSizes';
import { SPACE } from './spacing';
import { TYPE } from './type';
import { controlHeight } from './controls';

export const SIDE_W = 240;
export const REASON_H = 100;
export const PILL_H = controlHeight('lg');
export const BAR_H = 44;
export const HEAD_LINE = 28;
export const SUBTITLE_LINE = 20;
export const TITLE_H = TYPE.display + SUBTITLE_LINE;
export const STAGE = { w: TABLE_W + SPACE.s3 + SIDE_W, h: TABLE_H - TABLE_FRAME / 2 + SPACE.s3 + REASON_H } as const;
export const HEAD = { top: SPACE.s3, title: TITLE_H, gap: SPACE.s1, status: HEAD_LINE, below: SPACE.s3 } as const;
export const FOOT = { above: SPACE.s3, stats: PILL_H, bottom: SPACE.s3 } as const;
export const CHROME = Object.values(HEAD).reduce((a, b) => a + b, 0) + Object.values(FOOT).reduce((a, b) => a + b, 0);

export function stageScale(W: number, H: number, chrome: number, sw: number, sh: number): [number, number] {
  const FLOOR = 0.75, CAP = 1.25;
  let s = Math.min(W / sw, (H - chrome) / sh), k = 1;
  if (s < FLOOR) {
    k = Math.floor(Math.min(W / (FLOOR * sw), H / (chrome + FLOOR * sh)) * 10000) / 10000;
    s = FLOOR;
  }
  return [Math.floor(Math.min(CAP, s) * 1000) / 1000, k];
}
