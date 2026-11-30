export const CELL_RATIO = 1.6;
export const matrixWidth = (room: string, height: string, ratio = CELL_RATIO) => `min(${room}, (${height}) * ${ratio})`;
