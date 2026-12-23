'use client';

import { useEffectEvent, useLayoutEffect } from 'react';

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

export function useSecondsDraw(ms: ((now: number) => number) | null, draw: (seconds: number | null) => void, running: boolean | (() => boolean) = true, clock?: string | number | null) {
  const on = ms !== null;
  const leftAt = useEffectEvent((now: number) => (ms ? ms(now) : 0));
  const show = useEffectEvent((seconds: number | null) => draw(seconds));
  const going = useEffectEvent(() => (typeof running === 'function' ? running() : running));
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
