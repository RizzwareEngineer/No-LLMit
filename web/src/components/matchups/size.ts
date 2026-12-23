import { figureEms } from '@/lib/format';
import { SAMPLE, cardMatrix, figureStep, gaps, matrixWidth, scaled, tileHeight } from '@/lib/matrixFit';
import { SPACE } from '@/lib/spacing';
import { TYPE, stepAtMost } from '@/lib/type';

export const NAMES = 140;
export const TOTALS = 72;
export const STRIP = 18;
export const RANK_W = SPACE.s6;
const OPENED_STRIP = 28;

export type CardRoom = { width: number; height: number; names: number; namesText: number };
export type Size = { text: number; strip: number; names: string; width: string; height: string; line: string; row: string; totals: number; card?: { width: number; height: number } };

const withRows = (models: number, size: Omit<Size, 'line' | 'row'>): Size =>
  ({ ...size, line: `calc(${size.height} / ${models})`, row: `calc((${size.height} - ${gaps(models)}px) / ${models})` });

export function tileSize(models: number): Size {
  const names = `clamp(0px, var(--mu-w) - (var(--mu-h) - ${STRIP}px), var(--names))`, room = `var(--mu-w) - ${names}`;
  const height = tileHeight(room, `var(--mu-h) - ${STRIP}px`, gaps(models));
  return withRows(models, { text: TYPE.body, strip: STRIP, names, width: matrixWidth(room, height, gaps(models)), height, totals: 0 });
}

function sizeBySeats(models: number, seats: number, text: number): Size {
  const grow = models / Math.max(1, Math.min(models, seats));
  return withRows(models, {
    text, strip: OPENED_STRIP, names: 'auto', totals: scaled(TOTALS, text),
    width: `calc(${matrixWidth('var(--card-m-phone, var(--card-m))', 'var(--card-m-phone, var(--card-mh))', 0)} * ${grow})`,
    height: `calc(var(--card-m-phone, var(--card-mh)) * ${grow})`,
  });
}

export function cardSize(models: number, seats: number, room: CardRoom | null): Size {
  if (!room) return sizeBySeats(models, seats, TYPE.body);
  const at = (text: number) => {
    const names = (room.names * text) / room.namesText + RANK_W, totals = scaled(TOTALS, text);
    return { names, totals, ...cardMatrix({ w: room.width, h: room.height, n: models, names, totals, strip: OPENED_STRIP }) };
  };
  const inBody = at(TYPE.body), text = figureStep(inBody.cellW, inBody.cellH), { names, totals, width, height, spareH } = at(text);
  return withRows(models, { text, strip: OPENED_STRIP, names: `${names}px`, totals, width: `${width}px`, height: `${height}px`, card: { width: room.width, height: room.height - spareH } });
}

const SMALLEST = 9;
export function phoneSize(models: number, seats: number, cell: number): Size {
  const fits = Math.floor((cell - 3) / (figureEms(SAMPLE) * 1.05));
  return sizeBySeats(models, seats, fits >= TYPE.small ? stepAtMost(Math.min(TYPE.body, fits)) : Math.max(SMALLEST, fits));
}
