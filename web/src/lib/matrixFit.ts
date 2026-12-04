import { figureEms } from './format';
import { TYPE } from './type';

export const MIN_RATIO = 1;
export const MAX_RATIO = 1.5;
export const CARD_RATIO = 1.7;
export const ROW_RATIO = 1.3;
export const PROFILES_SHARE = 0.5;
export const AREA = 1.51;
export const SEATS = 9;
export const gaps = (n: number) => n + 2;

export type Fill = { cellW: number; cellH: number; ratio: number; width: number; height: number; spareW: number; spareH: number };
export function fillMatrix({ w, h, n, names, strip, gap = 0, max = MAX_RATIO }: { w: number; h: number; n: number; names: number; strip: number; gap?: number; max?: number }): Fill {
  const k = Math.max(1, n);
  const roomW = Math.max(0, w - names), roomH = Math.max(0, h - strip);
  const cellH = Math.max(0, Math.min((roomH - gap) / k, (roomW - gap) / k / MIN_RATIO));
  const cellW = Math.max(0, Math.min((roomW - gap) / k, cellH * max));
  const width = Math.min(roomW, cellW * k + gap), height = Math.min(roomH, cellH * k + gap);
  return { cellW, cellH, ratio: cellH > 0 ? cellW / cellH : MIN_RATIO, width, height, spareW: roomW - width, spareH: roomH - height };
}

export const matrixWidth = (room: string, height: string, gap: number) => `min(${room}, (${height} - ${gap}px) * ${MAX_RATIO} + ${gap}px)`;
export const tileHeight = (room: string, height: string, gap: number) => `min(${height}, (${room} - ${gap}px) / ${MIN_RATIO} + ${gap}px)`;

const most = (whole: string) => `(${whole}) * ${1 - PROFILES_SHARE}`;
export const muRow = (rows: string, blockW: string, side: string, whole: string, names: string, chrome: number, under: number, r1max: string) => {
  const room = `(${most(whole)} - ${chrome}px - ${names})`;
  return `min(${rows} / 2, ${rows} * tan(atan2(${blockW}, ${blockW} + ${AREA} * ${side})), ${r1max} * min(1, tan(atan2(${blockW}, ${AREA} * ${side}))), ${room} / ${MIN_RATIO} + ${under}px, max(${room} / ${ROW_RATIO} + ${under}px, ${rows} - ${r1max}))`;
};
export const muColumn = (whole: string, row2: string, names: string, chrome: number, under: number, gap: number) =>
  `min(${most(whole)}, ${chrome}px + ${names} + (${row2} - ${under + gap}px) * ${MAX_RATIO} + ${gap}px)`;

export type CardInputs = { w: number; h: number; n: number; names: number; totals: number; strip: number; extraW?: number; extraH?: number; min?: number; max?: number };
export function cardMatrix({ w, h, n, names, totals, strip, extraW = 0, extraH = 0, min = 0, max = CARD_RATIO }: CardInputs): Fill {
  const f = fillMatrix({ w: w - extraW, h: h - extraH, n, names: names + totals, strip, gap: gaps(n), max });
  if (f.cellH >= min || f.cellH === 0) return { ...f, width: f.width + extraW, height: f.height + extraH };
  const cellH = min, cellW = Math.max(min * MIN_RATIO, f.cellW);
  const width = cellW * n + gaps(n) + extraW, height = cellH * n + gaps(n) + extraH;
  return { cellW, cellH, ratio: cellW / cellH, width, height, spareW: Math.max(0, w - names - totals - width), spareH: Math.max(0, h - strip - height) };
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
export const DETAIL_W = 280;
export const squareStep = (cell: number) => [TYPE.lead, TYPE.body].find(px => figureEms(SAMPLE) * px * 1.05 + 3 <= cell && cell >= px * TILE_LINES) ?? TYPE.small;
export const MIN_CELL = Math.ceil(TYPE.small * TILE_LINES);
export const scaled = (width: number, px: number) => Math.round((width * px) / TYPE.body);
