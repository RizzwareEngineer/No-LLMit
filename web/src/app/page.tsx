"use client";

import { useCallback, useMemo, useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { MotionConfig } from "motion/react";
import { ArrowLeft, CircleNotch, Info, SquaresFour } from "@phosphor-icons/react";
import PokerTable from "@/components/PokerTable";
import WinningsPanel from "@/components/WinningsPanel";
import LandingFill, { useFill } from "@/components/LandingFill";
import Fit from "@/components/Fit";
const MAC_TABLE_W = 819;
const PICTURED_TAP = "[&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:-inset-y-[24px] [&_button]:after:content-['']";
const noSub = () => () => {};
import ReasoningPanel, { Caption } from "@/components/ReasoningPanel";
import SoundToggle, { UnitToggle } from "@/components/SoundToggle";
import UsageIndicator, { useUsage } from "@/components/UsageIndicator";
import StatsSections from "@/components/StatsScreens";
import { LiveCtx, liveValueOf } from "@/components/about/live";
import PlaySoonButton from "@/components/PlaySoonButton";
import { ModelDrawer, loadDrawer, onDrawerLoaded } from "@/lib/drawer";
import StickyBar, { PhoneBar } from "@/components/StickyBar";
import StatsButton from "@/components/StatsButton";
import { barPlace } from "@/lib/aboutData";
import TabBar, { type Tab } from "@/components/TabBar";
import SessionProgress from "@/components/SessionProgress";
import DevPace from "@/components/DevPace";
import { setTypingPace } from "@/components/TypewriterText";
import { isSoundOn, unlockOnFirstGesture } from "@/lib/sound";
import { useGameState } from "@/hooks/useGameState";
import { EARLY_STREAM } from "@/lib/api";
import { NEXT_BUTTON, NEXT_STYLE, PILL_MIN, OPEN_STATS, backToOverview, isPaging, pageBy, pageTo, pageToStats, resnap, scrollsInside, stopPaging, useScreen } from "@/components/Section";
import { holdBoxes, useFillIn, useRememberedBox } from "@/lib/boxes";
import { MUTED, BLUE } from "@/lib/stats";
import { PHONE, PICTURE_ARGS, fitPicture, isPhone, isDraftA, pictureK } from "@/lib/layout";
import { parseShells, useShellsKey, CardLookContext, setPageCardLook, useCardLookParam, OVERVIEW_FIRST, backToTables as toAllTables, backToLanding, clearFocus, defaultTableOf, openAllTables, pushFocus, urlIsLanding, useEdges, useFocusParam, useLayout, useTablesOverview, useTallTable } from "@/lib/tableSwitches";
import { type Anim, nextAnim, stageKeyOf, targetOf } from "@/lib/overviewMachine";
import TablesOverview, { EASE, Edge, ZOOM_MS, stakesLabel, tableLabel, type EdgeRoom } from "@/components/TablesOverview";
import { type Dir, gridOf, neighbourKey, placeOf } from "@/lib/tableGrid";
import { STEP } from "@/lib/tables";
import { shellTables } from "@/lib/shells";
import { NavPill, useFadeIn } from "@/components/TableNav";
import { navPlace, type NavRoom, type NavWidths } from "@/lib/navPlace";
import { stageScale } from "@/lib/stageFit";
import { wheelPaged, wheelStart, wheelStep } from "@/lib/wheel";
import { TABLE_W } from "@/lib/sizes";
import { type ViewReason, reasonWholeOf, viewReasonOf } from "@/lib/tableMotion";
import { elapsedClock } from "@/lib/time";

const isModelHash = (h: string) => h.startsWith("#model=");
let lastHash = "";
let openedInPage = false;
let goingBack = false;
const subscribeHash = (cb: () => void) => {
  lastHash = window.location.hash;
  openedInPage = false;
  const onChange = () => {
    const h = window.location.hash;
    if (isModelHash(h) && !isModelHash(lastHash)) openedInPage = true;
    lastHash = h;
    goingBack = false;
    cb();
  };
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};
const closeModel = () => {
  if (!isModelHash(window.location.hash) || goingBack) return;
  if (openedInPage) {
    openedInPage = false;
    goingBack = true;
    history.back();
    return;
  }
  history.replaceState(history.state, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
};

function TitleBlock({ as: H = 'h1', className, about = true }: { as?: 'h1' | 'p'; className: string; about?: boolean }) {
  return (
    <div className={className}>
      <H className="text-display font-bold text-balance" style={{ color: 'rgb(55, 53, 47)', lineHeight: 1.1 }}>No-LLMit</H>
      <p className="text-body" style={{ color: MUTED }}>
        Spectate (or play against) SOTA LLMs in a No Limit Texas Hold&apos;em cash game.{about && ' '}
        {about && <Link
          href="/about"
          onClick={e => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pageTo('about', isPhone()); } }}
          className="underline underline-offset-2 decoration-1 decoration-[rgba(31,111,196,0.4)]"
          style={{ color: BLUE }}
        >
          ⓘ About
        </Link>}
      </p>
    </div>
  );
}

function fitStage(phone: string, scale: typeof stageScale) {
  const stage = document.querySelector<HTMLElement>('.stage-zoom'), screen = stage?.closest('section');
  if (!stage || !screen) return;
  const root = document.documentElement;
  const box = (e: Element) => e.getBoundingClientRect();
  const kp = parseFloat(root.style.getPropertyValue('--k')) || 1;
  let k = 1;
  if (window.matchMedia(phone).matches) stage.style.zoom = '';
  else {
    const cs = getComputedStyle(screen);
    const kids = [...screen.children];
    const k0 = box(screen).width / screen.offsetWidth || 1;
    const half = (v: number) => Math.round(v * 2) / 2;
    const chrome = half((box(kids[kids.length - 1]).bottom - box(kids[0]).top - box(stage).height) / k0
      + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom));
    const col = parseFloat(root.style.getPropertyValue('--col-w')) || box(screen).width;
    const W = half(Math.min(box(screen).width, col) / kp), H = half(root.clientHeight / kp), sw = stage.offsetWidth, sh = stage.offsetHeight;
    const [z, pk] = scale(W, H, chrome, sw, sh);
    k = pk;
    stage.style.zoom = String(z);
  }
  const K = k * kp;
  screen.style.zoom = K !== 1 ? String(K) : '';
  screen.style.minHeight = K !== 1 ? `calc(100svh / ${K})` : '';
  const w = parseFloat(root.style.getPropertyValue('--col-w')) || Math.min(box(stage).width, box(screen).width);
  document.documentElement.style.setProperty('--sz', String(Math.floor((k < 1 ? w / kp / 1480 : Math.max(0.85, w / kp / 1480)) * kp * 10000) / 10000));
}
const BEFORE_PAINT = `(${fitPicture})(${PICTURE_ARGS});(${fitStage})(${JSON.stringify(PHONE)},${stageScale});(${holdBoxes})(true)`;
const fit = () => fitStage(PHONE, stageScale);

const PAGE_KEYS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 };

function roomInside(dir: number) {
  const h = window.innerHeight;
  for (const s of document.querySelectorAll<HTMLElement>('[data-screen]')) {
    const r = s.getBoundingClientRect();
    if (r.top > 1 || r.bottom < h - 1) continue;
    if (r.height <= h + 8) return { room: 0, ahead: null };
    let room = dir > 0 ? r.bottom - h : -r.top, ahead: number | null = null;
    for (const e of s.querySelectorAll<HTMLElement>('[class*="snap-start"]')) {
      if (!/start/.test(getComputedStyle(e).scrollSnapAlign)) continue;
      const t = e.getBoundingClientRect().top;
      if (dir > 0 && t > -1) room = Math.min(room, t - h);
      if (dir < 0 && t < h + 1) room = Math.min(room, -t);
      if (dir > 0 && t > 1 && t <= h + 1) ahead = Math.min(ahead ?? t, t);
    }
    return { room: Math.max(0, room), ahead };
  }
  return { room: 0, ahead: null };
}

function useHeld(v: string | null) {
  const [held, setHeld] = useState(v);
  if (v && v !== held) setHeld(v);
  return v ?? held;
}

const ARROWS: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
type Box = { left: number; top: number; width: number; height: number };
const stageParts = (stage: HTMLElement) => ({
  table: stage.querySelector<HTMLElement>('[data-desk-table]')!,
  panels: [stage.querySelector<HTMLElement>('#phone-stats'), stage.querySelector<HTMLElement>('[data-reasoning]')].filter(e => !!e),
});
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const panelsOut = (panels: HTMLElement[]) => panels.map(p => p.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduced() ? 0 : 140, easing: 'ease-out', fill: 'forwards' }));
const stop = (...els: (HTMLElement | null | undefined)[]) => els.forEach(e => e?.getAnimations().forEach(a => a.cancel()));
const navParts = () => [...document.querySelectorAll<HTMLElement>('[data-table-nav], [data-edge], [data-all-tables-button]')];
const SLIDE_MS = 380, SLIDE_GAP = 48, SLIDE_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';
function ghostOf(table: HTMLElement) {
  const g = table.cloneNode(true) as HTMLElement;
  g.removeAttribute('data-desk-table');
  g.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
  g.querySelectorAll('[data-flight], [data-deck]').forEach(e => e.remove());
  g.setAttribute('data-slide-ghost', '');
  g.setAttribute('aria-hidden', 'true');
  g.inert = true;
  return g;
}

type Rect = { left: number; top: number; right: number; bottom: number };
function navRoomOf(screen: HTMLElement, main: HTMLElement, stage: HTMLElement, inPx: (r: DOMRect) => Rect, win: Rect, k: number): NavRoom {
  const cut = parseFloat(getComputedStyle(screen).overflowClipMargin) || 0;
  const edge = { left: Math.max(win.left, -cut), top: win.top, right: Math.min(win.right, screen.offsetWidth + cut), bottom: win.bottom };
  const r4 = (r: Rect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  const at = (e: Element | null) => (e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' ? r4(inPx(e.getBoundingClientRect())) : null);
  const textAt = (e: Element) => { if (getComputedStyle(e).visibility === 'hidden') return null; const g = document.createRange(); g.selectNodeContents(e); const b = g.getBoundingClientRect(); return b.width ? r4(inPx(b)) : null; };
  const union = (bs: (Rect | null)[]) => { const v = bs.filter((b): b is Rect => !!b); return v.length ? { left: Math.min(...v.map(b => b.left)), top: Math.min(...v.map(b => b.top)), right: Math.max(...v.map(b => b.right)), bottom: Math.max(...v.map(b => b.bottom)) } : null; };
  const heads = [...main.parentElement!.children].slice(0, [...main.parentElement!.children].indexOf(main));
  const row = screen.querySelector('[data-status-row]'), status = row ? union([...row.children].map(at)) : null;
  const line = screen.querySelector('[data-session-progress]'), lineBox = line?.getClientRects().length ? r4(inPx(line.getBoundingClientRect())) : null;
  const avoid = [
    ...heads.flatMap(h => [...h.querySelectorAll('h1, p')].map(textAt)),
    ...heads.flatMap(h => [...h.querySelectorAll('button, a')].map(at)),
    lineBox,
    ...[...stage.querySelectorAll('[data-seat]')].map(at),
    status,
    ...['[data-all-tables-button]', '[data-about-pill]', '[data-stats-button]'].map(q => at(screen.querySelector(q))),
  ].filter((b): b is Rect => !!b && b.right > b.left);
  const t = r4(inPx(stage.querySelector('[data-desk-table]')!.getBoundingClientRect())), st = r4(inPx(stage.getBoundingClientRect()));
  const side = at(stage.querySelector('#phone-stats'));
  const head = Math.max(...heads.map(at).map(b => b?.bottom ?? -Infinity), lineBox?.bottom ?? -Infinity, edge.top);
  return {
    win: edge, table: t, head, status, k, avoid,
    stage: { left: Math.min(st.left, t.left), top: st.top, right: Math.max(st.right, side?.right ?? st.right), bottom: st.bottom },
    corner: at(screen.querySelector('[data-all-tables-button]')),
    stats: at(screen.querySelector('[data-stats-button]')),
  };
}

let pillCanvas: CanvasRenderingContext2D | null = null;
function pillWidths(label: string, stakes: string): NavWidths {
  const btn = document.querySelector('[data-stats-button]');
  pillCanvas ??= document.createElement('canvas').getContext('2d');
  const fs = btn ? getComputedStyle(btn) : null, c = pillCanvas;
  const w = (t: string) => (c && fs ? (c.font = `${fs.fontWeight} ${fs.fontSize} ${fs.fontFamily}`, Math.ceil(c.measureText(t).width)) : t.length * 9) + 16 + 8 + 40 + 2 + 4;
  return { full: w(label), compact: w(stakes) };
}

function AboutPill() {
  return (
    <Link href="/about" data-about-pill data-pill
      onClick={e => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pageTo('about', false); } }}
      className={`absolute z-20 right-0 top-s4 max-md:hidden outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)] ${NEXT_BUTTON} ${PILL_MIN}`}
      style={NEXT_STYLE}>
      <Info size={16} weight="bold" aria-hidden style={{ color: BLUE }} /> About
    </Link>
  );
}

const QUIET_ICON = { color: 'rgba(55, 53, 47, 0.6)' };
function AllTables({ ref, at, still, open = false, onClick, warm }: { ref: React.RefObject<HTMLButtonElement | null>; at: { left: number; top: number }; still: boolean; open?: boolean; onClick: () => void; warm?: () => void }) {
  useFadeIn(ref);
  return (
    <button ref={ref} type="button" data-all-tables-button data-pill data-all-tables-open={open || undefined} onClick={onClick} onPointerEnter={warm} onPointerDown={warm} onFocus={warm}
      className={`absolute z-20 whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)] ${NEXT_BUTTON}`}
      style={{ ...NEXT_STYLE, ...at, pointerEvents: still ? 'none' : undefined }}>
      {open ? <SquaresFour size={16} weight="bold" aria-hidden style={QUIET_ICON} /> : <ArrowLeft size={16} weight="bold" aria-hidden style={QUIET_ICON} />} All tables
    </button>
  );
}

function LandingBack({ label, at, still, onClick }: { label: string; at: { left: number; top: number }; still: boolean; onClick: () => void }) {
  const ref = useFadeIn<HTMLButtonElement>();
  return (
    <button ref={ref} type="button" data-landing-back data-pill onClick={onClick}
      className={`absolute z-20 whitespace-nowrap tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)] ${NEXT_BUTTON}`}
      style={{ ...NEXT_STYLE, ...at, pointerEvents: still ? 'none' : undefined }}>
      <ArrowLeft size={16} weight="bold" aria-hidden style={QUIET_ICON} /> Back to {label}
    </button>
  );
}

export default function Home() {
  const mounted = useLayout(), desk = mounted !== 'phone', phone = mounted !== 'desk';
  const focusParam = useFocusParam();
  const switchOn = useTablesOverview();
  const [multi, setMulti] = useState(false);
  const overviewOn = multi;
  const [shown, setShown] = useState<string | null | undefined>(undefined);
  const [anim, setAnim] = useState<Anim | null>(null);
  const [landingMode, setLandingMode] = useState(false);
  const stageKey = useHeld(overviewOn ? stageKeyOf(shown, anim) : focusParam);
  const game = useGameState(stageKey);
  const {
    gameState,
    dealAt,
    connection,
    gaveUp,
    tableNotice,
    displayState,
    clock,
    buttonDetermination,
    stats,
    tables,
    retry,
  } = game;
  const multiNow = mounted === 'desk' && tables.length > 1;
  if (multiNow !== multi) setMulti(multiNow);
  useEffect(() => setTypingPace(gameState?.pace), [gameState?.pace]);
  useEffect(() => {
    if (!isSoundOn()) return;
    const once = unlockOnFirstGesture();
    return () => { window.removeEventListener('pointerdown', once); window.removeEventListener('keydown', once); };
  }, []);

  const [elapsedTime, setElapsedTime] = useState<string>('00:00:00');
  const [counting, setCounting] = useState(false);
  const { usage, error: usageError } = useUsage(connection !== 'connecting');
  const watching = usageError ? undefined : usage?.table?.spectators;
  const isLive = connection === 'open' && !tableNotice;
  const bar = connection === 'down';
  const statusKnown = connection === 'down' || (!!gameState && (!!usage || usageError));
  const handKnown = statusKnown && (gameState?.handNumber ?? 0) > 0;

  useLayoutEffect(() => {
    if (!gameState?.gameStartTime) return;
    
    const serverStartTime = new Date(gameState.gameStartTime);
    
    const updateTimer = () => {
      setElapsedTime(elapsedClock(serverStartTime.getTime(), Date.now()));
    };
    
    updateTimer();
    
    const interval = setInterval(updateTimer, 1000);

    return () => clearInterval(interval);
  }, [gameState?.gameStartTime]);

  const players = gameState?.players || [];
  const pot = gameState?.pot || 0;
  const communityCards = gameState?.communityCards || [];
  const street = gameState?.street || 'preflop';
  const currentPlayerIdx = displayState?.playerIdx ?? (gameState?.currentPlayerIdx ?? -1);
  const stakes = gameState?.stakes || { smallBlind: 5, bigBlind: 10 };
  const handNumber = gameState?.handNumber || 0;
  const turnKey = displayState ? `${handNumber}:${displayState.turn}` : '';
  const winners = gameState?.winners || [];
  const reasonKey = displayState?.reason ? `${turnKey}|${displayState.reason}` : '';
  const [viewReason, setViewReason] = useState<ViewReason>({ key: stageKey, reason: null });
  const nextViewReason = viewReasonOf(viewReason, overviewOn, stageKey, !!anim, reasonKey);
  if (nextViewReason !== viewReason) setViewReason(nextViewReason);
  const reasonWhole = reasonWholeOf(viewReason, overviewOn, stageKey, reasonKey);
  const isHandComplete = street === 'complete';

  const statsError = !stats && gaveUp ? "can't reach the game server" : null;
  const seatStats = useMemo(() => (stats ? Object.fromEntries(stats.models.map(m => [m.name, m])) : undefined), [stats]);

  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => '');
  const draftA = useSyncExternalStore(noSub, isDraftA, () => false);
  const fill = useFill();
  const tall = useTallTable();
  useEffect(() => {
    if (!window.location.hash || isModelHash(window.location.hash)) return;
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
    const top = () => window.scrollTo({ top: 0, behavior: "instant" });
    top();
    if (document.readyState !== "complete") window.addEventListener("load", top, { once: true });
  }, []);
  useEffect(() => {
    let asked = false;
    try { asked = sessionStorage.getItem(OPEN_STATS) === '1'; } catch {}
    if (!asked) return;
    let tries = 0, t: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      if (!document.getElementById(isPhone() ? 'phone-stats' : 'stats') && tries++ < 40) { t = setTimeout(go, 100); return; }
      try { sessionStorage.removeItem(OPEN_STATS); } catch {}
      if (!isPhone()) pageTo('stats', true);
      else if (isDraftA()) pageToStats(true);
      else pageTo('phone-stats', true);
    };
    const start = () => { t = setTimeout(go, 150); };
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start, { once: true });
    return () => { clearTimeout(t); window.removeEventListener('load', start); };
  }, []);
  const drawerSlug = hash.startsWith('#model=') ? hash.slice('#model='.length) : null;
  const [drawerEver, setDrawerEver] = useState(false);
  const [drawerFailed, setDrawerFailed] = useState(false);
  useEffect(() => {
    if (!drawerSlug || drawerEver) return;
    let live = true;
    loadDrawer().then(() => { if (live) { setDrawerFailed(false); setDrawerEver(true); } }, () => { if (live) { setDrawerFailed(true); closeModel(); } });
    return () => { live = false; };
  }, [drawerSlug, drawerEver]);
  useEffect(() => onDrawerLoaded(() => setDrawerFailed(false)), []);
  useEffect(() => {
    if (!drawerFailed) return;
    const clear = () => setDrawerFailed(false);
    const t = setTimeout(clear, 6000);
    addEventListener('pointerdown', clear, { capture: true, passive: true });
    addEventListener('keydown', clear, { capture: true, passive: true });
    return () => { clearTimeout(t); removeEventListener('pointerdown', clear, { capture: true }); removeEventListener('keydown', clear, { capture: true }); };
  }, [drawerFailed]);
  useEffect(() => {
    const near = (e: Event) => { if (e.target instanceof Element && e.target.closest('a[href^="#model="]')) { loadDrawer().catch(() => {}); off(); } };
    const off = () => { removeEventListener('pointerover', near, true); removeEventListener('touchstart', near, true); };
    addEventListener('pointerover', near, { capture: true, passive: true });
    addEventListener('touchstart', near, { capture: true, passive: true });
    return off;
  }, []);

  const screen = useScreen();

  const edges = useEdges();
  const cardLook = useCardLookParam();
  useEffect(() => setPageCardLook(cardLook), [cardLook]);
  const keys = useMemo(() => tables.map(t => t.key), [tables]);
  const defaultKey = defaultTableOf(keys), urlLanding = !focusParam && !switchOn;
  const target = targetOf(focusParam, keys) ?? (switchOn ? null : defaultKey);
  const landingView = overviewOn && (anim?.kind === 'in' ? urlLanding : landingMode);
  const reserve = useMemo(() => overviewOn && !landingView ? { hands: tables.map(t => `Hand #${t.gameState?.handNumber || '0'}`), stakes: tables.map(t => `${t.gameState?.stakes.smallBlind ?? 0}/${t.gameState?.stakes.bigBlind ?? 0}`) } : undefined, [overviewOn, landingView, tables]);
  const atRest = !anim, hidden = overviewOn && shown === null && atRest;
  const showOverview = overviewOn && (shown === null || anim?.kind === 'in' || anim?.kind === 'out');
  const chrome = overviewOn && !!shown && atRest;
  const navShown = overviewOn && !!shown && !landingView && (atRest || anim?.kind === 'out' || anim?.kind === 'slideOut');
  const landingShown = overviewOn && !!shown && landingView && (atRest || anim?.kind === 'out');
  const backShown = overviewOn && shown === null && (atRest || anim?.kind === 'in');
  const defaultTable = tables.find(t => t.key === defaultKey);
  const [overviewEver, setOverviewEver] = useState(false);
  if (overviewOn && !overviewEver && (switchOn || !!focusParam || !!anim || shown === null)) setOverviewEver(true);
  const warm = useCallback(() => setOverviewEver(true), []);
  const openAll = () => { flushSync(() => setOverviewEver(true)); openAllTables(); };
  const mainRef = useRef<HTMLDivElement>(null), statsButton = useRef<HTMLButtonElement>(null), overlay = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const animId = useRef(0);
  const ghost = useRef<HTMLElement | null>(null);
  const dropGhost = () => { ghost.current?.remove(); ghost.current = null; };
  const [room, setRoom] = useState<{ overview: Box; edges: Partial<Record<Dir, EdgeRoom>>; back: { left: number; top: number }; k: number; w: number; nav: NavRoom } | null>(null);
  const shellsN = parseShells(useShellsKey())?.n ?? 0;
  const gridKeys = useMemo(() => [...keys, ...shellTables(keys, shellsN - keys.length).map(t => t.key)], [keys, shellsN]);
  const grid = useMemo(() => (room ? gridOf(gridKeys, room.overview.width, room.overview.height) : null), [room, gridKeys]);
  const gridRows = grid?.rows ?? null, placeAt = useCallback((k: string) => (gridRows ? placeOf(gridRows, k) : null), [gridRows]);
  const perTable = !overviewOn || !(anim ? anim.kind === 'out' : (shown === undefined ? target === null : shown === null));
  const zoomLod = overviewOn && room && grid?.tw && grid.tw < room.w && (anim?.kind === 'in' || anim?.kind === 'out') ? { k: TABLE_W / grid.tw, morph: true } : null;
  useEffect(() => { if (overviewOn && focusParam && keys.length && !keys.includes(focusParam)) clearFocus(); }, [overviewOn, focusParam, keys]);
  useEffect(() => {
    if (overviewOn) return;
    animId.current++;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShown(undefined); setAnim(null); setLandingMode(false);
    if (tables.length || gaveUp) document.documentElement.removeAttribute('data-overview');
  }, [overviewOn, tables.length, gaveUp]);
  useLayoutEffect(() => {
    if (!overviewOn) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (shown === undefined) { setShown(target); setLandingMode(target !== null && urlLanding); return; }
    document.documentElement.removeAttribute('data-overview');
    if (anim) return;
    if (shown === target) { if (landingMode !== (shown !== null && urlLanding)) setLandingMode(shown !== null && urlLanding); return; }
    const next = nextAnim(++animId.current, shown, target, keys, gridRows ? placeAt : 1);
    if (next) setAnim(next);
  }, [overviewOn, shown, anim, target, keys, gridRows, placeAt, urlLanding, landingMode]);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!anim || !stage) return;
    const { id, kind, from, to, v: [dx, dy] } = anim, { table, panels } = stageParts(stage);
    const mine = () => animId.current === id;
    const cellOf = (key: string | null) => document.querySelector(`[data-overview-cell="${key}"] [data-small-table]`)?.getBoundingClientRect();
    const z = () => table.getBoundingClientRect().width / table.offsetWidth;
    const rest = () => { table.style.zIndex = table.style.transformOrigin = ''; };
    const landed = () => { if (!mine()) return; rest(); setShown(to); setLandingMode(to !== null && urlIsLanding()); setAnim(null); };
    if (kind === 'in' || kind === 'out') dropGhost();
    if (kind === 'in') {
      const cell = cellOf(to);
      if (!cell || reduced()) { stop(table, ...panels, overlay.current); landed(); return; }
      const b = table.getBoundingClientRect();
      table.style.zIndex = '30';
      table.style.transformOrigin = '0 0';
      const grow = table.animate([{ transform: `translate(${(cell.left - b.left) / z()}px, ${(cell.top - b.top) / z()}px) scale(${cell.width / b.width})` }, { transform: 'none' }],
        { duration: ZOOM_MS, easing: EASE });
      table.animate([{ '--lod-t': 0 }, { '--lod-t': 1 }], { duration: ZOOM_MS, easing: EASE, fill: 'both' });
      table.animate([{ '--lod-o': 0 }, { '--lod-o': 0, offset: 2 / 3 }, { '--lod-o': 1 }], { duration: ZOOM_MS, easing: 'linear', fill: 'both' });
      stop(...panels);
      panelsOut([...document.querySelectorAll<HTMLElement>('[data-landing-back]')]);
      overlay.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ZOOM_MS, easing: EASE, fill: 'forwards' });
      grow.finished.then(landed, () => {});
    } else if (kind === 'out') {
      const cell = cellOf(from);
      const done = () => { if (!mine()) return; stop(table, ...panels, overlay.current); rest(); flushSync(() => { setShown(null); setLandingMode(false); setAnim(null); }); };
      stop(overlay.current);
      if (!cell || reduced()) { done(); return; }
      panelsOut([...panels, ...navParts()]);
      const b = table.getBoundingClientRect();
      table.style.zIndex = '30';
      table.style.transformOrigin = '0 0';
      const shrink = table.animate([{ transform: 'none' }, { transform: `translate(${(cell.left - b.left) / z()}px, ${(cell.top - b.top) / z()}px) scale(${cell.width / b.width})` }],
        { duration: ZOOM_MS, delay: 140, easing: EASE, fill: 'forwards' });
      table.animate([{ '--lod-t': 1 }, { '--lod-t': 0 }], { duration: ZOOM_MS, delay: 140, easing: EASE, fill: 'both' });
      table.animate([{ '--lod-o': 1 }, { '--lod-o': 0, offset: 1 / 3 }, { '--lod-o': 0 }], { duration: ZOOM_MS, delay: 140, easing: 'linear', fill: 'both' });
      overlay.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ZOOM_MS, delay: 140, easing: EASE, fill: 'backwards' });
      shrink.finished.then(done, () => {});
    } else if (kind === 'slideOut') {
      dropGhost();
      panelsOut(navParts());
      const wait = table.animate([{ transform: 'none' }, { transform: 'none' }], { duration: reduced() ? 0 : 140 });
      wait.finished.then(() => { if (!mine()) return; if (!reduced()) ghost.current = ghostOf(table); setAnim({ ...anim, kind: 'slideIn' }); }, () => {});
    } else {
      stop(table, ...panels);
      const g = ghost.current;
      if (reduced() || !g) { dropGhost(); landed(); return; }
      Object.assign(g.style, { position: 'absolute', left: `${table.offsetLeft}px`, top: `${table.offsetTop}px`, width: `${table.offsetWidth}px`, margin: '0', pointerEvents: 'none', zIndex: '1' });
      (table.offsetParent ?? table.parentElement)!.appendChild(g);
      const D = [dx * (table.offsetWidth + SLIDE_GAP), dy * (table.offsetHeight + SLIDE_GAP)];
      const o = { duration: SLIDE_MS, easing: SLIDE_EASE };
      g.animate([{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.55 }, { transform: `translate(${-D[0]}px, ${-D[1]}px)`, opacity: 0 }], o);
      const arrive = table.animate([{ transform: `translate(${D[0]}px, ${D[1]}px)`, opacity: 0 }, { opacity: 1, offset: 0.45 }, { transform: 'none', opacity: 1 }], o);
      arrive.finished.then(() => { dropGhost(); landed(); }, () => {});
    }
  }, [anim]);
  useEffect(() => {
    const stage = stageRef.current;
    if (anim?.kind !== 'out' || !anim.from || !stage) return;
    const key = anim.from;
    const shrinking = () => stageParts(stage).table.getAnimations().some(a => a.playState === 'running');
    const reopen = (e: MouseEvent) => { if (e.button !== 0 || !e.detail || !shrinking()) return; e.preventDefault(); e.stopPropagation(); pushFocus(key); };
    stage.addEventListener('click', reopen, true);
    return () => stage.removeEventListener('click', reopen, true);
  }, [anim]);
  const lastShown = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!overviewOn || !atRest || shown === undefined) return;
    const was = lastShown.current;
    lastShown.current = shown;
    if (was === undefined || was === shown) return;
    const a = document.activeElement;
    if (a && a !== document.body && !a.closest('[data-overview]')) return;
    const to = shown ? backButton.current : document.querySelector<HTMLElement>(`[data-overview-cell="${was}"]`);
    to?.focus({ preventScroll: true });
  }, [overviewOn, atRest, shown]);
  const neighbour = (d: Dir) => {
    const k = shown && gridRows ? neighbourKey(gridRows, shown, d) : null;
    return k ? tables.find(t => t.key === k) ?? null : null;
  };
  const openTable = pushFocus;
  const backToTables = () => { if (target !== null) toAllTables(); };
  const goTo = (d: Dir) => { const n = neighbour(d); if (n && atRest && shown === target) pushFocus(n.key); };
  useEffect(() => {
    if (!overviewOn || (shown === null && atRest) || landingView) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || window.scrollY > 8) return;
      if (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable], dialog')) return;
      const d = ARROWS[e.key];
      if (e.key === 'Escape') backToTables();
      else if (d) goTo(d);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  });
  useLayoutEffect(() => {
    const main = mainRef.current, stage = stageRef.current, screen = stage?.closest('section'), btn = statsButton.current;
    if (!overviewOn || !main || !stage || !screen || !btn) return;
    const measure = () => {
      if (stage.querySelector('[data-desk-table]')?.getAnimations().some(a => a.playState === 'running')) return;
      const s = screen.getBoundingClientRect(), k = s.width / screen.offsetWidth || 1, kp = pictureK();
      const inPx = (r: DOMRect) => ({ left: (r.left - s.left) / k, top: (r.top - s.top) / k, right: (r.right - s.left) / k, bottom: (r.bottom - s.top) / k, width: r.width / k, height: r.height / k });
      const t = inPx(stage.querySelector('[data-desk-table]')!.getBoundingClientRect()), st = inPx(stage.getBoundingClientRect());
      const lastHead = main.previousElementSibling!;
      const side = inPx(stage.querySelector('#phone-stats')!.getBoundingClientRect()), head = inPx(lastHead.getBoundingClientRect()), b = inPx(btn.getBoundingClientRect());
      const winRight = (Math.min(innerWidth, document.documentElement.clientWidth) - s.left) / k, winLeft = -s.left / k, foot = (innerHeight - s.top) / k;
      const bTop = b.top;
      const sRight = Math.min(screen.offsetWidth, winRight);
      const LABEL = 124, TAB = 20, cx = t.left + t.width / 2, cy = t.top + t.height / 2, corner = (t.width / 5);
      const lw = t.left - 20, rw = sRight - side.right - 20, ug = t.top - head.bottom, dg = bTop - st.bottom;
      const edges: Partial<Record<Dir, EdgeRoom>> = {
        left: lw >= LABEL ? { box: { left: 4, top: t.top, width: lw, height: t.height }, tab: false }
          : { box: { left: lw >= 0 ? t.left - 6 - TAB : t.left + 8, top: lw >= 0 ? cy : t.top + 8, width: TAB, transform: lw >= 0 ? 'translateY(-50%)' : undefined }, tab: true },
        right: rw >= LABEL ? { box: { left: side.right + 16, top: t.top, width: rw, height: t.height }, tab: false }
          : { box: { left: rw >= 0 ? side.right + 6 : t.right - 8 - TAB, top: rw >= 0 ? cy : t.top + 8, width: TAB, transform: rw >= 0 ? 'translateY(-50%)' : undefined }, tab: true },
        up: ug >= 72 ? { box: { left: t.left, top: head.bottom + 6, width: t.width, height: ug - 12 }, tab: false }
          : { box: { left: ug >= TAB + 4 ? cx : t.left + corner / 2, top: ug >= TAB + 4 ? head.bottom + (ug - TAB) / 2 : t.top + 8, height: TAB, transform: 'translateX(-50%)' }, tab: true },
        down: dg >= 72 ? { box: { left: t.left, top: st.bottom + 6, width: t.width, height: dg - 12 }, tab: false }
          : { box: { left: dg >= TAB + 4 ? cx : t.left + corner / 2, top: dg >= TAB + 4 ? st.bottom + (dg - TAB) / 2 : t.bottom - 8 - TAB, height: TAB, transform: 'translateX(-50%)' }, tab: true },
      };
      const pad = parseFloat(getComputedStyle(screen).paddingTop);
      const next = {
        overview: { left: winLeft + 40 * kp / k, top: head.bottom + 6, width: (document.documentElement.clientWidth - 80 * kp) / k, height: Math.min(foot, bTop) - head.bottom - 12 },
        edges,
        back: { left: 0, top: pad }, k: k / kp,
        w: t.width,
        nav: navRoomOf(screen, main, stage, inPx, { left: winLeft, top: -s.top / k, right: winRight, bottom: foot }, Math.min(1, k)),
      };
      setRoom(r => { if (JSON.stringify(r) === JSON.stringify(next)) return r; requestAnimationFrame(() => { if (live) measure(); }); return next; });
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const e of [screen, stage, ...main.parentElement!.children]) if (e !== main) ro.observe(e);
    let live = true;
    document.fonts?.ready.then(() => { if (live) measure(); });
    return () => { live = false; ro.disconnect(); };
  }, [overviewOn, chrome, atRest]);

  const tableRef = useRef<HTMLDivElement>(null);
  const [tableInView, setTableInView] = useState(true);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    let first = true;
    const seen = new Map<Element, boolean>();
    const io = new IntersectionObserver(es => {
      for (const e of es) seen.set(e.target, e.isIntersecting);
      setTableInView([...seen.values()].some(Boolean));
      if (!first) setScrolled(true);
      first = false;
    }, { rootMargin: '-44px 0px 0px 0px' });
    const row = tableRef.current;
    if (row) [row, ...row.querySelectorAll('[data-oval], [data-a-table]')].forEach(e => io.observe(e));
    return () => io.disconnect();
  }, [mounted, tall]);

  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stage = stageRef.current, screen = stage?.closest('section');
    if (!stage || !screen) return;
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    ro.observe(screen);
    window.addEventListener('resize', fit);
    return () => { ro.disconnect(); window.removeEventListener('resize', fit); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const space = e.key === ' ';
      const dir = space ? (e.shiftKey ? -1 : 1) : PAGE_KEYS[e.key];
      if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.shiftKey && !space)) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input, select, textarea, [contenteditable], dialog')) return;
      if (space && t?.closest('button, a, summary, [role=button], [role=checkbox], [role=switch]')) return;
      const sideways = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      if (sideways ? t?.closest('.panel-scroll') : scrollsInside(t, dir)) return;
      e.preventDefault();
      pageBy(dir);
    };
    let wheel = wheelStart();
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('dialog')) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      const px = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? window.innerHeight : 1);
      const [next, act] = wheelStep(wheel, { t: e.timeStamp, dx: e.deltaX, dy: e.deltaY, px, inside: () => scrollsInside(t, dir), room: () => roomInside(dir) });
      wheel = next;
      if (act.kind === 'native') return;
      e.preventDefault();
      if (act.kind === 'scroll') window.scrollBy({ top: act.by, behavior: 'instant' });
      else if (act.kind === 'snap') window.scrollBy({ top: act.by });
      else if (act.kind === 'page') wheel = wheelPaged(wheel, e.timeStamp, pageBy(act.dir));
    };
    const onFocus = (e: FocusEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t?.matches(':focus-visible') || t.closest('dialog')) return;
      const stats = document.getElementById('stats');
      const min = stats && t.closest('[data-stage]') ? stats.getBoundingClientRect().top + window.scrollY : 0;
      requestAnimationFrame(() => !isPaging() && resnap(min));
    };
    const onResize = () => !isPhone() && resnap();
    const onScrollEnd = () => !isPhone() && !isPaging() && resnap(0, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('focusin', onFocus);
    window.addEventListener('resize', onResize);
    window.addEventListener('scrollend', onScrollEnd);
    return () => {
      window.removeEventListener('scrollend', onScrollEnd);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('focusin', onFocus);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useLayoutEffect(() => {
    const left = isHandComplete && dealAt ? dealAt - Date.now() : 0;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCounting(left > 0);
    if (left <= 0) return;
    let live = true;
    const t = setTimeout(() => { if (live) setCounting(false); }, left + 1);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [isHandComplete, dealAt]);

  const winnersByIdx = isHandComplete && winners.length > 0
    ? winners.reduce((acc, w) => {
        if (!acc[w.playerIdx]) {
          acc[w.playerIdx] = { amount: 0, handDesc: w.handDesc || w.handType };
        }
        acc[w.playerIdx].amount += w.amount;
        return acc;
      }, {} as Record<number, { amount: number; handDesc: string }>)
    : {};

  const tab: Tab = tableInView ? 'table' : screen === 'about' ? 'about' : 'stats';
  const onTab = (t: Tab) => {
    if (t === 'table') { stopPaging(); window.scrollTo(isPhone() ? { top: 0, behavior: 'instant' } : { top: 0 }); }
    else if (t === 'about') pageTo('about', isPhone());
    else if (!isPhone() && (screen === 'race' || screen === 'stats-table' || screen === 'pairwise')) backToOverview();
    else if (isPhone() && tab === 'stats') { if (draftA) backToOverview(); }
    else if (draftA) pageToStats(true);
    else pageTo('phone-stats', true);
  };

  const statusLabel = connection === 'down' ? 'Offline' : tableNotice ? (tableNotice.kind === 'closed' ? 'Closed' : 'Paused') : 'Live';
  const barGo = {
    table: () => window.scrollTo({ top: 0 }),
    stats: () => (screen === 'stats' ? undefined : screen === 'race' || screen === 'stats-table' || screen === 'pairwise' ? backToOverview() : pageTo('stats')),
    about: () => pageTo('about'),
  };
  const head = (hide: string, phone = false) => (
    <>
      <TitleBlock as={phone ? 'p' : 'h1'} className={`mb-1 text-center ${hide}`} about={phone} />

      <div className={`mb-s1 flex items-center justify-center gap-3 ${hide}`}>
        <PlaySoonButton />
      </div>

      <StatusRow className={hide} statusKnown={statusKnown} handKnown={handKnown} perTable={perTable} fold={overviewOn} outDelay={anim?.kind === 'out' ? 140 : 0} zooming={anim?.kind === 'in' || anim?.kind === 'out'} isLive={isLive} label={statusLabel}
        watching={watching} handNumber={handNumber} stakes={stakes} elapsedTime={elapsedTime} reserve={reserve} />

      <div className={hide}><SessionProgress table={usageError ? undefined : usage?.table} /></div>
    </>
  );
  return (
    <MotionConfig reducedMotion="user">
    <div data-page className="page-x" style={{ ['--bar-h' as string]: bar ? 'calc(40px + var(--tab-h))' : 'var(--tab-h)' }}>
      <script dangerouslySetInnerHTML={{ __html: EARLY_STREAM }} />
      <script dangerouslySetInnerHTML={{ __html: OVERVIEW_FIRST }} />
      <main className="flex flex-col items-center-safe">
      <h1 className="sr-only md:hidden">No-LLMit</h1>
      <section data-screen aria-label="Live table" suppressHydrationWarning className="relative w-full min-h-svh snap-start snap-always max-md:snap-normal md:overflow-clip md:[overflow-clip-margin:12px] lg:[overflow-clip-margin:16px] max-md:overflow-x-clip flex flex-col items-center-safe justify-center-safe max-md:justify-start pt-s3 max-md:pt-[calc(48px+env(safe-area-inset-top))] pb-[calc(var(--spacing-s4)+var(--bar-h))] md:pb-[calc(var(--spacing-s3)+var(--bar-h))]">
        {desk && head('max-md:hidden')}

        {phone && draftA && fill === 'none' && !tall && <Fit w={MAC_TABLE_W} data-a-head><div className={`flex flex-col items-center pb-6 ${PICTURED_TAP}`}>{head('', true)}</div></Fit>}

        <div ref={mainRef} data-stage-main className="mt-s3 max-md:mt-0 flex items-center-safe justify-center-safe w-full md:w-auto" suppressHydrationWarning>
          <div ref={stageRef} data-stage-key={overviewOn ? stageKey ?? '' : undefined} className="stage-zoom flex flex-col w-full md:w-auto" style={hidden ? { visibility: 'hidden' } : undefined} suppressHydrationWarning>
            <div id="table" ref={tableRef} className="flex flex-col md:flex-row gap-s4 md:gap-s6 items-stretch relative max-md:contents">
              <CardLookContext.Provider value={cardLook}>
              <PokerTable
                players={players}
                currentPlayerIdx={currentPlayerIdx}
                communityCards={communityCards}
                pot={pot}
                winnersByIdx={winnersByIdx}
                nextDealAt={counting ? dealAt : null}
                thinkingPlayerIdx={(displayState?.phase === 'thinking' || displayState?.phase === 'reasoning') ? displayState.playerIdx : undefined}
                buttonDetermination={buttonDetermination}
                notice={tableNotice}
                street={street}
                handNumber={handNumber}
                stats={seatStats}
                display={displayState}
                clock={displayState?.phase === 'thinking' || displayState?.phase === 'reasoning' ? clock : null}
                still={hidden}
                lod={zoomLod}
                view={overviewOn ? stageKey : undefined}
              />
              </CardLookContext.Provider>

              <div id="phone-stats" className="flex flex-col w-full md:w-[240px] shrink-0 max-md:order-1 max-md:snap-start max-md:snap-always max-md:pt-[calc(var(--top-h)+12px)]">
                <div className="flex-1 flex flex-col min-h-0">
                  <WinningsPanel players={players} />
                </div>
                {desk && <div className="mt-s4 max-md:hidden">
                  <UsageIndicator usage={usage} error={usageError} />
                </div>}
              </div>
            </div>

            {desk && <div data-reasoning className="mt-s3 w-full max-md:hidden" suppressHydrationWarning>
              <ReasoningPanel
                displayState={displayState}
                clock={clock}
                blank={players.length === 0}
                street={players.length ? street : undefined}
                turnKey={turnKey}
                whole={reasonWhole}
              />
            </div>}
            {phone && <div className={`md:hidden ${draftA ? 'mt-2' : 'mt-1.5'} w-full`} style={{ marginBottom: 'calc(var(--phone-slack, 0px) / 2 + 8px)' }}>
              <Caption displayState={displayState} blank={players.length === 0} turnKey={turnKey} />
            </div>}
            {phone && draftA && !tall && <LandingFill stats={stats} players={players} />}
          </div>
        </div>

        <div data-tables-ui className="contents">
        {overviewOn && room && overviewEver && <div ref={overlay} className="absolute z-20" style={{ ...room.overview, ...(showOverview ? null : { visibility: 'hidden', pointerEvents: 'none' }) }} aria-hidden={!showOverview || undefined}>
          <TablesOverview tables={tables} w={room.overview.width} h={room.overview.height} nearW={room.w} k={room.k} onOpen={openTable} />
        </div>}
        {desk && <AboutPill />}
        {landingShown && room && <AllTables ref={backButton} open at={room.back} still={!atRest} onClick={openAll} warm={warm} />}
        {backShown && room && defaultTable && <LandingBack label={tableLabel(defaultTable)} at={room.back} still={!atRest} onClick={backToLanding} />}
        {navShown && room && <>
          <AllTables ref={backButton} at={room.back} still={!atRest} onClick={backToTables} />
          {(Object.keys(STEP) as Dir[]).map(d => {
            const n = neighbour(d), r = room.edges[d];
            if (!n) return null;
            if (edges === 'buttons') { const spot = navPlace(d, room.nav, pillWidths(tableLabel(n), stakesLabel(n))); return <NavPill key={d} dir={d} label={tableLabel(n)} stakes={stakesLabel(n)} form={spot.form} where={spot.where} still={!atRest} onGo={() => goTo(d)} at={{ left: spot.left, top: spot.top, width: spot.width, height: spot.height }} />; }
            return r && <Edge key={d} t={n} dir={d} variant={edges} room={r} width={room.w * (d === 'left' || d === 'right' ? 0.8 : 0.6)} onGo={() => goTo(d)} />;
          })}
        </>}
        </div>
        {desk && <StatsButton ref={statsButton} onClick={() => pageBy(1)} className="mt-s3 max-md:hidden" data-stats-button />}

      </section>
      <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />

      <LiveCtx.Provider value={liveValueOf(game, stageKey ?? defaultTableOf(tables.map(t => t.key)))}>
        <StatsSections stats={stats} error={statsError} />
      </LiveCtx.Provider>
      <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
      </main>

      <header aria-label="Table status">
        {desk && <StickyBar show={!tableInView} slide={scrolled} blank={players.length === 0} label={statusLabel} tables={tables.length} watching={watching} place={barPlace(screen)} go={barGo} />}
        {phone && <PhoneBar show={!(draftA && fill === 'none' && !tall) || !tableInView} blank={players.length === 0} live={isLive} watching={watching} handNumber={handNumber} pot={pot} bigBlind={stakes.bigBlind} />}
      </header>
      {phone && <TabBar tab={tab} onTab={onTab} />}
      {drawerEver && ModelDrawer && <ModelDrawer models={stats?.models ?? []} error={statsError} slug={drawerSlug} onClose={closeModel} />}
      {drawerFailed && !drawerEver && (
        <p role="status" className="fixed left-1/2 -translate-x-1/2 z-50 rounded bg-white px-3 py-1.5 text-body leading-5 whitespace-nowrap" style={{ top: 'calc(var(--top-h, 0px) + 8px)', color: 'rgb(55, 53, 47)', boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' }}>
          Model page did not load. Reload the page.
        </p>
      )}

      {bar && (
        <div role="status" className="fixed bottom-0 left-0 right-0 px-4 py-2 flex items-center justify-center gap-4 z-50" style={{ bottom: 'var(--tab-h)', background: 'rgb(203, 145, 47)', color: 'rgb(30, 28, 24)' }}>
          <div className="flex items-center gap-2">
            {gaveUp ? (
              <span className="text-body leading-5 font-medium">Can&apos;t reach the game server.</span>
            ) : (
              <>
                <CircleNotch size={14} className="animate-spin" aria-hidden />
                <span className="text-body leading-5 font-medium">Connecting to the game server…</span>
              </>
            )}
          </div>
          {gaveUp && (
            <button
              onClick={retry}
              className="text-small leading-4 bg-white/40 hover:bg-white/60 px-3 py-1 max-md:min-h-11 max-md:min-w-11 rounded font-bold"
            >
              Retry
            </button>
          )}
        </div>
      )}
      <DevPace />
    </div>
    </MotionConfig>
  );
}

const widthOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).width) || 0;
function StatusRow({ className = '', statusKnown, handKnown, perTable = true, fold = false, outDelay = 0, zooming = false, isLive, label, watching, handNumber, stakes, elapsedTime, reserve }: {
  className?: string; statusKnown: boolean; handKnown: boolean; perTable?: boolean; fold?: boolean; outDelay?: number; zooming?: boolean; isLive: boolean; label: string; watching: number | undefined;
  handNumber: number; stakes: { smallBlind: number; bigBlind: number }; elapsedTime: string;
  reserve?: { hands: string[]; stakes: string[] };
}) {
  const held = (now: string, all: string[]) => (
    <span className="inline-grid justify-items-center">
      {[now, ...all.filter(l => l !== now)].map((l, i) => <span key={i} aria-hidden={i ? true : undefined} style={{ gridArea: '1 / 1', visibility: i ? 'hidden' : undefined }}>{l}</span>)}
    </span>
  );
  const labelRef = useRef<HTMLDivElement>(null), handRef = useRef<HTMLDivElement>(null);
  const [midW, setMidW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = handRef.current;
    if (!fold || !el) return;
    const ro = new ResizeObserver(() => setMidW(widthOf(el)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fold]);
  useLayoutEffect(() => {
    const el = handRef.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fold && el && Math.abs(widthOf(el) - (midW ?? -1)) > 0.01) setMidW(widthOf(el));
  });
  const glide = (p: string) => `${p} ${ZOOM_MS}ms ${EASE} ${perTable ? 0 : outDelay}ms`;
  const midStyle: CSSProperties | undefined = fold ? {
    width: perTable ? midW ?? undefined : 0, marginLeft: perTable ? 0 : -16, opacity: perTable ? 1 : 0,
    transition: reduced() || !zooming ? 'none' : ['width', 'margin-left', 'opacity'].map(glide).join(', '),
  } : undefined;
  useFillIn(labelRef, statusKnown);
  useFillIn(handRef, handKnown);
  const [labelBox, labelSize, labelAttrs] = useRememberedBox<HTMLSpanElement>('status-label', statusKnown, 'wh');
  const [handBox, handSize, handAttrs] = useRememberedBox<HTMLSpanElement>(fold && reserve ? 'hand-no-tables' : 'hand-no', handKnown, 'wh');
  const handItems = (
    <div ref={handRef} data-status-hand className={`${fold ? 'flex items-center gap-x-4 shrink-0' : 'contents'} ${handKnown ? '' : '[&>*]:invisible'}`}>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <span ref={handBox} {...handAttrs} className="text-body tabular-nums" style={{ color: MUTED, ...handSize }}>{reserve ? held(`Hand #${handNumber || '0'}`, reserve.hands) : <>Hand #{handNumber || '0'}</>}</span>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <span className="text-body" style={{ color: MUTED }}>{reserve ? held(`${stakes.smallBlind}/${stakes.bigBlind}`, reserve.stakes) : <>{stakes.smallBlind}/{stakes.bigBlind}</>}</span>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <span className="text-body tabular-nums" style={{ color: MUTED }}>{elapsedTime}</span>
      <span data-unit-switch className="flex items-center gap-x-4 !visible">
        <span className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
        <UnitToggle bigBlind={stakes.bigBlind} />
      </span>
    </div>
  );
  return (
    <div data-status-row className={`mb-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 [&_button]:relative [&_button]:after:absolute [&_button]:after:inset-x-0 [&_button]:after:-inset-y-1.5 [&_button]:after:content-[''] ${className}`}>
      <div ref={labelRef} className={`flex items-center gap-2 ${statusKnown ? '' : '[&>*]:invisible'}`}>
        <span
          aria-hidden
          className="inline-block w-2.5 h-2.5 rounded-full"
          style={{ background: isLive ? 'rgb(220, 38, 38)' : MUTED }}
        />
        <span ref={labelBox} {...labelAttrs} className="text-body font-medium tabular-nums" style={{ color: 'rgb(55, 53, 47)', ...labelSize }}>
          {label}
          {statusKnown && watching !== undefined && ` · ${watching.toLocaleString('en-US')} watching`}
        </span>
      </div>

      {fold ? <div data-status-table aria-hidden={!perTable || undefined} className="flex items-center overflow-hidden shrink-0" style={midStyle}>{handItems}</div> : handItems}
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <SoundToggle />
    </div>
  );
}
