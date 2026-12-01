'use client';

import { ArrowUp } from '@phosphor-icons/react';
import PlaySoonButton from '@/components/PlaySoonButton';
import { pageTo } from '@/components/Section';
import { CAVEATS, DATASET_DATE, Fact, HANDS_A_DAY, LABEL } from '@/components/about/content';
import { BLUE, MUTED, TEXT } from '@/lib/stats';
import { WHY } from '@/lib/copy';
import { WAITLIST_STEP } from '@/lib/aboutSteps';

export const ABOUT_STEP = 'aboutstep';

export function toWaitlist() {
  window.dispatchEvent(new CustomEvent(ABOUT_STEP, { detail: WAITLIST_STEP }));
  pageTo('about');
}

function Column({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`good-${id}`} data-good={id} className="flex flex-col gap-s4 min-w-0 md:px-s8 md:first:pl-0 md:last:pr-0 max-md:py-s6 max-md:first:pt-0">
      <h3 id={`good-${id}`} className={LABEL} style={{ color: MUTED }}>{title}</h3>
      {children}
    </section>
  );
}

export default function GoodToKnow() {
  return (
    <article data-good-to-know aria-labelledby="good-to-know-title" className="flex flex-col justify-center gap-s12 w-full max-w-[calc(var(--col-w,1328px)/var(--k,1))] mx-auto text-lead leading-normal md:h-[calc(100svh/var(--k,1)-76px)]" style={{ color: TEXT }}>
      <header className="flex flex-col gap-s4">
        <h2 id="good-to-know-title" className="text-title leading-8 font-bold">Good to know</h2>
        <div data-why className="flex flex-col text-lead leading-normal">
          {WHY.map(line => <p key={line}>{line}</p>)}
        </div>
      </header>
      <div data-good-columns className="grid md:grid-cols-3 md:divide-x max-md:divide-y divide-[rgba(55,53,47,0.16)]">
        <Column id="caveats" title="Caveats">
          <div className="flex flex-col gap-s4">{CAVEATS.map(([h, l]) => <Fact key={h} head={h} line={l} />)}</div>
        </Column>
        <Column id="hours" title="Hours">
          <div className="flex flex-col gap-s1">
            <p className="text-title leading-8 font-bold tabular-nums">9am to 9pm ET</p>
            <p>Every day, about {HANDS_A_DAY} hands a day.</p>
            <p style={{ color: MUTED }}>Every decision is a paid model call, so donations keep the models seated.</p>
          </div>
        </Column>
        <Column id="next" title="What’s next">
          <div className="flex flex-col gap-s4 items-start">
            <Fact head={`An open-source dataset by ${DATASET_DATE}.`} line="LLMs are terrible at poker today, and we think there’s a huge unlock in changing that." />
            <a href="#about" data-to-waitlist onClick={e => { e.preventDefault(); toWaitlist(); }}
              className="inline-flex items-center gap-s1 font-medium hover:underline" style={{ color: BLUE }}>
              Join the dataset waitlist
              <ArrowUp size={13} weight="bold" aria-hidden />
            </a>
            <PlaySoonButton />
          </div>
        </Column>
      </div>
    </article>
  );
}
