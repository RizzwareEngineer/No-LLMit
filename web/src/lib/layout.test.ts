import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DESK, PHONE } from './layout';
import { SPACE } from './spacing';
import { MUTED_RGBA, TEXT_RGB } from './tokens';
import { TYPE } from './type';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

describe('the phone/desktop switch', () => {
  it("is layout.ts's DESK and PHONE in globals.css: as md and max-md, and in every plain media query on the window's width", () => {
    expect(css.includes(`@custom-variant md (@media ${DESK});`), 'md').toBe(true);
    expect(css.includes(`@custom-variant max-md (@media ${PHONE});`), 'max-md').toBe(true);
    const qs = [...css.matchAll(/^@media ([^{\n]*\bwidth\b[^{\n]*)\{/gm)].map(m => m[1].trim());
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect([DESK, PHONE], q).toContain(q);
  });
});

describe('the tokens globals.css spells by hand', () => {
  it('are the spacing steps, type sizes, text colour and muted colour of the TypeScript, value for value', () => {
    const value = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1].trim();
    const px = (scale: Record<string, number>, prefix: string) => Object.keys(scale).map(k => [k, value(`${prefix}-${k}`)]);
    expect(px(SPACE, 'spacing')).toEqual(Object.entries(SPACE).map(([k, v]) => [k, `${v}px`]));
    expect(px(TYPE, 'text')).toEqual(Object.entries(TYPE).map(([k, v]) => [k, `${v}px`]));
    expect([value('ink'), value('muted')]).toEqual([TEXT_RGB, MUTED_RGBA]);
  });
});
