import { figureEms } from './format';
import { TYPE } from './type';

export const CELL_RATIO = 1.6;
export const matrixWidth = (room: string, height: string, ratio = CELL_RATIO) => `min(${room}, (${height}) * ${ratio})`;
export const PROFILES_SHARE = 0.5;
export const TILE_RATIO = 1.3;
export const muColumn = (whole: string, share = PROFILES_SHARE) => `calc((${whole}) * ${1 - share})`;
export const muRow = (rows: string, column: string, names: string, chrome: number, under: number, floor: number, ratio = TILE_RATIO) =>
  `min(${rows} - ${floor}px, (${column} - ${chrome}px - ${names}) / ${ratio} + ${under}px)`;

export type StatsRow = { profiles: number; matchups: number; row1: number; row2: number; ratio: number };
export function statsRow({ blockW, rows, gap, names, chrome, under, floor, share = PROFILES_SHARE, ratio = TILE_RATIO }: { blockW: number; rows: number; gap: number; names: number; chrome: number; under: number; floor: number; share?: number; ratio?: number }): StatsRow {
  const whole = blockW - gap;
  const matchups = whole * (1 - share);
  const row2 = Math.min(rows - floor, (matchups - chrome - names) / ratio + under);
  const mw = matchups - chrome - names, mh = row2 - under;
  return { profiles: whole - matchups, matchups, row1: rows - row2, row2, ratio: Math.min(mw / mh, CELL_RATIO) };
}

export type CardMatrix = { cellW: number; cellH: number; width: number; height: number };
export function cardMatrix({ w, h, fit, n, names, totals, strip, ratio = CELL_RATIO }: { w: number; h: number; fit: number; n: number; names: number; totals: number; strip: number; ratio?: number }): CardMatrix {
  const k = Math.max(1, fit);
  const slot = Math.max(0, (h - strip) / k);
  const room = Math.max(0, (w - names - totals) / k);
  const cellW = Math.min(slot * ratio, room);
  const cellH = Math.min(slot, cellW);
  return { cellW, cellH, width: cellW * n, height: cellH * n };
}

const SAMPLE = '+1.5k';
export function figureStep(cellW: number, cellH: number) {
  const fits = (px: number) => figureEms(SAMPLE) * px * 1.05 + 3 <= cellW && cellH >= px * 3;
  return fits(TYPE.lead) ? TYPE.lead : TYPE.body;
}
export const scaled = (width: number, px: number) => Math.round((width * px) / TYPE.body);
