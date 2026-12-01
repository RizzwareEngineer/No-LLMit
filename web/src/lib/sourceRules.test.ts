import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AT_LEAST, DESK } from './layout';
import { TAGLINE } from './copy';

const SRC = new URL('..', import.meta.url).pathname;
const sources = (match: RegExp): string[] => {
  const found: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (match.test(f) && !/\.test\.ts$/.test(f)) found.push(p);
    }
  };
  walk(SRC);
  return found;
};
const badLines = (match: RegExp, bad: (line: string, file: string) => boolean) =>
  sources(match).flatMap(p => readFileSync(p, 'utf8').split('\n').flatMap((l, i) => (bad(l, p) ? [`${p.slice(SRC.length)}:${i + 1}: ${l.trim().slice(0, 80)}`] : [])));

describe("the site's source", () => {
  it("formats no number in the browser's locale", () => {
    expect(badLines(/\.tsx?$/, l => /\.toLocaleString\(\s*(\)|undefined|\[)/.test(l) || /Intl\.NumberFormat\(\s*(\)|undefined|\[|(?!['"]en(-US)?['"]))/.test(l))).toEqual([]);
  });

  it('names the en-US locale on every NumberFlow', () => {
    expect(badLines(/\.tsx$/, l => /<NumberFlow\b/.test(l) && !/locales="en-US"/.test(l))).toEqual([]);
  });

  it('has no breakpoint at the tablet width and no width test of its own outside layout.ts', () => {
    expect(badLines(/\.(tsx?|css)$/, (l, f) => {
      if (f.endsWith('layout.ts') || /^\s*\/\//.test(l) || (f.endsWith('.css') && /^@(custom-variant|media)/.test(l) && (l.includes(DESK) || (/\b(sm|lg|xl) \(@media /.test(l) && ['40rem', '64rem', '80rem'].some(w => l.includes(AT_LEAST(w))))))) return false;
      return /\b76[78]px\b|innerWidth\s*[<>]=?\s*\d|\(m(ax|in)-width:\s*\d/.test(l);
    })).toEqual([]);
  });

  it('reads no IntersectionObserver batch by its first entry alone', () => {
    expect(badLines(/\.tsx?$/, l => /new IntersectionObserver\(\s*\(\s*\[/.test(l) || /IntersectionObserver\([^)]*\b\w+\[0\]/.test(l))).toEqual([]);
  });

  it("writes the site's one-liner only in copy.ts, and the old one nowhere", () => {
    expect(badLines(/\.tsx?$/, (l, f) => !f.endsWith('copy.ts') && (l.includes(TAGLINE) || /Spectate \(or play against\)/.test(l)))).toEqual([]);
  });
});
