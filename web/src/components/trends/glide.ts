import { GLIDE_MS } from '@/lib/glide';
import { EASE_CURVE } from '@/lib/tokens';
import type { Filters } from './filters';
import { type Line, type Span, type Whole, lerp, trace } from './lines';
import { replaySpan } from './window';

export const LAYOUT_GLIDE = { duration: GLIDE_MS / 1000, ease: EASE_CURVE } as const;

export type Scene = { key: string; replaying: boolean; span: number; window: Span; lines: Map<string, Line>; allInEv: Map<string, Line> };
export type Glide = { from: Scene; to: Scene; seconds: number };
export type Drawn = { name: string; line: Line; opacity: number };

export function sceneOf(names: string[], whole: Whole, { metric, hands: lastHands, allInEv }: Filters, { hands, zoom, replaying }: { hands: Span; zoom: Span | null; replaying: boolean }): Scene {
  const span = replaySpan(hands, lastHands);
  const lines = new Map(names.map(name => [name, whole.won.get(name)!]));
  const evLines = new Map(names.filter(name => allInEv && whole.allInEv.get(name)!.length).map(name => [name, whole.allInEv.get(name)!]));
  const key = [metric, replaying ? 'replay' : hands[0], hands[1], span, zoom ? 'zoom' : '', ...lines.keys(), '|', ...evLines.keys()].join();
  return { key, replaying, span, window: zoom ?? hands, lines, allInEv: evLines };
}

export const between = (a: Span, b: Span, mix: number): Span => [lerp(a[0], b[0], mix), lerp(a[1], b[1], mix)];

export function nextGlide(was: Glide, mix: number, scene: Scene, windowOf: (scene: Scene) => Span, seconds: number): Glide {
  const { from, to } = was;
  if (to.key !== scene.key) {
    const start = to.replaying && scene.replaying ? to : { ...to, replaying: false, window: between(windowOf(from), windowOf(to), mix) };
    return { from: start, to: scene, seconds };
  }
  return to.window[0] === scene.window[0] && to.window[1] === scene.window[1] ? was : { ...was, to: scene };
}

export function drawLines(was: Map<string, Line>, is: Map<string, Line>, mix: number, window: Span, now: number): Drawn[] {
  const leaving = mix < 1 ? [...was.keys()].filter(name => !is.has(name)) : [];
  return [...is.keys(), ...leaving].map(name => {
    const before = was.get(name), after = is.get(name);
    return {
      name,
      line: before && after && mix < 1 ? trace(before, window, now, after, mix) : trace((after ?? before)!, window, now),
      opacity: !after ? 1 - mix : before ? 1 : mix,
    };
  });
}
