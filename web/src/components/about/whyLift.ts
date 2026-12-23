import { useEffect, useRef } from 'react';
import type { WhyChange } from '@/components/about/whyPlay';
import type { Box } from '@/lib/settle';
import { WHY_MS, WHY_SWITCH_MS } from '@/lib/whyReplay';

export const LIFT_MS = WHY_MS.out + WHY_MS.big + WHY_MS.back;

const LIFT_FILL = { w: 0.6, h: 0.8 } as const;

export type Zoom = { ox: number; oy: number; scale: number };

function centreAxis(lo: number, size: number, len: number, scale: number): number {
  const centre = lo + size / 2;
  if (scale <= 1 || len <= 0) return len > 0 ? centre / len : 0.5;
  return (scale * centre - len / 2) / (scale - 1) / len;
}

export function zoomOf(seat: Box, table: Box): Zoom {
  const scale = Math.max(1, Math.min((table.w * LIFT_FILL.w) / seat.w, (table.h * LIFT_FILL.h) / seat.h));
  return { ox: centreAxis(seat.x - table.x, seat.w, table.w, scale), oy: centreAxis(seat.y - table.y, seat.h, table.h, scale), scale };
}

const pct = (n: number) => `${Math.round(n * 1e5) / 1e3}%`;

export function zoomAt(z: Zoom, s: number): Keyframe {
  const k = 1 - 1 / s;
  return { transformOrigin: `${pct(z.ox)} ${pct(z.oy)}`, scale: String(s), clipPath: `inset(${pct(z.oy * k)} ${pct((1 - z.ox) * k)} ${pct((1 - z.oy) * k)} ${pct(z.ox * k)})` };
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const ZOOM_STEPS = 16;

export function zoomFrames(z: Zoom): Keyframe[] {
  const frames: Keyframe[] = [];
  const at = (ms: number, p: number) => frames.push({ ...zoomAt(z, 1 + (z.scale - 1) * p), offset: ms / LIFT_MS, easing: 'linear' });
  for (let k = 0; k <= ZOOM_STEPS; k++) at((WHY_MS.out * k) / ZOOM_STEPS, easeInOut(k / ZOOM_STEPS));
  for (let k = 0; k <= ZOOM_STEPS; k++) at(WHY_MS.out + WHY_MS.big + (WHY_MS.back * k) / ZOOM_STEPS, easeInOut(1 - k / ZOOM_STEPS));
  return frames;
}

export function holdFrames(rest: Keyframe, held: Keyframe): Keyframe[] {
  return [
    { ...rest, offset: 0, easing: 'ease-in-out' },
    { ...held, offset: WHY_MS.out / LIFT_MS, easing: 'linear' },
    { ...held, offset: (WHY_MS.out + WHY_MS.big) / LIFT_MS, easing: 'ease-in-out' },
    { ...rest, offset: 1 },
  ];
}
const HIDDEN = holdFrames({ filter: 'opacity(1)' }, { filter: 'opacity(0)' });

const TIMING = new Set(['offset', 'computedOffset', 'easing', 'composite']);
const kebab = (k: string) => k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

function easeHome(anims: readonly Animation[]): Animation[] {
  const moves = anims.flatMap(a => {
    const fx = a.effect;
    if (!(fx instanceof KeyframeEffect) || !fx.target) return [];
    const rest = fx.getKeyframes()[0], look = getComputedStyle(fx.target), keys = Object.keys(rest).filter(k => !TIMING.has(k));
    return [{ el: fx.target, from: Object.fromEntries(keys.map(k => [k, look.getPropertyValue(kebab(k))])), to: Object.fromEntries(keys.map(k => [k, rest[k]])) }];
  });
  anims.forEach(a => a.cancel());
  return moves.map(m => m.el.animate([m.from, m.to], { duration: WHY_SWITCH_MS.back, easing: 'ease-out' }));
}

const drawn = (root: HTMLElement, sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].find(e => e.getBoundingClientRect().width > 0) ?? null;
export const seatCard = (root: HTMLElement, seat: number) => drawn(root, `[data-seat="${seat}"][data-desk-seat]`) ?? drawn(root, `[data-seat="${seat}"]`);
const boxOf = (e: HTMLElement): Box => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };

function lift(card: HTMLElement, table: HTMLElement): Animation[] {
  const ms = { duration: LIFT_MS }, look = getComputedStyle(table);
  const anims = [table.animate(zoomFrames(zoomOf(boxOf(card), boxOf(table))), ms)];
  for (let e: Element = card; e !== table && e.parentElement; e = e.parentElement) for (const o of e.parentElement.children) if (o !== e) anims.push(o.animate(HIDDEN, ms));
  for (const td of table.querySelectorAll('td')) anims.push(td.animate(holdFrames({ borderColor: getComputedStyle(td).borderColor }, { borderColor: 'transparent' }), ms));
  anims.push(table.animate(holdFrames({ backgroundColor: look.backgroundColor, boxShadow: look.boxShadow }, { backgroundColor: 'transparent', boxShadow: 'none' }), ms));
  return anims;
}

export function useLift(box: React.RefObject<HTMLElement | null>, seat: number, round: number | null, leaves: boolean, send: (e: WhyChange) => void) {
  const goHome = useRef(() => {});
  useEffect(() => {
    if (round === null) return;
    let raf = 0, anims: Animation[] = [], card: HTMLElement | null = null, gone = false;
    const letGo = () => { card?.removeAttribute('data-why-lift'); };
    const end = () => { if (gone) return; letGo(); send({ kind: 'landed', round }); };
    const start = () => {
      const root = box.current, table = root && drawn(root, '[data-desk-table], [data-oval]');
      card = root && seatCard(root, seat);
      if (!card || !table) { raf = requestAnimationFrame(start); return; }
      card.setAttribute('data-why-lift', String(seat));
      anims = lift(card, table);
      anims[0].finished.then(end, () => {});
    };
    const wait = setTimeout(() => { raf = requestAnimationFrame(start); }, WHY_MS.shown);
    goHome.current = () => {
      clearTimeout(wait);
      cancelAnimationFrame(raf);
      if (!anims.length) return end();
      anims = easeHome(anims);
      Promise.all(anims.map(a => a.finished)).then(end, () => {});
    };
    return () => {
      gone = true;
      clearTimeout(wait);
      cancelAnimationFrame(raf);
      anims.forEach(a => a.cancel());
      letGo();
    };
  }, [box, seat, round, send]);
  useEffect(() => { if (leaves && round !== null) goHome.current(); }, [leaves, round]);
}
