import { figureEms } from './format';
import { TYPE } from './type';

export const MIN_RATIO = 1;
export const MAX_RATIO = 1.5;
export const ROW_RATIO = 1.3;
export const PROFILES_SHARE = 0.5;
export const AREA = 1.51;
export const gaps = (n: number) => n + 2;

export const matrixWidth = (room: string, height: string, gap: number) => `min(${room}, (${height} - ${gap}px) * ${MAX_RATIO} + ${gap}px)`;
export const tileHeight = (room: string, height: string, gap: number) => `min(${height}, (${room} - ${gap}px) / ${MIN_RATIO} + ${gap}px)`;

const most = (whole: string) => `(${whole}) * ${1 - PROFILES_SHARE}`;
export const muRow = (rows: string, blockW: string, side: string, whole: string, names: string, chrome: number, under: number, r1max: string) => {
  const room = `(${most(whole)} - ${chrome}px - ${names})`;
  return `min(${rows} / 2, ${rows} * tan(atan2(${blockW}, ${blockW} + ${AREA} * ${side})), ${r1max} * min(1, tan(atan2(${blockW}, ${AREA} * ${side}))), ${room} / ${MIN_RATIO} + ${under}px, max(${room} / ${ROW_RATIO} + ${under}px, ${rows} - ${r1max}))`;
};
export const muColumn = (whole: string, row2: string, names: string, chrome: number, under: number, gap: number) =>
  `min(${most(whole)}, ${chrome}px + ${names} + (${row2} - ${under + gap}px) * ${MAX_RATIO} + ${gap}px)`;

export type CardInputs = { w: number; h: number; n: number; names: number; totals: number; strip: number };
export function cardMatrix({ w, h, n, names, totals, strip }: CardInputs) {
  const k = Math.max(1, n), gap = gaps(n);
  const roomW = Math.max(0, w - names - totals), roomH = Math.max(0, h - strip);
  const fullW = Math.max(0, (roomW - gap) / k), fullH = Math.max(0, Math.min((roomH - gap) / k, fullW / MIN_RATIO));
  const cellH = fullH > 0 && fullH < MIN_CELL ? MIN_CELL : fullH, cellW = Math.max(cellH * MIN_RATIO, fullW);
  const width = cellW * k + gap, height = cellH * k + gap;
  return { cellW, cellH, width, height, spareH: Math.max(0, roomH - height) };
}

export const SAMPLE = '+1.5k';
export const TILE_AIR = 3;
export const TILE_LINES = 1.6;
export type TileCell = { cellW: number; cellH: number; px: number; line: number };
export const tileFigures = ({ cellW, cellH, px, line }: TileCell) => figureEms(SAMPLE) * px * 1.05 + 2 * TILE_AIR <= cellW && cellH >= TILE_LINES * line;
export function figureStep(cellW: number, cellH: number) {
  const fits = (px: number) => figureEms(SAMPLE) * px * 1.05 + 3 <= cellW && cellH >= px * 3;
  return fits(TYPE.lead) ? TYPE.lead : cellH >= TYPE.body * TILE_LINES ? TYPE.body : TYPE.small;
}
const MIN_CELL = Math.ceil(TYPE.small * TILE_LINES);
export const scaled = (width: number, px: number) => Math.round((width * px) / TYPE.body);
