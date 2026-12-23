import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONTROL } from './controls';
import { DESK, PHONE } from './layout';
import { SPACE } from './spacing';
import { BAR_H } from './stageFit';
import { TYPE } from './type';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

describe('the phone/desktop switch', () => {
  it("is layout.ts's DESK and PHONE as md and max-md in globals.css, and no other media query there names a width", () => {
    expect(css.includes(`@custom-variant md (@media ${DESK});`), 'md').toBe(true);
    expect(css.includes(`@custom-variant max-md (@media ${PHONE});`), 'max-md').toBe(true);
    expect(css.replace(/^@custom-variant .*$/gm, '').match(/@media\b[^{;]*\bwidth\b[^{;]*/g)).toBeNull();
  });
});

describe('the tokens globals.css spells by hand', () => {
  it('are the spacing steps, type sizes, heights of the controls and the bar, text colour and muted colour of the TypeScript, value for value', () => {
    const value = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1].trim();
    const px = (scale: Record<string, number>, prefix: string) => Object.keys(scale).map(k => [k, value(`${prefix}-${k}`)]);
    expect(px(SPACE, 'spacing')).toEqual(Object.entries(SPACE).map(([k, v]) => [k, `${v}px`]));
    expect(px(TYPE, 'text')).toEqual(Object.entries(TYPE).map(([k, v]) => [k, `${v}px`]));
    const heights = { 'ctl-sm': CONTROL.sm.h, ctl: CONTROL.md.h, 'ctl-lg': CONTROL.lg.h, bar: BAR_H };
    expect(px(heights, 'spacing')).toEqual(Object.entries(heights).map(([k, v]) => [k, `${v}px`]));
    expect([value('color-ink'), value('color-muted')]).toEqual(['rgb(55, 53, 47)', 'rgba(55, 53, 47, 0.72)']);
  });
});
