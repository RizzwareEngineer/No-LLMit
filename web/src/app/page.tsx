"use client";

import { useCallback, useMemo, useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { MotionConfig } from "motion/react";
import { CircleNotch, Info } from "@phosphor-icons/react";
import PokerTable from "@/components/PokerTable";
import WinningsPanel from "@/components/WinningsPanel";
import { SeatNameScope } from "@/components/FitName";
import LandingFill, { useFill } from "@/components/LandingFill";
import Fit from "@/components/Fit";
const MAC_TABLE_W = 819;
const PICTURED_TAP = "[&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:-inset-y-[24px] [&_button]:after:content-['']";
const noSub = () => () => {};
import ReasoningPanel, { Caption } from "@/components/ReasoningPanel";
import SoundToggle, { UnitToggle } from "@/components/SoundToggle";
import { TableBigBlind } from "@/lib/amounts";
import UsageIndicator, { useUsage } from "@/components/UsageIndicator";
import StatsSections from "@/components/StatsScreens";
import { LiveCtx, useLiveValue } from "@/components/about/live";
import { ModelDrawer, loadDrawer, onDrawerLoaded } from "@/lib/drawer";
import { closeModel, forgetModel, useModelView } from "@/lib/modelView";
import StickyBar, { PhoneBar } from "@/components/StickyBar";
import StatsButton from "@/components/StatsButton";
import { barPlace } from "@/lib/aboutData";
import TabBar, { type Tab } from "@/components/TabBar";
import SessionProgress from "@/components/SessionProgress";
import { isSoundOn, unlockOnFirstGesture } from "@/lib/sound";
import { useGameState } from "@/hooks/useGameState";
import { approach } from "@/lib/screenGate";
import { EARLY_STREAM } from "@/lib/api";
import { NEXT_BUTTON, NEXT_STYLE, PILL_MIN, backToOverview, isPaging, pageBy, pageTo, pageToStats, resnap, scrollsInside, stopPaging, useScreen } from "@/components/Section";
import { holdBoxes, useFillIn, useRememberedBox } from "@/lib/boxes";
import { MUTED, BLUE } from "@/lib/stats";
import { FIT_ARGS, PICTURE_ARGS, fitPicture, isPhone, isDraftA, pictureK, stageBox, pageColumn, FIT, PHONE } from "@/lib/layout";
import { OVERVIEW_FIRST, backToTables as toAllTables, clearFocus, defaultTableOf, openAllTables, pushFocus, stepTo, urlIsLanding, useFocusParam, useLayout, useTablesOverview, useTallTable } from "@/lib/tableSwitches";
import { type Anim, nextAnim, stageKeyOf, targetOf } from "@/lib/overviewMachine";
import TablesOverview, { EASE, ZOOM_MS, stakesLabel, tableLabel } from "@/components/TablesOverview";
import { type Dir, byStakesThenDepth, gridOf, neighbourKey, placeOf } from "@/lib/tableGrid";
import { DPad } from "@/components/TableNav";
import { DPAD_VARS, dpadOf, dpadOn, dpadTopCss } from "@/lib/dpad";
import { BAR_H, HEAD, SUBTITLE_LINE, stageScale } from "@/lib/stageFit";
import { TAGLINE } from "@/lib/copy";
import { wheelPaged, wheelStart, wheelStep } from "@/lib/wheel";
import { TABLE_W } from "@/lib/sizes";
import { type ViewReason, reasonWholeOf, viewReasonOf } from "@/lib/tableMotion";
import { elapsedClock } from "@/lib/time";
import { SLIDE_EASE, SLIDE_GAP, SLIDE_MS, UNIT_BOXES, type UnitBox, clipOf, pushOf, unitBoxAttr } from "@/lib/stageUnit";

function fitStage(phone: string, box: typeof stageBox, scale: typeof stageScale, column: typeof pageColumn, f: typeof FIT) {
  const stage = document.querySelector<HTMLElement>('.stage-zoom'), screen = stage?.closest('section');
  if (!stage || !screen) return;
  const root = document.documentElement;
  const kp = parseFloat(root.style.getPropertyValue('--k')) || 1;
  let k = 1;
  if (window.matchMedia(phone).matches) stage.style.zoom = '';
  else {
    const cs = getComputedStyle(screen), bar = Math.max(0, parseFloat(cs.paddingBottom) - parseFloat(cs.paddingTop));
    const fitted = box(root.getBoundingClientRect().width || innerWidth, root.clientHeight || innerHeight, kp, bar, f, scale, column);
    k = fitted.k;
    stage.style.zoom = String(fitted.zoom);
    const c = `${fitted.width}px`;
    if (root.style.getPropertyValue('--col-w') !== c) root.style.setProperty('--col-w', c);
    screen.style.setProperty('--col-in', `${fitted.width / (fitted.k * kp)}px`);
  }
  const K = k * kp;
  screen.style.zoom = K !== 1 ? String(K) : '';
  screen.style.setProperty('--zk', String(K));
  screen.style.minHeight = K !== 1 ? `calc(100svh / ${K})` : '';
  const w = parseFloat(root.style.getPropertyValue('--col-w')) || Math.min(stage.getBoundingClientRect().width, screen.getBoundingClientRect().width);
  root.style.setProperty('--sz', String(Math.floor((k < 1 ? w / kp / 1480 : Math.max(0.85, w / kp / 1480)) * kp * 10000) / 10000));
}
const BEFORE_PAINT = `(${fitPicture})(${PICTURE_ARGS});(${fitStage})(${FIT_ARGS});(${holdBoxes})(true)`;
const fit = () => fitStage(PHONE, stageBox, stageScale, pageColumn, FIT);

const NO_PLAYERS: never[] = [], NO_CARDS: string[] = [], NO_WINS: never[] = [], NO_WINNERS: Record<number, { amount: number; handDesc: string }> = {};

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
const TABLE_PAUSE = 120, TABLE_OUT = 120, TABLE_IN = 300;
const panelsOut = (panels: HTMLElement[]) => panels.map(p => p.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduced() ? 0 : TABLE_OUT, easing: 'ease-out', fill: 'forwards' }));
const panelsHeld = (panels: HTMLElement[]) => panels.map(p => p.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' }));
const panelsIn = (panels: HTMLElement[]) => panels.map(p => p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TABLE_IN, easing: 'ease-out', fill: 'forwards' }));
const settled = (as: Animation[]) => Promise.all(as.map(a => a.finished)).then(() => {}, () => Promise.reject());
const stop = (...els: (HTMLElement | null | undefined)[]) => els.forEach(e => e?.getAnimations().forEach(a => a.cancel()));
const navParts = () => [...document.querySelectorAll<HTMLElement>('[data-table-nav]')];
type Ghost = { box: UnitBox; clip: HTMLElement; real: HTMLElement; ghost: HTMLElement };
function ghostOf(el: HTMLElement) {
  const g = el.cloneNode(true) as HTMLElement;
  g.classList.remove('stage-zoom');
  g.removeAttribute('data-stage-key');
  g.querySelectorAll('[id]').forEach(e => e.removeAttribute('id'));
  g.querySelectorAll('[data-desk-table]').forEach(e => e.removeAttribute('data-desk-table'));
  g.querySelectorAll('[data-flight], [data-deck]').forEach(e => e.remove());
  g.setAttribute('data-slide-ghost', '');
  g.setAttribute('aria-hidden', 'true');
  g.inert = true;
  Object.assign(g.style, { gridArea: '1 / 1', pointerEvents: 'none' });
  return g;
}
function unitGhosts(): Ghost[] {
  return UNIT_BOXES.flatMap(b => {
    const clip = document.querySelector<HTMLElement>(`[${unitBoxAttr(b)}]`), real = clip?.firstElementChild;
    return clip && real instanceof HTMLElement ? [{ box: b, clip, real, ghost: ghostOf(real) }] : [];
  });
}

function AboutPill() {
  return (
    <button type="button" data-about-pill data-pill
      onClick={() => pageTo('about', false)}
      className={`relative z-20 cursor-pointer max-md:hidden outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)] ${NEXT_BUTTON} ${PILL_MIN}`}
      style={NEXT_STYLE}>
      <Info size={16} weight="bold" aria-hidden style={{ color: BLUE }} /> About
    </button>
  );
}

const HEAD_BAND = HEAD.title + HEAD.gap + HEAD.status;
function Corner({ children }: { children: React.ReactNode }) {
  return <div className="absolute left-0 z-20" style={{ ...DPAD_VARS, top: dpadTopCss(HEAD_BAND) } as CSSProperties}>{children}</div>;
}

export default function Home() {
  const mounted = useLayout(), desk = mounted !== 'phone', phone = mounted !== 'desk';
  const focusParam = useFocusParam();
  const switchOn = useTablesOverview();
  const [overviewOn, setOverviewOn] = useState(false);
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
    epoch,
    retry,
  } = game;
  const live = useLiveValue(game, stageKey ?? defaultTableOf(tables.map(t => t.key)));
  const multiNow = mounted === 'desk' && tables.length > 1;
  if (multiNow !== overviewOn) setOverviewOn(multiNow);
  useEffect(() => {
    if (!isSoundOn()) return;
    const once = unlockOnFirstGesture();
    return () => { window.removeEventListener('pointerdown', once); window.removeEventListener('keydown', once); };
  }, []);

  const [counting, setCounting] = useState(false);
  const { usage, error: usageError } = useUsage(connection !== 'connecting');
  const watching = usageError ? undefined : usage?.table?.spectators;
  const isLive = connection === 'open' && !tableNotice;
  const bar = connection === 'down';
  const statusKnown = connection === 'down' || (!!gameState && (!!usage || usageError));
  const handKnown = statusKnown && (gameState?.handNumber ?? 0) > 0;
  const noHand = statusKnown && !!tableNotice && !handKnown;

  const players = gameState?.players || NO_PLAYERS;
  const pot = gameState?.pot || 0;
  const communityCards = gameState?.communityCards || NO_CARDS;
  const street = gameState?.street || 'preflop';
  const currentPlayerIdx = displayState?.playerIdx ?? (gameState?.currentPlayerIdx ?? -1);
  const stakes = gameState?.stakes || { smallBlind: 5, bigBlind: 10 };
  const handNumber = gameState?.handNumber || 0;
  const turnKey = displayState ? `${handNumber}:${displayState.turn}` : '';
  const winners = gameState?.winners || NO_WINS;
  const reasonKey = displayState?.reason ? `${turnKey}|${displayState.reason}` : '';
  const [viewReason, setViewReason] = useState<ViewReason>({ key: stageKey, reason: null });
  const nextViewReason = viewReasonOf(viewReason, overviewOn, stageKey, !!anim, reasonKey);
  if (nextViewReason !== viewReason) setViewReason(nextViewReason);
  const reasonWhole = reasonWholeOf(viewReason, overviewOn, stageKey, reasonKey);
  const isHandComplete = street === 'complete';

  const statsError = !stats && gaveUp ? "can't reach the game server" : null;
  const statsTablesKey = JSON.stringify(tables.filter(t => t.gameState?.stakes.bigBlind).sort((a, b) => byStakesThenDepth(a.key, b.key)).map(t => ({ key: t.key, label: stakesLabel(t) })));
  const statsTables = useMemo(() => JSON.parse(statsTablesKey) as { key: string; label: string }[], [statsTablesKey]);
  const seatStats = useMemo(() => (stats ? Object.fromEntries(stats.models.map(m => [m.name, m])) : undefined), [stats]);

  const drawerSlug = useModelView();
  const draftA = useSyncExternalStore(noSub, isDraftA, () => false);
  const fill = useFill();
  const tall = useTallTable();
  useEffect(() => {
    forgetModel();
    if (window.location.hash) history.replaceState(history.state, "", window.location.pathname + window.location.search);
    const top = () => window.scrollTo({ top: 0, behavior: "instant" });
    top();
    if (document.readyState !== "complete") window.addEventListener("load", top, { once: true });
  }, []);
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
    const near = (e: Event) => { if (e.target instanceof Element && e.target.closest('[data-model]')) { loadDrawer().catch(() => {}); off(); } };
    const off = () => { removeEventListener('pointerover', near, true); removeEventListener('touchstart', near, true); };
    addEventListener('pointerover', near, { capture: true, passive: true });
    addEventListener('touchstart', near, { capture: true, passive: true });
    return off;
  }, []);

  const screen = useScreen();

  const keys = useMemo(() => tables.map(t => t.key), [tables]);
  const defaultKey = defaultTableOf(keys), urlLanding = !focusParam && !switchOn;
  const target = targetOf(focusParam, keys) ?? (switchOn ? null : defaultKey);
  const landingView = overviewOn && (anim?.kind === 'in' ? urlLanding : landingMode);
  const reserve = useMemo(() => overviewOn && !landingView ? { hands: tables.map(t => `Hand ${t.gameState?.handNumber || '0'}`), stakes: tables.map(t => `${t.gameState?.stakes.smallBlind ?? 0}/${t.gameState?.stakes.bigBlind ?? 0}`) } : undefined, [overviewOn, landingView, tables]);
  const atRest = !anim, hidden = overviewOn && shown === null && atRest;
  const [fadeId, setFadeId] = useState(-1);
  const lit = anim?.kind === 'in' ? fadeId === anim.id : anim?.kind === 'out' ? fadeId !== anim.id : true;
  const navKey = shown ?? (anim?.kind === 'in' && lit ? anim.to : null);
  const showOverview = overviewOn && (shown === null || anim?.kind === 'in' || anim?.kind === 'out');
  const chrome = overviewOn && !!shown && atRest;
  const navShown = dpadOn(tables.length, overviewOn && !!navKey) && (atRest || (anim?.kind === 'in' && lit) || anim?.kind === 'out' || anim?.kind === 'slideOut' || anim?.kind === 'slideIn');
  const [overviewEver, setOverviewEver] = useState(false);
  if (overviewOn && !overviewEver && (switchOn || !!focusParam || !!anim || shown === null)) setOverviewEver(true);
  const warm = useCallback(() => setOverviewEver(true), []);
  const openAll = () => { flushSync(() => setOverviewEver(true)); openAllTables(); };
  const mainRef = useRef<HTMLDivElement>(null), statsButton = useRef<HTMLButtonElement>(null), overlay = useRef<HTMLDivElement>(null);
  const centreButton = useRef<HTMLButtonElement>(null);
  const animId = useRef(0);
  const ghost = useRef<Ghost[] | null>(null);
  const dropGhost = () => {
    ghost.current?.forEach(({ clip, real, ghost: g }) => { g.remove(); stop(real); clip.style.clipPath = ''; });
    ghost.current = null;
  };
  const [room, setRoom] = useState<{ overview: Box; w: number } | null>(null);
  const grid = useMemo(() => (room ? gridOf(keys, room.overview.width, room.overview.height) : null), [room, keys]);
  const gridRows = grid?.rows ?? null, placeAt = useCallback((k: string) => (gridRows ? placeOf(gridRows, k) : null), [gridRows]);
  const perTable = !overviewOn || (anim?.kind === 'in' || anim?.kind === 'out' ? lit : !(anim ? false : (shown === undefined ? target === null : shown === null)));
  const zoomLod = overviewOn && room && grid?.tw && grid.tw < room.w && (anim?.kind === 'in' || anim?.kind === 'out') ? { k: TABLE_W / grid.tw, morph: true } : null;
  useEffect(() => { if (overviewOn && focusParam && keys.length && !keys.includes(focusParam)) clearFocus(); }, [overviewOn, focusParam, keys]);
  useEffect(() => {
    if (overviewOn) return;
    animId.current++;
    dropGhost();
    const stage = stageRef.current;
    if (stage) {
      const { panels } = stageParts(stage), table = stage.querySelector<HTMLElement>('[data-desk-table]');
      stop(table, ...panels, ...navParts(), overlay.current);
      if (table) table.style.zIndex = table.style.transformOrigin = '';
    }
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
      stop(...panels);
      panelsHeld(panels);
      const grow = table.animate([{ transform: `translate(${(cell.left - b.left) / z()}px, ${(cell.top - b.top) / z()}px) scale(${cell.width / b.width})` }, { transform: 'none' }],
        { duration: ZOOM_MS, easing: EASE });
      table.animate([{ '--lod-t': 0 }, { '--lod-t': 1 }], { duration: ZOOM_MS, easing: EASE, fill: 'both' });
      table.animate([{ '--lod-o': 0 }, { '--lod-o': 0 }], { duration: ZOOM_MS, fill: 'both' });
      overlay.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ZOOM_MS, easing: EASE, fill: 'forwards' });
      grow.finished.then(() => {
        if (!mine()) return;
        setFadeId(id);
        const text = table.animate([{ '--lod-o': 0 }, { '--lod-o': 1 }], { duration: TABLE_IN, easing: 'ease-out', fill: 'both' });
        return settled([text, ...panelsIn(panels)]).then(() => { if (!mine()) return; stop(...panels); landed(); });
      }).catch(() => { if (!mine()) return; stop(table, ...panels, overlay.current); landed(); });
    } else if (kind === 'out') {
      const cell = cellOf(from);
      const done = () => { if (!mine()) return; stop(table, ...panels, overlay.current); rest(); flushSync(() => { setShown(null); setLandingMode(false); setAnim(null); }); };
      stop(overlay.current);
      if (!cell || reduced()) { done(); return; }
      overlay.current?.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' });
      const wait = setTimeout(() => {
        if (!mine()) return;
        setFadeId(id);
        const text = table.animate([{ '--lod-o': 1 }, { '--lod-o': 0 }], { duration: TABLE_OUT, easing: 'ease-out', fill: 'both' });
        settled([text, ...panelsOut([...panels, ...navParts()])]).then(() => {
          if (!mine()) return;
          const b = table.getBoundingClientRect();
          table.style.zIndex = '30';
          table.style.transformOrigin = '0 0';
          const shrink = table.animate([{ transform: 'none' }, { transform: `translate(${(cell.left - b.left) / z()}px, ${(cell.top - b.top) / z()}px) scale(${cell.width / b.width})` }],
            { duration: ZOOM_MS, easing: EASE, fill: 'forwards' });
          table.animate([{ '--lod-t': 1 }, { '--lod-t': 0 }], { duration: ZOOM_MS, easing: EASE, fill: 'both' });
          stop(overlay.current);
          overlay.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ZOOM_MS, easing: EASE, fill: 'backwards' });
          return shrink.finished.then(done);
        }).catch(done);
      }, TABLE_PAUSE);
      return () => clearTimeout(wait);
    } else if (kind === 'slideOut') {
      dropGhost();
      if (!reduced()) ghost.current = unitGhosts();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAnim({ ...anim, kind: 'slideIn' });
    } else {
      stop(table, ...panels);
      const g = ghost.current;
      if (!g?.length) { dropGhost(); landed(); return; }
      const o = { duration: SLIDE_MS, easing: SLIDE_EASE };
      const arrive = g.map(({ box, clip, real, ghost: gh }) => {
        clip.style.clipPath = clipOf(box);
        clip.appendChild(gh);
        const p = pushOf([dx, dy], { w: real.offsetWidth, h: real.offsetHeight }, SLIDE_GAP[box]);
        gh.animate([{ transform: p.out[0] }, { transform: p.out[1] }], { ...o, fill: 'forwards' });
        return real.animate([{ transform: p.in[0] }, { transform: p.in[1] }], o).finished;
      });
      const arrived = () => { if (!mine()) return; dropGhost(); landed(); };
      Promise.all(arrive).then(arrived, arrived);
    }
  }, [anim]);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!anim && stage) stop(...stageParts(stage).panels);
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
    const to = shown ? centreButton.current : document.querySelector<HTMLElement>(`[data-overview-cell="${was}"]`);
    to?.focus({ preventScroll: true });
  }, [overviewOn, atRest, shown]);
  const neighbour = (d: Dir) => {
    const k = shown && gridRows ? neighbourKey(gridRows, shown, d) : null;
    return k ? tables.find(t => t.key === k) ?? null : null;
  };
  const openTable = pushFocus;
  const backToTables = () => { if (target !== null) toAllTables(); };
  const goTo = (d: Dir) => { const n = neighbour(d); if (n && atRest && shown === target) stepTo(n.key); };
  const centre = () => { if (landingView) openAll(); else backToTables(); };
  useEffect(() => {
    if (!overviewOn || (shown === null && atRest)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || window.scrollY > 8) return;
      if (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable], dialog')) return;
      const d = ARROWS[e.key];
      if (e.key === 'Escape' && !landingView) backToTables();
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
      if ([stage, stage.querySelector('[data-desk-table]')].some(e => e?.getAnimations().some(a => a.playState === 'running'))) return;
      const s = screen.getBoundingClientRect(), k = s.width / screen.offsetWidth || 1;
      const inPx = (r: DOMRect) => ({ left: (r.left - s.left) / k, top: (r.top - s.top) / k, right: (r.right - s.left) / k, bottom: (r.bottom - s.top) / k, width: r.width / k, height: r.height / k });
      const t = inPx(stage.querySelector('[data-desk-table]')!.getBoundingClientRect());
      const head = inPx(main.previousElementSibling!.getBoundingClientRect()), bTop = inPx(btn.getBoundingClientRect()).top;
      const foot = (innerHeight - s.top) / k;
      const next = {
        overview: { left: head.left, top: head.bottom + 6, width: head.width, height: Math.min(foot, bTop) - head.bottom - 12 },
        w: t.width,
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
      if (ghost.current) return;
      setTableInView([...seen.values()].some(Boolean));
      if (!first) setScrolled(true);
      first = false;
    }, { rootMargin: `-${BAR_H * pictureK()}px 0px 0px 0px` });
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

  const winnersByIdx = useMemo(() => isHandComplete && winners.length > 0
    ? winners.reduce((acc, w) => {
        if (!acc[w.playerIdx]) {
          acc[w.playerIdx] = { amount: 0, handDesc: w.handDesc || w.handType };
        }
        acc[w.playerIdx].amount += w.amount;
        return acc;
      }, {} as Record<number, { amount: number; handDesc: string }>)
    : NO_WINNERS, [isHandComplete, winners]);

  const tab: Tab = tableInView ? 'table' : screen === 'about' ? 'about' : 'stats';
  const onTab = (t: Tab) => {
    if (t === 'table') { stopPaging(); approach(0); window.scrollTo(isPhone() ? { top: 0, behavior: 'instant' } : { top: 0 }); }
    else if (t === 'about') pageTo('about', isPhone());
    else if (!isPhone() && (screen === 'race' || screen === 'stats-table' || screen === 'pairwise')) backToOverview();
    else if (isPhone() && tab === 'stats') { if (draftA) backToOverview(); }
    else if (draftA) pageToStats(true);
    else pageTo('phone-stats', true);
  };

  const statusLabel = connection === 'down' ? 'Offline' : tableNotice ? (tableNotice.kind === 'closed' ? 'Closed' : 'Paused') : 'Live';
  const barGo = {
    table: () => { approach(0); window.scrollTo({ top: 0 }); },
    stats: () => (screen === 'stats' ? undefined : screen === 'race' || screen === 'stats-table' || screen === 'pairwise' ? backToOverview() : pageTo('stats')),
    about: () => pageTo('about'),
  };
  const statusRow = (hide: string, line = false) => (
    <StatusRow className={hide} line={line} statusKnown={statusKnown} handKnown={handKnown} noHand={desk && noHand} perTable={perTable} fold={overviewOn} zooming={anim?.kind === 'in' ? TABLE_IN : anim?.kind === 'out' ? TABLE_OUT : 0} isLive={isLive} label={statusLabel}
      watching={watching} handNumber={handNumber} stakes={stakes} startedAt={gameState?.gameStartTime} reserve={reserve} />
  );
  const deskHead = (
    <>
      <div data-head-title className="w-full max-w-(--col-in) shrink-0 grid grid-cols-[1fr_auto_1fr] items-center gap-x-s4 max-md:hidden" style={{ height: HEAD.title }}>
        <div className="relative self-stretch">
        {navShown && <Corner>
          <DPad arrows={dpadOf(gridRows, navKey).map(({ dir, key }) => { const n = key ? tables.find(t => t.key === key) : null; return { dir, label: n ? tableLabel(n) : null }; })}
            still={!atRest} onGo={goTo} onCentre={centre} centreRef={centreButton} warm={warm} />
        </Corner>}
        </div>
        <div className="flex flex-col items-center text-center whitespace-nowrap">
          <h1 data-wordmark className="text-display leading-none font-bold" style={{ color: 'rgb(55, 53, 47)' }}>No-LLMit</h1>
          <p className="text-body" style={{ color: MUTED, lineHeight: `${SUBTITLE_LINE}px` }}>{TAGLINE}</p>
        </div>
        <div className="flex justify-end items-center gap-s2"><AboutPill /></div>
      </div>
      <div data-head-status className="shrink-0 w-full max-w-(--col-in) grid grid-cols-[1fr_auto_1fr] items-center gap-x-s4 max-md:hidden" style={{ marginTop: HEAD.gap, height: HEAD.status }}>
        <div aria-hidden />
        {statusRow('', true)}
        <div className="flex justify-start min-w-0"><SessionProgress line table={usageError ? undefined : usage?.table} /></div>
      </div>
    </>
  );
  return (
    <MotionConfig reducedMotion="user">
    <div data-page className="page-x" style={{ ['--bar-h' as string]: bar ? 'calc(40px + var(--tab-h))' : 'var(--tab-h)' }}>
      <script dangerouslySetInnerHTML={{ __html: EARLY_STREAM }} />
      <script dangerouslySetInnerHTML={{ __html: OVERVIEW_FIRST }} />
      <TableBigBlind.Provider value={stakes.bigBlind || null}>
      <main className="flex flex-col items-center-safe">
      <h1 className="sr-only md:hidden">No-LLMit</h1>
      <section data-screen aria-label="Live table" suppressHydrationWarning className="relative w-full min-h-svh snap-start snap-always max-md:snap-normal md:overflow-clip md:[overflow-clip-margin:var(--spacing-s3)] lg:[overflow-clip-margin:var(--spacing-s4)] max-md:overflow-x-clip flex flex-col items-center-safe justify-center-safe max-md:justify-start pt-s3 max-md:pt-[calc(var(--spacing-s12)+env(safe-area-inset-top))] pb-[calc(var(--spacing-s3)+var(--bar-h))]">
        {desk && deskHead}

        {phone && draftA && fill === 'none' && !tall && <Fit w={MAC_TABLE_W} data-a-head><div className={`flex flex-col items-center pb-s6 ${PICTURED_TAP}`}>
          <div className="mb-s1 text-center">
            <p className="text-display font-bold text-balance" style={{ color: 'rgb(55, 53, 47)', lineHeight: 1.1 }}>No-LLMit</p>
            <p className="text-body" style={{ color: MUTED }}>
              {TAGLINE}{' '}
              <button
                type="button" data-about-link
                onClick={() => pageTo('about', isPhone())}
                className="underline underline-offset-2 decoration-1 decoration-[rgba(31,111,196,0.4)] cursor-pointer"
                style={{ color: BLUE }}
              >
                ⓘ About
              </button>
            </p>
          </div>
          {statusRow('')}
          <div><SessionProgress table={usageError ? undefined : usage?.table} /></div>
        </div></Fit>}

        <div ref={mainRef} {...{ [unitBoxAttr('stage')]: '' }} className="mt-s3 max-md:mt-0 flex md:grid md:place-items-center-safe items-center-safe justify-center-safe w-full md:w-auto md:[&>*]:[grid-area:1/1]" suppressHydrationWarning>
          <div ref={stageRef} data-stage-key={overviewOn ? stageKey ?? '' : undefined} className="stage-zoom flex flex-col w-full md:w-auto" style={hidden ? { visibility: 'hidden' } : undefined} suppressHydrationWarning>
            <div id="table" ref={tableRef} className="flex flex-col md:flex-row gap-s3 items-stretch relative max-md:contents">
              <SeatNameScope.Provider value="live">
              <PokerTable
                players={players}
                currentPlayerIdx={currentPlayerIdx}
                communityCards={communityCards}
                runOut={!!gameState?.runOut}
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
                epoch={epoch}
              />

              <div id="phone-stats" className="flex flex-col w-full md:w-[240px] md:[contain:size] shrink-0 max-md:order-1 max-md:snap-start max-md:snap-always max-md:pt-[calc(var(--top-h)+var(--spacing-s3))]">
                <div className="flex-1 flex flex-col min-h-0">
                  <WinningsPanel players={players} />
                </div>
                {desk && <div className="mt-s3 shrink-0 max-md:hidden">
                  <UsageIndicator usage={usage} error={usageError} tableKey={stageKey ?? defaultTableOf(tables.map(t => t.key))} />
                </div>}
              </div>
              </SeatNameScope.Provider>
            </div>

            {desk && <div data-reasoning className={`mt-s3 w-full max-md:hidden ${tableNotice ? 'invisible' : ''}`} suppressHydrationWarning>
              <ReasoningPanel
                displayState={displayState}
                clock={clock}
                blank={players.length === 0 || !!tableNotice}
                street={players.length ? street : undefined}
                turnKey={turnKey}
                whole={reasonWhole}
                pace={gameState?.pace}
              />
            </div>}
            {phone && <div className={`md:hidden mt-s2 w-full`} style={{ marginBottom: 'calc(var(--phone-slack, 0px) / 2 + var(--spacing-s2))' }}>
              <Caption displayState={displayState} blank={players.length === 0} turnKey={turnKey} pace={gameState?.pace} />
            </div>}
            {phone && draftA && !tall && <LandingFill stats={stats} players={players} />}
          </div>
        </div>

        {overviewOn && room && overviewEver && <div ref={overlay} className="absolute z-20" style={{ ...room.overview, ...(showOverview ? null : { visibility: 'hidden', pointerEvents: 'none' }) }} aria-hidden={!showOverview || undefined}>
          <TablesOverview tables={tables} w={room.overview.width} h={room.overview.height} nearW={room.w} onOpen={openTable} />
        </div>}
        {desk && <StatsButton ref={statsButton} onClick={() => pageBy(1)} className="mt-s3 max-md:hidden" data-stats-button />}

      </section>
      <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />

      <LiveCtx.Provider value={live}>
        <StatsSections stats={stats} error={statsError} tables={statsTables} />
      </LiveCtx.Provider>
      <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
      </main>
      </TableBigBlind.Provider>

      <header aria-label="Table status">
        {desk && <StickyBar show={!tableInView} slide={scrolled} blank={players.length === 0} label={statusLabel} tables={tables.length} watching={watching} place={barPlace(screen)} go={barGo} />}
        {phone && <PhoneBar show={!(draftA && fill === 'none' && !tall) || !tableInView} blank={players.length === 0} live={isLive} watching={watching} handNumber={handNumber} pot={pot} />}
      </header>
      {phone && <TabBar tab={tab} onTab={onTab} />}
      {drawerEver && ModelDrawer && <ModelDrawer models={stats?.models ?? []} error={statsError} slug={drawerSlug} onClose={closeModel} />}
      {drawerFailed && !drawerEver && (
        <p role="status" className="fixed left-1/2 -translate-x-1/2 z-50 rounded bg-white px-s3 py-s2 text-body leading-5 whitespace-nowrap" style={{ top: 'calc(var(--top-h, 0px) + var(--spacing-s2))', color: 'rgb(55, 53, 47)', boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' }}>
          Model page did not load. Reload the page.
        </p>
      )}

      {bar && (
        <div role="status" className="fixed bottom-0 left-0 right-0 px-s4 py-s2 flex items-center justify-center gap-s4 z-50" style={{ bottom: 'var(--tab-h)', background: 'rgb(203, 145, 47)', color: 'rgb(30, 28, 24)' }}>
          <div className="flex items-center gap-s2">
            {gaveUp ? (
              <span className="text-body leading-5 font-semibold">Can&apos;t reach the game server.</span>
            ) : (
              <>
                <CircleNotch size={14} className="animate-spin" aria-hidden />
                <span className="text-body leading-5 font-semibold">Connecting to the game server…</span>
              </>
            )}
          </div>
          {gaveUp && (
            <button
              onClick={retry}
              className="text-small leading-4 bg-white/40 hover:bg-white/60 px-s3 py-s1 max-md:min-h-11 max-md:min-w-11 rounded font-bold"
            >
              Retry
            </button>
          )}
        </div>
      )}
    </div>
    </MotionConfig>
  );
}

const widthOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).width) || 0;
function ElapsedClock({ startedAt }: { startedAt?: string }) {
  const [elapsedTime, setElapsedTime] = useState('00:00:00');
  useLayoutEffect(() => {
    if (!startedAt) return;
    const serverStartTime = new Date(startedAt);
    const updateTimer = () => {
      setElapsedTime(elapsedClock(serverStartTime.getTime(), Date.now()));
    };
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [startedAt]);
  return <span className="text-body tabular-nums" style={{ color: MUTED }}>{elapsedTime}</span>;
}

function StatusRow({ className = '', line = false, statusKnown, handKnown, noHand, perTable = true, fold = false, zooming = 0, isLive, label, watching, handNumber, stakes, startedAt, reserve }: {
  className?: string; line?: boolean; statusKnown: boolean; handKnown: boolean; noHand: boolean; perTable?: boolean; fold?: boolean; zooming?: number; isLive: boolean; label: string; watching: number | undefined;
  handNumber: number; stakes: { smallBlind: number; bigBlind: number }; startedAt?: string;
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
    if (fold && el && Math.abs(widthOf(el) - (midW ?? -1)) > 0.01) setMidW(widthOf(el));
  }, [fold, midW, handNumber, stakes.smallBlind, stakes.bigBlind, reserve, handKnown, noHand, statusKnown, perTable]);
  const glide = (p: string) => `${p} ${zooming}ms ${EASE}`;
  const midStyle: CSSProperties | undefined = fold ? {
    width: perTable ? midW ?? undefined : 0, marginLeft: perTable ? 0 : -16, opacity: perTable ? 1 : 0,
    transition: reduced() || !zooming ? 'none' : ['width', 'margin-left', 'opacity'].map(glide).join(', '),
  } : undefined;
  useFillIn(labelRef, statusKnown);
  useFillIn(handRef, handKnown || noHand);
  const [labelBox, labelSize, labelAttrs] = useRememberedBox<HTMLSpanElement>('status-label', statusKnown, 'wh');
  const [handBox, handSize, handAttrs] = useRememberedBox<HTMLSpanElement>(fold && reserve ? 'hand-no-tables' : 'hand-no', handKnown, 'wh');
  const stakesItem = <span className="text-body" style={{ color: MUTED }}>{reserve ? held(`${stakes.smallBlind}/${stakes.bigBlind}`, reserve.stakes) : <>{stakes.smallBlind}/{stakes.bigBlind}</>}</span>;
  const perTableItems = noHand ? stakesItem : (
    <>
      <span ref={handBox} {...handAttrs} className="text-body tabular-nums" style={{ color: MUTED, ...handSize }}>{reserve ? held(`Hand ${handNumber || '0'}`, reserve.hands) : <>Hand {handNumber || '0'}</>}</span>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      {stakesItem}
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <ElapsedClock startedAt={startedAt} />
    </>
  );
  const handItems = (
    <div ref={handRef} data-status-hand className={`${fold ? 'flex items-center gap-x-s4 shrink-0' : 'contents'} ${handKnown || noHand ? '' : '[&>*]:invisible'}`}>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      {fold ? <span {...{ [unitBoxAttr('status')]: '' }} className="inline-grid [&>*]:[grid-area:1/1]"><span data-status-slide className="flex items-center gap-x-s4">{perTableItems}</span></span> : perTableItems}
      <span className="flex items-center gap-x-s4 !visible">
        <span className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
        <UnitToggle />
      </span>
    </div>
  );
  return (
    <div data-status-row className={`${line ? 'flex-nowrap whitespace-nowrap' : 'mb-s1 flex-wrap'} flex items-center justify-center gap-x-s4 gap-y-s1 [&_button]:relative [&_button]:after:absolute [&_button]:after:inset-x-0 [&_button]:after:-inset-y-1.5 [&_button]:after:content-[''] ${className}`}>
      <div ref={labelRef} className={`flex items-center gap-s2 ${statusKnown ? '' : '[&>*]:invisible'}`}>
        <span
          aria-hidden
          className="inline-block w-2.5 h-2.5 rounded-full"
          style={{ background: isLive ? 'rgb(220, 38, 38)' : MUTED }}
        />
        <span ref={labelBox} {...labelAttrs} className="text-body font-semibold tabular-nums" style={{ color: 'rgb(55, 53, 47)', ...labelSize }}>
          {label}
          {statusKnown && watching !== undefined && ` · ${watching.toLocaleString('en-US')} watching`}
        </span>
        <span className="!visible ml-s1"><SoundToggle /></span>
      </div>

      {fold ? <div data-status-table aria-hidden={!perTable || undefined} inert={!perTable || undefined} className="flex items-center overflow-hidden shrink-0" style={midStyle}>{handItems}</div> : handItems}
    </div>
  );
}
