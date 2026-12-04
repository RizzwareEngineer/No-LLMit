'use client';

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AboutPhoneScreen } from '@/components/about/screens';
import { CaretLeft } from '@phosphor-icons/react';
import { CARD, CARD_SHADOW, HEADER, OPEN, TITLE, backToOverview, currentScreen, openPart, setScreen, takePart } from '@/components/Section';
import Fit from '@/components/Fit';
import CumulativeChart from '@/components/CumulativeChart';
import { MINI_CHROME, TABLE_VIEW, type TableView } from '@/components/StatsTable';
import HeadToHead from '@/components/HeadToHead';
import { StatsMessage } from '@/components/StatsPanel';
import { ModelStats, matchupField, seatedModels } from '@/lib/stats';
import { remember, remembered } from '@/lib/boxes';
import { WINDOW } from '@/lib/statsScreens';
import { type AtTable, Timeline, syncAttrs, useTimeline } from '@/lib/timeline';
import { timelineRefresh } from '@/lib/replay';
import { StatsReplayBar } from '@/components/ReplayBar';
import { useGate } from '@/lib/screenGate';
import { isPhone, onLayoutChange } from '@/lib/layout';
import { useDraftA } from '@/lib/visible';
import { MUTED, TEXT } from '@/lib/tokens';
import { Leader, leaderAt } from '@/components/stats/Leader';
import { Definition } from '@/components/stats/Definition';
import { type StatsProps, useTableChoice, useTimelineAsk } from '@/components/stats/choice';
import { AtHand, SyncedProfiles } from '@/components/stats/synced';
import { ASIDE, BLOCK_VARS } from '@/components/stats/block';
import { WideStats } from '@/components/stats/WideStats';

export default memo(function StatsSections(props: StatsProps) {
  return useSyncExternalStore(onLayoutChange, isPhone, () => false) ? <PhoneStats {...props} /> : <WideStats {...props} />;
});

const LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_100svh]';
const PARTS = { race: 'race-panel', 'stats-table': 'stats-panel', pairwise: 'pairwise-card' } as const;
type Part = keyof typeof PARTS;
const LAZY_BODY = '[content-visibility:auto] [contain-intrinsic-size:auto_0px]';
function PhoneStats({ stats: data, error, tables }: StatsProps) {
  const ready = !!data;
  const blank = !ready && !error;
  const message = <StatsMessage error={error} />;
  const models = ready ? data.models : [];
  const seated = data?.seated;
  const field = useMemo(() => seatedModels(data?.models ?? [], seated), [data, seated]);
  const muField = useMemo(() => matchupField(data?.models ?? [], seated), [data, seated]);
  const bigBlind = data?.scope.big_blind ?? 10;
  const hands = data?.scope.hands;
  const room = useRef<HTMLDivElement>(null);
  const fetched = useTimeline(useTimelineAsk(timelineRefresh(hands), useGate(room, false), true));
  const tl = useMemo(() => (fetched && hands !== undefined && hands > fetched.hands ? { ...fetched, hands } : fetched), [fetched, hands]);
  const { key: muTable, models: muModels, at: muAt, choice, main: muMain, mainAt: muMainAt, lineups: muLineups } = useTableChoice(data, tables);
  const muTile = useMemo(() => matchupField(muLineups.get(muMain) ?? [], seated), [muLineups, muMain, seated]);
  const profView = useState<TableView>(TABLE_VIEW);
  const draftA = useDraftA();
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
  const phoneBar = <StatsReplayBar tl={tl} phone />;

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
  }, [data, muTable, open]);
  const card = (id: string, title: string, aside: React.ReactNode, body: React.ReactNode, cls = '') => (
    <div id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="flex-1 min-h-0 flex flex-col outline-none">
    <div className={`${CARD} relative flex-1 ${blank ? '[&>*]:invisible' : ''} ${cls}`} style={{ boxShadow: CARD_SHADOW }}>
      <div className={HEADER}>
        <div className="flex items-center gap-s1 min-w-0">
          {draftA && <button type="button" onClick={backToOverview} aria-label="Back to the stats" className="relative -ml-s2 size-8 shrink-0 flex items-center justify-center rounded before:absolute before:-inset-1.5 before:content-[''] [-webkit-tap-highlight-color:transparent] active:bg-black/[0.05]"><CaretLeft size={20} weight="bold" style={{ color: TEXT }} aria-hidden /></button>}
          <h2 id={`${id}-title`} className={TITLE} style={{ color: TEXT }}>{title}</h2>
        </div>
        {aside && <div className={ASIDE}>{aside}</div>}
      </div>
      <div className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-auto ${LAZY_BODY}`}>{body}</div>
    </div>
    </div>
  );
  return (
    <div ref={room} className="stats-room relative w-full" style={{ ...BLOCK_VARS, '--card-m-phone': `min(100cqw - 36px, clamp(${26 * Math.max(1, muField.length)}px, max(100svh, var(--win-min, 0px)) - var(--top-h) - 8px - var(--bar-h, 0px) - 8px - 32px - 104px - 28px - 116px, ${40 * Math.max(1, muField.length)}px))` } as React.CSSProperties}>
      {draftA && !open && (
        <section id="stats" data-screen aria-label="Stats" className={WINDOW}>
          <MacOverview ready={ready} blank={blank} message={message} tl={tl} models={models} field={field} muField={muField} muTile={muTile} muAt={muMainAt} seated={seated} bigBlind={bigBlind} profView={profView} />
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
            {data.partial && <Definition>All-in EV still computing…</Definition>}
            <SyncedProfiles tl={tl} models={models} seated={seated} view={profView} />
          </>
        ))}
      </section>}
      {shown('pairwise') && <section id="pairwise" data-screen aria-label="Matchups" className={WINDOW}>
        {phoneBar}
        {card('pairwise-card', 'Matchups', ready && (
          <>
            <div className="flex flex-wrap min-w-0 items-center gap-x-s2 gap-y-s1 text-body" style={{ color: MUTED }}>
              <span className="shrink-0">Table</span>
              {choice}
            </div>
            <Leader tl={tl} models={muModels} at={muAt} />
          </>
        ), !ready ? message : (
          <AtHand tl={tl} models={muModels} at={muAt}>
            {(ms, hand) => (
              <div {...syncAttrs(tl, hand)} data-mu-table={muTable} className="contents">
                <HeadToHead key={muTable} models={ms} bigBlind={bigBlind} fitTo={muField.map(m => m.name)} leader={leaderAt(tl, ms, hand, muAt)?.m.name} phone />
              </div>
            )}
          </AtHand>
        ), '[&_.panel-scroll]:[container-type:inline-size]')}
      </section>}
      <AboutPhoneScreen className={LAZY} />
    </div>
  );
}

const MAC = { w: 1218, rows: 797 };
function MacOverview({ ready, blank, message, tl, models, field, muField, muTile, muAt, seated, bigBlind, profView }: { ready: boolean; blank: boolean; message: React.ReactNode; tl: Timeline | null; models: ModelStats[]; field: ModelStats[]; muField: ModelStats[]; muTile: ModelStats[]; muAt?: AtTable; seated?: string[]; bigBlind: number; profView: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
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
  }, [ready, models, muField]);
  const seatedNames = useMemo(() => muField.map(m => m.name), [muField]);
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
          <div className="relative flex items-center gap-s4 min-w-0">{aside}{OPEN}</div>
        </div>
        <div className="panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-hidden">{body}</div>
      </section>
    </div>
  );
  return (
    <div data-mac-overview className="flex-1 min-h-0 flex flex-col justify-center">
      <Fit w={MAC.w} contain>
        <div ref={room} className="@container" style={{ ...BLOCK_VARS, '--block-w': `${MAC.w}px`, '--rows': `${MAC.rows}px` } as React.CSSProperties}>
          <div className="relative grid gap-s3 h-(--block-h) grid-cols-[minmax(0,1fr)_var(--mu-col)] grid-rows-[var(--row1)_var(--row2)]">
            {tile('race', 'Trends', 'col-span-2', ready ? <CumulativeChart race mini bigBlind={bigBlind} models={field} everyone={models} timeline={tl} /> : message, ready && <Leader tl={tl} models={field} />)}
            {tile('stats-table', 'Profiles', 'row-start-2 col-start-1', ready ? <SyncedProfiles tl={tl} models={models} seated={seated} mini view={profView} /> : message)}
            {tile('pairwise', 'Matchups', 'row-start-2 col-start-2', ready ? (
              <AtHand tl={tl} models={muTile} at={muAt}>
                {(ms, hand) => (
                  <div {...syncAttrs(tl, hand)} className="contents">
                    <HeadToHead models={ms} bigBlind={bigBlind} mini fitTo={seatedNames} leader={leaderAt(tl, ms, hand, muAt)?.m.name} />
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
