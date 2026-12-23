import { figureEms, signed } from '@/lib/format';
import { band, series } from '@/components/trends/series';
import { type ModelStats, ciHalf } from '@/lib/stats';
import { niceTicks, tickText } from '@/components/trends/ticks';
import { TYPE } from '@/lib/type';

export type Point = [hand: number, value: number, half: number];
type Mark = { at: number; text: string; place: string };

const widthOf = (text: string) => figureEms(text) * TYPE.body;
const path = (points: [number, number][]) => points.map(([n, v], i) => `${i ? 'L' : 'M'}${n},${-v}`).join('');

export function curveOf(m: ModelStats) {
  const points = series(m, 'bb').map(([n, v]): Point => [n, v, band(m, n)]);
  if (!points.length) return null;
  const [first] = points[0], [end, last] = points.at(-1)!, width = end - first || 1;
  const low = Math.min(0, ...points.map(([, v, half]) => v - half)), high = Math.max(0, ...points.map(([, v, half]) => v + half));
  const air = (high - low) * 0.06 || 1, bottom = low - air, top = high + air;
  const across = (n: number) => `${((n - first) / width) * 100}%`, down = (v: number) => `${((top - v) / (top - bottom)) * 100}%`;
  const marks = (ticks: number[], from: number, to: number, place: (at: number) => string): Mark[] =>
    ticks.filter(t => t >= from && t <= to).map(at => ({ at, text: tickText(at), place: place(at) }));
  const values = marks(niceTicks(bottom, top, 8), bottom, top, down), hands = marks(niceTicks(first, end, 4, true), first, end, across);
  return {
    points, values, hands,
    last: { value: last, text: signed(last), place: down(last) },
    margins: { marginLeft: Math.max(...values.map(v => widthOf(v.text))) + 10, marginRight: Math.max(widthOf(signed(last)) + 12, widthOf(tickText(end)) / 2) },
    viewBox: `${first} ${-top} ${width} ${top - bottom}`,
    line: path(points.map(([n, v]) => [n, v])),
    shade: ciHalf(m) === null ? null : `${path(points.map(([n, v, half]) => [n, v + half]))}${path(points.map(([n, v, half]): [number, number] => [n, v - half]).reverse()).replace('M', 'L')}Z`,
  };
}
