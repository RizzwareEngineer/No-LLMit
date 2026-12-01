import { RATE_FROM } from './series';

export const SCALE_FROM = Math.max(RATE_FROM, 100);
export const settledValues = (lines: [number, number][][]) => lines.flatMap(p => p.map(q => q[1]));
