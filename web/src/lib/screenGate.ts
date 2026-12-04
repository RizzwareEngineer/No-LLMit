'use client';

import { useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';

type Gate = { el: () => HTMLElement | null; on: boolean; reach: number; set: (on: boolean) => void };

const LEAD = 0.5;
const IDLE_MS = 1500;
const gates = new Set<Gate>();
let sweep: [number, number] | null = null;
let lastY = 0;
let wired = false;
let idle: ReturnType<typeof setTimeout> | undefined;

const within = (el: HTMLElement, lo: number, hi: number) => {
  const r = el.getBoundingClientRect();
  return r.bottom > lo + 0.5 && r.top < hi - 0.5;
};

function band(reveal: boolean, d: number, reach: number): [number, number] {
  const h = innerHeight, y = scrollY;
  let lo = -h * reach, hi = h + h * reach;
  if (reveal && d > 0) hi += h * LEAD;
  if (reveal && d < 0) lo -= h * LEAD;
  if (sweep) { lo = Math.min(lo, sweep[0] - y); hi = Math.max(hi, sweep[1] - y); }
  return [lo, hi];
}

function update(reveal: boolean) {
  const d = scrollY - lastY;
  lastY = scrollY;
  const flip: Gate[] = [];
  for (const g of gates) {
    const el = g.el();
    if (!el) continue;
    const on = within(el, ...band(reveal, d, g.reach));
    if (on === g.on || (reveal && !on)) continue;
    g.on = on;
    flip.push(g);
  }
  if (flip.length) flushSync(() => flip.forEach(g => g.set(g.on)));
}

const settle = () => {
  clearTimeout(idle);
  idle = setTimeout(() => { sweep = null; update(false); }, IDLE_MS);
};

function wire() {
  if (wired) return;
  wired = true;
  lastY = scrollY;
  addEventListener('scroll', () => { update(true); settle(); }, { passive: true });
  addEventListener('scrollend', () => { sweep = null; update(false); });
  addEventListener('resize', () => update(true));
}

export function approach(top: number) {
  if (typeof window === 'undefined') return;
  const y = scrollY, h = innerHeight;
  sweep = [Math.min(y, top), Math.max(y, top) + h];
  update(true);
  settle();
}

export function useGate(ref: React.RefObject<HTMLElement | null>, start: boolean, reach = 0) {
  const [on, setOn] = useState(start);
  useLayoutEffect(() => {
    wire();
    const el = ref.current;
    const now = start || (!!el && within(el, ...band(true, 0, reach)));
    const g: Gate = { el: () => ref.current, on: now, reach, set: setOn };
    gates.add(g);
    if (now !== start) setOn(now);
    settle();
    return () => { gates.delete(g); };
  }, [ref, start, reach]);
  return on;
}
