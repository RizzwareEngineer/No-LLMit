'use client';

import { useEffectEvent, useLayoutEffect, useRef } from 'react';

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
const inView = (el: Element | null | undefined) => {
  if (document.hidden) return false;
  if (!el) return true;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < innerHeight;
};
function atEdgeOrFrame(cb: () => void, delay: number, el?: React.RefObject<Element | null>): () => void {
  if (el && !inView(el.current)) return atEdge(cb, delay);
  const due = Date.now() + delay;
  let done = false, raf = 0;
  const once = () => { if (!done) { done = true; stop(); cb(); } };
  const frame = () => { raf = 0; if (Date.now() >= due) once(); else raf = requestAnimationFrame(frame); };
  const edge = atEdge(once, delay);
  const arm = atEdge(() => { if (!done && !raf) raf = requestAnimationFrame(frame); }, Math.max(0, delay - FRAMES_MS));
  const stop = () => { edge(); arm(); if (raf) cancelAnimationFrame(raf); raf = 0; };
  return () => { done = true; stop(); };
}

export function useSecondsDraw(ms: ((now: number) => number) | null, draw: (seconds: number | null) => void, running: boolean | (() => boolean) = true, el?: React.RefObject<Element | null>, clock?: string | number | null) {
  const on = ms !== null;
  const leftAt = useEffectEvent((now: number) => (ms ? ms(now) : 0));
  const show = useEffectEvent((seconds: number | null) => draw(seconds));
  const going = useEffectEvent(() => (typeof running === 'function' ? running() : running));
  const drawnOn = useRef<Element | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (drawnOn.current === el?.current) return;
    drawnOn.current = el?.current;
    if (on) show(Math.max(0, Math.ceil(leftAt(Date.now()) / 1000)));
  });
  useLayoutEffect(() => {
    if (!on) {
      show(null);
      return;
    }
    let live = true;
    let cancel: (() => void) | undefined;
    const step = () => {
      if (!live) return;
      const left = leftAt(Date.now());
      show(Math.max(0, Math.ceil(left / 1000)));
      if (going() && left > 0) cancel = atEdgeOrFrame(step, (left % 1000 || 1000) + 1, el);
    };
    step();
    return () => {
      live = false;
      cancel?.();
    };
  }, [on, clock, el]);
}
