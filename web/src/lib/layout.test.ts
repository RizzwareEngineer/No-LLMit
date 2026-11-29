import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DESK, PHONE } from './layout';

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
});
