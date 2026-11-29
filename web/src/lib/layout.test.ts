import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AT_LEAST, COLUMN, DESK, PHONE, PICTURE_ARGS, PICTURE_H, PICTURE_SCRIPT, PICTURE_W, columnOf, pageColumn } from './layout';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

describe('the phone/desktop switch', () => {
  it("is redefined in globals.css as md and max-md from layout.ts's DESK and PHONE", () => {
    expect(css.includes(`@custom-variant md (@media ${DESK});`), 'md').toBe(true);
    expect(css.includes(`@custom-variant max-md (@media ${PHONE});`), 'max-md').toBe(true);
  });

  it("is DESK or PHONE in every plain media query on the window's width in globals.css", () => {
    const qs = [...css.matchAll(/^@media ([^{\n]*\bwidth\b[^{\n]*)\{/gm)].map(m => m[1].trim());
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect([DESK, PHONE], q).toContain(q);
  });

  it("redefines sm, lg, xl and max-xl in globals.css as layout.ts's AT_LEAST", () => {
    for (const [v, w] of [['sm', '40rem'], ['lg', '64rem'], ['xl', '80rem']]) expect(css.includes(`@custom-variant ${v} (@media ${AT_LEAST(w)});`), v).toBe(true);
    expect(css.includes(`@custom-variant max-xl (@media not all and (${AT_LEAST('80rem')}));`), 'max-xl').toBe(true);
  });
});

describe('the page column', () => {
  const windows = [[1280, 720], [1440, 790], [1440, 900], [1728, 1117], [1920, 1080], [2560, 1080], [1000, 900]];
  const kOf = (w: number, h: number) => Math.min(w / PICTURE_W, h / PICTURE_H);

  it('leaves the same margin on both sides of the window', () => {
    for (const [w, h] of windows) {
      const c = columnOf(w, kOf(w, h));
      expect(c.left).toBeCloseTo(w - c.right, 9);
      expect(c.right - c.left).toBeCloseTo(c.width, 9);
    }
  });

  it('keeps at least the page gutter on each side and is never wider than its maximum, both scaled with the picture', () => {
    for (const [w, h] of windows) {
      const k = kOf(w, h), c = columnOf(w, k);
      expect(c.left).toBeGreaterThanOrEqual(COLUMN.gutter * k - 1e-9);
      expect(c.width).toBeLessThanOrEqual(COLUMN.max * k + 1e-9);
    }
  });

  it('is the window less its gutters where the window is narrow, and its maximum where it is wide', () => {
    const k = 1;
    expect(columnOf(COLUMN.max, k).width).toBeCloseTo(COLUMN.max - 2 * COLUMN.gutter, 9);
    expect(columnOf(COLUMN.max * 2, k).width).toBe(COLUMN.max);
  });

  it('grows with the picture: the same window shape at twice the scale gives a column twice as wide', () => {
    for (const [w, h] of windows) expect(columnOf(2 * w, kOf(2 * w, 2 * h)).width).toBeCloseTo(2 * columnOf(w, kOf(w, h)).width, 9);
  });

  it('is what the page script sets: the same function and numbers', () => {
    expect(PICTURE_SCRIPT.includes(String(pageColumn))).toBe(true);
    expect(PICTURE_ARGS.endsWith(`${COLUMN.max},${COLUMN.gutter}`)).toBe(true);
  });
});
