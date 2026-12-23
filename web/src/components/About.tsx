'use client';

import { useRef } from 'react';
import HowItWorks from '@/components/about/HowItWorks';
import Next from '@/components/about/Next';
import { ABOUT_ROOM, aboutSizes } from '@/components/about/sizes';
import { useTableRoom, useTabs } from '@/components/about/slide';
import { useOnScreen, useStepLoop } from '@/components/about/useStepLoop';
import WhyPoker from '@/components/about/why';
import { Tabs } from '@/components/ui';
import { stepInfo } from '@/lib/aboutSteps';
import { VIEWS, viewAfterKey, type View } from '@/lib/aboutViews';
import { TEXT } from '@/lib/tokens';

const HEIGHT: Record<View, string> = { how: 'md:h-(--about-h)', why: 'md:h-(--about-why-h)', next: 'md:h-(--about-room)' };

export default function About({ heading: Heading = 'h2', room = ABOUT_ROOM }: { heading?: 'h1' | 'h2'; room?: number }) {
  const article = useRef<HTMLElement>(null), views = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(article);
  const { tab, slide, choose } = useTabs(views);
  const loop = useStepLoop(tab === 'how', onScreen);
  const tableRoom = useTableRoom(views);
  return (
    <article ref={article} data-about data-step-focus={loop.step}
      className={`flex flex-col text-lead leading-normal w-full max-w-[calc(var(--col-w,1328px)/var(--k,1))] mx-auto ${HEIGHT[tab]}`} style={{ color: TEXT, ...aboutSizes(room) }}>
      <header className="flex flex-col items-start gap-s3 shrink-0 md:flex-row md:items-center md:justify-between md:gap-x-s6 md:h-ctl">
        <Heading className="sr-only">About No-LLMit</Heading>
        <Tabs label="About" id="about" options={VIEWS} value={tab} onChange={to => choose(to, stepInfo(loop.step).picture === 'table')} after={viewAfterKey} className="max-md:w-full" />
      </header>
      <div ref={views} className="mt-s6 grid grid-cols-[minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:flex-1 md:min-h-0">
        <HowItWorks shown={tab === 'how'} slide={slide} loop={loop} />
        <WhyPoker shown={tab === 'why'} slide={slide} room={tableRoom} near={onScreen} />
        <Next shown={tab === 'next'} />
      </div>
    </article>
  );
}
