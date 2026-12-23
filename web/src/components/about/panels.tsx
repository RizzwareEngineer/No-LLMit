'use client';

import { X } from '@phosphor-icons/react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import type { Highlight, Part } from '@/components/about/highlight';
import type { PanelName, Side } from '@/components/about/panelState';
import { SECTION_LABEL, promptSections } from '@/components/about/promptSections';
import { rowLabel } from '@/components/about/rowWords';
import { replyText, type DataRow } from '@/lib/aboutData';
import { EXAMPLE, replySegs, rowGroups } from '@/lib/aboutTurn';
import { SYSTEM_PROMPT } from '@/lib/systemPrompt';
import { BLUE, EASE_CURVE, MUTED, TEXT } from '@/lib/tokens';

const LIT_TEXT = { background: 'rgba(35, 131, 226, 0.18)', color: TEXT } as const;
const DIM = 'opacity-35';
const STRONG_TEXT = { background: 'rgba(35, 131, 226, 0.28)', color: TEXT, boxShadow: `inset 0 -2px 0 ${BLUE}` } as const;
const QUIET_TEXT = { background: 'rgba(35, 131, 226, 0.05)' } as const;
const BOX = { background: 'rgba(55, 53, 47, 0.04)', color: TEXT } as const;

const hover = (point: (on: boolean) => void) => ({
  onPointerEnter: () => point(true),
  onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') point(false); },
});

function Block({ id, title, note, lit = false, dim = false, onHover, pre = true, children }: { id: string; title?: string; note?: string; lit?: boolean; dim?: boolean; onHover?: (on: boolean) => void; pre?: boolean; children: React.ReactNode }) {
  return (
    <section data-prompt={id} data-lit={lit || undefined} aria-labelledby={title ? `about-${id}` : undefined}
      {...(onHover && hover(onHover))}
      className={`flex flex-col gap-s2 min-w-0 motion-safe:transition-opacity ${dim ? DIM : ''}`}>
      {title && <h4 id={`about-${id}`} className="flex items-baseline gap-s2 caps whitespace-nowrap motion-safe:transition-colors" style={{ color: lit ? BLUE : MUTED }}>
        <span>{title}</span>
        {note && <span className="normal-case tracking-normal font-normal truncate">{note}</span>}
      </h4>}
      <div data-prompt-text className={`px-s3 py-s2 rounded-r text-body leading-normal break-words border-l-2 motion-safe:transition-colors ${pre ? 'whitespace-pre-wrap' : ''}`}
        style={{ ...BOX, borderColor: lit ? BLUE : 'transparent' }}>
        {children}
      </div>
    </section>
  );
}

type PanelProps = { side: Side; onClose: () => void };

function Panel({ name, title, whole = false, side, note, onClose, children }: PanelProps & { name: PanelName; title: string; whole?: boolean; note?: string; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const from = whole ? { opacity: 0, y: -12 } : { opacity: 0, x: side === 'left' ? -16 : 16 };
  const place = whole ? 'md:top-s4 md:inset-x-s4 md:max-h-[calc(100%-32px)]'
    : `md:top-[52px] md:w-[45%] md:max-h-[calc(100%-68px)] ${side === 'left' ? 'md:left-s4' : 'md:right-s4'}`;
  return (
    <motion.div ref={ref} role="dialog" aria-labelledby={`about-detail-${name}-title`} id={`about-detail-${name}`} data-detail={name} tabIndex={-1}
      initial={from} animate={{ opacity: 1, x: 0, y: 0 }} exit={from} transition={reduce ? { duration: 0 } : { duration: 0.24, ease: EASE_CURVE }}
      className={`z-50 flex flex-col bg-white outline-none rounded-lg md:absolute md:h-fit ${place} max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[80svh] max-md:rounded-b-none`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.12) 0px 8px 28px' }}>
      <div className="flex items-center justify-between gap-s3 h-8 shrink-0 mx-s4 mt-s3 mb-s2">
        <h3 id={`about-detail-${name}-title`} className="flex items-baseline gap-s2 min-w-0 whitespace-nowrap">
          <span className="text-lead font-bold">{title}</span>
          {note && <span data-detail-note className="text-body truncate" style={{ color: MUTED }}>{note}</span>}
        </h3>
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}
          className="grid place-items-center size-8 -mr-s2 shrink-0 rounded-full hover:bg-[rgba(55,53,47,0.06)] outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: TEXT }}>
          <X size={16} weight="bold" aria-hidden />
        </button>
      </div>
      <div className="panel-scroll min-h-0 overflow-auto px-s4 pb-s4 [--bar-k:1]">{children}</div>
    </motion.div>
  );
}

type Asked = { model: string; input: string };

export function PromptsPanel({ asked, highlight: { part, point }, ...panel }: PanelProps & { asked: Asked | null; highlight: Highlight }) {
  const inUser = part !== null && part !== 'system';
  return (
    <Panel name={1} title="The prompts" note={asked ? `sent to ${asked.model}` : 'an example'} {...panel}>
      <div className="flex flex-col gap-s4">
        <Block id="system" title="System prompt" lit={part === 'system'} dim={inUser} onHover={on => point('system', on)}>
          {SYSTEM_PROMPT}
        </Block>
        <Block id="user" title="User prompt" lit={inUser} dim={part === 'system'} pre={false}>
          <div className="flex flex-col gap-s3">
            {promptSections((asked ?? EXAMPLE).input).map(({ id, text }, i) => (
              <section key={i} data-prompt-section={id} data-lit={part === id || undefined} {...hover(on => point(id, on))} onClick={() => point(id, true)}
                className={`flex flex-col gap-s1 rounded -mx-s1 px-s1 motion-safe:transition-[background-color,opacity] ${inUser && part !== id ? DIM : ''}`}
                style={part === id ? { ...LIT_TEXT, boxShadow: `inset 3px 0 0 ${BLUE}` } : undefined}>
                <h5 className="caps" style={{ color: part === id ? BLUE : MUTED }}>{SECTION_LABEL[id]}</h5>
                <p className="whitespace-pre-wrap">{text}</p>
              </section>
            ))}
          </div>
        </Block>
      </div>
    </Panel>
  );
}

function ReplyWords({ part, lit, point, children }: { part: Part; lit: boolean | 'strong'; point: Highlight['point']; children: string }) {
  return (
    <span data-reply-part={part} data-lit={lit || undefined} {...hover(on => point(part, on))} onClick={() => point(part, true)}
      className="rounded-sm cursor-default motion-safe:transition-[background-color] [box-decoration-break:clone]" style={lit === 'strong' ? STRONG_TEXT : lit ? LIT_TEXT : QUIET_TEXT}>
      {children}
    </span>
  );
}

export function ReplyPanel({ answered, highlight: { part, point }, ...panel }: PanelProps & { answered: DataRow | null; highlight: Highlight }) {
  return (
    <Panel name={2} title="The reply" note={answered ? `from ${answered.model}` : 'an example'} {...panel}>
      <Block id="reply" lit>
        {replySegs(replyText(answered ?? EXAMPLE)).map((line, i) => (
          <span key={i} className={`motion-safe:transition-opacity ${part && !line.some(s => s.part === part) ? DIM : ''}`}>
            {i > 0 && '\n'}
            {line.map((s, j) => (s.part ? <ReplyWords key={j} part={s.part} lit={!part || (part === s.part && 'strong')} point={point}>{s.text}</ReplyWords> : <span key={j}>{s.text}</span>))}
          </span>
        ))}
      </Block>
    </Panel>
  );
}

const fieldText = (v: unknown) => (typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v)?.replace(/,"/g, ', "').replace(/},{/g, '}, {').replace(/":/g, '": ') ?? 'null');

export function RowPanel({ row, ...panel }: PanelProps & { row: DataRow | null }) {
  return (
    <Panel name={3} title="One row of the dataset" whole note={row ? rowLabel(row.hand, row.turn) : 'an example'} {...panel}>
      <div className="flex flex-col gap-s4 text-body leading-normal">
        <p>The main columns of one row. <span style={{ color: MUTED }}>Grey values are examples.</span></p>
        <div className="md:columns-2 md:gap-x-s6">
          {rowGroups(row ?? EXAMPLE, row !== null).map(g => (
            <section key={g.k} aria-labelledby={`about-row-${g.k}`} className="break-inside-avoid pb-s4 flex flex-col gap-s1 min-w-0">
              <h4 id={`about-row-${g.k}`} className="caps">{g.title}</h4>
              <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-s3 gap-y-s1 rounded px-s3 py-s2 text-small leading-snug" style={BOX}>
                {g.fields.map(([k, v, real]) => (
                  <div key={k} className="contents">
                    <dt style={{ color: MUTED }}>{k}</dt>
                    <dd data-row-field={k} className="break-words min-w-0" style={real ? undefined : { color: MUTED }}>{fieldText(v)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </Panel>
  );
}

const CAVEATS = [
  ['No memory between hands.', 'A model doesn’t remember how anyone played earlier, not even its own last hand.'],
  ['No tells or leaks.', 'The only information is the action on the table.'],
  ['An illegal or unreadable reply gets one retry.', 'If that fails too, it checks if it can, otherwise folds.'],
];

export function CaveatsPanel(panel: PanelProps) {
  return (
    <Panel name="caveats" title="Caveats" whole {...panel}>
      <div className="flex flex-col gap-s4 text-lead leading-normal">
        {CAVEATS.map(([head, line]) => (
          <div key={head} className="flex flex-col">
            <p className="font-bold">{head}</p>
            <p style={{ color: MUTED }}>{line}</p>
          </div>
        ))}
      </div>
    </Panel>
  );
}
