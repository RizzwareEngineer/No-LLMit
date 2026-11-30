import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AT_LEAST, COLUMN, DESK, FIT, FIT_ARGS, PHONE, PICTURE_ARGS, PICTURE_H, PICTURE_SCRIPT, PICTURE_W, capOf, columnOf, fitPicture, pageColumn, stageBox, stageOf } from './layout';
import { CHROME, STAGE, stageScale } from './stageFit';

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

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the page column', () => {
  const windows = [[1280, 720], [1440, 790], [1440, 900], [1728, 1117], [1920, 1080], [2560, 1080], [1000, 900], [1366, 640], [2560, 1440], [1024, 1366]];
  const kOf = (w: number, h: number) => Math.min(w / PICTURE_W, h / PICTURE_H);

  it("has the stage's left and right edges at every window size", () => {
    for (const [w, h] of windows) {
      const k = kOf(w, h), s = stageOf(w, h, k), c = columnOf(w, h, k);
      expect(c.left, `${w}x${h}`).toBeCloseTo(s.left, 9);
      expect(c.right, `${w}x${h}`).toBeCloseTo(s.right, 9);
      expect(c.width, `${w}x${h}`).toBeCloseTo(s.right - s.left, 9);
    }
  });

  it('leaves the same margin on both sides of the window', () => {
    for (const [w, h] of windows) {
      const c = columnOf(w, h, kOf(w, h));
      expect(c.left).toBeCloseTo(w - c.right, 9);
    }
  });

  it('is never wider than the old capped column', () => {
    for (const [w, h] of windows) {
      const k = kOf(w, h);
      expect(columnOf(w, h, k).width).toBeLessThanOrEqual(capOf(w, k).width + 1e-9);
      expect(capOf(w, k).width).toBeLessThanOrEqual(COLUMN.max * k + 1e-9);
      expect(capOf(w, k).left).toBeGreaterThanOrEqual(COLUMN.gutter * k - 1e-9);
    }
  });

  it('is the capped column where the window is tall enough for the widest stage', () => {
    for (const [w] of windows) {
      const k = w / PICTURE_W;
      const gap = capOf(w, k).width - columnOf(w, 4 * w, k).width;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual((STAGE.w * 0.001 + 0.5) * k);
    }
  });

  it("is set by the window's height in a short window: the stage and its header and footer fill the height", () => {
    for (const [w, h] of [[1280, 720], [1440, 790], [1366, 640]]) {
      const k = kOf(w, h), s = stageOf(w, h, k);
      expect(s.width).toBeLessThan(capOf(w, k).width);
      const used = (STAGE.h * s.zoom + CHROME) * k;
      expect(used).toBeLessThanOrEqual(h + 1e-9);
      expect(used).toBeGreaterThan(h - STAGE.h * 0.001 * k - 1);
    }
  });

  it('narrows to leave the offline bar its room', () => {
    for (const [w, h] of [[1280, 720], [1440, 790]]) {
      const k = kOf(w, h);
      expect(columnOf(w, h, k, false, 40).width).toBeLessThan(columnOf(w, h, k).width);
    }
  });

  it('is the capped column on a phone', () => {
    for (const [w, h] of [[390, 844], [430, 932]]) expect(columnOf(w, h, 1, true)).toEqual(capOf(w, 1));
  });

  it('grows with the picture: the same window shape at twice the scale gives a column twice as wide', () => {
    for (const [w, h] of windows) expect(columnOf(2 * w, 2 * h, kOf(2 * w, 2 * h)).width).toBeCloseTo(2 * columnOf(w, h, kOf(w, h)).width, 9);
  });

  it('is what the page scripts set: the same functions and numbers', () => {
    for (const fn of [stageBox, stageScale, pageColumn]) {
      expect(PICTURE_ARGS.includes(String(fn))).toBe(true);
      expect(FIT_ARGS.includes(String(fn))).toBe(true);
    }
    expect(PICTURE_ARGS.endsWith(JSON.stringify(FIT))).toBe(true);
    expect(FIT_ARGS.endsWith(JSON.stringify(FIT))).toBe(true);
    expect(PICTURE_SCRIPT.includes(String(fitPicture))).toBe(true);
    expect(FIT).toEqual({ max: COLUMN.max, gutter: COLUMN.gutter, sw: STAGE.w, sh: STAGE.h, chrome: CHROME });
  });

  it('is the width the top bar, the Stats tiles and cards and the About screen are given', () => {
    expect(source('../components/StickyBar.tsx')).toMatch(/max-w-\[calc\(var\(--col-w,\d+px\)\/var\(--k,1\)\)\]/);
    expect(source('../components/About.tsx')).toMatch(/max-w-\[calc\(var\(--col-w,\d+px\)\/var\(--k,1\)\)\]/);
    const stats = source('../components/StatsSections.tsx');
    expect(stats).toMatch(/'--block-w': 'calc\(var\(--col-w, \d+px\) \/ var\(--k, 1\)\)'/);
    expect(stats).toMatch(/'--block-w': 'calc\(var\(--col-w, \d+px\) \/ var\(--sz, 1\)\)'/);
  });
});
