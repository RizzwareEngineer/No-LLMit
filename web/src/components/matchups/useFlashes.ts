import { useLayoutEffect, useRef } from 'react';
import { type Figures, changedFigures } from '@/components/matchups/figures';

const FLASH_MS = 800;
const playing = new WeakMap<Element, Animation>();
function flash(el: HTMLElement) {
  playing.get(el)?.cancel();
  const to = el.style.backgroundColor, ink = el.style.color || 'transparent';
  const from = to ? `color-mix(in srgb, ${ink} 25%, ${to})` : `color-mix(in srgb, ${ink} 18%, transparent)`;
  playing.set(el, el.animate([{ backgroundColor: from }, { backgroundColor: to || 'rgba(0, 0, 0, 0)' }], { duration: FLASH_MS, easing: 'ease-out' }));
}

export function useFlashes(frame: React.RefObject<HTMLElement | null>, figures: Figures, drawnFor: string) {
  const last = useRef({ figures, drawnFor });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { figures, drawnFor };
    if (was.drawnFor !== drawnFor) return;
    const changed = changedFigures(was.figures, figures);
    if (changed.size) for (const el of frame.current!.querySelectorAll<HTMLElement>('[data-cell]')) if (changed.has(el.dataset.cell!)) flash(el);
  });
}
