'use client';

import { Activity, useRef } from 'react';
import About, { ABOUT_ROOM } from '@/components/About';
import { useGate } from '@/lib/screenGate';
import { LiveHold } from '@/components/about/live';
import { ABOUT_WINDOW, END_SCREEN } from '@/lib/statsScreens';

export function AboutWideScreen() {
  const screen = useRef<HTMLElement>(null);
  const on = useGate(screen, false, 1);
  const seen = useGate(screen, false);
  return (
    <section ref={screen} id={END_SCREEN} data-screen data-end aria-label="About" className="relative z-10 h-svh snap-start snap-always page-x-out bg-(--page)">
      <div data-about-screen className="h-full overflow-hidden page-x pt-[calc((var(--spacing-bar)+var(--spacing-s4))*var(--k,1))] md:[content-visibility:auto] md:[contain-intrinsic-size:auto_100svh]">
        <div className="@container w-full mx-auto md:[zoom:var(--k,1)] md:[--bar-k:1]"><Activity mode={on ? 'visible' : 'hidden'}><LiveHold on={seen}><About heading="h2" room={ABOUT_ROOM} /></LiveHold></Activity></div>
      </div>
    </section>
  );
}

export function AboutPhoneScreen({ className = '' }: { className?: string }) {
  const screen = useRef<HTMLElement>(null);
  const seen = useGate(screen, false);
  return (
    <section ref={screen} id={END_SCREEN} data-screen data-end aria-label="About" className={`${ABOUT_WINDOW} ${className}`}>
      <div className="panel-scroll h-full overflow-auto">
        <div className="px-s3 pt-[calc(var(--top-h)+var(--spacing-s2))] pb-[calc(var(--bar-h,0px)+var(--spacing-s4))]"><LiveHold on={seen}><About heading="h2" /></LiveHold></div>
      </div>
    </section>
  );
}
