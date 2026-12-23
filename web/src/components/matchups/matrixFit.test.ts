import { describe, expect, it } from 'vitest';
import { cardMatrix, figureStep, gaps } from './matrixFit';
import { TYPE } from '@/lib/type';

const n = 9, names = 164, totals = 72, strip = 28;
const BOXES = [[1024, 800], [1440, 800], [2000, 800], [2560, 1300], [1024, 1400], [2560, 600], [1440, 520]] as const;
const fill = (w: number, h: number) => cardMatrix({ w, h, n, names, totals, strip });

describe('the opened Matchups card matrix', () => {
  it('spans the card box from the names column through the Total column, with no spare width beside it', () => {
    for (const [w, h] of BOXES) expect(names + fill(w, h).width + totals, `${w}x${h}`).toBeCloseTo(w, 6);
  });

  it('makes a cell as tall as the smaller of its width and the room height per row, so cells are square when the card allows and wider than tall otherwise, with spare height only beside square cells', () => {
    for (const [w, h] of BOXES) {
      const f = fill(w, h);
      expect(f.cellH, `${w}x${h}`).toBeCloseTo(Math.min(f.cellW, (h - strip - gaps(n)) / n), 6);
      expect(f.cellH, `${w}x${h}`).toBeLessThanOrEqual(f.cellW);
      if (f.cellH < f.cellW) expect(f.spareH, `${w}x${h}`).toBeCloseTo(0, 6);
    }
  });

  it('gives a card 800 high cells 84.6 tall with lead figures at 1024, 1440 and 2000 wide, and steps figures down to body when a card 400 high leaves cells 40.1 tall', () => {
    const at = (w: number, h: number) => { const f = fill(w, h); return [Math.round(f.cellW * 10) / 10, Math.round(f.cellH * 10) / 10, figureStep(f.cellW, f.cellH)]; };
    expect([at(1024, 800), at(1440, 800), at(2000, 800), at(1024, 400)])
      .toEqual([[86.3, 84.6, TYPE.lead], [132.6, 84.6, TYPE.lead], [194.8, 84.6, TYPE.lead], [86.3, 40.1, TYPE.body]]);
  });
});
