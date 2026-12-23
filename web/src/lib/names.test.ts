import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { logoFile } from './families';
import { nameForms } from './names';
import { seatLabel } from '@/components/table/phonePlaces';

const findUp = (path: string, from = dirname(fileURLToPath(import.meta.url))): string => {
  const here = join(from, path);
  if (existsSync(here)) return here;
  if (dirname(from) === from) throw new Error(`no ${path} above this test`);
  return findUp(path, dirname(from));
};

const roster = [...readFileSync(findUp('llm/registry.py'), 'utf8').matchAll(/^\s+"([^"]+)": "[^"]+\/[^"]+",/gm)].map(m => m[1]);

describe("a model name's shorter forms", () => {
  it('gives every roster name with a version number, or of three words or more, a form shorter than itself', () => {
    expect(roster.length).toBeGreaterThanOrEqual(9);
    for (const n of roster.filter(n => / V?\d+(\.\d+)+( |$)| V\d+( |$)/.test(n) || n.split(' ').length >= 3)) {
      const forms = nameForms(n);
      expect(forms.length, n).toBeGreaterThan(1);
      expect(forms.at(-1)!.length, n).toBeLessThan(n.length);
    }
  });
});

describe("a phone seat's label", () => {
  it('tells every roster model apart', () => {
    const labels = roster.map(seatLabel);
    expect(new Set(labels).size, labels.join(', ')).toBe(roster.length);
  });
});

describe("a roster model's logo", () => {
  it('finds a family row and a logo file for every roster model', () => {
    const pub = dirname(findUp('web/public/logos'));
    const missing = roster.filter(n => { const f = logoFile(n); return !f || !existsSync(join(pub, f)); });
    expect(missing, 'each needs a row in web/src/lib/families.ts and its logo in web/public/logos').toEqual([]);
  });
});
