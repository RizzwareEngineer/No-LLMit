import { PLAY_MS } from '@/components/replay/replay';
import { replayStep } from '@/components/replay/replayPlayer';
import { fitFrom, robustRange } from './series';
import type { ModelStats } from '@/lib/stats';
import type { Timeline } from '@/components/replay/timeline';
import type { Drawn, Scene } from './glide';
import { heightRange } from './heights';
import { type Line, type Scale, type Span, type Whole, lerp, trace, withBand } from './lines';

export type View = {
  scene: Scene;
  hands: Span;
  now: number;
  window: Span;
  from: Span;
  to: Span;
  mix: number;
  zoomed: boolean;
  lines: Drawn[];
  allInEv: Drawn[];
  allInEvOn: boolean;
  whole: Whole;
  settledAt: Map<string, number>;
};
export type Band = { name: string; points: ReturnType<typeof withBand> };
export type Picture = View & { heights: Span; band: Band | null };

const LOOK_AHEAD_SECONDS = 8;
const NOTICE_SECONDS = 1.2, LAG_SECONDS = 4;

type ReplayPace = { now: number; last: number; handsPerSecond: number; notice: number };
export function replayPace({ hands }: Timeline, progress: number): ReplayPace {
  const drawnEvery = (replayStep() * PLAY_MS) / 1000;
  return { now: progress * hands, last: hands, handsPerSecond: (1000 / PLAY_MS) * hands, notice: NOTICE_SECONDS + LAG_SECONDS * Math.min(1, drawnEvery) };
}

const valuesOf = (lines: Line[]) => lines.flatMap(line => line.map(([, value]) => value));

const settled = ({ settledAt }: Pick<View, 'settledAt'>, name: string, line: Line): Line => {
  const from = settledAt.get(name) ?? Infinity;
  return line.filter(([hand]) => hand >= from);
};

export function rangeInView(view: View, everyHand: boolean, replay: ReplayPace | null): Span {
  const { scene, hands, now, window, to, mix, zoomed, whole } = view;
  const traced = (span: Span) => [...scene.lines].map(([name, line]) => settled(view, name, trace(line, span)));
  const drawn = (lines: Drawn[], shown: Map<string, Line>) => lines.filter(l => shown.has(l.name)).map(l => settled(view, l.name, l.line));
  const end = Math.min(window[1], now);
  const from = fitFrom(zoomed ? (window[1] - window[0]) / Math.max(hands[1] - hands[0], 1e-9) : 1);
  const won = drawn(view.lines, scene.lines);
  const onHover = zoomed ? [...scene.lines.keys()].filter(name => !scene.allInEv.has(name)) : [];
  const lines = [
    ...won,
    ...drawn(view.allInEv, scene.allInEv),
    ...onHover.map(name => settled(view, name, trace(whole.allInEv.get(name)!, [lerp(window[0], end, from.evs), window[1]], now))),
  ].filter(line => line.length);
  if (!lines.length) return robustRange(valuesOf(traced(hands)));

  const goalEnd = Math.min(to[1], now);
  const arriving = mix < 1 ? traced([lerp(to[0], goalEnd, 0.75), goalEnd]) : [];
  const seen = { lines, since: lerp(window[0], end, from.lines), tips: valuesOf(won.map(line => line.slice(-1))) };
  const keep = [...arriving, ...(everyHand ? lines : [])];
  if (!replay?.last) return heightRange({ ...seen, keep: valuesOf(keep) });

  const { last, handsPerSecond, notice } = replay, soon = now + notice * handsPerSecond;
  const closing: Line = (last - now) / handsPerSecond <= LOOK_AHEAD_SECONDS ? valuesOf(traced([lerp(...hands, 0.75), hands[1]])).map(value => [last, value]) : [];
  const points = [...traced([soon, now + LOOK_AHEAD_SECONDS * handsPerSecond]).flat(), ...closing];
  return heightRange({ ...seen, keep: valuesOf([...keep, ...traced([now, soon])]) }, { points, now, handsPerSecond, notice });
}

export function bandInView(view: View, m: ModelStats, scale: Scale): Band {
  const line = view.lines.find(l => l.name === m.name)?.line ?? [];
  return { name: m.name, points: withBand(m, settled(view, m.name, line), scale) };
}
