import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { nameForms } from './names';

const findUp = (path: string, from = dirname(fileURLToPath(import.meta.url))): string => {
  const here = join(from, path);
  if (existsSync(here)) return here;
  if (dirname(from) === from) throw new Error(`no ${path} above this test`);
  return findUp(path, dirname(from));
};

describe("a model name's shorter forms", () => {
  it("gives a name without a version number a shorter form too, as the default lineup's Cohere Command R7B", () => {
    expect(nameForms('Cohere Command R7B')).toEqual(['Cohere Command R7B', 'Command R7B']);
    expect(nameForms('Nemotron 3.5 Super')).toEqual(['Nemotron 3.5 Super', 'Nemotron Super']);
    expect(nameForms('Claude Haiku 5.5')).toEqual(['Claude Haiku 5.5', 'Claude Haiku']);
    expect(nameForms('Qwen3 235B A22B')).toEqual(['Qwen3 235B A22B', 'Qwen3 235B']);
    expect(nameForms('Phi-4')).toEqual(['Phi-4']);
    expect(nameForms('GPT-OSS 120B')).toEqual(['GPT-OSS 120B']);
    expect(nameForms('Llama 3.1 8B')).toEqual(['Llama 3.1 8B', 'Llama 8B']);
  });

  it('gives every roster name with a version number, or of three words or more, a form shorter than itself', () => {
    const registry = readFileSync(findUp('llm/registry.py'), 'utf8');
    const roster = [...registry.matchAll(/^\s+"([^"]+)": "[^"]+\/[^"]+",/gm)].map(m => m[1]);
    expect(roster.length).toBeGreaterThanOrEqual(9);
    for (const n of roster.filter(n => / V?\d+(\.\d+)+( |$)| V\d+( |$)/.test(n) || n.split(' ').length >= 3)) {
      const forms = nameForms(n);
      expect(forms.length, n).toBeGreaterThan(1);
      expect(forms.at(-1)!.length, n).toBeLessThan(n.length);
    }
  });
});
