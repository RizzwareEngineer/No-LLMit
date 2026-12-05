'use client';

import { memo, startTransition, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { LiveTable, StatsResponse } from '@/lib/stats';
import { isPaging } from '@/components/Section';
import { END_SCREEN, SCREENS, backOf } from '@/lib/statsScreens';
import { TEXT } from '@/lib/tokens';

let Stats: typeof import('@/components/stats/WideStats').WideStats | null = null;
const loadStats = () => import('@/components/stats/WideStats').catch(() => import('@/components/stats/WideStats')).then(m => { Stats = m.WideStats; });

export default memo(function StatsScreens(props: { stats: StatsResponse | null; error: string | null; tables?: LiveTable[] }) {
  const hold = useRef<HTMLDivElement>(null);
  const [on, failed] = useStatsMount(hold);
  return on && Stats ? <KeepScroll><Stats {...props} /></KeepScroll> : <StatsHold ref={hold} failed={failed} />;
});

let lastY = typeof window !== 'undefined' ? window.scrollY : 0;
let ahead = false;
if (typeof window !== 'undefined') window.addEventListener('scroll', () => { lastY = window.scrollY; }, { passive: true });
function KeepScroll({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const y = lastY;
    const keep = () => { if (!isPaging() && Math.abs(window.scrollY - y) > window.innerHeight / 2) window.scrollTo({ top: y, behavior: 'instant' }); };
    keep();
    const box = ref.current?.parentElement, ro = new ResizeObserver(() => { keep(); ro.disconnect(); });
    if (box && !ahead) ro.observe(box);
    const stop = () => ro.disconnect();
    const t = setTimeout(stop, 500);
    return () => { clearTimeout(t); stop(); };
  }, []);
  return <><span ref={ref} hidden />{children}</>;
}

const EARLY_MS = 3000;
const NAV = '[data-stats-button], [data-about-pill], [data-pill], header';
function useStatsMount(hold: React.RefObject<HTMLDivElement | null>): [boolean, boolean] {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (on) return;
    let done = false, live = true;
    const go = (now = false) => {
      if (now && Stats && live) { lastY = window.scrollY; done = true; ahead = true; flushSync(() => setOn(true)); return; }
      if (done) return;
      done = true;
      lastY = window.scrollY;
      loadStats().then(() => { if (live) setOn(true); }, () => { done = false; if (live) setFailed(true); });
    };
    const early = () => { if (!done) loadStats().then(() => { if (live && !done) { done = true; lastY = window.scrollY; startTransition(() => setOn(true)); } }, () => {}); };
    const byIdle = typeof window.requestIdleCallback === 'function';
    const idle = byIdle ? window.requestIdleCallback(early, { timeout: EARLY_MS }) : window.setTimeout(early, EARLY_MS);
    const near = (e: Event) => { if (e.target instanceof Element && e.target.closest(NAV)) go(e.type === 'pointerdown'); };
    const soon = () => go(true);
    loadStats().catch(() => {});
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) go(true); }, { rootMargin: '0px 0px -2px 0px' });
    if (hold.current) io.observe(hold.current);
    const gestures = ['keydown', 'wheel', 'touchstart'] as const;
    const pointers = ['pointerover', 'pointerdown', 'focusin'] as const;
    gestures.forEach(g => window.addEventListener(g, soon, { passive: true, capture: true }));
    pointers.forEach(g => window.addEventListener(g, near, { passive: true, capture: true }));
    return () => {
      live = false;
      if (byIdle) window.cancelIdleCallback(idle); else clearTimeout(idle);
      io.disconnect();
      gestures.forEach(g => window.removeEventListener(g, soon, { capture: true }));
      pointers.forEach(g => window.removeEventListener(g, near, { capture: true }));
    };
  }, [on, hold]);
  return [on, failed];
}

function StatsHold({ failed, ref }: { failed: boolean; ref: React.Ref<HTMLDivElement> }) {
  const note = failed ? <p role="status" className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-body leading-5 whitespace-nowrap" style={{ color: TEXT }}>Stats did not load. Reload the page.</p> : null;
  return (
    <div ref={ref} className="stats-room relative isolate w-full">
      {SCREENS.map(id => (
        <div key={id} id={id} data-screen data-end={id === END_SCREEN || undefined} data-back={backOf(id)} aria-hidden={!failed || undefined} className="relative h-svh snap-start snap-always">{note}</div>
      ))}
    </div>
  );
}
