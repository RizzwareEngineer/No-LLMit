'use client';

import { ArrowRight, ArrowUpRight, ArrowsClockwise, CaretRight, Heart, X } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { CARD_SHADOW, Segmented, TITLE } from '@/components/ui';
import PlaySoonButton from '@/components/PlaySoonButton';
import LLMLogo from '@/components/LLMLogo';
import { OPEN_STATS } from '@/components/Section';
import type { GameState } from '@/lib/api';
import type { DisplayState } from '@/lib/stream';
import { BLUE, MUTED, TEXT, netColor, seatedModels, signed } from '@/lib/stats';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT, SYSTEM_PROMPT } from '@/lib/systemPrompt';
import {
  CAVEATS, Caveats, Code, DATASET_DATE, Eyebrow, Footer, HANDS_A_DAY, LABEL, Label, PromptDialog, RULE, SPONSORS, Thesis,
  Waitlist, type View,
} from '@/components/about/content';
import { LiveProvider, LiveTable, stepMark, useLive, useStep, type Draft, type Mark, type Step } from '@/components/about/live';

// Four drafts of a shorter About, on /about?about=a, b, c or d (owner, 2026-11-28: "the amount of text is just a little bit
// too much still ... keep the table running"). Each keeps the six things About must say (how it works, the system
// prompt, the user prompt, the caveats, the hours, what's next), shows a few lines at first and the rest on demand, and
// puts the live table on the page as the thing being explained.
//   a: the table explains itself: four numbered steps that follow the live hand on the table, the rest on tabs under them.
//   b: one hand, annotated: the prompts in a code viewer beside the table; opening a part rings where it is on the table.
//   c: six cards: one small card per topic beside the table; a card opens over the cards, the table plays on.
//   d: a and b merged: five steps under the live table; beside them the step in focus's own content (the game state, the
//      two prompts, the reply, a dataset row, the stats), its parts lighting the table and the table's parts lighting them.
// The copy is About's own (about/content.tsx, lib/systemPrompt.ts), cut down; nothing here states a new fact.

const WIDE = 'max-w-[1264px]';

// The header every draft shares: who we are in two lines, and the ask as one pill.
function Head() {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
      <div className="flex flex-col gap-2 min-w-0">
        <Eyebrow />
        <Thesis as="h1" />
        <p>LLMs play No-Limit Hold&apos;em against each other, live.</p>
      </div>
      <Sponsor />
    </header>
  );
}

// "Keep the table running" as the page's one filled button: the donation card's ask, in a line.
function Sponsor() {
  return (
    <a
      href={SPONSORS}
      target="_blank"
      rel="noopener noreferrer"
      data-sponsor
      className="flex items-center gap-2 rounded-full px-4 py-2 text-[15px] font-medium text-white shadow-sm hover:brightness-110 transition-[filter] whitespace-nowrap"
      style={{ background: BLUE }}
    >
      <Heart size={15} weight="fill" aria-hidden />
      Keep the table running
      <ArrowUpRight size={13} weight="bold" aria-hidden />
    </a>
  );
}

// The hours, short: the window as the figure, then the volume, then why donations matter (About's Hours, cut).
function HoursBody() {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[20px] leading-8 font-bold tabular-nums">9am to 9pm ET</p>
      <p>Every day, about {HANDS_A_DAY} hands a day.</p>
      <Label>Every decision is a paid model call, so donations keep the models seated.</Label>
    </div>
  );
}

// What's next, short: the Play button, the dataset and its waitlist (About's Next, its second reason cut).
function NextBody() {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex"><PlaySoonButton /></div>
      <div className="flex flex-col gap-0.5">
        <p className="font-bold">An open-source dataset by {DATASET_DATE}.</p>
        <Label>LLMs are terrible at poker today, and we think there&apos;s a huge unlock in changing that.</Label>
      </div>
      <Waitlist />
    </div>
  );
}

// The four steps of a turn (how it works), each with the line it shows when it is the step in focus.
const STEPS: { n: Step; title: string; line: string }[] = [
  { n: 1, title: 'The engine deals.', line: 'A 9-handed No-Limit cash game.' },
  { n: 2, title: 'The model gets the prompts.', line: 'The same two prompts for every model.' },
  { n: 3, title: 'It answers.', line: 'An action, an amount and a short reason.' },
  { n: 4, title: 'The engine checks the move.', line: 'An illegal or unreadable reply gets one retry.' },
];

// The steps as a rail: the one the live hand is on is lit (its number filled, its line shown); a click holds a step lit
// (its mark stays on the table) until "Follow the live hand". Every line's room is kept, so lighting one moves nothing.
function Rail({ s, as: H = 'h2', label = true }: { s: ReturnType<typeof useStep>; as?: 'h2' | 'h3'; label?: boolean }) {
  return (
    <section aria-labelledby="about-how" data-item="how" className="flex flex-col gap-3">
      <div className={`flex items-baseline gap-4 ${label ? 'justify-between' : 'justify-end'}`}>
        <H id="about-how" className={label ? LABEL : 'sr-only'} style={{ color: MUTED }}>How it works</H>
        {/* The live state or the way back to it, in one place of one width (no shift). */}
        <span className="text-[13px] whitespace-nowrap min-w-[150px] text-right">
          {s.pinned ? (
            <button type="button" onClick={() => s.setPinned(null)} className="font-medium hover:underline" style={{ color: BLUE }}>Follow the live hand</button>
          ) : (
            <span className="inline-flex items-center gap-1.5" style={{ color: MUTED }}>
              <span aria-hidden className="size-1.5 rounded-full bg-[rgb(224,62,62)] motion-safe:animate-pulse" />Following the live hand
            </span>
          )}
        </span>
      </div>
      <ol className="flex flex-col">
        {STEPS.map(st => {
          const on = s.step === st.n;
          return (
            <li key={st.n}>
              <button
                type="button"
                data-open="how"
                aria-pressed={s.pinned === st.n}
                onClick={() => s.setPinned(s.pinned === st.n ? null : st.n)}
                className="w-full flex items-start gap-3 rounded-md px-2 py-1.5 -mx-2 text-left hover:bg-[rgba(55,53,47,0.04)]"
              >
                <span
                  className="mt-px grid place-items-center size-6 shrink-0 rounded-full text-[13px] font-bold tabular-nums motion-safe:transition-colors"
                  style={on ? { background: BLUE, color: 'white' } : { boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED }}
                >
                  {st.n}
                </span>
                <span className="flex flex-col min-w-0">
                  <span data-copy className={`font-bold whitespace-nowrap ${on ? '' : 'opacity-70'}`}>{st.title}</span>
                  <span data-copy className={`text-[14px] leading-normal whitespace-nowrap ${on ? '' : 'invisible'}`} style={{ color: MUTED }}>{st.line}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// Tabs whose panels share one cell as tall as the tallest, so a switch moves nothing under them. ← → move along them.
function Tabs({ tabs, initial = 0 }: { tabs: { id: string; label: string; opens: string; body: React.ReactNode }[]; initial?: number }) {
  const [at, setAt] = useState(initial);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const uid = useId();
  const onKey = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (at + d + tabs.length) % tabs.length;
    setAt(i);
    refs.current[i]?.focus();
  };
  return (
    <div className="flex flex-col">
      <div role="tablist" aria-label="More about No-LLMit" onKeyDown={onKey} className="flex gap-6 border-b" style={{ borderColor: RULE }}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={el => { refs.current[i] = el; }}
            type="button"
            role="tab"
            data-open={t.opens}
            id={`${uid}-tab-${i}`}
            aria-selected={i === at}
            aria-controls={`${uid}-panel-${i}`}
            tabIndex={i === at ? 0 : -1}
            onClick={() => setAt(i)}
            className={`${LABEL} -mb-px py-2.5 border-b-2 whitespace-nowrap`}
            style={{ color: i === at ? TEXT : MUTED, borderColor: i === at ? TEXT : 'transparent' }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="mt-3.5 grid items-start [&>*]:[grid-area:1/1]">
        {tabs.map((t, i) => (
          <section
            key={t.id}
            role="tabpanel"
            id={`${uid}-panel-${i}`}
            aria-labelledby={`${uid}-tab-${i}`}
            data-item={t.id}
            className={i === at ? '' : 'invisible'}
          >
            {t.body}
          </section>
        ))}
      </div>
    </div>
  );
}

// The two prompts, each a heading, a line and the way to read it whole (the prompt dialog).
function Prompts({ open }: { open: (v: View) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5" data-item="system">
        <h3 className="font-bold">The system prompt</h3>
        <button type="button" data-open="system" aria-haspopup="dialog" onClick={() => open('system')} className="self-start font-medium hover:underline" style={{ color: BLUE }}>Show the full prompt</button>
      </div>
      <div className="flex flex-col gap-0.5" data-item="user">
        <h3 className="font-bold">The user prompt</h3>
        <button type="button" data-open="user" aria-haspopup="dialog" onClick={() => open('user')} className="self-start font-medium hover:underline" style={{ color: BLUE }}>Show the prompt and the reply</button>
      </div>
    </div>
  );
}

// The table's box: as wide as `w` allows and short enough that the table, its caption and the page's header fit the
// window (`room`: what the rest of the screen takes), never under `min`.
const tableW = (w: number, room: number, min: number) => `max(${min}px, min(${w}px, calc((100svh - ${room}px) * 1000 / 642)))`;

// ---- Draft A: the table explains itself ----
function DraftA() {
  const { actor } = useLive();
  const s = useStep();
  const [view, setView] = useState<View | null>(null);
  return (
    <>
      <div className="flex flex-col gap-6 md:grid md:grid-cols-[auto_400px] md:gap-x-12 md:items-start">
        <LiveTable marks={[stepMark(s.step, actor)]} className="md:w-[var(--tw)]" />
        <div className="flex flex-col gap-6 min-w-0">
          <Rail s={s} />
          <Tabs tabs={[
            { id: 'prompts', label: 'Prompts', opens: 'system user', body: <Prompts open={setView} /> },
            { id: 'caveats', label: 'Caveats', opens: 'caveats', body: <Caveats /> },
            { id: 'hours', label: 'Hours', opens: 'hours', body: <HoursBody /> },
            { id: 'next', label: 'What’s next', opens: 'next', body: <NextBody /> },
          ]} />
        </div>
      </div>
      <PromptDialog view={view} onView={setView} />
    </>
  );
}

// ---- Draft B: one hand, annotated ----
// The prompts in parts, each with where it shows on the live table (its marks).
type Part = { title: string; text: string; marks: (actor: number, seats: number) => Mark[] };
const seatSel = (i: number) => `[data-seat="${i}"]`;
const paras = (t: string) => t.split('\n\n');
const SYS = paras(SYSTEM_PROMPT), USR = paras(EXAMPLE_USER_PROMPT);
const PARTS: Record<'system' | 'user' | 'reply', Part[]> = {
  system: [
    { title: 'The role', text: SYS[0], marks: () => [] },
    { title: 'What each message gives', text: SYS[1], marks: (a, n) => Array.from({ length: n }, (_, i) => ({ n: '', sel: seatSel(i) })).concat(a >= 0 ? [{ n: 'You', sel: seatSel(a) }] : []) },
    { title: 'How to reply', text: SYS[2], marks: () => [{ n: 3, sel: '[data-caption]' }] },
  ],
  user: [
    { title: 'Blinds', text: USR[0], marks: () => [{ n: '', sel: '[data-pot] || [data-felt]' }] },
    { title: 'Opponents', text: USR[1], marks: (a, n) => Array.from({ length: n }, (_, i) => i).filter(i => i !== a).map(i => ({ n: '', sel: seatSel(i) })) },
    { title: 'You', text: USR[2], marks: a => (a >= 0 ? [{ n: 'You', sel: seatSel(a) }] : []) },
    { title: 'The action so far', text: USR[3], marks: () => [{ n: '', sel: '[data-felt-cards]' }] },
    { title: 'Legal actions', text: USR[4], marks: a => (a >= 0 ? [{ n: 'You', sel: seatSel(a) }] : []) },
  ],
  reply: [{ title: 'The reply', text: EXAMPLE_REPLY, marks: () => [{ n: 3, sel: '[data-caption]' }] }],
};
const VIEWER: { label: string; value: keyof typeof PARTS }[] = [
  { label: 'System prompt', value: 'system' }, { label: 'User prompt', value: 'user' }, { label: 'Reply', value: 'reply' },
];
const lineCount = (t: string) => { const n = t.split('\n').length; return `${n} line${n > 1 ? 's' : ''}`; };

function Viewer({ onMarks }: { onMarks: (m: Mark[]) => void }) {
  const { actor, gameState } = useLive();
  const seats = gameState?.players.length ?? 0;
  const [tab, setTab] = useState<keyof typeof PARTS>('user');
  const [open, setOpen] = useState<Set<string>>(() => new Set(['system:0', 'user:2', 'reply:0']));
  const [hot, setHot] = useState<string | null>(null);
  const parts = PARTS[tab];
  const key = (i: number) => `${tab}:${i}`;
  // The part under the pointer or focus is ringed on the table; else the last part opened.
  const lit = hot ?? [...open].filter(k => k.startsWith(`${tab}:`)).at(-1) ?? null;
  const litPart = lit ? parts[+lit.split(':')[1]] : null;
  const marks = litPart ? litPart.marks(actor, seats) : [];
  const sig = JSON.stringify(marks);
  useEffect(() => onMarks(JSON.parse(sig)), [sig, onMarks]);
  const all = parts.every((_, i) => open.has(key(i)));
  const toggle = (k: string) => setOpen(o => { const n = new Set(o); if (n.has(k)) n.delete(k); else { n.delete(k); n.add(k); } return n; });
  const setAll = () => setOpen(o => { const n = new Set([...o].filter(k => !k.startsWith(`${tab}:`))); if (!all) parts.forEach((_, i) => n.add(key(i))); return n; });
  return (
    <div className="flex flex-col min-h-0 max-md:flex-1 rounded-lg bg-white" style={{ boxShadow: CARD_SHADOW }}>
      <div className="flex items-center justify-between gap-3 px-3 py-2.5 border-b" style={{ borderColor: RULE }}>
        <Segmented label="Show" options={VIEWER} value={tab} onChange={v => { setTab(v); setHot(null); }} />
        <button type="button" data-open={tab} onClick={setAll} className="text-[14px] font-medium hover:underline whitespace-nowrap" style={{ color: BLUE }}>
          {all ? 'Collapse all' : 'Show all'}
        </button>
      </div>
      <h3 className="sr-only">{tab === 'system' ? 'The system prompt' : tab === 'user' ? 'The user prompt' : 'The reply'}</h3>
      <div data-item={tab} role="region" aria-label={VIEWER.find(v => v.value === tab)!.label} tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]">
        {parts.map((p, i) => {
          const k = key(i), on = open.has(k);
          return (
            <div key={k} className="border-b last:border-b-0" style={{ borderColor: RULE }} onPointerEnter={() => setHot(k)} onPointerLeave={() => setHot(h => (h === k ? null : h))}>
              <button
                type="button"
                aria-expanded={on}
                onClick={() => toggle(k)}
                onFocus={() => setHot(k)}
                onBlur={() => setHot(h => (h === k ? null : h))}
                className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-[rgba(55,53,47,0.03)]"
                style={lit === k ? { background: 'rgba(35, 131, 226, 0.06)' } : undefined}
              >
                <CaretRight size={12} weight="bold" aria-hidden className="shrink-0 motion-safe:transition-transform" style={{ transform: on ? 'rotate(90deg)' : 'none', color: MUTED }} />
                <span className="flex-1 font-medium text-[15px]">{p.title}</span>
                <span className="text-[13px] tabular-nums" style={{ color: MUTED }}>{lineCount(p.text)}</span>
              </button>
              {on && <div className="px-3 pb-3"><Code>{p.text}</Code></div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// A one-line card whose "More" opens the topic over the page above it (a popover), so nothing below it moves.
function MoreCard({ id, title, line, children }: { id: string; title: string; line: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), more = useRef<HTMLButtonElement>(null), head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    head.current?.focus();
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); more.current?.focus(); } };
    document.addEventListener('pointerdown', off);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', off); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={box} className="relative min-w-0">
      <section className="flex flex-col gap-0.5 rounded-lg bg-white px-3.5 py-2.5 h-full" style={{ boxShadow: CARD_SHADOW }}>
        <h2 className={LABEL} style={{ color: MUTED }}>{title}</h2>
        <p className="text-[15px] whitespace-nowrap truncate">{line}</p>
        <button ref={more} type="button" data-open={id} aria-expanded={open} onClick={() => setOpen(o => !o)} className="self-start text-[14px] font-medium hover:underline" style={{ color: BLUE }}>{open ? 'Less' : 'More'}</button>
      </section>
      {open && (
        <div role="dialog" aria-label={title} data-item={id} className="absolute z-40 left-0 bottom-full mb-2 w-[min(440px,calc(100vw-24px))] max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:mb-0 max-md:w-auto max-md:rounded-b-none max-md:max-h-[80svh] max-md:overflow-y-auto rounded-lg bg-white p-4 flex flex-col gap-3" style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0 0 0 1px, rgba(15, 15, 15, 0.2) 0 8px 24px' }}>
          <div className="flex items-start gap-3">
            <h3 ref={head} tabIndex={-1} className={`flex-1 outline-none ${TITLE}`}>{title}</h3>
            <button type="button" onClick={() => { setOpen(false); more.current?.focus(); }} aria-label="Close" className="shrink-0 p-1.5 -m-1 rounded hover:bg-[rgba(55,53,47,0.06)]"><X size={18} aria-hidden /></button>
          </div>
          {children}
        </div>
      )}
    </div>
  );
}

function DraftB() {
  const [marks, setMarks] = useState<Mark[]>([]);
  return (
    <div className="flex flex-col gap-6 md:grid md:grid-cols-[auto_460px] md:gap-x-10">
      <div className="max-md:contents flex flex-col gap-4 min-w-0 md:w-[var(--tw)]">
        <LiveTable marks={marks} className="max-md:order-1" />
        <div className="max-md:order-3 grid grid-cols-1 md:grid-cols-3 gap-3">
          <MoreCard id="caveats" title="Caveats" line="No memory, no tells."><Caveats /></MoreCard>
          <MoreCard id="hours" title="Hours" line="9am to 9pm ET daily."><HoursBody /></MoreCard>
          <MoreCard id="next" title="What’s next" line="Open-source dataset."><NextBody /></MoreCard>
        </div>
      </div>
      {/* No taller than the table's column (height 0, at least the row's): a part opened scrolls inside the viewer. */}
      <div className="max-md:order-2 flex flex-col gap-3 min-w-0 max-md:h-[560px] md:h-0 md:min-h-full">
        <div className="flex flex-col gap-1" data-item="how">
          <h2 className={LABEL} style={{ color: MUTED }}>How it works</h2>
          <p>Every model gets the same two prompts.</p>
        </div>
        <Viewer onMarks={setMarks} />
      </div>
    </div>
  );
}

// ---- Draft C: six cards ----
function MiniCards({ cards }: { cards: string[] }) {
  const SUIT: Record<string, [string, string]> = { s: ['♠', TEXT], h: ['♥', 'rgb(224, 62, 62)'], d: ['♦', 'rgb(35, 131, 226)'], c: ['♣', 'rgb(15, 123, 108)'] };
  return (
    <span className="flex gap-1" aria-label={cards.join(' ')} role="img">
      {cards.map(c => (
        <span key={c} aria-hidden className="grid place-items-center w-[26px] h-[34px] rounded bg-white text-[14px] font-bold leading-none" style={{ boxShadow: 'rgba(15, 15, 15, 0.12) 0 0 0 1px', color: SUIT[c[1]][1] }}>
          <span>{c[0]}<br />{SUIT[c[1]][0]}</span>
        </span>
      ))}
    </span>
  );
}
function StepDots({ step }: { step: Step }) {
  return (
    <span className="flex items-center gap-1" aria-label={`Step ${step} of 4 in the live hand`} role="img">
      {STEPS.map(s => (
        <span key={s.n} aria-hidden className="grid place-items-center size-6 rounded-full text-[13px] leading-none font-bold tabular-nums" style={s.n === step ? { background: BLUE, color: 'white' } : { boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED }}>{s.n}</span>
      ))}
    </span>
  );
}

type CardId = 'how' | 'system' | 'user' | 'caveats' | 'hours' | 'next';
const SYS_LINES = SYSTEM_PROMPT.split('\n').filter(Boolean).length;

function DraftC() {
  const { actor, step: live, gameState } = useLive();
  const s = useStep();
  const [open, setOpen] = useState<CardId | null>(null);
  const opener = useRef<Partial<Record<CardId, HTMLButtonElement | null>>>({});
  const head = useRef<HTMLHeadingElement>(null);
  const close = () => { const was = open; setOpen(null); if (was) requestAnimationFrame(() => opener.current[was]?.focus()); };
  useEffect(() => {
    if (!open) return;
    head.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });
  const CARDS: { id: CardId; title: string; line: string; fig: React.ReactNode; body: React.ReactNode }[] = [
    { id: 'how', title: 'How it works', line: 'Deal, prompt, answer, check.', fig: <StepDots step={live} />, body: <Rail s={s} as="h3" label={false} /> },
    { id: 'system', title: 'System prompt', line: 'Same for every model.', fig: <span className="tabular-nums">{SYS_LINES} lines</span>, body: <><Label>Sent to every model at the start of each turn.</Label><Code>{SYSTEM_PROMPT}</Code></> },
    { id: 'user', title: 'User prompt', line: 'A real hand, as sent.', fig: <MiniCards cards={['As', 'Kd']} />, body: <><Label>Sent each turn, after the system prompt.</Label><Code>{EXAMPLE_USER_PROMPT}</Code><p className="font-bold">The reply</p><Code>{EXAMPLE_REPLY}</Code></> },
    { id: 'caveats', title: 'Caveats', line: 'What to keep in mind.', fig: <span className="tabular-nums">{CAVEATS.length}</span>, body: <Caveats /> },
    { id: 'hours', title: 'Hours', line: 'Every day.', fig: <span className="tabular-nums">9am to 9pm ET</span>, body: <HoursBody /> },
    { id: 'next', title: 'What’s next', line: 'An open-source dataset.', fig: <span className="tabular-nums">{DATASET_DATE.split(', ')[1]}</span>, body: <NextBody /> },
  ];
  const sheet = CARDS.find(c => c.id === open);
  // The open card's place on the table, else the card under the pointer or focus: how it works the step the hand is on,
  // the user prompt the seat it is sent to, the system prompt every seat.
  const [hot, setHot] = useState<CardId | null>(null);
  const seats = gameState?.players.length ?? 0;
  const on = open ?? hot;
  const marks: Mark[] = on === 'how' ? [stepMark(s.step, actor)]
    : on === 'user' && actor >= 0 ? [{ n: 'You', sel: seatSel(actor) }]
    : on === 'system' ? Array.from({ length: seats }, (_, i) => ({ n: '', sel: seatSel(i) }))
    : [];
  return (
    <div className="flex flex-col gap-6 md:grid md:grid-cols-[auto_520px] md:gap-x-10">
      <LiveTable marks={marks} className="md:w-[var(--tw)]" />
      <div className="relative min-w-0">
        <div inert={!!open || undefined} className="grid grid-cols-2 gap-3 h-full md:auto-rows-fr">
          {CARDS.map(c => (
            <article key={c.id} data-card={c.id} onPointerEnter={() => setHot(c.id)} onPointerLeave={() => setHot(h => (h === c.id ? null : h))} onFocus={() => setHot(c.id)} onBlur={() => setHot(h => (h === c.id ? null : h))} className="relative flex flex-col gap-2 rounded-lg bg-white p-3.5 hover:bg-[#fcfcfb] focus-within:[outline:2px_solid_rgb(35,131,226)] focus-within:[outline-offset:2px]" style={{ boxShadow: CARD_SHADOW }}>
              <h2 className={LABEL} style={{ color: MUTED }}>{c.title}</h2>
              <div className="text-[20px] leading-8 font-bold min-h-[34px] flex items-center">{c.fig}</div>
              <p className="text-[14px] leading-normal mt-auto" style={{ color: MUTED }}>{c.line}</p>
              {/* The whole card opens it (a stretched button), its words outside the button. */}
              <button
                ref={el => { opener.current[c.id] = el; }}
                type="button"
                data-open={c.id}
                aria-haspopup="dialog"
                aria-expanded={open === c.id}
                aria-label={`Open ${c.title}`}
                onClick={() => setOpen(c.id)}
                className="absolute inset-0 rounded-lg outline-none"
              />
              <ArrowUpRight size={14} weight="bold" aria-hidden className="absolute top-3.5 right-3.5" style={{ color: MUTED }} />
            </article>
          ))}
        </div>
        {sheet && <div aria-hidden onClick={close} className="md:hidden fixed inset-0 z-40 bg-[rgba(15,15,15,0.3)]" />}
        {sheet && (
          <div role="dialog" aria-modal="false" aria-labelledby="about-sheet-title" data-item={sheet.id} className="absolute inset-0 z-40 max-md:z-50 flex flex-col rounded-lg bg-white max-md:fixed max-md:inset-auto max-md:left-0 max-md:right-0 max-md:bottom-0 max-md:max-h-[80svh] max-md:rounded-b-none" style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0 0 0 1px, rgba(15, 15, 15, 0.2) 0 8px 24px' }}>
            <div className="flex items-start gap-3 px-4 pt-3 pb-2.5 border-b" style={{ borderColor: RULE }}>
              <h3 ref={head} tabIndex={-1} id="about-sheet-title" className={`flex-1 outline-none ${TITLE}`}>{sheet.title}</h3>
              <button type="button" onClick={close} aria-label="Close" className="shrink-0 p-1.5 -m-1 rounded hover:bg-[rgba(55,53,47,0.06)]"><X size={18} aria-hidden /></button>
            </div>
            <div tabIndex={0} role="region" aria-label={sheet.title} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 flex flex-col gap-2 outline-none [&>*]:shrink-0">{sheet.body}</div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---- Draft D: A and B merged, one step at a time ----
// A's steps that follow the live hand, and B's prompt parts that point at the table, both ways. Beside the steps is the
// step in focus's own content, in one box as tall as the tallest step's (step 2's two prompts), so nothing on the page
// moves as the step changes; a step's content fades in, never slides (owner, 2026-11-29). What a step marks on the
// table is lit in its content too: the table is never the only thing lit.

type StepD = 1 | 2 | 3 | 4 | 5;
// The steps of a decision, in a loop (the last back to the first). Step 5 is its own line: without it the steps end at
// 4, the live hand's end of a hand is step 4, and its content is never drawn.
const STEPS_D: { n: StepD; title: string }[] = [
  { n: 1, title: 'A Go engine manages the game state.' },
  { n: 2, title: 'Every model gets the same two prompts.' },
  { n: 3, title: 'It sends back one standard reply.' },
  { n: 4, title: 'Every hand is recorded in a dataset.' },
  { n: 5, title: 'The stats are computed from every recorded hand.' },
];
const LAST_D = STEPS_D[STEPS_D.length - 1].n;

// The step the live hand is on: 1 the engine deals (no turn yet), 2 the model on the clock has the prompts (it thinks),
// 3 its reply is in (its reason types out), 4 the engine has applied it (into the hand's record); a hand over is the last
// step (recorded, and counted in the stats).
function liveStepD(gs: GameState | null, d: DisplayState | null): StepD {
  if (gs?.street === 'complete') return LAST_D;
  if (!d) return 1;
  return d.phase === 'thinking' ? 2 : d.phase === 'reasoning' ? 3 : 4;
}
function useStepD() {
  const { gameState, displayState } = useLive();
  const live = liveStepD(gameState, displayState);
  const [pinned, setPinned] = useState<StepD | null>(null);
  return { step: pinned ?? live, live, pinned, setPinned };
}

// ---- The decision steps 3 and 4 show: the live one, else the example ----
type Legal = { type: string; amount?: number; min?: number; max?: number };
type Decision = {
  key: string; live: boolean; hand: number | null; table: string | null; turn: number | null; street: string; seat: number; player: string;
  action: string; amount: number; reason: string; legal: Legal[];
};
// The legal actions the engine offered the seat on the clock, worked out from the table before its move with the engine's
// rules (game/action.go GetValidActions, api/table.go buildLLMValidActions): the stream does not carry them. The minimum
// raise is read from the bets (the top bet over the next one, at least the big blind) and a raise closed by a short all-in
// is not seen, so a rare row can differ from the recorded one there.
function legalOf(gs: GameState, seat: number): Legal[] {
  const ps = gs.players, me = ps[seat];
  if (!me || me.status !== 'active' || me.stack <= 0) return [];
  const bets = ps.map(p => p.currentBet), top = Math.max(0, ...bets);
  const toCall = top - me.currentBet, under = Math.max(0, ...bets.filter(b => b < top));
  const minTotal = top + Math.max(gs.stakes.bigBlind, top - under);
  const canRespond = ps.some((p, i) => i !== seat && p.status === 'active' && p.stack > 0);
  const out: Legal[] = [{ type: 'FOLD' }];
  if (toCall === 0) out.push({ type: 'CHECK' });
  else if (toCall > 0 && toCall < me.stack) out.push({ type: 'CALL', amount: toCall });
  if (canRespond && me.stack > toCall && me.stack >= minTotal - me.currentBet) out.push({ type: top === 0 ? 'BET' : 'RAISE', min: minTotal, max: me.stack + me.currentBet });
  if (canRespond || me.stack <= toCall) {
    if (toCall >= me.stack) out.push({ type: 'CALL', amount: me.stack });
    out.push({ type: 'ALL-IN', amount: me.stack + me.currentBet });
  }
  return out;
}
// The example decision (lib/systemPrompt.ts): Player 4's call on the turn, with the legal actions its prompt lists.
const EXAMPLE_DECISION: Omit<Decision, 'hand' | 'table'> = {
  key: 'example', live: false, turn: null, street: 'turn', seat: 3, player: 'Player 4', action: 'CALL', amount: 100,
  reason: EXAMPLE_REPLY.match(/^REASON: (.*)$/m)![1],
  legal: [{ type: 'FOLD' }, { type: 'CALL', amount: 100 }, { type: 'RAISE', min: 200, max: 1130 }, { type: 'ALL-IN', amount: 1130 }],
};
// What the page never gets (each row's own): an example's, shown as one.
const EXAMPLE_COST = { latency_ms: 1840, tokens_in: 431, tokens_out: 41 };

// The last decision with a reason (a fallback move has none: its reason argued for another move), with the table as it
// stood before it; until one comes, the example.
function useDecision(): Decision {
  const { gameState: gs, displayState: d, tables } = useLive();
  const turnKey = gs && d ? `${gs.handNumber}:${d.turn}` : '';
  const [before, setBefore] = useState<{ key: string; gs: GameState } | null>(null);
  if (d?.phase === 'thinking' && gs && before?.key !== turnKey) setBefore({ key: turnKey, gs });
  const [dec, setDec] = useState<Decision | null>(null);
  const pre = before?.key === turnKey ? before.gs : d?.phase === 'reasoning' ? gs : null;
  if (gs && d && d.phase !== 'thinking' && d.action && d.reason?.trim() && pre && dec?.key !== turnKey) {
    setDec({
      key: turnKey, live: true, hand: gs.handNumber, table: tables.find(t => t.gameState === gs)?.key ?? null, turn: d.turn,
      street: pre.street, seat: d.playerIdx, player: d.playerName, action: d.action, amount: d.amount, reason: d.reason.trim(),
      legal: legalOf(pre, d.playerIdx),
    });
  }
  return dec ?? { ...EXAMPLE_DECISION, hand: gs?.handNumber ?? null, table: tables.find(t => t.gameState === gs)?.key ?? null };
}
// The reply as the model sent it (llm/prompts.py's format): its action, the amount (a bet's or raise's total, else 0)
// and its reason.
const actionWord = (a: string) => a.toLowerCase().replace('_', '-');
const replyAmount = (dec: Decision) => (dec.action === 'BET' || dec.action === 'RAISE' ? dec.amount : 0);
const replyOf = (dec: Decision) => (dec.live ? `ACTION: ${actionWord(dec.action)}\nAMOUNT: ${replyAmount(dec)}\nREASON: ${dec.reason}` : EXAMPLE_REPLY);
// The decision as the dataset keeps it (engine/history HandRecord: the hand's table_key and hand_number, then the decision's
// ActionRecord): each field and whether the page has it (live) or it is the example's.
function rowOf(dec: Decision): [string, unknown, boolean][] {
  const applied = { type: dec.action, ...(dec.action === 'FOLD' || dec.action === 'CHECK' ? {} : { amount: dec.amount }) };
  return [
    ['table_key', dec.table, dec.table !== null], ['hand_number', dec.hand, dec.hand !== null],
    ...(dec.turn !== null ? [['n', dec.turn, true] as [string, unknown, boolean]] : []),
    ['street', dec.street, dec.live], ['seat', dec.seat, dec.live], ['player', dec.player, dec.live],
    ['legal_actions', dec.legal, dec.live],
    ['parsed', { action: dec.action, amount: replyAmount(dec), reason: dec.reason }, dec.live],
    ['status', 'ok', dec.live], ['applied', applied, dec.live],
    ['latency_ms', EXAMPLE_COST.latency_ms, false], ['tokens_in', EXAMPLE_COST.tokens_in, false], ['tokens_out', EXAMPLE_COST.tokens_out, false],
  ];
}

// ---- What can be lit ----
// Step 1: the game state's parts.
type StatePart = 'felt' | 'pot' | 'bets' | 'cards' | 'stacks' | 'positions' | 'button';
const STATE_PARTS: { id: StatePart; label: string }[] = [
  { id: 'felt', label: 'Felt' }, { id: 'pot', label: 'Pot' }, { id: 'bets', label: 'Bets' }, { id: 'cards', label: 'Cards' },
  { id: 'stacks', label: 'Stacks' }, { id: 'positions', label: 'Positions' }, { id: 'button', label: 'Dealer button' },
];
// A seat's stack: under its name on the desktop seat, under its logo on the phone's.
const STACKS = '[data-seat] [data-seat-top] [data-chips] || [data-seat] [data-lcp="seat-stack"]';
const allOf = (sel: string, part?: string, look: Mark['look'] = 'ring'): Mark => ({ n: '', sel, all: true, look, part });
// Each part on the table (`btn`: the dealer's seat), each its own mark.
function stateMarks(p: StatePart, btn: number): Mark[] {
  switch (p) {
    case 'felt': return [{ n: '', sel: '[data-felt]', look: 'tint', part: p }];
    case 'pot': return [{ n: '', sel: '[data-lod-pot] || [data-pot]', look: 'ring', part: p }];
    case 'bets': return [allOf('[data-bet]', p)];
    case 'cards': return [{ n: '', sel: '[data-felt-cards]', look: 'ring', part: p }, allOf('[data-seat] [data-hole]', p)];
    case 'stacks': return [allOf(STACKS, p, 'tight')];
    case 'positions': return [allOf('[data-seat] [data-position]', p, 'tight')];
    case 'button': return btn >= 0 ? [{ n: '', sel: `[data-seat="${btn}"] [data-position]`, look: 'ring', part: p }] : [];
  }
}
function statePartAt(t: Element, btn: number): StatePart | null {
  if (t.closest('[data-bet]')) return 'bets';
  if (t.closest('[data-lod-pot], [data-pot]')) return 'pot';
  if (t.closest('[data-felt-cards], [data-hole]')) return 'cards';
  if (t.closest('[data-position]')) return t.closest(`[data-seat="${btn}"]`) ? 'button' : 'positions';
  if (t.closest('[data-seat-top] [data-chips], [data-lcp="seat-stack"]')) return 'stacks';
  if (t.closest('[data-felt]')) return 'felt';
  return null;
}

// Step 2: a whole prompt (system), or a part of the user prompt.
type PartD = 'stacks' | 'position' | 'you' | 'hole' | 'action' | 'board' | 'pot' | 'legal';
type HotD = 'system' | PartD;

// The user prompt (lib/systemPrompt.ts, a real render of llm/prompts.py's render_user_prompt) cut into its parts, its
// text unchanged: each line split where a part starts and ends.
type Seg = { text: string; part?: PartD };
const POS_RE = '(?:SB|BB|UTG\\+\\d|UTG|MP\\+\\d|MP|LJ|HJ|CO|BTN)';
function segLine(line: string): Seg[] {
  const street = line.match(/^((?:Preflop|Flop|Turn|River)(?: \[[^\]]*\])*)(: )(.*)(\. )(Pot [\d,]+\.)$/);
  if (street) {
    const [, title, colon, acts, dot, pot] = street;
    const t: Seg[] = title.split(/(\[[^\]]*\])/).filter(Boolean).map(x => (x.startsWith('[') ? { text: x, part: 'board' } : { text: x }));
    return [...t, { text: colon }, { text: acts, part: 'action' }, { text: dot }, { text: pot, part: 'pot' }];
  }
  if (line.startsWith('Legal actions:')) return [{ text: line, part: 'legal' }];
  const re = new RegExp(`(You are Player \\d+)|(\\(${POS_RE}\\))|([\\d,]+ \\([\\d.]+ BB\\))|(holding (?:[2-9TJQKA][shdc] ?)+)`, 'g');
  const out: Seg[] = [];
  let at = 0;
  for (const m of line.matchAll(re)) {
    if (m.index > at) out.push({ text: line.slice(at, m.index) });
    const part: PartD = m[1] ? 'you' : m[2] ? 'position' : m[3] ? 'stacks' : 'hole';
    // "holding As Kd" keeps no trailing space inside its part.
    const text = m[0].replace(/ $/, '');
    out.push({ text, part });
    at = m.index + text.length;
  }
  if (at < line.length) out.push({ text: line.slice(at) });
  return out;
}
// Paragraphs of lines of parts.
const USER_PARAS = EXAMPLE_USER_PROMPT.split('\n\n').map(p => p.split('\n').map(segLine));

// Where each part of a prompt is on the live table (`a`: the seat acting now, -1 between turns).
function marksD(k: HotD, a: number): Mark[] {
  const me = a >= 0 ? `[data-seat="${a}"]` : '';
  switch (k) {
    case 'system': return [{ n: '', sel: '[data-seat]', all: true }];
    case 'stacks': return [allOf(STACKS, undefined, 'tight')];
    case 'position': return [allOf('[data-seat] [data-position]', undefined, 'tight')];
    case 'action': return [allOf('[data-seat] [data-action]')];
    case 'you': case 'legal': return me ? [{ n: 'You', sel: me }] : [];
    case 'hole': return me ? [{ n: '', look: 'ring', sel: `${me} [data-hole]` }] : [];
    case 'board': return [{ n: '', look: 'ring', sel: '[data-felt-cards] || [data-felt]' }];
    case 'pot': return [{ n: '', look: 'ring', sel: '[data-lod-pot] || [data-pot]' }];
  }
}
// A part of the table under the pointer, as the part of a prompt it is.
function tablePart(t: Element, a: number): HotD | null {
  if (t.closest('[data-lod-pot], [data-pot]')) return 'pot';
  if (t.closest('[data-felt-cards]')) return 'board';
  const seat = t.closest('[data-seat]');
  if (!seat) return null;
  if (t.closest('[data-seat-top] [data-chips], [data-lcp="seat-stack"]')) return 'stacks';
  if (t.closest('[data-position]')) return 'position';
  if (t.closest('[data-action]')) return 'action';
  if (t.closest('[data-hole]') && seat.getAttribute('data-seat') === String(a)) return 'hole';
  return 'system';
}

// Step 3: the reply's parts.
type ReplyPart = 'action' | 'amount' | 'reason';
const replySegs = (text: string): Seg[][] => text.split('\n').map(l => {
  const m = l.match(/^(ACTION|AMOUNT|REASON)(: )(.*)$/);
  return m ? [{ text: m[1] + m[2] }, { text: m[3], part: m[1].toLowerCase() as PartD }] : [{ text: l }];
});
// The reply's parts on the table (`r`: the seat whose reply it is): its action on the seat and its chips on the felt, its
// reason in the caption.
function replyMarks(k: ReplyPart | null, r: number): Mark[] {
  const seat = `[data-seat="${r}"]`;
  const act: Mark[] = r >= 0 ? [{ n: '', look: 'ring', sel: `${seat} [data-action] || ${seat} [data-bubble] || ${seat}` }] : [];
  const reason: Mark = { n: '', look: 'ring', sel: '[data-lcp="caption-reason"]' };
  if (k === 'reason') return [reason];
  if (k) return r >= 0 ? [...act, { n: '', look: 'ring', sel: `[data-bet="${r}"]` }] : [];
  return [...act, reason];
}

const LIT_PART = { background: 'rgba(35, 131, 226, 0.16)', boxShadow: `0 0 0 1.5px ${BLUE}` };
const LIT_BLOCK = { background: 'rgba(35, 131, 226, 0.04)', boxShadow: `0 0 0 2px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.15)` };
const QUIET_PART = { background: 'rgba(35, 131, 226, 0.05)' };

// The steps, numbered, in a loop: the one in focus is lit (the live hand's, or the one a click holds until "Follow the
// live hand"). A bracket runs from the last step back to the first.
function RailD({ s }: { s: ReturnType<typeof useStepD> }) {
  return (
    <section aria-labelledby="about-how" data-item="how" className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="about-how" className={LABEL} style={{ color: MUTED }}>How it works</h2>
        {/* The live state or the way back to it, in one place of one width (no shift). */}
        <span className="text-[13px] whitespace-nowrap min-w-[150px] text-right">
          {s.pinned ? (
            <button type="button" onClick={() => s.setPinned(null)} className="font-medium hover:underline" style={{ color: BLUE }}>Follow the live hand</button>
          ) : (
            <span className="inline-flex items-center gap-1.5" style={{ color: MUTED }}>
              <span aria-hidden className="size-1.5 rounded-full bg-[rgb(224,62,62)] motion-safe:animate-pulse" />
              <span aria-hidden>Live</span>
              <span className="sr-only">Following the live hand</span>
            </span>
          )}
        </span>
      </div>
      <ol className="relative flex flex-col pl-6">
        {/* The loop: from the last step's number back to the first's, its arrow at the first. */}
        <span aria-hidden className="absolute left-1 top-[14px] bottom-[14px] w-3.5 rounded-l-md border-y-[1.5px] border-l-[1.5px]" style={{ borderColor: LOOP }} />
        <span aria-hidden className="absolute left-[16px] top-[10px] border-y-[4.5px] border-y-transparent border-l-[6px]" style={{ borderLeftColor: LOOP }} />
        {STEPS_D.map(st => {
          const on = s.step === st.n;
          return (
            <li key={st.n}>
              <button
                type="button"
                data-open={st.n === 2 ? 'how system user' : 'how'}
                data-step={st.n}
                aria-pressed={s.pinned === st.n}
                onClick={() => s.setPinned(s.pinned === st.n ? null : st.n)}
                className="w-full flex items-start gap-3 rounded-md px-1.5 py-0.5 -mx-1.5 text-left hover:bg-[rgba(55,53,47,0.04)]"
              >
                <span
                  aria-hidden
                  className="grid place-items-center size-6 shrink-0 rounded-full text-[13px] font-bold tabular-nums motion-safe:transition-colors"
                  style={on ? { background: BLUE, color: 'white' } : { boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED, background: 'var(--page)' }}
                >
                  {st.n}
                </span>
                <span data-copy className={`font-bold md:whitespace-nowrap leading-6 ${on ? '' : 'opacity-70'}`}>{st.title}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="flex items-center gap-3 pl-6 text-[14px]" style={{ color: MUTED }}>
        <ArrowsClockwise size={16} weight="bold" aria-hidden className="mx-1 shrink-0" />
        Then it repeats for the next decision.
      </p>
    </section>
  );
}
const LOOP = 'rgba(55, 53, 47, 0.32)';

// A labelled code block (a prompt, the reply, the dataset row): lit as a block when its step or the pointer is on it.
function PromptD({ id, title, lit, onHot, children }: { id: string; title: string; lit: boolean; onHot?: (on: boolean) => void; children: React.ReactNode }) {
  const leave = (e: React.PointerEvent) => { if (e.pointerType !== 'touch') onHot?.(false); }; // a tap's leave follows its up
  return (
    <section
      data-prompt={id}
      data-item={id}
      data-lit={lit || undefined}
      aria-labelledby={`about-d-${id}`}
      onPointerEnter={onHot && (() => onHot(true))}
      onPointerLeave={onHot && leave}
      onFocus={onHot && (() => onHot(true))}
      onBlur={onHot && (() => onHot(false))}
      className="flex flex-col gap-1 -m-1.5 p-1.5 rounded-xl motion-safe:transition-[box-shadow,background-color]"
      style={lit ? LIT_BLOCK : undefined}
    >
      <h3 id={`about-d-${id}`} className={LABEL} style={{ color: MUTED }}>{title}</h3>
      <pre
        data-prompt-text
        tabIndex={onHot ? 0 : undefined}
        className="px-3 py-2.5 rounded-lg text-[12px] leading-[17px] whitespace-pre-wrap break-words font-mono outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]"
        style={{ background: 'rgba(55, 53, 47, 0.04)', color: TEXT }}
      >
        {children}
      </pre>
    </section>
  );
}
// Paragraphs of a prompt, their blank line drawn shorter (the text, copied, is the prompt as written).
function Paras({ paras }: { paras: React.ReactNode[] }) {
  return paras.map((p, i) => (
    <span key={i}>
      {i > 0 && <span aria-hidden className="block h-1.5 overflow-hidden">{'\n\n'}</span>}
      <span className="block">{p}</span>
    </span>
  ));
}

// A part of a prompt or of the reply that lights with its place on the table (hover, focus or tap).
function Part({ id, k, lit, quiet = true, first, onHot, children }: { id: string; k: string; lit: boolean; quiet?: boolean; first: boolean; onHot: (k: string | null, on: boolean) => void; children: React.ReactNode }) {
  return (
    <span
      {...{ [id]: k }}
      data-lit={lit || undefined}
      tabIndex={first ? 0 : -1}
      onPointerEnter={() => onHot(k, true)}
      onPointerLeave={e => { if (e.pointerType !== 'touch') onHot(k, false); }}
      onFocus={() => onHot(k, true)}
      onBlur={() => onHot(k, false)}
      className="rounded-sm cursor-default outline-none motion-safe:transition-[background-color,box-shadow] [box-decoration-break:clone]"
      style={lit ? LIT_PART : quiet ? QUIET_PART : undefined}
    >
      {children}
    </span>
  );
}

// One field of the dataset row, as JSON; the example's values muted.
const jsonOf = (v: unknown) => JSON.stringify(v).replace(/,"/g, ', "').replace(/":/g, '": ');

// Step 5's stats: the seated models' bb/100 over every recorded hand (the stream's all-time stats, as the Stats screen's),
// best first; the acting model's row lit.
function StatsRead({ acting, onHot, hot }: { acting: string | null; hot: string | null; onHot: (k: string | null, on: boolean) => void }) {
  const { stats } = useLive();
  const rows = stats ? [...seatedModels(stats.models, stats.seated)].sort((a, b) => b.bb100 - a.bb100) : [];
  const lit = hot ?? acting;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="about-d-stats" className={LABEL} style={{ color: MUTED }}>bb/100 over every recorded hand</h3>
        {stats && <span className="text-[13px] tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{stats.scope.hands.toLocaleString('en-US')} hands</span>}
      </div>
      <ol aria-labelledby="about-d-stats" data-stats-read className="flex flex-col">
        {rows.map((m, i) => (
          <li
            key={m.name}
            data-stats-row={m.name}
            data-lit={m.name === lit || undefined}
            onPointerEnter={() => onHot(m.name, true)}
            onPointerLeave={e => { if (e.pointerType !== 'touch') onHot(m.name, false); }}
            className="flex items-center gap-2 h-7 px-1.5 -mx-1.5 rounded-md text-[14px] tabular-nums motion-safe:transition-[background-color,box-shadow]"
            style={m.name === lit ? LIT_PART : undefined}
          >
            <span className="w-4 text-right text-[13px] font-bold" style={{ color: MUTED }}>{i + 1}</span>
            <LLMLogo model={m.name} size={16} />
            <span translate="no" className="flex-1 min-w-0 truncate font-bold">{m.name}</span>
            <span className="font-bold" style={{ color: netColor(m.bb100) }}>{signed(m.bb100, 1)}</span>
            <span className="w-24 text-right text-[13px]" style={{ color: MUTED }}>{m.hands.toLocaleString('en-US')} hands</span>
          </li>
        ))}
      </ol>
      {!rows.length && <Label>The stats arrive with the stream.</Label>}
      <Link
        href="/"
        onClick={() => { try { sessionStorage.setItem(OPEN_STATS, '1'); } catch {} }}
        className="self-start mt-1 inline-flex items-center gap-1 text-[14px] font-medium hover:underline"
        style={{ color: BLUE }}
      >
        Open Stats
        <ArrowRight size={13} weight="bold" aria-hidden />
      </Link>
    </div>
  );
}

function DraftD() {
  const g = useLive();
  const { actor, gameState } = g;
  const s = useStepD();
  const step = s.step;
  const dec = useDecision();
  const r = dec.live ? dec.seat : actor; // the seat whose reply step 3 shows
  const btn = gameState?.players.findIndex(p => p.isButton) ?? -1;
  // What the pointer (or a tap, or focus) is on, for the step it was on; a new step starts with nothing.
  const [hotAt, setHotAt] = useState<{ step: StepD; k: string } | null>(null);
  const hot = hotAt?.step === step ? hotAt.k : null;
  const onHot = (k: string | null, on: boolean) => setHotAt(h => (on && k ? { step, k } : h?.k === k ? null : h));
  // A tapped part stays lit until a tap anywhere else.
  useEffect(() => {
    if (!hot) return;
    const off = (e: PointerEvent) => { if (e.pointerType === 'touch' && !(e.target as Element).closest?.('[data-part], [data-prompt], [data-live-table], [data-state-part], [data-stats-row]')) setHotAt(null); };
    document.addEventListener('pointerdown', off);
    return () => document.removeEventListener('pointerdown', off);
  }, [hot]);

  // The step in focus: its marks on the table, and what it lights beside them.
  const parts1 = hot ? [hot as StatePart] : STATE_PARTS.map(p => p.id);
  const acting = dec.live ? dec.player : gameState?.players[actor]?.name ?? null;
  const marks: Mark[] =
    step === 1 ? parts1.flatMap(p => stateMarks(p, btn))
    : step === 2 ? (hot ? marksD(hot as HotD, actor) : [{ n: '', sel: '[data-seat]', all: true }])
    : step === 3 ? replyMarks(hot as ReplyPart | null, r)
    : step === 4 ? [{ n: '', look: 'ring', sel: '[data-hand-no]' }]
    : hot || acting ? (() => { const i = gameState?.players.findIndex(p => p.name === (hot ?? acting)) ?? -1; return i >= 0 ? [{ n: '', sel: `[data-seat="${i}"]` }] : []; })()
    : [];
  // The table under the pointer, as what it is in the step's content.
  const fromTable = (t: Element) => {
    const k = step === 1 ? statePartAt(t, btn)
      : step === 2 ? tablePart(t, actor)
      : step === 3 ? (t.closest('[data-caption]') ? 'reason' : r >= 0 && t.closest(`[data-seat="${r}"] [data-action], [data-bet="${r}"]`) ? 'action' : null)
      : step === 4 ? (t.closest('[data-hand-no]') ? 'hand' : null)
      : (() => { const i = t.closest('[data-seat]')?.getAttribute('data-seat'); return i ? gameState?.players[+i]?.name ?? null : null; })();
    setHotAt(k ? { step, k } : null);
  };

  const firstOf = new Set<string>();
  const partOf = (k: PartD, text: string, j: number) => {
    const first = !firstOf.has(k);
    firstOf.add(k);
    return <Part key={j} id="data-part" k={k} lit={hot === k} first={first} onHot={onHot}>{text}</Part>;
  };
  const reply = replyOf(dec);
  const row = rowOf(dec);
  const openWaitlist = () => {
    const tab = document.querySelector<HTMLElement>('[data-about-draft=d] [role=tab][data-open="next"]');
    tab?.click();
    requestAnimationFrame(() => { const e = document.getElementById('about-waitlist-email'); e?.scrollIntoView({ block: 'center' }); e?.focus({ preventScroll: true }); });
  };

  const panels: Record<StepD, React.ReactNode> = {
    1: (
      <div className="flex flex-col gap-1">
        <h3 id="about-d-p1" className={LABEL} style={{ color: MUTED }}>The game state</h3>
        <ul aria-labelledby="about-d-p1" className="flex flex-col">
          {STATE_PARTS.map(p => {
            const lit = parts1.includes(p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  data-state-part={p.id}
                  data-lit={lit || undefined}
                  onPointerEnter={() => onHot(p.id, true)}
                  onPointerLeave={e => { if (e.pointerType !== 'touch') onHot(p.id, false); }}
                  onFocus={() => onHot(p.id, true)}
                  onBlur={() => onHot(p.id, false)}
                  onClick={() => onHot(p.id, true)}
                  className="flex items-center gap-2.5 h-8 px-2 -mx-2 rounded-md font-medium motion-safe:transition-[background-color,box-shadow]"
                  style={lit && hot ? LIT_PART : undefined}
                >
                  <span aria-hidden className="size-3 rounded-[3px] shrink-0 motion-safe:transition-[background-color,box-shadow]" style={lit ? { boxShadow: `0 0 0 2px ${BLUE}`, background: 'rgba(35, 131, 226, 0.15)' } : { boxShadow: `inset 0 0 0 1.5px ${RULE}` }} />
                  {p.label}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    ),
    2: (
      <div className="flex flex-col gap-4">
        <PromptD id="system" title="System prompt" lit={hot ? hot === 'system' : true} onHot={on => onHot('system', on)}>
          <Paras paras={SYSTEM_PROMPT.split('\n\n')} />
        </PromptD>
        <PromptD id="user" title="User prompt" lit={!hot}>
          <Paras paras={USER_PARAS.map((lines, i) => lines.map((line, l) => (
            <span key={`${i}:${l}`}>
              {l > 0 && '\n'}
              {line.map((g, j) => (g.part ? partOf(g.part, g.text, j) : <span key={j}>{g.text}</span>))}
            </span>
          )))} />
        </PromptD>
      </div>
    ),
    3: (
      <PromptD id="reply" title={dec.live ? `The reply from ${dec.player}` : 'The reply'} lit>
        {replySegs(reply).map((line, i) => (
          <span key={i}>
            {i > 0 && '\n'}
            {line.map((g, j) => (g.part ? <Part key={j} id="data-reply-part" k={g.part} lit={hot === g.part} quiet={false} first onHot={onHot}>{g.text}</Part> : <span key={j}>{g.text}</span>))}
          </span>
        ))}
      </PromptD>
    ),
    4: (
      <div className="flex flex-col gap-2">
        <PromptD id="row" title="Its row in the dataset" lit>
          <span data-dataset-row className="block">
            {'{\n'}
            {row.map(([k, v, live], i) => (
              <span key={k}>
                {`  "${k}": `}
                <span data-row-field={k} data-lit={k === 'hand_number' || undefined} className="rounded-sm" style={k === 'hand_number' ? LIT_PART : live ? undefined : { color: MUTED }}>{jsonOf(v)}</span>
                {i < row.length - 1 ? ',\n' : '\n'}
              </span>
            ))}
            {'}'}
          </span>
        </PromptD>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <Label>Grey values are an example; this page doesn&apos;t get them.</Label>
          <button type="button" onClick={openWaitlist} className="text-[14px] font-medium hover:underline whitespace-nowrap" style={{ color: BLUE }}>Join the dataset waitlist</button>
        </div>
      </div>
    ),
    5: <StatsRead acting={acting} hot={hot} onHot={onHot} />,
  };

  // On a wide window two columns: the live table with its hand number and caption, then the steps under it; beside them
  // the step in focus's content, in its one box. Narrower, one column in reading order: the table, the steps, the step's
  // content, the rest.
  return (
    <div data-step-focus={step} data-step-live={s.live} data-acting={actor} data-reply-seat={r} className="flex flex-col gap-6 xl:grid xl:grid-cols-[var(--tw)_minmax(0,1fr)] xl:gap-x-10 xl:items-start">
      <div className="max-xl:contents flex flex-col gap-4 min-w-0">
        <div className="max-xl:order-1" onPointerOver={e => fromTable(e.target as Element)} onPointerLeave={e => { if (e.pointerType !== 'touch') setHotAt(null); }}>
          <LiveTable marks={marks} className="md:w-[var(--tw)]" status={<StatusRow />} />
        </div>
        <div className="max-xl:order-2"><RailD s={s} /></div>
      </div>
      {/* The box: as tall as step 2's content (in the flow); every other step's laid over it, clipped to it. */}
      <div data-step-box data-exhibit className="max-xl:order-3 relative min-w-0">
        {STEPS_D.map(st => {
          const on = st.n === step;
          return (
            <section
              key={st.n}
              data-step-panel={st.n}
              aria-label={`Step ${st.n}`}
              aria-hidden={!on}
              inert={!on || undefined}
              className={`${st.n === 2 ? 'relative' : 'absolute -inset-3 overflow-hidden p-3'} motion-safe:transition-[opacity,visibility] motion-safe:duration-200 ${on ? '' : 'opacity-0 invisible'}`}
            >
              {panels[st.n]}
            </section>
          );
        })}
      </div>
      <div className="max-xl:order-4 xl:col-span-2">
        <Tabs tabs={[
          { id: 'caveats', label: 'Caveats', opens: 'caveats', body: <Caveats /> },
          { id: 'hours', label: 'Hours', opens: 'hours', body: <HoursBody /> },
          { id: 'next', label: 'What’s next', opens: 'next', body: <NextBody /> },
        ]} />
      </div>
    </div>
  );
}

// Over the live table: the hand's number (step 4 marks it), the blinds and the street.
function StatusRow() {
  const { gameState: gs } = useLive();
  return (
    <div data-status-row className={`mb-1.5 flex items-center gap-2 h-5 text-[13px] tabular-nums whitespace-nowrap ${gs ? '' : 'invisible'}`} style={{ color: MUTED }}>
      <span data-hand-no className="font-medium" style={{ color: TEXT }}>Hand #{gs?.handNumber ?? 0}</span>
      <span aria-hidden>·</span>
      <span>Blinds {gs?.stakes.smallBlind ?? 0}/{gs?.stakes.bigBlind ?? 0}</span>
      <span aria-hidden>·</span>
      <span className="capitalize">{gs?.street ?? ''}</span>
    </div>
  );
}

// The drafts' page: the header, the draft, the footer; one stream for the table. `--tw`: the table's width on a desktop,
// as big as the window's height leaves room for (each draft's own room).
const ROOM: Record<Draft, [number, number, number]> = { a: [784, 310, 560], b: [730, 420, 540], c: [670, 310, 540], d: [664, 470, 540] };
export default function AboutDrafts({ draft }: { draft: Draft }) {
  const [w, room, min] = ROOM[draft];
  return (
    <LiveProvider>
      <article
        data-about
        data-about-draft={draft}
        className={`@container flex flex-col gap-6 md:gap-7 text-[16px] leading-normal ${WIDE} mx-auto`}
        style={{ color: TEXT, '--tw': tableW(w, room, min) } as React.CSSProperties}
      >
        <div className="md:w-fit md:mx-auto flex flex-col gap-6 md:gap-7">
          <Head />
          {draft === 'a' ? <DraftA /> : draft === 'b' ? <DraftB /> : draft === 'c' ? <DraftC /> : <DraftD />}
        </div>
        <Footer />
      </article>
    </LiveProvider>
  );
}
