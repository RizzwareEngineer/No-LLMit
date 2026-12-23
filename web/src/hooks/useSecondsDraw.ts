'use client';

import { useEffectEvent, useLayoutEffect } from 'react';
import { arrivedClock, clockKey, clockMs, type Clock } from '@/lib/stream';
import { BLUE } from '@/lib/tokens';

type Scheduler = { postTask?: (cb: () => void, o: { priority: 'user-blocking'; delay: number; signal: AbortSignal }) => Promise<unknown> };
function atEdge(cb: () => void, delay: number): () => void {
  const { scheduler } = globalThis as { scheduler?: Scheduler };
  if (scheduler?.postTask) {
    const c = new AbortController();
    scheduler.postTask(cb, { priority: 'user-blocking', delay, signal: c.signal }).catch(() => {});
    return () => c.abort();
  }
  const t = setTimeout(cb, delay);
  return () => clearTimeout(t);
}

export function useSecondsDraw(ms: ((now: number) => number) | null, draw: (seconds: number | null) => void, running: () => boolean, clock?: string | number | null) {
  const on = ms !== null;
  const leftAt = useEffectEvent((now: number) => (ms ? ms(now) : 0));
  const show = useEffectEvent((seconds: number | null) => draw(seconds));
  const going = useEffectEvent(() => running());
  useLayoutEffect(() => {
    if (!on) {
      show(null);
      return;
    }
    let cancel: (() => void) | undefined;
    const step = () => {
      const left = leftAt(Date.now());
      show(Math.max(0, Math.ceil(left / 1000)));
      if (going() && left > 0) cancel = atEdge(step, (left % 1000 || 1000) + 1);
    };
    step();
    return () => cancel?.();
  }, [on, clock]);
}

export function useClockDraw(clock: Clock | null, draw: (seconds: number | null) => void) {
  useSecondsDraw(clock && (now => clockMs(arrivedClock(clock), now)), draw, () => !!clock && arrivedClock(clock).stoppedAt === null, clock && clockKey(arrivedClock(clock)));
}

export const clockColor = (seconds: number | null) => (seconds !== null && seconds <= 5 ? 'rgb(235, 87, 87)' : BLUE);
