import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CELL_RATIO, PROFILES_SHARE, SAMPLE, TILE_AIR, TILE_LINES, TILE_RATIO, cardMatrix, figureStep, matrixWidth, muColumn, muRow, scaled, statsRow, tileFigures, tileHeight, tileMatrix } from './matrixFit';
import { figureEms } from './format';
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
        expect(src).toContain("matrixWidth('var(--card-m-phone, var(--card-m))', 'var(--card-m-phone, var(--card-mh))')");
    expect(src).toContain('cardMatrix({');
  });
});

describe("the overview's Trends, Profiles and Matchups rows", () => {
  const SIZES = {
    '1280x720': { rows: 743, before: 378.1 },
    '1440x790': { rows: 743, before: 378.2 },
    '1440x900': { rows: 827, before: 420.8 },
    '1728x1117': { rows: 861, before: 438.2 },
  };
  const blockW = 1480, names = 128, side = 1016;
  const r1max = ((blockW - 32) * 470) / 1220 + 72;
  const mucol = (blockW - 12) * (1 - PROFILES_SHARE);
  const at = (rows: number, more: { side?: number; blockW?: number } = {}) => statsRow({ blockW, rows, side, mucol, names, chrome: 32, under: 90, r1max, ...more });
  const matrixOf = (rows: number, n: number) => tileMatrix({ w: mucol - 32, h: at(rows).row2 - 72, n, names, strip: 18 });

  it('splits Profiles and Matchups half and half', () => {
    expect(PROFILES_SHARE).toBe(0.5);
    expect(muColumn('var(--w)')).toBe('calc((var(--w)) * 0.5)');
  });

  it('gives Trends at least the height it had before the Matchups cells were squared, at every window size', () => {
    for (const { rows, before } of Object.values(SIZES)) expect(at(rows).row1).toBeGreaterThanOrEqual(before - 0.5);
  });

  it('keeps Trends the taller row, however the sizes run', () => {
    for (const rows of [300, 500, 743, 900, 1400]) for (const s of [200, 600, 1016, 1300]) for (const w of [900, 1480]) {
      const r = at(rows, { side: s, blockW: w });
      expect(r.row1).toBeGreaterThanOrEqual(r.row2);
      expect(r.row1 + r.row2).toBeLessThanOrEqual(rows + 1e-9);
    }
  });

  it('draws the tile cells 1.3 wide to 1 tall from the height that is left, and fits them in the tile', () => {
    expect(TILE_RATIO).toBe(1.3);
    for (const { rows } of Object.values(SIZES)) for (const n of [4, 9]) {
      const m = matrixOf(rows, n);
      expect(m.cellW / m.cellH).toBeCloseTo(TILE_RATIO);
      expect(m.height + 18).toBeLessThanOrEqual(at(rows).row2 - 72 + 1e-9);
      expect(names + m.width).toBeLessThanOrEqual(mucol - 32 + 1e-9);
      expect(m.left).toBeGreaterThanOrEqual(0);
    }
  });

  it('caps the cells by the width in a tile too narrow for the height, keeping the shape', () => {
    const m = tileMatrix({ w: 400, h: 600, n: 4, names: 128, strip: 18 });
    expect(m.width).toBeCloseTo(272);
    expect(m.cellW / m.cellH).toBeCloseTo(TILE_RATIO);
    expect(m.left).toBeCloseTo(0);
    expect(tileMatrix({ w: 100, h: 10, n: 4, names: 128, strip: 18 }).width).toBe(0);
  });

  it('centres a matrix narrower than its tile', () => {
    const m = tileMatrix({ w: 700, h: 300, n: 4, names: 128, strip: 18 });
    expect(m.height).toBeCloseTo(282);
    expect(m.left * 2 + m.width + 128).toBeCloseTo(700);
    expect(m.left).toBeGreaterThan(0);
  });

  it('is written as the CSS the grid and the tile use', () => {
    expect(muRow('var(--rows)', 'var(--b)', 'var(--s)', 'var(--m)', 'var(--n)', 32, 90, 'var(--x)')).toBe(
      'min(var(--rows) / 2, var(--rows) * tan(atan2(var(--b), var(--b) + 1.51 * var(--s))), var(--x) * min(1, tan(atan2(var(--b), 1.51 * var(--s)))), (var(--m) - 32px - var(--n)) / 1.3 + 90px)',
    );
    expect(tileHeight('100cqw - 9px', '100cqh - 18px')).toBe('min(100cqh - 18px, (100cqw - 9px) / 1.3)');
    const src = readFileSync(new URL('../components/StatsSections.tsx', import.meta.url), 'utf8');
    expect(src).toContain("'--mu-col': muColumn(");
    expect(src).toContain("'--row2': muRow(");
    expect(src.match(/grid-cols-\[minmax\(0,1fr\)_var\(--mu-col\)\]/g)?.length).toBe(2);
    const h2h = readFileSync(new URL('../components/HeadToHead.tsx', import.meta.url), 'utf8');
    expect(h2h).toContain('tileHeight(`100cqw - ${namesW}`, `100cqh - ${strip}px`)');
    expect(h2h).toContain('matrixWidth(`100cqw - ${namesW}`, Mh, TILE_RATIO)');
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

describe('what a Matchups tile cell shows', () => {
  const at = (cellW: number, cellH: number, z = 1) => tileFigures({ cellW: cellW * z, cellH: cellH * z, px: TYPE.body * z, line: TYPE.body * 1.5 * z });
  const SCREENS = { '1280x720': [40, 31, 0.7796], '1440x790': [40, 31, 0.85], '1440x900': [46, 35, 0.8967] };

  it('shows the body-size figure only with 3 screen px of air each side and 1.6 lines of height', () => {
    const fig = figureEms(SAMPLE) * TYPE.body * 1.05;
    expect(TILE_AIR).toBe(3);
    expect(TILE_LINES).toBe(1.6);
    expect(at(fig + 6, 34)).toBe(true);
    expect(at(fig + 5.9, 34)).toBe(false);
    expect(at(80, TILE_LINES * 21)).toBe(true);
    expect(at(80, TILE_LINES * 21 - 0.1)).toBe(false);
  });

  it('weighs the air in screen pixels, so a zoomed-out tile needs a little more room', () => {
    const fig = figureEms(SAMPLE) * TYPE.body * 1.05;
    expect(at(fig + 6, 34, 1)).toBe(true);
    expect(at(fig + 6, 34, 0.8)).toBe(false);
    expect(at(fig + 6 / 0.8, 34, 0.8)).toBe(true);
  });

  it('draws colour only where 9 rows leave cells 24 to 32 screen px tall: 1280x720, 1440x790 and 1440x900', () => {
    for (const [w, h, z] of Object.values(SCREENS)) expect(at(w, h, z)).toBe(false);
  });

  it('shows figures in the 50 by 39 screen px cells of 1728x1117', () => {
    expect(at(47, 36, 1.0761)).toBe(true);
    expect(at(47, 33, 1.0761)).toBe(false);
    expect(at(43, 36, 1.0761)).toBe(false);
  });

  it('decides from the cell alone, the same for every figure a cell could show', () => {
    expect(tileFigures.length).toBe(1);
    expect(figureEms(SAMPLE)).toBeGreaterThanOrEqual(figureEms('+999'));
    expect(figureEms(SAMPLE)).toBeGreaterThanOrEqual(figureEms('−9.9k'));
  });
});
