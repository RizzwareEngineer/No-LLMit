'use client';

import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, PresenceContext, motion, usePresence } from 'motion/react';
import { useRememberedBox } from '@/lib/boxes';
import { GLIDE } from '@/lib/glide';
import { isPhone, prefersReducedMotion } from '@/lib/layout';
import { CARD, CARD_SHADOW, HEADER, TITLE } from '@/components/ui';
import { BLUE, TEXT } from '@/lib/tokens';

const statsZoom = () => (typeof window === 'undefined' || isPhone() ? 1 : parseFloat(document.documentElement.style.getPropertyValue('--sz')) || 1);
const toLayout = (p: { x: number; y: number }) => { const z = statsZoom(); return z === 1 ? p : { x: p.x / z, y: p.y / z }; };
export function StatsZoom({ children }: { children: React.ReactNode }) {
  return <MotionConfig transformPagePoint={toLayout}>{children}</MotionConfig>;
}

export default function Panel({
  id,
  title,
  aside,
  extra,
  focused = false,
  covered = false,
  away = {},
  lifted = false,
  landed = false,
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
  landed?: boolean;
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
  const place = `${focused}|${covered}`;
  const [cell, size, attrs] = useRememberedBox<HTMLDivElement>(id, !blank);
  const hands = extra !== undefined;
  const opened = focused && hands;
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
      transition={GLIDE}
      className={`flex flex-col min-h-0 min-w-0 ${className}`}
    >
    <motion.section
      layout
      layoutDependency={place}
      initial={false}
      transition={GLIDE}
      onLayoutAnimationComplete={focused ? () => window.dispatchEvent(new CustomEvent('glideend', { detail: id })) : undefined}
      id={id}
      aria-labelledby={`${id}-title`}
      inert={covered}
      tabIndex={overview ? 0 : -1}
      onClick={overview ? e => {
        if (!(e.target as Element).closest('a, button, select, input, label')) open(e);
      } : undefined}
      onKeyDown={overview ? e => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && open(e) : undefined}
      className={`${CARD} overflow-hidden ${focused ? 'absolute inset-0' : 'relative flex-1'} ${opened ? 'outline-none' : ''} ${lifted ? 'z-20' : 'z-0'} ${overview ? 'cursor-pointer' : ''} ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: CARD_SHADOW }}
    >
      <motion.div layout="position" layoutDependency={place} transition={GLIDE} className={HEADER}>
        <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>
          <span className={opened ? '' : 'hover:underline'}>{title}</span>
        </h2>
        <div className="relative flex items-center gap-s4 min-w-0">
          {aside}
          <AnimatePresence initial={false}>
            {extra && <Swap key="extra">{extra}</Swap>}
            {hands && overview && <Swap key="open" stay>{OPEN}</Swap>}
          </AnimatePresence>
          {!hands && overview && OPEN}
        </div>
      </motion.div>
      <motion.div ref={scroller} layout layoutDependency={place} layoutScroll transition={GLIDE} className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 ${focused && (!hands || landed) ? `overflow-auto ${hands ? '' : 'md:overflow-clip'}` : 'overflow-hidden'}`}>
        {children}
      </motion.div>
    </motion.section>
    </motion.div>
  );
}

const OPEN = <span aria-hidden className="text-body font-semibold whitespace-nowrap" style={{ color: BLUE }}>Open ↓</span>;
const IN_FADE = [300, 80] as const, OUT_FADE = [120, 0] as const, MAX_STEP = 0.34;
function stepFade(el: HTMLElement, to: number, [ms, delay]: readonly [number, number], done?: () => void) {
  const was = parseFloat(el.style.getPropertyValue('--fade'));
  let v = Number.isNaN(was) ? 1 - to : was;
  const from = v;
  if (prefersReducedMotion() || from === to) { el.style.setProperty('--fade', String(to)); done?.(); return () => {}; }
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

function Swap({ stay = false, children }: { stay?: boolean; children: React.ReactNode }) {
  const [present, safeToRemove] = usePresence();
  const first = useContext(PresenceContext)?.initial === false;
  const [shown, setShown] = useState<boolean | null>(first || null);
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
    return stepFade(el, shown ? 1 : 0, shown ? IN_FADE : OUT_FADE, () => { if (!live.current) safeToRemove?.(); });
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className={present ? '' : `absolute ${stay ? '' : 'right-0'} inset-y-0 flex items-center`} style={{ '--fade': start, opacity: 'var(--fade)' } as React.CSSProperties}>
      {children}
    </div>
  );
}
