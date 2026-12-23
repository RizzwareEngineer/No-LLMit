import { type Metric, band, series } from './series';
import { type ModelStats, ciHalf } from '@/lib/stats';
import { type Timeline, onTable, playedAt, sampleAt } from '@/components/replay/timeline';

export type Line = [hand: number, value: number][];
export type Span = [from: number, to: number];
export type Whole = { won: Map<string, Line>; allInEv: Map<string, Line> };

const SAMPLES = 160;
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export type Scale = { metric: Metric; bigBlind: number; timeline: Timeline | null };

export function linesOf(models: ModelStats[], { metric, bigBlind, timeline }: Scale, allInEv: boolean) {
  return new Map(models.map(m => {
    const line = series(m, metric, bigBlind, allInEv);
    return [m.name, timeline ? onTable(timeline, m.name, line, m.hands) : line];
  }));
}

export function settledHands(models: ModelStats[], { metric, timeline }: Scale, settledFrom: number) {
  const settledAt = (m: ModelStats) => (timeline ? onTable(timeline, m.name, [[settledFrom, 0]], m.hands)[0]?.[0] ?? Infinity : settledFrom);
  return new Map(models.map(m => [m.name, metric === 'bb100' ? settledAt(m) : -Infinity]));
}

export function withBand(m: ModelStats, line: Line, { metric, bigBlind, timeline }: Scale): [hand: number, value: number, half: number][] {
  return line.map(([hand, value]) => {
    const played = timeline ? playedAt(timeline, m.name, hand) : hand;
    return [hand, value, metric === 'bb100' ? (ciHalf(m) ?? 0) * Math.sqrt(m.hands / Math.max(played, 1)) : band(m, played) * bigBlind];
  });
}

export const reaches = (line: Line, [from, to]: Span) => line.length > 0 && line[0][0] <= to && line.at(-1)![0] >= from;

export function trace(line: Line, [from, to]: Span, end = Infinity, next = line, mix = 1): Line {
  if (!line.length) return [];
  const goal = next.length ? next : line;
  const first = Math.max(from, lerp(line[0][0], goal[0][0], mix));
  const last = Math.min(to, lerp(line.at(-1)![0], goal.at(-1)![0], mix), end);
  if (!(last >= first)) return [];
  const step = (to - from) / (SAMPLES - 1) || 1;
  const hands = [first];
  for (let i = Math.floor(first / step) + 1; i * step < last; i++) hands.push(i * step);
  if (last > first) hands.push(last);
  const now = sampleAt(line, hands);
  const then = goal === line ? now : sampleAt(goal, hands);
  return hands.map((hand, i) => [hand, lerp(now[i], then[i], mix)]);
}

export const valueAt = (line: Line, hand: number) => (!line.length || hand < line[0][0] ? null : sampleAt(line, [hand])[0]);
