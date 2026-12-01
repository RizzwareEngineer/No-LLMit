import { describe, expect, it } from 'vitest';
import { CENTRE, DPAD_CELL, DPAD_VARS, dpadCell, dpadTopCss, DPAD_DIRS, DPAD_INK, contrast, dpadBox, dpadLabelOf, dpadLabels, dpadOf, dpadOn, dpadTop, noTableName } from './dpad';
import { HEAD } from './stageFit';
import { gridOf } from './tableGrid';

const nine = ['1-2-100bb', '1-2-200bb', '1-2-500bb', '5-10-100bb', '5-10-200bb', '5-10-500bb', '25-50-100bb', '25-50-200bb', '25-50-500bb'];
const rows = [['1-2-100bb', '1-2-200bb', '1-2-500bb'], ['5-10-100bb', '5-10-200bb', '5-10-500bb'], ['25-50-100bb', '25-50-200bb', '25-50-500bb']];
const targets = (r: string[][], k: string | null) => Object.fromEntries(dpadOf(r, k).map(t => [t.dir, t.key]));

describe("the d-pad's four arrows", () => {
  it('are always the same four, up, left, right and down, so the control keeps its shape', () => {
    for (const k of [...nine, null]) expect(dpadOf(rows, k).map(t => t.dir)).toEqual(['up', 'left', 'right', 'down']);
    expect(DPAD_DIRS).toEqual(['up', 'left', 'right', 'down']);
  });

  it('lead to all four grid neighbours from the middle of a 3 by 3 grid', () => {
    expect(targets(rows, '5-10-200bb')).toEqual({ up: '1-2-200bb', left: '5-10-100bb', right: '5-10-500bb', down: '25-50-200bb' });
  });

  it('are disabled where a corner table has no neighbour', () => {
    expect(targets(rows, '1-2-100bb')).toEqual({ up: null, left: null, right: '1-2-200bb', down: '5-10-100bb' });
    expect(targets(rows, '25-50-500bb')).toEqual({ up: '5-10-500bb', left: '25-50-200bb', right: null, down: null });
  });

  it('are disabled along an edge only in the direction off the grid', () => {
    expect(targets(rows, '1-2-200bb')).toEqual({ up: null, left: '1-2-100bb', right: '1-2-500bb', down: '5-10-200bb' });
    expect(targets(rows, '5-10-100bb')).toEqual({ up: '1-2-100bb', left: null, right: '5-10-200bb', down: '25-50-100bb' });
  });

  it('follow the grid the overview draws, by stakes then depth', () => {
    const g = gridOf([...nine].reverse(), 1400, 600);
    expect(g.rows).toEqual(rows);
    expect(targets(g.rows, '5-10-200bb')).toEqual({ up: '1-2-200bb', left: '5-10-100bb', right: '5-10-500bb', down: '25-50-200bb' });
  });

  it('go to the nearest table of a shorter row above or below', () => {
    const uneven = [['1-2-100bb', '1-2-200bb'], ['5-10-100bb', '5-10-200bb', '5-10-500bb']];
    expect(targets(uneven, '5-10-200bb')).toEqual({ up: '1-2-100bb', left: '5-10-100bb', right: '5-10-500bb', down: null });
    expect(targets(uneven, '1-2-200bb').down).toBe('5-10-200bb');
  });

  it('are all disabled with no grid yet, no table shown, or a single table', () => {
    for (const t of [targets(rows, null), Object.fromEntries(dpadOf(null, '5-10-200bb').map(t => [t.dir, t.key])), targets([['5-10-200bb']], '5-10-200bb')])
      expect(t).toEqual({ up: null, left: null, right: null, down: null });
  });

  it('name a disabled arrow by the direction it has no table in', () => {
    expect(DPAD_DIRS.map(noTableName)).toEqual(['No table above', 'No table to the left', 'No table to the right', 'No table below']);
  });
});

describe("the d-pad's centre and its label", () => {
  const arrows = [{ dir: 'up' as const, label: '1/2 · 100 bb' }, { dir: 'left' as const, label: null }, { dir: 'right' as const, label: '100/200 · 100 bb' }, { dir: 'down' as const, label: null }];

  it('shows on a single table, the landing included, only when the engine has more than one table', () => {
    expect(dpadOn(4, true)).toBe(true);
    expect(dpadOn(2, true)).toBe(true);
    expect(dpadOn(1, true)).toBe(false);
    expect(dpadOn(0, true)).toBe(false);
    expect(dpadOn(4, false), 'not on the overview').toBe(false);
  });

  it('names its centre All tables, beside the d-pad while the centre is hot', () => {
    expect(CENTRE).toBe('All tables');
    expect(dpadLabelOf(arrows, 'centre')).toBe('All tables');
  });

  it('names the table an arrow leads to while it is hot, and nothing for a dimmed arrow or nothing hot', () => {
    expect(dpadLabelOf(arrows, 'right')).toBe('100/200 · 100 bb');
    expect(dpadLabelOf(arrows, 'left')).toBeNull();
    expect(dpadLabelOf(arrows, null)).toBeNull();
  });

  it('reserves room for every label it can show, the centre first, each once', () => {
    expect(dpadLabels(arrows)).toEqual(['All tables', '1/2 · 100 bb', '100/200 · 100 bb']);
    expect(dpadLabels([{ label: 'a' }, { label: 'a' }, { label: null }])).toEqual(['All tables', 'a']);
  });
});

describe("the d-pad's size and ink", () => {
  it('gives every button a hit area of at least 28 by 28 and stays within about 96 by 96', () => {
    expect(DPAD_CELL).toBeGreaterThanOrEqual(28);
    const box = dpadBox();
    expect(box.w).toBeLessThanOrEqual(96);
    expect(box.h).toBeLessThanOrEqual(96);
  });

  it('keeps 28 screen pixels per button when the page is zoomed out to fit a small window', () => {
    for (const zoom of [0.75, 0.888, 1, 1.2]) {
      expect(dpadCell(zoom) * zoom).toBeGreaterThanOrEqual(DPAD_CELL - 1e-9);
      expect(dpadBox(dpadCell(zoom)).w * zoom).toBeLessThanOrEqual(Math.max(96, dpadBox().w * zoom));
    }
    expect(dpadCell(1.2)).toBe(DPAD_CELL);
    expect(DPAD_VARS['--dpad-cell']).toBe('max(28px, 28px / var(--zk, 1))');
    expect(dpadTopCss(80)).toBe('calc((80px - var(--dpad-box)) / 2)');
  });

  it('sits centred on the header band, so the band does not grow', () => {
    const band = HEAD.title + HEAD.gap + HEAD.status;
    const top = dpadTop(band, dpadBox().h);
    expect(top).toBeLessThanOrEqual(0);
    expect(-top).toBeLessThanOrEqual(HEAD.top / 2);
    expect(top * 2 + dpadBox().h).toBe(band);
  });

  it('draws enabled arrows at 4.5:1 or more on the control and disabled ones clearly fainter', () => {
    expect(contrast(DPAD_INK.on, DPAD_INK.face)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DPAD_INK.off, DPAD_INK.face)).toBeLessThan(2);
    expect(contrast('rgb(0, 0, 0)', 'rgb(255, 255, 255)')).toBeCloseTo(21, 5);
    expect(contrast('rgb(255, 255, 255)', 'rgb(255, 255, 255)')).toBeCloseTo(1, 5);
  });
});
