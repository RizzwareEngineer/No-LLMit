'use client';

import { Activity, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown } from '@phosphor-icons/react';
import { AboutWideScreen } from '@/components/about/screens';
import Panel, { GLIDE_MS, NEXT_BUTTON, NEXT_STYLE, OUT, PILL_MIN, StatsZoom, backToOverview, currentScreen, hold, pageBy, pageTo, setScreen, stopPaging } from '@/components/Section';
import CumulativeChart, { LEGEND_H } from '@/components/CumulativeChart';
import { MINI_CHROME, TABLE_VIEW, type TableView } from '@/components/StatsTable';
import HeadToHead, { MatrixFade, NAMES } from '@/components/HeadToHead';
import { StatsMessage } from '@/components/StatsPanel';
import { ALL_TABLES, matchupField, seatedModels } from '@/lib/stats';
import { remember, remembered } from '@/lib/boxes';
import { END_SCREEN, type Tile, backOf, isTile } from '@/lib/statsScreens';
import { syncAttrs, useTimeline } from '@/lib/timeline';
import { timelineRefresh } from '@/lib/replay';
import { StatsReplayBar } from '@/components/ReplayBar';
import { useGate } from '@/lib/screenGate';
import { prefersReducedMotion } from '@/lib/layout';
import { CONTROL } from '@/lib/controls';
import { MUTED } from '@/lib/tokens';
import { ASIDE, AtHand, BLOCK, Leader, MU_V, SyncedProfiles, WIDE, WIDE_VARS, leaderAt, type StatsProps, useTableChoice, useTimelineAsk } from '@/components/stats/shared';

const PANELS: Record<Tile, string> = { race: 'race-panel', 'stats-table': 'stats-panel', pairwise: 'pairwise-panel' };

export function WideStats({ stats: data, error, tables }: StatsProps) {
  const [{ on, lift, landed }, setTiles] = useState<{ on: Tile | null; lift: Tile | null; landed: boolean }>({ on: null, lift: null, landed: false });
  const open = useRef<Tile | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const statsOn = useGate(stage, true, 1);
  const statsSeen = useGate(stage, false);
  if (on && !statsSeen) setTiles(s => ({ ...s, on: null }));
  useLayoutEffect(() => { open.current = on; }, [on]);
  const ready = !!data;
  const blank = !ready && !error;
  const [raceFit, setRaceFit] = useState<number>();
  const zoomed = on === 'race';
  useLayoutEffect(() => {
    const sec = document.getElementById('race-panel');
    const tile = sec?.parentElement;
    if (!sec || !tile) return;
    const fit = () => {
      const root = sec.querySelector('.panel-scroll')?.lastElementChild;
      const kids = root ? [...root.children] as HTMLElement[] : [];
      const box = kids.reduce<HTMLElement | null>((a, c) => (!a || c.offsetHeight > a.offsetHeight ? c : a), null);
      const keep = (h: number) => (f: number | undefined) => (f !== undefined && Math.abs(f - h) < 1 ? f : h);
      const bar = zoomed && root && box ? root.clientHeight - box.offsetHeight : (remembered('race-bar')?.[1] ?? 64 + 8);
      if (zoomed && root && box) remember('race-bar', 0, bar);
      setRaceFit(keep(Math.ceil(tile.offsetHeight + bar + LEGEND_H)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(tile);
    ro.observe(sec);
    if (sec.firstElementChild) ro.observe(sec.firstElementChild);
    [...(sec.querySelector('.panel-scroll')?.lastElementChild?.children ?? [])].forEach(k => ro.observe(k));
    return () => ro.disconnect();
  }, [zoomed, ready]);

  const room = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (on) return;
    let live = true;
    const measure = () => {
      if (!live) return;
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
    return () => { live = false; };
  }, [ready, data, statsOn, on]);

  useEffect(() => {
    let target: string | null = null;
    const show = (id: string) => {
      target = null;
      setScreen(id === 'stats' ? open.current ?? id : id);
      stage.current?.toggleAttribute('inert', id === END_SCREEN);
    };
    const io = new IntersectionObserver(
      entries => entries.forEach(e => { if (e.isIntersecting && (target === null || e.target.id === target)) show(e.target.id); }),
      { rootMargin: '-50% 0px -50% 0px' },
    );
    const screens = document.querySelectorAll('[data-screen]');
    screens.forEach(el => io.observe(el));
    const onScreen = (e: Event) => { target = (e as CustomEvent<string>).detail; };
    const middle = () => [...screens].find(s => { const r = s.getBoundingClientRect(); return r.top <= innerHeight / 2 && r.bottom > innerHeight / 2; });
    const onEnd = () => { if (target !== null) show(middle()?.id ?? target); };

    const mark = (name: string, on: boolean, value = '') => (on ? room.current?.setAttribute(name, value) : room.current?.removeAttribute(name));
    const later = (ms: number) => new Promise<void>(r => (ms > 0 ? setTimeout(r, ms) : r()));
    const frames = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const grown = (panel: string, ms: number) => new Promise<void>(r => {
      const ended = (e: Event) => { if ((e as CustomEvent<string>).detail === panel) done(); };
      const done = () => { clearTimeout(timer); window.removeEventListener('glideend', ended); r(); };
      const timer = setTimeout(done, ms);
      window.addEventListener('glideend', ended);
    });
    const toTop = (el: Element | null) => new Promise<void>(r => {
      if (!el || prefersReducedMotion() || (!el.scrollTop && !el.scrollLeft)) return r();
      const y0 = el.scrollTop, x0 = el.scrollLeft;
      const n = Math.min(20, Math.max(8, Math.ceil((Math.max(y0, x0) * Math.PI) / 40)));
      let k = 0;
      const step = () => {
        const left = 1 - (1 - Math.cos((Math.PI * ++k) / n)) / 2;
        el.scrollTo({ top: Math.round(y0 * left), left: Math.round(x0 * left), behavior: 'instant' });
        if (k < n) requestAnimationFrame(step); else r();
      };
      requestAnimationFrame(step);
    });
    let last = [NaN, NaN], rest: number[] | null = null;
    const moved = (e: PointerEvent) => {
      last = [e.clientX, e.clientY];
      if (rest && (e.clientX !== rest[0] || e.clientY !== rest[1])) { rest = null; mark('data-still', false); }
    };
    const move = async (to: Tile | null) => {
      const tile = to ?? open.current;
      if (!tile || (to && open.current) || room.current?.hasAttribute('data-glide')) return;
      const g = prefersReducedMotion() ? 0 : GLIDE_MS, late = g && g + 1500;
      hold(late + 1000);
      mark('data-glide', true, to ?? 'overview');
      mark('data-bare', true);
      if (tile !== 'race') { rest = last; mark('data-still', true); }
      const panel = document.getElementById(PANELS[tile]);
      panel?.focus({ preventScroll: true });
      setScreen(to ?? 'stats');
      pageTo('stats');
      if (to) {
        setTiles({ on: to, lift: to, landed: false });
        await grown(PANELS[to], late);
        setTiles(s => ({ ...s, landed: true }));
        mark('data-bare', false);
        await later(g && FADE_IN_MS);
      } else {
        await Promise.all([toTop(panel?.querySelector('.panel-scroll') ?? null), later(g && FADE_MS)]);
        await frames();
        setTiles(s => ({ ...s, on: null }));
        await later(g + SETTLE_MS);
        mark('data-bare', false);
      }
      mark('data-glide', false);
      stopPaging();
      target = null;
      hold(0);
    };
    const back = () => { if (isTile(currentScreen())) move(null); };
    const onOpen = (e: Event) => { move((e as CustomEvent<Tile>).detail); };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]') && back();
    window.addEventListener('screenchange', onScreen);
    window.addEventListener('scrollend', onEnd);
    window.addEventListener('overview', back);
    window.addEventListener('tileopen', onOpen);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointermove', moved, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('screenchange', onScreen);
      window.removeEventListener('scrollend', onEnd);
      window.removeEventListener('overview', back);
      window.removeEventListener('tileopen', onOpen);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointermove', moved);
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
  const statsBody = (card: boolean) => !ready ? message : (
    <SyncedProfiles tl={tl} models={models} seated={seated} mini={!card} view={profView} />
  );
  const seatedNames = useMemo(() => muField.map(m => m.name), [muField]);
  const pairwiseBody = (card: boolean, key: string) => !ready ? message : (
    <MatrixFade value={key} glides={muGlides} snap={!card} render={k => {
      const at = muAts.get(k);
      return (
        <AtHand tl={tl} models={card ? muLineups.get(k) ?? [] : muTile} at={at}>
          {(ms, hand) => (
            <div {...syncAttrs(tl, hand)} data-mu-table={k} className="contents">
              <HeadToHead models={ms} bigBlind={bigBlind} mini={!card} fitTo={seatedNames} leader={leaderAt(tl, ms, hand, at)?.m.name} square={card && !!at} table={k} />
            </div>
          )}
        </AtHand>
      );
    }} />
  );
  const swallow = (e: React.MouseEvent) => {
    if (!room.current?.hasAttribute('data-bare')) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const tile = (t: Tile) => ({
    focused: on === t,
    covered: on !== null && on !== t,
    lifted: lift === t,
    landed,
    onOpen: () => window.dispatchEvent(new CustomEvent('tileopen', { detail: t })),
  });

  return (
    <div
      ref={room}
      className="stats-room relative isolate w-full"
      style={{ '--rb': REPLAY_BAR_H } as React.CSSProperties}
      onClick={e => !(e.target as Element).closest('.card-chrome, [data-stats-replay-bar]') && backToOverview()}
    >
      <div ref={stage} id="stats" data-screen data-back={backOf(on ?? 'stats')} className="relative h-svh snap-start snap-always overflow-clip [overflow-clip-margin:calc(12px*var(--k,1))] lg:[overflow-clip-margin:calc(16px*var(--k,1))]">
        <div className={`@container ${BLOCK} ${WIDE} max-md:h-auto ${on && on !== 'race' ? '' : 'max-md:min-h-full'} max-md:pb-[var(--bar-h,0px)]`} style={WIDE_VARS}>
          <Activity mode={statsOn ? 'visible' : 'hidden'}>
          <StatsZoom>
          {replayBar}
          <div
            onMouseDownCapture={swallow}
            onClickCapture={swallow}
            className={`relative grid gap-s3 grid-cols-1 md:h-(--block-h) md:grid-cols-[minmax(0,1fr)_var(--mu-col)] md:grid-rows-[var(--row1)_var(--row2)] ${on ? 'max-md:h-(--focus-h) max-md:overflow-hidden' : ''}`}
            style={{
              '--focus-h': on === 'race' && raceFit ? `${raceFit}px` : PHONE_BOX,
              '--mu-h': `calc(max(${27 * muField.length + 2}px, 100cqw - ${32 + NAMES}px) + ${MU_V}px)`,
            } as React.CSSProperties}
          >
            <Panel id="race-panel" title="Trends" away={{ y: -1 }} className="row-start-1 md:col-span-2" aside={lead} blank={blank} {...tile('race')}>
              {ready ? (
                <CumulativeChart mini={!zoomed} bigBlind={bigBlind} models={field} everyone={models} timeline={tl} />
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
              {statsBody(on === 'stats-table')}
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
              {pairwiseBody(on === 'pairwise', on === 'pairwise' ? muKey : muMain)}
            </Panel>
          </div>
          </StatsZoom>
          <AboutCue />
          </Activity>
        </div>
      </div>

      <div id={END_SCREEN} data-screen data-end className="snap-start snap-always">
        <AboutWideScreen />
      </div>
    </div>
  );
}

const FADE_MS = OUT.duration * 1000;
const FADE_IN_MS = 380;
const SETTLE_MS = 50;
const REPLAY_BAR_H = '28px';
const PHONE_BOX = 'calc(100svh - var(--spacing-bar) * var(--k, 1) - var(--top) - var(--below) - var(--bar-h, 0px))';

function AboutCue() {
  return (
    <div className="shrink-0 flex justify-center mt-[calc(var(--cue-gap)*var(--k,1)/var(--sz,1))] max-md:mt-s3">
      <button onClick={() => pageBy(1)} data-pill data-about-next className={`${NEXT_BUTTON} ${PILL_MIN} md:[zoom:calc(var(--k,1)/var(--sz,1))]`} style={NEXT_STYLE}>
        About <ArrowDown size={CONTROL.lg.icon} weight="bold" aria-hidden />
      </button>
    </div>
  );
}
