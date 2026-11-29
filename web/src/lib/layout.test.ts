import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AT_LEAST, DESK, PHONE } from './layout';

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
