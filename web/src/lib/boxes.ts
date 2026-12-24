'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './layout';

const KEY = 'nollmit:boxes:2';

function holdBoxes(key: string, apply = false): Record<string, [number, number]> {
  let boxes: Record<string, [number, number]> = {};
  try {
    const s = JSON.parse(localStorage.getItem(key) || 'null');
    if (s && s.size === innerWidth + 'x' + innerHeight) boxes = s.boxes;
  } catch {}
  if (apply) {
    document.querySelectorAll<HTMLElement>('[data-box]').forEach(e => {
      const b = boxes[e.dataset.box!];
      if (!b) return;
      e.style.minHeight = b[1] + 'px';
      if (e.hasAttribute('data-box-w')) e.style.minWidth = b[0] + 'px';
    });
    const room = document.querySelector<HTMLElement>('.stats-room');
    for (const k in boxes) if (k.startsWith('--') && room) room.style.setProperty(k, boxes[k][0] + 'px');
  }
  return boxes;
}
export const BOXES_BEFORE_PAINT = `(${holdBoxes})('${KEY}',true)`;
export const remembered = (name: string) => holdBoxes(KEY)[name];
export function remember(name: string, w: number, h: number) {
  const boxes = { ...holdBoxes(KEY), [name]: [w, h] };
  try { localStorage.setItem(KEY, JSON.stringify({ size: `${innerWidth}x${innerHeight}`, boxes })); } catch {}
}

export function useRememberedBox<T extends HTMLElement>(name: string, loaded: boolean, dims: 'h' | 'wh' = 'h') {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<React.CSSProperties>();
  useLayoutEffect(() => {
    const s = loaded ? undefined : remembered(name);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSize(s && (dims === 'h' ? { minHeight: s[1] } : { minWidth: s[0], minHeight: s[1] }));
    const el = ref.current;
    if (!loaded || !el) return;
    el.style.removeProperty('min-height');
    el.style.removeProperty('min-width');
    const ro = new ResizeObserver(() => remember(name, el.offsetWidth, el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [name, loaded, dims]);
  const attrs = { 'data-box': name, 'data-box-w': dims === 'wh' || undefined, suppressHydrationWarning: true };
  return [ref, loaded ? undefined : size, attrs] as const;
}

export function useFillIn(ref: React.RefObject<HTMLElement | null>, filled: boolean) {
  useLayoutEffect(() => {
    if (!filled || !ref.current || prefersReducedMotion()) return;
    for (const e of ref.current.children) e.animate({ opacity: [0, 1] }, { duration: 300, easing: 'ease-out' });
  }, [filled, ref]);
}
