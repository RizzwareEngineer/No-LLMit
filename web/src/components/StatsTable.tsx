'use client';

import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, type Transition } from 'motion/react';
import { CaretDown, CaretUp, CaretUpDown, Warning } from '@phosphor-icons/react';
import { InfoButton, Tip, useTip } from '@/components/ui';
import LLMLogo from '@/components/LLMLogo';
import NameForm from '@/components/NameForm';
import { isPhone } from '@/lib/layout';
import { TYPE } from '@/lib/type';
import { GLIDE, GLIDE_MS, NONE } from '@/components/Section';
import { dashRows } from '@/lib/profileRows';
import { tileColumns } from '@/lib/tileColumns';
import { modelButton } from '@/lib/modelView';
import { DEFAULT_PROFILE_SORT, PROFILE_VALUES, ariaSortOf, nextProfileSort, sortProfiles } from '@/lib/sorting';
import { BLUE, MIN_HANDS, MUTED, ModelStats, STAT_DEFINITIONS, DASH, TEXT, ciTitle, netColor, pct, signedBrief, rosterGroups, NOT_SEATED, NOT_SEATED_HINT } from '@/lib/stats';

interface Column {
  key: keyof typeof STAT_DEFINITIONS;
  label: string;
  value: (m: ModelStats) => number | null;
  render: (m: ModelStats) => React.ReactNode;
  extremes?: boolean;
}

const BB100: Column = { key: 'bb100', label: 'bb/100', value: PROFILE_VALUES.bb100, render: () => null };
export const missPct = (m: ModelStats) => (m.miss_rate == null ? DASH : `${(m.miss_rate * 100).toFixed(1)}%`);

export const SLIDE = { duration: 0.6 } as const;

function Glides({ at, move, children }: { at: string | boolean; move: Transition; children: React.ReactNode }) {
  return <motion.span layout="position" layoutDependency={at} transition={move} className="inline-block max-w-full align-middle">{children}</motion.span>;
}

const GROUPS: { label: string; columns: Column[] }[] = [
  {
    label: 'Results',
    columns: [
      { key: 'hands', label: 'Hands', value: PROFILE_VALUES.hands, render: m => m.hands.toLocaleString('en-US') },
      BB100,
      { key: 'aiev_bb100', label: 'All-in EV', value: PROFILE_VALUES.aiev_bb100, render: m => (m.aiev_bb100 === null ? DASH : signedBrief(m.aiev_bb100)) },
    ],
  },
  {
    label: 'Preflop',
    columns: [
      { key: 'vpip', extremes: true, label: 'VPIP', value: PROFILE_VALUES.vpip, render: m => pct(m.vpip) },
      { key: 'pfr', extremes: true, label: 'PFR', value: PROFILE_VALUES.pfr, render: m => pct(m.pfr) },
      { key: 'three_bet', label: '3-bet', value: PROFILE_VALUES.three_bet, render: m => pct(m.three_bet) },
    ],
  },
  {
    label: 'Postflop',
    columns: [
      { key: 'af', extremes: true, label: 'AF', value: PROFILE_VALUES.af, render: m => m.af?.toFixed(1) ?? DASH },
      { key: 'cbet', label: 'C-bet', value: PROFILE_VALUES.cbet, render: m => pct(m.cbet) },
      { key: 'fold_to_cbet', label: 'Fold to c-bet', value: PROFILE_VALUES.fold_to_cbet, render: m => pct(m.fold_to_cbet) },
      { key: 'wtsd', label: 'WTSD', value: PROFILE_VALUES.wtsd, render: m => pct(m.wtsd) },
      { key: 'wsd', label: 'W$SD', value: PROFILE_VALUES.wsd, render: m => pct(m.wsd) },
    ],
  },
  {
    label: 'Mistakes',
    columns: [
      { key: 'fold_when_check_free', label: 'Fold when check free', value: PROFILE_VALUES.fold_when_check_free, render: m => pct(m.fold_when_check_free) },
      { key: 'miss_rate', label: 'Misses', value: PROFILE_VALUES.miss_rate, render: m => missPct(m) },
    ],
  },
];
const COLUMNS = GROUPS.flatMap(g => g.columns);
const MINI = [{ label: 'Core', columns: tileColumns(COLUMNS) }];
export const MINI_CHROME = 24 + 16 + 244 + 32;

function HeaderCell({ col, sort, onSort, className, mini, move }: { col: { key: string; label: string }; sort: { key: string; desc: boolean }; onSort?: () => void; className: string; mini: boolean; move: Transition }) {
  const tip = useTip();
  const active = sort.key === col.key;
  const mark = { size: 12, className: 'inline ml-s1 align-[-1px]', 'aria-hidden': true } as const;
  const all = col.label.split(' '), half = Math.ceil(all.length / 2);
  const words = all.length > 2 ? [all.slice(0, half).join(' '), all.slice(half).join(' ')] : all;
  const label = (
    <>
      {onSort && (
        <button onClick={onSort} className="hover:underline text-right">
          {words.map((w, i) => (
            <Fragment key={i}>
              {i > 0 && ' '}
              <span className="whitespace-nowrap">
                {w}
                {i === words.length - 1 && (active ? (sort.desc ? <CaretDown {...mark} weight="bold" /> : <CaretUp {...mark} weight="bold" />) : <CaretUpDown {...mark} className={`${mark.className} opacity-40`} />)}
              </span>
            </Fragment>
          ))}
        </button>
      )}{' '}
      <InfoButton tip={tip} label={`What ${col.label} means`} />
    </>
  );
  return (
    <th
      scope="col"
      aria-sort={ariaSortOf(sort, col.key, !!onSort)}
      className={`${className} font-semibold text-right align-bottom leading-tight max-md:whitespace-nowrap`}
      style={{ color: active ? TEXT : MUTED }}
      {...(mini ? {} : tip.hover)}
    >
      <Glides at={mini} move={move}>{mini ? col.label : label}</Glides>
      {!mini && (
        <Tip tip={tip} className="right-0 top-full mt-s1 w-56 whitespace-normal">
          {STAT_DEFINITIONS[col.key]}
        </Tip>
      )}
    </th>
  );
}

export type TableView = { sort: { key: string; desc: boolean }; everyone: boolean; picked: Set<string> };
export const TABLE_VIEW: TableView = { sort: DEFAULT_PROFILE_SORT, everyone: false, picked: new Set() };
export default memo(function StatsTable({ models, seated, pending = [], mini = false, snap = false, view }: { models: ModelStats[]; seated?: string[]; pending?: string[]; mini?: boolean; snap?: boolean; view: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const [shared, setView] = view;
  const { sort, everyone, picked } = mini ? TABLE_VIEW : shared;
  const setSort = (f: (s: TableView['sort']) => TableView['sort']) => setView(v => ({ ...v, sort: f(v.sort) }));
  const setEveryone = (f: (e: boolean) => boolean) => setView(v => ({ ...v, everyone: f(v.everyone) }));
  const setPicked = (p: Set<string>) => setView(v => ({ ...v, picked: p }));
  const isolate = (name: string) => setView(v => { const n = new Set(v.picked); if (!n.delete(name)) n.add(name); return { ...v, picked: n }; });
  const sorted = sortProfiles(models, sort);
  const toggleSort = (c: Column) => setSort(s => nextProfileSort(s, c.key));
  const groups = rosterGroups(models, seated);
  const noHands = dashRows(groups.noHands, pending, seated, everyone && !mini);
  const unseated = groups.unseated.filter(name => !pending.includes(name));
  const atTable = seated ? sorted.filter(m => seated.includes(m.name)) : sorted;
  const rest = seated ? sorted.filter(m => !seated.includes(m.name)) : [];
  const more = rest.length + unseated.length;
  const toggle = 'text-body font-semibold hover:underline';

  return (
    <div data-prof-body={mini ? undefined : ''} className={`flex-1 min-h-0 flex flex-col ${mini ? '' : 'adds md:justify-center-safe'}`}>
      <div className={`@container relative min-w-0 ${mini ? '' : 'max-md:overflow-x-auto max-md:flex-1'}`}>
        <Grid groups={mini ? MINI : GROUPS} rows={atTable} noHands={noHands} rest={everyone && !mini ? rest : []} waiting={!mini && (everyone || !seated) ? unseated : []} sort={sort} onSort={toggleSort} picked={picked} onPick={isolate} mini={mini} snap={snap} />
      </div>
      {!mini && <div className="add-in mt-s2 flex flex-wrap gap-x-s4 gap-y-s1">
        {seated && more > 0 && (
          <button onClick={() => setEveryone(v => !v)} aria-expanded={everyone} className={toggle} style={{ color: BLUE }}>
            {everyone ? 'Seated models only' : `All models (${more} more)`}
          </button>
        )}
        {picked.size > 0 && <button onClick={() => setPicked(new Set())} className={toggle} style={{ color: BLUE }}>Show all rows</button>}
      </div>}
    </div>
  );
});

function Bb100({ m }: { m: ModelStats }) {
  const ci = ciTitle(m);
  return (
    <span className="group/ci relative inline-block" style={{ color: netColor(m.bb100) }}>
      {signedBrief(m.bb100)}
      {ci && <span role="tooltip" className="pointer-events-none absolute right-0 top-full z-20 mt-s1 [tr:last-child_&]:top-auto [tr:last-child_&]:bottom-full [tr:last-child_&]:mt-0 [tr:last-child_&]:mb-s1 hidden whitespace-nowrap rounded bg-white px-s2 py-s1 text-body font-normal group-hover/ci:block" style={{ color: TEXT, boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.2) 0px 3px 8px' }}>{ci}</span>}
    </span>
  );
}

const nameFit = (mini: boolean) => (mini ? '@max-2xs:sr-only max-w-[calc(100cqw-14rem)]' : '@max-md:max-w-[6.5rem]');
function Name({ open = false, name, mini = false, children }: { open?: boolean; name: string; mini?: boolean; children?: React.ReactNode }) {
  const inner = <><LLMLogo model={name} size={16} /><span translate="no" className={`truncate ${nameFit(mini)}`}>{mini ? name : <NameForm name={name} />}</span>{children}</>;
  return open
    ? <button {...modelButton(name)} className="flex w-full items-center gap-s2 min-w-0 text-left cursor-pointer hover:underline" style={{ color: TEXT }} title={name}>{inner}</button>
    : <span className="flex items-center gap-s2 min-w-0" style={{ color: TEXT }} title={name}>{inner}</span>;
}

const CARD_ROW = 40, CARD_ROW_MIN = 26, CARD_ROW_MAX = 48, CARD_ROW_TOP = 52, LEAD_UP = 50, LEAD_DOWN = 46;
type CardFit = { box: Element | null; ro: ResizeObserver | null; run: () => void; again: number };
function fitCardRows(t: HTMLTableElement | null, mini: boolean, at: CardFit) {
  const sc = t?.closest<HTMLElement>(isPhone() ? '#stats-panel .panel-scroll' : '#stats-card .panel-scroll'), card = sc?.parentElement, box = card?.parentElement;
  if (mini || !t || !sc || !card || !box) return;
  const fit = () => {
    const root = card.style;
    if (isPhone()) {
      root.removeProperty('--card-row');
      const wrap = t.parentElement, rows = t.querySelectorAll('tr.card-row').length;
      if (!wrap || !rows) return;
      const top = t.tBodies[0]?.rows[0]?.getBoundingClientRect().top ?? 0, room = Math.floor((Math.min(wrap.clientHeight, wrap.getBoundingClientRect().height) - (t.tHead?.getBoundingClientRect().height ?? 0)) * 2) / 2;
      let used = 0, k = 0, other = 0, prev = top;
      for (const r of [...t.tBodies].flatMap(b => [...b.rows])) {
        const b = r.getBoundingClientRect(), gap = Math.max(0, b.top - prev), card = r.classList.contains('card-row'), h = gap + (card ? CARD_ROW : b.height);
        prev = b.bottom;
        if (used + h > room + 0.5) break;
        used += h;
        if (card) { k++; other += gap; } else other += h;
      }
      k = Math.max(1, k);
      const avail = room - other;
      const per = rows > k ? avail / k : Math.min(avail / k, CARD_ROW_MAX);
      if (root.getPropertyValue('--phone-row') !== `${per}px`) root.setProperty('--phone-row', `${per}px`);
      return;
    }
    root.removeProperty('--phone-row');
    const rows = [...t.querySelectorAll<HTMLElement>('tr.card-row')], z = t.currentCSSZoom ?? 1;
    const body = t.closest<HTMLElement>('[data-prof-body]');
    if (!rows.length || !body) return;
    const kids = [...body.children] as HTMLElement[];
    const free = (body.getBoundingClientRect().height - (kids.at(-1)!.getBoundingClientRect().bottom - kids[0].getBoundingClientRect().top)) / z;
    const now = rows.reduce((a, r) => a + r.getBoundingClientRect().height / z, 0);
    const other = Math.max(sc.scrollHeight, sc.clientHeight) - free - now, room = box.clientHeight - (card.offsetHeight - sc.clientHeight);
    const per = Math.floor(((room - other) / rows.length) * 10) / 10;
    const want = Math.max(CARD_ROW_MIN, Math.min(per, CARD_ROW_TOP));
    const was = root.cssText;
    if (root.getPropertyValue('--card-row') !== `${want}px`) root.setProperty('--card-row', `${want}px`);
    const cells = [...(t.tHead?.rows[t.tHead.rows.length - 1]?.cells ?? [])].slice(1);
    const pad = parseFloat(root.getPropertyValue('--col-pad')) || 0;
    t.style.width = 'max-content';
    const natural = t.getBoundingClientRect().width / z - pad * cells.length;
    t.style.removeProperty('width');
    const lead = root.getPropertyValue('--card-fs') === `${TYPE.lead}px`;
    const wide = (lead ? natural : (natural * TYPE.lead) / TYPE.body) < sc.clientWidth - 2;
    const fs = wide && (lead ? want >= LEAD_DOWN : want >= LEAD_UP) ? TYPE.lead : TYPE.body;
    if (root.getPropertyValue('--card-fs') !== `${fs}px`) root.setProperty('--card-fs', `${fs}px`);
    const even = Math.max(0, Math.floor(((sc.clientWidth - natural) / Math.max(1, cells.length)) * 10) / 10);
    if (even < pad || even - pad > 0.5) root.setProperty('--col-pad', `${even}px`);
    if (root.cssText === was) at.again = 0;
    else if (at.again++ < 4) requestAnimationFrame(() => at.run());
  };
  (at.run = fit)();
  if (at.box === box) return;
  if (at.box) at.ro?.unobserve(at.box);
  at.box = box;
  at.ro?.observe(box);
}

function useCardRowFit(table: React.RefObject<HTMLTableElement | null>, mini: boolean) {
  const fit = useRef<CardFit>({ box: null, ro: null, run: () => {}, again: 0 });
  useEffect(() => {
    const t = table.current, at = fit.current;
    if (mini || !t) return;
    const ro = new ResizeObserver(es => es.some(e => e.target === t) ? fitCardRows(t, mini, at) : at.run());
    at.ro = ro;
    ro.observe(t);
    if (at.box) ro.observe(at.box);
    return () => { ro.disconnect(); at.ro = null; at.box = null; };
  }, [table, mini]);
  return fit;
}

function Grid({
  groups,
  rows,
  noHands,
  rest,
  waiting,
  sort,
  onSort,
  picked,
  onPick,
  mini,
  snap,
}: {
  groups: typeof GROUPS;
  rows: ModelStats[];
  noHands: string[];
  rest: ModelStats[];
  waiting: string[];
  sort: { key: string; desc: boolean };
  onSort: (c: Column) => void;
  picked: Set<string>;
  onPick: (name: string) => void;
  mini: boolean;
  snap: boolean;
}) {
  const columns = groups.flatMap(g => g.columns);
  const [was, setWas] = useState(mini);
  const [gliding, setGliding] = useState(false);
  if (was !== mini) { setWas(mini); setGliding(!snap); }
  const glide = snap ? NONE : GLIDE;
  useEffect(() => {
    if (!gliding) return;
    const t = setTimeout(() => setGliding(false), GLIDE_MS + 50);
    return () => clearTimeout(t);
  }, [gliding]);
  const sortedCol = columns.find(c => c.key === sort.key);
  const valued = sortedCol ? rows.filter(r => sortedCol.value(r) !== null).length : 0;
  const shade = (c: Column, i: number) =>
    c === sortedCol && c.value(rows[i]) !== null ? `rgba(35, 131, 226, ${(0.2 - (0.17 * i) / Math.max(1, valued - 1)).toFixed(3)})` : undefined;
  const ends = (c: Column) => {
    const vs = rows.filter(m => c.value(m) !== null).sort((a, b) => c.value(a)! - c.value(b)!);
    if (vs.length < 2) return null;
    const [lo, hi] = [c.render(vs[0]), c.render(vs.at(-1)!)];
    return lo === hi ? null : { hi, lo };
  };
  const marks = new Map(columns.filter(c => c.extremes).map(c => [c, ends(c)]));
  const mark = (c: Column, m: ModelStats) => {
    if (mini) return null;
    const e = marks.get(c), v = c.value(m) === null ? null : c.render(m);
    if (!e || v === null || (v !== e.hi && v !== e.lo)) return null;
    const hi = v === e.hi;
    return <span className="mr-s1 text-body @max-md:hidden" style={{ color: MUTED }} title={hi ? 'Highest' : 'Lowest'} aria-label={hi ? 'highest' : 'lowest'}>{hi ? '▲' : '▼'}</span>;
  };
  const head = `sticky top-0 z-10 bg-white text-body ${mini ? 'px-s1 @sm:px-s2 py-0' : 'px-s2 md:px-s1 py-s2'}`;
  const rowH = mini ? 'h-(--mini-row) text-body' : 'card-row h-[var(--phone-row,40px)] md:h-[var(--card-row,40px)]';
  const added = (c: Column) => (!mini && !MINI[0].columns.includes(c) ? 'add-in' : '');
  const cell = mini ? 'px-s1 @sm:px-s2' : 'px-s2 md:px-s1';
  const spread = mini ? '' : 'md:pl-[calc(var(--spacing-s1)+var(--col-pad,0px))]';
  const pin = mini ? '' : 'max-md:sticky max-md:left-0 max-md:bg-white';
  const nameCell = `${cell} ${pin} ${pin && 'max-md:z-[1]'} w-px whitespace-nowrap text-left ${mini ? 'font-semibold' : 'font-bold md:font-semibold'}`;
  const row = (m: ModelStats, i: number | null) => {
    const at = `${mini}|${sort.key}|${sort.desc}|${i}`;
    const move = snap ? NONE : gliding ? GLIDE : SLIDE;
    return (
    <tr
      key={m.name}
      className={`lift relative hover:z-10 ${rowH} ${mini ? '' : 'cursor-pointer'}`}
      tabIndex={mini ? undefined : 0}
      aria-selected={mini ? undefined : picked.has(m.name)}
      onClick={mini ? undefined : e => !(e.target as Element).closest('a, button') && onPick(m.name)}
      onKeyDown={mini ? undefined : e => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), onPick(m.name))}
      style={{ opacity: picked.size && !picked.has(m.name) ? 0.35 : 1, background: picked.has(m.name) ? 'rgba(35, 131, 226, 0.08)' : undefined }}
    >
      <th scope="row" className={nameCell}>
        <Glides at={at} move={move}>
          <Name open={!mini} name={m.name} mini={mini}>
            {m.hands < MIN_HANDS && !mini && (
              <Warning size={14} weight="bold" className="shrink-0 @max-md:hidden" style={{ color: 'rgb(140, 95, 20)' }} aria-label={`Fewer than ${MIN_HANDS} hands`} />
            )}
          </Name>
        </Glides>
      </th>
      {columns.map(c => (
        <td key={c.key} className={`${cell} ${spread} ${added(c) && 'add-in add-moves'} relative text-right whitespace-nowrap`} style={{ background: i === null ? undefined : shade(c, i) }}>
          <Glides at={at} move={move}>{c === BB100 ? <Bb100 m={m} /> : <>{i !== null && mark(c, m)}{c.render(m)}</>}</Glides>
        </td>
      ))}
    </tr>
    );
  };
  const table = useRef<HTMLTableElement>(null);
  const fit = useCardRowFit(table, mini);
  useLayoutEffect(() => fitCardRows(table.current, mini, fit.current), [groups, rows, noHands, rest, waiting, sort, picked, mini, snap, gliding, fit]);
  return (
    <table ref={table} className={`w-full table-auto tabular-nums ${mini ? 'text-body' : 'text-body md:text-body'}`}>
      <caption className="sr-only">Profiles per model. Column headers sort the table; the info buttons explain each stat.</caption>
      <thead>
        {!mini && (
          <tr className="add-in">
            <td className={pin} />
            {groups.map(g => (
              <th key={g.label} scope="colgroup" colSpan={g.columns.length} className="px-s2 pt-s1 pb-s1 text-left font-semibold text-body border-b border-notion" style={{ color: TEXT }}>
                {g.label}
              </th>
            ))}
          </tr>
        )}
        <tr className={`border-b border-notion ${mini ? rowH : ''}`}>
          <th scope="col" className={`${head} ${pin} text-left font-semibold align-bottom`} style={{ color: MUTED }}><Glides at={mini} move={glide}><span className={mini ? '@max-2xs:sr-only' : ''}>Model</span></Glides></th>
          {columns.map(c => <HeaderCell key={c.key} col={c} sort={sort} onSort={mini ? undefined : () => onSort(c)} className={`${head} ${spread} ${added(c)}`} mini={mini} move={glide} />)}
        </tr>
      </thead>
      <tbody className="divide-y divide-black/10" style={mini ? undefined : { fontSize: 'var(--card-fs)' }}>
        {rows.map((m, i) => row(m, i))}
        {noHands.map(name => (
          <tr key={name} className={rowH}>
            <th scope="row" className={nameCell}><Name name={name} mini={mini} /></th>
            {columns.map(c => <td key={c.key} className={`${cell} ${spread} ${added(c) && 'add-in add-moves'} text-right`} style={{ color: MUTED }}>{DASH}</td>)}
          </tr>
        ))}
      </tbody>
      {rest.length > 0 && (
        <tbody className="add-in divide-y divide-black/10 border-t-2 border-[rgba(55,53,47,0.16)]" style={{ fontSize: 'var(--card-fs)' }}>
          <tr><td colSpan={columns.length + 1} className={`${cell} pt-s3 pb-s1 text-body font-semibold`} style={{ color: MUTED }}>Not at the table</td></tr>
          {rest.map(m => row(m, null))}
        </tbody>
      )}
      {waiting.length > 0 && (
        <tbody className="add-in" style={{ color: MUTED }}>
          <tr className="border-t border-notion" title={NOT_SEATED_HINT}>
            <td colSpan={columns.length + 1} className={`${cell} pt-s2 text-body`}>
              <span className="font-semibold">{NOT_SEATED}</span>
              <span className="sr-only">: {NOT_SEATED_HINT}</span>
              <ul className="mt-s1 flex flex-wrap gap-x-s4 gap-y-s1">
                {waiting.map(name => (
                  <li key={name} className="flex items-center gap-s2 opacity-60">
                    <LLMLogo model={name} size={18} />
                    {name}
                  </li>
                ))}
              </ul>
            </td>
          </tr>
        </tbody>
      )}
    </table>
  );
}
