'use client';

import { Eye } from '@phosphor-icons/react';
import { AnimatePresence } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { DETAIL_ROOM, RULE, afterSlide, fade, hold, tabPanel } from '@/components/about/content';
import { DatasetView } from '@/components/about/dataset';
import { partOnTable, tableMarks, useHighlight, type Highlight } from '@/components/about/highlight';
import { LiveTable, useLive, type LiveValue } from '@/components/about/live';
import { CaveatsPanel, PromptsPanel, ReplyPanel, RowPanel } from '@/components/about/panels';
import { FADE_MS } from '@/components/about/sizes';
import type { Slide } from '@/components/about/slide';
import { StatsView } from '@/components/about/statsView';
import type { OpenPanel, PanelName } from '@/components/about/panelState';
import { usePanel } from '@/components/about/usePanel';
import type { StepLoop } from '@/components/about/useStepLoop';
import { newestOn, promptOn, replyOn, type DataRow } from '@/lib/aboutData';
import { STEPS, stepInfo, type Picture, type Step, type StepInfo } from '@/lib/aboutSteps';
import { PILL } from '@/lib/controls';
import { stakesText } from '@/lib/format';
import { pageTo } from '@/lib/paging';
import type { TableView } from '@/lib/stream';
import { actorOf } from '@/lib/tableProps';
import { BLUE, MUTED, TEXT } from '@/lib/tokens';

const HANDS_A_DAY = 250;
const LOOP = 'rgba(55, 53, 47, 0.45)';
function LoopRail() {
  return (
    <>
      <span aria-hidden className="absolute left-s1 w-[calc(var(--spacing-s3)+13px)] -top-0.5 -bottom-0.5 md:top-[calc(12.5%-34px)] md:bottom-[calc(12.5%-34px)] rounded-[10px] border-2" style={{ borderColor: LOOP }} />
      <svg aria-hidden viewBox="0 0 14 10" width={14} height={10} className="absolute left-[calc(var(--spacing-s3)+9px)] top-s2 md:top-[calc(12.5%-24px)]">
        <path d="M0 0H14L7 10Z" fill={LOOP} />
      </svg>
      <svg aria-hidden viewBox="0 0 14 10" width={14} height={10} className="absolute left-[-1px] top-[calc(50%-5px)]">
        <path d="M0 10H14L7 0Z" fill={LOOP} />
      </svg>
    </>
  );
}

function StepButton({ info: { n, title }, shown, held, onClick }: { info: StepInfo; shown: boolean; held: boolean; onClick: () => void }) {
  return (
    <button type="button" data-step={n} aria-pressed={held} aria-current={shown ? 'step' : undefined} onClick={onClick}
      className={`relative flex items-center gap-s3 w-full h-full rounded-xl px-s3 text-left motion-safe:transition-colors ${shown ? '' : 'hover:bg-[rgba(55,53,47,0.04)]'}`}
      style={shown ? { background: 'rgba(35, 131, 226, 0.07)' } : undefined}>
      <span aria-hidden className="relative z-10 grid place-items-center size-8 shrink-0 rounded-full text-body font-bold tabular-nums motion-safe:transition-colors"
        style={shown ? { background: BLUE, color: 'white' } : { background: 'var(--page)', boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED }}>
        {n}
      </span>
      <span className={`text-title leading-7 font-bold md:tracking-tight md:whitespace-nowrap motion-safe:transition-opacity ${shown ? '' : 'opacity-55'}`}>{title}</span>
    </button>
  );
}

function StepList({ loop: { step, held }, className, onStep, caveatsOpen, onCaveats }: { loop: StepLoop; className: string; onStep: (step: Step) => void; caveatsOpen: boolean; onCaveats: () => void }) {
  return (
    <section aria-label="How it works" data-region="steps" className={`flex flex-col min-h-0 min-w-0 ${className}`}>
      <ol aria-label="How it works" aria-describedby="about-loop" className="relative flex-1 min-h-0 flex flex-col max-md:gap-s2">
        <LoopRail />
        {STEPS.map(info => (
          <li key={info.n} className="md:flex-1 md:min-h-0 max-md:h-16">
            <StepButton info={info} shown={step === info.n} held={held === info.n} onClick={() => onStep(info.n)} />
          </li>
        ))}
      </ol>
      <p id="about-loop" className="sr-only">The four steps repeat for every decision.</p>
      <p className="flex flex-wrap items-center gap-x-s2 mt-s3 min-h-8 shrink-0 px-s3 text-body md:flex-nowrap md:whitespace-nowrap" style={{ color: MUTED }}>
        <span>About {HANDS_A_DAY} hands a day.</span>
        <button type="button" data-caveats aria-expanded={caveatsOpen} aria-controls="about-detail-caveats" onClick={onCaveats}
          className="font-semibold rounded-sm hover:underline outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: BLUE }}>
          Caveats
        </button>
      </p>
    </section>
  );
}

function StatusLine({ gameState: gs }: Pick<TableView, 'gameState'>) {
  return (
    <div data-status-row className={`mb-s1 flex items-center gap-s2 h-8 ${DETAIL_ROOM} text-body tabular-nums whitespace-nowrap shrink-0 ${gs ? '' : 'invisible'}`} style={{ color: MUTED }}>
      <span className="font-semibold" style={{ color: TEXT }}>Hand {gs?.handNumber ?? 0}</span>
      <span aria-hidden>·</span>
      <span data-blinds>Blinds {stakesText(gs?.stakes.smallBlind ?? 0, gs?.stakes.bigBlind ?? 0)}</span>
      <span aria-hidden>·</span>
      <span className="capitalize">{gs?.street ?? ''}</span>
    </div>
  );
}

function DetailButton({ step, label, open, onClick }: { step: Step; label: string; open: boolean; onClick: () => void }) {
  return (
    <button type="button" data-detail-action={step} aria-expanded={open} aria-controls={`about-detail-${step}`} onClick={onClick}
      className={`${PILL.md} gap-s2 bg-white hover:bg-[rgba(35,131,226,0.08)]`} style={{ color: BLUE, borderColor: BLUE }}>
      <Eye size={15} weight="bold" aria-hidden />
      {label}
    </button>
  );
}

function useStaysForItsFade(on: boolean) {
  const [stays, setStays] = useState(on);
  if (on && !stays) setStays(true);
  useEffect(() => {
    if (on) return;
    const t = setTimeout(() => setStays(false), FADE_MS + 20);
    return () => clearTimeout(t);
  }, [on]);
  return stays;
}

const unseen = (hidden: boolean) => ({ 'aria-hidden': hidden, inert: hidden || undefined });
const namesOf = (tables: readonly TableView[]) => [...new Set(tables.flatMap(t => t.gameState?.players.map(p => p.name).filter(Boolean) ?? []))];

function lastDecision({ table, tableKey, log }: LiveValue) {
  const actor = actorOf(table), players = table.gameState?.players ?? [];
  const asked = promptOn(log, tableKey, table.display), answered = replyOn(log, tableKey);
  return {
    asked, answered, players,
    askedSeat: asked?.seat ?? actor, answeredSeat: answered?.seat ?? actor,
    litKey: answered?.key ?? newestOn(log, tableKey),
    model: answered?.model ?? players[actor]?.name ?? null,
  };
}
type LastDecision = ReturnType<typeof lastDecision>;

function PanelOf({ panel: { name, side, row }, last: { asked, answered, litKey }, rows, highlight, onClose }: { panel: OpenPanel; last: LastDecision; rows: readonly DataRow[]; highlight: Highlight; onClose: () => void }) {
  switch (name) {
    case 1: return <PromptsPanel asked={asked} highlight={highlight} side={side} onClose={onClose} />;
    case 2: return <ReplyPanel answered={answered} highlight={highlight} side={side} onClose={onClose} />;
    case 3: return <RowPanel row={rows.find(r => r.key === (row?.key ?? litKey)) ?? row} side={side} onClose={onClose} />;
    case 'caveats': return <CaveatsPanel side={side} onClose={onClose} />;
    case 4: return null;
  }
}

export default function HowItWorks({ shown, slide, loop }: { shown: boolean; slide: Slide | null; loop: StepLoop }) {
  const live = useLive();
  const { table, tables, log, stats } = live;
  const last = lastDecision(live), { players, askedSeat, answeredSeat, litKey } = last;
  const { step, send } = loop;
  const { picture, detail } = stepInfo(step), onTable = picture === 'table';
  const how = useRef<HTMLElement>(null);
  const { panel, open, close, leave } = usePanel(how, shown);
  const highlight = useHighlight(step);
  const tableStays = useStaysForItsFade(onTable);

  const openPanel = (name: PanelName, row: DataRow | null = null) => {
    if (name !== 'caveats') send({ kind: 'pin', step: name });
    open(name, name === 1 ? askedSeat : answeredSeat, row);
  };
  const toggle = (name: PanelName) => (panel?.name === name ? close(name) : openPanel(name));
  const seen = (on: Picture) => shown && picture === on;
  return (
    <section ref={how} {...tabPanel('how', shown)} className={`[grid-area:1/1] flex flex-col min-h-0 min-w-0 md:self-start md:h-(--about-panel-h) ${hold(shown)}`}>
      <div className="flex flex-col gap-s6 md:grid md:grid-cols-[minmax(400px,1fr)_minmax(0,var(--about-frame-w))] md:gap-x-s8 md:flex-1 md:min-h-0">
        <StepList loop={loop} className={`${fade(shown)} ${afterSlide(slide === 'how')}`} onStep={n => { leave(); send({ kind: 'click', step: n }); }}
          caveatsOpen={panel?.name === 'caveats'} onCaveats={() => toggle('caveats')} />
        <div data-region="frame" data-frame data-subject={picture} className="relative min-h-0 min-w-0 md:h-full max-md:min-h-[560px] max-md:flex max-md:flex-col">
          <div data-picture="table" {...unseen(!onTable)}
            className={`relative z-10 md:absolute md:inset-0 ${picture === 'dataset' ? 'max-md:hidden' : ''} ${fade(seen('table'), slide !== null)} ${seen('table') ? 'visible' : ''}`}
            onPointerOver={e => highlight.show(partOnTable(step, e.target as Element, askedSeat))} onPointerLeave={e => { if (e.pointerType !== 'touch') highlight.show(null); }}>
            {tableStays && <LiveTable live={live} quiet marks={tableMarks(step, highlight.part, askedSeat, players)} status={<StatusLine gameState={table.gameState} />} />}
          </div>
          <div data-picture="dataset" {...unseen(picture !== 'dataset')} className={`${picture === 'dataset' ? 'max-md:relative' : 'absolute'} md:absolute inset-0 overflow-hidden ${fade(seen('dataset'))}`}>
            <DatasetView log={log} lit={litKey} hands={stats?.scope.hands ?? null} names={namesOf(tables)} onRow={row => openPanel(3, row)} />
          </div>
          <div data-picture="stats" {...unseen(picture !== 'stats')} className={`absolute inset-0 overflow-hidden ${fade(seen('stats'))}`}>
            <StatsView acting={last.model} seated={players.map(p => p.name).filter(Boolean)} onStats={() => pageTo('stats')} />
          </div>
          {detail && <div className={`${fade(shown)} z-40 md:absolute md:top-0 md:right-0 max-md:relative max-md:order-first max-md:flex max-md:justify-end max-md:px-s4 max-md:pt-s4`}>
            <DetailButton key={step} step={step} label={detail} open={panel?.name === step} onClick={() => toggle(step)} />
          </div>}
          <AnimatePresence>
            {panel && <div key={panel.name} className="contents">
              <PanelOf panel={panel} last={last} rows={log.rows} highlight={highlight} onClose={() => close(panel.name)} />
            </div>}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
