import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { family, logoFile, modelColor, openWeights } from './families';
import * as facts from './families';

const fromWeb = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));

type SavedHand = { seats: { name: string }[] };
const exampleHands: { hands: Record<string, { frames: { payload: { players?: { name: string }[] } | null }[] }> } =
  JSON.parse(fromWeb('public/example-hands.json').toString());

const savedNames: Record<string, string[]> = {
  'public/example-hands.json': Object.values(exampleHands.hands).flatMap(h => h.frames.flatMap(f => f.payload?.players?.map(s => s.name) ?? [])),
  'tests/fixture/snapshot.jsonl.br': brotliDecompressSync(fromWeb('tests/fixture/snapshot.jsonl.br')).toString()
    .split('\n').filter(Boolean).flatMap(line => (JSON.parse(line) as SavedHand).seats.map(s => s.name)),
  'tests/fixture/prepare.ts': [...fromWeb('tests/fixture/prepare.ts').toString().matchAll(/RETIRED_NAME = '"([^"]+)"'/g)].map(m => m[1]),
};

describe('a model name in the saved hands', () => {
  it.each(Object.entries(savedNames))('has a row in the model table: %s', (_, names) => {
    expect(names.length).toBeGreaterThan(0);
    expect([...new Set(names)].filter(n => !Object.hasOwn(facts.MODELS, n))).toEqual([]);
  });
});

describe('a name without a row', () => {
  it.each(['Nobody 9B', 'gpt-oss 20b', 'constructor', '__proto__'])('is closed, of another maker, without a logo and grey: %s', name => {
    expect([family(name), openWeights(name), logoFile(name), modelColor(name)]).toEqual(['Other', false, null, 'rgb(120, 119, 116)']);
  });
});
