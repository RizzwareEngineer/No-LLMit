import { useEffect } from 'react';
import { type Scrolled, fadeWidth } from '@/components/stats/rightFade';

const SCROLLERS = '.panel-scroll, .panel-scroll [class*="overflow-x-auto"]';
const drawnChildren = (el: Element): Element[] => [...el.children].flatMap(k => (getComputedStyle(k).display === 'contents' ? drawnChildren(k) : [k]));

function measure(el: HTMLElement): Scrolled {
  const columns = [...el.querySelectorAll(':scope > table > thead > tr:last-child > *')].map(c => c.getBoundingClientRect());
  return { from: el.scrollLeft, width: el.clientWidth, whole: el.scrollWidth, edge: el.getBoundingClientRect().right, columns };
}

function fade(el: HTMLElement) {
  const width = fadeWidth(measure(el));
  el.style.maskImage = width ? `linear-gradient(to right, #000 calc(100% - ${width}px), transparent)` : '';
}

export function useRightFade(room: React.RefObject<HTMLElement | null>, stats: unknown, table: string) {
  useEffect(() => {
    const listeners = new AbortController(), sizes = new ResizeObserver(es => es.forEach(e => fade(e.target as HTMLElement)));
    for (const el of room.current?.querySelectorAll<HTMLElement>(SCROLLERS) ?? []) {
      const again = () => fade(el);
      el.addEventListener('scroll', again, { passive: true, signal: listeners.signal });
      el.addEventListener('contentvisibilityautostatechange', again, { signal: listeners.signal });
      [el, ...drawnChildren(el)].forEach(e => sizes.observe(e));
      again();
    }
    return () => { sizes.disconnect(); listeners.abort(); };
  }, [room, stats, table]);
}
