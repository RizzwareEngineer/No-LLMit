import { Info } from '@phosphor-icons/react';
import type { Status, Usage } from './status';
import type { Steps } from '@/components/overview/useSteps';
import SessionProgress from './SessionProgress';
import StatusRow from './StatusRow';
import { DPad } from '@/components/overview/TableNav';
import { NEXT_BUTTON, NEXT_STYLE, PILL_MIN } from '@/lib/controls';
import { TAGLINE } from '@/lib/copy';
import type { Way } from '@/components/overview/overviewMachine';
import { pageTo } from '@/components/paging/paging';
import { HEAD, SUBTITLE_LINE } from '@/lib/stageFit';
import type { TableView } from '@/lib/stream';
import type { KeyedTable } from '@/lib/tables';
import { BLUE, MUTED, TEXT } from '@/lib/tokens';

function AboutPill() {
  return (
    <button type="button" data-about-pill data-pill
      onClick={() => pageTo('about', false)}
      className={`relative z-20 cursor-pointer max-md:hidden outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)] ${NEXT_BUTTON} ${PILL_MIN}`}
      style={NEXT_STYLE}>
      <Info size={16} weight="bold" aria-hidden style={{ color: BLUE }} /> About
    </button>
  );
}

export function TitleRow({ steps }: { steps: Steps | null }) {
  return (
    <div data-head-title className="w-full max-w-(--col-in) shrink-0 grid grid-cols-[1fr_auto_1fr] items-center gap-x-s4 max-md:hidden" style={{ height: HEAD.title }}>
      <div className="relative self-stretch">{steps && <DPad {...steps} />}</div>
      <div className="flex flex-col items-center text-center whitespace-nowrap">
        <h1 data-wordmark className="text-display leading-none font-bold" style={{ color: TEXT }}>No-LLMit</h1>
        <p className="text-body" style={{ color: MUTED, lineHeight: `${SUBTITLE_LINE}px` }}>{TAGLINE}</p>
      </div>
      <div className="flex justify-end items-center gap-s2"><AboutPill /></div>
    </div>
  );
}

export function StatusLine({ usage: { usage, error }, ...row }: { usage: Usage; status: Status; table: TableView; tables: KeyedTable[]; way: Way }) {
  return (
    <div className="shrink-0 w-full max-w-(--col-in) grid grid-cols-[1fr_auto_1fr] items-center gap-x-s4 max-md:hidden" style={{ marginTop: HEAD.gap, height: HEAD.status }}>
      <div aria-hidden />
      <StatusRow {...row} />
      <div className="flex justify-start min-w-0"><SessionProgress table={error ? undefined : usage?.table} /></div>
    </div>
  );
}
