import { useEffect } from "react";
import { isSideways, pageKey } from "@/components/paging/keys";
import { pageBy } from "@/components/paging/pageBy";
import { isPaging, resnap, scrollsInside } from "@/lib/paging";
import { isPhone } from "@/lib/layout";
import { screenRoom, wheelPaged, wheelPx, wheelStart, wheelStep } from "@/lib/wheel";

const TYPED_IN = 'input, select, textarea, [contenteditable], dialog';
const PRESSED_BY_SPACE = 'button, a, summary, [role=button], [role=checkbox], [role=switch]';
const elementOf = (e: Event) => (e.target instanceof Element ? e.target : null);

function usePagingKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dir = pageKey(e), at = elementOf(e);
      if (!dir || e.defaultPrevented || at?.closest(TYPED_IN) || (e.key === ' ' && at?.closest(PRESSED_BY_SPACE))) return;
      if (isSideways(e.key) ? at?.closest('.panel-scroll') : scrollsInside(at, dir)) return;
      e.preventDefault();
      pageBy(dir);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const stopsIn = (screen: HTMLElement) => [...screen.querySelectorAll('[class*="snap-start"]')]
  .filter(e => /start/.test(getComputedStyle(e).scrollSnapAlign)).map(e => e.getBoundingClientRect().top);

function roomAhead(dir: number) {
  const h = window.innerHeight;
  for (const screen of document.querySelectorAll<HTMLElement>('[data-screen]')) {
    const box = screen.getBoundingClientRect();
    if (box.top <= 1 && box.bottom >= h - 1) return screenRoom(box, () => stopsIn(screen), h, dir);
  }
  return { room: 0, ahead: null };
}

function usePagingWheel() {
  useEffect(() => {
    let wheel = wheelStart();
    const onWheel = (e: WheelEvent) => {
      const at = elementOf(e), dir = e.deltaY > 0 ? 1 : -1;
      if (e.ctrlKey || e.defaultPrevented || at?.closest('dialog')) return;
      const [next, act] = wheelStep(wheel, { t: e.timeStamp, dx: e.deltaX, dy: e.deltaY, px: wheelPx(e, window.innerHeight), inside: () => scrollsInside(at, dir), room: () => roomAhead(dir) });
      wheel = next;
      if (act.kind === 'native') return;
      e.preventDefault();
      if (act.kind === 'scroll') window.scrollBy({ top: act.by, behavior: 'instant' });
      else if (act.kind === 'snap') window.scrollBy({ top: act.by });
      else if (act.kind === 'page') wheel = wheelPaged(wheel, e.timeStamp, pageBy(act.dir));
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);
}

function useFocusSnap() {
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const at = elementOf(e);
      if (!at?.matches(':focus-visible') || at.closest('dialog')) return;
      const stats = document.getElementById('stats');
      requestAnimationFrame(() => !isPaging() && resnap(stats && at.closest('.stats-room') ? stats.getBoundingClientRect().top + window.scrollY : 0));
    };
    window.addEventListener('focusin', onFocus);
    return () => window.removeEventListener('focusin', onFocus);
  }, []);
}

function useRestSnap() {
  useEffect(() => {
    const onResize = () => !isPhone() && resnap();
    const onScrollEnd = () => !isPhone() && !isPaging() && resnap(0, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scrollend', onScrollEnd);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scrollend', onScrollEnd);
    };
  }, []);
}

export function usePagedInput() {
  usePagingKeys();
  usePagingWheel();
  useFocusSnap();
  useRestSnap();
}
