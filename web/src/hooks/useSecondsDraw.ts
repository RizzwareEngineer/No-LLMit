'use client';

import { useLayoutEffect } from 'react';

const FRAMES_MS = 300;
type PostTask = (cb: () => void, o: { priority: 'user-blocking'; delay: number; signal: AbortSignal }) => Promise<unknown>;
const postTask = (): PostTask | null => {
  const s = (globalThis as { scheduler?: { postTask?: PostTask } }).scheduler;
  return typeof s?.postTask === 'function' && typeof AbortController === 'function' ? s.postTask.bind(s) : null;
};
function atEdge(cb: () => void, delay: number): () => void {
  const post = postTask();
  if (post) {
    const c = new AbortController();
    post(cb, { priority: 'user-blocking', delay, signal: c.signal }).catch(() => {});
    return () => c.abort();
  }
  const t = setTimeout(cb, delay);
  return () => clearTimeout(t);
}
function atEdgeOrFrame(cb: () => void, delay: number): () => void {
  const due = Date.now() + delay;
  let done = false, raf = 0;
  const once = () => { if (!done) { done = true; stop(); cb(); } };
  const frame = () => { raf = 0; if (Date.now() >= due) once(); else raf = requestAnimationFrame(frame); };
  const edge = atEdge(once, delay);
  const arm = atEdge(() => { if (!done && !raf) raf = requestAnimationFrame(frame); }, Math.max(0, delay - FRAMES_MS));
  const stop = () => { edge(); arm(); if (raf) cancelAnimationFrame(raf); raf = 0; };
  return () => { done = true; stop(); };
}

export function useSecondsDraw(ms: ((now: number) => number) | null, draw: (seconds: number | null) => void, running: boolean | (() => boolean) = true) {
  useLayoutEffect(() => {
    if (!ms) {
      draw(null);
      return;
    }
    let live = true;
    let cancel: (() => void) | undefined;
    const step = () => {
      if (!live) return;
      const left = ms(Date.now());
      draw(Math.max(0, Math.ceil(left / 1000)));
      if ((typeof running === 'function' ? running() : running) && left > 0) cancel = atEdgeOrFrame(step, (left % 1000 || 1000) + 1);
    };
    step();
    return () => {
      live = false;
      cancel?.();
    };
  });
}
