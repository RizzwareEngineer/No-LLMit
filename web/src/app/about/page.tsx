'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react';
import About from '@/components/About';
import GoodToKnow from '@/components/about/goodToKnow';
import { useScreenPager } from '@/components/about/pager';
import { LiveProvider, useLive } from '@/components/about/live';
import { TopBar } from '@/components/StickyBar';
import { OPEN_STATS } from '@/components/Section';
import { useUsage } from '@/components/UsageIndicator';
import { BLUE } from '@/lib/stats';
import { GOOD_TO_KNOW } from '@/lib/aboutSteps';

function AboutBar() {
  const router = useRouter();
  const { connection, tableNotice, tables, gameState } = useLive();
  const { usage, error } = useUsage(connection !== 'connecting');
  const label = connection === 'down' ? 'Offline' : tableNotice ? (tableNotice.kind === 'closed' ? 'Closed' : 'Paused') : 'Live';
  const go = {
    table: () => router.push('/'),
    stats: () => { try { sessionStorage.setItem(OPEN_STATS, '1'); } catch {} router.push('/'); },
    about: () => window.scrollTo({ top: 0 }),
  };
  return (
    <header aria-label="Table status">
      <TopBar show slide={false} blank={!gameState} label={label} tables={tables.length} watching={error ? undefined : usage?.table?.spectators} place="about" go={go} />
    </header>
  );
}

const SCREEN = 'relative snap-start snap-always px-3 lg:px-4 md:h-[calc(100svh/var(--k,1))] md:overflow-hidden';

function Screens() {
  useScreenPager();
  return (
    <main>
      <section id="about" data-screen aria-label="About" className={`${SCREEN} pt-s4 md:pt-[60px] pb-s4`}>
        <About heading="h1" room={76} />
      </section>
      <section id={GOOD_TO_KNOW} data-screen data-end aria-label="Good to know" className={`${SCREEN} pt-s8 md:pt-[60px] pb-s8`}>
        <GoodToKnow />
      </section>
    </main>
  );
}

export default function AboutPage() {
  return (
    <LiveProvider>
      <AboutBar />
      <div data-page className="md:[zoom:var(--k,1)] [--bar-k:1]">
        <nav className="md:hidden sticky top-0 z-50 bg-white/85 backdrop-blur-md pb-px shadow-[inset_0_-1px_0_rgba(55,53,47,0.09)]">
          <div className="px-s3 h-11 flex items-center">
            <Link href="/" className="flex items-center gap-s1 rounded px-s2 py-s1 -ml-s2 text-body font-medium hover:bg-[rgba(55,53,47,0.06)]" style={{ color: BLUE }}>
              <ArrowLeft size={13} weight="bold" aria-hidden />
              Back to table
            </Link>
          </div>
        </nav>
        <Screens />
      </div>
    </LiveProvider>
  );
}
