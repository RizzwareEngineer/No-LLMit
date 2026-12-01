'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import LLMLogo from '@/components/LLMLogo';
import About from '@/components/About';
import { ArrowDown, CaretLeft, Warning } from '@phosphor-icons/react';
import Panel, { Added, CARD, CARD_SHADOW, GLIDE, GLIDE_MS, HEADER, NEXT_BUTTON, NEXT_STYLE, PILL_MIN, OPEN, OUT, Segmented, StatsZoom, TITLE, backToOverview, currentScreen, hold, openPart, pageBy, setScreen, stopPaging, takePart } from '@/components/Section';
import Fit from '@/components/Fit';
import CumulativeChart, { H, LEGEND_H, W, sampleAt } from '@/components/CumulativeChart';
import StatsTable, { MINI_CHROME, SLIDE, TABLE_VIEW, type TableView } from '@/components/StatsTable';
import HeadToHead, { NAMES, STRIP, TOTALS } from '@/components/HeadToHead';
import { StatsMessage } from '@/components/StatsPanel';
import { tileColumn } from '@/lib/matrixFit';
import { MIN_HANDS, MUTED, ModelStats, TEXT, leaderBy, netColor, seatedModels, signedBrief, StatsResponse } from '@/lib/stats';
import { remember, remembered, useRememberedBox } from '@/lib/boxes';
import { ABOUT_WINDOW, SCREENS, WINDOW, backOf } from '@/lib/statsScreens';
import { Timeline, matchupsAt, playedAt, profilesAt, syncAttrs, useReplayHand, useReplaySnap, useTimeline } from '@/lib/timeline';
import { useReplayDraft } from '@/lib/replayDraft';
import { timelineRefresh } from '@/lib/replay';
import { StatsReplayBar } from '@/components/ReplayBar';

type Screen = (typeof SCREENS)[number];
type Tile = Exclude<Screen, 'stats' | 'about'>;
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

const noop = () => () => {};
const useNativeTimeline = () =>
  useSyncExternalStore(noop, () => CSS.supports('animation-timeline: view()') && CSS.supports('timeline-scope: --a'), () => true);

import { PHONE, isDraftA } from '@/lib/layout';
import { loadDrawer } from '@/lib/drawer';
const onPhoneChange = (cb: () => void) => { const m = matchMedia(PHONE); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); };
const usePhone = () => useSyncExternalStore(onPhoneChange, () => matchMedia(PHONE).matches, () => false);

if (typeof window !== 'undefined') loadDrawer().catch(() => {});

export default memo(function StatsSections(props: { stats: StatsResponse | null; error: string | null }) {
  return usePhone() ? <PhoneStats {...props} /> : <WideStats {...props} />;
});

function WideStats({ stats: data, error }: { stats: StatsResponse | null; error: string | null }) {
  const [tiles, setTiles] = useState<{ on: Tile | null; snap: boolean; lift: Tile | null }>({ on: null, snap: false, lift: null });
  const [muFold, setMuFold] = useState(false);
  const [part, setPart] = useState(0);
  useEffect(() => {
    if (part >= 4) return;
    const t = setTimeout(() => setPart(n => n + 1), 0);
    return () => clearTimeout(t);
  }, [part]);
  useEffect(() => {
    const go = (e: Event) => { if ((e as CustomEvent<string>).detail === 'about') setPart(n => Math.max(n, 2)); };
    window.addEventListener('screenchange', go);
    return () => window.removeEventListener('screenchange', go);
  }, []);
  const stage = useRef<HTMLDivElement>(null);
  const statsCard = useRef<HTMLElement>(null);
  const statsScreen = useRef<HTMLDivElement>(null);
  const pairwiseScreen = useRef<HTMLDivElement>(null);
  const ready = !!data;
  const blank = !ready && !error;
  const [raceFit, setRaceFit] = useState<number>();
  const [raceTile, setRaceTile] = useState<number>();
  const zoomedNow = tiles.on === 'race';
  useLayoutEffect(() => {
    const sec = document.getElementById('race-panel');
    const tile = sec?.parentElement;
    if (!sec || !tile) return;
    const fit = () => {
      const root = sec.querySelector('.panel-scroll')?.lastElementChild;
      const kids = root ? [...root.children] as HTMLElement[] : [];
      const box = kids.reduce<HTMLElement | null>((a, c) => (!a || c.offsetHeight > a.offsetHeight ? c : a), null);
      const keep = (h: number) => (f: number | undefined) => (f !== undefined && Math.abs(f - h) < 1 ? f : h);
      if (matchMedia(PHONE).matches) {
        const name = zoomedNow ? 'race-fit' : 'race-tile';
        if (!root?.lastElementChild) {
          const h = remembered(name)?.[1];
          if (h) (zoomedNow ? setRaceFit : setRaceTile)(keep(h));
          return;
        }
        let above = 0;
        for (let e = root?.lastElementChild as HTMLElement | null; e && e !== sec; e = e.offsetParent as HTMLElement | null) above += e.offsetTop;
        const area = root?.lastElementChild as HTMLElement | null;
        const parts = area ? ([...area.children] as HTMLElement[]) : [];
        const under = Math.max(0, ...parts.map(k => k.offsetTop + k.offsetHeight)) - (parts[0]?.offsetHeight ?? 0);
        const legend = zoomedNow ? Math.max(LEGEND_H, under) : 0;
        const h = Math.ceil(above + ((sec.clientWidth - 32) * H) / W + legend + 16);
        remember(name, 0, h);
        (zoomedNow ? setRaceFit : setRaceTile)(keep(h));
        return;
      }
      const bar = zoomedNow && root && box ? root.clientHeight - box.offsetHeight : (remembered('race-bar')?.[1] ?? 64 + 8);
      if (zoomedNow && root && box) remember('race-bar', 0, bar);
      setRaceFit(keep(Math.ceil(tile.offsetHeight + bar + LEGEND_H)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(tile);
    ro.observe(sec);
    if (sec.firstElementChild) ro.observe(sec.firstElementChild);
    [...(sec.querySelector('.panel-scroll')?.lastElementChild?.children ?? [])].forEach(k => ro.observe(k));
    return () => ro.disconnect();
  }, [zoomedNow, ready]);

  const room = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const measure = () => {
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
  useLayoutEffect(() => {
    if (tiles.on && matchMedia(PHONE).matches) stage.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [tiles.on]);

  useEffect(() => {
    let target: string | null = null;
    let busy = false;
    let handing = false;
    const pin = (on = (document.getElementById('race')?.getBoundingClientRect().top ?? innerHeight) < innerHeight / 2) =>
      stage.current?.toggleAttribute('data-pin', on);
    const put = (on: Tile | null, snap = false) => {
      const held = document.activeElement?.closest('[data-stage] section');
      if (on && held && held.id !== TILES[on].panel) document.getElementById(TILES[on].panel)?.focus({ preventScroll: true });
      setTiles(s => (s.on === on ? s : { on, snap, lift: on ?? s.lift }));
    };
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
      room.current?.setAttribute('data-glide', tile);
      room.current?.removeAttribute('data-leaving');
      if (tile !== 'race') still();
      if (tile === 'pairwise') setMuFold(true);
      const late = glide() && glide() + 1500;
      hold(late);
      pin(true);
      put(tile);
      let landed = false;
      const land = () => {
        if (!busy || landed) return;
        landed = true;
        clearTimeout(timer);
        window.removeEventListener('glideend', ended);
        hold(0);
        const card = document.querySelector(`#${TILES[tile].land} .panel-scroll`);
        if (card) card.scrollTop = 0;
        const el = stage.current;
        const chrome = tile === 'race' ? null : document.querySelector<HTMLElement>(`#${TILES[tile].land} .card-chrome`);
        handing = true;
        el?.style.setProperty('animation', 'none');
        chrome?.style.setProperty('opacity', '0.001');
        jump(tile);
        document.getElementById(TILES[tile].land)?.focus({ preventScroll: true });
        requestAnimationFrame(() => requestAnimationFrame(() => {
          handing = false;
          busy = false;
          room.current?.removeAttribute('data-glide');
          el?.style.removeProperty('animation');
          chrome?.style.removeProperty('opacity');
          hideUnder();
          if (currentScreen() === tile) put('race', true);
          setMuFold(false);
        }));
      };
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
      room.current?.setAttribute('data-glide', 'overview');
      const fade = at !== 'race' && glide() ? FADE_MS : 0;
      hold(glide() + fade + 1000);
      if (at !== 'race') still();
      flushSync(() => put(at, true));
      const begun = new Promise<void>(r => {
        const leave = () => { room.current?.toggleAttribute('data-leaving', fade > 0); r(); };
        if (fade) requestAnimationFrame(() => requestAnimationFrame(leave)); else leave();
      });
      const from = document.querySelector(`#${TILES[at].land} .panel-scroll`);
      const top = new Promise<void>(r => {
        if (!fade || !from || (!from.scrollTop && !from.scrollLeft)) return r();
        const y0 = from.scrollTop, x0 = from.scrollLeft;
        const n = Math.min(20, Math.max(8, Math.ceil((Math.max(y0, x0) * Math.PI) / 40)));
        let k = 0;
        const step = () => {
          const left = 1 - (1 - Math.cos((Math.PI * ++k) / n)) / 2;
          from.scrollTo({ top: Math.round(y0 * left), left: Math.round(x0 * left), behavior: 'instant' });
          if (k < n) requestAnimationFrame(step); else r();
        };
        requestAnimationFrame(step);
      });
      const faded = () => Promise.race([
        Promise.all([top, ...(document.getElementById(TILES[at].land)?.getAnimations({ subtree: true }) ?? [])
          .filter(a => (a as CSSAnimation).animationName === 'add-out').map(a => a.finished.catch(() => {}))]),
        new Promise(r => setTimeout(r, 800)),
      ]);
      begun.then(() => setTimeout(() => faded().then(() => at === 'pairwise' && flushSync(() => setMuFold(true))).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        busy = false;
        room.current?.removeAttribute('data-glide');
        const to = document.querySelector(`#${TILES[at].panel} .panel-scroll`);
        if (from && to && from !== to) to.scrollTop = from.scrollTop;
        const el = stage.current;
        el?.removeAttribute('inert');
        el?.style.setProperty('animation', 'none');
        requestAnimationFrame(() => requestAnimationFrame(() => el?.style.removeProperty('animation')));
        jump('stats');
        hideUnder();
        put(null);
        setMuFold(false);
        hold(0);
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
    let rest: number[] | null = null, last = [NaN, NaN];
    const still = () => { rest = last; room.current?.setAttribute('data-still', ''); };
    const moved = (e: PointerEvent) => {
      last = [e.clientX, e.clientY];
      if (rest && (e.clientX !== rest[0] || e.clientY !== rest[1])) { rest = null; room.current?.removeAttribute('data-still'); }
    };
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
  const seated = data?.seated;
  const field = useMemo(() => seatedModels(data?.models ?? [], seated), [data, seated]);
  const bigBlind = data?.scope.big_blind ?? 10;
  const hands = data?.scope.hands;
  const fetched = useTimeline(timelineRefresh(hands));
  const tl = useMemo(() => (fetched && hands !== undefined && hands > fetched.hands ? { ...fetched, hands } : fetched), [fetched, hands]);
  const draft = useReplayDraft();
  const replayBar = draft && <StatsReplayBar tl={tl} />;
  const lead = ready && <Leader tl={tl} models={field} />;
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

  const profView = useState<TableView>(TABLE_VIEW);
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
      onClick={e => !(e.target as Element).closest('.card-chrome, [data-stats-replay-bar]') && backToOverview()}
    >
      {SCREENS.map(id => (
        <div
          key={id}
          id={id}
          ref={id === 'stats-table' ? statsScreen : id === 'pairwise' ? pairwiseScreen : undefined}
          data-screen
          data-end={id === 'about' || undefined}
          data-back={backOf(id)}
          aria-hidden
          className="h-svh snap-start snap-always"
          style={{ viewTimelineName: id === 'stats-table' ? '--card-stats' : id === 'pairwise' ? '--card-pairwise' : undefined }}
        />
      ))}
      <div data-stage className="absolute inset-0">
        <Recede by={statsScreen} timeline="--card-stats" ref={stage} scrolls className="sticky data-pin:top-0 z-0 h-svh overflow-clip [overflow-clip-margin:calc(12px*var(--k,1))] lg:[overflow-clip-margin:calc(16px*var(--k,1))] max-md:overflow-x-hidden max-md:overflow-y-auto">
          <div className={`@container ${BLOCK} ${WIDE} max-md:h-auto ${on && on !== 'race' ? '' : 'max-md:min-h-full'} max-md:pb-[var(--bar-h,0px)]`} style={WIDE_VARS}>
            <StatsZoom>
            {replayBar}
            <div
              className={`relative grid gap-3 grid-cols-1 md:h-(--block-h) md:grid-cols-[minmax(0,1fr)_var(--mu-col)] md:grid-rows-[var(--row1)_var(--row2)] ${on ? 'max-md:h-(--focus-h) max-md:overflow-hidden' : ''}`}
              style={{
                '--race-tile': raceTile && `${raceTile}px`,
                '--focus-h': on === 'race' && raceFit ? `${raceFit}px` : PHONE_BOX,
                '--mu-h': `calc(max(${27 * field.length + 2}px, 100cqw - ${32 + NAMES}px) + ${MU_V}px)`,
              } as React.CSSProperties}
            >
              <Panel id="race-panel" title="Trends" away={{ y: -1 }} className="row-start-1 md:col-span-2 max-md:h-(--race-tile)" aside={lead} fit={raceFit} blank={blank} {...tile('race')}>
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
                fit="fill"
                blank={blank}
                {...tile('pairwise')}
              >
                {pairwiseBody(on === 'pairwise', field, snap)}
              </Panel>
            </div>
            </StatsZoom>
            <motion.div inert={on !== null} initial={false} animate={{ opacity: on === null ? 1 : 0 }} transition={GLIDE}
              data-about-band className="shrink-0 flex justify-center mt-[calc(var(--spacing-s6)*var(--k,1)/var(--sz,1))] max-md:mt-s6">
              <button onClick={() => pageBy(1)} data-pill data-about-next className={`${NEXT_BUTTON} ${PILL_MIN} md:[zoom:calc(var(--k,1)/var(--sz,1))]`} style={NEXT_STYLE}>
                About <ArrowDown size={16} weight="bold" aria-hidden />
              </button>
            </motion.div>
          </div>
        </Recede>

        <section aria-label="About" className="relative z-10 h-svh page-x-out bg-(--page)">
          <div data-about-screen className="h-full overflow-hidden page-x pt-[calc(60px*var(--k,1))]">
            <div className="w-full mx-auto md:[zoom:var(--k,1)] md:[--bar-k:1]">{part >= 2 && <About heading="h2" room={ABOUT_ROOM} />}</div>
          </div>
        </section>

        <div className="h-svh" aria-hidden />

        <Card id="stats-card" title="Profiles" head={replayBar} aside={lead} by={pairwiseScreen} timeline="--card-pairwise" ref={statsCard} z="z-10" fit blank={blank || part < 3}>
          {part >= 3 && statsBody(true)}
        </Card>

        <Card id="pairwise-card" title="Matchups" head={replayBar} aside={muAside} z="z-20" fill blank={blank || part < 4} record={muLineup === 'seated'}>
          {part >= 4 && pairwiseBody(true, muFold ? field : muModels)}
        </Card>
      </div>
    </div>
  );
}

const ABOUT_ROOM = 76;
const LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_100svh]';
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
  const hands = data?.scope.hands;
  const fetched = useTimeline(timelineRefresh(hands));
  const tl = useMemo(() => (fetched && hands !== undefined && hands > fetched.hands ? { ...fetched, hands } : fetched), [fetched, hands]);
  const [muLineup, setMuLineup] = useState<'seated' | 'all'>('seated');
  const muModels = muLineup === 'all' ? models : field;
  const profView = useState<TableView>(TABLE_VIEW);
  const room = useRef<HTMLDivElement>(null);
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
  const replayD = useReplayDraft();
  const phoneBar = replayD && <StatsReplayBar tl={tl} phone />;

  useEffect(() => {
    const els = room.current ? [...room.current.querySelectorAll<HTMLElement>(':scope > section')] : [];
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
  }, [open]);
  useEffect(() => {
    const els = room.current ? [...room.current.querySelectorAll<HTMLElement>('.panel-scroll, .panel-scroll [class*="overflow-x-auto"]')] : [];
    const fade = (el: HTMLElement) => {
      const more = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      el.toggleAttribute('data-more-right', more);
      const edge = el.getBoundingClientRect().right;
      const cut = [...el.querySelectorAll<HTMLElement>(':scope > table > thead > tr:last-child > *')].find(c => c.getBoundingClientRect().right > edge + 1);
      const w = cut ? Math.min(32, Math.max(8, edge - cut.getBoundingClientRect().left)) : 32;
      el.style.maskImage = more ? `linear-gradient(to right, #000 calc(100% - ${w}px), transparent)` : '';
    };
    const ro = new ResizeObserver(es => es.forEach(e => fade(e.target as HTMLElement)));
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
    <div className={`${CARD} relative flex-1 ${blank ? '[&>*]:invisible' : ''} ${cls}`} style={{ boxShadow: CARD_SHADOW }}>
      <div className={HEADER}>
        <div className="flex items-center gap-1 min-w-0">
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
      <section id="about" data-screen data-end aria-label="About" className={`${ABOUT_WINDOW} ${LAZY}`}>
        <div className="panel-scroll h-full overflow-auto">
          <div className="px-3 pt-[calc(var(--top-h)+8px)] pb-[calc(var(--bar-h,0px)+16px)]">
            <About heading="h2" />
          </div>
        </div>
      </section>
    </div>
  );
}

const MAC = { w: 1218, rows: 797 };
function MacOverview({ ready, blank, message, tl, models, field, seated, bigBlind, profView }: { ready: boolean; blank: boolean; message: React.ReactNode; tl: Timeline | null; models: ModelStats[]; field: ModelStats[]; seated?: string[]; bigBlind: number; profView: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const room = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const measure = () => {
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
          <div className="relative grid gap-3 h-(--block-h) grid-cols-[minmax(0,1fr)_var(--mu-col)] grid-rows-[var(--row1)_var(--row2)]">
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

function leaderAt(tl: Timeline | null, models: ModelStats[], hand: number | null) {
  if (hand !== null && !tl) return null;
  const rows = models.map(m => {
    const hands = hand === null ? m.hands : Math.floor(playedAt(tl!, m.name, hand));
    return { m, hands, bb100: hand === null ? m.bb100 : hands ? (sampleAt(m.cumulative_bb, [hands])[0] / hands) * 100 : 0 };
  });
  return leaderBy(rows);
}

function Leader({ tl, models }: { tl: Timeline | null; models: ModelStats[] }) {
  const hand = useReplayHand(tl);
  const scope = hand === null ? 'all time' : `at hand ${hand.toLocaleString('en-US')}`;
  const bar = useReplayDraft();
  const shown = hand !== null && bar ? '' : ` ${scope}`;
  const top = leaderAt(tl, models, hand);
  return (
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

function AtHand({ tl, models, children }: { tl: Timeline | null; models: ModelStats[]; children: (models: ModelStats[], hand: number | null) => React.ReactNode }) {
  const hand = useReplayHand(tl);
  const shown = useMemo(() => (hand === null ? models : matchupsAt(tl!, models, hand)), [tl, models, hand]);
  return children(shown, hand);
}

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

function SyncedProfiles({ tl, models, seated, mini = false, snap = false, view }: { tl: Timeline | null; models: ModelStats[]; seated?: string[]; mini?: boolean; snap?: boolean; view: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const { shown, pending, hand } = useProfilesAt(tl, models);
  return <div {...syncAttrs(tl, hand, true)} className="contents"><StatsTable models={shown} seated={seated} pending={pending} mini={mini} snap={snap} view={view} /></div>;
}

const FADE_MS = OUT.duration * 1000;
const SLIDE_MS = SLIDE.duration * 1000 + 20;
const ASIDE = 'flex flex-wrap items-center gap-x-5 gap-y-1 min-w-0';

const MARGIN = 'var(--top)';
const BELOW = 'var(--below)';
const DOM = 1.1;
const AREA = 1.51;
const R1_MIN = Math.ceil(H / 1.5 + 72);
const A = (H / W).toFixed(5);
const ROOM = `(100svh - 44px * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW})`;
const BLOCK = 'h-full w-full md:max-w-(--block-w) mx-auto flex flex-col justify-center';
const MU_V = 72 + STRIP;
const BLOCK_VARS = {
  '--block-w': 'calc(var(--col-w, 1328px) / var(--k, 1))',
  '--p': `var(--prof-w, ${NAMES + MINI_CHROME}px)`,
  '--names': `var(--mu-names, ${NAMES}px)`,
  '--col2': 'calc(var(--block-w) - var(--p) - 12px)',
  '--mw': 'calc(var(--col2) - 32px - var(--names))',
  '--rows': `calc(${ROOM} - 12px)`,
  '--r1-max': `calc((var(--block-w) - 32px) * ${A} + 72px)`,
  '--row2': `min(${DOM} * var(--rows) / ${1 + DOM}, var(--rows) - min(${R1_MIN}px, var(--rows) / 2), var(--rows) * tan(atan2(var(--block-w), var(--block-w) + ${AREA} * var(--col2))), var(--r1-max) * min(${DOM}, tan(atan2(var(--block-w), ${AREA} * var(--col2)))), var(--mw) + ${MU_V}px)`,
  '--row1': 'min(var(--rows) - var(--row2), var(--r1-max))',
  '--mini-row': 'calc((var(--row2) - 72px) / 10)',
  '--block-h': 'calc(var(--row1) + 12px + var(--row2))',
  '--about-band': 'calc((var(--spacing-s6) + 40px) * var(--k, 1) / var(--sz, 1))',
  '--fill-h': 'calc(var(--block-h) + var(--about-band))',
  '--mu-col': tileColumn('var(--block-w) - 12px', 'var(--p)', 'var(--names)', 32, `var(--row2) - ${MU_V}px`),
  '--card-m': `calc(var(--block-w) - 32px - var(--names) - ${TOTALS}px)`,
  '--card-mh': `calc(var(--card-m) * tan(atan2(var(--row2) - ${MU_V}px, var(--mw))))`,
} as React.CSSProperties;
const WIDE_ROOM = `((100svh - 44px * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW}) / var(--sz, 1) - var(--rb, 0px))`;
const WIDE_VARS = { ...BLOCK_VARS, '--block-w': 'calc(var(--col-w, 1328px) / var(--sz, 1))', '--rows': `calc(${WIDE_ROOM} - 12px)` } as React.CSSProperties;
const WIDE = `pt-[calc(44px*var(--k,1)+var(--top))] pb-[calc(var(--below-edge)+var(--bar-h,0px))] md:[zoom:var(--sz,1)] md:[--bar-k:1] md:pt-[calc((44px*var(--k,1)+var(--top))/var(--sz,1))] md:pb-[calc((var(--below-edge)+var(--bar-h,0px))/var(--sz,1))]`;
const PHONE_BOX = 'calc(100svh - 44px * var(--k, 1) - var(--top) - var(--below) - var(--bar-h, 0px))';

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
  scrolls?: boolean;
  children: React.ReactNode;
}) {
  const native = useNativeTimeline();
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: by, offset: ['start end', 'start start'] });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.94]);
  const dim = useTransform(scrollYProgress, [0, 1], [0, 0.14]);
  const hide = useTransform(scrollYProgress, [0, 1], [1, 0]);
  const fallback = !!by && !native && !reduce;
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

function Card({
  id,
  title,
  aside,
  by,
  timeline,
  ref,
  z,
  fit = false,
  fill = false,
  blank = false,
  record = true,
  head,
  children,
}: {
  id: string;
  title: React.ReactNode;
  aside?: React.ReactNode;
  head?: React.ReactNode;
  by?: React.RefObject<HTMLElement | null>;
  timeline?: string;
  ref?: React.Ref<HTMLElement>;
  z: string;
  fit?: boolean;
  fill?: boolean;
  blank?: boolean;
  record?: boolean;
  children: React.ReactNode;
}) {
  const [chrome, size, attrs] = useRememberedBox<HTMLDivElement>(id, !blank && record, 'h');
  return (
    <section ref={ref} id={id} tabIndex={-1} aria-label={typeof title === 'string' ? `${title} card` : undefined} aria-labelledby={typeof title === 'string' ? undefined : `${id}-title`} className={`sticky top-0 h-svh outline-none ${z}`}>
      <Recede by={by} timeline={timeline} className="h-full">
        <div className={`@container ${BLOCK} ${WIDE}`} style={WIDE_VARS}>
          <StatsZoom>
          {head}
          <div className={`relative h-full ${fill ? 'md:h-(--fill-h)' : 'md:h-(--block-h)'}`}>
          <div ref={chrome} {...attrs} className={`${CARD} absolute inset-x-0 inset-y-0 mb-auto max-h-full ${fit ? 'h-fit' : ''} ${blank ? '[&>*]:invisible' : ''}`} style={{ boxShadow: CARD_SHADOW, ...size }}>
            <div className={HEADER}>
              <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>{title}</h2>
              {aside && <div className={`${ASIDE} added`}>{aside}</div>}
            </div>
            <motion.div layoutScroll className="panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-y-auto overflow-x-hidden">{children}</motion.div>
          </div>
          </div>
          </StatsZoom>
        </div>
      </Recede>
    </section>
  );
}

function Definition({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 text-body leading-snug [contain:inline-size]" style={{ color: MUTED }}>{children}</p>;
}
