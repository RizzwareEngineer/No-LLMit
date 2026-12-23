import { describe, expect, it } from 'vitest';
import type { ModelStats } from '@/lib/stats';
import { DEFAULTS, choiceCount, choiceText, familyChoices, listModels, toggled, wholeText } from './filters';

const named = (...names: string[]) => names.map(name => ({ name }) as ModelStats);
const seated = named('GPT-OSS 20B', 'Claude Haiku 5.5', 'Gemma 3 12B'), everyone = [...seated, ...named('Phi-4', 'Qwen 3.7 Flash')];
const field = { seated, everyone };
const lines = new Map<string, [number, number][]>([['GPT-OSS 20B', [[9, 1]]], ['Claude Haiku 5.5', [[9, 5]]], ['Gemma 3 12B', []], ['Phi-4', [[9, 3]]], ['Qwen 3.7 Flash', [[9, -4]]]]);
const list = (filters: Partial<typeof DEFAULTS>, of = field) => listModels({ ...DEFAULTS, ...filters }, of, lines).map(m => m.name);

describe('listModels', () => {
  it('lists the seated models that have played, the best first', () => {
    expect(list({})).toEqual(['Claude Haiku 5.5', 'GPT-OSS 20B']);
  });

  it('follows every filter', () => {
    expect(list({ lineup: 'all' })).toEqual(['Claude Haiku 5.5', 'Phi-4', 'GPT-OSS 20B', 'Qwen 3.7 Flash']);
    expect(list({ lineup: 'all', license: 'open' })).toEqual(['Phi-4', 'GPT-OSS 20B']);
    expect(list({ lineup: 'all', license: 'closed' })).toEqual(['Claude Haiku 5.5', 'Qwen 3.7 Flash']);
    expect(list({ lineup: 'all', top: 1 })).toEqual(['Claude Haiku 5.5']);
    expect(list({ lineup: 'all', families: ['OpenAI', 'Microsoft'] })).toEqual(['Phi-4', 'GPT-OSS 20B']);
  });

  it('stays with the seated models while the others are not known, and can be empty', () => {
    expect(list({ lineup: 'all' }, { seated: seated.slice(0, 1), everyone: [] })).toEqual(['GPT-OSS 20B']);
    expect(list({ families: ['Meta'] })).toEqual([]);
    expect(list({}, { seated: [], everyone: [] })).toEqual([]);
  });
});

describe('familyChoices', () => {
  it('offers each family once, by name, and switches off the ones without a model in the lineup', () => {
    expect(familyChoices(DEFAULTS, field)).toEqual([
      { name: 'Anthropic', on: false, disabled: false }, { name: 'Google', on: false, disabled: false },
      { name: 'Microsoft', on: false, disabled: true }, { name: 'OpenAI', on: false, disabled: false }, { name: 'Qwen', on: false, disabled: true },
    ]);
  });

  it('leaves a chosen family on, so that it can be taken away', () => {
    expect(familyChoices({ ...DEFAULTS, families: ['Qwen'] }, field).at(-1)).toEqual({ name: 'Qwen', on: true, disabled: false });
    expect(familyChoices(DEFAULTS, { seated: [], everyone: [] })).toEqual([]);
  });
});

describe('the words about the filters', () => {
  const every = { ...DEFAULTS, metric: 'chips', hands: 100, allInEv: true, lineup: 'all', license: 'open', top: 5, families: ['Meta', 'Qwen'] } as const;

  it('say nothing, or the usual, for the defaults', () => {
    expect([choiceText(DEFAULTS), wholeText(DEFAULTS), choiceCount(DEFAULTS)]).toEqual(['', 'bb/100 · Seated now, every hand', 0]);
  });

  it('name and count every change', () => {
    const filters = { ...every, families: [...every.families] };
    expect(choiceText(filters)).toBe('All models · Open weights · Meta, Qwen · Top 5 · Last 100');
    expect(wholeText(filters)).toBe('Chips · All models · Open weights · Meta, Qwen · Top 5 · Last 100 · All-in EV');
    expect(choiceCount(filters)).toBe(7);
  });
});

it('toggled puts a name in, and takes it out again', () => {
  expect(toggled(['A'], 'B')).toEqual(['A', 'B']);
  expect(toggled(['A', 'B'], 'A')).toEqual(['B']);
});
