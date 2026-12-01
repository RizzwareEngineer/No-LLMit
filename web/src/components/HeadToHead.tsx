'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TYPE, stepAtMost } from '@/lib/type';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { GLIDE, NONE } from '@/components/Section';
import LLMLogo from '@/components/LLMLogo';
import NameForm from '@/components/NameForm';
import { DASH, MIN_HANDS, MIN_PAIR_HANDS, MUTED, ModelStats, TEXT, bb100Among, bb100Of, chips, modelHref, netColor, plural, signed, topMatchups, useChanges } from '@/lib/stats';
import { figureEms, fitFigure } from '@/lib/format';
import { matchupOrder } from '@/lib/sorting';
import { TILE_RATIO, cardMatrix, figureStep, matrixWidth, scaled, tileFigures, tileHeight } from '@/lib/matrixFit';

const Fit = memo(function Fit({ n, room, full, px, at, move }: { n: number; room: number; full: number; px: number; at: boolean; move: typeof GLIDE | typeof NONE }) {
  return <motion.span aria-hidden layout layoutDependency={at} transition={move} className="inline-block">{fitFigure(n, room, px, full)}</motion.span>;
});

const playing = new WeakMap<Element, Animation>();
function flash(el: HTMLElement) {
  playing.get(el)?.cancel();
  const to = el.style.backgroundColor;
  const from = to ? to.replace(/[\d.]+\)$/, a => `${Math.min(1, parseFloat(a) + 0.25).toFixed(3)})`) : `rgba(${el.style.color.match(/\d+/g)!.slice(0, 3).join(', ')}, 0.18)`;
  playing.set(el, el.animate([{ backgroundColor: from }, { backgroundColor: to || 'rgba(0, 0, 0, 0)' }], { duration: 400, easing: 'ease-out' }));
}

export const NAMES = 140;
export const TOTALS = 72;
export const STRIP = 18;
const CARD_STRIP = 28;
const TILE_PX = TYPE.body;
const PAD = 2.5;
const TOTAL_TITLE = 'Big blinds won from the models shown per 100 hands dealt in with one of them.\nThe row\'s cells averaged, each weighted by their hands together.';
const NEVER_MET = 'never sat together';
const FAINT = 0.4;
function pairTint(cells: { bb: number | null; hands: number }[]) {
  const bbs = cells.filter(c => c.bb !== null);
  const maxCell = Math.max(1, ...(bbs.some(c => c.hands >= MIN_PAIR_HANDS) ? bbs.filter(c => c.hands >= MIN_PAIR_HANDS) : bbs).map(c => Math.abs(c.bb!)));
  return (n: number) => `rgba(${n > 0 ? '15, 123, 108' : '200, 50, 50'}, ${(0.08 + 0.5 * Math.sqrt(Math.min(1, Math.abs(n) / maxCell))).toFixed(3)})`;
}
const TIP_MAX = 480;
const TIP_M = 8;
const TIP_GAP = 6;

export default memo(function HeadToHead({
  models,
  bigBlind,
  mini = false,
  snap = false,
  fitTo,
  leader,
  phone = false,
}: {
  models: ModelStats[];
  bigBlind: number;
  mini?: boolean;
  snap?: boolean;
  fitTo?: string[];
  leader?: string | null;
  phone?: boolean;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ row: string; col: string; at: DOMRect; host: HTMLElement } | null>(null);
  const tipEl = useRef<HTMLDivElement>(null);
  const sorted = matchupOrder(models, fitTo);
  const names = new Set(sorted.map(m => m.name));
  const among = new Map(sorted.map(m => [m.name, bb100Among(m, names, bigBlind)]));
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
  const namesCol = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number; names: number; at: number } | null>(null);
  const seats = Math.max(1, Math.min(models.length, fitTo?.length ?? models.length));
  const matrixAt = (b: NonNullable<typeof box>, at: number) => cardMatrix({ w: b.w, h: b.h, fit: seats, n: models.length, names: (b.names * at) / b.at, totals: scaled(TOTALS, at), strip: CARD_STRIP });
  const base = wide && box ? matrixAt(box, TYPE.body) : null;
  const step = base ? figureStep(base.cellW, base.cellH) : TYPE.body;
  const sized = base && matrixAt(box!, step);
  const fit = Math.floor((cell - 3) / (figureEms('+1.5k') * 1.05));
  const px = phone ? (fit >= TYPE.fine ? stepAtMost(Math.min(TYPE.body, fit)) : Math.max(9, fit)) : mini ? TILE_PX : step;
  const totals = mini ? 0 : scaled(TOTALS, step);
  const room = cell - 1 - 2 * PAD;
  const full = cell - 1;
  const totalFig = (n: number) => (phone ? fitFigure(n, 34, 12) : fitFigure(n, totals - 8, px));
  const shown: Record<string, string> = {};
  for (const row of sorted) {
    for (const col of sorted) { const bb = col !== row ? cellOf(row, col.name).bb : null; if (bb !== null) shown[`${row.name}|${col.name}`] = fitFigure(bb, room, px, full); }
    const t = among.get(row.name)!;
    if (!mini && row.hands > 0 && t.hands > 0) shown[`${row.name}|`] = totalFig(t.bb100);
  }
  const { deltas, seq } = useChanges(shown, `${room}|${px}`);
  useLayoutEffect(() => {
    if (!deltas.size || !outer.current) return;
    for (const el of outer.current.querySelectorAll<HTMLElement>('[data-cell]')) if (deltas.has(el.dataset.cell!)) flash(el);
  }, [seq, deltas]);
  useLayoutEffect(() => {
    const el = square;
    if (!el) return;
    const read = () => {
      setCell(el.offsetWidth / models.length);
      const td = el.querySelector<HTMLElement>('td');
      if (!mini || !td) return;
      const z = (td as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
      setBare(!tileFigures({ cellW: td.offsetWidth * z, cellH: td.offsetHeight * z, px: TILE_PX * z, line: (parseFloat(getComputedStyle(td).lineHeight) || TILE_PX * 1.5) * z }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    addEventListener('resize', read);
    return () => { ro.disconnect(); removeEventListener('resize', read); };
  }, [square, models.length, mini]);
  useLayoutEffect(() => {
    const host = wide ? outer.current?.closest<HTMLElement>('.panel-scroll') : null;
    const names = namesCol.current;
    if (!host || !names) { setBox(null); return; }
    const read = () => setBox(b => {
      const w = host.clientWidth, h = host.clientHeight, n = names.offsetWidth, at = parseFloat(getComputedStyle(names).fontSize) || TYPE.body;
      return b && b.w === w && b.h === h && b.names === n && b.at === at ? b : { w, h, names: n, at };
    });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(host);
    ro.observe(names);
    return () => ro.disconnect();
  }, [wide]);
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

  const tint = pairTint(sorted.flatMap(row => sorted.map(col => cellOf(row, col.name))));
  const show = (e: React.MouseEvent, row: string, col: string) => {
    if (outer.current!.closest('[data-still]') || (tip?.row === row && tip.col === col)) return;
    setTip({ row, col, at: e.currentTarget.getBoundingClientRect(), host: outer.current!.closest<HTMLElement>('.card-chrome') ?? outer.current! });
  };
  const tipRow = tip && sorted.find(m => m.name === tip.row);
  const tipCell = tipRow && cellOf(tipRow, tip.col);
  const lead = leader ? sorted.find(m => m.name === leader) : undefined;
  const from = lead && sorted.map(col => ({ col: col.name, ...cellOf(lead, col.name) })).filter(c => c.col !== lead.name && c.bb !== null && c.hands >= MIN_PAIR_HANDS).sort((a, b) => b.bb! - a.bb!)[0];
  const HOT = 'rgba(35, 131, 226, 0.12)';
  const n = sorted.length;
  const grow = mini ? 1 : n / Math.max(1, Math.min(n, fitTo?.length ?? n));
  const adds = (name: string) => (!mini && fitTo?.includes(name) === false ? 'add-in add-moves' : '');
  const extras = sorted.some(m => adds(m.name));
  const strip = mini ? STRIP : CARD_STRIP;
  const namesW = mini ? `clamp(0px, 100cqw - (100cqh - ${strip}px), var(--names, ${NAMES}px))` : 'auto';
  const Mh = mini ? tileHeight(`100cqw - ${namesW}`, `100cqh - ${strip}px`) : sized ? `${sized.height}px` : `calc(var(--card-m-phone, var(--card-mh)) * ${grow})`;
  const Mw = mini ? matrixWidth(`100cqw - ${namesW}`, Mh, TILE_RATIO) : sized ? `${sized.width}px` : `calc(${matrixWidth('var(--card-m-phone, var(--card-m))', 'var(--card-m-phone, var(--card-mh))')} * ${grow})`;
  const slot = { height: `calc(${Mh} / ${n})` };
  const rowH = { height: `calc((${Mh} - ${n + 2}px) / ${n})` };
  const pin = mini ? '' : 'sticky bg-white';
  const move = snap ? NONE : GLIDE;
  const blank = mini && bare;
  return (
    <div ref={outer} className={`relative flex flex-col ${mini ? 'flex-1 min-h-0' : phone ? 'w-max flex-1' : 'w-max mx-auto my-auto'} ${extras ? 'adds' : ''}`}>
      <div data-figures={mini ? String(!blank) : undefined} className={`flex justify-center-safe tabular-nums ${mini ? 'flex-1 min-h-0' : 'text-body md:text-body'}`} style={{ containerType: mini ? 'size' : undefined, fontSize: px }} onMouseLeave={() => setTip(null)}>
        <div ref={namesCol} className={`shrink-0 flex flex-col ${mini ? '' : `${pin} left-0 z-[2]`}`} style={{ width: namesW, fontSize: px }}>
          <span className={`block shrink-0 ${pin && `${pin} top-0 z-[1]`}`} style={{ height: strip }} />
          {sorted.map(row => (
            <a key={row.name} data-row-name href={modelHref(row.name)} tabIndex={mini ? -1 : undefined} style={{ ...slot, color: TEXT }} title={row.name} aria-label={phone ? row.name : undefined} className={`${mini ? 'pointer-events-none' : ''} flex items-center justify-end min-w-0 pr-1 whitespace-nowrap ${mini ? 'text-body font-medium' : phone ? 'text-body font-bold md:font-medium md:text-body hover:underline' : 'font-bold md:font-medium hover:underline'} ${adds(row.name)}`}>
              <motion.span layout="position" layoutDependency={mini} transition={move} translate="no" className="truncate rounded-sm px-1" style={{ background: row.name === leader ? HOT : undefined }}>{phone ? <LLMLogo model={row.name} size={24} /> : row.name}</motion.span>
            </a>
          ))}
        </div>
        <motion.div ref={setSquare} layout layoutDependency={mini} transition={move} className="shrink-0" style={{ width: Mw, height: `calc(${Mh} + ${strip}px)` }}>
          <table className="w-full h-full table-fixed border-separate border-spacing-px">
            <caption className="sr-only">Matchups: big blinds each row model won from each column model per 100 hands they were dealt in together, in bb/100 rank order</caption>
            <colgroup><col style={{ width: 0 }} />{Array.from({ length: n }, (_, i) => <col key={i} style={{ width: `${100 / n}%` }} />)}</colgroup>
            <thead>
              <tr style={{ height: strip - 1 }}>
                <th aria-hidden className="p-0" />
                {sorted.map(m => (
                  <th key={m.name} scope="col" className={`p-0 font-medium rounded-sm ${pin && `${pin} top-0 z-[1]`} ${adds(m.name)}`} title={m.name} style={{ background: m.name === from?.col ? `linear-gradient(${HOT}, ${HOT}) white` : undefined, boxShadow: pin ? '0 0 0 1px white' : undefined }}>
                    <motion.span layout layoutDependency={mini} transition={move} className="flex justify-center"><LLMLogo model={m.name} size={mini ? 16 : 24} /></motion.span>
                    <span className="sr-only">{m.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map(row => (
                <tr key={row.name} style={rowH} className={adds(row.name)}>
                  <th scope="row" className="p-0 overflow-hidden"><span className="sr-only">{row.name}</span></th>
                  {sorted.map(col => {
                    const { v, hands, bb } = cellOf(row, col.name);
                    const self = row.name === col.name;
                    const add = adds(row.name) ? '' : adds(col.name);
                    if (self || bb === null) {
                      return (
                        <td key={col.name} data-cell={`${row.name}|${col.name}`} className={`p-0 rounded-sm ${add}`} style={{ background: self ? 'rgba(55, 53, 47, 0.16)' : 'rgba(55, 53, 47, 0.04)' }} onMouseMove={mini || self ? undefined : e => show(e, row.name, col.name)}>
                          {!self && <span className="sr-only">{row.name} and {col.name} {NEVER_MET}</span>}
                        </td>
                      );
                    }
                    return (
                      <td
                        key={col.name}
                        data-cell={`${row.name}|${col.name}`}
                        data-hands={hands}
                        className={`relative p-0 text-center rounded-sm whitespace-nowrap overflow-hidden ${add}`}
                        style={{ color: TEXT, background: tint(bb), opacity: hands < MIN_PAIR_HANDS ? FAINT : undefined, outline: tip?.row === row.name && tip.col === col.name ? `2px solid ${TEXT}` : undefined }}
                        title={blank ? `${row.name} ${signed(bb)} bb/100 vs ${col.name}, ${plural(hands, 'hand')} together` : undefined}
                        onMouseMove={mini ? undefined : e => show(e, row.name, col.name)}
                      >
                        {!blank && <Fit n={bb} room={room} full={full} px={px} at={mini} move={move} />}
                        <span className="sr-only">{signed(bb)} bb/100 vs {col.name} over {plural(hands, 'hand')} together{v!.pots ? `, ${plural(v!.pots, 'pot')}` : ''}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </motion.div>
        {!mini && !phone && <motion.div layout="position" layoutDependency={mini} transition={move} className="add-in shrink-0 flex flex-col font-bold md:font-medium md:sticky md:right-0 md:bg-white z-[2]" style={{ width: totals }}>
          <span style={{ height: strip, color: MUTED }} className={`shrink-0 flex items-end pl-2 text-body leading-none font-medium ${pin} top-0`} title={TOTAL_TITLE}>Total</span>
          {sorted.map(row => {
            const t = among.get(row.name)!;
            const none = row.hands === 0 || t.hands === 0;
            return (
              <div key={row.name} data-cell={`${row.name}|`} data-hands={t.hands} style={{ ...slot, color: none ? MUTED : netColor(t.bb100), opacity: !none && row.hands < MIN_HANDS ? FAINT : undefined }} className={`flex items-center pl-2 whitespace-nowrap ${adds(row.name)}`}>
                {none ? DASH : <>
                  <span aria-hidden>{totalFig(t.bb100)}</span>
                  <span className="sr-only">{row.name} {signed(t.bb100)} bb/100 against the models shown, over {plural(row.hands, 'hand')} played</span>
                </>}
              </div>
            );
          })}
        </motion.div>}
      </div>
      {phone && (
        <ol className="sticky left-0 w-[100cqw] flex-1 mt-2 grid grid-cols-2 content-evenly gap-x-2 gap-y-0.5 text-small tabular-nums">
          {sorted.map(row => {
            const t = among.get(row.name)!;
            const none = row.hands === 0 || t.hands === 0;
            return (
              <li key={row.name} className={`flex items-center gap-1 min-w-0 h-5 ${adds(row.name)}`}>
                <LLMLogo model={row.name} size={14} />
                <a data-key-name href={modelHref(row.name)} title={row.name} translate="no" className="block min-w-0 max-w-full truncate rounded-sm px-px font-medium" style={{ color: TEXT, background: row.name === leader ? HOT : undefined }}><NameForm name={row.name} /></a>
                <span data-cell={`${row.name}|`} data-hands={t.hands} title={TOTAL_TITLE} className="ml-auto shrink-0 font-bold" style={{ color: none ? MUTED : netColor(t.bb100), opacity: !none && row.hands < MIN_HANDS ? FAINT : undefined }}>{none ? DASH : <><span aria-hidden>{totalFig(t.bb100)}</span><span className="sr-only">{row.name} {signed(t.bb100)} bb/100 against the models shown, over {plural(row.hands, 'hand')} played</span></>}</span>
              </li>
            );
          })}
        </ol>
      )}
      {tip && tipCell && createPortal(
        <div
          ref={tipEl}
          role="tooltip"
          className="absolute z-10 pointer-events-none rounded bg-white px-2.5 py-2 text-body leading-snug tabular-nums w-max"
          style={{ left: 0, top: 0, maxWidth: `min(${TIP_MAX}px, 100% - ${2 * TIP_M}px, 100vw - ${2 * TIP_M}px)`, color: TEXT, boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.2) 0px 3px 8px' }}
        >
          {tipCell.bb === null ? (
            <div><span className="font-bold">{tip.row}</span> and <span className="font-bold">{tip.col}</span> {NEVER_MET}.</div>
          ) : (
            <>
              <div>
                <span className="font-bold">{tip.row}</span>{' '}
                <span className="font-bold" style={{ color: netColor(tipCell.bb) }}>{signed(tipCell.bb)} bb/100</span> against <span className="font-bold">{tip.col}</span>
              </div>
              <div style={{ color: MUTED }}>{plural(tipCell.hands, 'hand')} together, {chips(tipCell.v!.net_chips)} chips.</div>
              {tipCell.hands < MIN_PAIR_HANDS && <div style={{ color: MUTED }}>Under {MIN_PAIR_HANDS} hands together: mostly luck so far.</div>}
            </>
          )}
        </div>,
        tip.host,
      )}
    </div>
  );
});

const pairsOf = (sorted: ModelStats[], bigBlind: number) => sorted.flatMap(row => sorted.filter(col => col !== row).map(col => {
  const v = row.vs?.[col.name];
  const hands = v?.hands ?? 0;
  return { bb: v ? bb100Of(v.net_chips, bigBlind, hands) : null, hands };
}));

export const TopMatchups = memo(function TopMatchups({ models, bigBlind, fitTo }: { models: ModelStats[]; bigBlind: number; fitTo?: string[] }) {
  const sorted = matchupOrder(models, fitTo);
  const top = topMatchups(sorted, bigBlind);
  if (top.length === 0) return <p className="text-body" style={{ color: MUTED }}>No shared pots yet.</p>;
  const tint = pairTint(pairsOf(sorted, bigBlind));
  const side = 'flex items-center gap-1.5 min-w-0 font-medium';
  return (
    <ol aria-label="Matchups: the three pairs with the most telling bb/100 between them" className="flex-1 min-h-0 flex flex-col justify-evenly text-body tabular-nums" style={{ color: TEXT }}>
      {top.map(p => (
        <li key={`${p.a}|${p.b}`} data-pair={`${p.a}|${p.b}`} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3">
          <span className={`${side} justify-end`}><span data-name translate="no" className="truncate">{p.a}</span><LLMLogo model={p.a} size={16} /></span>
          <span className="flex flex-col items-center">
            <span data-bb className="rounded-sm px-2 font-bold whitespace-nowrap" style={{ background: tint(p.bb), opacity: p.hands < MIN_PAIR_HANDS ? FAINT : undefined }}>{signed(p.bb)} bb/100</span>
            <span data-hands className="text-small whitespace-nowrap" style={{ color: MUTED }}>{plural(p.hands, 'hand')} together</span>
          </span>
          <span className={side}><LLMLogo model={p.b} size={16} /><span data-name translate="no" className="truncate">{p.b}</span></span>
        </li>
      ))}
    </ol>
  );
});
