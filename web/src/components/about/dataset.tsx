'use client';

import { ArrowRight } from '@phosphor-icons/react';
import { motion, useReducedMotion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import LLMLogo from '@/components/LLMLogo';
import { netColor } from '@/lib/stats';
import { RULE, Waitlist } from '@/components/about/content';
import { useLive } from '@/components/about/live';
import { FULL_ROW_COLUMNS } from '@/lib/aboutTurn';
import {
  CARD_RE, DATA_COLS, EMPTY_LOG, MORE_HINT, RED_SUITS, cellText, didOf, logDecisions, moreLabel, netText, reasonOf, rowLabel,
  type ColKey, type DataRow,
} from '@/lib/aboutData';
import { CONTROL } from '@/lib/controls';
import { SPACE } from '@/lib/spacing';
import { BLUE, EASE_CURVE, MUTED } from '@/lib/tokens';

export const WAITLIST_INPUT = 'about-dataset-waitlist';

export function useDataLog() {
  const { tables, log: kept } = useLive();
  const [log, setLog] = useState(EMPTY_LOG);
  const next = kept ?? logDecisions(log, tables.map(t => ({ key: t.key, gameState: t.gameState, display: t.display, startingStack: t.startingStack })));
  if (!kept && next !== log) setLog(next);
  return next;
}

const COL_W: Record<ColKey | 'more', string> = {
  model: 'w-px', saw: 'w-[42%]', did: 'w-px', why: 'w-[58%]', result: 'w-px', more: 'w-px',
};
const SHRINK: Partial<Record<ColKey, true>> = { saw: true, why: true };
const ROW_H = 40;
const PHONE_ROWS = 9;
const MORE_FADE = 'linear-gradient(to right, black, transparent 92%)';
const FLASH = 'rgba(35, 131, 226, 0.22)';
const LINK = 'inline-flex items-center gap-s1 font-semibold whitespace-nowrap rounded-sm hover:underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)]';
const MORE_TEXT = moreLabel(FULL_ROW_COLUMNS);
const MORE_TITLE = `See all ${FULL_ROW_COLUMNS} columns of one row`;

function Cards({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(CARD_RE)) {
    const i = m.index ?? 0;
    if (i > at) parts.push(text.slice(at, i));
    const red = RED_SUITS.includes(m[0].slice(-1));
    parts.push(<span key={i} className={`font-semibold whitespace-nowrap ${red ? 'text-red-600' : ''}`}>{m[0]}</span>);
    at = i + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

function Result({ r }: { r: DataRow }) {
  const reduce = useReducedMotion();
  const [waited] = useState(r.net === null);
  const flash = waited && r.net !== null && !reduce;
  return (
    <motion.span key={r.net === null ? 'wait' : 'net'} className="inline-block rounded-sm px-s1 -mx-s1 whitespace-nowrap font-semibold"
      initial={flash ? { backgroundColor: FLASH } : false} animate={{ backgroundColor: 'rgba(35, 131, 226, 0)' }} transition={{ duration: 1.2, ease: EASE_CURVE }}
      style={{ color: r.net === null ? MUTED : netColor(r.net) }}>
      {netText(r.net, r.bb)}
    </motion.span>
  );
}

function Did({ r, block = false }: { r: DataRow; block?: boolean }) {
  const d = didOf(r);
  return (
    <span title={cellText(r, 'did')} className={`${block ? 'flex flex-wrap' : 'flex whitespace-nowrap'} items-baseline gap-x-s2 min-w-0`}>
      <span className={`font-semibold ${block ? 'truncate' : 'shrink-0'}`}>{d.move}</span>
      {d.note && <span className="text-small truncate" style={{ color: MUTED }}>{d.note}</span>}
    </span>
  );
}

function Why({ r, clamp = true }: { r: DataRow; clamp?: boolean }) {
  const t = cellText(r, 'why');
  const none = !reasonOf(r);
  return <span title={none ? undefined : t} className={`${clamp ? 'block truncate' : 'break-words'}`} style={none ? { color: MUTED } : undefined}>{t}</span>;
}

const MODEL_LOGO = 14;
function ModelName({ name }: { name: string }) {
  return <span className="flex items-center gap-s2 min-w-0 whitespace-nowrap"><LLMLogo model={name} size={MODEL_LOGO} /><span translate="no" title={name} className="font-semibold">{name}</span></span>;
}

function Cell({ r, k }: { r: DataRow; k: ColKey }) {
  const t = cellText(r, k);
  switch (k) {
    case 'model': return <ModelName name={r.model} />;
    case 'saw': return <span title={t} className="block truncate"><Cards text={t} /></span>;
    case 'did': return <Did r={r} />;
    case 'why': return <Why r={r} />;
    case 'result': return <Result r={r} />;
  }
}

export function FrameHead({ children, clear = true }: { children: React.ReactNode; clear?: boolean }) {
  return <div className={`mb-s1 flex items-center gap-s3 h-8 ${clear ? 'md:pr-[180px] max-md:pr-[150px]' : ''} shrink-0 min-w-0 whitespace-nowrap`}>{children}</div>;
}

function MoreLink({ onOpen, phone = false }: { onOpen: () => void; phone?: boolean }) {
  return (
    <button type="button" {...{ [phone ? 'data-more-link' : 'data-more']: '' }} title={MORE_TITLE} onClick={onOpen}
      className={`${LINK} ${phone ? 'md:hidden self-start text-body' : 'h-8 w-full px-s2'}`} style={{ color: BLUE }}>
      {MORE_TEXT}
      <ArrowRight size={13} weight="bold" aria-hidden />
    </button>
  );
}

export function DatasetView({ log, lit, hands, names, onRow }: { log: ReturnType<typeof useDataLog>; lit: string | null; hands: number | null; names: string[]; onRow: (r: DataRow | null) => void }) {
  const litRow = log.rows.find(r => r.key === lit);
  const [room, roomSize] = useSize<HTMLDivElement>();
  const [foot, footSize] = useSize<HTMLDivElement>();
  const fits = roomSize.h > 0 ? Math.max(1, Math.floor((roomSize.h - footSize.h - SPACE.s2 - CONTROL.md.h - 2) / ROW_H)) : log.rows.length;
  const rows = log.rows.slice(0, fits);
  const rowH = rows.length >= fits && roomSize.h > 0 ? Math.min(ROW_H + SPACE.s2, Math.floor((roomSize.h - footSize.h - SPACE.s2 - CONTROL.md.h - 2) / fits)) : ROW_H;
  return (
    <div className="relative h-full flex flex-col min-h-0">
      <FrameHead clear={false}>
        <h3 className="caps">The dataset</h3>
        <span data-lit-label className="text-body font-semibold tabular-nums truncate" style={{ color: BLUE }}>{litRow ? rowLabel(litRow.hand, litRow.turn) : ''}</span>
        <span className="ml-auto shrink-0 text-body tabular-nums" style={{ color: MUTED }}>{hands !== null ? `${hands.toLocaleString('en-US')} hands recorded` : ''}</span>
      </FrameHead>
      <div ref={room} className="min-h-0 flex-1 flex flex-col gap-s2">
        <div className="min-h-0 max-md:hidden">
          <div className="overflow-hidden rounded-lg" style={{ boxShadow: `inset 0 0 0 1px ${RULE}` }}>
            <table aria-label="The dataset" className="w-full text-body leading-5 tabular-nums">
              <colgroup>{[...DATA_COLS.map(c => c.k), 'more' as const].map(k => <col key={k} className={COL_W[k]} />)}</colgroup>
              <thead>
                <tr className="h-8 text-left" style={{ color: MUTED, boxShadow: `inset 0 -1px 0 ${RULE}` }}>
                  {DATA_COLS.map(c => (
                    <th key={c.k} scope="col" data-col={c.k} className={`px-s2 font-semibold whitespace-nowrap ${COL_W[c.k]}`}>
                      {c.label}
                      {c.k === 'model' && <span aria-hidden className="flex flex-col h-0 invisible">{names.map(n => <ModelName key={n} name={n} />)}</span>}
                    </th>
                  ))}
                  <th scope="col" data-col="more" className="p-0 font-semibold w-px"><MoreLink onOpen={() => onRow(null)} /></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const on = r.key === lit;
                  return (
                    <motion.tr key={r.key} data-lit={on || undefined}
                      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: EASE_CURVE }}
                      style={{ height: rowH, boxShadow: `inset 0 -1px 0 ${RULE}${on ? `, inset 2px 0 0 ${BLUE}` : ''}`, ...(on ? { background: 'rgba(35, 131, 226, 0.08)' } : null) }}>
                      {DATA_COLS.map(c => <td key={c.k} data-cell={c.k} className={`px-s2 align-middle whitespace-nowrap overflow-hidden ${SHRINK[c.k] ? 'max-w-0' : ''}`}><Cell r={r} k={c.k} /></td>)}
                      <td data-cell="more" aria-hidden onClick={() => onRow(r)} className="px-s2 cursor-pointer" style={{ maskImage: MORE_FADE, WebkitMaskImage: MORE_FADE }}>
                        <span className="block h-1.5 w-full rounded-full bg-[rgba(55,53,47,0.09)]" />
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
            {!log.rows.length && <p className="px-s2 py-s3 text-body" style={{ color: MUTED }}>No decisions yet; each one arrives here as a model acts.</p>}
          </div>
        </div>
        <ol aria-label="The dataset" data-dataset-cards className="md:hidden flex flex-col rounded-lg" style={{ boxShadow: `inset 0 0 0 1px ${RULE}` }}>
          {log.rows.slice(0, PHONE_ROWS).map(r => (
            <li key={r.key} data-lit={r.key === lit || undefined} className="flex flex-col gap-s1 px-s3 py-s2 text-small leading-snug min-w-0" style={{ boxShadow: `inset 0 -1px 0 ${RULE}` }}>
              <span className="flex items-baseline justify-between gap-s3 min-w-0"><Cell r={r} k="model" /><Result r={r} /></span>
              <span data-saw className="break-words" style={{ color: MUTED }}><Cards text={cellText(r, 'saw')} /></span>
              <Did r={r} block />
              <Why r={r} />
            </li>
          ))}
          {!log.rows.length && <li className="px-s3 py-s3 text-body" style={{ color: MUTED }}>No decisions yet; each one arrives here as a model acts.</li>}
        </ol>
        <MoreLink phone onOpen={() => onRow(null)} />
        <div ref={foot}>
        <p className="text-body" style={{ color: MUTED }}>
          <span>{MORE_HINT}</span>
        </p>
        </div>
      </div>
      <div className="mt-auto pt-s3 shrink-0"><Waitlist id={WAITLIST_INPUT} /></div>
    </div>
  );
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const read = () => setSize(s => (s.w === e.clientWidth && s.h === e.clientHeight ? s : { w: e.clientWidth, h: e.clientHeight }));
    const ro = new ResizeObserver(read);
    ro.observe(e);
    read();
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}
