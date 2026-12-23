import { roundAway, signed } from '@/lib/format';
import type { Metric } from '@/lib/series';
import { chips } from '@/lib/stats';

export const wholeNumber = (value: number) => chips(roundAway(value));

export type Units = { title: string; name: string; text: (value: number) => string };
export const unitsOf = (metric: Metric): Units =>
  (metric === 'bb100' ? { title: 'bb/100', name: 'bb/100', text: value => signed(value) } : { title: 'Chips won', name: metric, text: wholeNumber });
