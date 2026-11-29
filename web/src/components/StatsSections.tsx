'use client';

import { memo, startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import LLMLogo from '@/components/LLMLogo';
import About, { useAboutLayout } from '@/components/About';
import { PageStats } from '@/components/about/content';
import { ArrowDown, CaretLeft, Warning } from '@phosphor-icons/react';
import Panel, { Added, CARD, CARD_SHADOW, GLIDE, GLIDE_MS, HEADER, HUG, NEXT_BUTTON, NEXT_STYLE, PILL_MIN, OPEN, OUT, Segmented, StatsZoom, TITLE, backToOverview, currentScreen, hold, openPart, pageBy, setScreen, stopPaging, takePart } from '@/components/Section';
import Fit from '@/components/Fit';
import CumulativeChart, { H, LEGEND_H, W, sampleAt } from '@/components/CumulativeChart';
import StatsTable, { MINI_CHROME, SLIDE, TABLE_VIEW, type TableView } from '@/components/StatsTable';
import HeadToHead, { NAMES, STRIP, TOTALS } from '@/components/HeadToHead';
import { StatsMessage } from '@/components/StatsPanel';
import { MIN_HANDS, MUTED, ModelStats, TEXT, leaderBy, netColor, seatedModels, signedBrief, StatsResponse } from '@/lib/stats';
import { remember, remembered, useRememberedBox } from '@/lib/boxes';
import { ABOUT_PART, ABOUT_WINDOW, SCREENS, WINDOW } from '@/lib/statsScreens';
import { Timeline, matchupsAt, playedAt, profilesAt, syncAttrs, useReplayHand, useReplaySnap, useTimeline } from '@/lib/timeline';
import { useReplayDraft } from '@/lib/replayDraft';
import { StatsReplayBar } from '@/components/ReplayBar';

// Screens 2-6, each an empty full-height snap point in the page flow. Over them sits one layer:
// the overview stage, About (the main scroll's last screen, under the overview in the flow: the two move
// like pages), the History screen, where the History tile fills the stage, then the Profiles and
// Matchups cards, which slide up over it as stacked cards while the card under them recedes. The stage
// scrolls with the page on the main scroll and is pinned for the cards' loop (data-pin).
// Main scroll: table, overview, About. The cards are a loop entered from the overview's tiles: paging
// moves History, Profiles, Matchups, and up on History or down on Matchups goes back to the overview
// (data-back, read by pageBy). The URL never names a screen (only the model drawer's #model=).
type Screen = (typeof SCREENS)[number];
type Tile = Exclude<Screen, 'stats' | 'about'>;
// Each detail screen's overview tile, and the element that takes focus on landing there.
const TILES: Record<Tile, { panel: string; land: string }> = {
  race: { panel: 'race-panel', land: 'race-panel' },
  'stats-table': { panel: 'stats-panel', land: 'stats-card' },
  pairwise: { panel: 'pairwise-panel', land: 'pairwise-card' },
};
const isTile = (id: string): id is Tile => id in TILES;
const jump = (id: string) => {
  const el = document.getElementById(id);
  stopPaging();
  if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY, behavior: 'instant' });
};

// Scroll-driven animations (CSS) where the browser has them; motion's useScroll otherwise.
const noop = () => () => {};
const useNativeTimeline = () =>
  useSyncExternalStore(noop, () => CSS.supports('animation-timeline: view()') && CSS.supports('timeline-scope: --a'), () => true);

// Phones (lib/layout's PHONE) get their own stats: one full-screen window per part (PhoneStats); wider windows the overview and
// its cards' loop. The prerender is the wide one (stats sit below the table screen, out of sight when a phone swaps them).
import { PHONE, isDraftA } from '@/lib/layout';
import { loadDrawer } from '@/lib/drawer';
const onPhoneChange = (cb: () => void) => { const m = matchMedia(PHONE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
const usePhone = () => useSyncExternalStore(onPhoneChange, () => matchMedia(PHONE).matches, () => false);

// The three panels under the live table, all time. Memoized: the page re-renders every
// second for its clock, and these only change when stats do.
// The model drawer's code loads with the stats (page.tsx): their rows and seats open it.
if (typeof window !== 'undefined') loadDrawer().catch(() => {});

// The stats in the layout shown: loaded and mounted only once the page needs them (StatsScreens).
export default memo(function StatsSections(props: { stats: StatsResponse | null; error: string | null }) {
  return usePhone() ? <PhoneStats {...props} /> : <WideStats {...props} />;
});

function WideStats({ stats: data, error }: { stats: StatsResponse | null; error: string | null }) {
  // The tile filling the stage (null: the overview grid); `lift`, the one focused last, stays on top
  // while it glides back. Race fills it on every screen after the overview: the cards slide over it.
  const [tiles, setTiles] = useState<{ on: Tile | null; snap: boolean; lift: Tile | null }>({ on: null, snap: false, lift: null });
  // The Matchups card shows the seated lineup while it hands over to its tile (which glides with that lineup): with
  // "All models", the other models' rows and columns fade in once it has landed and out before it glides back.
  const [muFold, setMuFold] = useState(false);
  // The stats mount in parts, each its own task (clock-after-load): the overview's tiles, then the Trends chart in its tile,
  // then About, then the Profiles card's body, then the Matchups card's. All in one commit is a task of about a second on
  // a 4x-throttled CPU, which holds every timer back. (The Matchups tile's body stays with the overview: mounted on its
  // own, its hugging tile is measured blank and draws the matrix too wide.) Until its part is in, a card stands in blank at
  // the size it last had (as while the stats load) and About's screen is empty; neither is on screen at the overview.
  const [part, setPart] = useState(0);
  useEffect(() => {
    if (part >= 4) return;
    const t = setTimeout(() => startTransition(() => setPart(n => n + 1)), 0);
    return () => clearTimeout(t);
  }, [part]);
  const stage = useRef<HTMLDivElement>(null);
  const statsCard = useRef<HTMLElement>(null);
  const statsScreen = useRef<HTMLDivElement>(null);
  const pairwiseScreen = useRef<HTMLDivElement>(null);
  const ready = !!data;
  // Still loading (not failed): every tile and card stands in blank at its place and size.
  const blank = !ready && !error;
  // The Trends card's height: its tile's, plus the filter bar and the legend the card adds, so the
  // chart keeps its size (the stage's height at most: past that the chart shrinks a little, evenly).
  // Phones (PHONE): the tile and the card are what is around the chart plus the chart at their full width,
  // in its shape (raceTile, raceFit); the chart sizes to its box, so the box must be given that height.
  const [raceFit, setRaceFit] = useState<number>();
  const [raceTile, setRaceTile] = useState<number>();
  const zoomedNow = tiles.on === 'race';
  useLayoutEffect(() => {
    const sec = document.getElementById('race-panel');
    const tile = sec?.parentElement; // the grid cell keeps the tile's size while the card is out
    if (!sec || !tile) return;
    const fit = () => {
      // The chart's root: its filter bar, then its box (the tallest child), whose own legend reserve is LEGEND_H.
      const root = sec.querySelector('.panel-scroll')?.lastElementChild;
      const kids = root ? [...root.children] as HTMLElement[] : [];
      const box = kids.reduce<HTMLElement | null>((a, c) => (!a || c.offsetHeight > a.offsetHeight ? c : a), null);
      const keep = (h: number) => (f: number | undefined) => (f !== undefined && Math.abs(f - h) < 1 ? f : h);
      if (matchMedia(PHONE).matches) {
        const name = zoomedNow ? 'race-fit' : 'race-tile';
        // No chart yet (a blank tile or card): the height it last had with its chart (lib/boxes).
        if (!root?.lastElementChild) {
          const h = remembered(name)?.[1];
          if (h) (zoomedNow ? setRaceFit : setRaceTile)(keep(h));
          return;
        }
        // Everything above the chart's box (padding, header, the card's filter bar), whatever the section's height now.
        // The box is the chart's last child (a phone's filter bar can be taller).
        let above = 0;
        for (let e = root?.lastElementChild as HTMLElement | null; e && e !== sec; e = e.offsetParent as HTMLElement | null) above += e.offsetTop;
        // Under the plot, the card's legend: LEGEND_H reserved, more where a phone wraps it to more rows.
        const area = root?.lastElementChild as HTMLElement | null;
        // Its content's extent, not the box's height (which follows the card's: that would feed back).
        const parts = area ? ([...area.children] as HTMLElement[]) : [];
        const under = Math.max(0, ...parts.map(k => k.offsetTop + k.offsetHeight)) - (parts[0]?.offsetHeight ?? 0);
        const legend = zoomedNow ? Math.max(LEGEND_H, under) : 0;
        const h = Math.ceil(above + ((sec.clientWidth - 32) * H) / W + legend + 16);
        remember(name, 0, h);
        (zoomedNow ? setRaceFit : setRaceTile)(keep(h));
        return;
      }
      // The card's filter bar, measured over the chart; before the chart is in (a blank card), the height it last had.
      const bar = zoomedNow && root && box ? root.clientHeight - box.offsetHeight : (remembered('race-bar')?.[1] ?? 64 + 8);
      if (zoomedNow && root && box) remember('race-bar', 0, bar);
      setRaceFit(keep(Math.ceil(tile.offsetHeight + bar + LEGEND_H)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(tile);
    ro.observe(sec);
    if (sec.firstElementChild) ro.observe(sec.firstElementChild); // the header, which wraps on a phone
    // The chart's box, which gives way when the card's filter bar appears above it.
    [...(sec.querySelector('.panel-scroll')?.lastElementChild?.children ?? [])].forEach(k => ro.observe(k));
    return () => ro.disconnect();
  }, [zoomedNow, ready]);

  // Profiles' tile at its content's width (BLOCK_VARS): its longest name (full, even when truncated) plus the
  // rest of its row (MINI_CHROME). Matchups' names column: its longest name, whole, the 4px after it (the link's
  // pr-1) and 1px for scrollWidth's rounding. Names change with the roster only, so the overview never shifts mid-replay.
  const room = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const measure = () => {
      // Before the names are in, the widths they last had (lib/boxes), so the blank tiles take their places.
      const widest = (sel: string, plus: number, v: string) => {
        const names = [...document.querySelectorAll<HTMLElement>(sel)];
        const w = names.length ? Math.max(...names.map(e => e.scrollWidth)) + plus : remembered(v)?.[0];
        if (names.length) remember(v, w!, 0);
        if (w) room.current?.style.setProperty(v, `${w}px`);
      };
      widest('#stats-panel tbody th [translate=no]', MINI_CHROME, '--prof-w');
      widest('#pairwise-panel [data-row-name] [translate=no]', 5, '--mu-names');
    };
    measure();
    document.fonts?.ready.then(measure);
  }, [ready, data]);
  // A phone's overview scrolls inside its stage: a tile opening starts from the stage's top, where its card sits.
  useLayoutEffect(() => {
    if (tiles.on && matchMedia(PHONE).matches) stage.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [tiles.on]);

  // The screen crossing the middle of the window sets the stage; the table screen counts as the
  // overview. pageBy announces its target first so the Race tile starts gliding with the key press.
  // While a scroll to an announced screen runs, the screens it passes on the way are ignored.
  // Cards under another card leave the tab order (set directly: no re-render mid-scroll).
  // A click on a tile glides it to its card's place while the others slide off the screen (the page stays on the
  // overview), then the page jumps to that tile's screen, whose card sits exactly there. Back to
  // overview does the reverse: under the card, the stage snaps to that tile filling it, the page
  // jumps to the overview, and the tile glides back while the others slide back in.
  useEffect(() => {
    let target: string | null = null;
    let busy = false; // a glide from a click or Back is running: arrivals leave the stage alone
    let handing = false; // the page has just jumped to an opened card: the stage stays shown under it
    // The stage moves with the page on the main scroll (table, overview, About) and is pinned from half-way between
    // About and Trends on (the cards' loop, whose cards slide over it). Only a scrollbar drag stops in between.
    const pin = (on = (document.getElementById('race')?.getBoundingClientRect().top ?? innerHeight) < innerHeight / 2) =>
      stage.current?.toggleAttribute('data-pin', on);
    const put = (on: Tile | null, snap = false) => {
      // A tile about to slide off goes inert, and inert taking focus away cancels a running page
      // scroll: hand focus to the tile that stays first.
      const held = document.activeElement?.closest('[data-stage] section');
      if (on && held && held.id !== TILES[on].panel) document.getElementById(TILES[on].panel)?.focus({ preventScroll: true });
      setTiles(s => (s.on === on ? s : { on, snap, lift: on ?? s.lift }));
    };
    // `arrived`: the page is on that screen now. Inert waits for it: making the focused panel
    // inert as a click on it starts the scroll would cancel that scroll. Arriving under a card
    // puts Race back in the stage at once, so scrolling back up finds the History screen.
    const show = (id: string, arrived = true) => {
      const card = id === 'stats-table' || id === 'pairwise';
      if (!busy) put(isTile(id) ? 'race' : null, arrived && card);
      if (!arrived) return;
      setScreen(id);
      stage.current?.toggleAttribute('inert', card || id === 'about');
      statsCard.current?.toggleAttribute('inert', id === 'pairwise');
    };
    const io = new IntersectionObserver(
      entries => entries.forEach(e => {
        if (!e.isIntersecting || (target !== null && e.target.id !== target)) return;
        target = null;
        show(e.target.id);
      }),
      { rootMargin: '-50% 0px -50% 0px' },
    );
    const screens = document.querySelectorAll('[data-screen]');
    screens.forEach(el => io.observe(el));
    const onScreen = (e: Event) => {
      target = (e as CustomEvent<string>).detail;
      show(target, false);
    };
    const middle = () => [...screens].find(s => { const r = s.getBoundingClientRect(); return r.top <= innerHeight / 2 && r.bottom > innerHeight / 2; });
    // An interrupted scroll never reaches its target: settle on the screen in the middle.
    const onEnd = () => {
      if (target === null) return;
      target = null;
      const el = middle();
      if (el) show(el.id);
    };
    const glide = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : GLIDE_MS);
    const open = (tile: Tile) => {
      if (busy) return;
      busy = true;
      room.current?.removeAttribute('data-leaving');
      if (tile !== 'race') still();
      if (tile === 'pairwise') setMuFold(true);
      // The card takes over once the tile has landed (Panel's glideend). A timer fired before a busy machine's glide had
      // ended (it starts when React commits), and the card took over off the tile; a late one stays as the fallback.
      const late = glide() && glide() + 1500;
      hold(late);
      pin(true); // before the jump into the loop (on the overview pinned or not looks the same)
      put(tile);
      let landed = false;
      const land = () => {
        if (!busy || landed) return;
        landed = true;
        clearTimeout(timer);
        window.removeEventListener('glideend', ended);
        hold(0);
        // The card shows what the tile showed: its top (the tile never scrolls on its way).
        const card = document.querySelector(`#${TILES[tile].land} .panel-scroll`);
        if (card) card.scrollTop = 0;
        // For two frames the landed tile stays shown under the card, unreceded: a card not yet fully painted in its
        // first frame after the jump would show the page through, or a frame of its chrome without its rows.
        const el = stage.current;
        // ...and the card is drawn all but transparent meanwhile, so its layers are painted before it shows.
        const chrome = tile === 'race' ? null : document.querySelector<HTMLElement>(`#${TILES[tile].land} .card-chrome`);
        handing = true;
        el?.style.setProperty('animation', 'none');
        chrome?.style.setProperty('opacity', '0.001');
        jump(tile);
        document.getElementById(TILES[tile].land)?.focus({ preventScroll: true });
        requestAnimationFrame(() => requestAnimationFrame(() => {
          handing = false;
          busy = false;
          el?.style.removeProperty('animation');
          chrome?.style.removeProperty('opacity');
          hideUnder();
          if (currentScreen() === tile) put('race', true); // as arriving under a card does (show)
          setMuFold(false);
        }));
      };
      // glideend comes in the frame that draws the glide's last step (under a pixel, its scale not yet 1): handed over in
      // that frame, the card's first frame replaced a tile never drawn at rest. The tile is drawn landed first, for a frame.
      // The card shows its header extras (the Leader, the Lineup control) whole: the tile's, fading in as it glides
      // (Section's Swap), must be whole too before the swap, or the hand-over changes the picture there (a busy machine
      // started their fade late). Waited for a frame at a time; the late timer still lands it.
      const whole = () => [...document.querySelectorAll<HTMLElement>(`#${TILES[tile].panel} .added`)].every(e => parseFloat(getComputedStyle(e.parentElement ?? e).opacity) >= 0.999);
      const settle = () => { if (!busy || landed) return; if (whole()) land(); else requestAnimationFrame(settle); };
      const ended = (e: Event) => { if ((e as CustomEvent<string>).detail === TILES[tile].panel) requestAnimationFrame(settle); };
      window.addEventListener('glideend', ended);
      const timer = setTimeout(land, late);
    };
    const back = () => {
      const at = currentScreen();
      if (busy || !isTile(at)) return;
      busy = true;
      // Closing mirrors opening: what the card adds to its tile fades out (data-leaving, globals.css), in the card and
      // in the tile snapped under it, before the tile glides back with what it shows on the overview.
      const fade = at !== 'race' && glide() ? FADE_MS : 0;
      hold(glide() + fade);
      if (at !== 'race') still();
      // The fade starts once the stand-in has been painted, two frames on: started in the task that mounted it, a frame
      // the stand-in held past 120 ms (a busy machine) used up the whole fade, and the parts went in one frame.
      flushSync(() => put(at, true));
      const begun = new Promise<void>(r => {
        const leave = () => { room.current?.toggleAttribute('data-leaving', fade > 0); r(); };
        if (fade) requestAnimationFrame(() => requestAnimationFrame(leave)); else leave();
      });
      // A scrolled card goes back to its top as it fades (the tile shows its top on the overview), never in one jump. It
      // eases there a step per drawn frame, not over a time: the browser's smooth scroll takes ~100 ms, and a frame that a
      // busy machine stretched past that drew most of it at once (60px -> 15px in one frame).
      const from = document.querySelector(`#${TILES[at].land} .panel-scroll`);
      const top = new Promise<void>(r => {
        if (!fade || !from || (!from.scrollTop && !from.scrollLeft)) return r();
        const y0 = from.scrollTop, x0 = from.scrollLeft;
        // Sine in-out over n frames: its largest step is pi/2n of the way, at most ~20px (8 to 20 frames).
        const n = Math.min(20, Math.max(8, Math.ceil((Math.max(y0, x0) * Math.PI) / 40)));
        let k = 0;
        const step = () => {
          const left = 1 - (1 - Math.cos((Math.PI * ++k) / n)) / 2;
          from.scrollTo({ top: Math.round(y0 * left), left: Math.round(x0 * left), behavior: 'instant' });
          if (k < n) requestAnimationFrame(step); else r();
        };
        requestAnimationFrame(step);
      });
      // The fade, then two frames: the snapped stage is painted under the card before the card leaves. The fade is
      // waited for (its animations), not timed: mounting the stand-in can hold the main thread past FADE_MS.
      const faded = () => Promise.race([
        Promise.all([top, ...(document.getElementById(TILES[at].land)?.getAnimations({ subtree: true }) ?? [])
          .filter(a => (a as CSSAnimation).animationName === 'add-out').map(a => a.finished.catch(() => {}))]),
        new Promise(r => setTimeout(r, 800)),
      ]);
      // Matchups then shows the seated lineup, as its tile under it does (flushed: painted in the two frames).
      begun.then(() => setTimeout(() => faded().then(() => at === 'pairwise' && flushSync(() => setMuFold(true))).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        busy = false;
        // The tile standing in is scrolled as the card was.
        const to = document.querySelector(`#${TILES[at].panel} .panel-scroll`);
        if (from && to && from !== to) to.scrollTop = from.scrollTop;
        const el = stage.current;
        el?.removeAttribute('inert');
        // A view timeline can lag the jump by a frame, showing the stage still receded: no recede
        // until the overview is painted (under the card, a stage at full size looks the same).
        el?.style.setProperty('animation', 'none');
        requestAnimationFrame(() => requestAnimationFrame(() => el?.style.removeProperty('animation')));
        jump('stats');
        hideUnder(); // now, not at the next frame's scroll event: that frame would paint the stage still hidden (blank)
        put(null);
        setMuFold(false);
        // A close is over once the tile has glided back (the header extra it leaves is unseen until then): a card reached
        // afterwards by scrolling shows all of itself again.
        // Not before the tile's own header extras (the Lineup control, the Leader: Section's Swap, leaving as the tile
        // glides back) are gone: on a busy machine their exit outlasted a fixed timer, and they showed again whole for a
        // frame, then faded (glide-clean). Polled a frame at a time, at most 2 s.
        const until = performance.now() + 2000;
        const clear = () => {
          if (busy) return;
          if (room.current?.querySelector(':is(#stats-panel, #pairwise-panel) .added') && performance.now() < until) { requestAnimationFrame(clear); return; }
          room.current?.removeAttribute('data-leaving');
        };
        setTimeout(clear, glide());
        document.getElementById(TILES[at].panel)?.focus({ preventScroll: true });
      }))), fade));
    };
    // Hover waits for the pointer to move: content gliding (or a card landing) under a still pointer shows no readout.
    let rest: number[] | null = null, last = [NaN, NaN];
    const still = () => { rest = last; room.current?.setAttribute('data-still', ''); };
    const moved = (e: PointerEvent) => {
      last = [e.clientX, e.clientY];
      if (rest && (e.clientX !== rest[0] || e.clientY !== rest[1])) { rest = null; room.current?.removeAttribute('data-still'); }
    };
    // Once the page sits on a card's screen, every card under it is hidden outright, from the scroll
    // position alone (the scroll-driven recede only fades it, and can miss a jump): the opened card
    // is the only one on screen after any jump, wheel, key or click. Scrolling back up shows it again.
    const hideUnder = () => {
      const y = window.scrollY + 1;
      const reached = (el: HTMLElement | null) => !!el && y >= el.getBoundingClientRect().top + window.scrollY;
      const hide = (el: HTMLElement | null, on: boolean) => (on ? el?.style.setProperty('opacity', '0', 'important') : el?.style.removeProperty('opacity'));
      hide(stage.current, !handing && reached(statsScreen.current));
      hide(statsCard.current, reached(pairwiseScreen.current));
      pin();
    };
    hideUnder();
    const onOpen = (e: Event) => open((e as CustomEvent<Tile>).detail);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]') && back();
    window.addEventListener('screenchange', onScreen);
    window.addEventListener('scrollend', onEnd);
    window.addEventListener('overview', back);
    window.addEventListener('tileopen', onOpen);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointermove', moved, { passive: true });
    window.addEventListener('scroll', hideUnder, { passive: true });
    window.addEventListener('resize', hideUnder);
    return () => {
      io.disconnect();
      window.removeEventListener('screenchange', onScreen);
      window.removeEventListener('scrollend', onEnd);
      window.removeEventListener('overview', back);
      window.removeEventListener('tileopen', onOpen);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointermove', moved);
      window.removeEventListener('scroll', hideUnder);
      window.removeEventListener('resize', hideUnder);
    };
  }, []);

  const message = <StatsMessage error={error} />;
  const models = ready ? data.models : [];
  // History, the overview and Matchups show the models at the table now. The Profiles screen has its own "All models" toggle.
  const seated = data?.seated;
  const field = useMemo(() => seatedModels(data?.models ?? [], seated), [data, seated]);
  const bigBlind = data?.scope.big_blind ?? 10;
  // One scope for History, Profiles and Matchups (all time) and one clock: History's replay,
  // which the other two follow through the timeline. It is fetched again every 25 hands (the engine's smallest
  // profile_step: a new Profiles snapshot at most that often), not after every hand; its end is stretched to the
  // stream's hand count, so every line's tip stays at now.
  const pageStats = useMemo(() => ({ data, error }), [data, error]); // About's Race, from the stream: no fetch of its own
  const hands = data?.scope.hands;
  const fetched = useTimeline(hands === undefined ? undefined : Math.floor(hands / 25));
  const tl = useMemo(() => (fetched && hands !== undefined && hands > fetched.hands ? { ...fetched, hands } : fetched), [fetched, hands]);
  // Replay (?replay=a, lib/replayDraft): the Stats screen's one replay bar (StatsReplayBar), above the tiles, its row
  // reserved in the block (--rb), so no tile moves when it turns into the transport. It is
  // in the stage and on each card at the same place, so it stays put through the glide and the cards.
  const draft = useReplayDraft();
  const replayBar = draft && <StatsReplayBar tl={tl} />;
  // The leader, in one unit and one scope on every screen: bb/100 over the range shown, among the models shown.
  const lead = ready && <Leader tl={tl} models={field} />;
  // The Matchups card's lineup: the models seated now (the tile's, and Trends' default) or everyone with hands.
  const [muLineup, setMuLineup] = useState<'seated' | 'all'>('seated');
  const muModels = muLineup === 'all' ? models : field;
  const muAside = ready && (
    <>
      <div className="flex min-w-0 items-center gap-2 text-body" style={{ color: MUTED }}>
        <span className="shrink-0">Lineup</span>
        <Segmented label="Lineup" options={[{ label: 'Seated now', value: 'seated' as const }, { label: 'All models', value: 'all' as const, disabled: models.length <= field.length }]} value={muLineup} onChange={setMuLineup} />
      </div>
      <Leader tl={tl} models={muModels} />
    </>
  );

  // Profiles' sort, "All models" and picked rows: one view for the tile and the card, so neither shows the other's.
  const profView = useState<TableView>(TABLE_VIEW);
  // Each card's body, in its tile (`card` false: the tile's content alone) and in the card. The tile's
  // table or matrix stays the same element when it opens and grows into the card's; what the card adds
  // around it fades in (`fade`), never the content itself.
  const statsBody = (card: boolean, fade = false, snap = false) => !ready ? message : (
    <>
      {card && (
        <Added still={!fade}>
          <Definition>
            Click rows to compare them.
            {models.some(m => m.hands < MIN_HANDS) && <> <Warning size={14} weight="bold" className="inline -mt-0.5" style={{ color: 'rgb(140, 95, 20)' }} aria-hidden /> Under {MIN_HANDS} hands: mostly luck so far.</>}
            {data.partial && ' All-in EV still computing…'}
          </Definition>
        </Added>
      )}
      <SyncedProfiles tl={tl} models={models} seated={seated} mini={!card} snap={snap} view={profView} />
    </>
  );
  // The tile always shows the seated lineup (`lineup`); the card the Lineup chosen, except while it hands over (muFold).
  const seatedNames = useMemo(() => field.map(m => m.name), [field]);
  const pairwiseBody = (card: boolean, lineup: ModelStats[], snap = false) => !ready ? message : (
    <AtHand tl={tl} models={lineup}>
      {(ms, hand) => (
        <div {...syncAttrs(tl, hand)} className="contents">
          <HeadToHead models={ms} hand={hand} bigBlind={bigBlind} mini={!card} snap={snap} fitTo={seatedNames} leader={leaderAt(tl, ms, hand)?.m.name} />
        </div>
      )}
    </AtHand>
  );
  const { on, snap, lift } = tiles;
  const zoomed = on === 'race';
  const tile = (t: Tile) => ({
    focused: on === t,
    covered: on !== null && on !== t,
    lifted: lift === t,
    snap,
    onOpen: () => window.dispatchEvent(new CustomEvent('tileopen', { detail: t })),
  });

  return (
    <div
      ref={room}
      className="stats-room relative isolate w-full"
      style={{ timelineScope: '--card-stats, --card-pairwise', '--rb': draft ? '40px' : undefined } as React.CSSProperties}
      // A click on the page around a detail screen's card (not on the card, nor the replay bar) goes back to the overview.
      onClick={e => !(e.target as Element).closest('.card-chrome, [data-stats-replay-bar]') && backToOverview()}
    >
      {SCREENS.map(id => (
        <div
          key={id}
          id={id}
          ref={id === 'stats-table' ? statsScreen : id === 'pairwise' ? pairwiseScreen : undefined}
          data-screen
          data-end={id === 'about' || undefined}
          data-back={id === 'race' ? 'up' : id === 'pairwise' ? 'down' : undefined}
          aria-hidden
          className="h-svh snap-start snap-always"
          style={{ viewTimelineName: id === 'stats-table' ? '--card-stats' : id === 'pairwise' ? '--card-pairwise' : undefined }}
        />
      ))}
      <div data-stage className="absolute inset-0">
        {/* The overview stage: in the page's flow on the main scroll, pinned for the cards' loop (data-pin). The top
            padding clears the sticky bar (44px) plus the table screen's own outer padding; the clip, at the window's
            edges (the page pads its sides), keeps tiles sliding off from adding a page scrollbar.
            Phones (PHONE) scroll it instead: the tiles stack at their content's size. */}
        <Recede by={statsScreen} timeline="--card-stats" ref={stage} scrolls className="sticky data-pin:top-0 z-0 h-svh overflow-clip [overflow-clip-margin:calc(12px*var(--k,1))] lg:[overflow-clip-margin:calc(16px*var(--k,1))] max-md:overflow-x-hidden max-md:overflow-y-auto">
          {/* A phone's opened Profiles or Matchups tile takes its card's box: the block no taller than its content (with the
              About band under it, exactly the window), so it is neither centred lower nor narrowed by a scrollbar. */}
          <div className={`@container ${BLOCK} ${WIDE} max-md:h-auto ${on && on !== 'race' ? '' : 'max-md:min-h-full'} max-md:pb-[var(--bar-h,0px)]`} style={WIDE_VARS}>
            <StatsZoom>
            {replayBar}
            {/* Overview: three tiles, each a miniature of its screen, Trends on top (stacked on phones). Profiles
                at its content's width, Matchups across the rest; the rows share the height (BLOCK_VARS). On a phone, a
                focused tile's card takes the window's box (Trends: its own height), as the cards do. */}
            <div
              className={`relative grid gap-3 grid-cols-1 md:h-(--block-h) md:grid-cols-[var(--p)_minmax(0,1fr)] md:grid-rows-[var(--row1)_var(--row2)] ${on ? 'max-md:h-(--focus-h) max-md:overflow-hidden' : ''}`}
              style={{
                '--race-tile': raceTile && `${raceTile}px`,
                '--focus-h': on === 'race' && raceFit ? `${raceFit}px` : PHONE_BOX,
                // Matchups' tile on a phone: its matrix as wide as leaves its names 140px, cells 26px at least.
                '--mu-h': `calc(max(${27 * field.length + 2}px, 100cqw - ${32 + NAMES}px) + ${MU_V}px)`,
              } as React.CSSProperties}
            >
              <Panel id="race-panel" title="Trends" away={{ y: -1 }} className="row-start-1 md:col-span-2 max-md:h-(--race-tile)" aside={lead} fit={raceFit} blank={blank} {...tile('race')}>
                {/* One chart in both states, so the lines never redraw on the glide. */}
                {ready ? (
                  part >= 1 && <CumulativeChart race mini={!zoomed} bigBlind={bigBlind} models={field} everyone={models} timeline={tl} />
                ) : message}
              </Panel>

              <Panel
                id="stats-panel"
                title="Profiles"
                away={{ x: -1 }}
                className="row-start-2 md:col-start-1"
                extra={on === 'stats-table' && <div className={`${ASIDE} added`}>{lead}</div>}
                fit="content"
                blank={blank}
                {...tile('stats-table')}
              >
                {statsBody(on === 'stats-table', !snap, snap)}
              </Panel>

              <Panel
                id="pairwise-panel"
                title="Matchups"
                away={{ x: 1 }}
                className="row-start-3 md:row-start-2 md:col-start-2 max-md:h-(--mu-h)"
                extra={on === 'pairwise' && <div className={`${ASIDE} added`}>{muAside}</div>}
                fit="hug"
                blank={blank}
                {...tile('pairwise')}
              >
                {pairwiseBody(on === 'pairwise', field, snap)}
              </Panel>
            </div>
            </StatsZoom>
          </div>
          {/* "About ↓", centred in the band under the block, on the overview only (it pages like a gesture). */}
          <motion.div
            inert={on !== null}
            initial={false}
            animate={{ opacity: on === null ? 1 : 0 }}
            transition={GLIDE}
            className="absolute bottom-[var(--bar-h,0px)] inset-x-0 flex items-center justify-center max-md:relative max-md:bottom-auto"
            style={{ height: BELOW }}
          >
            {/* The first screen's pill (owner round 11: About and Stats one size), in the band under the block (--below,
                42px at least: globals.css). */}
            <button onClick={() => pageBy(1)} className={`${NEXT_BUTTON} ${PILL_MIN} md:[zoom:var(--k,1)]`} style={NEXT_STYLE}>
              About <ArrowDown size={16} weight="bold" aria-hidden />
            </button>
          </motion.div>
        </Recede>

        {/* About: the screen under the overview, its cards in the overview's block (width, centre, margins), centred in the
            window; taller than the window (a phone), it scrolls inside itself. Opaque in the page's colour, so a scrollbar
            dragged on towards Trends never shows the stage pinning under it. */}
        <section aria-label="About" className="relative z-10 h-svh page-x-out bg-(--page)">
          {/* A desktop's: its scrollbar's room always kept and its (transparent) track always drawn, so the bar a short
              window needs never arrives as About's content mounts (owner, round 9: no scrollbar comes or goes); the room
              on both sides, so About stays centred under the stats. */}
          <div className="panel-scroll h-full overflow-auto md:overflow-y-scroll md:[scrollbar-gutter:stable_both-edges]">
            {/* At the top, the gap under the top bar the opened cards keep (not centred: no empty band above it). */}
            <div className={`min-h-full flex flex-col justify-start page-x ${PAD}`}>
              {/* Drawn at the desktop's picture (--k), so About keeps its arrangement at every zoom (owner, round 12). */}
              <div className="w-full md:max-w-(--block-w) mx-auto md:[zoom:var(--k,1)] md:[--bar-k:1]" style={BLOCK_VARS}>{part >= 2 && <PageStats.Provider value={pageStats}><About heading="h2" /></PageStats.Provider>}</div>
            </div>
          </div>
        </section>

        {/* The History screen's scroll range: the stage stays as it is. */}
        <div className="h-svh" aria-hidden />

        <Card id="stats-card" title="Profiles" head={replayBar} aside={lead} by={pairwiseScreen} timeline="--card-pairwise" ref={statsCard} z="z-10" fit blank={blank || part < 3}>
          {part >= 3 && statsBody(true)}
        </Card>

        <Card id="pairwise-card" title="Matchups" head={replayBar} aside={muAside} z="z-20" fit="hug" blank={blank || part < 4} record={muLineup === 'seated'}>
          {part >= 4 && pairwiseBody(true, muFold ? field : muModels)}
        </Card>
      </div>
    </div>
  );
}

// A phone's stats (owner, 2026-11-15: "one window taking up the screen ... trends, and then if I scroll a little bit down,
// I see profiles ... matchups", then About): four snap windows in the page's own scroll, each its part's full card at
// once (no overview of tiles, no tile-to-card hand-over, nothing a tap beside a card can undo). A card's own content
// scrolls inside it only where it is taller or wider than the window (Profiles' columns, Matchups' matrix).
// The DOM ids are the wide layout's screens and cards, so links and checks find the same parts; the screen it reports
// (setScreen) is phone-*, which the sticky bars read as no card of the loop (no "Back to overview").
// content-visibility: auto: a card body off screen is neither laid out nor painted until it nears the window (the
// window keeps its fixed height, so the snap points never move), which keeps a phone's first load to the table's work.
// On the card's body (which clips already), not the window: its paint containment would clip the card's ring and side
// shadow at the window's edges (WINDOW has no side padding).
const LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_100svh]';
// Draft A's parts, each with the card that takes focus when it opens.
const PARTS = { race: 'race-panel', 'stats-table': 'stats-panel', pairwise: 'pairwise-card' } as const;
type Part = keyof typeof PARTS;
const LAZY_BODY = '[content-visibility:auto] [contain-intrinsic-size:auto_0px]';
function PhoneStats({ stats: data, error }: { stats: StatsResponse | null; error: string | null }) {
  const ready = !!data;
  const blank = !ready && !error;
  const message = <StatsMessage error={error} />;
  const models = ready ? data.models : [];
  const seated = data?.seated;
  const field = useMemo(() => seatedModels(data?.models ?? [], seated), [data, seated]);
  const bigBlind = data?.scope.big_blind ?? 10;
  const pageStats = useMemo(() => ({ data, error }), [data, error]);
  const hands = data?.scope.hands;
  const fetched = useTimeline(hands === undefined ? undefined : Math.floor(hands / 25));
  const tl = useMemo(() => (fetched && hands !== undefined && hands > fetched.hands ? { ...fetched, hands } : fetched), [fetched, hands]);
  const [muLineup, setMuLineup] = useState<'seated' | 'all'>('seated');
  const muModels = muLineup === 'all' ? models : field;
  const profView = useState<TableView>(TABLE_VIEW);
  const room = useRef<HTMLDivElement>(null);
  // Phone draft A (owner, 2026-11-23: "the next page should be all 3 stats in one view"): one window under the table,
  // the overview of the three parts (PhoneTiles), or the part a tile opened, in its place, with a way back; the oval
  // layout (/) keeps a window per part. The tiles and the landing fill open a part ('tileopen', Section's openPart); the
  // back button and the Stats tab tapped on Stats ('overview', backToOverview) go back. Focus follows: to the card opened,
  // and back to the tile it was opened from.
  const draftA = useSyncExternalStore(noop, isDraftA, () => false);
  const [open, setOpen] = useState<Part | null>(() => { const p = takePart(); return p && p in PARTS ? (p as Part) : null; });
  const was = useRef<Part | null>(null);
  useEffect(() => {
    if (!draftA) return;
    const onOpen = (e: Event) => { const t = (e as CustomEvent<string>).detail; if (t in PARTS) setOpen(t as Part); };
    const onBack = () => setOpen(null);
    window.addEventListener('tileopen', onOpen);
    window.addEventListener('overview', onBack);
    return () => { window.removeEventListener('tileopen', onOpen); window.removeEventListener('overview', onBack); };
  }, [draftA]);
  useEffect(() => {
    const id = open ? PARTS[open] : was.current && `tile-${was.current}`;
    if (id) document.getElementById(id)?.focus({ preventScroll: true });
    was.current = open;
  }, [open]);
  const shown = (id: Part) => !draftA || open === id;
  const aboutLayout = useAboutLayout();
  // Replay (?replay=a): the bar's one row at the top of each stats window (each window is a whole screen here, its foot the
  // tab bar's), the same bar in all three.
  const replayD = useReplayDraft();
  const phoneBar = replayD && <StatsReplayBar tl={tl} phone />;

  // The window crossing the middle of the screen is the page's screen (the tab bar's Stats or About).
  useEffect(() => {
    const els = room.current ? [...room.current.querySelectorAll<HTMLElement>(':scope > section')] : [];
    // A window leaving the middle clears the screen it set (an instant jump from About to Profits & Losses crosses none).
    // From the windows on the middle line now, not each change alone: About's two windows (?about=split) are both 'about',
    // and the first leaving in a later callback than the second arrived cleared it (the tab bar then lit Stats).
    const idOf = (el: Element) => (el.id.startsWith('about') ? 'about' : `phone-${el.id}`);
    const on = new Set<Element>();
    const io = new IntersectionObserver(es => {
      es.forEach(e => (e.isIntersecting ? on.add(e.target) : on.delete(e.target)));
      const now = [...on].pop();
      if (now) setScreen(idOf(now));
      else if (els.some(el => idOf(el) === currentScreen())) setScreen('');
    }, { rootMargin: '-50% 0px -50% 0px' });
    els.forEach(e => io.observe(e));
    return () => { io.disconnect(); setScreen(''); };
  }, [open]); // draft A mounts one stats window at a time
  // A card body wider than its window (Profiles' columns, Matchups' matrix) fades out at its right edge while more lies
  // that way, so a column cut at the edge reads as "scroll for more", not as broken text (the audit's clipped columns).
  useEffect(() => {
    const els = room.current ? [...room.current.querySelectorAll<HTMLElement>('.panel-scroll, .panel-scroll [class*="overflow-x-auto"]')] : [];
    const fade = (el: HTMLElement) => {
      const more = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      el.toggleAttribute('data-more-right', more);
      // Over the column cut at the edge only, at its visible width: on a 390px phone Profiles' next column starts at the
      // edge, and a fixed 32px fade lay over bb/100's figures.
      const edge = el.getBoundingClientRect().right;
      const cut = [...el.querySelectorAll<HTMLElement>(':scope > table > thead > tr:last-child > *')].find(c => c.getBoundingClientRect().right > edge + 1);
      const w = cut ? Math.min(32, Math.max(8, edge - cut.getBoundingClientRect().left)) : 32;
      el.style.maskImage = more ? `linear-gradient(to right, #000 calc(100% - ${w}px), transparent)` : '';
    };
    const ro = new ResizeObserver(es => es.forEach(e => fade(e.target as HTMLElement)));
    // Its content's boxes (through display: contents wrappers), and the moment content-visibility lays it out.
    const boxes = (el: Element): Element[] => [...el.children].flatMap(k => (getComputedStyle(k).display === 'contents' ? boxes(k) : [k]));
    const offs = els.map(el => {
      const f = () => fade(el);
      el.addEventListener('scroll', f, { passive: true });
      el.addEventListener('contentvisibilityautostatechange', f);
      ro.observe(el); boxes(el).forEach(k => ro.observe(k)); f();
      return () => { el.removeEventListener('scroll', f); el.removeEventListener('contentvisibilityautostatechange', f); };
    });
    return () => { ro.disconnect(); offs.forEach(o => o()); };
  }, [data, muLineup, open]);
  const card = (id: string, title: string, aside: React.ReactNode, body: React.ReactNode, cls = '') => (
    <div id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="flex-1 min-h-0 flex flex-col outline-none">
    {/* relative: the card holds what is placed in its coordinates (Matchups' readout), as the wide cards do. */}
    <div className={`${CARD} relative flex-1 ${blank ? '[&>*]:invisible' : ''} ${cls}`} style={{ boxShadow: CARD_SHADOW }}>
      <div className={HEADER}>
        <div className="flex items-center gap-1 min-w-0">
          {/* 32px drawn, 44px to a touch (its ::before). */}
          {draftA && <button type="button" onClick={backToOverview} aria-label="Back to the stats" className="relative -ml-2 size-8 shrink-0 flex items-center justify-center rounded before:absolute before:-inset-1.5 before:content-[''] [-webkit-tap-highlight-color:transparent] active:bg-black/[0.05]"><CaretLeft size={20} weight="bold" style={{ color: TEXT }} aria-hidden /></button>}
          <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>{title}</h2>
        </div>
        {aside && <div className={ASIDE}>{aside}</div>}
      </div>
      <div className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-auto ${LAZY_BODY}`}>{body}</div>
    </div>
    </div>
  );
  return (
    // Matchups' matrix (seated lineup) square, 40px cells at most, no wider than its card leaves it beside the row logos
    // (100cqw: the card body's width, resolved where HeadToHead uses it; 36px: a 24px logo, as the columns', and its padding), and no taller
    // than its window leaves it (the top bar, the card's padding, its two-line header, the column logos and the key under
    // the grid: five 20px lines and their gaps), so a swipe on it pages instead of scrolling it; never under 26px cells
    // (a short window scrolls it instead).
    <div ref={room} className="stats-room relative w-full" style={{ ...BLOCK_VARS, '--card-m-phone': `min(100cqw - 36px, clamp(${26 * Math.max(1, field.length)}px, max(100svh, var(--win-min, 0px)) - var(--top-h) - 8px - var(--bar-h, 0px) - 8px - 32px - 104px - 28px - 116px, ${40 * Math.max(1, field.length)}px))` } as React.CSSProperties}>
      {draftA && !open && (
        <section id="stats" data-screen aria-label="Stats" className={WINDOW}>
          <MacOverview ready={ready} blank={blank} message={message} tl={tl} models={models} field={field} seated={seated} bigBlind={bigBlind} profView={profView} />
        </section>
      )}
      {shown('race') && <section id="race" data-screen aria-label="Trends" className={WINDOW}>
        {!draftA && <div id="stats" aria-hidden className="absolute top-0" />}
        {phoneBar}
        {card('race-panel', 'Trends', ready && <Leader tl={tl} models={field} />, ready ? (
          <CumulativeChart race compact bigBlind={bigBlind} models={field} everyone={models} timeline={tl} />
        ) : message)}
      </section>}
      {shown('stats-table') && <section id="stats-table" data-screen aria-label="Profiles" className={WINDOW}>
        {phoneBar}
        {card('stats-panel', 'Profiles', ready && <Leader tl={tl} models={field} />, !ready ? message : (
          <>
            <Definition>
              Tap rows to compare them.
              {/* One sentence per line: no sentence's end sharing a line with the next one's start, no orphan word. */}
              {models.some(m => m.hands < MIN_HANDS) && <span className="block"><Warning size={14} weight="bold" className="inline -mt-0.5" style={{ color: 'rgb(140, 95, 20)' }} aria-hidden /> Under {MIN_HANDS} hands: mostly luck so far.</span>}
              {data.partial && ' All-in EV still computing…'}
            </Definition>
            <SyncedProfiles tl={tl} models={models} seated={seated} view={profView} />
          </>
        ))}
      </section>}
      {shown('pairwise') && <section id="pairwise" data-screen aria-label="Matchups" className={WINDOW}>
        {phoneBar}
        {card('pairwise-card', 'Matchups', ready && (
          <>
            {/* Wraps (the switch under its label) where the row does not fit: never past the card's edge. */}
            <div className="flex flex-wrap min-w-0 items-center gap-x-2 gap-y-1 text-body" style={{ color: MUTED }}>
              <span className="shrink-0">Lineup</span>
              <Segmented label="Lineup" options={[{ label: 'Seated now', value: 'seated' as const }, { label: 'All models', value: 'all' as const, disabled: models.length <= field.length }]} value={muLineup} onChange={setMuLineup} />
            </div>
            <Leader tl={tl} models={muModels} />
          </>
        ), !ready ? message : (
          <AtHand tl={tl} models={muModels}>
            {(ms, hand) => (
              <div {...syncAttrs(tl, hand)} className="contents">
                <HeadToHead models={ms} hand={hand} bigBlind={bigBlind} fitTo={field.map(m => m.name)} leader={leaderAt(tl, ms, hand)?.m.name} phone />
              </div>
            )}
          </AtHand>
        ), '[&_.panel-scroll]:[container-type:inline-size]')}
      </section>}
      {/* About: the page's last window, scrolling inside itself (it is taller than a phone); at ?about=desk the desktop's
          About as on the owner's Mac (ABOUT_MAC_W across, its two columns), drawn as one picture at the phone's width and
          centred in the window, as the stats overview is. */}
      {aboutLayout === 'split' ? <>
        {/* ?about=split: the Mac's two columns as two windows (About.tsx's PhoneAbout), the second the page's last. */}
        <section id="about" data-screen aria-label="About" className={`${ABOUT_PART} ${LAZY}`}><About heading="h2" part="read" /></section>
        <section id="about-ask" data-screen data-end aria-label="About, continued" className={`${ABOUT_PART} ${LAZY}`}>
          <PageStats.Provider value={pageStats}><About heading="h2" part="ask" /></PageStats.Provider>
        </section>
      </> : <section id="about" data-screen data-end aria-label="About" className={`${ABOUT_WINDOW} ${LAZY}`}>
        {aboutLayout === 'desk' ? (
          <div className="h-full flex flex-col px-3 pt-[calc(var(--top-h)+8px)] pb-[calc(var(--bar-h,0px)+8px)]">
            <div data-mac-about className="flex-1 min-h-0 flex flex-col justify-center">
              <Fit w={ABOUT_MAC_W} contain><PageStats.Provider value={pageStats}><About heading="h2" /></PageStats.Provider></Fit>
            </div>
          </div>
        ) : (
          <div className="panel-scroll h-full overflow-auto">
            <div className="px-3 pt-[calc(var(--top-h)+8px)] pb-[calc(var(--bar-h,0px)+16px)]">
              <PageStats.Provider value={pageStats}><About heading="h2" /></PageStats.Provider>
            </div>
          </div>
        )}
      </section>}
    </div>
  );
}

// Phone draft A's stats overview (owner, 2026-11-23, of the phone's own tiles: "why do you stretch shit out like this?
// why cant the view be just like the same proportions on mac? i know it's gonna be less visible"): the wide overview's
// three tiles, laid out as WideStats lays them out on the owner's Mac (MAC) and drawn as one picture at the phone's width
// (Fit), as the table above it is (no taller than its window: a phone held sideways); centred in its window, as the Mac
// centres it in the window. A tap on a tile opens its part's phone card in the window's place (openPart), and focus comes
// back to the tile (PhoneStats). The Trends tile's Replay is not shown (globals.css): about 7px tall here, a tap meant for
// it opened the card; the card has its own.
// MAC: WideStats' block at 1440x790 (a MacBook's browser window): 1218px across, its two rows 797px together. Profiles'
// width and Matchups' names column are measured here as WideStats measures them (the longest names, in layout px).
const MAC = { w: 1218, rows: 797 };
// About's block on that Mac: the table stage's column (--stage-w at 1440x790), unzoomed.
const ABOUT_MAC_W = 1035;
function MacOverview({ ready, blank, message, tl, models, field, seated, bigBlind, profView }: { ready: boolean; blank: boolean; message: React.ReactNode; tl: Timeline | null; models: ModelStats[]; field: ModelStats[]; seated?: string[]; bigBlind: number; profView: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const room = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const measure = () => {
      // Before the names are in, the widths they last had (lib/boxes, shared with WideStats: the same names and fonts).
      const widest = (sel: string, plus: number, v: string) => {
        const names = [...el.querySelectorAll<HTMLElement>(sel)];
        const w = names.length ? Math.max(...names.map(e => e.scrollWidth)) + plus : remembered(v)?.[0];
        if (names.length) remember(v, w!, 0);
        if (w) el.style.setProperty(v, `${w}px`);
      };
      widest('#tile-stats-table tbody th [translate=no]', MINI_CHROME, '--prof-w');
      widest('#tile-pairwise [data-row-name] [translate=no]', 5, '--mu-names');
    };
    measure();
    document.fonts?.ready.then(measure);
  }, [ready, models, field]);
  const seatedNames = useMemo(() => field.map(m => m.name), [field]);
  // A tile as the wide overview's (Section's Panel at rest): its title, the Trends Leader, "Open ↓", and its body, which
  // never scrolls. The whole tile is the tap target and one tab stop (a control inside it, Trends' Replay, keeps its own).
  const tile = (part: Part, title: string, cls: string, body: React.ReactNode, aside?: React.ReactNode) => (
    <div className={`flex flex-col min-h-0 min-w-0 ${cls}`}>
      <section
        id={`tile-${part}`}
        tabIndex={0}
        aria-labelledby={`tile-${part}-title`}
        onClick={e => !(e.target as Element).closest('a, button, select, input, label') && openPart(part)}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); openPart(part); } }}
        className={`${CARD} overflow-hidden relative flex-1 cursor-pointer [-webkit-tap-highlight-color:transparent] ${blank ? '[&>*]:invisible' : ''}`}
        style={{ boxShadow: CARD_SHADOW }}
      >
        <div className={HEADER}>
          <h2 id={`tile-${part}-title`} className={TITLE} style={{ color: TEXT }}>{title}</h2>
          <div className="relative flex items-center gap-4 min-w-0">{aside}{OPEN}</div>
        </div>
        <div className="panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-hidden">{body}</div>
      </section>
    </div>
  );
  return (
    <div data-mac-overview className="flex-1 min-h-0 flex flex-col justify-center">
      <Fit w={MAC.w} contain>
        <div ref={room} className="@container" style={{ ...BLOCK_VARS, '--block-w': `${MAC.w}px`, '--rows': `${MAC.rows}px` } as React.CSSProperties}>
          <div className="relative grid gap-3 h-(--block-h) grid-cols-[var(--p)_minmax(0,1fr)] grid-rows-[var(--row1)_var(--row2)]">
            {tile('race', 'Trends', 'col-span-2', ready ? <CumulativeChart race mini bigBlind={bigBlind} models={field} everyone={models} timeline={tl} /> : message, ready && <Leader tl={tl} models={field} />)}
            {tile('stats-table', 'Profiles', 'row-start-2 col-start-1', ready ? <SyncedProfiles tl={tl} models={models} seated={seated} mini view={profView} /> : message)}
            {tile('pairwise', 'Matchups', 'row-start-2 col-start-2', ready ? (
              <AtHand tl={tl} models={field}>
                {(ms, hand) => (
                  <div {...syncAttrs(tl, hand)} className="contents">
                    <HeadToHead models={ms} hand={hand} bigBlind={bigBlind} mini fitTo={seatedNames} leader={leaderAt(tl, ms, hand)?.m.name} />
                  </div>
                )}
              </AtHand>
            ) : message)}
          </div>
        </div>
      </Fit>
    </div>
  );
}

// The leader by bb/100 over the range shown among `models` with at least MIN_HANDS hands then, at the hand
// Trends is replaying (its chart value then, over its hands then), else now; null when none qualifies.
function leaderAt(tl: Timeline | null, models: ModelStats[], hand: number | null) {
  if (hand !== null && !tl) return null;
  const rows = models.map(m => {
    const hands = hand === null ? m.hands : Math.floor(playedAt(tl!, m.name, hand));
    return { m, hands, bb100: hand === null ? m.bb100 : hands ? (sampleAt(m.cumulative_bb, [hands])[0] / hands) * 100 : 0 };
  });
  return leaderBy(rows);
}

// The Leader line: the model leaderAt names, its bb/100 and the scope; one plain line when none has MIN_HANDS
// hands yet. The scope says when: "at hand N" while the replay plays (shown only without the Stats replay bar, which
// says it), "all time" once it has finished or been skipped; the same words on every card (one shared clock). `data-scope`
// carries it for the checks.
function Leader({ tl, models }: { tl: Timeline | null; models: ModelStats[] }) {
  const hand = useReplayHand(tl);
  const scope = hand === null ? 'all time' : `at hand ${hand.toLocaleString('en-US')}`;
  // With the Stats replay bar (?replay=a) the bar alone shows the replay's hand: the line drops its scope while replaying.
  const bar = useReplayDraft();
  const shown = hand !== null && bar ? '' : ` ${scope}`;
  const top = leaderAt(tl, models, hand);
  return (
    // One line: on a phone the name truncates rather than wrapping, so the header keeps its height as the leader changes.
    <span className="flex items-center gap-1.5 min-w-0 whitespace-nowrap tabular-nums text-body" style={{ color: TEXT }} data-scope={scope}>
      <span style={{ color: MUTED }}>Leader</span>
      {top ? <>
        <LLMLogo model={top.m.name} size={18} />
        <span translate="no" className="font-bold truncate">{top.m.name}</span>
        <span className="font-bold shrink-0" style={{ color: netColor(top.bb100) }}>{signedBrief(top.bb100)} bb/100{shown}</span>
      </> : <span className="truncate" style={{ color: MUTED }}>No model has {MIN_HANDS} hands yet{hand === null ? '' : shown}</span>}
    </span>
  );
}

// Matchups' `models` at the hand History is replaying (each pair's running net, from the timeline),
// else now. Re-renders once per hand the replay passes.
function AtHand({ tl, models, children }: { tl: Timeline | null; models: ModelStats[]; children: (models: ModelStats[], hand: number | null) => React.ReactNode }) {
  const hand = useReplayHand(tl);
  const shown = useMemo(() => (hand === null ? models : matchupsAt(tl!, models, hand)), [tl, models, hand]);
  return children(shown, hand);
}

// Profiles at the latest snapshot at or before the hand History is replaying (so they change every
// profile_step hands, not every hand), else now. `pending`: no hands yet then; `hand`: the snapshot's.
// A snapshot waits until the rows' last slide (0.3s) has finished, so rows never pile up mid-slide.
function useProfilesAt(tl: Timeline | null, models: ModelStats[]) {
  const want = useReplaySnap(tl);
  const [i, setI] = useState(want);
  const at = useRef(0);
  useEffect(() => {
    if (want === i) return;
    const t = setTimeout(() => { at.current = performance.now(); setI(want); }, Math.max(0, at.current + SLIDE_MS - performance.now()));
    return () => clearTimeout(t);
  }, [want, i]);
  return useMemo(
    () => (i === null ? { shown: models, pending: [], hand: null } : { ...profilesAt(tl!, models, i), hand: i < 0 ? 0 : tl!.snaps[i] }),
    [tl, models, i],
  );
}

// Profiles' table, on the tile (`mini`: fewer columns, short rows) and in the card: one element, so
// opening the tile grows this table into the card's.
function SyncedProfiles({ tl, models, seated, mini = false, snap = false, view }: { tl: Timeline | null; models: ModelStats[]; seated?: string[]; mini?: boolean; snap?: boolean; view: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const { shown, pending, hand } = useProfilesAt(tl, models);
  return <div {...syncAttrs(tl, hand, true)} className="contents"><StatsTable models={shown} seated={seated} pending={pending} mini={mini} snap={snap} view={view} /></div>;
}

const FADE_MS = OUT.duration * 1000; // closing: what the card adds fades out (globals.css, [data-leaving])
const SLIDE_MS = SLIDE.duration * 1000 + 20; // a Profiles row's slide, and a frame to spare
const ASIDE = 'flex flex-wrap items-center gap-x-5 gap-y-1 min-w-0'; // a card header's extras

// The overview block and every card take the table stage's column (--stage-w, from page.tsx's fit()), so the table
// screen, the overview and About have the same page beside them at every window size (from md; phones stack the
// tiles at their content's size and scroll, see PHONE). The block is as tall as the window leaves it (ROOM) or less.
// The second row is Profiles at its content's width (--prof-w, measured: the longest name and four compact columns,
// so no gap before Hands) and Matchups across the rest: its names (--mu-names, measured: the longest in full) and its
// matrix, as tall as the row, its cells widening with the column (wider than tall: full figures; never taller than
// wide). The rows share the height: Trends spans the block on top and stays the dominant tile (at least AREA times
// Matchups' area, the second row at most DOM times its row), never so short that its chart's text shrinks (R1_MIN)
// and never taller than its chart at its design shape across the block (--r1-max). Its chart takes the extra width
// (CumulativeChart widens its layout to its box). The opened Matchups card spans the block too: names, a matrix of
// the tile's shape (it grows into the card without stretching) and totals, as tall as that makes it.
// Lengths divide through tan(atan2(a, b)) = a / b (calc() cannot divide by a length).
// The page above the block and the "About ↓" band below it (.stats-room in globals.css): 16px and 42px on a short
// window (the compact pill), else the margin (24px, 46px on 1117px) and the margin plus 34px (the full-size pill).
const MARGIN = 'var(--top)';
const BELOW = 'var(--below)';
const DOM = 1.1; // the second row is at most this times Trends' row
const AREA = 1.51; // Trends' tile at least this times Matchups' area (1.5, overview-history-leads, and 1% to spare)
// Trends' row at least this tall (or half the room, on a short window): CumulativeChart keeps its text at 13px on
// screen down to a 1/1.5 scale of its H-tall layout (history-type).
const R1_MIN = Math.ceil(H / 1.5 + 72);
const A = (H / W).toFixed(5);
const ROOM = `(100svh - 44px * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW})`; // the block's height at most
const BLOCK = 'h-full w-full md:max-w-(--block-w) mx-auto flex flex-col justify-center';
// Matchups' tile around its matrix, top to bottom: padding and header (72), then the column logos' row.
const MU_V = 72 + STRIP;
const BLOCK_VARS = {
  // In the desktop's picture's px (About's block is drawn at --k; 1 on touch screens).
  '--block-w': 'calc(var(--stage-w, 1264px) / var(--k, 1))',
  '--p': `var(--prof-w, ${NAMES + MINI_CHROME}px)`,
  '--names': `var(--mu-names, ${NAMES}px)`,
  '--col2': 'calc(var(--block-w) - var(--p) - 12px)', // Matchups' tile
  '--mw': 'calc(var(--col2) - 32px - var(--names))', // its matrix's width
  '--rows': `calc(${ROOM} - 12px)`, // both rows together, at most
  '--r1-max': `calc((var(--block-w) - 32px) * ${A} + 72px)`, // Trends' chart at its W x H shape across the block
  '--row2': `min(${DOM} * var(--rows) / ${1 + DOM}, var(--rows) - min(${R1_MIN}px, var(--rows) / 2), var(--rows) * tan(atan2(var(--block-w), var(--block-w) + ${AREA} * var(--col2))), var(--r1-max) * min(${DOM}, tan(atan2(var(--block-w), ${AREA} * var(--col2)))), var(--mw) + ${MU_V}px)`,
  '--row1': 'min(var(--rows) - var(--row2), var(--r1-max))',
  '--mini-row': 'calc((var(--row2) - 72px) / 10)',
  '--block-h': 'calc(var(--row1) + 12px + var(--row2))',
  // The opened Matchups card: names, the matrix and its totals across the block; the matrix in the tile's shape.
  '--card-m': `calc(var(--block-w) - 32px - var(--names) - ${TOTALS}px)`,
  '--card-mh': `calc(var(--card-m) * tan(atan2(var(--row2) - ${MU_V}px, var(--mw))))`,
} as React.CSSProperties;
// The wide stats (from md) at one scale: the overview's block and every card are laid out at the reference width (1480px,
// page.tsx's fitStage) and zoomed (CSS zoom, --sz) as one unit to the table stage's column, as the stage itself is, so
// browser zoom and the window change only their size: every font, gap and cell keeps its share of the block (owner,
// 2026-11-15: "standardize this so that it doesn't change this drastically"). In the zoom a length is in layout px, so
// the block's width and the window's room divide by --sz, and so does the page above and below it; the measured widths
// (--prof-w, --mu-names) are layout px already. Phones keep BLOCK_VARS and PAD, unzoomed.
// --rb: the replay bar's row, above the tiles (lib/replayDraft), in layout px; unset (0) without the switch.
const WIDE_ROOM = `((100svh - 44px * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW}) / var(--sz, 1) - var(--rb, 0px))`;
const WIDE_VARS = { ...BLOCK_VARS, '--block-w': 'calc(var(--stage-w, 1264px) / var(--sz, 1))', '--rows': `calc(${WIDE_ROOM} - 12px)` } as React.CSSProperties;
const WIDE = `pt-[calc(44px*var(--k,1)+var(--top))] pb-[calc(var(--below)+var(--bar-h,0px))] md:[zoom:var(--sz,1)] md:[--bar-k:1] md:pt-[calc((44px*var(--k,1)+var(--top))/var(--sz,1))] md:pb-[calc((var(--below)+var(--bar-h,0px))/var(--sz,1))]`;
// Phones (under md, lib/layout's PHONE: a phone, or a laptop past about 145% zoom) stack the tiles at their content's size: Trends
// at its chart's shape (raceTile), Profiles at its rows, Matchups at a square that leaves its names 140px; the
// overview scrolls inside its stage. An opened card takes the window's box under the sticky bar (PHONE_BOX), as
// the Profiles and Matchups cards do, and scrolls inside itself; Trends' card is as tall as its content.
const PHONE_BOX = 'calc(100svh - 44px * var(--k, 1) - var(--top) - var(--below) - var(--bar-h, 0px))';
// Under the 44px sticky bar the margin, above the connection bar the About band; the block fills what is
// left (centred when the window's width holds it back), and every card takes the same box.
const PAD = 'pt-[calc(44px*var(--k,1)+var(--top))] pb-[calc(var(--below)+var(--bar-h,0px))]';

// Shrinks and dims its content as the screen `by` slides up over it, then hides it as that screen lands: a CSS scroll-driven
// animation on the named view timeline of that screen where supported, motion's useScroll
// otherwise. Transform and opacity only; scrolling back reverses it; only the hiding under reduced motion.
function Recede({
  by,
  timeline,
  ref,
  className,
  scrolls = false,
  children,
}: {
  by?: React.RefObject<HTMLElement | null>;
  timeline?: string;
  ref?: React.Ref<HTMLDivElement>;
  className: string;
  scrolls?: boolean; // scrolls itself (a phone's overview): motion's layout measurements account for it
  children: React.ReactNode;
}) {
  const native = useNativeTimeline();
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: by, offset: ['start end', 'start start'] });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.94]);
  const dim = useTransform(scrollYProgress, [0, 1], [0, 0.14]); // the keyframes in globals.css
  const hide = useTransform(scrollYProgress, [0, 1], [1, 0]); // the keyframes' fade, over the whole range
  const fallback = !!by && !native && !reduce;
  // No box of its own: only the cards inside show, and --dim darkens each one (card-chrome).
  return (
    <motion.div
      ref={ref}
      layoutScroll={scrolls}
      className={`${className} ${by && native ? 'recede' : ''} origin-center`}
      style={{ ['--recede-by' as string]: timeline, scale: fallback ? scale : undefined, ['--dim' as string]: fallback ? dim : undefined, opacity: by && !native ? hide : undefined }}
    >
      {children}
    </motion.div>
  );
}

// A screen after Trends: a card that slides up over the one before it, in the same chrome, size
// and place as its focused overview tile.
function Card({
  id,
  title,
  aside,
  by,
  timeline,
  ref,
  z,
  fit = false,
  blank = false,
  record = true,
  head,
  children,
}: {
  id: string;
  title: React.ReactNode;
  aside?: React.ReactNode;
  head?: React.ReactNode; // the replay bar, over or under the card where it sits on the overview (its own order)
  by?: React.RefObject<HTMLElement | null>;
  timeline?: string;
  ref?: React.Ref<HTMLElement>;
  z: string;
  fit?: boolean | 'hug'; // as tall as its content (centred, at most the overview's height), not the overview's box; 'hug': as wide too
  blank?: boolean; // its data is still loading: blank, at the size it last had with its data (lib/boxes)
  record?: boolean; // its size now is the one to stand in at (the Matchups card's default lineup)
  children: React.ReactNode;
}) {
  const [chrome, size, attrs] = useRememberedBox<HTMLDivElement>(id, !blank && record, fit === 'hug' ? 'wh' : 'h');
  return (
    // Its own landmark name ("Profiles card"): the overview's tile is a region named by the same title.
    <section ref={ref} id={id} tabIndex={-1} aria-label={typeof title === 'string' ? `${title} card` : undefined} aria-labelledby={typeof title === 'string' ? undefined : `${id}-title`} className={`sticky top-0 h-svh outline-none ${z}`}>
      <Recede by={by} timeline={timeline} className="h-full">
        <div className={`@container ${BLOCK} ${WIDE}`} style={WIDE_VARS}>
          <StatsZoom>
          {head}
          {/* The overview's box, where its tile stands in for this card. */}
          <div className="relative h-full md:h-(--block-h)">
          <div ref={chrome} {...attrs} className={`${CARD} absolute ${fit === 'hug' ? HUG : `inset-x-0 inset-y-0 mb-auto max-h-full ${fit ? 'h-fit' : ''}`} ${blank ? '[&>*]:invisible' : ''}`} style={{ boxShadow: CARD_SHADOW, ...size }}>
            <div className={HEADER}>
              <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>{title}</h2>
              {/* `added`: the header extras fade out first when the card closes (data-leaving), as what it adds does. */}
              {aside && <div className={`${ASIDE} added`}>{aside}</div>}
            </div>
            {/* Down only: what is wider scrolls inside itself (Profiles' table, Matchups' matrix), and rows a replay moves
                gave the body a sideways scrollbar for the length of their slide (owner, round 9). */}
            <motion.div layoutScroll className="panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-y-auto overflow-x-hidden">{children}</motion.div>
          </div>
          </div>
          </StatsZoom>
        </div>
      </Recede>
    </section>
  );
}

// One muted line under a card title saying what the card counts.
function Definition({ children }: { children: React.ReactNode }) {
  // Secondary text, 13px muted. Contained: it wraps to the card's width and never widens a card that hugs its content.
  return <p className="mb-2 text-body leading-snug [contain:inline-size]" style={{ color: MUTED }}>{children}</p>;
}
