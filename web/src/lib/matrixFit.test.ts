import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CELL_RATIO, PROFILES_SHARE, TILE_RATIO, cardMatrix, figureStep, matrixWidth, muColumn, muRow, scaled, statsRow } from './matrixFit';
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

describe("the overview's Profiles and Matchups row", () => {
  const SIZES = {
    '1280x720': { blockW: 1480, rows: 742.8, names: 128 },
    '1440x790': { blockW: 1479.6, rows: 743.3, names: 128 },
    '1440x900': { blockW: 1480.1, rows: 826.6, names: 128 },
    '1728x1117': { blockW: 1480, rows: 861, names: 127 },
  };
  const at = (s: { blockW: number; rows: number; names: number }) => statsRow({ ...s, gap: 12, chrome: 32, under: 90, floor: 157 });

  it('gives Profiles between 40 and 50 percent of the row and Matchups the rest', () => {
    expect(PROFILES_SHARE).toBeGreaterThanOrEqual(0.4);
    expect(PROFILES_SHARE).toBeLessThanOrEqual(0.5);
    for (const s of Object.values(SIZES)) {
      const r = at(s);
      expect(r.profiles / (s.blockW - 12)).toBeCloseTo(PROFILES_SHARE);
      expect(r.profiles + r.matchups).toBeCloseTo(s.blockW - 12);
    }
  });

  it('makes the tile matrix cells between square and 1.3 times as wide as tall, filling the tile', () => {
    expect(TILE_RATIO).toBeGreaterThanOrEqual(1);
    expect(TILE_RATIO).toBeLessThanOrEqual(1.3);
    for (const s of Object.values(SIZES)) {
      const r = at(s);
      expect(r.ratio).toBeGreaterThanOrEqual(1);
      expect(r.ratio).toBeLessThanOrEqual(1.3 + 1e-9);
    }
  });

  it('keeps a floor for the Trends row and lets the cells widen rather than overflow when the rows run out', () => {
    const r = statsRow({ blockW: 1480, rows: 500, names: 128, gap: 12, chrome: 32, under: 90, floor: 157 });
    expect(r.row1).toBe(157);
    expect(r.ratio).toBeGreaterThan(TILE_RATIO);
  });

  it('is written as the CSS the grid uses', () => {
    expect(muColumn('var(--w)')).toBe('calc((var(--w)) * 0.5)');
    expect(muRow('var(--rows)', 'var(--mu-col)', 'var(--names)', 32, 90, 157)).toBe('min(var(--rows) - 157px, (var(--mu-col) - 32px - var(--names)) / 1.3 + 90px)');
    const src = readFileSync(new URL('../components/StatsSections.tsx', import.meta.url), 'utf8');
    expect(src).toContain("'--mu-col': muColumn(");
    expect(src).toContain("'--row2': muRow(");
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
