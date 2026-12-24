import { useCallback, useEffect, useRef, useState } from 'react';
import { animate } from 'motion/react';
import { replaySpeed } from '@/components/replay/replayPlayer';
import { EASE_CURVE } from '@/lib/tokens';
import { intersectingNow } from '@/lib/visible';
import { type Glide, type Scene, between, nextGlide } from './glide';
import { resting, springStep } from './heights';
import type { Span } from './lines';
import { useSinceLast } from './useSinceLast';

const GLIDE_SECONDS = 1;
const TIMELINE_SNAP_MS = 600;

export function useJumps(area: React.RefObject<HTMLElement | null>, hasTimeline: boolean) {
  const state = useRef({ seen: false, hadTimeline: hasTimeline, jumpsUntil: 0 });
  useEffect(() => {
    const observer = new IntersectionObserver(entries => { state.current.seen = intersectingNow(entries); });
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, [area]);
  useEffect(() => {
    if (!hasTimeline || state.current.hadTimeline) return;
    state.current.hadTimeline = true;
    state.current.jumpsUntil = performance.now() + TIMELINE_SNAP_MS;
  }, [hasTimeline]);
  return useCallback(() => !state.current.seen || performance.now() < state.current.jumpsUntil, []);
}

export function useGlide(scene: Scene, windowOf: (scene: Scene) => Span, still: boolean, jumps: () => boolean) {
  const [run, setRun] = useState({ of: scene, mix: 1 });
  const mixOf = (glide: Glide) => (run.of === glide.from ? run.mix : 0);
  const [glide] = useSinceLast<Glide>({ from: scene, to: scene, seconds: GLIDE_SECONDS }, was =>
    nextGlide(was, mixOf(was), scene, windowOf, GLIDE_SECONDS / (scene.replaying ? replaySpeed() : 1)));
  const { from: start, seconds } = glide;
  useEffect(() => {
    if (still) return;
    const run = animate(0, 1, { duration: jumps() ? 0 : seconds, ease: EASE_CURVE, onUpdate: mix => setRun(was => (was.of === start && was.mix === mix ? was : { of: start, mix })) });
    return () => run.stop();
  }, [start, seconds, still, jumps]);
  const mix = still ? 1 : mixOf(glide), [from, to] = [windowOf(start), windowOf(scene)];
  return { start, mix, from, to, window: between(from, to, mix) };
}

export function useHeights([low, high]: Span, still: boolean, jumps: () => boolean): Span {
  const [heights, setHeights] = useState<Span>([low, high]);
  const run = useRef({ spring: resting([low, high]), goal: [low, high] as Span, at: 0, frame: 0 });
  useEffect(() => () => { cancelAnimationFrame(run.current.frame); run.current.frame = 0; }, []);
  useEffect(() => {
    const r = run.current;
    r.goal = [low, high];
    if (still) { r.spring = resting(r.goal); return; }
    if (r.frame) return;
    r.at = performance.now();
    const step = (t: number) => {
      const seconds = Math.min(0.25, Math.max(0, (t - r.at) / 1000)) * replaySpeed();
      r.at = t;
      const jump = jumps();
      if (!seconds && !jump) { r.frame = requestAnimationFrame(step); return; }
      r.spring = jump ? resting(r.goal) : springStep(r.spring, r.goal, seconds);
      r.frame = r.spring.resting ? 0 : requestAnimationFrame(step);
      setHeights(r.spring.at);
    };
    r.frame = requestAnimationFrame(step);
  }, [low, high, still, jumps]);
  return still ? [low, high] : heights;
}
