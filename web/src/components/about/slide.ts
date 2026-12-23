import { useLayoutEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { DEFAULT_VIEW, type View } from '@/lib/aboutViews';

const SLIDE_MS = 500;
const SLIDE = 'about-slide';
export type Slide = 'how' | 'why';
export type TableRoom = { w: number; h: number };

export function slideOf(from: View, to: View, howTable: boolean, reduce: boolean): Slide | null {
  if (reduce || !howTable) return null;
  return (from === 'how' && to === 'why') || (from === 'why' && to === 'how') ? to : null;
}

const howTableIn = (views: HTMLElement | null) => views?.querySelector<HTMLElement>('[data-picture="table"]');

function innerCorner(e: HTMLElement) {
  const r = e.getBoundingClientRect(), c = getComputedStyle(e), z = r.width / (parseFloat(c.width) || r.width || 1);
  return { x: r.left + parseFloat(c.paddingLeft) * z, y: r.top + parseFloat(c.paddingTop) * z, z };
}

export function useTabs(views: React.RefObject<HTMLElement | null>) {
  const reduce = !!useReducedMotion();
  const [{ tab, slide }, setAt] = useState<{ tab: View; slide: Slide | null }>({ tab: DEFAULT_VIEW, slide: null });
  useLayoutEffect(() => {
    if (!slide) return;
    const landed = () => setAt(now => (now.slide === slide ? { ...now, slide: null } : now));
    const how = howTableIn(views.current), why = views.current?.querySelector<HTMLElement>('[data-why-group]');
    if (!how || !why) return landed();
    const [mover, other] = slide === 'why' ? [why, how] : [how, why];
    const from = innerCorner(other);
    for (const e of [mover, other]) e.getAnimations().forEach(a => { if (a.id === SLIDE) a.cancel(); });
    const at = innerCorner(mover);
    const start = `${(from.x - at.x) / at.z}px ${(from.y - at.y) / at.z}px`;
    mover.animate([{ translate: start }, { translate: '0px 0px' }], { duration: SLIDE_MS, easing: 'ease-in-out', id: SLIDE }).finished.then(landed, () => {});
  }, [views, slide]);
  const choose = (to: View, howTable: boolean) => setAt(now => ({ tab: to, slide: slideOf(now.tab, to, howTable, reduce) }));
  return { tab, slide, choose };
}

export function useTableRoom(views: React.RefObject<HTMLElement | null>) {
  const [room, setRoom] = useState<TableRoom | null>(null);
  useLayoutEffect(() => {
    const table = howTableIn(views.current);
    if (!table) return;
    const read = () => {
      const c = getComputedStyle(table), px = (k: 'width' | 'height' | 'paddingLeft' | 'paddingRight' | 'paddingTop' | 'paddingBottom') => parseFloat(c[k]);
      const w = px('width') - px('paddingLeft') - px('paddingRight'), h = px('height') - px('paddingTop') - px('paddingBottom');
      setRoom(s => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    const ro = new ResizeObserver(read);
    ro.observe(table);
    read();
    return () => ro.disconnect();
  }, [views]);
  return room;
}
