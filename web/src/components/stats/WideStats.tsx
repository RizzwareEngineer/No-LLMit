'use client';

import { Activity, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { ArrowDown } from '@phosphor-icons/react';
import { AboutWideScreen } from '@/components/about/screens';
import Panel, { Added, CARD, CARD_SHADOW, GLIDE_MS, HEADER, NEXT_BUTTON, NEXT_STYLE, OUT, PILL_MIN, StatsZoom, TITLE, backToOverview, currentScreen, hold, pageBy, setScreen, stopPaging } from '@/components/Section';
import CumulativeChart, { LEGEND_H } from '@/components/CumulativeChart';
import { MINI_CHROME, TABLE_VIEW, type TableView } from '@/components/StatsTable';
import HeadToHead, { MatrixFade, NAMES } from '@/components/HeadToHead';
import { StatsMessage } from '@/components/StatsPanel';
import { ALL_TABLES, matchupField, seatedModels } from '@/lib/stats';
import { remember, remembered, useRememberedBox } from '@/lib/boxes';
import { END_SCREEN, SCREENS, backOf } from '@/lib/statsScreens';
import { syncAttrs, useTimeline } from '@/lib/timeline';
import { timelineRefresh } from '@/lib/replay';
import { StatsReplayBar } from '@/components/ReplayBar';
import { useGate } from '@/lib/screenGate';
import { PHONE, noSub } from '@/lib/layout';
import { CONTROL } from '@/lib/controls';
import { MUTED, TEXT } from '@/lib/tokens';
import { ASIDE, AtHand, BLOCK, Definition, Leader, MU_V, SyncedProfiles, WIDE, WIDE_VARS, leaderAt, type StatsProps, useTableChoice, useTimelineAsk } from '@/components/stats/shared';

type Screen = (typeof SCREENS)[number];
type Tile = Exclude<Screen, 'stats' | typeof END_SCREEN>;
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

export function WideStats({ stats: data, error, tables }: StatsProps) {
  const [tiles, setTiles] = useState<{ on: Tile | null; snap: boolean; lift: Tile | null }>({ on: null, snap: false, lift: null });
  const [cards, setCards] = useState(false);
  const warmCards = (e: React.SyntheticEvent) => { if (!cards && (e.target as Element).closest('#stats-panel, #pairwise-panel')) setCards(true); };
  const stage = useRef<HTMLDivElement>(null);
  const statsOn = useGate(stage, true, 1);
  const statsSeen = useGate(stage, false);
  const statsCard = useRef<HTMLElement>(null);
  const statsScreen = useRef<HTMLDivElement>(null);
  const pairwiseScreen = useRef<HTMLDivElement>(null);
  const ready = !!data;
  const blank = !ready && !error;
  const [raceFit, setRaceFit] = useState<number>();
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
        const names = statsOn ? [...document.querySelectorAll<HTMLElement>(sel)] : [];
        const w = names.length ? Math.max(...names.map(e => e.scrollWidth)) + plus : remembered(v)?.[0];
        if (names.length) remember(v, w!, 0);
        if (w) room.current?.style.setProperty(v, `${w}px`);
      };
      widest('#stats-panel tbody th [translate=no]', MINI_CHROME, '--prof-w');
      widest('#pairwise-panel [data-row-name] [translate=no]', 5, '--mu-names');
    };
    measure();
    document.fonts?.ready.then(measure);
  }, [ready, data, statsOn]);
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
      stage.current?.toggleAttribute('inert', card || id === END_SCREEN);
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
    const bare = (on: boolean) => room.current?.toggleAttribute('data-bare', on);
    const later = (ms: number) => new Promise<void>(r => (ms > 0 ? setTimeout(r, ms) : r()));
    const frames = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    let run = 0;
    const open = (tile: Tile) => {
      if (busy) return;
      busy = true;
      const id = ++run, g = glide();
      room.current?.setAttribute('data-glide', tile);
      bare(true);
      if (tile !== 'race') still();
      const late = g && g + 1500;
      hold(late + (g && FADE_IN_MS));
      pin(true);
      put(tile);
      let landed = false;
      const land = () => {
        if (!busy || landed || id !== run) return;
        landed = true;
        clearTimeout(timer);
        window.removeEventListener('glideend', ended);
        const card = document.querySelector(`#${TILES[tile].land} .panel-scroll`);
        if (card) card.scrollTop = 0;
        const el = stage.current;
        const chrome = tile === 'race' ? null : document.querySelector<HTMLElement>(`#${TILES[tile].land} .card-chrome`);
        handing = true;
        el?.style.setProperty('animation', 'none');
        chrome?.style.setProperty('opacity', '0.001');
        jump(tile);
        document.getElementById(TILES[tile].land)?.focus({ preventScroll: true });
        frames().then(() => {
          handing = false;
          el?.style.removeProperty('animation');
          chrome?.style.removeProperty('opacity');
          hideUnder();
          return frames();
        }).then(() => {
          bare(false);
          return later(g && FADE_IN_MS);
        }).then(() => {
          if (id !== run) return;
          busy = false;
          hold(0);
          room.current?.removeAttribute('data-glide');
          if (currentScreen() === tile && tile !== 'race') put('race', true);
        });
      };
      const ended = (e: Event) => { if ((e as CustomEvent<string>).detail === TILES[tile].panel) requestAnimationFrame(land); };
      window.addEventListener('glideend', ended);
      const timer = setTimeout(land, late);
    };
    const back = () => {
      const at = currentScreen();
      if (busy || !isTile(at)) return;
      busy = true;
      const id = ++run, g = glide();
      room.current?.setAttribute('data-glide', 'overview');
      const pause = g && PAUSE_MS, fade = g && FADE_MS;
      hold(g + pause + fade + 1000);
      if (at !== 'race') still();
      flushSync(() => put(at, true));
      const from = document.querySelector(`#${TILES[at].land} .panel-scroll`);
      const top = new Promise<void>(r => {
        if (!g || !from || (!from.scrollTop && !from.scrollLeft)) return r();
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
      later(pause).then(() => { bare(true); return Promise.all([top, later(fade)]); }).then(() => frames()).then(() => {
        if (id !== run) return;
        const to = document.querySelector(`#${TILES[at].panel} .panel-scroll`);
        if (from && to && from !== to) to.scrollTop = from.scrollTop;
        const el = stage.current;
        el?.removeAttribute('inert');
        el?.style.setProperty('animation', 'none');
        requestAnimationFrame(() => requestAnimationFrame(() => el?.style.removeProperty('animation')));
        jump('stats');
        hideUnder();
        document.getElementById(TILES[at].panel)?.focus({ preventScroll: true });
        return frames();
      }).then(() => {
        if (id !== run) return;
        put(null);
        return later(g + SETTLE_MS);
      }).then(() => {
        if (id !== run) return;
        busy = false;
        hold(0);
        bare(false);
        room.current?.removeAttribute('data-glide');
      });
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
      const under = [!handing && reached(statsScreen.current), reached(pairwiseScreen.current)];
      const race = (document.getElementById('race')?.getBoundingClientRect().top ?? innerHeight) < innerHeight / 2;
      hide(stage.current, under[0]);
      hide(statsCard.current, under[1]);
      pin(race);
    };
    hideUnder();
    const onOpen = (e: Event) => { const t = (e as CustomEvent<Tile>).detail; if (t !== 'race') setCards(true); open(t); };
    const late = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setCards(true); });
    [statsScreen.current, pairwiseScreen.current].forEach(el => el && late.observe(el));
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
      late.disconnect();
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
  const muField = useMemo(() => matchupField(data?.models ?? [], seated), [data, seated]);
  const bigBlind = data?.scope.big_blind ?? 10;
  const hands = data?.scope.hands;
  const fetched = useTimeline(useTimelineAsk(timelineRefresh(hands), statsSeen, statsOn));
  const tl = useMemo(() => (fetched && hands !== undefined && hands > fetched.hands ? { ...fetched, hands } : fetched), [fetched, hands]);
  const replayBar = <StatsReplayBar tl={tl} />;
  const lead = ready && <Leader tl={tl} models={field} />;
  const { key: muKey, models: muModels, at: muAt, choice, main: muMain, lineups: muLineups, ats: muAts } = useTableChoice(data, tables);
  const muTile = useMemo(() => matchupField(muLineups.get(muMain) ?? [], seated), [muLineups, muMain, seated]);
  const muGlides = (a: string, b: string) => a !== ALL_TABLES && b !== ALL_TABLES;
  const muAside = ready && (
    <>
      <div className="flex min-w-0 items-center gap-s2 text-body whitespace-nowrap" style={{ color: MUTED }}>
        <span className="shrink-0">Table</span>
        {choice}
      </div>
      <Leader tl={tl} models={muModels} at={muAt} />
    </>
  );

  const profView = useState<TableView>(TABLE_VIEW);
  const statsBody = (card: boolean, snap = false) => !ready ? message : (
    <>
      {card && data.partial && (
        <Added>
          <Definition>All-in EV still computing…</Definition>
        </Added>
      )}
      <SyncedProfiles tl={tl} models={models} seated={seated} mini={!card} snap={snap} view={profView} />
    </>
  );
  const seatedNames = useMemo(() => muField.map(m => m.name), [muField]);
  const pairwiseBody = (card: boolean, key: string, snap = false) => !ready ? message : (
    <MatrixFade value={key} glides={muGlides} snap={snap || !card} render={k => {
      const at = muAts.get(k);
      return (
        <AtHand tl={tl} models={card ? muLineups.get(k) ?? [] : muTile} at={at}>
          {(ms, hand) => (
            <div {...syncAttrs(tl, hand)} data-mu-table={k} className="contents">
              <HeadToHead models={ms} bigBlind={bigBlind} mini={!card} snap={snap} fitTo={seatedNames} leader={leaderAt(tl, ms, hand, at)?.m.name} square={card && !!at} table={k} />
            </div>
          )}
        </AtHand>
      );
    }} />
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
      style={{ timelineScope: '--card-stats, --card-pairwise', '--rb': REPLAY_BAR_H } as React.CSSProperties}
      onClick={e => !(e.target as Element).closest('.card-chrome, [data-stats-replay-bar]') && backToOverview()}
      onPointerOver={warmCards}
      onFocus={warmCards}
    >
      {SCREENS.map(id => (
        <div
          key={id}
          id={id}
          ref={id === 'stats-table' ? statsScreen : id === 'pairwise' ? pairwiseScreen : undefined}
          data-screen
          data-end={id === END_SCREEN || undefined}
          data-back={backOf(id)}
          aria-hidden
          className="h-svh snap-start snap-always"
          style={{ viewTimelineName: id === 'stats-table' ? '--card-stats' : id === 'pairwise' ? '--card-pairwise' : undefined }}
        />
      ))}
      <div data-stage className="absolute inset-0">
        <Recede by={statsScreen} timeline="--card-stats" ref={stage} scrolls className="sticky data-pin:top-0 z-0 h-svh overflow-clip [overflow-clip-margin:calc(12px*var(--k,1))] lg:[overflow-clip-margin:calc(16px*var(--k,1))] max-md:overflow-x-hidden max-md:overflow-y-auto">
          <div className={`@container ${BLOCK} ${WIDE} max-md:h-auto ${on && on !== 'race' ? '' : 'max-md:min-h-full'} max-md:pb-[var(--bar-h,0px)]`} style={WIDE_VARS}>
            <Activity mode={statsOn ? 'visible' : 'hidden'}>
            <StatsZoom>
            {replayBar}
            <div
              className={`relative grid gap-s3 grid-cols-1 md:h-(--block-h) md:grid-cols-[minmax(0,1fr)_var(--mu-col)] md:grid-rows-[var(--row1)_var(--row2)] ${on ? 'max-md:h-(--focus-h) max-md:overflow-hidden' : ''}`}
              style={{
                '--focus-h': on === 'race' && raceFit ? `${raceFit}px` : PHONE_BOX,
                '--mu-h': `calc(max(${27 * muField.length + 2}px, 100cqw - ${32 + NAMES}px) + ${MU_V}px)`,
              } as React.CSSProperties}
            >
              <Panel id="race-panel" title="Trends" away={{ y: -1 }} className="row-start-1 md:col-span-2" aside={lead} blank={blank} {...tile('race')}>
                {ready ? (
                  <CumulativeChart race mini={!zoomed} bigBlind={bigBlind} models={field} everyone={models} timeline={tl} />
                ) : message}
              </Panel>

              <Panel
                id="stats-panel"
                title="Profiles"
                away={{ x: -1 }}
                className="row-start-2 md:col-start-1"
                extra={on === 'stats-table' && <div className={`${ASIDE} added`}>{lead}</div>}
                blank={blank}
                {...tile('stats-table')}
              >
                {statsBody(on === 'stats-table', snap)}
              </Panel>

              <Panel
                id="pairwise-panel"
                title="Matchups"
                away={{ x: 1 }}
                className="row-start-3 md:row-start-2 md:col-start-2 max-md:h-(--mu-h)"
                extra={on === 'pairwise' && <div className={`${ASIDE} added`}>{muAside}</div>}
                blank={blank}
                {...tile('pairwise')}
              >
                {pairwiseBody(on === 'pairwise', on === 'pairwise' ? muKey : muMain, snap)}
              </Panel>
            </div>
            </StatsZoom>
            <AboutCue />
            </Activity>
          </div>
        </Recede>

        <AboutWideScreen />

        <div className="h-svh" aria-hidden />

        <Card id="stats-card" title="Profiles" head={replayBar} aside={lead} by={pairwiseScreen} timeline="--card-pairwise" ref={statsCard} z="z-10" blank={blank || !cards}>
          {cards && statsBody(true)}
        </Card>

        <Card id="pairwise-card" title="Matchups" head={replayBar} aside={muAside} z="z-20" blank={blank || !cards} both>
          {cards && pairwiseBody(true, muKey)}
        </Card>
      </div>
    </div>
  );
}

const FADE_MS = OUT.duration * 1000;
const FADE_IN_MS = 380;
const PAUSE_MS = 120;
const SETTLE_MS = 50;
const REPLAY_BAR_H = '28px';
const PHONE_BOX = 'calc(100svh - var(--spacing-bar) * var(--k, 1) - var(--top) - var(--below) - var(--bar-h, 0px))';

const useNativeTimeline = () =>
  useSyncExternalStore(noSub, () => CSS.supports('animation-timeline: view()') && CSS.supports('timeline-scope: --a'), () => true);

export function Recede({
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

export function Card({
  id,
  title,
  aside,
  by,
  timeline,
  ref,
  z,
  blank = false,
  both = false,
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
  blank?: boolean;
  both?: boolean;
  children: React.ReactNode;
}) {
  const [chrome, size, attrs] = useRememberedBox<HTMLDivElement>(id, !blank, 'h');
  return (
    <section ref={ref} id={id} tabIndex={-1} aria-label={typeof title === 'string' ? `${title} card` : undefined} aria-labelledby={typeof title === 'string' ? undefined : `${id}-title`} className={`sticky top-0 h-svh outline-none ${z}`}>
      <Recede by={by} timeline={timeline} className="h-full">
        <div className={`@container ${BLOCK} ${WIDE}`} style={WIDE_VARS}>
          <StatsZoom>
          {head}
          <div className="relative h-full md:h-(--block-h)">
          <div ref={chrome} {...attrs} className={`${CARD} absolute inset-x-0 inset-y-0 mx-auto mb-auto max-h-full ${blank ? '[&>*]:invisible' : ''}`} style={{ boxShadow: CARD_SHADOW, ...size }}>
            <div className={HEADER}>
              <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>{title}</h2>
              {aside && <div className={`${ASIDE} added`}>{aside}</div>}
            </div>
            <motion.div layoutScroll className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 ${both ? 'overflow-auto' : 'overflow-y-auto overflow-x-hidden'}`}>{children}</motion.div>
          </div>
          </div>
          </StatsZoom>
          <AboutCue />
        </div>
      </Recede>
    </section>
  );
}

export function AboutCue() {
  return (
    <div className="shrink-0 flex justify-center mt-[calc(var(--cue-gap)*var(--k,1)/var(--sz,1))] max-md:mt-s3">
      <button onClick={() => pageBy(1)} data-pill data-about-next className={`${NEXT_BUTTON} ${PILL_MIN} md:[zoom:calc(var(--k,1)/var(--sz,1))]`} style={NEXT_STYLE}>
        About <ArrowDown size={CONTROL.lg.icon} weight="bold" aria-hidden />
      </button>
    </div>
  );
}
