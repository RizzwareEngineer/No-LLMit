'use client';

import { Component, Fragment, memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { TYPE, stepAtMost } from '@/lib/type';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { GLIDE, GLIDE_MS, NONE } from '@/components/Section';
import LLMLogo from '@/components/LLMLogo';
import NameForm from '@/components/NameForm';
import { DASH, MIN_HANDS, MIN_PAIR_HANDS, MUTED, ModelStats, TEXT, bb100Among, bb100Of, chips, netColor, plural, signed, useChanges } from '@/lib/stats';
import { figureEms, fitFigure } from '@/lib/format';
import { matchupOrder } from '@/lib/sorting';
import { modelButton } from '@/lib/modelView';
import { DETAIL_W, MIN_CELL, SEATS, cardMatrix, figureStep, gaps, matrixWidth, scaled, squareStep, tileFigures, tileHeight } from '@/lib/matrixFit';
import { SPACE } from '@/lib/spacing';

const Fit = memo(function Fit({ n, room, full, px, at, move, extra }: { n: number; room: number; full: number; px: number; at: boolean; move: typeof GLIDE | typeof NONE; extra: boolean }) {
  return <motion.span aria-hidden layout="position" layoutDependency={at} transition={move} className={`inline-block ${extra ? 'add-in' : ''}`}>{fitFigure(n, room, px, full)}</motion.span>;
});

let tileBare = true;
const bareSubs = new Set<() => void>();
const setTileBare = (v: boolean) => { if (v === tileBare) return; tileBare = v; bareSubs.forEach(f => f()); };
const onTileBare = (f: () => void) => { bareSubs.add(f); return () => { bareSubs.delete(f); }; };
const CARD_HOST = '#pairwise-card .panel-scroll';
const CARD_NAMES = '#pairwise-card [data-row-name] > [translate=no]';
const STILL = '(prefers-reduced-motion: reduce)';
const GLIDE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const CLEAR = 'rgba(0, 0, 0, 0)';

type Shot = { r: DOMRect; bg: string; text: string };
class Glide extends Component<{ dep: string; off: boolean; root: React.RefObject<HTMLDivElement | null>; children: React.ReactNode }, object, Map<string, Shot> | null> {
  getSnapshotBeforeUpdate(prev: { dep: string; off: boolean }) {
    const root = this.props.root.current;
    if (prev.dep === this.props.dep || this.props.off || prev.off || !root || matchMedia(STILL).matches) return null;
    const shots = new Map<string, Shot>();
    for (const el of root.querySelectorAll<HTMLElement>('[data-glide]')) {
      el.getAnimations().forEach(a => a.cancel());
      shots.set(el.dataset.glide!, { r: el.getBoundingClientRect(), bg: getComputedStyle(el).backgroundColor, text: el.textContent ?? '' });
    }
    return shots;
  }
  componentDidUpdate(_: unknown, __: unknown, shots: Map<string, Shot> | null) {
    const root = this.props.root.current;
    if (!shots || !root) return;
    const timing = { duration: GLIDE_MS, easing: GLIDE_EASE };
    for (const el of root.querySelectorAll<HTMLElement>('[data-glide]')) {
      const was = shots.get(el.dataset.glide!);
      if (!was) { el.animate({ opacity: [0, 1] }, timing); continue; }
      const now = el.getBoundingClientRect(), z = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
      const dx = (was.r.left - now.left) / z, dy = (was.r.top - now.top) / z, sx = now.width ? was.r.width / now.width : 1, sy = now.height ? was.r.height / now.height : 1;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01) {
        el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], timing);
      }
      if (el.tagName !== 'TD' || was.text === (el.textContent ?? '')) continue;
      const style = getComputedStyle(el);
      el.animate([{ backgroundColor: was.bg, color: CLEAR }, { backgroundColor: style.backgroundColor, color: style.color }], timing);
    }
  }
  render() { return this.props.children; }
}

const LAYER = 'col-start-1 row-start-1 isolate flex flex-col min-h-0 min-w-0';
export function MatrixFade({ value, glides, snap = false, render }: { value: string; glides: (from: string, to: string) => boolean; snap?: boolean; render: (value: string) => React.ReactNode }) {
  const [now, setNow] = useState({ value, key: 0, snap });
  const [old, setOld] = useState<{ value: string; key: number } | null>(null);
  const top = useRef<HTMLDivElement>(null), under = useRef<HTMLDivElement>(null);
  if (value !== now.value || snap !== now.snap) {
    const swap = snap === now.snap && !glides(now.value, value);
    setNow({ value, key: swap ? now.key + 1 : now.key, snap });
    if (swap) setOld(snap || matchMedia(STILL).matches ? null : { value: now.value, key: now.key });
  }
  useLayoutEffect(() => {
    const el = top.current;
    if (!old || !el) return;
    let t0 = 0, raf = 0;
    const tick = (now: number) => {
      t0 ||= now;
      const shown = 1 - (1 - Math.min(1, (now - t0) / GLIDE_MS)) ** 2;
      if (shown >= 0.999) {
        if (under.current) under.current.style.visibility = 'hidden';
        el.style.opacity = '';
        setOld(null);
        return;
      }
      el.style.opacity = String(shown);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [old]);
  return (
    <div data-mu-fade={old ? '' : undefined} className="grid flex-1 min-h-0 min-w-0">
      {old && <div key={old.key} ref={under} aria-hidden inert className={LAYER}>{render(old.value)}</div>}
      <div key={now.key} ref={top} className={`${LAYER} ${old ? 'bg-white' : ''}`} style={old ? { opacity: 0 } : undefined}>{render(now.value)}</div>
    </div>
  );
}

const FLASH_MS = 800;
const playing = new WeakMap<Element, Animation>();
function flash(el: HTMLElement) {
  playing.get(el)?.cancel();
  const to = el.style.backgroundColor;
  const ink = el.style.color || 'transparent';
  const from = to ? `color-mix(in srgb, ${ink} 25%, ${to})` : `color-mix(in srgb, ${ink} 18%, transparent)`;
  playing.set(el, el.animate([{ backgroundColor: from }, { backgroundColor: to || 'rgba(0, 0, 0, 0)' }], { duration: FLASH_MS, easing: 'ease-out' }));
}

export const NAMES = 140;
export const TOTALS = 72;
export const STRIP = 18;
const CARD_STRIP = 28;
const NAME_PAD = 4;
const NUM_W = SPACE.s6;
const TILE_PX = TYPE.body;
const PAD = 2.5;
const TOTAL_TITLE = 'Big blinds won per 100 hands played at the tables chosen.';
const NEVER_MET = 'never sat together';
const POINTED = 'Matchup';
const RANKED = 'Ranked by bb/100';
const FAINT = 0.4;
function pairTint(cells: { bb: number | null; hands: number }[]) {
  const bbs = cells.filter(c => c.bb !== null);
  const maxCell = Math.max(1, ...(bbs.some(c => c.hands >= MIN_PAIR_HANDS) ? bbs.filter(c => c.hands >= MIN_PAIR_HANDS) : bbs).map(c => Math.abs(c.bb!)));
  return (n: number, faint = false) => `color-mix(in srgb, ${n > 0 ? 'var(--win)' : 'var(--loss)'} ${(100 * (0.08 + 0.5 * Math.sqrt(Math.min(1, Math.abs(n) / maxCell))) * (faint ? FAINT : 1)).toFixed(1)}%, transparent)`;
}
const TIP_MAX = 480;
const TIP_M = 8;
const TIP_GAP = 6;
const NUMBER = 'after:content-[attr(data-n)]';

export default memo(function HeadToHead({
  models,
  bigBlind,
  mini = false,
  snap = false,
  fitTo,
  leader,
  phone = false,
  square: one = false,
  table = '',
}: {
  models: ModelStats[];
  bigBlind: number;
  mini?: boolean;
  snap?: boolean;
  fitTo?: string[];
  leader?: string | null;
  phone?: boolean;
  square?: boolean;
  table?: string;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ row: string; col: string; at: DOMRect; host: HTMLElement } | null>(null);
  const tipEl = useRef<HTMLDivElement>(null);
  const lineup = matchupOrder(models, fitTo);
  const names = new Set(lineup.map(m => m.name));
  const among = new Map(lineup.map(m => [m.name, bb100Among(m, names, bigBlind)]));
  const totalOf = (m: ModelStats) => { const t = among.get(m.name)!; const everyone = Object.keys(m.vs ?? {}).every(o => names.has(o)); return { none: m.hands === 0 || t.hands === 0, bb: everyone ? m.bb100 : (bb100Of(t.net, bigBlind, m.hands) ?? 0), hands: t.hands }; };
  const sorted = [...lineup].sort((a, b) => { const x = totalOf(a), y = totalOf(b); return Number(x.none) - Number(y.none) || y.bb - x.bb; });
  const cellOf = (row: ModelStats, col: string) => {
    const v = row.vs?.[col];
    const hands = v?.hands ?? 0;
    const bb = v ? bb100Of(v.net_chips, bigBlind, hands) : null;
    return { v, hands, bb };
  };
  const [square, setSquare] = useState<HTMLDivElement | null>(null);
  const [cell, setCell] = useState(0);
  const [bare, setBare] = useState(true);
  const wide = !mini && !phone;
  const single = one && wide;
  const namesCol = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number; names: number; at: number } | null>(null);
  const strip = mini ? STRIP : CARD_STRIP;
  const matrixAt = (b: NonNullable<typeof box>, at: number) => cardMatrix({ w: single ? b.w - DETAIL_W : b.w, h: b.h, n: models.length, names: (b.names * at) / b.at + NUM_W, totals: scaled(TOTALS, at), strip, min: MIN_CELL, max: single ? 1 : undefined });
  const base = wide && box ? matrixAt(box, TYPE.body) : null;
  const step = base ? (single ? squareStep(base.cellW) : figureStep(base.cellW, base.cellH)) : TYPE.body;
  const sized = base && matrixAt(box!, step);
  const fit = Math.floor((cell - 3) / (figureEms('+1.5k') * 1.05));
  const px = phone ? (fit >= TYPE.small ? stepAtMost(Math.min(TYPE.body, fit)) : Math.max(9, fit)) : mini ? TILE_PX : step;
  const totals = mini ? 0 : scaled(TOTALS, step);
  const room = cell - 1 - 2 * PAD;
  const full = cell - 1;
  const totalFig = (n: number) => (phone ? fitFigure(n, 34, 12) : fitFigure(n, totals - 8, px));
  const shown: Record<string, string> = {};
  for (const row of sorted) {
    for (const col of sorted) { const bb = col !== row ? cellOf(row, col.name).bb : null; if (bb !== null) shown[`${row.name}|${col.name}`] = fitFigure(bb, room, px, full); }
    const t = totalOf(row);
    if (!mini && !t.none) shown[`${row.name}|`] = totalFig(t.bb);
  }
  const { deltas, seq } = useChanges(shown, `${room}|${px}|${table}`);
  useLayoutEffect(() => {
    if (!deltas.size || !outer.current) return;
    for (const el of outer.current.querySelectorAll<HTMLElement>('[data-cell]')) if (deltas.has(el.dataset.cell!)) flash(el);
  }, [seq, deltas]);
  useLayoutEffect(() => {
    const el = square;
    if (!el) return;
    const read = () => {
      const td = el.querySelector<HTMLElement>('td[data-cell]');
      setCell(td ? td.offsetWidth + 1 : el.offsetWidth / models.length);
      if (!mini || !td) return;
      const z = (td as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
      const b = !tileFigures({ cellW: td.offsetWidth * z, cellH: td.offsetHeight * z, px: TILE_PX * z, line: (parseFloat(getComputedStyle(td).lineHeight) || TILE_PX * 1.5) * z });
      setBare(b);
      setTileBare(b);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    addEventListener('resize', read);
    return () => { ro.disconnect(); removeEventListener('resize', read); };
  }, [square, models.length, mini]);
  const nameWatch = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => {
    const host = phone ? null : document.querySelector<HTMLElement>(CARD_HOST);
    if (!host) return;
    const read = () => setBox(b => {
      const spans = [...document.querySelectorAll<HTMLElement>(CARD_NAMES)];
      if (!spans.length) return b;
      const w = host.clientWidth, h = host.clientHeight - 1;
      const n = Math.ceil(Math.max(...spans.map(e => e.scrollWidth))) + NAME_PAD, at = parseFloat(getComputedStyle(spans[0]).fontSize) || TYPE.body;
      return b && b.w === w && b.h === h && b.names === n && b.at === at ? b : { w, h, names: n, at };
    });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(host);
    nameWatch.current = ro;
    document.fonts?.ready.then(read);
    return () => { ro.disconnect(); nameWatch.current = null; };
  }, [phone]);
  useLayoutEffect(() => {
    const ro = nameWatch.current;
    if (ro) document.querySelectorAll(CARD_NAMES).forEach(e => ro.observe(e));
  });
  const figuresExtra = useSyncExternalStore(onTileBare, () => tileBare, () => true) && !mini;
  useLayoutEffect(() => {
    const el = tipEl.current;
    if (!tip || !el) return;
    const h = tip.host.getBoundingClientRect(), k = h.width / (tip.host.offsetWidth || h.width) || 1, r = tip.at, w = el.offsetWidth * k, ht = el.offsetHeight * k;
    const L = Math.max(h.left, 0) + TIP_M, R = Math.min(h.right, innerWidth) - TIP_M, T = Math.max(h.top, 0) + TIP_M, B = Math.min(h.bottom, innerHeight) - TIP_M;
    const x = Math.max(L, Math.min(r.left + r.width / 2 - w / 2, R - w)), y = Math.max(T, Math.min(r.top + r.height / 2 - ht / 2, B - ht));
    const spots = [[x, r.top - TIP_GAP - ht], [x, r.bottom + TIP_GAP], [r.right + TIP_GAP, y], [r.left - TIP_GAP - w, y]];
    const [left, top] = spots.find(([sx, sy]) => sx >= L && sx + w <= R && sy >= T && sy + ht <= B) ?? [x, Math.max(T, Math.min(spots[0][1], B - ht))];
    el.style.left = `${(left - h.left) / k - tip.host.clientLeft}px`;
    el.style.top = `${(top - h.top) / k - tip.host.clientTop}px`;
  }, [tip]);
  useEffect(() => {
    if (!tip) return;
    const off = () => setTip(null);
    addEventListener('scroll', off, true);
    return () => removeEventListener('scroll', off, true);
  }, [tip]);
  if (models.length === 0) {
    return <p className="text-body" style={{ color: MUTED }}>No shared pots yet.</p>;
  }

  const tint = pairTint(pairsOf(sorted, bigBlind));
  const pick = (el: Element, row: string, col: string) => setTip({ row, col, at: el.getBoundingClientRect(), host: outer.current!.closest<HTMLElement>('.card-chrome') ?? outer.current! });
  const show = (e: React.MouseEvent, row: string, col: string) => {
    if (outer.current!.closest('[data-still]') || (tip?.row === row && tip.col === col) || (single && !row)) return;
    pick(e.currentTarget, row, col);
  };
  const tipRow = tip && sorted.find(m => m.name === tip.row);
  const tipCell = tipRow && cellOf(tipRow, tip.col);
  const tipCol = tip && !tip.row ? sorted.findIndex(m => m.name === tip.col) : -1;
  const lead = leader ? sorted.find(m => m.name === leader) : undefined;
  const bestOf = (row: ModelStats, least: number) => sorted.map(col => ({ col: col.name, ...cellOf(row, col.name) })).filter(c => c.col !== row.name && c.bb !== null && c.hands >= least).sort((a, b) => b.bb! - a.bb!)[0];
  const from = lead && bestOf(lead, MIN_PAIR_HANDS);
  const shownPair = single && tip?.row ? { row: tip.row, col: tip.col } : null;
  const keyCell = tip?.row ? `${tip.row}|${tip.col}` : '';
  const step1 = (e: React.KeyboardEvent<HTMLElement>, row: string, col: string) => {
    const dir = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!dir) return;
    e.preventDefault();
    let r = sorted.findIndex(m => m.name === row), c = sorted.findIndex(m => m.name === col);
    do { r += dir[0]; c += dir[1]; } while (r === c && r >= 0 && r < n);
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    outer.current?.querySelector<HTMLElement>(`td[data-cell="${CSS.escape(`${sorted[r].name}|${sorted[c].name}`)}"]`)?.focus();
  };
  const HOT = 'rgba(35, 131, 226, 0.12)';
  const ON = `inset 0 -2px 0 ${TEXT}`;
  const n = sorted.length;
  const grow = mini ? 1 : n / Math.max(1, Math.min(n, fitTo?.length ?? n));
  const adds = (name: string) => (!mini && fitTo?.includes(name) === false ? 'add-in add-moves' : '');
  const extras = sorted.some(m => adds(m.name));
  const namesW = mini ? `clamp(0px, 100cqw - (100cqh - ${strip}px), var(--names, ${NAMES}px))` : sized ? `${(box!.names * step) / box!.at + NUM_W}px` : 'auto';
  const Mh = mini ? tileHeight(`100cqw - ${namesW}`, `100cqh - ${strip}px`, gaps(n)) : sized ? `${sized.height}px` : `calc(var(--card-m-phone, var(--card-mh)) * ${grow})`;
  const Mw = mini ? matrixWidth(`100cqw - ${namesW}`, Mh, gaps(n)) : sized ? `${sized.width}px` : `calc(${matrixWidth('var(--card-m-phone, var(--card-m))', 'var(--card-m-phone, var(--card-mh))', 0)} * ${grow})`;
  const slot = { height: `calc(${Mh} / ${n})` };
  const rowH = { height: `calc((${Mh} - ${gaps(n)}px) / ${n})` };
  const pin = mini ? '' : 'sticky bg-white';
  const move = snap ? NONE : GLIDE;
  const blank = mini && bare;
  const glideBy = (k: string) => (single ? k : undefined);
  const keys = (row: string, col: string) => ({
    tabIndex: `${row}|${col}` === keyCell ? 0 : -1,
    onFocus: (e: React.FocusEvent<HTMLElement>) => pick(e.currentTarget, row, col),
    onBlur: (e: React.FocusEvent<HTMLElement>) => { if (!(e.relatedTarget instanceof Element && outer.current?.contains(e.relatedTarget) && e.relatedTarget.matches('td[data-cell]'))) setTip(null); },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => step1(e, row, col),
  });
  const pairOf = shownPair && sorted.find(m => m.name === shownPair.row) && sorted.find(m => m.name === shownPair.col) ? shownPair : null;
  const there = pairOf && cellOf(sorted.find(m => m.name === pairOf.row)!, pairOf.col);
  const back = pairOf && cellOf(sorted.find(m => m.name === pairOf.col)!, pairOf.row);
  const side = (name: string, bb: number | null, net: number | undefined) => (
    <div className="flex items-start gap-s3 min-w-0 whitespace-nowrap">
      <LLMLogo model={name} size={24} />
      <span translate="no" className="flex-1 min-w-0 truncate text-lead leading-relaxed font-semibold" style={{ color: TEXT }}>{name}</span>
      {bb === null ? <span className="leading-relaxed" style={{ color: MUTED }}>{DASH}</span> : (
        <div className="shrink-0 flex flex-col items-end">
          <span className="text-title leading-snug font-bold" style={{ color: netColor(bb) }}>{signed(bb)} bb/100</span>
          <span style={{ color: MUTED }}>{chips(net ?? 0)} chips</span>
        </div>
      )}
    </div>
  );
  const label = 'text-small leading-none font-semibold whitespace-nowrap';
  return (
    <Glide dep={table} off={!single} root={outer}>
    <div ref={outer} className={`relative flex flex-col ${mini ? 'flex-1 min-h-0' : phone ? 'w-max flex-1' : sized ? 'mx-auto my-auto' : 'w-max mx-auto my-auto'} ${extras ? 'adds' : ''}`} style={sized ? { width: single ? box!.w : box!.w - sized.spareW, height: box!.h - sized.spareH } : undefined}>
      <div data-figures={mini ? String(!blank) : undefined} className={`flex ${sized ? 'justify-start' : 'justify-center-safe'} tabular-nums ${mini ? 'flex-1 min-h-0' : 'text-body md:text-body'}`} style={{ containerType: mini ? 'size' : undefined, fontSize: px }} onMouseLeave={() => setTip(null)}>
        <div ref={namesCol} className={`shrink-0 flex flex-col ${mini ? '' : `${pin} left-0 z-[2]`}`} style={{ width: namesW, fontSize: px }}>
          <span className={`flex shrink-0 items-end justify-end pr-s1 pb-s1 ${pin && `${pin} top-0 z-[1]`}`} style={{ height: strip }}>
            {wide && <span className={`add-in ${label}`} style={{ color: MUTED }} title="Rows and columns run in the same order: best bb/100 first">{RANKED}</span>}
          </span>
          {sorted.map((row, i) => (
            <Fragment key={row.name}>
              <button {...modelButton(row.name)} data-row-name tabIndex={mini ? -1 : undefined} style={{ ...slot, color: TEXT }} title={row.name} aria-label={phone ? row.name : undefined} className={`${mini ? 'pointer-events-none' : 'cursor-pointer'} flex items-center justify-end min-w-0 ${mini ? 'pr-s1' : ''} whitespace-nowrap ${mini ? 'text-body font-semibold' : phone ? 'text-body font-bold md:font-semibold md:text-body hover:underline' : 'font-bold md:font-semibold hover:underline'} ${adds(row.name)}`}>
                <motion.span data-glide={glideBy(`n:${row.name}`)} layout="position" layoutDependency={mini} transition={move} translate="no" className="truncate rounded-sm px-s1" style={{ background: row.name === leader ? HOT : undefined, boxShadow: tip?.row === row.name ? ON : 'none' }}>{phone ? <LLMLogo model={row.name} size={24} /> : row.name}</motion.span>
                {!mini && <span aria-hidden data-n={i + 1} className={`add-in shrink-0 text-right pr-s1 text-small font-semibold ${NUMBER}`} style={{ width: NUM_W, color: MUTED }} />}
              </button>
            </Fragment>
          ))}
        </div>
        <motion.div ref={setSquare} layout layoutDependency={mini} transition={move} className="shrink-0" style={{ width: Mw, height: `calc(${Mh} + ${strip}px)` }} onMouseLeave={single ? () => setTip(null) : undefined}>
          <table className="w-full h-full table-fixed border-separate border-spacing-px">
            <caption className="sr-only">Matchups: big blinds each row model won from each column model per 100 hands they were dealt in together, in bb/100 rank order</caption>
            <colgroup><col style={{ width: 0 }} />{sorted.map(m => <col key={m.name} />)}</colgroup>
            <thead>
              <tr style={{ height: strip - 1 }}>
                <th aria-hidden className={`p-0 ${pin && `${pin} top-0 z-[1]`}`} />
                {sorted.map((m, i) => (
                  <Fragment key={m.name}>
                    <th scope="col" className={`p-0 font-semibold rounded-sm ${pin && `${pin} top-0 z-[1]`} ${adds(m.name)}`} title={m.name} onMouseMove={mini ? undefined : e => show(e, '', m.name)} style={{ background: m.name === from?.col ? `linear-gradient(${HOT}, ${HOT}) white` : undefined, boxShadow: pin ? `0 0 0 1px white${tip?.col === m.name ? `, ${ON}` : ''}` : undefined }}>
                      <motion.span layout="position" layoutDependency={mini} transition={move} className="flex items-center justify-center gap-s1">
                        <span data-glide={glideBy(`c:${m.name}`)} className="inline-flex"><LLMLogo model={m.name} size={mini ? 16 : n > SEATS ? 20 : 24} /></span>
                        {!mini && <span aria-hidden data-n={i + 1} className={`add-in text-small font-semibold ${NUMBER}`} style={{ color: MUTED }} />}
                      </motion.span>
                      <span className="sr-only">{m.name}</span>
                    </th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map(row => (
                <Fragment key={row.name}>
                  <tr style={rowH} className={adds(row.name)}>
                    <th scope="row" className="p-0 overflow-hidden"><span className="sr-only">{row.name}</span></th>
                    {sorted.map(col => {
                      const { v, hands, bb } = cellOf(row, col.name);
                      const self = row.name === col.name;
                      const add = adds(row.name) ? '' : adds(col.name);
                      if (self || bb === null) {
                        return (
                          <Fragment key={col.name}>
                            <td data-cell={`${row.name}|${col.name}`} data-glide={glideBy(`${row.name}|${col.name}`)} {...(single && !self ? keys(row.name, col.name) : {})} className={`p-0 rounded-sm text-center ${add}`} style={{ background: self ? 'rgba(55, 53, 47, 0.16)' : 'rgba(55, 53, 47, 0.04)', color: MUTED, outline: !self && tip?.row === row.name && tip.col === col.name && single ? `2px solid ${TEXT}` : undefined }} onMouseMove={mini || self ? undefined : e => show(e, row.name, col.name)}>
                              {!self && !mini && <span aria-hidden>{DASH}</span>}
                              {!self && <span className="sr-only">{row.name} and {col.name} {NEVER_MET}</span>}
                            </td>
                          </Fragment>
                        );
                      }
                      const faint = hands < MIN_PAIR_HANDS;
                      return (
                        <Fragment key={col.name}>
                          <td
                            data-cell={`${row.name}|${col.name}`}
                            data-glide={glideBy(`${row.name}|${col.name}`)}
                            data-hands={hands}
                            {...(single ? keys(row.name, col.name) : {})}
                            className={`relative p-0 text-center rounded-sm whitespace-nowrap overflow-hidden ${add}`}
                            style={{ color: faint ? MUTED : TEXT, background: tint(bb, faint), outline: tip?.row === row.name && tip.col === col.name ? `2px solid ${TEXT}` : undefined }}
                            title={blank ? `${row.name} ${signed(bb)} bb/100 vs ${col.name}, ${plural(hands, 'hand')} together` : undefined}
                            onMouseMove={mini ? undefined : e => show(e, row.name, col.name)}
                          >
                            {!blank && <Fit n={bb} room={room} full={full} px={px} at={mini} move={move} extra={figuresExtra} />}
                            <span className="sr-only">{signed(bb)} bb/100 vs {col.name} over {plural(hands, 'hand')} together{v!.pots ? `, ${plural(v!.pots, 'pot')}` : ''}</span>
                          </td>
                        </Fragment>
                      );
                    })}
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </motion.div>
        {!mini && !phone && <motion.div layout="position" layoutDependency={mini} transition={move} className="add-in shrink-0 flex flex-col font-bold md:font-semibold md:sticky md:right-0 md:bg-white z-[2]" style={{ width: totals }}>
          <span style={{ height: strip, color: MUTED }} className={`shrink-0 flex items-end pl-s2 pb-s1 text-body leading-none font-semibold ${pin} top-0`} title={TOTAL_TITLE}>Total</span>
          {sorted.map(row => {
            const t = totalOf(row);
            return (
              <Fragment key={row.name}>
                <div data-cell={`${row.name}|`} data-glide={glideBy(`t:${row.name}`)} data-hands={t.hands} style={{ ...slot, color: t.none ? MUTED : netColor(t.bb), opacity: !t.none && row.hands < MIN_HANDS ? FAINT : undefined }} className={`flex items-center pl-s2 whitespace-nowrap ${adds(row.name)}`}>
                  {t.none ? DASH : <>
                    <span aria-hidden>{totalFig(t.bb)}</span>
                    <span className="sr-only">{row.name} {signed(t.bb)} bb/100 against the models shown, over {plural(row.hands, 'hand')} played</span>
                  </>}
                </div>
              </Fragment>
            );
          })}
        </motion.div>}
        {single && (
          <div data-mu-detail aria-live="polite" className="add-in flex-1 min-w-0 flex flex-col pl-s8 text-body tabular-nums" style={{ height: `calc(${Mh} + ${strip}px)`, fontSize: TYPE.body }}>
            <span aria-hidden className="shrink-0" style={{ height: strip }} />
            <div className="flex-1 min-h-0 flex flex-col justify-center gap-s4 overflow-hidden">
              {pairOf && there && back && <>
                <span className={label} style={{ color: MUTED }}>{POINTED}</span>
                {side(pairOf.row, there.bb, there.v?.net_chips)}
                {side(pairOf.col, back.bb, back.v?.net_chips)}
                <div className="flex flex-col gap-s1 whitespace-nowrap border-t pt-s4" style={{ color: MUTED, borderColor: 'rgba(55, 53, 47, 0.09)' }}>
                  {there.bb === null ? <span>{NEVER_MET.replace(/^n/, 'N')}.</span> : <>
                    <span><span className="font-bold" style={{ color: TEXT }}>{there.hands.toLocaleString('en-US')}</span> {there.hands === 1 ? 'hand' : 'hands'} together</span>
                    <span><span className="font-bold" style={{ color: TEXT }}>{(there.v?.pots ?? 0).toLocaleString('en-US')}</span> {there.v?.pots === 1 ? 'pot' : 'pots'} both played</span>
                    {there.hands < MIN_PAIR_HANDS && <span>Under {MIN_PAIR_HANDS} hands together: mostly luck so far.</span>}
                  </>}
                </div>
              </>}
            </div>
          </div>
        )}
      </div>
      {phone && (
        <ol className="sticky left-0 w-[100cqw] flex-1 mt-s2 grid grid-cols-2 content-evenly gap-x-s2 gap-y-s1 text-small tabular-nums">
          {sorted.map((row, i) => {
            const t = totalOf(row);
            return (
              <li key={row.name} className={`flex items-center gap-s1 min-w-0 h-5 ${adds(row.name)}`}>
                <span aria-hidden data-n={i + 1} className={`shrink-0 font-semibold ${NUMBER}`} style={{ color: MUTED }} />
                <LLMLogo model={row.name} size={14} />
                <button {...modelButton(row.name)} title={row.name} translate="no" className="block min-w-0 max-w-full truncate rounded-sm px-px font-semibold text-left cursor-pointer" style={{ color: TEXT, background: row.name === leader ? HOT : undefined }}><NameForm name={row.name} /></button>
                <span data-cell={`${row.name}|`} data-hands={t.hands} title={TOTAL_TITLE} className="ml-auto shrink-0 font-bold" style={{ color: t.none ? MUTED : netColor(t.bb), opacity: !t.none && row.hands < MIN_HANDS ? FAINT : undefined }}>{t.none ? DASH : <><span aria-hidden>{totalFig(t.bb)}</span><span className="sr-only">{row.name} {signed(t.bb)} bb/100 against the models shown, over {plural(row.hands, 'hand')} played</span></>}</span>
              </li>
            );
          })}
        </ol>
      )}
      {!single && tip && (tipCell || tipCol >= 0) && createPortal(
        <div
          ref={tipEl}
          role="tooltip"
          className="absolute z-10 pointer-events-none rounded bg-white px-s3 py-s2 text-body leading-snug tabular-nums w-max"
          style={{ left: 0, top: 0, maxWidth: `min(${TIP_MAX}px, 100% - ${2 * TIP_M}px, 100vw - ${2 * TIP_M}px)`, color: TEXT, boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.2) 0px 3px 8px' }}
        >
          {tipCol >= 0 ? (
            <>
              <div><span style={{ color: MUTED }}>{tipCol + 1}</span> <span className="font-bold">{tip.col}</span></div>
            </>
          ) : tipCell!.bb === null ? (
            <div><span className="font-bold">{tip.row}</span> and <span className="font-bold">{tip.col}</span> {NEVER_MET}.</div>
          ) : (
            <>
              <div>
                <span className="font-bold">{tip.row}</span>{' '}
                <span className="font-bold" style={{ color: netColor(tipCell!.bb) }}>{signed(tipCell!.bb)} bb/100</span> against <span className="font-bold">{tip.col}</span>
              </div>
              <div style={{ color: MUTED }}>{plural(tipCell!.hands, 'hand')} together, {chips(tipCell!.v!.net_chips)} chips.</div>
              {tipCell!.hands < MIN_PAIR_HANDS && <div style={{ color: MUTED }}>Under {MIN_PAIR_HANDS} hands together: mostly luck so far.</div>}
            </>
          )}
        </div>,
        tip.host,
      )}
    </div>
    </Glide>
  );
});

const pairsOf = (sorted: ModelStats[], bigBlind: number) => sorted.flatMap(row => sorted.filter(col => col !== row).map(col => {
  const v = row.vs?.[col.name];
  const hands = v?.hands ?? 0;
  return { bb: v ? bb100Of(v.net_chips, bigBlind, hands) : null, hands };
}));
