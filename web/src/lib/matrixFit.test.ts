import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CELL_RATIO, matrixWidth } from './matrixFit';

describe("the Matchups matrix's width", () => {
  it('keeps a cell no wider than about 1.6 times its height', () => {
    expect(CELL_RATIO).toBeGreaterThanOrEqual(1.4);
    expect(CELL_RATIO).toBeLessThanOrEqual(1.8);
  });

  it('is the room it has, or the height times the ratio when the room is wider', () => {
    expect(matrixWidth('100cqw - 140px', '200px')).toBe(`min(100cqw - 140px, (200px) * ${CELL_RATIO})`);
    expect(matrixWidth('var(--m)', 'var(--mh)', 1.5)).toBe('min(var(--m), (var(--mh)) * 1.5)');
  });

  it('is what the tile and the opened card draw', () => {
    const src = readFileSync(new URL('../components/HeadToHead.tsx', import.meta.url), 'utf8');
    expect(src).toContain('matrixWidth(`100cqw - ${namesW}`, Mh)');
    expect(src).toContain("matrixWidth('var(--card-m-phone, var(--card-m))', 'var(--card-m-phone, var(--card-mh))')");
  });
});
