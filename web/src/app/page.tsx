"use client";

import { useCallback, useMemo, useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { MotionConfig } from "motion/react";
import { ArrowDown, ArrowLeft, CircleNotch, Info, SquaresFour } from "@phosphor-icons/react";
import PokerTable from "@/components/PokerTable";
import WinningsPanel from "@/components/WinningsPanel";
import LandingFill, { useFill } from "@/components/LandingFill";
import Fit from "@/components/Fit";
// The table's width at 1440x790 (a 13-inch Mac): 1000px at the stage's zoom, 0.819. Phone draft A's header is laid out
// this wide, so beside the table (drawn from 1000px) it keeps the Mac's size and distance.
const MAC_TABLE_W = 819;
// Its switches (Chips/BB, Sound) drawn at under half size: each hit area reaches 24 layout px above and below (about 11px
// on a phone each way), within the gaps around the status row, as the top bar's TAP does for its own (StickyBar).
const PICTURED_TAP = "[&_button]:relative [&_button]:after:absolute [&_button]:after:-inset-x-1 [&_button]:after:-inset-y-[24px] [&_button]:after:content-['']";
const noSub = () => () => {};
import ReasoningPanel, { Caption } from "@/components/ReasoningPanel";
import { TableDepth } from "@/components/StackGlyph";
import SoundToggle, { UnitToggle } from "@/components/SoundToggle";
import UsageIndicator, { useUsage } from "@/components/UsageIndicator";
import StatsSections from "@/components/StatsScreens";
import PlaySoonButton from "@/components/PlaySoonButton";
// The model drawer (lib/drawer) is loaded on the first pointer near a model link, the first model opened, or with the
// stats, and mounted only once loaded (StatsScreens says why: a lazy would finish on a retry lane that a typing reason
// restarts). A failed load never reaches React: the drawer stays closed, one line says it did not load (a chunk a deploy
// replaced does not come back: reload), and the next open tries again. The line goes after a few seconds, on the next
// tap or key, or once the drawer's code does load: it sits over the top seat on a phone.
import { ModelDrawer, loadDrawer, onDrawerLoaded } from "@/lib/drawer";
import StickyBar, { PhoneBar } from "@/components/StickyBar";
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
import { PHONE, isPhone, isDraftA, pictureK } from "@/lib/layout";
import { parseShells, useShellsKey, CardLookContext, setPageCardLook, useCardLookParam, NAV_FIRST, OVERVIEW_FIRST, backToTables as toAllTables, backToLanding, clearFocus, defaultTableOf, openAllTables, pushFocus, urlIsLanding, useEdges, useFocusParam, useLayout, useTablesOverview, useTallTable } from "@/lib/tableSwitches";
import { type Anim, nextAnim, stageKeyOf, targetOf } from "@/lib/overviewMachine";
import TablesOverview, { EASE, Edge, ZOOM_MS, stakesLabel, tableLabel, type EdgeRoom } from "@/components/TablesOverview";
import { gridOf, neighbourKey, placeOf } from "@/lib/tableGrid";
import { shellTables } from "@/lib/shells";
import { SUPPORTED_TABLES } from "@/lib/tableSet";
import { NavPill, useFadeIn } from "@/components/TableNav";

// The URL hash: #model=<slug> opens the model drawer, and Back closes it.
// openedInPage: the drawer's history entry was pushed by a click here, not a deep link, so
// closing it should step back instead of leaving an extra entry behind.
const isModelHash = (h: string) => h.startsWith("#model=");
let lastHash = "";
let openedInPage = false;
let goingBack = false; // history.back() is async: ignore a second close until the hash changes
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
  if (!isModelHash(window.location.hash) || goingBack) return; // Back already left the drawer's entry
  if (openedInPage) {
    openedInPage = false;
    goingBack = true;
    history.back();
    return;
  }
  history.replaceState(history.state, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange")); // replaceState does not fire it
};

// The site's title: No-LLMit and what it is, with About's link (the desktop's header, and phone draft A's: page's head).
// `as`: a phone's page has its own (screen-reader) h1, so its pictured title is not a second one.
// `about`: the link at the subtitle's end, phone draft A's pictured header only: the desktop's About is the page's
// top-right pill (AboutPill), the Stats button's family.
function TitleBlock({ as: H = 'h1', className, about = true }: { as?: 'h1' | 'p'; className: string; about?: boolean }) {
  return (
    <div className={className}>
      <H className="text-display font-bold text-balance" style={{ color: 'rgb(55, 53, 47)', lineHeight: 1.1 }}>No-LLMit</H>
      <p className="text-body" style={{ color: MUTED }}>
        Spectate (or play against) SOTA LLMs in a No Limit Texas Hold&apos;em cash game.{about && ' '}
        {/* The home page's last screen; /about stays its own page (a new tab, a shared link). */}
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

// Fit-to-screen: the stage (table, sidebar, reasoning) takes one uniform zoom so the whole
// table screen fits the window, up to 125% and down to 75%. With a fine pointer the window here is the desktop's
// picture's (lib/layout's fitPicture: never under 1440x790 in its px, drawn --k times), so browser zoom and a small
// window change only the size the whole screen is drawn at, never this fit or what is beside the table (owner, round 12).
// The phone layout (lib/layout's PHONE, passed in) is at 1.
// Below the 75% floor (with the picture: inside a table opened from the overview, its pills' gutters on a tall narrow
// window; round 9 also put a zoomed desktop here) the screen itself is drawn smaller as one picture: its zoom (`k`, CSS zoom on the section) shrinks the header,
// the stage at its floor, the pills and Stats together so all of it fits the window, laid out as on a window
// that has the room (nothing moves relative to anything else, nothing scrolls sideways). The section is then
// 100svh / k tall in its own px, so it still fills the window.
// The stage's width as drawn (at most the screen's) is --stage-w on the root: the
// stats overview, its cards, About and the sticky bar take that column (StatsSections), so every screen has its margins.
// Self-contained (nothing from outside its body): BEFORE_PAINT runs its source inline too.
// Inside a table shown from the overview (html[data-nav-room], owner round 11) the fit makes the room for the ways to its
// neighbours (page.tsx's navAt): a gutter each side of the stage for the left and right pills, as wide as the widest
// (`nav.full`: every supported table's label, and the live tables' from the attribute: "label|label"), the band
// under the table (the reasoning panel's margin, set here in the stage's px so it draws nav.h + 2 * nav.gap), and the
// band over it (globals.css). Where the full pills' gutters would cost the table more than nav.cost of its size (or
// take it under the floor), the compact (the arrow and the stakes), then the round arrow-only pill: data-nav-form.
function fitStage(phone: string, nav: { h: number; gap: number; edge: number; cost: number; floor: number; full: string[] }) {
  const stage = document.querySelector<HTMLElement>('.stage-zoom'), screen = stage?.closest('section');
  if (!stage || !screen) return;
  const root = document.documentElement, room = root.getAttribute('data-nav-room'), reason = stage.querySelector<HTMLElement>('[data-reasoning]');
  // With the ways round a table the stage's floor is nav.floor: the bands over and under the table come out of the
  // table's size (the fit) before the whole screen is drawn smaller (k), so the header, the pills and Stats keep theirs.
  const FLOOR = room !== null ? nav.floor : 0.75, CAP = 1.25, box = (e: Element) => e.getBoundingClientRect();
  // The desktop's picture (lib/layout's fitPicture, --k): the fit below is worked in its laid-out px (the window over kp),
  // and the screen drawn kp times that, so every zoom draws the same screen (owner, round 12).
  const kp = parseFloat(root.style.getPropertyValue('--k')) || 1;
  let k = 1, form: string | null = null;
  if (reason) reason.style.marginTop = '';
  if (window.matchMedia(phone).matches) stage.style.zoom = '';
  else {
    const cs = getComputedStyle(screen);
    const kids = [...screen.children];
    // The screen's zoom as drawn now (its box as drawn over its own px).
    const k0 = box(screen).width / screen.offsetWidth || 1;
    // Everything on the screen but the stage, in the screen's own px: header, gaps, Stats button and padding.
    const chrome = (box(kids[kids.length - 1]).bottom - box(kids[0]).top - box(stage).height) / k0
      + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    // The window's room as drawn; offsetWidth/offsetHeight are the stage's unzoomed size.
    const W = box(screen).width / kp, H = root.clientHeight / kp, sw = stage.offsetWidth;
    // With the ways round: the band under the table in place of the reasoning panel's own margin (`down`, screen px).
    const m0 = reason && room !== null ? parseFloat(getComputedStyle(reason).marginTop) || 0 : 0;
    const sh = stage.offsetHeight - m0, down = room !== null ? nav.h + 2 * nav.gap : 0;
    let gut = 0;
    if (room !== null) {
      // The pills' widths in the Stats button's font: text, the arrow, the gap between them, padding and border.
      // (Its `font` shorthand is empty: the site's tabular figures have no place in it.) 4px over, for those figures.
      const fs = getComputedStyle(screen.querySelector('[data-stats-button]') ?? screen), font = `${fs.fontWeight} ${fs.fontSize} ${fs.fontFamily}`;
      const c = document.createElement('canvas').getContext('2d');
      const width = (t: string) => { if (!c) return t.length * 9 + 66; c.font = font; return Math.ceil(c.measureText(t).width) + 16 + 8 + 40 + 2 + 4; };
      const labels = [...nav.full, ...room.split('|').filter(Boolean)];
      const wide = (f: (l: string) => string) => Math.max(...labels.map(l => width(f(l))));
      const forms: [string, number][] = [['full', wide(l => l)], ['compact', wide(l => l.split(' · ')[0])], ['round', nav.h]];
      // The table's drawn scale with gutters `g` each side: the stage's fit, and under its floor the screen drawn as one
      // picture (k), as below. A form is taken while it costs the table no more than nav.cost of its size (of its own
      // size, 1, where the window would draw it larger): the full one, else the compact, else the round.
      const drawn = (g: number) => { const s = Math.min(CAP, (W - 2 * g) / sw, (H - chrome - down) / sh); return s >= FLOOR ? s : FLOOR * Math.min(1, W / (FLOOR * sw + 2 * g), H / (chrome + down + FLOOR * sh)); };
      const enough = Math.min(1, drawn(0)) * (1 - nav.cost);
      const pick = forms.find(([, w]) => drawn(w + nav.gap + nav.edge) >= enough - 1e-6) ?? forms[2];
      form = pick[0]; gut = pick[1] + nav.gap + nav.edge;
    }
    let s = Math.min((W - 2 * gut) / sw, (H - chrome - down) / sh);
    if (s < FLOOR) {
      // The stage at its floor and the rest at their size need more than the window: the screen as one picture, k
      // the largest that fits both ways (floored, so it never runs over).
      k = Math.floor(Math.min(W / (FLOOR * sw + 2 * gut), H / (chrome + down + FLOOR * sh)) * 10000) / 10000;
      s = FLOOR;
    }
    const z = Math.floor(Math.min(CAP, s) * 1000) / 1000;
    stage.style.zoom = String(z);
    if (reason && room !== null) reason.style.marginTop = `${down / z}px`;
  }
  if (form) { if (root.getAttribute('data-nav-form') !== form) { root.setAttribute('data-nav-form', form); dispatchEvent(new Event('navform')); } }
  else if (root.hasAttribute('data-nav-form')) { root.removeAttribute('data-nav-form'); dispatchEvent(new Event('navform')); }
  const K = k * kp;
  screen.style.zoom = K !== 1 ? String(K) : '';
  screen.style.minHeight = K !== 1 ? `calc(100svh / ${K})` : '';
  const w = Math.min(box(stage).width, box(screen).width);
  document.documentElement.style.setProperty('--stage-w', `${w}px`);
  // The wide stats' one scale (StatsSections' WIDE): laid out at 1480px across and zoomed as one unit to the stage's
  // column, so browser zoom changes only their size, never their layout; at least 0.85, where 13px text draws 11px,
  // except on a screen drawn as one picture (k < 1), whose stats are drawn the same way, to the column.
  // All of it in the picture's px (w / kp), drawn kp times.
  document.documentElement.style.setProperty('--sz', String(Math.floor((k < 1 ? w / kp / 1480 : Math.max(0.85, w / kp / 1480)) * kp * 10000) / 10000));
}
// The prerendered page, as parsed, before its first paint: the stage fitted and the blank boxes at their remembered sizes
// (lib/boxes), as the effects set them once React has hydrated, so nothing changes size when it does. Run where the
// parser has just passed the table screen, and again after the stats.
// The pills' family (Section's NEXT_BUTTON): its height, the gap between a way round a table and the table, and the
// least room between such a pill and the window's edge.
const PILL_H = 40, NAV_GAP = 8, NAV_EDGE = 8, NAV_COST = 0.12;
const NAV = { h: PILL_H, gap: NAV_GAP, edge: NAV_EDGE, cost: NAV_COST, floor: 0.6, full: SUPPORTED_TABLES.map(t => `${t.smallBlind}/${t.bigBlind} · ${t.depth} bb`) };
const BEFORE_PAINT = `(${fitStage})(${JSON.stringify(PHONE)},${JSON.stringify(NAV)});(${holdBoxes})(true)`;
const fit = () => fitStage(PHONE, NAV);

const PAGE_KEYS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 };

// How far the screen the window is inside (a [data-screen] taller than the window by more than a few px) can still
// scroll in direction `dir` before its edge; 0 when the window shows a whole screen. A snap point inside it (a phone's
// Profits & Losses) is an edge too: mandatory snapping never rests with one part-way in the window, so a free scroll
// there would only spring back.
// `ahead`: going down, the distance to such a snap point already in the window (null when none).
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

// `v`, else the last value it had that was not null.
function useHeld(v: string | null) {
  const [held, setHeld] = useState(v);
  if (v && v !== held) setHeld(v);
  return v ?? held;
}

type Dir = 'left' | 'right' | 'up' | 'down';
const STEP: Record<Dir, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const ARROWS: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
type Box = { left: number; top: number; width: number; height: number };
// The stage's moving parts for the zoom and the slide: its table, and the panels that slide in once it lands.
const stageParts = (stage: HTMLElement) => ({
  table: stage.querySelector<HTMLElement>('[data-desk-table]')!,
  panels: [stage.querySelector<HTMLElement>('#phone-stats'), stage.querySelector<HTMLElement>('[data-reasoning]')].filter(e => !!e),
});
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Panels in: faded in where they stand, after `delay` (never moved: a view change shakes nothing outside the table);
// out: faded, held until cancelled.
const panelsIn = (panels: HTMLElement[], delay: number) => panels.forEach(p => p.animate(
  [{ opacity: 0 }, { opacity: 1 }],
  { duration: reduced() ? 0 : 220, delay: reduced() ? 0 : delay, easing: EASE, fill: 'backwards' }));
const panelsOut = (panels: HTMLElement[]) => panels.map(p => p.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduced() ? 0 : 140, easing: 'ease-out', fill: 'forwards' }));
const stop = (...els: (HTMLElement | null | undefined)[]) => els.forEach(e => e?.getAnimations().forEach(a => a.cancel()));
// The way round a table (its arrow buttons or edges, and "All tables"): faded out before a zoom out or a slide.
const navParts = () => [...document.querySelectorAll<HTMLElement>('[data-table-nav], [data-edge], [data-all-tables-button]')];
// A slide (page.tsx): the two tables move together, one table's size and this gap apart (layout px), over SLIDE_MS on
// one curve, so they stay side by side the whole way (a push); before it, 140 ms of the pills fading.
const SLIDE_MS = 380, SLIDE_GAP = 48, SLIDE_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';
// The table as it stands, as a still picture: its DOM copied (drawn by the same CSS), not a table the page looks for
// (no data-desk-table, no ids), nothing in it a control, and no flight or deck mid-way.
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

// Where the arrow buttons go, in the screen's px (measured in page.tsx's room). Owner, round 11: a control sits on the
// side it leads to, and where room is short the layout adjusts, never the control. Up: centred over the table, in the
// room between the header (today's session line) and the table. Down: centred under the table, in the room between it
// and the reasoning panel. Left: at the table's left, right: at the right of Profits & Losses, both centred on the
// table's height. The room is made, whenever a table is shown from the overview (`navRoom`: html[data-nav-room]), by
// fitStage: side gutters the width of the widest pill its fit leaves beside the stage, the band over the table
// (globals.css) and the one under it (the reasoning panel's margin), so the stage is the same for every table whatever
// its neighbours. Where the gutters would cost the table more than NAV_COST of its size, the left and right pills are
// compact (the arrow and the stakes), then arrow-only rounds (fitStage's data-nav-form). Every pill reads across.
type NavRoom = { table: Box; sideRight: number; reasonTop: number; secW: number; form: NavForm };
type NavForm = 'full' | 'compact' | 'round';
function navAt(d: Dir, r: NavRoom): CSSProperties {
  const { table: t } = r, cx = t.left + t.width / 2, cy = t.top + t.height / 2;
  if (d === 'up') return { left: cx, top: t.top - NAV_GAP - PILL_H, transform: 'translateX(-50%)' };
  if (d === 'down') return { left: cx, top: (t.top + t.height + r.reasonTop) / 2 - PILL_H / 2, transform: 'translateX(-50%)' };
  if (d === 'left') return { right: r.secW - t.left + NAV_GAP, top: cy - PILL_H / 2 };
  return { left: r.sideRight + NAV_GAP, top: cy - PILL_H / 2 };
}

// About (the desktop's): the Stats button's pill at the page's top-right corner, across from "All tables", inside the
// screen's top padding (pt-3, lg:pt-4), so it is drawn from the prerender on. The subtitle's link was a 14px line in a
// sentence; a pill of the family's height there would make the header taller and move the table.
function AboutPill() {
  return (
    <Link href="/about" data-about-pill data-pill
      onClick={e => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pageTo('about', false); } }}
      className={`absolute z-20 right-0 top-3 lg:top-4 max-md:hidden outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)] ${NEXT_BUTTON} ${PILL_MIN}`}
      style={NEXT_STYLE}>
      <Info size={16} weight="bold" aria-hidden style={{ color: BLUE }} /> About
    </Link>
  );
}

// "All tables": the Stats button's pill at the page's top-left corner. On the landing (`open`) it opens the overview of
// every table, a grid of four squares its sign; inside a table opened from the overview it goes back there (an arrow back).
// `warm`: the first pointer or focus on it, so the overview is drawn before the click zooms out into it.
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

// The overview's way back to the landing's table (the default one), where "All tables" stood on it: the same pill.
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
  // The tables' machine (lib/overviewMachine; below): what the stage shows at rest (undefined: not started) and the
  // animation running. It runs on the desktop whenever the engine reports more than one table (`overviewOn`: the tables of
  // the last render, as the table count is known only from useGameState's tables, below); with one table the URL's table
  // is the stage's and the page is the single-table page. `landingMode`: at rest on the landing (the URL names no table and
  // not the overview: lib/tableSwitches), the default table as one table, "All tables" its one way to the others.
  const mounted = useLayout(), desk = mounted !== 'phone', phone = mounted !== 'desk';
  const focusParam = useFocusParam();
  const switchOn = useTablesOverview(); // ?tables=1: the overview (old links open it directly)
  const [multi, setMulti] = useState(false);
  const overviewOn = multi;
  const [shown, setShown] = useState<string | null | undefined>(undefined);
  const [anim, setAnim] = useState<Anim | null>(null);
  const [landingMode, setLandingMode] = useState(false);
  const stageKey = useHeld(overviewOn ? stageKeyOf(shown, anim) : focusParam);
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
  } = useGameState(stageKey);
  const multiNow = mounted === 'desk' && tables.length > 1;
  if (multiNow !== multi) setMulti(multiNow);
  useEffect(() => setTypingPace(gameState?.pace), [gameState?.pace]); // reasons type in step with the table's pace
  // Sound starts on the first gesture (SoundToggle does it too, but a phone no longer mounts the desktop status row).
  useEffect(() => {
    if (!isSoundOn()) return;
    const once = unlockOnFirstGesture();
    return () => { window.removeEventListener('pointerdown', once); window.removeEventListener('keydown', once); };
  }, []);

  const [elapsedTime, setElapsedTime] = useState<string>('00:00:00');
  const [counting, setCounting] = useState(false); // the next-hand countdown shows (until dealAt)
  const { usage, error: usageError } = useUsage(connection !== 'connecting'); // the hub counts this page once its stream opens
  const watching = usageError ? undefined : usage?.table?.spectators;
  const isLive = connection === 'open' && !tableNotice;
  // The connection bar only once the server has been unreachable for a while (useGameState): a bar shown and hidden on a
  // normal load moved every screen by its height (--bar-h).
  const bar = connection === 'down';
  // The status label and the hand counter, blinds and timer stand in blank until they are known, then fade in together,
  // with what the label appends (· N watching), so the row changes once and unseen. The label and the hand number hold
  // their remembered widths while blank (lib/boxes), so the toggles beside them do not move when they fill in.
  const statusKnown = connection === 'down' || (!!gameState && (!!usage || usageError));
  const handKnown = statusKnown && (gameState?.handNumber ?? 0) > 0;

  // Timer effect - update elapsed time every second using server's gameStartTime. Before the paint, so the row's first
  // frame has the time and not 00:00:00.
  useLayoutEffect(() => {
    if (!gameState?.gameStartTime) return;
    
    const serverStartTime = new Date(gameState.gameStartTime);
    
    const updateTimer = () => {
      const now = new Date();
      const diff = Math.floor((now.getTime() - serverStartTime.getTime()) / 1000);
      const hours = Math.floor(diff / 3600).toString().padStart(2, '0');
      const minutes = Math.floor((diff % 3600) / 60).toString().padStart(2, '0');
      const seconds = (diff % 60).toString().padStart(2, '0');
      setElapsedTime(`${hours}:${minutes}:${seconds}`);
    };
    
    // Update immediately
    updateTimer();
    
    // Then update every second
    const interval = setInterval(updateTimer, 1000);

    return () => clearInterval(interval);
  }, [gameState?.gameStartTime]);

  // Derived state
  const players = gameState?.players || [];
  const pot = gameState?.pot || 0;
  const communityCards = gameState?.communityCards || [];
  const street = gameState?.street || 'preflop';
  // Use displayState.playerIdx for highlight when actively displaying a player's turn
  // This keeps the highlight on the current player during reasoning + 5s wait
  const currentPlayerIdx = displayState?.playerIdx ?? (gameState?.currentPlayerIdx ?? -1);
  const stakes = gameState?.stakes || { smallBlind: 5, bigBlind: 10 };
  const handNumber = gameState?.handNumber || 0;
  const turnKey = displayState ? `${handNumber}:${displayState.turn}` : ''; // the typing record's key: turns restart each hand
  const winners = gameState?.winners || [];
  // The overview's view changes (a zoom in, a slide): the reason the table landed on already had is drawn whole, as the
  // table is (a view change replays nothing); one that arrives after it types. Noted in the render the stage changes
  // table, while that change's animation runs (a load of ?t=KEY is no view change: its reason types as on the plain page).
  const reasonKey = displayState?.reason ? `${turnKey}|${displayState.reason}` : '';
  const [viewReason, setViewReason] = useState<{ key: string | null; reason: string | null }>({ key: stageKey, reason: null });
  if (overviewOn && stageKey !== viewReason.key) setViewReason({ key: stageKey, reason: anim ? reasonKey : null });
  const reasonWhole = overviewOn && viewReason.key === stageKey && !!reasonKey && viewReason.reason === reasonKey;
  const isHandComplete = street === 'complete';

  // All-time stats feed the leaderboard, the drawer and the stats sections; the stream sends them on connect and as each hand is saved.
  // No stats event yet means loading; once the stream has given up with none, that is the error.
  const statsError = !stats && gaveUp ? "can't reach the game server" : null;
  // The phone seat popup's stats: all-time, by model name.
  const seatStats = useMemo(() => (stats ? Object.fromEntries(stats.models.map(m => [m.name, m])) : undefined), [stats]);

  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => '');
  const draftA = useSyncExternalStore(noSub, isDraftA, () => false); // phone draft A (app/a): the landing fill under the caption
  const fill = useFill();
  const tall = useTallTable(); // draft A's tall table (?table=tall): the first screen is the table and its caption, no fill or header
  // The URL names no stats screen: an old #stats, #race or #pairwise link opens the page at its top.
  useEffect(() => {
    if (!window.location.hash || isModelHash(window.location.hash)) return;
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
    const top = () => window.scrollTo({ top: 0, behavior: "instant" });
    top();
    // A production build hydrates before the load event, and the browser still scrolls to the old anchor until then.
    if (document.readyState !== "complete") window.addEventListener("load", top, { once: true });
  }, []);
  // Asked for from another page (About's Open Stats, Section's OPEN_STATS): the Stats screen once the page has loaded and
  // drawn it, as the Stats tab opens it.
  useEffect(() => {
    let asked = false;
    try { asked = sessionStorage.getItem(OPEN_STATS) === '1'; } catch {}
    if (!asked) return;
    let tries = 0, t: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      if (!document.getElementById(isPhone() ? 'phone-stats' : 'stats') && tries++ < 40) { t = setTimeout(go, 100); return; }
      try { sessionStorage.removeItem(OPEN_STATS); } catch {} // only now: an effect run twice (dev) asks once
      if (!isPhone()) pageTo('stats', true);
      else if (isDraftA()) pageToStats(true);
      else pageTo('phone-stats', true);
    };
    const start = () => { t = setTimeout(go, 150); };
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start, { once: true });
    return () => { clearTimeout(t); window.removeEventListener('load', start); };
  }, []);
  const drawerSlug = hash.startsWith('#model=') ? hash.slice('#model='.length) : null;
  // Mounted from the first time a model opens, then kept (it closes as a dialog does).
  const [drawerEver, setDrawerEver] = useState(false);
  const [drawerFailed, setDrawerFailed] = useState(false); // its last load failed, both tries
  useEffect(() => {
    if (!drawerSlug || drawerEver) return;
    let live = true;
    // Not a transition: a model was asked for, and the Trends replay's frames (sync updates) would restart a transition's
    // render of the page until the replay ended (8 s on a phone). A default update renders in one go, and is not lazy.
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

  // Phones: the tab bar's part is where the page is (the table while it shows, else About or the stats); a tap goes to
  // the top of that part: the table, Profits & Losses over the stats (#phone-stats), About. On an opened stats card,
  // Stats goes back to the overview.
  const screen = useScreen();
  // The layout shown (lib/layout, `mounted` above): only its own parts are mounted once hydrated (null until then: both,
  // CSS shows one).

  // The tables overview (lib/tableSwitches), desktop only, with more than one table: "All tables" on the landing (or a
  // ?tables=1 link) shows it, a click zooms a table into the stage, and Back, Esc or "All tables" zooms it back into its
  // cell; its way back zooms the landing's table back in. The stage stays laid out under the overview (hidden), so the
  // table lands exactly where it always is. The URL decides where the page goes (lib/overviewMachine): an input changes it
  // (a click or an edge pushes ?t, Esc and "All tables" go back), and the machine animates toward it one step at a time.
  const edges = useEdges();
  // ?cards=bold|a|b|c (a draft): the bolder cards on this page's own table (not the overview's small ones).
  const cardLook = useCardLookParam();
  useEffect(() => setPageCardLook(cardLook), [cardLook]);
  const keys = useMemo(() => tables.map(t => t.key), [tables]);
  // The URL's table: its ?t, else the overview (?tables=1: none), else the landing's, the default (5/10 at 200 bb, else the
  // engine's first).
  const defaultKey = defaultTableOf(keys), urlLanding = !focusParam && !switchOn;
  const target = targetOf(focusParam, keys) ?? (switchOn ? null : defaultKey);
  // The landing's view: at rest there, or zooming in to it (its way back); a zoom out from it keeps it until it ends.
  const landingView = overviewOn && (anim?.kind === 'in' ? urlLanding : landingMode);
  // The status row's per-table texts of every table, so on the overview the row keeps one width whatever table shows.
  const reserve = useMemo(() => overviewOn && !landingView ? { hands: tables.map(t => `Hand #${t.gameState?.handNumber || '0'}`), stakes: tables.map(t => `${t.gameState?.stakes.smallBlind ?? 0}/${t.gameState?.stakes.bigBlind ?? 0}`) } : undefined, [overviewOn, landingView, tables]);
  // The stage's table's big blind, for ?stacks=1's chips while it zooms (seen far: StackGlyph).
  const stageDepth = useMemo(() => (overviewOn ? { bb: stakes.bigBlind } : null), [overviewOn, stakes.bigBlind]);
  const atRest = !anim, hidden = overviewOn && shown === null && atRest; // the stage under the overview
  const showOverview = overviewOn && (shown === null || anim?.kind === 'in' || anim?.kind === 'out');
  const chrome = overviewOn && !!shown && atRest; // the way back and the neighbours, at rest on a table
  // Drawn from the landing until they have faded out before a zoom out or a slide (the anim effect fades them). On the
  // landing's table only "All tables" (open), no arrows; on the overview its way back to the landing (faded as a zoom in starts).
  const navShown = overviewOn && !!shown && !landingView && (atRest || anim?.kind === 'out' || anim?.kind === 'slideOut');
  const landingShown = overviewOn && !!shown && landingView && (atRest || anim?.kind === 'out');
  const backShown = overviewOn && shown === null && (atRest || anim?.kind === 'in');
  const defaultTable = tables.find(t => t.key === defaultKey);
  // The overview is drawn (hidden under the stage) from the first time it is wanted: "All tables" pointed at, focused or
  // clicked, a URL that names it or a table opened from it; on the landing until then nothing of it is drawn.
  const [overviewEver, setOverviewEver] = useState(false);
  if (overviewOn && !overviewEver && (switchOn || !!focusParam || !!anim || shown === null)) setOverviewEver(true);
  const warm = useCallback(() => setOverviewEver(true), []);
  const openAll = () => { flushSync(() => setOverviewEver(true)); openAllTables(); };
  const mainRef = useRef<HTMLDivElement>(null), statsButton = useRef<HTMLButtonElement>(null), overlay = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const animId = useRef(0); // the running animation's id: an end of any other is stale and ignored
  // A slide's still picture of the table it leaves (ghostOf), pushed out beside the new one; gone when the slide ends.
  const ghost = useRef<HTMLElement | null>(null);
  const dropGhost = () => { ghost.current?.remove(); ghost.current = null; };
  // Where the overview, the edges and the way back go, in the screen's px (measured below).
  const [room, setRoom] = useState<{ overview: Box; edges: Partial<Record<Dir, EdgeRoom>>; back: { left: number; top: number }; k: number; w: number; nav: NavRoom } | null>(null);
  // ?shells=N (a draft): the overview draws N tables, the live ones among the shells by stakes then depth (TablesOverview); its grid is the
  // neighbours' above and below, and its table's width where the zoom starts.
  const shellsN = parseShells(useShellsKey())?.n ?? 0;
  // Every table the overview draws (the live ones and the shells), by stakes then depth (lib/tableGrid): the grid's rows
  // are the neighbours round a table and a slide's direction.
  const gridKeys = useMemo(() => [...keys, ...shellTables(keys, shellsN - keys.length).map(t => t.key)], [keys, shellsN]);
  const grid = useMemo(() => (room ? gridOf(gridKeys, room.overview.width, room.overview.height) : null), [room, gridKeys]);
  const gridRows = grid?.rows ?? null, placeAt = useCallback((k: string) => (gridRows ? placeOf(gridRows, k) : null), [gridRows]);
  // The header's per-table items (hand, stakes, clock) open as a table zooms in and fold away as it zooms out (StatusRow).
  const perTable = !overviewOn || !(anim ? anim.kind === 'out' : (shown === undefined ? target === null : shown === null));
  // In the zoom the stage's table is the overview's small one growing: it starts seen from far away, as the cell drew it,
  // and becomes the page's table (PokerTable's lod, the --lod-t and --lod-o animations below); zooming out, back.
  const zoomLod = overviewOn && room && grid?.tw && grid.tw < room.w && (anim?.kind === 'in' || anim?.kind === 'out') ? { k: 1000 / grid.tw, morph: true } : null;
  // A ?t no table has (a stale link, or a table gone from the stream) is dropped, so the page is on the overview (with
  // ?tables=1) or the landing.
  useEffect(() => { if (overviewOn && focusParam && keys.length && !keys.includes(focusParam)) clearFocus(); }, [overviewOn, focusParam, keys]);
  // Off (a resize to a phone): forget the machine, and any animation still running ends unheard.
  useEffect(() => {
    if (overviewOn) return;
    animId.current++;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShown(undefined); setAnim(null); setLandingMode(false);
    // A ?tables=1 load with one table: OVERVIEW_FIRST's hidden stage shown once the tables are known.
    if (tables.length || gaveUp) document.documentElement.removeAttribute('data-overview');
  }, [overviewOn, tables.length, gaveUp]);
  // The room for the ways round a table (fitStage, navAt): whenever a table is shown from the overview, and under the
  // overview itself, so a zoom in lands on the stage as it will stay; never on the landing's table. Before the
  // animation's effect (declared after this), so a zoom starts from the stage as fitted.
  const navRoom = overviewOn && !landingView;
  const liveLabels = useMemo(() => tables.map(tableLabel).join('|'), [tables]);
  useLayoutEffect(() => {
    const root = document.documentElement, want = navRoom ? liveLabels : null;
    if (root.getAttribute('data-nav-room') === want) return;
    if (want === null) root.removeAttribute('data-nav-room'); else root.setAttribute('data-nav-room', want);
    fit();
  }, [navRoom, liveLabels]);
  // At rest and not where the URL says: start the next step. Before the paint, so no frame shows the stage between.
  useLayoutEffect(() => {
    if (!overviewOn) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (shown === undefined) { setShown(target); setLandingMode(target !== null && urlLanding); return; }
    document.documentElement.removeAttribute('data-overview'); // OVERVIEW_FIRST's part is done
    if (anim) return; // its end plans the next step
    // There: the landing's view or a table's as the URL says (the same table both ways: only the way round it changes).
    if (shown === target) { if (landingMode !== (shown !== null && urlLanding)) setLandingMode(shown !== null && urlLanding); return; }
    const next = nextAnim(++animId.current, shown, target, keys, gridRows ? placeAt : 1);
    if (next) setAnim(next);
  }, [overviewOn, shown, anim, target, keys, gridRows, placeAt, urlLanding, landingMode]);
  // Each animation, run once (a new object each step); its end sets the next state only if it is still the running one.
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
      // One table growing: its logos and cards ease from their far size to their own with the zoom's curve (--lod-t), and
      // the text the overview fades out fades in over the last third (--lod-o; globals.css).
      table.animate([{ '--lod-t': 0 }, { '--lod-t': 1 }], { duration: ZOOM_MS, easing: EASE, fill: 'both' });
      table.animate([{ '--lod-o': 0 }, { '--lod-o': 0, offset: 2 / 3 }, { '--lod-o': 1 }], { duration: ZOOM_MS, easing: 'linear', fill: 'both' });
      panelsIn(panels, ZOOM_MS);
      panelsOut([...document.querySelectorAll<HTMLElement>('[data-landing-back]')]);
      overlay.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ZOOM_MS, easing: EASE, fill: 'forwards' });
      grow.finished.then(landed, () => {});
    } else if (kind === 'out') {
      // The panels fade, then the table shrinks into its cell as the overview fades back over it.
      const cell = cellOf(from);
      // The shrink's fill dropped and the stage hidden in one task, so no frame shows the table back at its own size;
      // dropped first, as the commit may already start the next step's animation.
      const done = () => { if (!mine()) return; stop(table, ...panels, overlay.current); rest(); flushSync(() => { setShown(null); setLandingMode(false); setAnim(null); }); };
      stop(overlay.current);
      if (!cell || reduced()) { done(); return; }
      panelsOut([...panels, ...navParts()]);
      const b = table.getBoundingClientRect();
      table.style.zIndex = '30';
      table.style.transformOrigin = '0 0';
      const shrink = table.animate([{ transform: 'none' }, { transform: `translate(${(cell.left - b.left) / z()}px, ${(cell.top - b.top) / z()}px) scale(${cell.width / b.width})` }],
        { duration: ZOOM_MS, delay: 140, easing: EASE, fill: 'forwards' });
      // The reverse: the detail fades out over the first third, so the table that lands is the overview's far one.
      table.animate([{ '--lod-t': 1 }, { '--lod-t': 0 }], { duration: ZOOM_MS, delay: 140, easing: EASE, fill: 'both' });
      table.animate([{ '--lod-o': 1 }, { '--lod-o': 0, offset: 1 / 3 }, { '--lod-o': 0 }], { duration: ZOOM_MS, delay: 140, easing: 'linear', fill: 'both' });
      overlay.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ZOOM_MS, delay: 140, easing: EASE, fill: 'backwards' });
      shrink.finished.then(done, () => {});
    } else if (kind === 'slideOut') {
      // The panels and the way round fade first, the table still (as in the zoom out), so no pill floats over a moving
      // table; then the stage takes the new table at once and a still picture of the old one (its DOM, copied as it
      // stands) is pushed out as the new one comes in beside it, both the same way: no frame shows an empty stage.
      dropGhost();
      panelsOut([...panels, ...navParts()]);
      const wait = table.animate([{ transform: 'none' }, { transform: 'none' }], { duration: reduced() ? 0 : 140 });
      wait.finished.then(() => { if (!mine()) return; if (!reduced()) ghost.current = ghostOf(table); setAnim({ ...anim, kind: 'slideIn' }); }, () => {});
    } else {
      stop(table, ...panels);
      const g = ghost.current;
      if (reduced() || !g) { dropGhost(); landed(); return; }
      // The old table's picture over its own place, the new table one table's width (or height) and a gap away.
      Object.assign(g.style, { position: 'absolute', left: `${table.offsetLeft}px`, top: `${table.offsetTop}px`, width: `${table.offsetWidth}px`, margin: '0', pointerEvents: 'none', zIndex: '1' });
      (table.offsetParent ?? table.parentElement)!.appendChild(g);
      const D = [dx * (table.offsetWidth + SLIDE_GAP), dy * (table.offsetHeight + SLIDE_GAP)];
      const o = { duration: SLIDE_MS, easing: SLIDE_EASE };
      g.animate([{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.55 }, { transform: `translate(${-D[0]}px, ${-D[1]}px)`, opacity: 0 }], o);
      const arrive = table.animate([{ transform: `translate(${D[0]}px, ${D[1]}px)`, opacity: 0 }, { opacity: 1, offset: 0.45 }, { transform: 'none', opacity: 1 }], o);
      panelsIn(panels, SLIDE_MS);
      arrive.finished.then(() => { dropGhost(); landed(); }, () => {});
    }
  }, [anim]);
  // A click on the table while it shrinks into its cell is a click on that cell (the viewer sees the table they just
  // left and clicks it again): it opens that table again, as a click on the cell would (queued: the zoom out ends, then it
  // zooms back in). Not a click on what the shrinking table holds (a seat's model link).
  useEffect(() => {
    const stage = stageRef.current;
    if (anim?.kind !== 'out' || !anim.from || !stage) return;
    const key = anim.from;
    // Only while it is still shrinking: a zoom out with reduced motion ends in its own commit, before this effect's cleanup.
    const shrinking = () => stageParts(stage).table.getAnimations().some(a => a.playState === 'running');
    const reopen = (e: MouseEvent) => { if (e.button !== 0 || !e.detail || !shrinking()) return; e.preventDefault(); e.stopPropagation(); pushFocus(key); };
    stage.addEventListener('click', reopen, true);
    return () => stage.removeEventListener('click', reopen, true);
  }, [anim]);
  // Keyboard focus follows: after a zoom in to the way back, after a zoom out to the table's cell, when it was on
  // something that has gone (the cell under the stage, the way back) or nowhere.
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
  // The neighbour that way on the overview's grid as drawn at this window (lib/tableGrid); a shell there (?shells=N) is
  // no way in: none.
  const neighbour = (d: Dir) => {
    const k = shown && gridRows ? neighbourKey(gridRows, shown, d) : null;
    return k ? tables.find(t => t.key === k) ?? null : null;
  };
  const openTable = pushFocus;
  const backToTables = () => { if (target !== null) toAllTables(); };
  // To a neighbour: only at rest on a table (an arrow held down steps one table per slide).
  const goTo = (d: Dir) => { const n = neighbour(d); if (n && atRest && shown === target) pushFocus(n.key); };
  // Esc goes back to all tables; an arrow key to the neighbour that way (before the page's own keys, which page
  // screens). While a table is in focus or on its way, never the page's keys.
  useEffect(() => {
    if (!overviewOn || (shown === null && atRest) || landingView) return; // the landing's keys are the page's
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
  // Where the overview and the edges go, in the screen's px: the overview under the header down to the Stats button; the
  // edges in the room round the stage (beside the table and the sidebar, between the header and the table, under the
  // reasoning), never over them.
  useLayoutEffect(() => {
    const main = mainRef.current, stage = stageRef.current, screen = stage?.closest('section'), btn = statsButton.current;
    if (!overviewOn || !main || !stage || !screen || !btn) return;
    const measure = () => {
      // Not while the table zooms or slides: its box is moving, and what is placed from it (the pills) would move with it.
      if (stage.querySelector('[data-desk-table]')?.getAnimations().some(a => a.playState === 'running')) return;
      // Boxes as drawn, taken into the screen's own px (what the pills' left and top are in): a screen drawn as one
      // picture (fitStage's k, its CSS zoom) draws its px k times their size.
      const s = screen.getBoundingClientRect(), k = s.width / screen.offsetWidth || 1, kp = pictureK();
      const inPx = (r: DOMRect) => ({ left: (r.left - s.left) / k, top: (r.top - s.top) / k, right: (r.right - s.left) / k, bottom: (r.bottom - s.top) / k, width: r.width / k, height: r.height / k });
      const t = inPx(stage.querySelector('[data-desk-table]')!.getBoundingClientRect()), st = inPx(stage.getBoundingClientRect());
      const side = inPx(stage.querySelector('#phone-stats')!.getBoundingClientRect()), head = inPx(main.previousElementSibling!.getBoundingClientRect()), b = inPx(btn.getBoundingClientRect());
      // The window's edges in the same px.
      const winRight = (Math.min(innerWidth, document.documentElement.clientWidth) - s.left) / k, winLeft = -s.left / k, foot = (innerHeight - s.top) / k;
      const bTop = b.top;
      // The screen's right edge in its px: it clips (overflow), so nothing past it shows.
      const sRight = Math.min(screen.offsetWidth, winRight);
      // Each neighbour's room: the free space beside the table and the sidebar, between the header and the table, under
      // the reasoning panel. Wide or tall enough for its label: the neighbour itself, faded; else a slim tab at that edge
      // (in the gap when there is one, else in the table's own empty corner cell).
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
        // The overview: the first screen under the header, down to the Stats button (the single-table page's, where it
        // always is), 40px (as drawn) in from the window's sides, so it never runs wall to wall.
        // (40px of the desktop's picture: kp times that as drawn.)
        overview: { left: winLeft + 40 * kp / k, top: head.bottom + 6, width: (document.documentElement.clientWidth - 80 * kp) / k, height: Math.min(foot, bTop) - head.bottom - 12 },
        edges,
        // "All tables": the page's top-left content corner (the screen's left edge, under its top padding).
        // k in the picture's px (TablesOverview's READABLE_W is a width as drawn at 100%).
        back: { left: 0, top: pad }, k: k / kp,
        w: t.width,
        nav: {
          table: { left: t.left, top: t.top, width: t.width, height: t.height }, sideRight: side.right, secW: screen.offsetWidth,
          reasonTop: inPx(stage.querySelector('[data-reasoning]')!.getBoundingClientRect()).top,
          form: (document.documentElement.dataset.navForm ?? 'full') as NavForm,
        },
      };
      setRoom(r => (JSON.stringify(r) === JSON.stringify(next) ? r : next));
    };
    measure();
    // The header's rows too: a row that settles late (its font, a status) moves the overview's top.
    const ro = new ResizeObserver(measure);
    for (const e of [screen, stage, ...main.parentElement!.children]) if (e !== main) ro.observe(e);
    let live = true;
    document.fonts?.ready.then(() => { if (live) measure(); });
    // fitStage's choice of pill (full, compact, round) can change with no box changing size.
    addEventListener('navform', measure);
    return () => { live = false; ro.disconnect(); removeEventListener('navform', measure); };
  }, [overviewOn, chrome, atRest]);

  const tableRef = useRef<HTMLDivElement>(null);
  // Plain IntersectionObserver: motion's useInView never reports "out" for an element that
  // starts out of view (a reload below the table).
  const [tableInView, setTableInView] = useState(true);
  const [scrolled, setScrolled] = useState(false); // the sticky bar slides in on a scroll, not on a load below the table
  useEffect(() => {
    let first = true;
    // The top 44px sit under the bar itself, so they do not count as visible. On a phone the row has no box of its own
    // (it lets the caption sit between the table and the sidebar), so the phone table (data-oval; draft A's, data-a-table) is watched too.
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
  }, [mounted, tall]); // the phone table mounts and unmounts with the layout (and draft A's with ?table=tall)

  // The stage's fit (fitStage), kept as the window, the stage or the screen change size.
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

  // ↑ ↓ ← →, PageUp/PageDown and Space page between screens, unless a field, the drawer or a panel
  // that can still scroll that way has the keys. Down on the last screen goes back to the overview (pageBy).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Space and Shift+Space page like PageDown and PageUp (the browser's own Space scroll stopped wherever proximity snap left it).
      const space = e.key === ' ';
      const dir = space ? (e.shiftKey ? -1 : 1) : PAGE_KEYS[e.key];
      if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || (e.shiftKey && !space)) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input, select, textarea, [contenteditable], dialog')) return;
      if (space && t?.closest('button, a, summary, [role=button], [role=checkbox], [role=switch]')) return; // Space presses those
      const sideways = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      if (sideways ? t?.closest('.panel-scroll') : scrollsInside(t, dir)) return;
      e.preventDefault();
      pageBy(dir);
    };
    // One wheel or trackpad gesture moves exactly one screen. Wheel inside a panel scrolls the
    // panel until it reaches its end. Events in the paged direction keep the lock alive, so
    // momentum after a flick never pages twice; a reversal is a new gesture and pages at once.
    // Only a page that moved arms the lock: scrolling into either end of the page must not
    // swallow the reversal that follows (the trap on the last screen).
    let lockUntil = 0;
    let lockDir = 0;
    let insideUntil = 0; // the gesture scrolled a panel: its rest never pages
    let lastAbs = 0;
    let rises = 0; // events in a row with a growing |deltaY|: momentum only decays, a new swipe ramps up
    let lastT = 0;
    let riseAt = -1; // when the current ramp began, if it began from rest (a gap or a near-zero delta): a new touch
    let armedAt = 0; // when the lock or the panel guard was last armed
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('dialog')) return;
      const now = e.timeStamp; // when the input happened, so main-thread jank never reads as a pause
      // Chrome lets a page cancel a wheel gesture only from its first event: one left alone makes the rest of the
      // gesture uncancelable, and the browser then scrolls it natively alongside pageBy (mid-way landings, skips).
      // So a gesture's start that is not clearly sideways (no delta, a finger's diagonal jitter) is claimed too,
      // as is anything sideways mid-gesture; a clear sideways swipe stays the browser's (back/forward, a wide table).
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
        if (Math.abs(e.deltaX) < 3 || now < lockUntil) e.preventDefault();
        return;
      }
      const dir = e.deltaY > 0 ? 1 : -1;
      // A reversal pages only when it is deliberate: one small opposite event in a noisy
      // momentum tail just extends the lock. The lock comes before the panel check: the tail of a
      // flick that paged onto a card must not scroll that card's panel, then page again at its end.
      const abs = Math.abs(e.deltaY);
      if (abs > lastAbs) {
        // From rest: after a real pause, or from a near-zero delta. 120 ms, not less: when the main thread is busy
        // Chrome coalesces a steady swipe's events, so gaps of 30-60 ms with growing deltas arrive mid-gesture,
        // which read as a new touch and paged a second screen in one gesture.
        if (!rises) riseAt = now - lastT > 120 || lastAbs <= 2 ? now : -1;
        rises++;
      } else rises = 0;
      lastAbs = abs;
      lastT = now;
      const fresh = rises >= 3 && abs >= 8 && riseAt > armedAt; // fingers down again after this gesture was handled (3 rises: a coalescing spike in a momentum tail gives 2)
      if (now < lockUntil && !fresh && (dir === lockDir || abs < 10)) {
        e.preventDefault();
        lockUntil = Math.max(lockUntil, now + 200);
        return;
      }
      // A gesture that scrolls a panel stops at the panel's end; only a new one pages on.
      if (scrollsInside(t, dir)) {
        if (now >= insideUntil) armedAt = now;
        insideUntil = now + 200;
        return;
      }
      // A screen taller than the window (high browser zoom, a short window) scrolls freely, like a panel, to its edge:
      // the wheel moves it as the browser would, stopped at the edge; the next gesture pages on, one screen.
      // Moved here, event by event (the browser's own animated wheel scroll ran past the edge, where mandatory snapping
      // pulled it back). A snap point inside the screen coming into the window (a phone's Profits & Losses) is where a
      // new gesture down goes, as a page.
      const { room, ahead } = roomInside(dir);
      if (room > 1) {
        if (now >= insideUntil) armedAt = now;
        insideUntil = now + 200;
        e.preventDefault();
        const px = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? window.innerHeight : 1);
        window.scrollBy({ top: dir * Math.min(px, room), behavior: 'instant' });
        return;
      }
      if (ahead !== null && (now >= insideUntil || fresh) && Math.abs(e.deltaY) >= 4) {
        e.preventDefault();
        window.scrollBy({ top: ahead }); // smooth via scroll-behavior in globals.css
        lockUntil = now + 700;
        armedAt = now;
        lockDir = dir;
        return;
      }
      e.preventDefault();
      if (now < insideUntil && !fresh) {
        insideUntil = now + 200;
        return;
      }
      if (Math.abs(e.deltaY) < 4) return;
      lockUntil = pageBy(dir) ? now + 700 : 0;
      armedAt = now;
      lockDir = dir;
    };
    // Keyboard focus scrolls the focused element into view, which can stop between screens;
    // focus inside the stats stage lands on the overview at least. A resize moves every screen
    // edge; phones skip this (their URL bar resizes constantly, and mandatory snap re-snaps).
    const onFocus = (e: FocusEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t?.matches(':focus-visible') || t.closest('dialog')) return;
      const stats = document.getElementById('stats');
      const min = stats && t.closest('[data-stage]') ? stats.getBoundingClientRect().top + window.scrollY : 0;
      requestAnimationFrame(() => !isPaging() && resnap(min)); // a click-to-jump focuses its destination as it pages
    };
    const onResize = () => !isPhone() && resnap();
    // A scrollbar drag, Home/End or autoscroll can stop between screens; put the page back on one
    // (desktop only, like onResize). A paged scroll ends on an edge by itself.
    const onScrollEnd = () => !isPhone() && !isPaging() && resnap();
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

  // Next hand countdown: the server deals the next hand and tells us how long is left (nextHandInMs, from when it sent
  // it). Counted from the deal's time (dealAt: that message's arrival plus nextHandInMs), so a message that waited for
  // hydration never shows more seconds than the engine has left. This only says whether it shows (once, before paint,
  // and once at dealAt); TableFelt draws its seconds (useSecondsDraw), so no render of the page each second.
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

  // Calculate winners by player index for display on player cards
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
    // A Stats or About scroll still underway must not land the page back on its screen (its scrollend resnaps there).
    // A phone's tab bar jumps (as a native tab bar): a smooth scroll from the table to About flashed every window between.
    if (t === 'table') { stopPaging(); window.scrollTo(isPhone() ? { top: 0, behavior: 'instant' } : { top: 0 }); }
    else if (t === 'about') pageTo('about', isPhone());
    else if (!isPhone() && (screen === 'race' || screen === 'stats-table' || screen === 'pairwise')) backToOverview();
    // Phones: on a Stats window already (Profits & Losses, Trends, Profiles, Matchups) the Stats tab does nothing, so a
    // tap just above the bar that touch adjustment hands to it never throws the viewer back to Profits & Losses. Draft A's
    // goes back from a part to the overview, as a native tab bar's tab tapped again goes back to its first screen.
    else if (isPhone() && tab === 'stats') { if (draftA) backToOverview(); }
    else if (draftA) pageToStats(true); // draft A: the stats window as it was left (the overview, or the part open)
    else pageTo('phone-stats', true);
  };

  // The desktop's header: the title, Play (soon), the status row (live, hand, blinds, clock, units, sound) and the session's
  // progress; the desktop's over its stage, and phone draft A's (?fill=none) over its table (Fit).
  // Each part is the screen's own child (fitStage measures the screen from its first child's box; a display: contents
  // wrapper has none, and the desktop table shrank), `hide` its rule under md (the desktop's, for the prerender on a phone).
  const head = (hide: string, phone = false) => (
    <>
      <TitleBlock as={phone ? 'p' : 'h1'} className={`mb-1 text-center ${hide}`} about={phone} />

      {/* Action buttons row */}
      <div className={`mb-1.5 flex items-center justify-center gap-3 ${hide}`}>
        <PlaySoonButton />
      </div>

      {/* Status row - live indicator, hand counter, blinds, timer: its own component, so its remembered boxes mount with
          it when a window crosses into the desktop layout. */}
      <StatusRow className={hide} statusKnown={statusKnown} handKnown={handKnown} perTable={perTable} fold={overviewOn} outDelay={anim?.kind === 'out' ? 140 : 0} zooming={anim?.kind === 'in' || anim?.kind === 'out'} isLive={isLive} label={connection === 'down' ? 'Offline' : tableNotice ? (tableNotice.kind === 'closed' ? 'Closed' : 'Paused') : 'Live'}
        watching={watching} handNumber={handNumber} stakes={stakes} elapsedTime={elapsedTime} reserve={reserve} />

      <div className={hide}><SessionProgress table={usageError ? undefined : usage?.table} /></div>
    </>
  );
  return (
    <MotionConfig reducedMotion="user">
    {/* --bar-h: room the connection bar (and a phone's tab bar, --tab-h in globals.css) takes at the bottom, so it never
        covers a screen's edge. data-page: the page's one background (globals.css) behind every screen. */}
    <div data-page className="page-x" style={{ ['--bar-h' as string]: bar ? 'calc(40px + var(--tab-h))' : 'var(--tab-h)' }}>
      {/* The stream opens as this is parsed (lib/api's EARLY_STREAM), not once the page has hydrated. */}
      <script dangerouslySetInnerHTML={{ __html: EARLY_STREAM }} />
      <script dangerouslySetInnerHTML={{ __html: OVERVIEW_FIRST }} />
      <script dangerouslySetInnerHTML={{ __html: NAV_FIRST }} />
      <main className="flex flex-col items-center-safe">
      {/* Phones: the page's top heading (the desktop one sits in the header phones hide; the phone bar shows the name). */}
      <h1 className="sr-only md:hidden">No-LLMit</h1>
      {/* Screen 1: the live table and nothing else. Each screen is a scroll-snap point (globals.css). */}
      {/* Phones: under the slim bar (PhoneBar) only the table and its caption fill the first screen (the header's rows are
          the bar's), Profits & Losses under them starts the stats (the tab bar's Stats): their own snap point,
          which stops a swipe (the screen's own stop would hold a scroll at its end, short of them), so the screen is no
          scroll container there (clip, not auto: a snap point counts only in its nearest one). The desktop's clips too:
          it never scrolls (fitStage fits it to the window, as one picture where it must), and a table sliding or zooming
          past its edges would have given it a scrollbar for the length of the animation (owner, round 9: the page
          shook going up or down a table). suppressHydrationWarning: BEFORE_PAINT may zoom it before React hydrates. */}
      <section data-screen aria-label="Live table" suppressHydrationWarning className="relative w-full min-h-svh snap-start snap-always max-md:snap-normal md:overflow-clip max-md:overflow-x-clip flex flex-col items-center-safe justify-center-safe max-md:justify-start pt-3 max-md:pt-[calc(48px+env(safe-area-inset-top))] pb-[calc(1rem+var(--bar-h))] lg:pt-4">
      {/* Header - Title centered */}
        {desk && head('max-md:hidden')}

        {/* Phone draft A without a landing fill (?fill=none): the desktop's header over the table, as at 1440x790, at the
            desktop's distance from the table: laid out MAC_TABLE_W across, the table's width there, and drawn
            at the phone's width, so it keeps the Mac's size and distance beside the table (its pb-6, the main content's mt-6
            there). The screen is centred (globals.css, html[data-fill=none]). */}
        {phone && draftA && fill === 'none' && !tall && <Fit w={MAC_TABLE_W} data-a-head><div className={`flex flex-col items-center pb-6 ${PICTURED_TAP}`}>{head('', true)}</div></Fit>}

        {/* Main content: a fixed gap under the header, not pushed to the middle of the screen */}
        <div ref={mainRef} data-stage-main className="mt-6 max-md:mt-0 flex items-center-safe justify-center-safe w-full md:w-auto">
          {/* suppressHydrationWarning: BEFORE_PAINT fits it before React hydrates. */}
          <div ref={stageRef} data-stage-key={overviewOn ? stageKey ?? '' : undefined} className="stage-zoom flex flex-col w-full md:w-auto" style={hidden ? { visibility: 'hidden' } : undefined} suppressHydrationWarning>
            {/* Row 1: Table + Winnings. On phones the row dissolves (contents) so the reasoning bar comes right under the
                table and the sidebar after it (order). */}
            <div id="table" ref={tableRef} className="flex flex-col md:flex-row gap-4 md:gap-6 items-stretch relative max-md:contents">
              {/* Main game grid */}
              <CardLookContext.Provider value={cardLook}>
              <TableDepth.Provider value={stageDepth}>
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
              </TableDepth.Provider>
              </CardLookContext.Provider>

              {/* Right sidebar column - leaderboard, then API usage. Phones: the top of the stats (the tab bar's Stats lands
                  here, its top under the bar), Profits & Losses only (no API usage on a phone). */}
              <div id="phone-stats" className="flex flex-col w-full md:w-[240px] shrink-0 max-md:order-1 max-md:snap-start max-md:snap-always max-md:pt-[calc(var(--top-h)+12px)]">
                <div className="flex-1 flex flex-col min-h-0">
                  <WinningsPanel players={players} />
                </div>
                {desk && <div className="mt-4 max-md:hidden">
                  <UsageIndicator usage={usage} error={usageError} />
                </div>}
              </div>
            </div>

            {/* Reasoning Panel - LLM thinking + reasoning; phones: the caption under the table (its shot clock is the ring
                round the seat), the first screen's slack split above the table and under the caption. */}
            {/* suppressHydrationWarning: BEFORE_PAINT may set its margin (the band under the table for its down pill, fitStage). */}
            {desk && <div data-reasoning className="mt-4 w-full max-md:hidden" suppressHydrationWarning>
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

        {/* The tables overview over the stage (hidden under it), and in the focused view the way back and the neighbours.
            Between the stage and the Stats button: fitStage measures the screen from its first child to its last. */}
        {/* Mounted from the first time it is wanted (overviewEver) for as long as there are tables to show (hidden while a
            table is in focus), so zooming out draws no new tables. With the ways round the tables, in one wrapper with no
            box of its own (contents), there from the prerender on: the screen's children stay the same when they come. */}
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
            if (edges === 'buttons') return <NavPill key={d} dir={d} label={tableLabel(n)} stakes={stakesLabel(n)} form={d === 'left' || d === 'right' ? room.nav.form : 'full'} still={!atRest} onGo={() => goTo(d)} at={navAt(d, room.nav)} />;
            return r && <Edge key={d} t={n} dir={d} variant={edges} room={r} width={room.w * (d === 'left' || d === 'right' ? 0.8 : 0.6)} onGo={() => goTo(d)} />;
          })}
        </>}
        </div>
        {desk && <button ref={statsButton} onClick={() => pageBy(1)} className={`mt-6 max-md:hidden ${NEXT_BUTTON} ${PILL_MIN}`} data-pill data-stats-button style={NEXT_STYLE}>
          Stats <ArrowDown size={16} weight="bold" aria-hidden />
        </button>}

      </section>
      <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />

      {/* Screens 2-5: the overview, then race, stats and pairwise one at a time. */}
      <StatsSections stats={stats} error={statsError} />
      <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
      </main>

      {/* The status bars in a landmark of their own (their boxes are fixed: the header adds no box). */}
      <header aria-label="Table status">
        {desk && <StickyBar show={!tableInView} slide={scrolled} blank={players.length === 0} pot={pot} handNumber={handNumber} display={displayState} />}
        {phone && <PhoneBar show={!(draftA && fill === 'none' && !tall) || !tableInView} blank={players.length === 0} live={isLive} watching={watching} handNumber={handNumber} pot={pot} bigBlind={stakes.bigBlind} />}
      </header>
      {phone && <TabBar tab={tab} onTab={onTab} />}
      {/* No floating back-to-top button on phones: it covered text, logos and chart marks. The tab bar's Table tab is the way
          back to the table's top, as a native tab bar's. */}
      {drawerEver && ModelDrawer && <ModelDrawer models={stats?.models ?? []} error={statsError} slug={drawerSlug} onClose={closeModel} />}
      {drawerFailed && !drawerEver && (
        <p role="status" className="fixed left-1/2 -translate-x-1/2 z-50 rounded bg-white px-3 py-1.5 text-body leading-5 whitespace-nowrap" style={{ top: 'calc(var(--top-h, 0px) + 8px)', color: 'rgb(55, 53, 47)', boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' }}>
          Model page did not load. Reload the page.
        </p>
      )}

      {/* Fixed notification bar for connection status */}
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
// The desktop status row. Its hooks live here, not in Table, so they run when the row mounts: a window that loads in
// the phone layout and widens past the switch still remembers the label and hand number boxes.
function StatusRow({ className = '', statusKnown, handKnown, perTable = true, fold = false, outDelay = 0, zooming = false, isLive, label, watching, handNumber, stakes, elapsedTime, reserve }: {
  className?: string; statusKnown: boolean; handKnown: boolean; perTable?: boolean; fold?: boolean; outDelay?: number; zooming?: boolean; isLive: boolean; label: string; watching: number | undefined;
  handNumber: number; stakes: { smallBlind: number; bigBlind: number }; elapsedTime: string;
  reserve?: { hands: string[]; stakes: string[] }; // the overview's: every table's texts, whose widest each box keeps
}) {
  // On the overview a slide changes the table under the row: each per-table text holds the widest box of any table's
  // (the others drawn hidden in the same grid cell), so nothing in the row moves when the table changes.
  // (Without the overview the row's texts are as they always were: StatusRow's callers pass no `reserve`.)
  const held = (now: string, all: string[]) => (
    <span className="inline-grid justify-items-center">
      {[now, ...all.filter(l => l !== now)].map((l, i) => <span key={i} aria-hidden={i ? true : undefined} style={{ gridArea: '1 / 1', visibility: i ? 'hidden' : undefined }}>{l}</span>)}
    </span>
  );
  const labelRef = useRef<HTMLDivElement>(null), handRef = useRef<HTMLDivElement>(null);
  // The tables overview (`fold`): the per-table items fold to nothing between Live and the units, so Live, the units and
  // Sound stand together in the middle (their width measured to the fraction of a px, the header being unzoomed, so the
  // landing's row draws exactly as the single-table page's); they open (and fold) with the zoom's curve and time, the
  // row's groups gliding to their places. Their width is measured, so the glide ends on the row as it always is (and on a refresh html[data-overview]
  // holds them folded from the first paint, globals.css). Without the overview they are simply the row's items.
  const [midW, setMidW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = handRef.current;
    if (!fold || !el) return;
    // Its width in its own px (computed: fractional, and the screen's zoom where fitStage draws it as one picture does not
    // count, as a box's width as drawn would; the clock was cut at 1000x625).
    const ro = new ResizeObserver(() => setMidW(widthOf(el)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fold]);
  // And on every commit, before the paint: the observer reports a frame late, and the row drew one frame at the old
  // width (Live and Sound a few px off) when its texts changed.
  useLayoutEffect(() => {
    const el = handRef.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- measured before the paint, so no frame has the old width
    if (fold && el && Math.abs(widthOf(el) - (midW ?? -1)) > 0.01) setMidW(widthOf(el));
  });
  const glide = (p: string) => `${p} ${ZOOM_MS}ms ${EASE} ${perTable ? 0 : outDelay}ms`;
  const midStyle: CSSProperties | undefined = fold ? {
    width: perTable ? midW ?? undefined : 0, marginLeft: perTable ? 0 : -16, opacity: perTable ? 1 : 0,
    // Glides only with a zoom in or out: a width that settles otherwise (the held texts once the tables arrive) is drawn
    // at once, not glided across the row.
    transition: reduced() || !zooming ? 'none' : ['width', 'margin-left', 'opacity'].map(glide).join(', '),
  } : undefined;
  useFillIn(labelRef, statusKnown);
  useFillIn(handRef, handKnown);
  const [labelBox, labelSize, labelAttrs] = useRememberedBox<HTMLSpanElement>('status-label', statusKnown, 'wh');
  // The overview's held box (the widest table's, `reserve`) is its own; the landing's row holds none: the page's box.
  const [handBox, handSize, handAttrs] = useRememberedBox<HTMLSpanElement>(fold && reserve ? 'hand-no-tables' : 'hand-no', handKnown, 'wh');
  // Without the overview exactly the row as it always was (the items in the row itself, display: contents); on the
  // overview's first paint html[data-overview] hides them (globals.css), as the folded box will.
  const handItems = (
    <div ref={handRef} data-status-hand className={`${fold ? 'flex items-center gap-x-4 shrink-0' : 'contents'} ${handKnown ? '' : '[&>*]:invisible'}`}>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <span ref={handBox} {...handAttrs} className="text-body tabular-nums" style={{ color: MUTED, ...handSize }}>{reserve ? held(`Hand #${handNumber || '0'}`, reserve.hands) : <>Hand #{handNumber || '0'}</>}</span>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <span className="text-body" style={{ color: MUTED }}>{reserve ? held(`${stakes.smallBlind}/${stakes.bigBlind}`, reserve.stakes) : <>{stakes.smallBlind}/{stakes.bigBlind}</>}</span>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <span className="text-body tabular-nums" style={{ color: MUTED }}>{elapsedTime}</span>
    </div>
  );
  return (
    // The switches' hit areas reach 6px over and under them (into the row's gaps), so they stay 24px or more where the
    // screen is drawn as one picture (fitStage's k: a table shown from the overview at 1280x720).
    <div className={`mb-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 [&_button]:relative [&_button]:after:absolute [&_button]:after:inset-x-0 [&_button]:after:-inset-y-1.5 [&_button]:after:content-[''] ${className}`}>
      {/* Live indicator */}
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

      {/* Hand counter, blinds, timer. Held blank until the first state, so the row keeps its width (a phone wraps it
          to the same lines) and nothing under it moves when they fill in. The blank hand number is one digit (tabular
          figures), never wider than the one remembered from the last visit, so on a refresh the remembered width holds
          it exactly (a "#00" blank was wider than "#2" and the row shifted 4px when a session's first hands arrived). */}
      {fold ? <div data-status-table aria-hidden={!perTable || undefined} className="flex items-center overflow-hidden shrink-0" style={midStyle}>{handItems}</div> : handItems}
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <UnitToggle bigBlind={stakes.bigBlind} />
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <SoundToggle />
    </div>
  );
}
