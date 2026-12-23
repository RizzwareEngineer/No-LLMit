'use client';

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AboutPhoneScreen } from '@/components/about/screens';
import { CARD, CARD_SHADOW, HEADER, TITLE, currentScreen, setScreen } from '@/components/Section';
import CumulativeChart from '@/components/CumulativeChart';
import { TABLE_VIEW, type TableView } from '@/components/StatsTable';
import HeadToHead from '@/components/HeadToHead';
import { StatsMessage } from '@/components/StatsPanel';
import { matchupField, seatedModels } from '@/lib/stats';
import { WINDOW } from '@/lib/statsScreens';
import { syncAttrs, useTimeline } from '@/lib/timeline';
import { timelineRefresh } from '@/lib/replay';
import { StatsReplayBar } from '@/components/ReplayBar';
import { useGate } from '@/lib/screenGate';
import { isPhone, onLayoutChange } from '@/lib/layout';
import { MUTED, TEXT } from '@/lib/tokens';
import { ASIDE, AtHand, BLOCK_VARS, Definition, Leader, SyncedProfiles, leaderAt, type StatsProps, useTableChoice, useTimelineAsk } from '@/components/stats/shared';
import { WideStats } from '@/components/stats/WideStats';

export default memo(function StatsSections(props: StatsProps) {
  return useSyncExternalStore(onLayoutChange, isPhone, () => false) ? <PhoneStats {...props} /> : <WideStats {...props} />;
});

const LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_100svh]';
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
  const { key: muTable, models: muModels, at: muAt, choice } = useTableChoice(data, tables);
  const profView = useState<TableView>(TABLE_VIEW);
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
  }, []);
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
  }, [data, muTable]);
  const card = (id: string, title: string, aside: React.ReactNode, body: React.ReactNode, cls = '') => (
    <div id={id} aria-labelledby={`${id}-title`} className="flex-1 min-h-0 flex flex-col">
    <div className={`${CARD} relative flex-1 ${blank ? '[&>*]:invisible' : ''} ${cls}`} style={{ boxShadow: CARD_SHADOW }}>
      <div className={HEADER}>
        <div className="flex items-center gap-s1 min-w-0">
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
      <section id="race" data-screen aria-label="Trends" className={WINDOW}>
        <div id="stats" aria-hidden className="absolute top-0" />
        {phoneBar}
        {card('race-panel', 'Trends', ready && <Leader tl={tl} models={field} />, ready ? (
          <CumulativeChart race compact bigBlind={bigBlind} models={field} everyone={models} timeline={tl} />
        ) : message)}
      </section>
      <section id="stats-table" data-screen aria-label="Profiles" className={WINDOW}>
        {phoneBar}
        {card('stats-panel', 'Profiles', ready && <Leader tl={tl} models={field} />, !ready ? message : (
          <>
            {data.partial && <Definition>All-in EV still computing…</Definition>}
            <SyncedProfiles tl={tl} models={models} seated={seated} view={profView} />
          </>
        ))}
      </section>
      <section id="pairwise" data-screen aria-label="Matchups" className={WINDOW}>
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
      </section>
      <AboutPhoneScreen className={LAZY} />
    </div>
  );
}
