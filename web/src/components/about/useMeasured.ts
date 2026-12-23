'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { intersectingNow } from '@/lib/visible';

export type Box = { x: number; y: number; w: number; h: number };
type Measure<T> = (el: HTMLElement, place: (r: DOMRect) => Box) => T | null;

const QUIET_FRAMES = 30;

const moving = (el: Element) => el.getAnimations({ subtree: true }).some(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity);

function useSettle(box: React.RefObject<HTMLElement | null>, measure: (el: HTMLElement) => boolean, on: boolean) {
  const read = useRef(measure);
  const loop = useRef({ raf: 0, still: 0, seen: true, on });
  useLayoutEffect(() => {
    read.current = measure;
    loop.current.on = on;
  });
  const go = useRef(() => {});
  useLayoutEffect(() => {
    const l = loop.current;
    const tick = () => {
      l.raf = 0;
      const el = box.current;
      if (!el || !l.on || !l.seen || document.hidden) return;
      l.still = read.current(el) || moving(el) ? 0 : l.still + 1;
      if (l.still < QUIET_FRAMES) l.raf = requestAnimationFrame(tick);
    };
    go.current = () => { l.still = 0; if (!l.raf) tick(); };
    return () => { cancelAnimationFrame(l.raf); l.raf = 0; go.current = () => {}; };
  }, [box]);
  useLayoutEffect(() => { if (on) go.current(); });
  useEffect(() => {
    const el = box.current, l = loop.current;
    if (!on || !el) return;
    const kick = () => go.current();
    const ro = new ResizeObserver(kick);
    ro.observe(el);
    const io = new IntersectionObserver(es => { l.seen = intersectingNow(es); if (l.seen) kick(); });
    io.observe(el);
    const shown = () => { if (!document.hidden) kick(); };
    document.addEventListener('visibilitychange', shown);
    addEventListener('resize', kick);
    kick();
    return () => {
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', shown);
      removeEventListener('resize', kick);
    };
  }, [box, on]);
}

export function useMeasured<T>(box: React.RefObject<HTMLElement | null>, measure: Measure<T>, on: boolean): T | null {
  const [at, setAt] = useState<T | null>(null);
  const last = useRef('');
  useSettle(box, el => {
    if (!el.offsetWidth) return false;
    const b = el.getBoundingClientRect(), z = b.width / el.offsetWidth;
    const next = measure(el, r => ({ x: (r.left - b.left) / z, y: (r.top - b.top) / z, w: r.width / z, h: r.height / z }));
    const text = JSON.stringify(next);
    if (!next || text === last.current) return false;
    last.current = text;
    setAt(next);
    return true;
  }, on);
  return at;
}
