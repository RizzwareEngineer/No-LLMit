'use client';

import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, MotionConfig, PresenceContext, cubicBezier, motion, usePresence } from 'motion/react';
import { BLUE, TEXT } from '@/lib/stats';
import { useRememberedBox } from '@/lib/boxes';
import { isPhone } from '@/lib/layout';
import { snapTop } from '@/lib/snap';
import { fromCard } from '@/lib/statsScreens';
import { CARD, CARD_SHADOW, HEADER, SHADOW, Segmented, TITLE } from '@/components/ui';

export { CARD, CARD_SHADOW, HEADER, SHADOW, Segmented, TITLE };

const screens = () => [...document.querySelectorAll<HTMLElement>('[data-screen]')];
const topOf = (el: HTMLElement) => el.getBoundingClientRect().top + window.scrollY;

let pendingY: number | null = null;
let pendingId: string | null = null;
let clearTimer: ReturnType<typeof setTimeout> | undefined;
const settle = () => {
  pendingY = null;
  pendingId = null;
  clearTimeout(clearTimer);
};
export const stopPaging = settle;

export function pageBy(dir: 1 | -1) {
  if (performance.now() < heldUntil) { queued = dir; return true; }
  const y = pendingY ?? window.scrollY;
  const h = window.innerHeight;
  const list = screens();
  const tops = list.map(topOf);
  const here = list[tops.findIndex(t => Math.abs(t - y) < 2)];
  const card = fromCard(here?.dataset.back, dir);
  if (card.overview) {
    backToOverview();
    if (card.then !== null && performance.now() < heldUntil) queued = card.then;
    return true;
  }
  if (dir > 0 && here?.hasAttribute('data-end')) return false;
  let top = dir > 0 ? tops.find(t => t > y + 1) : tops.findLast(t => t < y - 1);
  if (top === undefined) return false;
  top = dir > 0 ? Math.min(top, y + h) : Math.max(top, y - h);
  const at = top;
  scrollToTop(Math.min(top, document.documentElement.scrollHeight - h), list[tops.findIndex(t => Math.abs(t - at) < 2)]?.id ?? '');
  return true;
}

export const OPEN_STATS = 'open-stats';
const QUEUED_MS = 80;

export function pageTo(id: string, instant = false) {
  const el = document.getElementById(id);
  if (el) scrollToTop(topOf(el), id, instant);
}

let heldUntil = 0, queued: 1 | -1 | null = null, release: ReturnType<typeof setTimeout> | undefined;
export const hold = (ms: number) => {
  heldUntil = performance.now() + ms;
  clearTimeout(release);
  release = setTimeout(() => {
    const dir = queued;
    queued = null;
    if (dir !== null && performance.now() >= heldUntil) pageBy(dir);
  }, Math.max(0, ms) + QUEUED_MS);
};

let onScreen = '';
const listeners = new Set<() => void>();
export const currentScreen = () => onScreen;
export function setScreen(id: string) {
  if (id === onScreen) return;
  onScreen = id;
  listeners.forEach(l => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};
export const useScreen = () => useSyncExternalStore(subscribe, currentScreen, () => '');
export const backToOverview = () => window.dispatchEvent(new Event('overview'));
let asked: string | null = null;
export const takePart = () => { const p = asked; asked = null; return p; };
export function openPart(part: string) {
  flushSync(() => window.dispatchEvent(new CustomEvent('tileopen', { detail: part })));
  if (!document.getElementById(part)) asked = part;
  const el = document.getElementById(part) ?? document.getElementById('stats');
  if (el && Math.abs(el.getBoundingClientRect().top) > 1) pageTo(el.id);
}
export const pageToStats = (instant = false) => pageTo(document.querySelector('.stats-room > section[data-screen]:not(#about)')?.id ?? 'stats', instant);

export const isPaging = () => pendingId !== null;
let restY: number | null = null;

export function resnap(min = 0, travel = false) {
  const target = pendingId !== null ? document.getElementById(pendingId) : null;
  const list = screens();
  const y = window.scrollY;
  const h = window.innerHeight;
  settle();
  let el = target;
  if (!el) {
    const inside = list.find(s => { const t = topOf(s); return t <= y + 1 && y + h <= t + s.offsetHeight + 1; });
    if (inside && topOf(inside) >= min) { restY = y; return; }
    const shown = list.filter(s => topOf(s) >= min - 1), top = snapTop(shown.map(topOf), y, travel ? restY : null, h);
    el = shown.find(s => topOf(s) === top) ?? null;
  }
  if (el) restY = topOf(el);
  if (!el || Math.abs(topOf(el) - y) < 1) return;
  window.dispatchEvent(new CustomEvent('screenchange', { detail: el.id }));
  window.scrollTo({ top: topOf(el), behavior: 'instant' });
}

function scrollToTop(top: number, id: string, instant = false) {
  pendingY = top;
  pendingId = id || null;
  clearTimeout(clearTimer);
  clearTimer = setTimeout(settle, 1000);
  window.addEventListener('scrollend', () => resnap(), { once: true });
  window.dispatchEvent(new CustomEvent('screenchange', { detail: id }));
  window.scrollTo(instant ? { top, behavior: 'instant' } : { top });
}

export function scrollsInside(el: Element | null, dir: number) {
  for (; el && el !== document.documentElement && el !== document.body; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY !== 'auto' && overflowY !== 'scroll') || el.scrollHeight - el.clientHeight <= 2) continue;
    if (dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop >= 1) return true;
  }
  return false;
}

const statsZoom = () => (typeof window === 'undefined' || isPhone() ? 1 : parseFloat(document.documentElement.style.getPropertyValue('--sz')) || 1);
const toLayout = (p: { x: number; y: number }) => { const z = statsZoom(); return z === 1 ? p : { x: p.x / z, y: p.y / z }; };
export function StatsZoom({ children }: { children: React.ReactNode }) {
  return <MotionConfig transformPagePoint={toLayout}>{children}</MotionConfig>;
}

export const FILL = 'absolute inset-x-0 top-0 h-(--fill-h) max-md:inset-y-0 max-md:mb-auto max-md:max-h-full max-md:h-fit';
export const GLIDE_MS = 500;
const glideEase = cubicBezier(0.22, 1, 0.36, 1);
export const GLIDE = { duration: GLIDE_MS / 1000, ease: (t: number) => { const v = glideEase(t); return v > 1 - 3e-4 ? 1 : v; } } as const;
export const NONE = { duration: 0 } as const;
export const OUT = { duration: 0.12, ease: 'easeOut' } as const;

export default function Panel({
  id,
  title,
  aside,
  extra,
  focused = false,
  covered = false,
  away = {},
  lifted = false,
  snap = false,
  fit,
  blank = false,
  onOpen,
  className = '',
  children,
}: {
  id: string;
  title: React.ReactNode;
  aside?: React.ReactNode;
  extra?: React.ReactNode;
  focused?: boolean;
  covered?: boolean;
  away?: { x?: number; y?: number };
  lifted?: boolean;
  snap?: boolean;
  fit?: number | 'content' | 'fill';
  blank?: boolean;
  onOpen: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const overview = !focused && !covered;
  const open = (e: React.SyntheticEvent) => {
    e.preventDefault();
    onOpen();
  };
  const move = snap ? NONE : GLIDE;
  const place = `${focused}|${covered}|${fit}`;
  const [cell, size, attrs] = useRememberedBox<HTMLDivElement>(id, !blank);
  const hands = extra !== undefined;
  const [landed, setLanded] = useState(place);
  const scroller = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number>();
  useLayoutEffect(() => {
    const el = cell.current;
    if (!hands || !overview || !el) return;
    const ro = new ResizeObserver(() => setHeld(parseFloat(getComputedStyle(el).height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hands, overview, cell]);
  useLayoutEffect(() => { if (!focused && scroller.current) scroller.current.scrollTop = 0; }, [focused]);
  return (
    <motion.div
      ref={cell}
      {...attrs}
      style={hands && !overview ? { ...size, minHeight: held } : size}
      layout
      layoutDependency={place}
      initial={false}
      animate={covered ? { x: (away.x ?? 0) * innerWidth / statsZoom(), y: (away.y ?? 0) * innerHeight / statsZoom() } : { x: 0, y: 0 }}
      transition={move}
      className={`flex flex-col min-h-0 min-w-0 ${className}`}
    >
    <motion.section
      layout
      layoutDependency={place}
      initial={false}
      transition={move}
      onLayoutAnimationComplete={focused ? () => { setLanded(place); window.dispatchEvent(new CustomEvent('glideend', { detail: id })); } : undefined}
      id={id}
      aria-labelledby={`${id}-title`}
      inert={covered}
      tabIndex={overview ? 0 : -1}
      onClick={overview ? e => {
        if (!(e.target as Element).closest('a, button, select, input, label')) open(e);
      } : undefined}
      onKeyDown={overview ? e => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && open(e) : undefined}
      className={`${CARD} overflow-hidden ${!focused ? 'relative flex-1' : fit === undefined ? 'absolute inset-0' : fit === 'fill' ? FILL : `absolute inset-x-0 inset-y-0 mb-auto max-h-full ${fit === 'content' ? 'h-fit' : ''}`} ${lifted ? 'z-20' : 'z-0'} ${overview ? 'cursor-pointer' : ''} ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: CARD_SHADOW, height: focused && typeof fit === 'number' ? fit : undefined }}
    >
      <motion.div layout="position" layoutDependency={place} transition={move} className={HEADER}>
        <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>
          <span className="hover:underline">{title}</span>
        </h2>
        <div className="relative flex items-center gap-4 min-w-0">
          {aside}
          <AnimatePresence initial={false}>
            {extra && <Swap key="extra" snap={snap}>{extra}</Swap>}
            {hands && overview && <Swap key="open" snap={snap} stay>{OPEN}</Swap>}
          </AnimatePresence>
          {!hands && overview && OPEN}
        </div>
      </motion.div>
      <motion.div ref={scroller} layout layoutDependency={place} layoutScroll transition={move} className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 ${focused && (!hands || snap || landed === place) ? `overflow-auto ${hands ? '' : 'md:overflow-clip'}` : 'overflow-hidden'}`}>
        {children}
      </motion.div>
    </motion.section>
    </motion.div>
  );
}

export const OPEN = <span aria-hidden className="text-body font-medium whitespace-nowrap" style={{ color: BLUE }}>Open ↓</span>;
const IN_FADE = [300, 80] as const, OUT_FADE = [120, 0] as const, MAX_STEP = 0.34;
function stepFade(el: HTMLElement, to: number, [ms, delay]: readonly [number, number], done?: () => void) {
  const was = parseFloat(el.style.getPropertyValue('--fade'));
  let v = Number.isNaN(was) ? 1 - to : was;
  const from = v;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) { el.style.setProperty('--fade', String(to)); done?.(); return () => {}; }
  let t0 = 0, id = 0;
  const tick = (now: number) => {
    t0 ||= now;
    const t = Math.min(1, Math.max(0, (now - t0 - delay) / ms)), want = t >= 1 ? to : from + (to - from) * (1 - (1 - t) ** 2);
    v = to > from ? Math.min(want, v + MAX_STEP) : Math.max(want, v - MAX_STEP);
    el.style.setProperty('--fade', String(v));
    if (v === to) { done?.(); return; }
    id = requestAnimationFrame(tick);
  };
  id = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(id);
}

function Swap({ snap, stay = false, children }: { snap: boolean; stay?: boolean; children: React.ReactNode }) {
  const [present, safeToRemove] = usePresence();
  const first = useContext(PresenceContext)?.initial === false;
  const [shown, setShown] = useState<boolean | null>(snap || first || null);
  const [start] = useState(shown ? 1 : 0);
  const live = useRef(present);
  useLayoutEffect(() => { live.current = present; });
  useEffect(() => {
    if (!present && shown === null) return safeToRemove?.();
    let id = requestAnimationFrame(() => (id = requestAnimationFrame(() => setShown(present))));
    return () => cancelAnimationFrame(id);
  }, [present]); // eslint-disable-line react-hooks/exhaustive-deps
  const ref = useRef<HTMLDivElement>(null), at = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current, box = el?.offsetParent as HTMLElement | null;
    if (!stay || !el || !box) return;
    if (present) at.current = el.offsetLeft + box.offsetLeft;
    else if (at.current !== null) el.style.left = `${at.current - box.offsetLeft}px`;
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || shown === null) return;
    if (shown && snap) { el.style.setProperty('--fade', '1'); return; }
    return stepFade(el, shown ? 1 : 0, shown ? IN_FADE : OUT_FADE, () => { if (!live.current) safeToRemove?.(); });
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className={present ? '' : `absolute ${stay ? '' : 'right-0'} inset-y-0 flex items-center`} style={{ '--fade': start, opacity: 'var(--fade)' } as React.CSSProperties}>
      {children}
    </div>
  );
}

export function Added({ still = false, children }: { still?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [start] = useState(still ? 1 : 0);
  useLayoutEffect(() => (still || !ref.current ? undefined : stepFade(ref.current, 1, IN_FADE)), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className="added" style={{ '--fade': start, opacity: 'var(--fade)' } as React.CSSProperties}>{children}</div>;
}


export const NEXT_BUTTON = 'flex items-center justify-center gap-2 rounded-full border h-10 px-5 text-body leading-5 font-semibold bg-white hover:bg-[rgba(55,53,47,0.04)] shadow-sm';
export const PILL_MIN = 'min-w-28';
export const NEXT_STYLE = { color: 'rgb(55, 53, 47)', borderColor: 'rgba(55, 53, 47, 0.2)' };


