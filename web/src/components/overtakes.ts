import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Pass, rerank } from '@/lib/endLabels';
import { modelColor } from '@/lib/families';
import { playSound } from '@/lib/sound';
import { crossing, replaySpeed } from '@/lib/timeline';
import { EASE } from '@/lib/tokens';

export type End = { name: string; v: number; hand: number; x: number; y: number; grown: boolean; points: [number, number][] };
type Ring = { over: string; hand: number; v: number; at: number };
type Race = { key: string; order: string[]; passes: Pass[]; ring: Ring | null; paired: Record<string, number> };

const RING_S = 4, NEXT_RING_S = 3, SAME_PAIR_S = 12;
const EMPHASIS_S = 1.2, EMPHASIS_IN_S = 0.2, EMPHASIS_OUT_S = 0.4;
const SWINGS = [0, -1, 0.8, -0.55, 0.3, -0.1, 0];
const SWAP_MS = 600, POP_MS = 640;
const BURST_GAP_MS = 300, BURSTS_AT_ONCE = 3, SAME_BURST_MS = 400, STALE_MS = 2000;

export function useOvertakes({ ends, axes, live, now, gap, plot, layer }: {
  ends: End[];
  axes: string;
  live: boolean;
  now: number;
  gap: number;
  plot: React.RefObject<HTMLElement | null>;
  layer: React.RefObject<HTMLElement | null>;
}) {
  const [race, setRace] = useState<Race>({ key: '', order: [], passes: [], ring: null, paired: {} });
  const fresh = race.key !== axes;
  const { order, passes } = rerank(fresh ? [] : race.order, ends, gap);
  const endOf = new Map(ends.map(e => [e.name, e]));
  const seen = live ? passes.filter(p => endOf.get(p.over)!.grown && endOf.get(p.under)!.grown) : [];
  const paired = fresh ? {} : { ...race.paired };
  let ring = live && !fresh && race.ring && now >= race.ring.at && now - race.ring.at < RING_S ? race.ring : null;
  for (const { over, under } of seen) {
    const pair = [over, under].sort().join('|');
    if ((ring && now - ring.at < NEXT_RING_S) || Math.abs(now - (paired[pair] ?? -Infinity)) < SAME_PAIR_S) continue;
    const a = endOf.get(over)!, hands = a.points.map(p => p[0]).filter(n => n < a.hand).slice(-24);
    const [hand, v] = crossing(a.points, endOf.get(under)!.points, [...hands, a.hand]) ?? [a.hand, a.v];
    ring = { over, hand, v, at: now };
    paired[pair] = now;
  }
  if (fresh || ring !== race.ring || order.join('|') !== race.order.join('|')) setRace({ key: axes, order, passes: seen, ring, paired });

  const tops = useRef(new Map<string, number>());
  const tips = useRef(endOf);
  const bursts = useRef({ queue: [] as { name: string; lead: boolean; at: number }[], timer: 0, last: -Infinity, shown: new Map<string, number>() });
  useLayoutEffect(() => {
    tips.current = endOf;
    layer.current?.querySelectorAll<HTMLElement>('[data-burst]').forEach(b => {
      const e = endOf.get(b.dataset.burst!);
      if (e) Object.assign(b.style, { left: `${e.x}px`, top: `${e.y}px` });
    });
  });
  useLayoutEffect(() => {
    if (!race.passes.length) return;
    const speed = replaySpeed(), b = bursts.current;
    const find = (kind: string, name: string) => plot.current?.querySelector<HTMLElement>(`[data-${kind}="${CSS.escape(name)}"]`);
    const swap = (name: string) => {
      const label = find('pill', name), by = (tops.current.get(name) ?? NaN) - parseFloat(label?.style.top ?? '');
      if (!label || !(Math.abs(by) > label.offsetHeight / 2)) return;
      const from = { transform: `translateY(${by}px)` };
      label.animate(by < 0 ? [from, { opacity: 0.2, offset: 0.5 }, { transform: 'none' }] : [from, { transform: 'none' }], { duration: SWAP_MS / speed, easing: EASE, id: 'pill-swap' });
    };
    const shake = (name: string, lead: boolean) => {
      const label = find('pill', name), [ms, em] = lead ? [760, 0.46] : [600, 0.23];
      label?.getAnimations().forEach(a => a.id === 'pill-shake' && a.cancel());
      label?.animate(SWINGS.map(k => ({ translate: `${k * em}em 0`, easing: 'ease-out' })), { duration: ms / speed, id: 'pill-shake' });
    };
    const pump = () => {
      clearTimeout(b.timer);
      const t = performance.now(), wait = b.last + BURST_GAP_MS / speed - t;
      b.queue = b.queue.filter(q => t - q.at < STALE_MS / speed);
      if (!layer.current || !b.queue.length || layer.current.childElementCount >= BURSTS_AT_ONCE) return;
      if (wait > 0) { b.timer = window.setTimeout(pump, wait); return; }
      const { name, lead } = b.queue.shift()!, tip = tips.current.get(name);
      if (tip) {
        burst(layer.current, tip, lead, speed, pump);
        b.last = t;
        b.shown.set(name, t);
      }
      pump();
    };
    new Set(race.passes.flatMap(p => [p.over, p.under])).forEach(swap);
    const winners = new Map<string, boolean>();
    for (const { over, under, lead } of race.passes) {
      shake(over, lead);
      shake(under, false);
      find('tip', over)?.animate([{ transform: 'none' }, { transform: 'scale(1.6)', offset: 0.35 }, { transform: 'none' }], { duration: POP_MS / speed, easing: EASE, id: 'tip-pop' });
      winners.set(over, winners.get(over) || lead);
    }
    const at = performance.now();
    for (const [name, lead] of winners) {
      const queued = b.queue.find(q => q.name === name);
      if (queued) queued.at = at;
      if (queued ? !lead || queued.lead : !lead && at - (b.shown.get(name) ?? -Infinity) <= SAME_BURST_MS / speed) continue;
      b.queue = b.queue.filter(q => q !== queued);
      b.queue[lead ? 'unshift' : 'push']({ name, lead, at });
    }
    pump();
    if (speed === 1) playSound([...winners.values()].some(Boolean) ? 'lead' : 'overtake');
  }, [race.passes, plot, layer]);
  useLayoutEffect(() => {
    if (live) tops.current = new Map([...plot.current?.querySelectorAll<HTMLElement>('[data-pill]') ?? []].map(l => [l.dataset.pill!, parseFloat(l.style.top)]));
  });
  useEffect(() => {
    const b = bursts.current, l = layer.current;
    return () => { b.queue = []; clearTimeout(b.timer); l?.replaceChildren(); };
  }, [live, axes, layer]);

  const age = ring ? now - ring.at : Infinity;
  const emphasis = age < EMPHASIS_S ? Math.min(1, age / EMPHASIS_IN_S, (EMPHASIS_S - age) / EMPHASIS_OUT_S) : 0;
  return { order, ring: ring && { ...ring, opacity: 1 - age / RING_S }, emphasis: { name: emphasis > 0 ? ring!.over : '', by: emphasis } };
}

function burst(layer: HTMLElement, { name, x, y }: End, lead: boolean, speed: number, done: () => void) {
  const [count, size, reach, ms] = lead ? [14, 7, 20, 1600] : [8, 5, 12, 900];
  const group = document.createElement('span');
  group.dataset.burst = name;
  group.style.cssText = `position:absolute;left:${x}px;top:${y}px`;
  layer.appendChild(group);
  for (let i = 0; i < count; i++) {
    const angle = Math.PI / 2 + ((i + 0.2 + Math.random() * 0.6) / count) * Math.PI, far = reach + Math.random() * reach * 0.8;
    const to = (share: number) => `translate(${Math.cos(angle) * far * share}px, ${Math.sin(angle) * far * share}px)`;
    const dot = document.createElement('span');
    dot.style.cssText = `position:absolute;left:${-size / 2}px;top:${-size / 2}px;width:${size}px;height:${size}px;border-radius:9999px;background:${modelColor(name)}`;
    group.appendChild(dot);
    dot.animate(
      [{ transform: 'none', opacity: 1, easing: EASE }, { transform: to(0.8), opacity: 1, offset: 0.45 }, { transform: `${to(1)} scale(0.4)`, opacity: 0 }],
      { duration: ms / speed, id: 'burst' },
    ).onfinish = () => { dot.remove(); if (!group.childElementCount) { group.remove(); done(); } };
  }
}
