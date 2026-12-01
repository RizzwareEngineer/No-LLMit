import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CELL_RATIO, cardMatrix, figureStep, matrixWidth, scaled, tileColumn } from './matrixFit';
import { TYPE } from './type';

const card = (w: number, h: number, fit = 9, n = fit) => cardMatrix({ w, h, fit, n, names: 140, totals: 72, strip: 28 });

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
    expect(src).toContain('cardMatrix({');
  });
});

describe("the overview's Matchups column", () => {
  it('is the names, the chrome and the capped cells, never more than the row leaves Profiles', () => {
    expect(tileColumn('var(--w)', 'var(--p)', 'var(--names)', 32, 'var(--h)')).toBe(`min(var(--w) - var(--p), var(--names) + 32px + (var(--h)) * ${CELL_RATIO})`);
  });

  it('sets the grid of the overview and of the Mac overview', () => {
    const src = readFileSync(new URL('../components/StatsSections.tsx', import.meta.url), 'utf8');
    expect(src).toContain("'--mu-col': tileColumn(");
    expect(src.match(/grid-cols-\[minmax\(0,1fr\)_var\(--mu-col\)\]/g)?.length).toBe(2);
  });
});

describe('the opened Matchups card', () => {
  it('fills the height with the rows and follows with the width at the capped shape when the card is wide', () => {
    const m = card(3000, 640);
    expect(m.cellH * 9).toBeCloseTo(640 - 28);
    expect(m.cellW / m.cellH).toBeCloseTo(CELL_RATIO);
  });

  it('fills both ways when the width runs out first, cells between square and the cap', () => {
    const m = card(1300, 760);
    expect(m.cellH * 9).toBeCloseTo(760 - 28);
    expect(m.cellW * 9 + 140 + 72).toBeCloseTo(1300);
    expect(m.cellW / m.cellH).toBeGreaterThanOrEqual(1);
    expect(m.cellW / m.cellH).toBeLessThan(CELL_RATIO);
  });

  it('never draws a cell taller than wide', () => {
    const m = card(500, 900);
    expect(m.cellH).toBe(m.cellW);
    expect(m.cellW * 9 + 140 + 72).toBeCloseTo(500);
  });

  it('sizes the rows for the seated models and lets more scroll', () => {
    const seated = card(3000, 640, 9, 9), all = card(3000, 640, 9, 12);
    expect(all.cellH).toBe(seated.cellH);
    expect(all.height / seated.height).toBeCloseTo(12 / 9);
  });

  it('never goes negative in a box too small for its labels', () => {
    const m = card(100, 10);
    expect(m.cellW).toBe(0);
    expect(m.cellH).toBe(0);
  });

  it('takes the next type step for figures in large cells and keeps the body step in small ones', () => {
    expect(figureStep(110, 69)).toBe(TYPE.lead);
    expect(figureStep(63, 40)).toBe(TYPE.body);
    expect(figureStep(40, 80)).toBe(TYPE.body);
  });

  it('scales a column made for the body step to another step', () => {
    expect(scaled(70, TYPE.body)).toBe(70);
    expect(scaled(70, TYPE.lead)).toBe(80);
  });
});
