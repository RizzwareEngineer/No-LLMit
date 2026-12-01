import { figureEms } from './format';
import { TYPE } from './type';

export const CELL_RATIO = 1.6;
export const matrixWidth = (room: string, height: string, ratio = CELL_RATIO) => `min(${room}, (${height}) * ${ratio})`;
export const PROFILES_SHARE = 0.5;
export const TILE_RATIO = 1.3;
export const muColumn = (whole: string, share = PROFILES_SHARE) => `calc((${whole}) * ${1 - share})`;
export const AREA = 1.51;
export type RowInputs = { blockW: number; rows: number; side: number; mucol: number; names: number; chrome: number; under: number; r1max: number; ratio?: number };
export function statsRow({ blockW, rows, side, mucol, names, chrome, under, r1max, ratio = TILE_RATIO }: RowInputs) {
  const lean = blockW / (AREA * side);
  const row2 = Math.min(rows / 2, rows * blockW / (blockW + AREA * side), r1max * Math.min(1, lean), (mucol - chrome - names) / ratio + under);
  return { row1: Math.min(rows - row2, r1max), row2 };
}
export const muRow = (rows: string, blockW: string, side: string, mucol: string, names: string, chrome: number, under: number, r1max: string, ratio = TILE_RATIO) =>
  `min(${rows} / 2, ${rows} * tan(atan2(${blockW}, ${blockW} + ${AREA} * ${side})), ${r1max} * min(1, tan(atan2(${blockW}, ${AREA} * ${side}))), (${mucol} - ${chrome}px - ${names}) / ${ratio} + ${under}px)`;

export type TileMatrix = { cellW: number; cellH: number; width: number; height: number; left: number };
export function tileMatrix({ w, h, n, names, strip, ratio = TILE_RATIO }: { w: number; h: number; n: number; names: number; strip: number; ratio?: number }): TileMatrix {
  const room = Math.max(0, w - names);
  const height = Math.max(0, Math.min(h - strip, room / ratio));
  const width = height * ratio;
  const k = Math.max(1, n);
  return { cellW: width / k, cellH: height / k, width, height, left: (w - names - width) / 2 };
}
export const tileHeight = (room: string, height: string, ratio = TILE_RATIO) => `min(${height}, (${room}) / ${ratio})`;

export type CardMatrix = { cellW: number; cellH: number; width: number; height: number };
export function cardMatrix({ w, h, fit, n, names, totals, strip, ratio = CELL_RATIO }: { w: number; h: number; fit: number; n: number; names: number; totals: number; strip: number; ratio?: number }): CardMatrix {
  const k = Math.max(1, fit);
  const slot = Math.max(0, (h - strip) / k);
  const room = Math.max(0, (w - names - totals) / k);
  const cellW = Math.min(slot * ratio, room);
  const cellH = Math.min(slot, cellW);
  return { cellW, cellH, width: cellW * n, height: cellH * n };
}

export const SAMPLE = '+1.5k';
export const TILE_AIR = 3;
export const TILE_LINES = 1.6;
export type TileCell = { cellW: number; cellH: number; px: number; line: number };
export const tileFigures = ({ cellW, cellH, px, line }: TileCell) => figureEms(SAMPLE) * px * 1.05 + 2 * TILE_AIR <= cellW && cellH >= TILE_LINES * line;
export function figureStep(cellW: number, cellH: number) {
  const fits = (px: number) => figureEms(SAMPLE) * px * 1.05 + 3 <= cellW && cellH >= px * 3;
  return fits(TYPE.lead) ? TYPE.lead : TYPE.body;
}
export const scaled = (width: number, px: number) => Math.round((width * px) / TYPE.body);
