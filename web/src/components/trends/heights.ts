import { robustRange } from '@/lib/series';
import type { Line, Span } from './lines';

const STIFFNESS = 3.5;
const FASTEST = 0.8;

type Spring = { at: Span; speed: Span; resting: boolean };
export const resting = (at: Span): Spring => ({ at: [...at], speed: [0, 0], resting: true });

export function springStep({ at, speed }: Spring, goal: Span, seconds: number): Spring {
  const height = Math.abs(goal[1] - goal[0]) || 1, furthest = FASTEST * Math.abs(at[1] - at[0]) * seconds, decay = Math.exp(-STIFFNESS * seconds);
  const ends = at.map((was, i) => {
    const off = was - goal[i], pull = (speed[i] + STIFFNESS * off) * seconds;
    const to = goal[i] + (off + pull) * decay;
    if (Math.abs(to - was) <= furthest) return { to, speed: (speed[i] - STIFFNESS * pull) * decay };
    const step = Math.sign(to - was) * furthest;
    return { to: was + step, speed: step / seconds };
  });
  if (ends.every((e, i) => Math.abs(e.to - goal[i]) <= height * 1e-4 && Math.abs(e.speed) <= height * 1e-3)) return resting(goal);
  return { at: [ends[0].to, ends[1].to], speed: [ends[0].speed, ends[1].speed], resting: false };
}

type Seen = { lines: Line[]; since: number; tips: number[]; keep: number[] };
type Later = { points: Line; now: number; handsPerSecond: number; notice: number };

export function heightRange({ lines, since, tips, keep }: Seen, later?: Later): Span {
  const recent = lines.flatMap(l => l.filter(([hand]) => hand >= since).map(([, value]) => value));
  const must = [...recent, ...tips, ...keep];
  const range = robustRange(recent, tips, must);
  if (!later) return range;
  const [low, high] = range;
  const due = later.points.filter(([hand, value]) => {
    if (value >= low && value <= high) return false;
    const growth = (Math.max(high, value) - Math.min(low, value)) / (high - low || 1);
    return (hand - later.now) / later.handsPerSecond <= Math.log(growth) / FASTEST + later.notice;
  });
  return due.length ? robustRange(recent, tips, [...must, ...due.map(([, value]) => value)]) : range;
}
