'use client';

import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, PresenceContext, motion, usePresence } from 'motion/react';
import { StatsMessage } from '@/components/StatsPanel';
import { ASIDE } from '@/components/stats/sizes';
import { PANEL_ID, openTile, tileGrown, useTiles } from '@/components/stats/tileMoves';
import { placeOf, scrollsIn } from '@/components/stats/tiles';
import type { StatsView } from '@/components/stats/useStatsView';
import { useRememberedBox } from '@/lib/boxes';
import { GLIDE } from '@/lib/glide';
import { isPhone, prefersReducedMotion } from '@/lib/layout';
import { CARD, CARD_SHADOW, HEADER, TITLE } from '@/components/ui';
import type { Tile } from '@/lib/statsScreens';
import { BLUE, TEXT } from '@/lib/tokens';

const statsZoom = () => (typeof window === 'undefined' || isPhone() ? 1 : parseFloat(document.documentElement.style.getPropertyValue('--sz')) || 1);
const toLayout = (p: { x: number; y: number }) => { const z = statsZoom(); return z === 1 ? p : { x: p.x / z, y: p.y / z }; };
export function StatsZoom({ children }: { children: React.ReactNode }) {
  return <MotionConfig transformPagePoint={toLayout}>{children}</MotionConfig>;
}

const HOME = { x: 0, y: 0 };
const TILES: Record<Tile, { title: string; cell: string; away: { x: number; y: number }; asideWhenOpen: boolean }> = {
  race: { title: 'Trends', cell: 'row-start-1 md:col-span-2', away: { x: 0, y: -1 }, asideWhenOpen: false },
  'stats-table': { title: 'Profiles', cell: 'row-start-2 md:col-start-1', away: { x: -1, y: 0 }, asideWhenOpen: true },
  pairwise: { title: 'Matchups', cell: 'row-start-2 md:col-start-2', away: { x: 1, y: 0 }, asideWhenOpen: true },
};

type PanelProps = { tile: Tile; view: StatsView; aside: React.ReactNode; children: React.ReactNode };

export default function Panel({ tile, view, aside, children }: PanelProps) {
  const place = useTiles(s => placeOf(s, tile));
  const { cell, away, asideWhenOpen } = TILES[tile];
  const blank = !view.stats && !view.error;
  const [ref, size, attrs] = useRememberedBox<HTMLDivElement>(PANEL_ID[tile], !blank);
  const smallHeight = useSmallHeight(ref, asideWhenOpen && place === 'small');
  return (
    <motion.div
      ref={ref}
      {...attrs}
      style={asideWhenOpen && place !== 'small' ? { ...size, minHeight: smallHeight } : size}
      layout
      layoutDependency={place}
      initial={false}
      animate={place === 'covered' ? { x: away.x * innerWidth / statsZoom(), y: away.y * innerHeight / statsZoom() } : HOME}
      transition={GLIDE}
      className={`flex flex-col min-h-0 min-w-0 ${cell}`}
    >
      <Card tile={tile} blank={blank}>
        <Header tile={tile} aside={view.stats && aside} />
        <Body tile={tile}>{view.stats ? children : <StatsMessage error={view.error} />}</Body>
      </Card>
    </motion.div>
  );
}

function useSmallHeight(ref: React.RefObject<HTMLElement | null>, small: boolean) {
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!small || !el) return;
    const ro = new ResizeObserver(() => setHeight(parseFloat(getComputedStyle(el).height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, small]);
  return height;
}

function opensOn(tile: Tile) {
  const open = (e: React.SyntheticEvent) => { e.preventDefault(); openTile(tile); };
  return {
    tabIndex: 0,
    onClick: (e: React.MouseEvent) => { if (!(e.target as Element).closest('a, button, select, input, label')) open(e); },
    onKeyDown: (e: React.KeyboardEvent) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) open(e); },
  };
}

function tileHasGrown() {
  window.dispatchEvent(new Event('glideend'));
  tileGrown();
}

function Card({ tile, blank, children }: { tile: Tile; blank: boolean; children: React.ReactNode }) {
  const place = useTiles(s => placeOf(s, tile)), front = useTiles(s => s.front === tile);
  const open = place === 'open', id = PANEL_ID[tile];
  return (
    <motion.section
      layout
      layoutDependency={place}
      initial={false}
      transition={GLIDE}
      onLayoutAnimationComplete={open ? tileHasGrown : undefined}
      id={id}
      aria-labelledby={`${id}-title`}
      inert={place === 'covered'}
      {...(place === 'small' ? opensOn(tile) : { tabIndex: -1 })}
      className={`${CARD} overflow-hidden ${open ? 'absolute inset-0' : 'relative flex-1'} ${open && TILES[tile].asideWhenOpen ? 'outline-none' : ''} ${front ? 'z-20' : 'z-0'} ${place === 'small' ? 'cursor-pointer' : ''} ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: CARD_SHADOW }}
    >
      {children}
    </motion.section>
  );
}

function Header({ tile, aside }: { tile: Tile; aside: React.ReactNode }) {
  const place = useTiles(s => placeOf(s, tile));
  const { title, asideWhenOpen } = TILES[tile];
  return (
    <motion.div layout="position" layoutDependency={place} transition={GLIDE} className={HEADER}>
      <h2 id={`${PANEL_ID[tile]}-title`} className={TITLE} style={{ color: TEXT }}>
        <span className={place === 'open' && asideWhenOpen ? '' : 'hover:underline'}>{title}</span>
      </h2>
      <div className="relative flex items-center gap-s4 min-w-0">
        {!asideWhenOpen && aside}
        <AnimatePresence initial={false}>
          {asideWhenOpen && place === 'open' && <Swap key="aside"><div className={`${ASIDE} added`}>{aside}</div></Swap>}
          {asideWhenOpen && place === 'small' && <Swap key="open" stay>{OPEN}</Swap>}
        </AnimatePresence>
        {!asideWhenOpen && place === 'small' && OPEN}
      </div>
    </motion.div>
  );
}

function Body({ tile, children }: { tile: Tile; children: React.ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const place = useTiles(s => placeOf(s, tile)), landed = useTiles(s => scrollsIn(s, tile));
  const open = place === 'open', whole = !TILES[tile].asideWhenOpen;
  useLayoutEffect(() => { if (!open && scroller.current) scroller.current.scrollTop = 0; }, [open]);
  const overflow = open && whole ? 'overflow-auto md:overflow-clip' : landed ? 'overflow-auto' : 'overflow-hidden';
  return (
    <motion.div ref={scroller} layout layoutDependency={place} layoutScroll transition={GLIDE} className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 ${overflow}`}>
      {children}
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
  const leaveUnshown = useEffectEvent(() => {
    if (present || shown !== null) return false;
    safeToRemove?.();
    return true;
  });
  const leaveFaded = useEffectEvent(() => { if (!present) safeToRemove?.(); });
  useEffect(() => {
    if (leaveUnshown()) return;
    let id = requestAnimationFrame(() => (id = requestAnimationFrame(() => setShown(present))));
    return () => cancelAnimationFrame(id);
  }, [present]);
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
    return stepFade(el, shown ? 1 : 0, shown ? IN_FADE : OUT_FADE, () => leaveFaded());
  }, [shown]);
  return (
    <div ref={ref} className={present ? '' : `absolute ${stay ? '' : 'right-0'} inset-y-0 flex items-center`} style={{ '--fade': start, opacity: 'var(--fade)' } as React.CSSProperties}>
      {children}
    </div>
  );
}
