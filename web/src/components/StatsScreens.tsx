'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { StatsResponse } from '@/lib/stats';
import { PHONE, isDraftA } from '@/lib/layout';
import { isPaging } from '@/components/Section';
import { ABOUT_WINDOW, END_SCREEN, SCREENS, WINDOW, backOf } from '@/lib/statsScreens';

let StatsSections: typeof import('@/components/StatsSections').default | null = null;
const loadStats = () => import('@/components/StatsSections').catch(() => import('@/components/StatsSections')).then(m => { StatsSections = m.default; });

const noSub = () => () => {};
const onPhoneChange = (cb: () => void) => { const m = matchMedia(PHONE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
const usePhone = () => useSyncExternalStore(onPhoneChange, () => matchMedia(PHONE).matches, () => false);

export default memo(function StatsScreens(props: { stats: StatsResponse | null; error: string | null }) {
  const phone = usePhone();
  const hold = useRef<HTMLDivElement>(null);
  const [on, failed] = useStatsMount(hold);
  return on && StatsSections ? <KeepScroll><StatsSections {...props} /></KeepScroll> : <StatsHold ref={hold} phone={phone} failed={failed} />;
});

let lastY = typeof window !== 'undefined' ? window.scrollY : 0;
if (typeof window !== 'undefined') window.addEventListener('scroll', () => { lastY = window.scrollY; }, { passive: true });
function KeepScroll({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const y = lastY;
    const keep = () => { if (!isPaging() && Math.abs(window.scrollY - y) > window.innerHeight / 2) window.scrollTo({ top: y, behavior: 'instant' }); };
    keep();
    const box = ref.current?.parentElement, ro = new ResizeObserver(() => { keep(); ro.disconnect(); });
    if (box) ro.observe(box);
    const stop = () => ro.disconnect();
    const t = setTimeout(stop, 500);
    return () => { clearTimeout(t); stop(); };
  }, []);
  return <><span ref={ref} hidden />{children}</>;
}

function useStatsMount(hold: React.RefObject<HTMLDivElement | null>): [boolean, boolean] {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (on) return;
    let done = false, live = true;
    const go = () => {
      if (done) return;
      done = true;
      lastY = window.scrollY;
      loadStats().then(() => { if (live) setOn(true); }, () => { done = false; if (live) setFailed(true); });
    };
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) go(); }, { rootMargin: '25% 0px' });
    if (hold.current) io.observe(hold.current);
    const gestures = ['keydown', 'wheel', 'touchstart', 'pointerdown'] as const;
    gestures.forEach(g => window.addEventListener(g, go, { passive: true, capture: true }));
    return () => {
      live = false;
      io.disconnect();
      gestures.forEach(g => window.removeEventListener(g, go, { capture: true }));
    };
  }, [on, hold]);
  return [on, failed];
}

function StatsHold({ phone, failed, ref }: { phone: boolean; failed: boolean; ref: React.Ref<HTMLDivElement> }) {
  const draftA = useSyncExternalStore(noSub, isDraftA, () => false);
  const note = failed ? <p role="status" className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-body leading-5 whitespace-nowrap" style={{ color: 'rgb(55, 53, 47)' }}>Stats did not load. Reload the page.</p> : null;
  if (phone) return (
    <div ref={ref} className="stats-room relative w-full">
      {draftA ? <section id="stats" data-screen aria-label="Stats" className={WINDOW}>{note}</section> : <>
        <section id="race" data-screen aria-label="Trends" className={WINDOW}><div id="stats" aria-hidden className="absolute top-0" />{note}</section>
        <section id="stats-table" data-screen aria-label="Profiles" className={WINDOW}>{note}</section>
        <section id="pairwise" data-screen aria-label="Matchups" className={WINDOW}>{note}</section>
      </>}
      <section id="about" data-screen aria-label="About" className={ABOUT_WINDOW}>{note}</section>
      <section id={END_SCREEN} data-screen data-end aria-label="Good to know" className={ABOUT_WINDOW}>{note}</section>
    </div>
  );
  return (
    <div ref={ref} className="stats-room relative isolate w-full">
      {SCREENS.map(id => (
        <div key={id} id={id} data-screen data-end={id === END_SCREEN || undefined} data-back={backOf(id)} aria-hidden={!failed || undefined} className="relative h-svh snap-start snap-always">{note}</div>
      ))}
    </div>
  );
}
