'use client';

import { Activity, useRef } from 'react';
import About, { ABOUT_ROOM } from '@/components/About';
import { useGate } from '@/lib/screenGate';
import { LiveHold } from '@/components/about/live';

export function AboutWideScreen() {
  const screen = useRef<HTMLElement>(null);
  const on = useGate(screen, false, 1);
  const seen = useGate(screen, false);
  return (
    <section ref={screen} aria-label="About" className="relative z-10 h-svh page-x-out bg-(--page)">
      <div data-about-screen className="h-full overflow-hidden page-x pt-[calc((var(--spacing-bar)+var(--spacing-s4))*var(--k,1))] [content-visibility:auto] [contain-intrinsic-size:auto_100svh]">
        <div className="@container w-full mx-auto [zoom:var(--k,1)] [--bar-k:1]"><Activity mode={on ? 'visible' : 'hidden'}><LiveHold on={seen}><About heading="h2" room={ABOUT_ROOM} /></LiveHold></Activity></div>
      </div>
    </section>
  );
}
