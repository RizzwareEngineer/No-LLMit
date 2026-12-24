import { family, openWeights } from '@/lib/families';
import type { Metric } from './series';
import type { ModelStats } from '@/lib/stats';
import type { Line } from './lines';

export type Filters = {
  metric: Exclude<Metric, 'bb'>;
  hands: number;
  allInEv: boolean;
  lineup: 'seated' | 'all';
  license: 'all' | 'open' | 'closed';
  top: number;
  families: string[];
};
export const DEFAULTS: Filters = { metric: 'bb100', hands: 0, allInEv: false, lineup: 'seated', license: 'all', top: 0, families: [] };
export const RANGES = [{ label: 'Last 100', value: 100 }, { label: 'Last 1,000', value: 1000 }, { label: 'All', value: 0 }];

type Field = { seated: ModelStats[]; everyone: ModelStats[] };
const poolOf = ({ lineup }: Filters, { seated, everyone }: Field) => (lineup === 'all' && everyone.length ? everyone : seated);

export function listModels(filters: Filters, field: Field, lines: Map<string, Line>): ModelStats[] {
  const { license, families, top } = filters;
  const last = (m: ModelStats) => lines.get(m.name)!.at(-1)![1];
  return poolOf(filters, field)
    .filter(m => (license === 'all' || openWeights(m.name) === (license === 'open')) && (!families.length || families.includes(family(m.name))))
    .filter(m => lines.get(m.name)!.length)
    .sort((a, b) => last(b) - last(a))
    .slice(0, top || undefined);
}

export function familyChoices(filters: Filters, field: Field) {
  const inPool = new Set(poolOf(filters, field).map(m => family(m.name)));
  return [...new Set([...field.everyone, ...field.seated].map(m => family(m.name)))].sort()
    .map(name => ({ name, on: filters.families.includes(name), disabled: !inPool.has(name) && !filters.families.includes(name) }));
}

export const toggled = (names: string[], name: string) => (names.includes(name) ? names.filter(n => n !== name) : [...names, name]);

const WORDS: Record<Exclude<keyof Filters, 'metric' | 'allInEv'>, (filters: Filters) => string | false | undefined> = {
  lineup: f => f.lineup === 'all' && 'All models',
  license: f => f.license !== 'all' && (f.license === 'open' ? 'Open weights' : 'Proprietary'),
  families: f => f.families.join(', '),
  top: f => f.top > 0 && `Top ${f.top}`,
  hands: f => f.hands > 0 && RANGES.find(r => r.value === f.hands)?.label,
};
export const choiceText = (filters: Filters) => Object.values(WORDS).map(words => words(filters)).filter(Boolean).join(' · ');

export const wholeText = (filters: Filters) =>
  [filters.metric === 'bb100' ? 'bb/100' : 'Chips', choiceText(filters) || 'Seated now, every hand', filters.allInEv && 'All-in EV'].filter(Boolean).join(' · ');

export const choiceCount = (filters: Filters) =>
  (Object.keys(DEFAULTS) as (keyof Filters)[]).filter(key => String(filters[key]) !== String(DEFAULTS[key])).length;
