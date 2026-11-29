import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DESK } from './layout';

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
      if (f.endsWith('layout.ts') || /^\s*\/\//.test(l) || (f.endsWith('.css') && /^@(custom-variant|media)/.test(l) && l.includes(DESK))) return false;
      return /\b76[78]px\b|innerWidth\s*[<>]=?\s*\d|\(m(ax|in)-width:\s*\d/.test(l);
    })).toEqual([]);
  });

  it('writes no seat, table or card size out in the components that draw them', () => {
    const literals = /w-\[200px\] h-\[128px\]|"h-\[128px\]|\* 200\b|width: 200, height: 128|\b1000 \/ grid|['"`]w-7 h-10|['"`]w-10 h-14|TABLE_W = 1000|TABLE_H = 514|\{ w: 28, h: 40 \}, \{ w: 40, h: 56 \}/;
    const files = ['components/PokerTable.tsx', 'components/TableMotion.tsx', 'components/TablesOverview.tsx', 'app/page.tsx', 'lib/tableSwitches.ts', 'lib/tables.ts'];
    expect(files.flatMap(f => readFileSync(join(SRC, f), 'utf8').split('\n').flatMap((l, i) => (!/^\s*(\/\/|\{\/\*)/.test(l) && literals.test(l) ? [`${f}:${i + 1}`] : [])))).toEqual([]);
  });
});
