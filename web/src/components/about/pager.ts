'use client';

import { useEffect } from 'react';
import { pageBy, resnap, scrollsInside } from '@/components/Section';
import { isPhone } from '@/lib/layout';
import { wheelPaged, wheelStart, wheelStep } from '@/lib/wheel';

const KEYS: Record<string, 1 | -1> = { PageDown: 1, PageUp: -1 };

export function useScreenPager() {
  useEffect(() => {
    let wheel = wheelStart();
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.defaultPrevented || isPhone()) return;
      const t = e.target instanceof Element ? e.target : null;
      const dir = e.deltaY > 0 ? 1 : -1;
      const px = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? window.innerHeight : 1);
      const [next, act] = wheelStep(wheel, { t: e.timeStamp, dx: e.deltaX, dy: e.deltaY, px, inside: () => scrollsInside(t, dir), room: () => ({ room: 0, ahead: null }) });
      wheel = next;
      if (act.kind === 'native') return;
      e.preventDefault();
      if (act.kind === 'page') wheel = wheelPaged(wheel, e.timeStamp, pageBy(act.dir));
    };
    const onKey = (e: KeyboardEvent) => {
      const space = e.key === ' ';
      const dir = space ? (e.shiftKey ? -1 : 1) : KEYS[e.key];
      if (!dir || isPhone() || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.shiftKey && !space)) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input, select, textarea, [contenteditable], dialog, [role=dialog]')) return;
      if (space && t?.closest('button, a, summary, [role=button]')) return;
      if (scrollsInside(t, dir)) return;
      e.preventDefault();
      pageBy(dir);
    };
    const onEnd = () => { if (!isPhone()) resnap(0, true); };
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    window.addEventListener('scrollend', onEnd);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scrollend', onEnd);
    };
  }, []);
}
