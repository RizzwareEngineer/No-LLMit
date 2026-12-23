import { existsSync, readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { MODELS, family, logoFile, modelColor, openWeights, seatTag, shortName } from './families';
import type { WhyExamples } from '@/components/about/whyReplay';

const inWeb = (path: string) => new URL(`../../${path}`, import.meta.url);
const fromWeb = (path: string) => readFileSync(inWeb(path));

type SavedHand = { seats: { name: string }[] };
const exampleHands = JSON.parse(fromWeb('public/why-hands.json').toString()) as WhyExamples;

const savedNames: Record<string, string[]> = {
  'public/why-hands.json': Object.values(exampleHands.hands).flatMap(rows => rows.flatMap(r => r.state.players.map(p => p.name))),
  'tests/fixture/snapshot.jsonl.br': brotliDecompressSync(fromWeb('tests/fixture/snapshot.jsonl.br')).toString()
    .split('\n').filter(Boolean).flatMap(line => (JSON.parse(line) as SavedHand).seats.map(s => s.name)),
  'tests/fixture/prepare.ts': [...fromWeb('tests/fixture/prepare.ts').toString().matchAll(/RETIRED_NAME = '"([^"]+)"'/g)].map(m => m[1]),
};

describe('a model name in the saved hands', () => {
  it.each(Object.entries(savedNames))('has a row in the model table: %s', (_, names) => {
    expect(names.length).toBeGreaterThan(0);
    expect([...new Set(names)].filter(n => !Object.hasOwn(MODELS, n))).toEqual([]);
  });
});

describe("a model's row", () => {
  const names = Object.keys(MODELS);

  it('has a shorter form for every name with a version number or of three words or more', () => {
    for (const n of names.filter(n => / V?\d+(\.\d+)+( |$)| V\d+( |$)/.test(n) || n.split(' ').length >= 3)) expect(shortName(n).length, n).toBeLessThan(n.length);
  });

  it("tells the phone seat's labels apart", () => {
    expect(new Set(names.map(seatTag)).size, names.map(seatTag).join(', ')).toBe(names.length);
  });

  it('names a logo file in web/public', () => {
    expect(names.filter(n => !existsSync(inWeb(`public${logoFile(n)}`)))).toEqual([]);
  });
});

describe('a name without a row', () => {
  it('shows in full everywhere', () => {
    expect([shortName('Nobody 3.5 9B'), seatTag('Nobody 3.5 9B')]).toEqual(['Nobody 3.5 9B', 'Nobody 3.5 9B']);
  });

  it.each(['Nobody 9B', 'gpt-oss 20b', 'constructor', '__proto__'])('is closed, of another maker, without a logo and grey: %s', name => {
    expect([family(name), openWeights(name), logoFile(name), modelColor(name)]).toEqual(['Other', false, null, 'rgb(120, 119, 116)']);
  });
});
