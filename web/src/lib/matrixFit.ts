import { figureEms } from './format';
import { TYPE } from './type';

export const CELL_RATIO = 1.6;
export const matrixWidth = (room: string, height: string, ratio = CELL_RATIO) => `min(${room}, (${height}) * ${ratio})`;
export const tileColumn = (whole: string, least: string, names: string, chrome: number, height: string, ratio = CELL_RATIO) =>
  `min(${whole} - ${least}, ${names} + ${chrome}px + (${height}) * ${ratio})`;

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
