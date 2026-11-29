'use client';

import { ArrowRight, ArrowUpRight, ArrowsClockwise, Heart } from '@phosphor-icons/react';
import Link from 'next/link';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import LLMLogo from '@/components/LLMLogo';
import PlaySoonButton from '@/components/PlaySoonButton';
import { OPEN_STATS } from '@/components/Section';
import { BLUE, MUTED, TEXT, netColor, seatedModels, signed } from '@/lib/stats';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT, SYSTEM_PROMPT } from '@/lib/systemPrompt';
import { CAVEATS, DATASET_DATE, HANDS_A_DAY, LABEL, Label, Out, RULE, SPONSORS, Waitlist } from '@/components/about/content';
import { LiveTable, useLive, type Mark } from '@/components/about/live';
import {
  NO_TURNS, aboutTurns, datasetRow, exampleDecision, promptParas, promptShown, replySegs, replyShown, type AboutDecision, type PromptPart,
  type ReplyPart,
} from '@/lib/aboutTurn';
import type { GameState } from '@/lib/api';
import type { DisplayState } from '@/lib/stream';

type Step = 1 | 2 | 3 | 4 | 5;
type More = 'caveats' | 'hours' | 'next';
type View = Step | More;
export type AboutArrangement = 'split' | 'alt';

const STEPS: { n: Step; title: string; short: string }[] = [
  { n: 1, title: 'A Go engine manages the game state.', short: 'The engine' },
  { n: 2, title: 'Every model gets the same two prompts.', short: 'The prompts' },
  { n: 3, title: 'It sends back one standard reply.', short: 'The reply' },
  { n: 4, title: 'Every hand is recorded in a dataset.', short: 'The dataset' },
  { n: 5, title: 'The stats are computed from every recorded hand.', short: 'The stats' },
];
const MORE: { id: More; label: string }[] = [{ id: 'caveats', label: 'Caveats' }, { id: 'hours', label: 'Hours' }, { id: 'next', label: 'What’s next' }];

const EXAMPLE = exampleDecision(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);
const HEAD = 36, STATUS = 28, CAPTION = 88, STRIP = 36;
const LIT_TEXT = { background: 'rgba(35, 131, 226, 0.18)', color: TEXT } as const;
const QUIET_TEXT = { background: 'rgba(35, 131, 226, 0.05)' } as const;

const noSub = () => () => {};
const readArrangement = (): AboutArrangement => (new URLSearchParams(location.search).get('about') === 'alt' ? 'alt' : 'split');
export const useArrangement = () => useSyncExternalStore(noSub, readArrangement, (): AboutArrangement => 'split');

function liveStep(gs: GameState | null, d: DisplayState | null): Step {
  if (gs?.street === 'complete') return 5;
  if (!d) return 1;
  return d.phase === 'thinking' ? 2 : d.phase === 'reasoning' ? 3 : 4;
}

const tight = (sel: string, part?: string): Mark => ({ n: '', sel, all: true, look: 'tight', part });
const NAMES = '[data-seat] [data-seat-top] [data-lod-text] > :first-child';
const LOGOS = '[data-seat] [data-lod-logo]';
const STACKS = '[data-seat] [data-seat-top] [data-chips] || [data-seat] [data-lcp="seat-stack"]';
const seat = (i: number) => `[data-seat="${i}"]`;

type StatePart = 'pot' | 'bets' | 'cards' | 'stacks' | 'positions';
const STATE_PARTS: { id: StatePart; label: string }[] = [
  { id: 'pot', label: 'Pot' }, { id: 'bets', label: 'Bets' }, { id: 'cards', label: 'Cards' }, { id: 'stacks', label: 'Stacks' }, { id: 'positions', label: 'Positions' },
];
function stateMarks(p: StatePart): Mark[] {
  switch (p) {
    case 'pot': return [tight('[data-pot-amount]', p)];
    case 'bets': return [tight('[data-bet] [data-chips]', p)];
    case 'cards': return [tight('[data-felt-cards] [role=img]', p), tight('[data-seat] [data-hole]', p)];
    case 'stacks': return [tight(STACKS, p)];
    case 'positions': return [tight('[data-seat] [data-position]', p)];
  }
}
function statePartAt(t: Element): StatePart | null {
  if (t.closest('[data-bet]')) return 'bets';
  if (t.closest('[data-lod-pot], [data-pot]')) return 'pot';
  if (t.closest('[data-felt-cards], [data-hole]')) return 'cards';
  if (t.closest('[data-position]')) return 'positions';
  if (t.closest('[data-seat-top] [data-chips], [data-lcp="seat-stack"]')) return 'stacks';
  return null;
}

type PromptHot = 'system' | PromptPart;
function promptMarks(k: PromptHot, a: number): Mark[] {
  const me = a >= 0 ? seat(a) : null;
  switch (k) {
    case 'system': return [tight(NAMES, 'name'), tight(LOGOS, 'logo')];
    case 'stacks': return [tight(STACKS)];
    case 'position': return [tight('[data-seat] [data-position]')];
    case 'action': return [tight('[data-seat] [data-action]')];
    case 'you': return me ? [tight(`${me} [data-seat-top] [data-lod-text] > :first-child`), tight(`${me} [data-lod-logo]`)] : [];
    case 'legal': return me ? [tight(`${me} [data-action]`)] : [];
    case 'hole': return me ? [tight(`${me} [data-hole]`)] : [];
    case 'board': return [tight('[data-felt-cards] [role=img]')];
    case 'pot': return [tight('[data-pot-amount]')];
  }
}
function promptPartAt(t: Element, a: number): PromptHot | null {
  if (t.closest('[data-pot-amount], [data-lod-pot]')) return 'pot';
  if (t.closest('[data-felt-cards]')) return 'board';
  const s = t.closest('[data-seat]');
  if (!s) return null;
  if (t.closest('[data-seat-top] [data-chips], [data-lcp="seat-stack"]')) return 'stacks';
  if (t.closest('[data-position]')) return 'position';
  if (t.closest('[data-action]')) return 'action';
  if (t.closest('[data-hole]') && s.getAttribute('data-seat') === String(a)) return 'hole';
  if (t.closest('[data-lod-logo], [data-seat-top] [data-lod-text] > :first-child')) return 'system';
  return null;
}
function replyMarks(k: ReplyPart | null, r: number): Mark[] {
  const act = r >= 0 ? [tight(`${seat(r)} [data-action] || ${seat(r)} [data-bubble]`, 'action')] : [];
  const reason = tight('[data-lcp="caption-reason"]', 'reason');
  if (k === 'reason') return [reason];
  if (k) return act;
  return [...act, reason];
}

function useOverflows<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const check = () => setOver(e.scrollHeight > e.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(e);
    if (e.firstElementChild) ro.observe(e.firstElementChild);
    return () => ro.disconnect();
  });
  return [ref, over] as const;
}

function Block({ id, title, note, lit, onHot, children, className = '' }: { id: string; title: string; note?: string; lit: boolean; onHot?: (on: boolean) => void; children: React.ReactNode; className?: string }) {
  const [box, over] = useOverflows<HTMLPreElement>();
  return (
    <section
      data-prompt={id}
      data-lit={lit || undefined}
      aria-labelledby={`about-${id}`}
      onPointerEnter={onHot && (() => onHot(true))}
      onPointerLeave={onHot && (e => { if (e.pointerType !== 'touch') onHot(false); })}
      className={`flex flex-col gap-1 min-h-0 min-w-0 ${className}`}
    >
      <h3 id={`about-${id}`} data-prompt-title className={`${LABEL} flex items-baseline gap-2 whitespace-nowrap motion-safe:transition-colors`} style={{ color: lit ? BLUE : MUTED }}>
        <span className="truncate">{title}</span>
        {note && <span className="normal-case tracking-normal font-normal truncate">{note}</span>}
        {over && <span data-scrolls className="ml-auto normal-case tracking-normal font-normal">scrolls</span>}
      </h3>
      <pre
        ref={box}
        data-prompt-text
        tabIndex={over ? 0 : undefined}
        className="min-h-0 flex-1 overflow-auto pl-3 pr-2 py-2 rounded-r text-small leading-4 whitespace-pre-wrap break-words outline-none border-l-2 motion-safe:transition-colors focus-visible:[outline:2px_solid_rgb(35,131,226)]"
        style={{ background: 'rgba(55, 53, 47, 0.04)', color: TEXT, borderColor: lit ? BLUE : 'transparent' }}
      >
        <span className="block">{children}</span>
      </pre>
    </section>
  );
}

function Paras({ paras }: { paras: React.ReactNode[] }) {
  return paras.map((p, i) => (
    <span key={i}>
      {i > 0 && <span aria-hidden className="block h-1.5 overflow-hidden">{'\n\n'}</span>}
      <span className="block">{p}</span>
    </span>
  ));
}

function Part({ k, lit, attr, onHot, children }: { k: string; lit: boolean; attr: string; onHot: (k: string | null, on: boolean) => void; children: React.ReactNode }) {
  return (
    <span
      {...{ [attr]: k }}
      data-lit={lit || undefined}
      onPointerEnter={() => onHot(k, true)}
      onPointerLeave={e => { if (e.pointerType !== 'touch') onHot(k, false); }}
      onClick={() => onHot(k, true)}
      className="rounded-sm cursor-default motion-safe:transition-[background-color] [box-decoration-break:clone]"
      style={lit ? LIT_TEXT : QUIET_TEXT}
    >
      {children}
    </span>
  );
}

function StatsRead({ acting, hot, onHot }: { acting: string | null; hot: string | null; onHot: (k: string | null, on: boolean) => void }) {
  const { stats } = useLive();
  const rows = stats ? [...seatedModels(stats.models, stats.seated)].sort((a, b) => b.bb100 - a.bb100) : [];
  const lit = hot ?? acting;
  return (
    <div className="flex flex-col gap-1 min-h-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="about-stats" className={LABEL} style={{ color: MUTED }}>bb/100 over every recorded hand</h3>
        {stats && <span className="text-body tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{stats.scope.hands.toLocaleString('en-US')} hands</span>}
      </div>
      <ol aria-labelledby="about-stats" data-stats-read className="flex flex-col">
        {rows.map((m, i) => (
          <li
            key={m.name}
            data-stats-row={m.name}
            data-lit={m.name === lit || undefined}
            onPointerEnter={() => onHot(m.name, true)}
            onPointerLeave={e => { if (e.pointerType !== 'touch') onHot(m.name, false); }}
            className="flex items-center gap-2 h-7 px-1.5 -mx-1.5 rounded text-body tabular-nums motion-safe:transition-[background-color]"
            style={m.name === lit ? LIT_TEXT : undefined}
          >
            <span className="w-4 text-right font-bold" style={{ color: MUTED }}>{i + 1}</span>
            <LLMLogo model={m.name} size={16} />
            <span translate="no" className="flex-1 min-w-0 truncate font-bold">{m.name}</span>
            <span className="font-bold" style={{ color: netColor(m.bb100) }}>{signed(m.bb100, 1)}</span>
            <span className="w-24 text-right" style={{ color: MUTED }}>{m.hands.toLocaleString('en-US')} hands</span>
          </li>
        ))}
      </ol>
      {!rows.length && <Label>The stats arrive with the stream.</Label>}
      <Link href="/" onClick={() => { try { sessionStorage.setItem(OPEN_STATS, '1'); } catch {} }}
        className="self-start mt-1 inline-flex items-center gap-1 text-body font-medium hover:underline" style={{ color: BLUE }}>
        Open Stats
        <ArrowRight size={13} weight="bold" aria-hidden />
      </Link>
    </div>
  );
}

function CaveatsBody() {
  return (
    <div className="flex flex-col gap-3">
      {CAVEATS.map(([h, l]) => (
        <div key={h} className="flex flex-col gap-0.5">
          <p className="font-bold">{h}</p>
          <Label>{l}</Label>
        </div>
      ))}
    </div>
  );
}
function HoursBody() {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-title leading-8 font-bold tabular-nums">9am to 9pm ET</p>
      <p>Every day, about {HANDS_A_DAY} hands a day.</p>
      <Label>Every decision is a paid model call, so donations keep the models seated.</Label>
    </div>
  );
}
function NextBody() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex"><PlaySoonButton /></div>
      <div className="flex flex-col gap-0.5">
        <p className="font-bold">An open-source dataset by {DATASET_DATE}.</p>
        <Label>LLMs are terrible at poker today, and we think there&apos;s a huge unlock in changing that.</Label>
      </div>
      <Waitlist />
      <p className="text-body" style={{ color: MUTED }}>
        <Out href="https://github.com/RizzwareEngineer/No-LLMit">Open source on GitHub</Out>
        {' · '}
        <Out href="https://github.com/RizzwareEngineer">@RizzwareEngineer</Out>
      </p>
    </div>
  );
}

function Sponsor() {
  return (
    <a href={SPONSORS} target="_blank" rel="noopener noreferrer" data-sponsor
      className="shrink-0 flex items-center gap-2 rounded-full px-4 h-9 text-body font-medium text-white shadow-sm hover:brightness-110 transition-[filter] whitespace-nowrap"
      style={{ background: BLUE }}>
      <Heart size={15} weight="fill" aria-hidden />
      Keep the table running
      <ArrowUpRight size={13} weight="bold" aria-hidden />
    </a>
  );
}

function StatusLine() {
  const { gameState: gs } = useLive();
  return (
    <div data-status-row className={`mb-2 flex items-center gap-2 h-5 text-body tabular-nums whitespace-nowrap ${gs ? '' : 'invisible'}`} style={{ color: MUTED }}>
      <span data-hand-no className="font-medium" style={{ color: TEXT }}>Hand #{gs?.handNumber ?? 0}</span>
      <span aria-hidden>·</span>
      <span>Blinds {gs?.stakes.smallBlind ?? 0}/{gs?.stakes.bigBlind ?? 0}</span>
      <span aria-hidden>·</span>
      <span className="capitalize">{gs?.street ?? ''}</span>
    </div>
  );
}

function useTurns(): { asked: AboutDecision; answered: AboutDecision } {
  const { gameState, displayState, tableKey } = useLive();
  const [turns, setTurns] = useState(NO_TURNS);
  const next = aboutTurns(turns, tableKey, gameState, displayState);
  if (next !== turns) setTurns(next);
  return { asked: promptShown(next, EXAMPLE), answered: replyShown(next, EXAMPLE) };
}

function FollowLive({ pinned, onFollow }: { pinned: boolean; onFollow: () => void }) {
  return (
    <span className="text-body whitespace-nowrap min-w-[150px] text-right">
      {pinned ? (
        <button type="button" data-follow-live onClick={onFollow} className="font-medium hover:underline" style={{ color: BLUE }}>Follow the live hand</button>
      ) : (
        <span className="inline-flex items-center gap-1.5" style={{ color: MUTED }}>
          <span aria-hidden className="size-1.5 rounded-full bg-[rgb(224,62,62)] motion-safe:animate-pulse" />
          <span aria-hidden>Live</span>
          <span className="sr-only">Following the live hand</span>
        </span>
      )}
    </span>
  );
}

export default function About({ heading = 'h2', room = 76 }: { heading?: 'h1' | 'h2'; room?: number }) {
  const arrangement = useArrangement();
  const g = useLive();
  const { actor, gameState } = g;
  const live = liveStep(gameState, g.displayState);
  const [pinned, setPinned] = useState<View | null>(null);
  const view: View = pinned ?? live;
  const step = typeof view === 'number' ? view : null;
  const { asked, answered } = useTurns();
  const r = answered.real ? answered.seat : actor;
  const [hotAt, setHotAt] = useState<{ view: View; k: string } | null>(null);
  const hot = hotAt?.view === view ? hotAt.k : null;
  const onHot = (k: string | null, on: boolean) => setHotAt(h => (on && k ? { view, k } : h?.k === k ? null : h));
  const acting = answered.real ? answered.player : gameState?.players[actor]?.name ?? null;

  const marks: Mark[] =
    step === 1 ? (hot ? stateMarks(hot as StatePart) : [])
    : step === 2 ? promptMarks((hot ?? 'system') as PromptHot, asked.real ? asked.seat : actor)
    : step === 3 ? replyMarks(hot as ReplyPart | null, r)
    : step === 4 ? [tight('[data-hand-no]', 'hand')]
    : [];
  const fromTable = (t: Element) => {
    const k = step === 1 ? statePartAt(t)
      : step === 2 ? promptPartAt(t, asked.real ? asked.seat : actor)
      : step === 3 ? (t.closest('[data-caption]') ? 'reason' : r >= 0 && t.closest(`${seat(r)} [data-action]`) ? 'action' : null)
      : step === 4 ? (t.closest('[data-hand-no]') ? 'hand' : null)
      : step === 5 ? (() => { const i = t.closest('[data-seat]')?.getAttribute('data-seat'); return i ? gameState?.players[+i]?.name ?? null : null; })()
      : null;
    setHotAt(k ? { view, k } : null);
  };

  const promptPart = (k: PromptPart, text: string, j: number) => {
    return <Part key={j} k={k} attr="data-part" lit={hot === k} onHot={onHot}>{text}</Part>;
  };
  const row = datasetRow(answered);
  const H = heading === 'h1' ? 'h1' : 'h2';

  const panels: Record<View, React.ReactNode> = {
    1: (
      <div className="flex flex-col gap-1">
        <h3 id="about-p1" className={LABEL} style={{ color: MUTED }}>The game state</h3>
        <ul aria-labelledby="about-p1" className="flex flex-col">
          {STATE_PARTS.map(p => (
            <li key={p.id}>
              <button type="button" data-state-part={p.id} data-lit={hot === p.id || undefined}
                onPointerEnter={() => onHot(p.id, true)} onPointerLeave={e => { if (e.pointerType !== 'touch') onHot(p.id, false); }}
                onFocus={() => onHot(p.id, true)} onBlur={() => onHot(p.id, false)} onClick={() => onHot(p.id, true)}
                className="flex items-center gap-2 h-8 px-2 -mx-2 rounded font-medium motion-safe:transition-[background-color]"
                style={hot === p.id ? LIT_TEXT : undefined}>
                {p.label}
              </button>
            </li>
          ))}
        </ul>
        <Label>Point at a part to find it on the table.</Label>
      </div>
    ),
    2: (
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 h-full min-h-0">
        <Block id="system" title="System prompt" lit={!hot || hot === 'system'} onHot={on => onHot('system', on)}>
          <Paras paras={SYSTEM_PROMPT.split('\n\n')} />
        </Block>
        <Block id="user" title="User prompt" note={asked.real ? `sent to ${asked.player}` : 'an example'} lit={!hot || (hot !== 'system')}>
          <Paras paras={promptParas(asked.prompt).map((lines, i) => lines.map((line, l) => (
            <span key={`${i}:${l}`}>
              {l > 0 && '\n'}
              {line.map((s, j) => (s.part ? promptPart(s.part, s.text, j) : <span key={j}>{s.text}</span>))}
            </span>
          )))} />
        </Block>
      </div>
    ),
    3: (
      <Block id="reply" title="The reply" note={answered.real ? `from ${answered.player}` : 'an example'} lit className="max-h-full">
        {replySegs(answered.reply ?? '').map((line, i) => (
          <span key={i}>
            {i > 0 && '\n'}
            {line.map((s, j) => (s.part ? <Part key={j} k={s.part} attr="data-reply-part" lit={!hot || hot === s.part} onHot={onHot}>{s.text}</Part> : <span key={j}>{s.text}</span>))}
          </span>
        ))}
      </Block>
    ),
    4: (
      <div className="flex flex-col gap-2 min-h-0 h-full">
        <Block id="row" title="Its row in the dataset" note={answered.real ? `hand #${answered.hand}, decision ${answered.turn}` : 'an example'} lit={false} className="min-h-0">
          <span data-dataset-row className="block">
            {'{\n'}
            {row.map(([k, v, real], i) => (
              <span key={k}>
                {`  "${k}": `}
                <span data-row-field={k} data-lit={k === 'hand_number' || undefined} className="rounded-sm" style={k === 'hand_number' ? LIT_TEXT : real ? undefined : { color: MUTED }}>{JSON.stringify(v).replace(/,"/g, ', "').replace(/":/g, '": ')}</span>
                {i < row.length - 1 ? ',\n' : '\n'}
              </span>
            ))}
            {'}'}
          </span>
        </Block>
        <Label>Grey values are an example; this page doesn&apos;t get them.</Label>
      </div>
    ),
    5: <StatsRead acting={acting} hot={hot} onHot={onHot} />,
    caveats: <CaveatsBody />,
    hours: <HoursBody />,
    next: <NextBody />,
  };

  const stepButton = (st: typeof STEPS[number], strip: boolean) => {
    const on = view === st.n;
    return (
      <button type="button" data-step={st.n} aria-pressed={pinned === st.n} onClick={() => setPinned(pinned === st.n ? null : st.n)}
        className={`flex items-center gap-2.5 rounded text-left hover:bg-[rgba(55,53,47,0.04)] ${strip ? 'h-9 px-2.5' : 'w-full h-7 px-1.5 -mx-1.5'}`}>
        <span aria-hidden className="grid place-items-center size-6 shrink-0 rounded-full text-body font-bold tabular-nums motion-safe:transition-colors"
          style={on ? { background: BLUE, color: 'white' } : { boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED }}>
          {st.n}
        </span>
        <span data-copy className={`font-bold whitespace-nowrap ${on ? '' : 'opacity-70'}`}>{strip ? st.short : st.title}</span>
      </button>
    );
  };
  const moreRow = (
    <div role="group" aria-label="More about No-LLMit" data-more className="flex items-center gap-4">
      {MORE.map(m => (
        <button key={m.id} type="button" data-more-item={m.id} aria-pressed={view === m.id} onClick={() => setPinned(view === m.id ? null : m.id)}
          className={`${LABEL} h-7 border-b-2 whitespace-nowrap`} style={{ color: view === m.id ? TEXT : MUTED, borderColor: view === m.id ? TEXT : 'transparent' }}>
          {m.label}
        </button>
      ))}
    </div>
  );
  const box = (
    <div data-step-box data-view={view} className="relative min-h-0 min-w-0 flex-1">
      {(Object.keys(panels) as string[]).map(id => {
        const v = (/^\d$/.test(id) ? +id : id) as View, on = v === view;
        return (
          <section key={id} data-step-panel={id} aria-label={typeof v === 'number' ? `Step ${v}` : MORE.find(m => m.id === v)!.label} aria-hidden={!on} inert={!on || undefined}
            className={`absolute inset-0 overflow-hidden motion-safe:transition-[opacity,visibility] motion-safe:duration-200 ${on ? '' : 'opacity-0 invisible'}`}>
            {panels[v]}
          </section>
        );
      })}
    </div>
  );
  const table = (
    <div className="min-w-0" onPointerOver={e => fromTable(e.target as Element)} onPointerLeave={e => { if (e.pointerType !== 'touch') setHotAt(null); }}>
      <LiveTable marks={marks} status={<StatusLine />} />
    </div>
  );
  const head = (
    <header className="flex items-center justify-between gap-x-6 gap-y-2 flex-wrap">
      <div className="flex items-baseline gap-x-3 gap-y-0.5 flex-wrap min-w-0">
        <H className="text-title leading-8 font-bold">About No-LLMit</H>
        <p className="text-lead" style={{ color: MUTED }}>A pseudo benchmark: LLMs play No-Limit Hold&apos;em against each other, live.</p>
      </div>
      <Sponsor />
    </header>
  );

  return (
    <article data-about data-about-arrangement={arrangement} data-step-focus={view} data-step-live={live} data-acting={actor} data-reply-seat={r}
      className="flex flex-col gap-4 text-lead leading-normal w-full max-w-[1264px] mx-auto md:h-(--about-h)"
      style={{ color: TEXT, '--about-h': `calc(100svh / var(--k, 1) - ${room}px)`, '--about-tw': `min(620px, calc((var(--about-h) - ${HEAD + 16 + STATUS + CAPTION}px) * 1000 / 642))`, '--about-tw-alt': `min(700px, calc((var(--about-h) - ${HEAD + 16 + STRIP + 16 + STATUS + CAPTION}px) * 1000 / 642))` } as React.CSSProperties}>
      {head}
      {arrangement === 'split' ? (
        <div className="flex flex-col gap-6 md:grid md:grid-cols-[minmax(0,1fr)_var(--about-tw)] md:gap-x-10 md:flex-1 md:min-h-0">
          <section aria-labelledby="about-how" data-item="how" className="flex flex-col gap-3 min-h-0 min-w-0 max-md:order-2">
            <div className="flex items-baseline justify-between gap-4">
              <h3 id="about-how" className={LABEL} style={{ color: MUTED }}>How it works</h3>
              <FollowLive pinned={pinned !== null && typeof pinned === 'number'} onFollow={() => setPinned(null)} />
            </div>
            <ol className="relative flex flex-col pl-6">
              <span aria-hidden className="absolute left-1 top-[14px] bottom-[14px] w-3.5 rounded-l-md border-y-[1.5px] border-l-[1.5px]" style={{ borderColor: 'rgba(55, 53, 47, 0.32)' }} />
              {STEPS.map(st => <li key={st.n}>{stepButton(st, false)}</li>)}
            </ol>
            <p className="flex items-center gap-3 pl-6 text-body -mt-1" style={{ color: MUTED }}>
              <ArrowsClockwise size={16} weight="bold" aria-hidden className="mx-1 shrink-0" />
              Then it repeats for the next decision.
            </p>
            {moreRow}
            <div className="max-md:min-h-[520px] flex flex-col flex-1 min-h-0">{box}</div>
          </section>
          <div className="min-w-0 max-md:order-1">{table}</div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <ol aria-label="How it works" data-item="how" className="flex items-center gap-1 flex-wrap">
              {STEPS.map((st, i) => (
                <li key={st.n} className="flex items-center gap-1">
                  {i > 0 && <ArrowRight size={12} weight="bold" aria-hidden style={{ color: MUTED }} />}
                  {stepButton(st, true)}
                </li>
              ))}
              <li className="flex items-center gap-1"><ArrowsClockwise size={14} weight="bold" aria-label="then it repeats" style={{ color: MUTED }} /></li>
            </ol>
            <div className="flex items-center gap-6">
              {moreRow}
              <FollowLive pinned={pinned !== null && typeof pinned === 'number'} onFollow={() => setPinned(null)} />
            </div>
          </div>
          <div className="flex flex-col gap-6 md:grid md:grid-cols-[var(--about-tw-alt)_minmax(0,1fr)] md:gap-x-10 md:flex-1 md:min-h-0">
            {table}
            <div className="flex flex-col gap-2 min-h-0 min-w-0">
              <p className="font-bold">{STEPS.find(s => s.n === step)?.title ?? MORE.find(m => m.id === view)?.label}</p>
              <div className="max-md:min-h-[520px] flex flex-col flex-1 min-h-0">{box}</div>
            </div>
          </div>
        </>
      )}
    </article>
  );
}
